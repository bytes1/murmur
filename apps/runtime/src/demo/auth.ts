import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const digest = (value: string) => createHash("sha256").update(value).digest();
const tokenPattern = /^Bearer ([a-f0-9]{64})$/;

export function createDemoSessions(secret: string | null, now = Date.now) {
  const sessions = new Map<string, number>();
  const ttl = 15 * 60_000;
  const bootstrap = secret && secret.length >= 16 ? digest(secret) : null;
  let minute = -1;
  let attempted = 0;
  function lookup(header: string | undefined) {
    const token = tokenPattern.exec(header ?? "")?.[1];
    if (!token) return null;
    const id = digest(token).toString("hex");
    const expiresAt = sessions.get(id);
    if (!expiresAt || expiresAt <= now()) { sessions.delete(id); return null; }
    return { id, expiresAt };
  }
  return {
    login(header: string | undefined) {
      if (!bootstrap) return { status: "unconfigured" as const };
      const window = Math.floor(now() / 60_000);
      if (window !== minute) { minute = window; attempted = 0; }
      if (++attempted > 10) return { status: "rate_limited" as const };
      const supplied = header?.startsWith("Bearer ") && header.length <= 1024 ? header.slice(7) : "";
      if (!supplied || !timingSafeEqual(bootstrap, digest(supplied))) return { status: "unauthorized" as const };
      for (const [key, expiry] of sessions) if (expiry <= now()) sessions.delete(key);
      if (sessions.size >= 32) return { status: "rate_limited" as const };
      const token = randomBytes(32).toString("hex");
      const expiresAt = now() + ttl;
      sessions.set(digest(token).toString("hex"), expiresAt);
      return { status: "ok" as const, token, expiresAt };
    },
    lookup,
    logout(id: string) { sessions.delete(id); },
  };
}
