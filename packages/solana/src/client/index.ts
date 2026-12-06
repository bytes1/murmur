/**
 * @murmur/solana/client — browser-safe Solana exports ONLY.
 *
 * Contains verified devnet constants, frozen Part 02/04 authority configuration,
 * HTTP JSON-RPC allowlist definitions, HTTP-only confirmation polling,
 * browser-safe Anchor IDL, PDA helpers, PREDICT pm-AMM client, and tx builders.
 *
 * NEVER import Node-only modules, private RPC URLs, master seeds, or signers here.
 */

export * from "./constants";
export * from "./http-rpc";
export * from "./murmur-pda";
export * from "./predict";
export * from "./murmur-ix";
export * from "./murmur-governance";
export type { Murmur as MurmurProgramIdl } from "./generated/murmur";
export { default as MURMUR_PROGRAM_IDL } from "./generated/murmur.json";
