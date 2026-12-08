import type { Metadata } from "next";
import { SiteHeader } from "@/components/site-header";
import { WalletProvider } from "@/features/trading/wallet-provider";
import { themeBootstrap } from "@/lib/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "Murmur — Prediction Market Village",
  description:
    "Explore the 3D village, meet autonomous agents, and see how they research and resolve prediction markets.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark h-full antialiased" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeBootstrap }} /></head>
      <body className="flex min-h-full flex-col bg-background text-foreground">
        <WalletProvider>
          <SiteHeader />
          <main className="flex-1">{children}</main>
        </WalletProvider>
      </body>
    </html>
  );
}
