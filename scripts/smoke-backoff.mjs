// Waits between smoke-test attempts (D-143). A new Worker version can take well over 30 s to answer
// on every edge, so the suite retries with a growing delay: about 2 minutes in total by default,
// while a version that is live at once still passes on the first attempt.

export const SMOKE_DEFAULTS = { attempts: 20, delayMs: 2000, factor: 1.25, maxDelayMs: 8000 };

/** The wait (ms) before attempt 2, 3, … : `attempts - 1` values, growing by `factor`, capped at `maxDelayMs`. */
export function retryDelays({
  attempts,
  delayMs,
  factor = SMOKE_DEFAULTS.factor,
  maxDelayMs = SMOKE_DEFAULTS.maxDelayMs,
}) {
  const waits = [];
  for (let i = 0; i < attempts - 1; i++) waits.push(Math.round(Math.min(delayMs * factor ** i, maxDelayMs)));
  return waits;
}
