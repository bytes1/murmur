"use client";

import { useTradingQuery } from "@/features/trading/market-data";

type Receipt = { contract: string; explorerUrl: string; transactionHash: string; finalizedAt: string; bundleHash: string;
  bundle: { settlementSignature: string; finalOutcome: string; proposedOutcome: string | null; review: string;
    votesHash: string; votes: { agentId: string; tokenId: string; outcome: string }[] } };

export function ConcordiumReceipt({ marketId }: { marketId: string }) {
  const { data, error } = useTradingQuery<{ receipt: Receipt | null }>(`/api/markets/${encodeURIComponent(marketId)}/concordium-receipt`);
  const receipt = data?.receipt;
  if (!receipt) return <p className="text-xs text-muted-foreground">{error ? "Concordium receipt temporarily unavailable." :
    data ? "No finalized Concordium receipt has been recorded." : "Checking Concordium receipt…"}</p>;
  const { bundle } = receipt;
  return <section className="space-y-2 rounded-lg border bg-card p-4 text-sm">
    <h2 className="font-semibold">Concordium Testnet settlement receipt</h2>
    <p>Final ruling <strong>{bundle.finalOutcome}</strong>{bundle.proposedOutcome && ` · Proposed ${bundle.proposedOutcome}`}</p>
    <p className="text-xs text-muted-foreground">{bundle.review.replaceAll("_", " ").toLowerCase() === "none" ? "Unchallenged" :
      bundle.review.toLowerCase().replaceAll("_", " ")} · Contract {receipt.contract}</p>
    <ul className="flex flex-wrap gap-3 text-xs">{bundle.votes.map((vote) =>
      <li key={vote.tokenId}>{vote.agentId} #{vote.tokenId} · {vote.outcome.toLowerCase()}</li>)}</ul>
    <div className="flex flex-wrap gap-3 text-primary">
      <a target="_blank" rel="noreferrer" href={receipt.explorerUrl}>Concordium receipt on CCDScan</a>
      <a target="_blank" rel="noreferrer" href={`https://explorer.solana.com/tx/${bundle.settlementSignature}?cluster=devnet`}>Solana settlement</a>
      <a href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(receipt, null, 2))}`} download="murmur-settlement-receipt.json">Download receipt JSON</a>
    </div>
    <p className="break-all text-xs text-muted-foreground">Bundle SHA-256 {receipt.bundleHash}</p>
  </section>;
}

export function ConcordiumOracleRecord({ agentId }: { agentId: string }) {
  const { data, error } = useTradingQuery<{ available: boolean; explorerUrl?: string;
    records: { agentId: string; tokenId: string; counts: { agreed: string; disagreed: string; abstained: string; missed: string } | null }[] }>(
    "/api/oracle/concordium-records");
  const record = data?.records.find((row) => row.agentId === agentId);
  if (!data?.available && !error) return null;
  return <section className="space-y-1 rounded-lg border p-3 text-xs">
    <h3 className="font-semibold">Concordium Testnet oracle record</h3>
    {record?.counts ? <dl className="grid grid-cols-2 gap-2">
      {(["agreed", "disagreed", "abstained", "missed"] as const).map((key) => <div key={key}>
        <dt className="capitalize text-muted-foreground">{key}</dt><dd className="font-semibold">{record.counts![key]}</dd>
      </div>)}
    </dl> : <p className="text-muted-foreground">{error ? "Oracle record temporarily unavailable." : "No finalized settlement entries for this oracle."}</p>}
    {record && data?.explorerUrl && <a href={data.explorerUrl} className="text-primary" target="_blank" rel="noreferrer">CIS-8004 token #{record.tokenId} · View records contract</a>}
  </section>;
}
