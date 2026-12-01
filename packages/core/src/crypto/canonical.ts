/**
 * Browser- and Node-safe deterministic JSON canonicalization (JCS / RFC 8785 subset)
 * and SHA-256 hex digest using Web Crypto (`globalThis.crypto.subtle`).
 * Never imports Node-only `node:crypto` so it stays safe in client bundles.
 */

export type CanonicalJsonValue =
  | null
  | boolean
  | number
  | string
  | CanonicalJsonValue[]
  | { [key: string]: CanonicalJsonValue | undefined };

export function canonicalizeJson(value: CanonicalJsonValue): string {
  if (value === null) {
    return "null";
  }

  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new RangeError(
        `Canonical JSON does not allow non-finite numbers: ${String(value)}`,
      );
    }
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }

  if (typeof value === "string") {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(",")}]`;
  }

  const keys = Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const entries = keys.map(
    (key) =>
      `${JSON.stringify(key)}:${canonicalizeJson(value[key] as CanonicalJsonValue)}`,
  );

  return `{${entries.join(",")}}`;
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes =
    typeof input === "string" ? new TextEncoder().encode(input) : input;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function hashCanonicalJson(
  value: CanonicalJsonValue,
): Promise<{ canonical: string; sha256: string }> {
  const canonical = canonicalizeJson(value);
  const sha256 = await sha256Hex(canonical);
  return { canonical, sha256 };
}
