"use client";

import { getWallets } from "@wallet-standard/app";
import type { StandardConnectFeature, StandardDisconnectFeature, StandardEventsFeature } from "@wallet-standard/features";
import type { SolanaSignMessageFeature, SolanaSignTransactionFeature } from "@solana/wallet-standard-features";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { TradeAction, OutcomeSide } from "@murmur/market-engine";
import {
  confirmTransactionHttpOnly, decodeBase64ToBytes, encodeBase58, encodeBytesToBase64,
  HttpSolanaRpcClient, PREDICT_DEVNET_CONFIG, SOLANA_DEVNET_GENESIS_HASH, Transaction,
} from "@murmur/solana/client";
import { getPublicEnv } from "@/lib/env";
import { ApiError, refreshTradingData, tradingEnv, tradingRequest, useTradingQuery, type WalletFunds } from "./market-data";

const devnet = "solana:devnet" as const;
const rememberedWallet = "murmur.wallet.standard.v1";
type StandardWallet = ReturnType<ReturnType<typeof getWallets>["get"]>[number];
type WalletAccount = StandardWallet["accounts"][number];
type ConnectedWallet = { wallet: StandardWallet; account: WalletAccount };
type Intent =
  | { kind: "swap"; marketId: string; action: TradeAction; side: OutcomeSide; amountInMicro: string; minOutMicro: string; maxSlippageBps: number; quotedAtUnix: number }
  | { kind: "claim"; marketId: string }
  | { kind: "faucet" }
  | { kind: "submit_challenge"; marketId: string; explanation: string; sourceReferences: string[]; supportingObservationValue?: string | null }
  | { kind: "claim_bond"; marketId: string }
  | { kind: "resolve_challenge"; marketId: string; decision: "UPHOLD_PROPOSAL" | "OVERTURN_PROPOSAL" | "NO_QUORUM_DECISION"; explicitOutcome?: "YES" | "NO"; rationale: string };
type PendingSignature = { signature: string; lastValidBlockHeight: number | null; statusPathPrefix?: "/api/trading" | "/api/oracle/actions" };
export type WalletTransaction = {
  status: "authorizing" | "signing" | "confirming" | "confirmed" | "failed" | "unknown";
  message: string; signature?: string;
};
type Prepared =
  | { kind: "faucet"; signature: string }
  | { kind: "pending"; signature: string; lastValidBlockHeight: number }
  | { kind: "transaction"; id: string; transaction: string; lastValidBlockHeight: number; expires: number };
type WalletContextValue = {
  wallets: readonly StandardWallet[]; connection: ConnectedWallet | null; connecting: boolean; error: string;
  walletsReady: boolean;
  discoverWallets: () => void;
  connect: (wallet: StandardWallet) => Promise<void>; disconnect: () => Promise<void>;
  selectAccount: (address: string) => void; busy: boolean; transaction: WalletTransaction | null;
  execute: (intent: Intent) => Promise<void>; recheck: () => Promise<void>;
  sendVillageMessage: <T>(body: unknown, requestId: string) => Promise<T>;
};
const WalletContext = createContext<WalletContextValue | null>(null);
let cachedRpc: { endpoint: string; client: HttpSolanaRpcClient } | null = null;
function getRpc(): HttpSolanaRpcClient {
  const endpoint = getPublicEnv().solanaRpcUrl;
  if (!cachedRpc || cachedRpc.endpoint !== endpoint) {
    cachedRpc = { endpoint, client: new HttpSolanaRpcClient({ endpoint }) };
  }
  return cachedRpc.client;
}

function connectFeature(wallet: StandardWallet) {
  return (wallet.features as Partial<StandardConnectFeature>)["standard:connect"];
}

function messageFeature(wallet: StandardWallet) {
  return (wallet.features as Partial<SolanaSignMessageFeature>)["solana:signMessage"];
}

function transactionFeature(wallet: StandardWallet) {
  return (wallet.features as Partial<SolanaSignTransactionFeature>)["solana:signTransaction"];
}

function pendingKey(address: string, faucet: boolean) {
  return faucet ? `murmur.wallet.faucet.${address}` : `murmur.wallet.pending.${address}`;
}

function readPending(address: string, faucet = false): PendingSignature | null {
  try {
    const raw = localStorage.getItem(pendingKey(address, faucet));
    const data = raw ? JSON.parse(raw) as PendingSignature : null;
    return data && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(data.signature) &&
      (data.lastValidBlockHeight === null || Number.isSafeInteger(data.lastValidBlockHeight)) ? data : null;
  } catch { return null; }
}

function rememberPending(address: string, pending: PendingSignature | null, faucet = false) {
  try {
    const key = pendingKey(address, faucet);
    if (pending) localStorage.setItem(key, JSON.stringify(pending));
    else localStorage.removeItem(key);
  } catch { /* Storage is optional. The runtime also retains submitted intents. */ }
}

function errorText(error: unknown) {
  if (error instanceof Error && /receiving end does not exist|message port closed|extension context invalidated/i.test(error.message)) {
    return "Murmur could not reach the wallet extension. Open or unlock it, then try again. Reload the page if the extension was just updated.";
  }
  if (error instanceof Error && /reject|declin/i.test(error.message)) return "Wallet approval was declined.";
  return error instanceof Error ? error.message : "The wallet action could not be completed.";
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallets, setWallets] = useState<readonly StandardWallet[]>([]);
  const [walletsReady, setWalletsReady] = useState(false);
  const [walletPickerOpened, setWalletPickerOpened] = useState(false);
  const [connection, setConnection] = useState<ConnectedWallet | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [transaction, setTransaction] = useState<(WalletTransaction & { wallet: string }) | null>(null);
  const busyRef = useRef(false);
  const pendingRef = useRef(new Map<string, PendingSignature>());
  const faucetPendingRef = useRef(new Map<string, PendingSignature>());
  const connectionRef = useRef<ConnectedWallet | null>(null);
  const connectAttempt = useRef(0);

  const setConnected = useCallback((next: ConnectedWallet | null) => {
    connectionRef.current = next;
    setConnection(next);
    if (next) {
      const address = next.account.address;
      const pending = readPending(address) ?? readPending(address, true);
      if (pending) setTransaction({ wallet: address, status: "unknown", message: "Check the previous transaction's confirmation.", signature: pending.signature });
    }
  }, []);

  async function connectTo(wallet: StandardWallet) {
    const version = ++connectAttempt.current;
    setConnecting(true);
    setError("");
    try {
      const connector = connectFeature(wallet);
      if (!connector) throw new Error("This wallet does not support Wallet Standard connection.");
      const { accounts } = await connector.connect({ silent: false });
      const account = accounts.find(({ chains }) => chains.includes(devnet)) ?? accounts[0];
      if (!account) throw new Error("The wallet returned no account.");
      if (version !== connectAttempt.current) return;
      setConnected({ wallet, account });
      try { localStorage.setItem(rememberedWallet, JSON.stringify({ name: wallet.name, address: account.address })); } catch {}
    } catch (problem) {
      if (version === connectAttempt.current) setError(errorText(problem));
    } finally {
      if (version === connectAttempt.current) setConnecting(false);
    }
  }

  useEffect(() => {
    let stored: { name?: string; address?: string } | null = null;
    try { stored = JSON.parse(localStorage.getItem(rememberedWallet) ?? "null"); } catch {}
    if (!walletPickerOpened && !stored?.address) return;

    const registry = getWallets();
    const discover = () => {
      const options = registry.get().filter((wallet) => connectFeature(wallet) && wallet.chains.some((chain) => chain.startsWith("solana:")));
      setWallets(options);
      setWalletsReady(true);
      if (!stored || connectionRef.current || connectAttempt.current > 0) return;
      const remembered = options.find(({ name }) => name === stored?.name);
      const account = remembered?.accounts.find(({ address }) => address === stored?.address);
      // Wallet Standard accounts already authorized for this origin can be reused without a bridge request.
      if (remembered && account) setConnected({ wallet: remembered, account });
    };
    discover();
    const stopRegister = registry.on("register", discover);
    const stopUnregister = registry.on("unregister", (...removed) => {
      if (connectionRef.current && removed.includes(connectionRef.current.wallet)) setConnected(null);
      discover();
    });
    return () => { stopRegister(); stopUnregister(); };
  }, [walletPickerOpened, setConnected]);

  const activeWallet = connection?.wallet;
  useEffect(() => {
    try {
      return (activeWallet?.features as Partial<StandardEventsFeature> | undefined)?.["standard:events"]?.on("change", ({ accounts }) => {
        const current = connectionRef.current;
        if (!accounts || !current || current.wallet !== activeWallet) return;
        const account = accounts.find(({ address }) => address === current.account.address) ??
          accounts.find(({ chains }) => chains.includes(devnet)) ?? accounts[0];
        setConnected(account ? { wallet: current.wallet, account } : null);
      });
    } catch (problem) {
      const timer = window.setTimeout(() => setError(errorText(problem)), 0);
      return () => window.clearTimeout(timer);
    }
  }, [activeWallet, setConnected]);

  async function disconnect() {
    ++connectAttempt.current;
    const active = connectionRef.current;
    setConnected(null);
    setConnecting(false);
    setError("");
    try { localStorage.removeItem(rememberedWallet); } catch {}
    try { await (active?.wallet.features as Partial<StandardDisconnectFeature> | undefined)?.["standard:disconnect"]?.disconnect(); }
    catch (problem) { setError(errorText(problem)); }
  }

  function selectAccount(address: string) {
    const active = connectionRef.current;
    const account = active?.wallet.accounts.find((option) => option.address === address);
    if (!active || !account) return;
    setConnected({ wallet: active.wallet, account });
    try { localStorage.setItem(rememberedWallet, JSON.stringify({ name: active.wallet.name, address })); } catch {}
  }

  function notify(wallet: string, update: WalletTransaction) {
    setTransaction({ wallet, ...update });
  }

  async function reconcile(wallet: string, pending: PendingSignature) {
    const { signature, lastValidBlockHeight } = pending;
    notify(wallet, { status: "confirming", signature, message: "Checking confirmation on Solana devnet…" });
    let result = "unknown";
    try {
      const rpc = getRpc();
      if (lastValidBlockHeight !== null) {
        result = (await confirmTransactionHttpOnly({ rpc, signature, lastValidBlockHeight, policy: { maxTimeoutMs: 18_000 } })).status;
      } else {
        // The upstream faucet owns its blockhash. A null RPC status remains unknown.
        for (let attempt = 0; attempt < 8; attempt++) {
          const [observed] = await rpc.getSignatureStatuses([signature]);
          if (observed?.err) { result = "failed"; break; }
          if (observed?.confirmationStatus === "confirmed" || observed?.confirmationStatus === "finalized") { result = "confirmed"; break; }
          await new Promise((resolve) => setTimeout(resolve, 1250));
        }
      }
    } catch { /* A disconnected RPC gives an unknown outcome. */ }
    if (lastValidBlockHeight !== null) {
      try {
        const prefix = pending.statusPathPrefix ?? "/api/trading";
        const record = await tradingRequest<{ status: string }>(`${prefix}/status/${signature}`);
        if (record.status === "CONFIRMED") result = "confirmed";
        else if (record.status === "FAILED") result = "failed";
      } catch (problem) {
        if (problem instanceof ApiError && problem.status === 404 && result === "expired_unknown") result = "not_broadcast";
      }
    }
    if (result === "confirmed" || result === "failed" || result === "not_broadcast") {
      const faucet = lastValidBlockHeight === null;
      (faucet ? faucetPendingRef : pendingRef).current.delete(wallet);
      rememberPending(wallet, null, faucet);
      notify(wallet, { signature, status: result === "confirmed" ? "confirmed" : "failed",
        message: result === "confirmed" ? "Confirmed on Solana devnet." : result === "not_broadcast" ? "Approval expired before broadcast." : "Solana rejected the transaction." });
      refreshTradingData();
    } else {
      notify(wallet, { signature, status: "unknown", message: lastValidBlockHeight === null
        ? "Faucet confirmation is unresolved. Check the original signature."
        : "Confirmation is unresolved. Check the original signature before placing another order." });
    }
  }

  async function recheck(showTrade = false) {
    const address = connectionRef.current?.account.address;
    if (!address || busyRef.current) return;
    const trade = pendingRef.current.get(address) ?? readPending(address);
    const faucet = faucetPendingRef.current.get(address) ?? readPending(address, true);
    const pending = !showTrade && transaction?.signature === faucet?.signature ? faucet ?? trade : trade ?? faucet;
    if (!address || !pending || busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try { await reconcile(address, pending); } finally { busyRef.current = false; setBusy(false); }
  }

  async function execute(intent: Intent) {
    const active = connectionRef.current;
    if (!active || busyRef.current) return;
    const { wallet, account } = active;
    const address = account.address;
    const stored = pendingRef.current.get(address) ?? readPending(address);
    if (stored && intent.kind === "swap") { await recheck(true); return; }
    const message = messageFeature(wallet);
    const signing = transactionFeature(wallet);
    if (!account.chains.includes(devnet) || !message || !account.features.includes("solana:signMessage") ||
        (intent.kind !== "faucet" && (!signing?.supportedTransactionVersions.includes("legacy") || !account.features.includes("solana:signTransaction")))) {
      notify(address, { status: "failed", message: "Switch to Solana devnet and use a wallet supporting message and transaction signatures." });
      return;
    }
    busyRef.current = true; setBusy(true);
    let pending: PendingSignature | null = null;
    try {
      if (await getRpc().getGenesisHash() !== SOLANA_DEVNET_GENESIS_HASH) throw new Error("The application RPC is not Solana devnet.");
      const assertConnected = () => {
        if (connectionRef.current?.wallet !== wallet || connectionRef.current.account.address !== address) throw new Error("The connected wallet changed. Start again with the current wallet.");
      };
      assertConnected();
      if (intent.kind === "faucet") {
        notify(address, { status: "confirming", message: "Requesting test mUSDC from the PREDICT devnet faucet…" });
        const response = await fetch(PREDICT_DEVNET_CONFIG.faucetUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ wallet: address }),
          signal: AbortSignal.timeout(15_000),
        }).catch(() => {
          refreshTradingData();
          throw new Error("Murmur couldn't reach the PREDICT mUSDC faucet. Check your balance before trying again.");
        });
        const data = await response.json().catch(() => null) as { ok?: boolean; signature?: string; error?: string } | null;
        if (response.status === 429) {
          const retryAfter = response.headers.get("Retry-After") ?? "";
          const seconds = Number(retryAfter) || Math.ceil((Date.parse(retryAfter) - Date.now()) / 1000) || 0;
          const waitText = seconds >= 120 ? `${Math.ceil(seconds / 60)} min` : seconds > 0 ? `${seconds}s` : "later";
          throw new Error(data?.error || `PREDICT faucet rate limit reached on your network. Retry in ${waitText}.`);
        }
        if (!response.ok) {
          throw new Error(response.status === 402 ? "The PREDICT mUSDC faucet is offline." : data?.error || "The PREDICT mUSDC faucet is temporarily unavailable.");
        }
        if (data?.ok !== true || typeof data.signature !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(data.signature)) {
          throw new Error("The PREDICT faucet did not return a valid transaction signature.");
        }
        pending = { signature: data.signature, lastValidBlockHeight: null, statusPathPrefix: "/api/trading" };
        faucetPendingRef.current.set(address, pending);
        rememberPending(address, pending, true);
        await reconcile(address, pending);
        return;
      }
      const isOracleAction =
        intent.kind === "submit_challenge" ||
        intent.kind === "claim_bond" ||
        intent.kind === "resolve_challenge";
      const actionBase = isOracleAction ? "/api/oracle/actions" : "/api/trading";
      const challengePayload = isOracleAction
        ? { ...intent, wallet: address }
        : { ...intent, wallet: address, frontendStage: tradingEnv.appStage };
      const challenge = await tradingRequest<{ id: string; message: string }>(`${actionBase}/challenge`, challengePayload);
      notify(address, { status: "authorizing", message: "Approve the Murmur authorization message in your wallet." });
      const [authorization] = await message.signMessage({ account, message: new TextEncoder().encode(challenge.message) });
      if (!authorization) throw new Error("The wallet returned no authorization signature.");
      assertConnected();
      const prepared = await tradingRequest<Prepared>(`${actionBase}/prepare`, { id: challenge.id, signature: encodeBytesToBase64(authorization.signature) });
      if (prepared.kind !== "transaction") {
        pending = { signature: prepared.signature, lastValidBlockHeight: prepared.kind === "pending" ? prepared.lastValidBlockHeight : null, statusPathPrefix: actionBase };
      } else {
        assertConnected();
        if (!signing || Date.now() >= prepared.expires) throw new Error("The quote expired. Request a fresh quote before signing.");
        notify(address, { status: "signing", message: "Review and sign the devnet transaction in your wallet." });
        const [signed] = await signing.signTransaction({ account, chain: devnet, transaction: decodeBase64ToBytes(prepared.transaction) });
        assertConnected();
        if (!signed) throw new Error("The wallet returned no signed transaction.");
        const tx = Transaction.from(new Uint8Array(signed.signedTransaction));
        if (!tx.signature) throw new Error("The wallet returned an unsigned transaction.");
        pending = { signature: encodeBase58(tx.signature), lastValidBlockHeight: prepared.lastValidBlockHeight, statusPathPrefix: actionBase };
        pendingRef.current.set(address, pending); rememberPending(address, pending);
        try {
          await tradingRequest(`${actionBase}/submit`, { id: prepared.id, signedTransaction: encodeBytesToBase64(signed.signedTransaction) });
        } catch (problem) {
          if (problem instanceof ApiError && problem.status < 500) {
            pending = null; pendingRef.current.delete(address); rememberPending(address, null);
            throw problem;
          }
        }
      }
      if (pending.lastValidBlockHeight !== null) {
        pendingRef.current.set(address, pending);
        rememberPending(address, pending);
      } else {
        faucetPendingRef.current.set(address, pending);
        rememberPending(address, pending, true);
      }
      await reconcile(address, pending);
    } catch (problem) {
      notify(address, { status: pending ? "unknown" : "failed", signature: pending?.signature, message: errorText(problem) });
    } finally { busyRef.current = false; setBusy(false); }
  }

  async function sendVillageMessage<T>(body: unknown, requestId: string): Promise<T> {
    const active = connectionRef.current;
    const signing = active && messageFeature(active.wallet);
    if (!active || !signing || !active.account.chains.includes(devnet) || !active.account.features.includes("solana:signMessage")) {
      throw new Error("Connect a Solana devnet wallet that can sign messages.");
    }
    if (busyRef.current) throw new Error("Finish the current wallet request first.");
    busyRef.current = true;
    setBusy(true);
    try {
      const path = "/api/v1/village/conversations";
      const operation = "village.conversation.v1";
      const raw = JSON.stringify(body);
      const wallet = active.account.address;
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw)));
      const bodySha256 = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
      const challenge = await tradingRequest<{ nonce: string; canonicalMessage: string }>("/api/v1/auth/challenge",
        { wallet, operation, path, requestId, bodySha256 });
      const fields: unknown = JSON.parse(challenge.canonicalMessage);
      if (!Array.isArray(fields) || fields.length !== 14 || fields[0] !== "murmur:external-request:v1" ||
          fields[3] !== devnet || fields[5] !== wallet || fields[6] !== operation || fields[7] !== "POST" ||
          fields[8] !== path || fields[9] !== requestId || fields[10] !== bodySha256 || fields[11] !== challenge.nonce) {
        throw new Error("The wallet prompt did not match this message.");
      }
      if (connectionRef.current !== active) throw new Error("The connected wallet changed.");
      const [signed] = await signing.signMessage({ account: active.account, message: new TextEncoder().encode(challenge.canonicalMessage) });
      if (!signed || connectionRef.current !== active) throw new Error("The wallet signature could not be used.");
      const response = await fetch(tradingEnv.runtimeUrl.replace(/\/+$/, "") + path, {
        method: "POST", body: raw, cache: "no-store", signal: AbortSignal.timeout(35_000),
        headers: { "Content-Type": "application/json", "Murmur-Wallet": wallet, "Murmur-Nonce": challenge.nonce,
          "Murmur-Signature": encodeBytesToBase64(signed.signature), "Murmur-Request-Id": requestId },
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new ApiError(data?.error ?? "Village conversation unavailable.", response.status);
      return data as T;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const value: WalletContextValue = {
    wallets, walletsReady, connection, connecting, error, busy, discoverWallets: () => setWalletPickerOpened(true),
    connect: connectTo, disconnect, selectAccount, execute, recheck, sendVillageMessage,
    transaction: transaction?.wallet === connection?.account.address ? transaction : null,
  };
  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet() {
  const context = useContext(WalletContext);
  if (!context) throw new Error("WalletProvider is required.");
  return context;
}

export function useWalletFunds() {
  const { connection } = useWallet();
  const path = useMemo(() => connection ? `/api/trading/wallet/${connection.account.address}` : null, [connection]);
  return useTradingQuery<WalletFunds>(path);
}
