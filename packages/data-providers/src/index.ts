/**
 * @murmur/data-providers — server-side pluggable EventProvider contracts.
 * Live Pyth authenticated Hermes / Open-Meteo / exchange historical candle
 * validation is executed in Part 02 and wired into Scout/Oracle in Parts 07 & 11.
 */

import type { MarketCategory } from "@murmur/core";
import type { EvidenceRecord } from "@murmur/oracle";

export interface DiscoveredEvent {
  readonly eventId: string;
  readonly providerId: string;
  readonly category: MarketCategory;
  readonly title: string;
  readonly sourceIdentifier: string;
  readonly observationTimestampUtc: string;
  readonly tradingEndAtUtc: string;
}

export interface EvidenceQuery {
  readonly marketId: string;
  readonly sourceIdentifier: string;
  readonly observationTimestampUtc: string;
  readonly maxObservationDelaySeconds: number;
}

export interface EventProvider {
  readonly id: string;
  readonly supportedCategories: readonly MarketCategory[];
  readonly requiresApiKey: boolean;
  discoverEvents(): Promise<DiscoveredEvent[]>;
  fetchEvidence(query: EvidenceQuery): Promise<EvidenceRecord | null>;
}
