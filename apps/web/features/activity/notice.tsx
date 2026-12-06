"use client";

import { useEffect, useState } from "react";
import type { Activity } from "./activity";
import { ActivityLinks } from "./history";
import { listenToActivity } from "./stream";

const noticeTypes = new Set(["market.funded_published", "agent.trade_confirmed", "oracle.quorum_reached", "oracle.challenge_detected",
  "oracle.challenge_reviewed", "oracle.market_settled", "commerce.payment_finalized", "AGENT_REVOKED"]);
export function ActivityNotice() {
  const [notice, setNotice] = useState<Activity | null>(null);
  useEffect(() => {
    let dismiss: ReturnType<typeof setTimeout> | undefined;
    const stop = listenToActivity((events, live) => {
      if (!live) return;
      const event = events.findLast((item) => noticeTypes.has(item.type) && Date.now() - Date.parse(item.createdAt) <= 30_000 &&
        (item.status === "confirmed" || item.type === "oracle.quorum_reached" || item.type === "AGENT_REVOKED"));
      if (!event) return;
      clearTimeout(dismiss);
      setNotice(event);
      dismiss = setTimeout(() => setNotice(null), 8000);
    });
    return () => { stop(); clearTimeout(dismiss); };
  }, []);
  return <div aria-live="polite" aria-atomic="true" className="pointer-events-none absolute bottom-20 right-3 z-20 max-w-[15rem] text-sm">
    {notice && <div className="pointer-events-auto space-y-1 rounded border bg-card px-3 py-2 shadow-lg">
      <div className="flex gap-3"><p>{notice.summary}</p><button className="text-muted-foreground" aria-label="Dismiss activity notice" onClick={() => setNotice(null)}>×</button></div>
      <ActivityLinks item={notice} />
    </div>}
  </div>;
}
