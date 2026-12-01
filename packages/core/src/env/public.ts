import { z } from "zod";
import { AppStage, parseAppStage } from "../policy/stage";

export const PublicEnvSchema = z.object({
  appStage: z.enum(["qa", "public"]),
  appUrl: z.string().url(),
  runtimeUrl: z.string().url(),
  solanaRpcUrl: z.string().url(),
  pmAmmProgramId: z.string().min(32).max(64),
  collateralMint: z.string().min(32).max(64),
  murmurProgramId: z.string().min(32).max(64).nullable(),
});

export type PublicEnv = z.infer<typeof PublicEnvSchema>;

export interface RawPublicEnvInput {
  NEXT_PUBLIC_APP_STAGE?: string;
  NEXT_PUBLIC_APP_URL?: string;
  NEXT_PUBLIC_RUNTIME_URL?: string;
  NEXT_PUBLIC_SOLANA_RPC_URL?: string;
  NEXT_PUBLIC_PM_AMM_PROGRAM_ID?: string;
  NEXT_PUBLIC_COLLATERAL_MINT?: string;
  NEXT_PUBLIC_MURMUR_PROGRAM_ID?: string;
}

export const DEFAULT_PM_AMM_PROGRAM_ID =
  "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
export const DEFAULT_COLLATERAL_MINT =
  "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";

export function parsePublicEnv(input: RawPublicEnvInput): PublicEnv {
  const appStage: AppStage = parseAppStage(input.NEXT_PUBLIC_APP_STAGE);
  const murmurProgramIdRaw = input.NEXT_PUBLIC_MURMUR_PROGRAM_ID?.trim();

  return PublicEnvSchema.parse({
    appStage,
    appUrl: input.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000",
    runtimeUrl: input.NEXT_PUBLIC_RUNTIME_URL?.trim() || "http://localhost:4000",
    solanaRpcUrl:
      input.NEXT_PUBLIC_SOLANA_RPC_URL?.trim() ||
      "http://localhost:4000/api/rpc",
    pmAmmProgramId:
      input.NEXT_PUBLIC_PM_AMM_PROGRAM_ID?.trim() || DEFAULT_PM_AMM_PROGRAM_ID,
    collateralMint:
      input.NEXT_PUBLIC_COLLATERAL_MINT?.trim() || DEFAULT_COLLATERAL_MINT,
    murmurProgramId:
      murmurProgramIdRaw && murmurProgramIdRaw.length > 0
        ? murmurProgramIdRaw
        : null,
  });
}
