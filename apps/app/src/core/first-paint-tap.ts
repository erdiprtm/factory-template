// TEMPLATE-OWNED (D-165): a tap on a static first paint's button, made before the bundle ran.
// Native has no static first paint, so there is never one.

/** True once, if the first paint of `path` had its button tapped; the screen then does what it does. */
export function takeFirstPaintTap(_path: string): boolean {
  return false;
}
