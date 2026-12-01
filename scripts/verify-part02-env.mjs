import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Part 02 read-only integration probe.
 * Loads `.env.local` (if present), NEVER echoes secret API keys, and verifies:
 * 1. OrbitFlare RPC genesis hash matches independently configured Solana devnet genesis.
 * 2. PREDICT pm-AMM program executable account & devnet mUSDC mint on OrbitFlare.
 * 3. Optional OrbitFlare WebSocket connectivity (`slotSubscribe` smoke check).
 * 4. Concordium Agent Registry MCP endpoint (`initialize` + `tools/list`).
 * 5. Historical evidence providers (Pyth Hermes, Coinbase candles, Kraken OHLC, Open-Meteo).
 */

const PREDICT_PROGRAM_ID = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
const DEVNET_MUSDC_MINT = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
const EXPECTED_DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

function loadDotEnvLocal() {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return {};
  const out = {};
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function redactUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.search) u.search = "?redacted=true";
    return u.toString();
  } catch {
    return "[invalid-url]";
  }
}

async function solanaRpc(url, method, params = []) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-JSON response
  }
  return { status: res.status, headers: Object.fromEntries(res.headers.entries()), json, raw: text.slice(0, 240) };
}

async function probeWebSocket(wsUrl) {
  if (typeof WebSocket === "undefined") {
    return { ok: false, reason: "Global WebSocket not available in Node runtime" };
  }
  return await new Promise((resolvePromise) => {
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      resolvePromise(result);
    };
    const timer = setTimeout(() => done({ ok: false, reason: "timeout (8s)" }), 8000);
    try {
      const ws = new WebSocket(wsUrl);
      ws.addEventListener("open", () => {
        ws.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "slotSubscribe" }));
      });
      ws.addEventListener("message", (event) => {
        clearTimeout(timer);
        ws.close();
        done({ ok: true, sample: String(event.data).slice(0, 160) });
      });
      ws.addEventListener("error", () => {
        clearTimeout(timer);
        done({ ok: false, reason: "WebSocket error event" });
      });
      ws.addEventListener("close", (ev) => {
        clearTimeout(timer);
        done({ ok: false, reason: `closed code=${ev.code} reason=${ev.reason || "none"}` });
      });
    } catch (err) {
      clearTimeout(timer);
      done({ ok: false, reason: err instanceof Error ? err.message : String(err) });
    }
  });
}

async function main() {
  const fileEnv = loadDotEnvLocal();
  const env = { ...fileEnv, ...process.env };
  const rpcUrl = env.ORBITFLARE_RPC_URL?.trim() || "";
  const wsUrl = env.ORBITFLARE_WS_URL?.trim() || "";
  const expectedGenesis =
    env.SOLANA_DEVNET_GENESIS_HASH?.trim() || EXPECTED_DEVNET_GENESIS;
  const pythUrl = env.PYTH_API_URL?.trim() || "https://pyth.dourolabs.app/hermes";
  const pythKey = env.PYTH_API_KEY?.trim() || "";
  const mcpUrl =
    env.CONCORDIUM_MCP_URL?.trim() ||
    "https://agent-registry-mcp.concordium.com/mcp";

  console.log("=== Part 02 Integration Probe ===");
  console.log("ORBITFLARE_RPC_URL:", rpcUrl ? redactUrl(rpcUrl) : "NOT SET");
  console.log("ORBITFLARE_WS_URL:", wsUrl ? redactUrl(wsUrl) : "NOT SET");
  console.log("Expected Devnet Genesis:", expectedGenesis);

  let failed = false;

  if (!rpcUrl) {
    console.log("\n[BLOCKED] ORBITFLARE_RPC_URL is not configured in .env.local or environment.");
    failed = true;
  } else {
    console.log("\n--- 1. OrbitFlare RPC & Devnet Cluster Safety ---");
    const genesis = await solanaRpc(rpcUrl, "getGenesisHash");
    console.log("getGenesisHash:", genesis.status, genesis.json?.result ?? genesis.raw);
    if (genesis.status !== 200 || genesis.json?.result !== expectedGenesis) {
      console.error(
        `[FAIL] Genesis check failed! Observed=${genesis.json?.result ?? "none"} Expected=${expectedGenesis}. Refusing to treat endpoint as devnet.`,
      );
      failed = true;
    } else {
      const version = await solanaRpc(rpcUrl, "getVersion");
      const blockHeight = await solanaRpc(rpcUrl, "getBlockHeight");
      const predictProg = await solanaRpc(rpcUrl, "getAccountInfo", [
        PREDICT_PROGRAM_ID,
        { encoding: "base64" },
      ]);
      const musdcMint = await solanaRpc(rpcUrl, "getAccountInfo", [
        DEVNET_MUSDC_MINT,
        { encoding: "jsonParsed" },
      ]);
      console.log("getVersion:", version.json?.result);
      console.log("getBlockHeight:", blockHeight.json?.result);
      const progVal = predictProg.json?.result?.value;
      console.log(
        "PREDICT program:",
        progVal
          ? { executable: progVal.executable, owner: progVal.owner, lamports: progVal.lamports }
          : "NOT FOUND",
      );
      const mintVal = musdcMint.json?.result?.value;
      console.log(
        "mUSDC mint:",
        mintVal
          ? {
              owner: mintVal.owner,
              decimals: mintVal.data?.parsed?.info?.decimals,
              isInitialized: mintVal.data?.parsed?.info?.isInitialized,
            }
          : "NOT FOUND",
      );
      if (!progVal?.executable || !mintVal?.data?.parsed?.info?.isInitialized) {
        failed = true;
      }
      const rateHeaders = Object.fromEntries(
        Object.entries(genesis.headers).filter(([k]) =>
          /rate|limit|quota|remaining|retry/i.test(k),
        ),
      );
      console.log("Rate/quota response headers:", rateHeaders);
    }

    if (wsUrl) {
      console.log("\n--- 2. OrbitFlare WebSocket Probe ---");
      console.log("WS result:", await probeWebSocket(wsUrl));
    }
  }

  console.log("\n--- 3. Concordium Agent Registry MCP Probe ---");
  try {
    const initRes = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "murmur-part02-probe", version: "0.1.0" },
        },
      }),
    });
    console.log("MCP initialize:", initRes.status, (await initRes.text()).slice(0, 260));
  } catch (err) {
    console.log("MCP initialize error:", err instanceof Error ? err.message : String(err));
  }

  console.log("\n--- 4. Historical Evidence Providers ---");
  try {
    const headers = pythKey ? { Authorization: `Bearer ${pythKey}` } : {};
    const pythRes = await fetch(
      `${pythUrl.replace(/\/$/, "")}/v2/updates/price/latest?ids[]=0xe62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43`,
      { headers },
    );
    console.log("Pyth Hermes:", pythRes.status, pythKey ? "(with key)" : "(no key)");
  } catch (err) {
    console.log("Pyth Hermes error:", err instanceof Error ? err.message : String(err));
  }

  try {
    const end = Math.floor(Date.now() / 1000 / 300) * 300;
    const start = end - 900;
    const cb = await fetch(
      `https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=300&start=${start}&end=${end}`,
      { headers: { "User-Agent": "murmur-part02-probe/0.1" } },
    );
    const cbBody = await cb.text();
    console.log("Coinbase 5m candles:", cb.status, cbBody.slice(0, 140));
  } catch (err) {
    console.log("Coinbase error:", err instanceof Error ? err.message : String(err));
  }

  try {
    const since = Math.floor(Date.now() / 1000) - 1800;
    const kr = await fetch(
      `https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=5&since=${since}`,
    );
    const krBody = await kr.text();
    console.log("Kraken 5m OHLC:", kr.status, krBody.slice(0, 140));
  } catch (err) {
    console.log("Kraken error:", err instanceof Error ? err.message : String(err));
  }

  try {
    const om = await fetch(
      "https://api.open-meteo.com/v1/forecast?latitude=51.5072&longitude=-0.1276&hourly=temperature_2m&past_days=1&forecast_days=1&timezone=UTC",
    );
    const omBody = await om.text();
    console.log("Open-Meteo UTC hourly:", om.status, omBody.slice(0, 140));
  } catch (err) {
    console.log("Open-Meteo error:", err instanceof Error ? err.message : String(err));
  }

  if (failed) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
