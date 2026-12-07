import type { Activity } from "../../activity/activity";
import type { VillageMarketFollow } from "../types/village";

export function matchesMarketActivity(item: Activity, selected: VillageMarketFollow) {
  return Boolean((selected.workflowId && item.workflowId === selected.workflowId) ||
    (selected.marketId && item.marketId === selected.marketId) ||
    (selected.sourceEventId && item.sourceEventId === selected.sourceEventId));
}

export function labelVillageStatus(value: string) {
  return value.toLowerCase().replace(/_/g, " ").replace(/^\w/, (letter) => letter.toUpperCase());
}
