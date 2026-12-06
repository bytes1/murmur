import { describe, expect, it, vi } from "vitest";
import { createDemoRoutes } from "../apps/runtime/src/demo/routes";
import { createDemoController, demoRequest } from "../apps/runtime/src/demo/controller";
import { MURMUR_QUEUES } from "../apps/runtime/src/scheduler/boss";

vi.mock("../apps/runtime/src/trading/workflow", () => ({
  createTradingWorkflow: () => ({ analyze: vi.fn(), execute: vi.fn() }),
}));

const origin = "https://qa.murmur.example";
const secret = "only-used-in-demo-auth-tests";
const request = { requestId: "70fd857a-ac42-4deb-bfe0-2065b756ef36", action: { kind: "discover" } };

function setup(enabled = true) {
  let now = 60_000;
  const controller = {
    enabled: () => enabled,
    status: vi.fn(async () => ({ stage: "qa" })),
    submit: vi.fn(async () => ({ id: "run-1", status: "QUEUED" })),
    history: vi.fn(async () => []),
    replay: vi.fn(async () => null),
    cancel: vi.fn(async (id: string) => id === "run-1"),
  };
  const router = createDemoRoutes({
    controller: controller as unknown as Parameters<typeof createDemoRoutes>[0]["controller"],
    origin, secret, now: () => now,
  });
  const call = (path: string, opts: { key?: string; origin?: string; method?: string; body?: unknown } = {}) =>
    router.request(path, {
      method: opts.method ?? "GET",
      headers: {
        Origin: opts.origin ?? origin, ...(opts.key ? { Authorization: `Bearer ${opts.key}` } : {}),
        ...(opts.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
  const login = async () => {
    const response = await call("/login", { key: secret, method: "POST" });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    return (await response.json() as { token: string }).token;
  };
  return { call, login, controller, advance: (ms: number) => { now += ms; } };
}

describe("Part 13 Demo Director authorization", () => {
  it("removes disabled endpoints and checks the origin and an issued session", async () => {
    expect((await setup(false).call("/login", { key: secret, method: "POST" })).status).toBe(404);
    const { call, login, controller } = setup();
    expect((await call("/login", { origin: "https://other.example", key: secret, method: "POST" })).status).toBe(403);
    expect((await call("/login", { key: "incorrect", method: "POST" })).status).toBe(401);
    expect((await call("/status", { key: secret })).status).toBe(401);
    const key = await login();
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    expect((await call("/status", { key, origin: "https://other.example" })).status).toBe(403);
    expect((await call("/status", { key })).status).toBe(200);
    expect(controller.status).toHaveBeenCalledOnce();
  });

  it("expires sessions and revokes them on logout", async () => {
    const { call, login, advance } = setup();
    const key = await login();
    expect((await call("/logout", { key, method: "POST" })).status).toBe(204);
    expect((await call("/runs", { key })).status).toBe(401);
    const second = await login();
    advance(15 * 60_000);
    expect((await call("/runs", { key: second })).status).toBe(401);
  });

  it("rejects extra signer fields, invalid targets and oversized bodies before queuing", async () => {
    const { call, login, controller } = setup();
    const key = await login();
    const submit = (body: unknown) => call("/runs", { key, method: "POST", body });
    expect((await submit({ ...request, action: { ...request.action, serializedTransaction: "unused" } })).status).toBe(400);
    expect((await submit({ ...request, action: { kind: "oracle_vote", marketId: "m1", agentId: "oracle-alpha", outcome: "YES" } })).status).toBe(400);
    expect((await submit({ ...request, action: { kind: "resume_market", taskId: "../unexpected" } })).status).toBe(400);
    expect((await submit({ ...request, ignored: "x".repeat(4096) })).status).toBe(413);
    expect(controller.submit).not.toHaveBeenCalled();
    const accepted = await submit(request);
    expect(accepted.status).toBe(202);
    expect(await accepted.json()).toMatchObject({ id: "run-1", status: "QUEUED" });
    expect(controller.submit).toHaveBeenCalledWith(request, 960_000);
  });

  it("limits login attempts and keeps replay read-only", async () => {
    const { call, login, controller } = setup();
    const key = await login();
    for (let i = 0; i < 9; i++) expect((await call("/login", { key: "incorrect", method: "POST" })).status).toBe(401);
    expect((await call("/login", { key: secret, method: "POST" })).status).toBe(429);
    expect((await call("/replay/unknown-market", { key })).status).toBe(404);
    expect(controller.replay).toHaveBeenCalledWith("unknown-market");
    expect(controller.submit).not.toHaveBeenCalled();
  });

  it("requires the operator session to cancel an unclaimed demo request", async () => {
    const { call, login, controller } = setup();
    expect((await call("/runs/run-1/cancel", { method: "POST" })).status).toBe(401);
    expect(controller.cancel).not.toHaveBeenCalled();
    const key = await login();
    expect((await call("/runs/run-1/cancel", { method: "POST", key })).status).toBe(204);
    expect((await call("/runs/already-dispatched/cancel", { method: "POST", key })).status).toBe(409);
  });
});

it("claims a durable request once and dispatches only through the existing discovery queue", async () => {
  type Task = { id: string; jobName: string; status: string; idempotencyKey: string; payloadJson: object;
    createdAt: Date; scheduledFor: Date | null; jobId: string | null };
  const work = new Map<string, (jobs: { data: { id: string } }[]) => Promise<void>>();
  const rows: Task[] = [];
  const store = {
    upsert: vi.fn(async ({ create }: { create: Omit<Task, "id" | "createdAt" | "jobId"> }) => {
      const found = rows.find(({ idempotencyKey }) => idempotencyKey === create.idempotencyKey);
      if (found) return { ...found };
      const row = { ...create, createdAt: new Date(), jobId: null, id: `run-${rows.length + 1}` };
      rows.push(row);
      return { ...row };
    }),
    findUniqueOrThrow: async ({ where }: { where: { id: string } }) => rows.find(({ id }) => id === where.id),
    updateMany: async ({ where, data }: { where: Partial<Task>; data: Partial<Task> }) => {
      const records = rows.filter((row) => Object.entries(where).every(([key, value]) => row[key as keyof Task] === value));
      records.forEach((row) => Object.assign(row, data));
      return { count: records.length };
    },
  };
  const enqueue = vi.fn(async (queueName: string, _key: string, _payload: object) => `job-for-${queueName}`);
  const controller = createDemoController({
    runtime: { appStage: "qa", orbitflareRpcUrl: "https://rpc.example" },
    db: { prisma: { agentTask: store } },
    boot: { mode: "pre_bootstrap_shell" },
    workflow: { enabled: true, discoveryIntervalSeconds: 300 },
    scheduler: { registerWorker: async (queue: string, handle: NonNullable<ReturnType<typeof work.get>>) => work.set(queue, handle),
      enqueueDeduplicated: enqueue, boss: { schedule: vi.fn() } },
  } as unknown as Parameters<typeof createDemoController>[0]);
  await controller.register();
  const issued = Date.now() + 60_000;
  const result = await controller.submit(demoRequest.parse(request), issued);
  expect(result?.status).toBe("QUEUED");
  expect(await controller.submit(demoRequest.parse({ ...request, action: { kind: "oracle_discover" } }), issued)).toBeNull();
  const worker = work.get(MURMUR_QUEUES.DEMO_RUN)!;
  await Promise.all([worker([{ data: { id: result!.id } }]), worker([{ data: { id: result!.id } }])]);
  const retried = await controller.submit(demoRequest.parse(request), issued);
  expect(retried?.id).toBe(result?.id);
  expect(retried?.status).toBe("DISPATCHED");
  expect(enqueue.mock.calls.filter(([queue]) => queue === MURMUR_QUEUES.ECHO_DISCOVER)).toHaveLength(1);
});
