import { PgBoss, type Job, type SendOptions } from "pg-boss";
import { withNeonRetry, type NeonDatabaseConfig } from "@murmur/database";

export const MURMUR_QUEUES = Object.freeze({
  HEARTBEAT: "murmur.system.heartbeat",
  SCOUT_DISCOVER: "murmur.scout.discover",
  ECHO_DISCOVER: "murmur.echo.discover",
  MARKET_PIPELINE: "murmur.market.pipeline",
  MARKET_RECOVER: "murmur.market.recover",
  MARKET_CREATE: "murmur.market.create",
  MARKET_FUND: "murmur.market.fund",
  TRADE_EXECUTE: "murmur.trade.execute",
  TRADE_BULL: "murmur.trade.bull",
  TRADE_BEAR: "murmur.trade.bear",
  TRADE_RECOVER: "murmur.trade.recover",
  INDEX_MARKET: "murmur.index.market",
  INDEX_SWEEP: "murmur.index.sweep",
  ORACLE_DISCOVER: "murmur.oracle.discover",
  ORACLE_VOTE: "murmur.oracle.vote",
  ORACLE_AUDIT: "murmur.oracle.audit",
  ORACLE_TIMEOUT: "murmur.oracle.timeout",
  ORACLE_SETTLE: "murmur.oracle.settle",
  ORACLE_REDEEM: "murmur.oracle.redeem",
  TRUST_VERIFY: "murmur.trust.verify",
  TRUST_SWEEP: "murmur.trust.sweep",
  DEMO_RUN: "murmur.demo.run",
  DEMO_RECOVER: "murmur.demo.recover",
  COMMERCE_PAYMENT: "murmur.commerce.payment",
  COMMERCE_RECOVER: "murmur.commerce.recover",
} as const);

export type MurmurQueueName = (typeof MURMUR_QUEUES)[keyof typeof MURMUR_QUEUES];

export interface DurableSchedulerStatus {
  readonly started: boolean;
  readonly schema: string;
  readonly schemaVersion: number | null;
  readonly autonomousSchedulesEnabled: boolean;
  readonly registeredQueues: string[];
  readonly lastError: string | null;
}

export class MurmurDurableScheduler {
  readonly boss: PgBoss;
  private readonly schema: string;
  private started = false;
  private autonomousSchedulesEnabled = false;
  private lastError: string | null = null;
  private readonly registeredQueues = new Set<string>();

  constructor(config: NeonDatabaseConfig) {
    this.schema = config.pgBossSchema;
    /**
     * pg-boss MUST connect via Neon's direct unpooled URL (`DATABASE_URL_UNPOOLED`)
     * into its isolated schema (`pgboss`), with bounded pool size and TLS enabled.
     */
    this.boss = new PgBoss({
      connectionString: config.directUrl,
      schema: config.pgBossSchema,
      application_name: "murmur-pgboss-direct",
      max: config.directPoolMax,
      connectionTimeoutMillis: 15_000,
      ssl: { rejectUnauthorized: true },
      createSchema: true,
      migrate: true,
      schedule: true,
      supervise: true,
    });

    this.boss.on("error", () => {
      this.lastError = "QUEUE_CONNECTION_ERROR";
      console.warn(`[@murmur/runtime:pg-boss] error: ${this.lastError}`);
    });
  }

  async start(opts: { enableAutonomousSchedules: boolean }): Promise<void> {
    if (this.started) return;
    await withNeonRetry(() => this.boss.start());
    this.started = true;
    this.autonomousSchedulesEnabled = opts.enableAutonomousSchedules;

    // Ensure all core durable queues exist with deterministic retry, backoff & exclusive singletonKey policy.
    for (const queueName of Object.values(MURMUR_QUEUES)) {
      const existing = await withNeonRetry(() => this.boss.getQueue(queueName));
      if (existing && existing.policy !== "exclusive") {
        if (existing.totalCount === 0) {
          await withNeonRetry(() => this.boss.deleteQueue(queueName));
        } else {
          console.warn(
            `[@murmur/runtime:pg-boss] queue ${queueName} has policy=${existing.policy} with ${existing.totalCount} stored jobs; leaving intact.`,
          );
        }
      }
      await withNeonRetry(() =>
        this.boss.createQueue(queueName, {
          policy: "exclusive",
          retryLimit: 3,
          retryDelay: 5,
          retryBackoff: true,
          expireInSeconds: 300,
        }),
      );
      this.registeredQueues.add(queueName);
    }

    // Autonomous recurring schedules remain strictly disabled until release gates pass.
    if (!opts.enableAutonomousSchedules) {
      for (const queueName of [
        MURMUR_QUEUES.SCOUT_DISCOVER,
        MURMUR_QUEUES.TRADE_EXECUTE,
        MURMUR_QUEUES.ORACLE_SETTLE,
      ]) {
        await this.boss.unschedule(queueName).catch(() => undefined);
      }
    }
  }

  async enqueueDeduplicated<T extends object>(
    queueName: string,
    idempotencyKey: string,
    payload: T,
    options: Omit<SendOptions, "singletonKey"> = {},
  ): Promise<string | null> {
    if (!this.started) {
      throw new Error("MurmurDurableScheduler must be started before enqueueing jobs.");
    }
    if (!this.registeredQueues.has(queueName)) {
      await withNeonRetry(() =>
        this.boss.createQueue(queueName, {
          policy: "exclusive",
          retryLimit: options.retryLimit ?? 3,
          retryDelay: options.retryDelay ?? 2,
          retryBackoff: options.retryBackoff ?? true,
        }),
      );
      this.registeredQueues.add(queueName);
    }
    return withNeonRetry(() =>
      this.boss.send(queueName, payload, {
        retryLimit: 3,
        retryDelay: 2,
        retryBackoff: true,
        ...options,
        singletonKey: idempotencyKey,
      }),
    );
  }

  async registerWorker<T extends object>(
    queueName: string,
    handler: (jobs: Job<T>[]) => Promise<void>,
    opts: { batchSize?: number; pollingIntervalSeconds?: number } = {},
  ): Promise<string> {
    if (!this.started) {
      throw new Error("MurmurDurableScheduler must be started before registering workers.");
    }
    if (!this.registeredQueues.has(queueName)) {
      await withNeonRetry(() =>
        this.boss.createQueue(queueName, {
          policy: "exclusive",
          retryLimit: 3,
          retryDelay: 2,
          retryBackoff: true,
        }),
      );
      this.registeredQueues.add(queueName);
    }
    return this.boss.work<T>(
      queueName,
      {
        batchSize: opts.batchSize ?? 1,
        pollingIntervalSeconds: opts.pollingIntervalSeconds ?? 1,
      },
      handler,
    );
  }

  async getStatus(): Promise<DurableSchedulerStatus> {
    let schemaVersion: number | null = null;
    if (this.started) {
      try {
        schemaVersion = await this.boss.schemaVersion();
      } catch {
        this.lastError = "QUEUE_SCHEMA_CHECK_FAILED";
      }
    }
    return {
      started: this.started,
      schema: this.schema,
      schemaVersion,
      autonomousSchedulesEnabled: this.autonomousSchedulesEnabled,
      registeredQueues: Array.from(this.registeredQueues),
      lastError: this.lastError,
    };
  }

  async stop(): Promise<void> {
    if (!this.started) return;
    this.started = false;
    await this.boss.stop({ graceful: true, timeout: 10_000 });
  }
}
