import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createDemoSessions } from "./auth";
import { demoRequest, demoScenarioRequest, type DemoController } from "./controller";

export function createDemoRoutes(deps: {
  controller: DemoController;
  origin: string;
  secret: string | null;
  now?: () => number;
}) {
  const routes = new Hono<{ Variables: { session: { id: string; expiresAt: number } } }>();
  const now = deps.now ?? Date.now;
  const sessions = createDemoSessions(deps.secret, now);
  const requestCounts = new Map<string, { window: number; count: number }>();
  routes.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    if (!deps.controller.enabled()) return c.json({ error: "DEMO_UNAVAILABLE" }, 404);
    if (c.req.header("Origin") !== deps.origin) return c.json({ error: "ORIGIN_REJECTED" }, 403);
    await next();
  });
  routes.post("/login", (c) => {
    const session = sessions.login(c.req.header("Authorization"));
    if (session.status === "ok") return c.json({ token: session.token, expiresAt: session.expiresAt });
    const status = session.status === "unconfigured" ? 503 : session.status === "rate_limited" ? 429 : 401;
    return c.json({ error: session.status.toUpperCase() }, status);
  });
  routes.use("*", async (c, next) => {
    const session = sessions.lookup(c.req.header("Authorization"));
    if (!session) return c.json({ error: "SESSION_REQUIRED" }, 401);
    const window = Math.floor(now() / 60_000);
    for (const [key, value] of requestCounts) if (value.window !== window) requestCounts.delete(key);
    const entry = requestCounts.get(session.id) ?? { window, count: 0 };
    if (c.req.path.endsWith("/logout")) {
      c.set("session", session);
      await next();
      return;
    }
    if (++entry.count > 30) return c.json({ error: "RATE_LIMITED" }, 429);
    requestCounts.set(session.id, entry);
    c.set("session", session);
    await next();
  });
  routes.post("/logout", (c) => {
    const { id } = c.get("session");
    sessions.logout(id);
    requestCounts.delete(id);
    return c.body(null, 204);
  });
  routes.get("/status", async (c) => c.json(await deps.controller.status()));
  routes.get("/runs", async (c) => c.json(await deps.controller.history()));
  routes.get("/scenarios", async (c) => c.json(await deps.controller.scenarios()));
  routes.post("/scenarios", bodyLimit({ maxSize: 2048 }), async (c) => {
    if (c.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      return c.json({ error: "JSON_REQUIRED" }, 415);
    }
    const parsed = demoScenarioRequest.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "INVALID_SCENARIO_REQUEST" }, 400);
    const scenario = await deps.controller.startScenario(parsed.data);
    return scenario ? c.json(scenario, 201) : c.json({ error: "SCENARIO_CONFLICT" }, 409);
  });
  routes.post("/scenarios/:id/close", async (c) => {
    const id = c.req.param("id");
    if (!/^[a-zA-Z0-9_-]{1,88}$/.test(id)) return c.json({ error: "INVALID_SCENARIO" }, 400);
    return await deps.controller.closeScenario(id) ? c.body(null, 204) : c.json({ error: "SCENARIO_CLOSED" }, 409);
  });
  routes.post("/runs/:id/cancel", async (c) => {
    const id = c.req.param("id");
    if (!/^[a-zA-Z0-9_-]{1,88}$/.test(id)) return c.json({ error: "INVALID_RUN" }, 400);
    return await deps.controller.cancel(id) ? c.body(null, 204) : c.json({ error: "RUN_NOT_QUEUED" }, 409);
  });
  routes.get("/replay/:marketId", async (c) => {
    const marketId = c.req.param("marketId");
    if (!/^[a-zA-Z0-9_-]{1,88}$/.test(marketId)) return c.json({ error: "INVALID_MARKET" }, 400);
    const replay = await deps.controller.replay(marketId);
    return replay ? c.json(replay) : c.json({ error: "QA_MARKET_UNAVAILABLE" }, 404);
  });
  routes.post("/runs", bodyLimit({ maxSize: 2048 }), async (c) => {
    if (c.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      return c.json({ error: "JSON_REQUIRED" }, 415);
    }
    const parsed = demoRequest.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "INVALID_WORKFLOW_REQUEST" }, 400);
    const run = await deps.controller.submit(parsed.data, c.get("session").expiresAt);
    return run ? c.json(run, 202) : c.json({ error: "REQUEST_ID_ALREADY_USED" }, 409);
  });
  return routes;
}
