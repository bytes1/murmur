import type { Metadata } from "next";
import { SiteHeader } from "@/components/site-header";
import { getPublicEnv } from "@/lib/env";
import { WalletProvider } from "@/features/trading/wallet-provider";
import { themeBootstrap } from "@/lib/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "Murmur — Autonomous Prediction-Market Village (Devnet / Testnet)",
  description:
    "Interactive 3D village of autonomous prediction-market agents on Solana devnet (PREDICT pm-AMM) and Concordium testnet.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const publicEnv = getPublicEnv();

  return (
    <html lang="en" className="dark h-full antialiased" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeBootstrap }} /></head>
      <body className="flex min-h-full flex-col bg-background text-foreground">
        <WalletProvider>
          <SiteHeader appStage={publicEnv.appStage} />
          <main className="flex-1">{children}</main>
        </WalletProvider>
        <footer className="border-t border-border/80 bg-sidebar">
          <div className="mx-auto flex w-full max-w-7xl flex-col gap-2 px-4 py-5 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <p>
              Murmur runs strictly on <span className="text-foreground">Solana devnet</span>{" "}
              and <span className="text-foreground">Concordium testnet</span>. No real funds or
              mainnet deployment.
            </p>
            <p className="font-mono text-[11px] text-muted-foreground">
              {publicEnv.appStage === "qa" ? "QA environment" : "Public testnet"}
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
