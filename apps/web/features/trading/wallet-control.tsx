"use client";

import Image from "next/image";
import Link from "next/link";
import { useId, useRef, useState } from "react";
import {
  ArrowRight, ArrowUpRight, Backpack, Check, ChevronDown, ChevronRight, Copy,
  Ghost, LoaderCircle, LogOut, ShieldCheck, Sun, Wallet, X,
} from "lucide-react";
import { formatMicroToHuman } from "@murmur/core";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { explorer } from "./market-data";
import { useWallet, useWalletFunds } from "./wallet-provider";

const installOptions = [
  { name: "Phantom", url: "https://phantom.com/download", icon: Ghost, tone: "bg-violet-200 text-violet-800" },
  { name: "Solflare", url: "https://www.solflare.com/download/", icon: Sun, tone: "bg-amber-200 text-amber-900" },
  { name: "Backpack", url: "https://backpack.app/download", icon: Backpack, tone: "bg-rose-200 text-rose-800" },
];

const tileClass = "group flex min-h-16 min-w-0 items-center gap-3 rounded-xl border border-border bg-background/50 px-3 py-2.5 text-left transition-colors hover:border-primary/45 hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

function WalletIcon({ name, src }: { name: string; src?: string }) {
  const brand = installOptions.find((option) => option.name.toLowerCase() === name.toLowerCase());
  const Icon = brand?.icon ?? Wallet;
  return <span className={cn("relative grid size-9 shrink-0 place-items-center overflow-hidden rounded-[10px]",
    brand?.tone ?? "bg-primary/12 text-primary")}>
    <Icon className="size-[18px]" aria-hidden="true" />
    {src && /^data:image\/(svg\+xml|png|webp|gif|jpeg)[;,]/i.test(src) && (
      <Image src={src} alt="" width={36} height={36} unoptimized className="absolute inset-0 size-full object-cover"
        onError={(event) => { event.currentTarget.hidden = true; }} />
    )}
  </span>;
}

export function WalletControl({ className, compact = false }: { className?: string; compact?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogId = useId();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showInstall, setShowInstall] = useState(false);
  const { wallets, walletsReady, connection, discoverWallets, connect, disconnect, connecting, selectAccount, error } = useWallet();
  const funds = useWalletFunds();
  const address = connection?.account.address;
  const devnet = connection?.account.chains.includes("solana:devnet");
  const label = address ? `${address.slice(0, 4)}…${address.slice(-4)}` : "Connect wallet";
  const missing = installOptions.filter((option) => !wallets.some((wallet) => wallet.name.toLowerCase() === option.name.toLowerCase()));
  const showDownloads = walletsReady && missing.length > 0 && (!wallets.length || showInstall);
  const close = () => dialog.current?.close();

  return <>
    <Button type="button" size="sm" variant={connection ? "outline" : "default"}
      className={cn("gap-2", compact && "max-[374px]:w-9 max-[374px]:px-0", className)}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={dialogId} aria-label={label}
      onClick={() => {
        discoverWallets();
        dialog.current?.showModal();
        setOpen(true);
      }}>
      <Wallet className={cn("size-4", connection && "text-primary")} aria-hidden="true" />
      <span className={cn(compact && "max-[374px]:sr-only")}>{label}</span>
    </Button>
    <dialog id={dialogId} ref={dialog} aria-labelledby={`${dialogId}-title`} aria-describedby={`${dialogId}-description`}
      className="wallet-dialog m-auto max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-[34rem] overflow-y-auto rounded-2xl border bg-card p-0 text-card-foreground shadow-2xl backdrop:bg-slate-950/45 backdrop:backdrop-blur-[3px] dark:backdrop:bg-slate-950/65"
      onClose={() => { setOpen(false); setCopied(false); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div>
        <header className="flex items-start gap-3.5 border-b bg-primary/5 px-4 py-4 sm:px-6 sm:py-5">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-primary/25 bg-primary/12 text-primary">
            <Wallet className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id={`${dialogId}-title`} className="text-lg leading-tight font-semibold tracking-tight sm:text-xl">
              {connection ? "Your wallet" : "Connect a wallet"}
            </h2>
            <p id={`${dialogId}-description`} className="mt-1 text-xs text-muted-foreground">
              {connection ? "Manage your account and balances." : "Choose a Solana wallet to get started."}
            </p>
          </div>
          <Button type="button" variant="ghost" size="icon" aria-label="Close wallet options"
            className="-mr-1 -mt-1 text-muted-foreground" onClick={close}><X /></Button>
        </header>

        <div className="space-y-4 px-4 py-4 sm:px-6 sm:py-5">
          {connection && address && (
            <section aria-label="Connected wallet" className="overflow-hidden rounded-xl border border-primary/25 bg-primary/[0.04]">
              <div className="flex items-center gap-3 p-3">
                <WalletIcon name={connection.wallet.name} src={connection.wallet.icon} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{connection.wallet.name}</p>
                  <code className="block truncate text-xs text-muted-foreground" title={address}>{label}</code>
                </div>
                <Button type="button" size="icon-sm" variant="ghost" aria-label="Copy wallet address" title="Copy wallet address" onClick={() => {
                  if (navigator.clipboard) void navigator.clipboard.writeText(address).then(() => setCopied(true), () => setCopied(false));
                }}>{copied ? <Check className="text-primary" /> : <Copy />}</Button>
                <a href={explorer(`address/${address}`)} target="_blank" rel="noreferrer" aria-label="Wallet on Solana Explorer"
                  title="Wallet on Solana Explorer" className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
                  <ArrowUpRight className="size-4" />
                </a>
              </div>
              {copied && <span role="status" className="sr-only">Address copied</span>}
              {connection.wallet.accounts.length > 1 && <label className="flex flex-wrap items-center gap-2 px-3 pb-3 text-xs text-muted-foreground">
                Wallet account
                <select value={address} onChange={(event) => { setCopied(false); selectAccount(event.target.value); }}
                  className="min-w-0 flex-1 rounded-md border bg-card p-1.5 text-foreground">
                  {connection.wallet.accounts.map((account) => <option key={account.address} value={account.address}>
                    {account.label || `${account.address.slice(0, 8)}…${account.address.slice(-6)}`}
                  </option>)}
                </select>
              </label>}
              {!devnet && <p className="border-t px-3 py-2 text-xs text-trading-warn">Switch your wallet to Solana devnet to trade.</p>}
              <dl className="grid grid-cols-2 divide-x border-t text-sm tabular-nums">
                <div className="min-w-0 px-3 py-2.5">
                  <dt className="text-xs text-muted-foreground">SOL</dt>
                  <dd className="break-all font-medium">{funds.data ? formatMicroToHuman(BigInt(funds.data.solLamports), 9, { trimTrailingZeros: true }) : "—"}</dd>
                </div>
                <div className="min-w-0 px-3 py-2.5">
                  <dt className="text-xs text-muted-foreground">mUSDC</dt>
                  <dd className="break-all font-medium">{funds.data ? formatMicroToHuman(BigInt(funds.data.collateralMicro), 6, { trimTrailingZeros: true }) : "—"}</dd>
                </div>
              </dl>
              {funds.error && <p className="border-t px-3 py-2 text-xs text-muted-foreground">{funds.error}</p>}
            </section>
          )}

          {!walletsReady && <p role="status" className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" /> Finding wallets…
          </p>}
          {wallets.length > 0 && <section aria-label="Detected wallets" className="space-y-2">
            <h3 className="text-sm font-medium">{connection ? "Switch wallet" : "Detected wallets"}</h3>
            <div className="grid gap-2 min-[420px]:grid-cols-2">
              {wallets.map((wallet, index) => {
                const current = connection?.wallet === wallet;
                const action = current ? "Reconnect" : connection ? "Switch to" : "Connect";
                return <button key={`${wallet.name}-${index}`} type="button"
                  disabled={connecting}
                  aria-label={`${action} ${wallet.name}`}
                  className={cn(tileClass, current && "border-primary/35 bg-primary/5", "disabled:cursor-wait disabled:opacity-60")}
                  onClick={() => { setCopied(false); void connect(wallet); }}>
                  <WalletIcon name={wallet.name} src={wallet.icon} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold" title={wallet.name}>{wallet.name}</span>
                    <span className={cn("block text-xs text-muted-foreground", current && "text-primary")}>{current ? "Connected" : action}</span>
                  </span>
                  {current ? <Check className="size-4 shrink-0 text-primary" /> : <ChevronRight className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" />}
                </button>;
              })}
            </div>
          </section>}
          {connecting && <p role="status" className="flex items-center gap-2 text-xs text-primary">
            <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" /> Approve the connection in your wallet.
          </p>}
          {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-xs text-destructive">{error}</p>}

          {wallets.length > 0 && missing.length > 0 && (
            <button type="button" onClick={() => setShowInstall(!showInstall)}
              aria-expanded={showInstall} aria-controls={`${dialogId}-install`}
              className="flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-left text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
              {showInstall ? "Hide install options" : "Show install options"}
              <ChevronDown className={cn("size-4 transition-transform motion-reduce:transition-none", showInstall && "rotate-180")} />
            </button>
          )}
          {showDownloads && <section id={`${dialogId}-install`} aria-label="Get a wallet" className="space-y-2">
            {!wallets.length && <div className="mb-2.5">
              <h3 className="text-sm font-medium">No wallets detected</h3>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Install a wallet, then return here. On your phone, open Murmur in your wallet’s browser.</p>
            </div>}
            <div className="grid gap-2 min-[420px]:grid-cols-2 sm:grid-cols-3">
              {missing.map((wallet) => <a key={wallet.name} href={wallet.url} target="_blank" rel="noreferrer"
                className={cn(tileClass, "sm:gap-2 sm:px-2.5")} aria-label={`Get ${wallet.name}`}>
                <WalletIcon name={wallet.name} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{wallet.name}</span>
                  <span className="block text-xs text-muted-foreground">Get wallet</span>
                </span>
                <ArrowUpRight className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
              </a>)}
            </div>
          </section>}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t bg-background/35 px-4 py-3 sm:px-6">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="size-4 text-primary" aria-hidden="true" /> Solana devnet
          </span>
          {connection && <div className="flex items-center gap-2">
            <Link href="/portfolio" onClick={close} className="inline-flex items-center gap-1 px-1 text-xs font-medium text-primary hover:underline">
              Portfolio <ArrowRight className="size-3.5" />
            </Link>
            <Button type="button" size="sm" variant="ghost" className="text-xs text-muted-foreground"
              onClick={() => { setCopied(false); void disconnect(); }}><LogOut className="size-3.5" /> Disconnect</Button>
          </div>}
        </footer>
      </div>
    </dialog>
  </>;
}
