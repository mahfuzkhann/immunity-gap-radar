import { POST } from "../../src/app/api/brief/route";

/**
 * Upper limit for the warm-up hook only. The work is CPU-bound, so this is a ceiling, not a wait: it takes about
 * 0.8 s on an idle machine and was measured at 5.5 s with 8 busy processes competing for the CPU.
 */
export const WARM_UP_TIMEOUT_MS = 60_000;

/**
 * The route scores all wards once per server instance (5,000 Monte Carlo iterations x 25 wards) and caches the result
 * in a module-level variable, so the FIRST valid request in a test file pays that cost. Left alone, it lands on the
 * first test's 5 s clock and that test fails on a slow or busy machine, even though nothing is wrong.
 * This pays the cost once, in a hook. A ward id that passes validation but does not exist makes the route fill its cache
 * and answer 404 before it reads the API key, touches the rate limiter or calls Gemini, so it changes no other state.
 * It mocks nothing: the tests afterwards run against the same real scoring code.
 */
export async function warmRouteCache() {
  const res = await POST(new Request("http://x/api/brief", { method: "POST", body: JSON.stringify({ wardId: "DNCC-SIM-99", doses: 20000, targeting: 0.6 }) }));
  if (res.status !== 404) throw new Error(`Route warm-up expected 404 for an unknown ward, got ${res.status}`);
}