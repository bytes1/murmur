import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { CONCORDIUM_TESTNET_CONFIG, type McpRequest } from "../packages/concordium/src/index";

const execute = promisify(execFile);

export function localMcpTransport(args: readonly string[]): McpRequest | undefined {
  if (!args.includes("--curl-compat")) return undefined;
  // Restrict this workaround to manually launched CLI probes. Some Windows proxies
  // leave a chunked header on an otherwise complete JSON body.
  return async (body) => {
    const child = execute("curl.exe", ["--silent", "--http1.0", "--ignore-content-length", "--raw", "--max-time", "12",
      "-H", "Accept: application/json", "-H", "Content-Type: application/json", "-H", "Connection: close",
      "--data-binary", "@-", CONCORDIUM_TESTNET_CONFIG.mcpUrl], { encoding: "utf8", maxBuffer: 256 * 1024, windowsHide: true });
    child.child.stdin?.on("error", () => undefined);
    child.child.stdin?.end(body);
    try { return JSON.parse((await child).stdout); }
    catch (error) {
      if (!error || typeof error !== "object" || !("code" in error) || error.code !== 56 ||
          !("stdout" in error) || typeof error.stdout !== "string") throw new Error("CONCORDIUM_MCP_DIAGNOSTIC_FAILED");
      return JSON.parse(error.stdout);
    }
  };
}
