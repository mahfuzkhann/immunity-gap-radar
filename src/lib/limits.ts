/** Small in-memory sliding-window limiter. Per server instance only: a demo-level guard, not a security boundary. */
export function createLimiter(max: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, number[]>();
  return {
    check(key: string): { ok: boolean; retryAfterSec: number } {
      const t = now();
      const recent = (hits.get(key) ?? []).filter((x) => t - x < windowMs);
      if (recent.length >= max) {
        hits.set(key, recent);
        return { ok: false, retryAfterSec: Math.max(1, Math.ceil((recent[0] + windowMs - t) / 1000)) };
      }
      recent.push(t);
      hits.set(key, recent);
      if (hits.size > 1000) for (const [k, v] of hits) if (v.every((x) => t - x >= windowMs)) hits.delete(k);
      return { ok: true, retryAfterSec: 0 };
    },
    reset: () => hits.clear(),
  };
}

export const perClient = createLimiter(5, 60_000);
export const global = createLimiter(30, 60_000);
export const resetLimits = () => { perClient.reset(); global.reset(); };