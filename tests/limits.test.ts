import { describe, expect, it } from "vitest";
import { createLimiter } from "../src/lib/limits";

describe("rate limiter", () => {
  it("blocks after the maximum and recovers after the window", () => {
    let t = 0;
    const l = createLimiter(2, 1000, () => t);
    expect(l.check("a").ok).toBe(true);
    expect(l.check("a").ok).toBe(true);
    const blocked = l.check("a");
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSec).toBe(1);
    expect(l.check("b").ok).toBe(true); // other clients unaffected
    t = 1001;
    expect(l.check("a").ok).toBe(true);
  });
});