import Link from "next/link";
import { Compass } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getInitialFrontendStagePolicy } from "@/lib/env";

export default function PortfolioPage() {
  const stagePolicy = getInitialFrontendStagePolicy();

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              Treasury & Devnet Portfolio
            </h1>
            <Badge
              variant="outline"
              className="border-amber-500/40 bg-amber-500/10 font-mono text-[10px] uppercase text-amber-300"
            >
              Solana Devnet Only
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Treasury operations (Mint liquidity reserve stewardship), Solana devnet wallet
            access, mUSDC collateral details, and guaranteed position recovery rights.
          </p>
        </div>
        <Link
          href="/village"
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25"
        >
          <Compass className="h-3.5 w-3.5" />
          Return to Village
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Wallet Connection Status</CardTitle>
            <CardDescription>Not connected · Devnet wallet access coming soon</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted-foreground">
            <p>
              Exploring Murmur Village never requires a wallet. User trades are always signed
              client-side on Solana devnet and confirmed through our HTTP JSON-RPC gateway.
            </p>
            <p className="font-mono text-[11px] text-foreground">
              Balances: connect a Solana devnet wallet once trading opens to inspect SOL & mUSDC.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Position Recovery Guarantee</CardTitle>
            <CardDescription>Protocol-enforced recovery policy</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted-foreground">
            <p>
              Even during QA staging, stage mismatch, or incident rollback, Murmur preserves lawful
              evidence submission, challenge filing, bond recovery, settlement triggering, and
              redemption of existing positions.
            </p>
            <p className="font-mono text-[11px] text-emerald-300">
              Redeem Existing Positions: {stagePolicy.canRedeemExistingPosition ? "OPEN" : "BLOCKED"} ·
              Claim Challenge Bonds: {stagePolicy.canClaimChallengeBond ? "OPEN" : "BLOCKED"}
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
