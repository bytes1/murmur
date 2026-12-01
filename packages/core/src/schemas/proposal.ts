import { z } from "zod";
import { DecimalStringSchema } from "../types/amounts";

export const MARKET_CATEGORIES = [
  "crypto",
  "sports",
  "politics",
  "weather",
  "science",
  "tech",
] as const;

export type MarketCategory = (typeof MARKET_CATEGORIES)[number];

export const MarketCategorySchema = z.enum(MARKET_CATEGORIES);

export const MARKET_MECHANISMS = ["AMM", "ORDERBOOK", "HYBRID"] as const;
export type MarketMechanism = (typeof MARKET_MECHANISMS)[number];

export const MarketMechanismSchema = z.enum(MARKET_MECHANISMS);

export const COMPARISON_OPERATORS = ["GT", "GTE", "LT", "LTE"] as const;
export type ComparisonOperator = (typeof COMPARISON_OPERATORS)[number];

export const ResolutionRuleSchema = z.object({
  providerId: z.string().min(1),
  sourceIdentifier: z.string().min(1),
  metric: z.string().min(1),
  operator: z.enum(COMPARISON_OPERATORS),
  /** Fixed-point decimal string to avoid floating-point ambiguity. */
  thresholdDecimal: z.string().regex(/^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/),
  observationTimestampUtc: z.string().datetime(),
  maxObservationDelaySeconds: z.number().int().min(0).max(3600),
  missingDataPolicy: z.enum(["ABSTAIN_UNKNOWN_AND_ESCALATE"]),
  policyVersion: z.string().min(1),
});

export type ResolutionRule = z.infer<typeof ResolutionRuleSchema>;

export const MarketProposalSchema = z.object({
  eventId: z.string().min(1),
  category: MarketCategorySchema,
  title: z.string().min(8).max(180),
  /** Upstream PREDICT market name respects 64 UTF-8 byte limit. */
  upstreamShortName: z
    .string()
    .min(3)
    .refine((value) => new TextEncoder().encode(value).byteLength <= 64, {
      message: "upstreamShortName must be <= 64 UTF-8 bytes",
    }),
  description: z.string().min(16).max(2000),
  outcomes: z.tuple([z.literal("YES"), z.literal("NO")]),
  tradingEndAtUtc: z.string().datetime(),
  observationTimestampUtc: z.string().datetime(),
  resolutionRules: ResolutionRuleSchema,
  rulesHash: z.string().regex(/^[0-9a-f]{64}$/),
  initialProbabilityBps: z.number().int().min(500).max(9500),
  liquidityMicro: DecimalStringSchema,
  preferredMechanism: MarketMechanismSchema,
  mechanismRationale: z.string().min(8).max(500),
  evidenceIds: z.array(z.string().min(1)),
  sourceIdentifiers: z.array(z.string().min(1)).min(1),
  policyVersion: z.string().min(1),
});

export type MarketProposal = z.infer<typeof MarketProposalSchema>;
