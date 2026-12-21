// TEMPLATE-OWNED (D-165): a tap on a static first paint's button (scripts/first-paint.mjs), made
// before the bundle ran. The page's tiny script leaves it on window; the screen takes it once.

type Tap = { id: string; at: number; choice?: string };

/**
 * Once, the tap on the first paint of `path` (null if none): `choice` is the picked choice's value
 * when the first paint has `cta.choices` (D-168).
 */
export function takeFirstPaintPick(path: string): { choice?: string } | null {
  const w = window as { __firstPaintTap?: Tap };
  const tap = w.__firstPaintTap;
  if (tap?.id !== path) return null;
  w.__firstPaintTap = undefined;
  return typeof tap.choice === "string" && /^[a-z0-9_-]{1,16}$/.test(tap.choice) ? { choice: tap.choice } : {};
}

/**
 * Whether the static first paint of `path` was on screen before the app (D-171), so the screen can
 * show the end state of an animation the first paint already played (its flip tag).
 */
export function firstPaintSeen(path: string): boolean {
  return (window as { __firstPaintSeen?: string }).__firstPaintSeen === path;
}

/**
 * The experiment arm the static first paint picked (D-173): the arm, null when this device isn't in
 * the experiment, or undefined when no first paint with arms ran (the app then applies the same rule
 * itself, armFor in @factory/core/experiments).
 */
export function firstPaintArm(): string | null | undefined {
  const a = (window as { __fpArm?: unknown }).__fpArm;
  return typeof a === "string" && /^[a-z][a-z0-9_]{0,19}$/.test(a) ? a : a === null ? null : undefined;
}

/** True once, if the first paint of `path` had its button tapped; the screen then does what it does. */
export function takeFirstPaintTap(path: string): boolean {
  return takeFirstPaintPick(path) !== null;
}
