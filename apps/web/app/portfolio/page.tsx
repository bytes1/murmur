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
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Devnet Portfolio & Wallet
          </h1>
          <Badge
            variant="outline"
            className="border-amber-500/40 bg-amber-500/10 font-mono text-[10px] uppercase text-amber-300"
          >
            Solana Devnet Only
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          Wallet Standard (Phantom / Solflare), isolated devnet-only burner wallet, mUSDC faucet,
          real chain balances, and position claims connect in Part 06.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Wallet Connection Status</CardTitle>
            <CardDescription>Not connected (Part 01 shell)</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted-foreground">
            <p>
              Browser navigation never requires a wallet. User trades are always signed client-side
              and confirmed via HTTP polling against `/api/rpc`.
            </p>
            <p className="font-mono text-[11px] text-foreground">
              Balances: connect wallet in Part 06 to query live devnet SOL & mUSDC.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Position Recovery Guarantee</CardTitle>
            <CardDescription>Centralized section 7.1 stage policy</CardDescription>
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
