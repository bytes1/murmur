export type ReputationLocation = { index: string; moduleRef: string };

export function readReputationLocation(env: Record<string, string | undefined>): ReputationLocation | null {
  const index = env.CONCORDIUM_REPUTATION_CONTRACT_INDEX?.trim();
  const moduleRef = env.CONCORDIUM_REPUTATION_MODULE_REF?.trim();
  return index && /^[1-9]\d{0,19}$/.test(index) && BigInt(index) <= 0xffffffffffffffffn &&
    moduleRef && /^[a-f0-9]{64}$/.test(moduleRef) ? { index, moduleRef } : null;
}
