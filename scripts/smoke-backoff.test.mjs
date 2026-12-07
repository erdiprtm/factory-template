import { describe, expect, it } from "vitest";
import { retryDelays, SMOKE_DEFAULTS } from "./smoke-backoff.mjs";

// D-143: the post-deploy smoke test waits ~2 minutes with a growing delay before it gives up, so a
// slow edge rollout (cpns-app, 2026-12-07: still the old version after 30 s) doesn't cause a rollback.
describe("retryDelays", () => {
  const sum = (a) => a.reduce((n, x) => n + x, 0);

  it("by default waits about 2 minutes in total, growing, capped", () => {
    const waits = retryDelays(SMOKE_DEFAULTS);
    expect(waits).toHaveLength(SMOKE_DEFAULTS.attempts - 1);
    expect(sum(waits)).toBeGreaterThanOrEqual(100_000);
    expect(sum(waits)).toBeLessThanOrEqual(150_000);
    expect(waits[0]).toBe(2000);
    for (let i = 1; i < waits.length; i++) expect(waits[i]).toBeGreaterThanOrEqual(waits[i - 1]);
    expect(Math.max(...waits)).toBe(SMOKE_DEFAULTS.maxDelayMs);
  });

  it("is longer than the old fixed 10 × 3 s window", () => {
    expect(sum(retryDelays(SMOKE_DEFAULTS))).toBeGreaterThan(9 * 3000 * 3);
  });

  it("one attempt never waits; the rollback drill's 2 attempts wait once", () => {
    expect(retryDelays({ ...SMOKE_DEFAULTS, attempts: 1 })).toEqual([]);
    expect(retryDelays({ ...SMOKE_DEFAULTS, attempts: 2 })).toEqual([2000]);
  });

  it("honours --delay-ms and --max-delay-ms", () => {
    expect(retryDelays({ attempts: 4, delayMs: 1000, factor: 2, maxDelayMs: 3000 })).toEqual([1000, 2000, 3000]);
  });
});
