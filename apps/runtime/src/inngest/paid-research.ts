import { createCommerceChain } from "../commerce/concordium";
import { CommerceError, parseCommerceConfig } from "../commerce/config";
import { createCommerceIdentity } from "../commerce/identity";
import { createCommerceService, type CommerceService } from "../commerce/service";
import { PolicyRejection, WorkflowBlocked } from "../workflows/proposals";
import type { InngestRuntimeContext } from "./context";
import type { MarketCycleStepTools } from "./market-cycle";

export function workflowCommerce(ctx: InngestRuntimeContext) {
  if (ctx.commerce) return ctx.commerce;
  const config = parseCommerceConfig(ctx.env, ctx.runtime.appOrigin);
  return createCommerceService({ db: ctx.db, runtime: ctx.runtime, config, workflow: ctx.workflowConfig, model: ctx.model,
    chain: createCommerceChain(config), identity: createCommerceIdentity(config, ctx.runtime, ctx.keeper, ctx.boot) });
}

type RunCommerce = <T>(run: (commerce: ReturnType<typeof workflowCommerce>) => Promise<T>) => Promise<T>;
export type WorkflowCommerce = Pick<CommerceService, "authorize" | "run" | "consume" | "purchaseStatus" | "recoverSubmitted">;

export async function purchaseWorkflowResearch(step: MarketCycleStepTools, run: RunCommerce, taskId: string, sourceEventId: string) {
  const authorization = await step.run("authorize-concordium-research", () => run((service) =>
    service.authorize(sourceEventId, taskId)));
  for (let attempt = 0; attempt < 9; attempt++) {
    const result = await step.run(`concordium-research-${attempt}`, () => run(async (service) => {
      await service.run(authorization.requestId, taskId);
      const status = await service.purchaseStatus(authorization.requestId);
      if (["SERVICE_DELIVERED", "SERVICE_CONSUMED"].includes(status.status)) {
        try {
          return { status, research: await service.consume(sourceEventId) };
        } catch (error) {
          if (!(error instanceof WorkflowBlocked || error instanceof PolicyRejection || error instanceof CommerceError)) throw error;
          // Inngest serializes step output across invocations. Preserve a known block as data.
          return { status, research: null, blockedReason: error.code };
        }
      }
      return { status, research: null };
    }));
    if (result.research) return result.research;
    if (result.blockedReason) throw new WorkflowBlocked(result.blockedReason);
    if (["PAYMENT_FAILED", "EXPIRED", "BLOCKED"].includes(result.status.status)) {
      throw new CommerceError(result.status.reason ?? "PAID_RESEARCH_FAILED");
    }
    if (attempt < 8) await step.sleep(`wait-concordium-research-${attempt}`, "45s");
  }
  throw new CommerceError("PAID_RESEARCH_AWAITING_FINALIZATION");
}
