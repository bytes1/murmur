"use client";

import Link from "next/link";
import { buildConcordiumTxExplorerUrl, formatMicroToHuman } from "@murmur/core";
import { useMarketEvents, useTradingQuery } from "@/features/trading/market-data";

type Amount = { amountAtomic: string; decimals: number; asset: string };
type Service = { name: string; description: string; asset: string | null; priceAtomic: string | null;
  receivingAccount: string | null; payerAccount: string | null; providerRegistryToken: string | null;
  configured: boolean; qaPurchasesEnabled: boolean };
type Payment = Amount & { id: string; status: string; sourceEvent?: { title: string; providerId: string; observationAtUtc: string };
  transactionHash: string | null; paymentFinalized: boolean; reportHash: string | null; proposalId: string | null;
  marketId: string | null; deliveredAt: string | null; sponsorFeeMicroCcd?: string | null };
type Ledger = {
  internalTransfers: Amount[]; reservations: Amount[]; sponsorFeeMicroCcd: string;
  counts: { status: string; count: number }[]; dailyUsedAtomic: string; dailyLimitAtomic: string | null;
};

const amount = ({ amountAtomic, decimals, asset }: Amount) => /^\d{1,35}$/.test(amountAtomic) &&
  Number.isInteger(decimals) && decimals >= 0 && decimals <= 18
  ? `${formatMicroToHuman(BigInt(amountAtomic), decimals, { trimTrailingZeros: true })} ${asset}` : "Unavailable";
const statusLabel = (status: string) => status.toLowerCase().replaceAll("_", " ");

export function CommercePanel({ view = "services", paymentId }: { view?: "services" | "news" | "atlas" | "sage" | "treasury"; paymentId?: string }) {
  useMarketEvents();
  const isAgent = view === "atlas" || view === "sage";
  const catalog = useTradingQuery<{ services: Service[] }>("/api/services");
  const activity = useTradingQuery<{ payments?: Payment[]; payment?: Payment }>(paymentId ? `/api/commerce/payments/${paymentId}` : isAgent ? `/api/agents/${view}/commerce` :
    view === "treasury" ? null : "/api/commerce/payments?limit=12");
  const finance = useTradingQuery<{ ledger: Ledger | null; payerBalance: Omit<Amount, "asset"> | null }>(
    view === "treasury" || isAgent ? "/api/treasury/commerce" : null);
  const service = catalog.data?.services?.[0];
  const ledger = finance.data?.ledger;
  const payments = activity.data?.payment ? [activity.data.payment] : Array.isArray(activity.data?.payments) ? activity.data.payments : [];
  const precision = finance.data?.payerBalance?.decimals ??
    (service?.asset === "CCD" ? 6 : ledger?.internalTransfers.find((entry) => entry.asset === service?.asset)?.decimals);
  const title = { services: "Sage Research Intelligence", news: "Research purchases", atlas: "Atlas service purchases",
    sage: "Sage service provider", treasury: "Concordium service treasury" }[view];

  return <section className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5" aria-label={title}>
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="font-semibold">{title}</h2><p className="text-xs text-muted-foreground">Concordium testnet · x402 v2 exact</p></div>
      {view !== "services" && <Link href="/services" className="text-sm text-primary underline">Agent Services</Link>}
    </header>
    {service ? <div className="space-y-2 text-sm">
      {view !== "treasury" && <p className="text-muted-foreground">{service.description}</p>}
      <p>{service.configured ? service.qaPurchasesEnabled ? "Authorized QA purchases only" : "Purchases paused" : "Awaiting payment and identity configuration"}</p>
      {service.asset && service.priceAtomic && <p>Price {precision === undefined ? `${service.priceAtomic} atomic units of ${service.asset}` :
        amount({ amountAtomic: service.priceAtomic, decimals: precision, asset: service.asset })}</p>}
      {view === "atlas" && service.payerAccount && <p className="break-all">Payment account {service.payerAccount}</p>}
      {view === "sage" && <p className="break-all">{service.receivingAccount ? `Receiving account ${service.receivingAccount}` : "Receiving account pending"}
        {service.providerRegistryToken ? ` · Registry token ${service.providerRegistryToken}` : ""}</p>}
      {view === "sage" && <p className="text-muted-foreground">Registered service provider and supporting workflow roles are separate from Solana execution capabilities.</p>}
    </div> : <p role="status" className="text-sm text-muted-foreground">{catalog.loading ? "Reading service catalog…" : "Service catalog unavailable."}</p>}
    {(view === "treasury" || isAgent) && (ledger ? <dl className="grid gap-3 text-sm sm:grid-cols-2">
      <div><dt className="text-muted-foreground">Finalized first-party {view === "sage" ? "receipts" : "expenses"}</dt>
        <dd>{ledger.internalTransfers.length ? ledger.internalTransfers.map(amount).join(" · ") : "None recorded"}</dd></div>
      <div><dt className="text-muted-foreground">Reserved payment budget</dt>
        <dd>{ledger.reservations.length ? ledger.reservations.map(amount).join(" · ") : "None reserved"}</dd></div>
      {view !== "sage" && <div><dt className="text-muted-foreground">Daily service spending</dt>
        <dd>{ledger.dailyLimitAtomic && service?.asset ? precision === undefined ?
          `${ledger.dailyUsedAtomic} / ${ledger.dailyLimitAtomic} atomic units of ${service.asset}` :
          `${amount({ amountAtomic: ledger.dailyUsedAtomic, decimals: precision, asset: service.asset })} / ${amount({
            amountAtomic: ledger.dailyLimitAtomic, decimals: precision, asset: service.asset })}` : "Limit unconfigured"}</dd></div>}
      {view === "treasury" && <>
        <div><dt className="text-muted-foreground">Atlas available balance</dt><dd>{finance.data?.payerBalance && service?.asset ?
          amount({ ...finance.data.payerBalance, asset: service.asset }) : "Unavailable"}</dd></div>
        <div><dt className="text-muted-foreground">Finalized sponsor fees</dt><dd>{amount({
          amountAtomic: ledger.sponsorFeeMicroCcd, decimals: 6, asset: "CCD",
        })}</dd></div>
      </>}
      {ledger.counts.length > 0 && <div><dt className="text-muted-foreground">Request states</dt><dd>{ledger.counts.map(({ status, count }) =>
        `${count} ${statusLabel(status)}`).join(" · ")}</dd></div>}
    </dl> : <p role="status" className="text-sm text-muted-foreground">{finance.loading ? "Reading ledger…" : "Commerce ledger unavailable."}</p>)}
    {payments.length > 0 ? <ol className="divide-y divide-border">
      {payments.map((payment) => <li key={payment.id} className="space-y-1 py-3 text-sm">
        <div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{payment.sourceEvent?.title ?? "Sage research"}</span>
          <span className="text-muted-foreground">{statusLabel(payment.status)} · {amount(payment)}</span></div>
        <p className="text-xs text-muted-foreground">Atlas → Sage · First-party purchase
          {payment.sourceEvent && ` · ${payment.sourceEvent.providerId}`}</p>
        <div className="flex flex-wrap gap-3 text-xs text-primary">
          {!paymentId && <Link href={`/services/${payment.id}`}>Purchase details</Link>}
          <Link href="/agents#agent-atlas">Buyer: Atlas</Link>
          <Link href="/agents#agent-sage">Provider: Sage</Link>
          {payment.transactionHash && /^[0-9a-f]{64}$/.test(payment.transactionHash) &&
            <a href={buildConcordiumTxExplorerUrl(payment.transactionHash)} target="_blank" rel="noreferrer">
              {payment.paymentFinalized ? "Finalized Concordium payment" : "Concordium transaction"}
            </a>}
          {payment.marketId && <Link href={`/market/${payment.marketId}`}>Published prediction market</Link>}
        </div>
        {payment.sponsorFeeMicroCcd && <p className="text-xs text-muted-foreground">Sponsor fee {amount({
          amountAtomic: payment.sponsorFeeMicroCcd, decimals: 6, asset: "CCD",
        })}</p>}
        {payment.reportHash && <p className="break-all font-mono text-xs text-muted-foreground">Report SHA-256 {payment.reportHash}</p>}
        {payment.proposalId && <p className="break-all text-xs text-muted-foreground">Proposal {payment.proposalId}</p>}
      </li>)}
    </ol> : view !== "treasury" && <p role="status" className="text-sm text-muted-foreground">{activity.loading ? "Reading purchases…" :
      activity.error ? "Purchase history unavailable." : "No recorded purchases."}</p>}
  </section>;
}
