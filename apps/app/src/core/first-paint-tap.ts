// TEMPLATE-OWNED (D-165): a tap on a static first paint's button, made before the bundle ran.
// Native has no static first paint, so there is never one.

/** True once, if the first paint of `path` had its button tapped; the screen then does what it does. */
export function takeFirstPaintTap(_path: string): boolean {
  return false;
}

/** Native: no first paint was on screen (D-171). */
export function firstPaintSeen(_path: string): boolean {
  return false;
}

/** Native: never a tap (D-168). */
export function takeFirstPaintPick(_path: string): { choice?: string } | null {
  return null;
}

/** Native: no first paint picked an arm (D-173); the app applies the rule itself. */
export function firstPaintArm(): string | null | undefined {
  return undefined;
}
