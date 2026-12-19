// TEMPLATE-OWNED (D-165): a tap on a static first paint's button (scripts/first-paint.mjs), made
// before the bundle ran. The page's tiny script leaves it on window; the screen takes it once.

type Tap = { id: string; at: number };

/** True once, if the first paint of `path` had its button tapped; the screen then does what it does. */
export function takeFirstPaintTap(path: string): boolean {
  const w = window as { __firstPaintTap?: Tap };
  if (w.__firstPaintTap?.id !== path) return false;
  w.__firstPaintTap = undefined;
  return true;
}
