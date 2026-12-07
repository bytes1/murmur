import type { MarketCategory } from "@murmur/core";
import type { EvidenceRecord } from "@murmur/oracle";

export type ObservationSelection =
  | "EXACT_CANDLE_CLOSE"
  | "FIRST_UPDATE_AT_OR_AFTER"
  | "LATEST_STATION_REPORT_AT_OR_BEFORE"
  | "MATCH_FINAL_RESULT"
  | "DAILY_PUBLICATION_COUNT";
export type DataProviderId =
  | "coinbase-exchange"
  | "pyth-hermes"
  | "nws-station"
  | "espn-scoreboard"
  | "federal-register";

export interface SourceObservation {
  readonly sourceUrl: string;
  readonly observedAtUtc: string;
  readonly rawBytesSha256: string;
  readonly value: string;
  readonly unit: "USD" | "C" | "WIN" | "DOCS";
  readonly confidence?: string;
}

export interface DiscoveredEvent {
  readonly eventId: string;
  readonly providerId: DataProviderId;
  readonly category: MarketCategory;
  readonly title: string;
  readonly sourceIdentifier: string;
  readonly subject: string;
  readonly observationTimestampUtc: string;
  readonly tradingEndAtUtc: string;
  readonly observationSelection: ObservationSelection;
  readonly maxObservationDelaySeconds: number;
  readonly referenceKind: "observed" | "forecast";
  readonly reference: SourceObservation;
  readonly historicalCheck: SourceObservation;
}

export interface EvidenceQuery {
  readonly marketId: string;
  readonly sourceIdentifier: string;
  readonly observationTimestampUtc: string;
  readonly maxObservationDelaySeconds: number;
}

export interface EventProvider {
  readonly id: DataProviderId;
  readonly supportedCategories: readonly MarketCategory[];
  readonly requiresApiKey: boolean;
  discoverEvents(now?: Date): Promise<DiscoveredEvent[]>;
  fetchEvidence(query: EvidenceQuery): Promise<(EvidenceRecord & SourceObservation) | null>;
  health(): Promise<"available" | "no-data" | "unavailable">;
}

export * from "./providers";
export * from "./historical";
