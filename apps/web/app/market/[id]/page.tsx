import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default async function MarketDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="font-mono text-[10px]">
              MARKET DETAIL
            </Badge>
            <span className="font-mono text-xs text-muted-foreground">{id}</span>
          </div>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">
            Market record not found on devnet
          </h1>
        </div>

        <Link
          href="/markets/crypto"
          className="rounded-md border border-border bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground hover:bg-secondary/80"
        >
          Return to Markets
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_360px]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Rules, Chart & Oracle Evidence</CardTitle>
            <CardDescription>
              Canonical rules hash, time-aware AMM probability history, and oracle evidence will
              populate here directly from confirmed Solana devnet state.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            No governed market with identifier <code className="text-foreground">{id}</code> is
            indexed yet. Live market lookup and PREDICT pm-AMM quotes appear automatically once
            published on Solana devnet.
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Trade Panel</CardTitle>
            <CardDescription>
              Signed user transactions via HTTP-only RPC gateway
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted-foreground">
            <p>
              Binary YES / NO swaps, fee-aware quotes, slippage guards, and mUSDC claim flows
              activate once wallet connection and live governed markets are enabled.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
