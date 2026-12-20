import { describe, expect, it } from "vitest";
import { takeFirstPaintPick, takeFirstPaintTap } from "../src/core/first-paint-tap";

// D-165: the static first paint's button leaves its tap on window (scripts/first-paint.mjs); the
// screen of that path takes it once.
describe("first paint tap (D-165)", () => {
  it("is taken once, only by its own path", () => {
    const w = window as { __firstPaintTap?: { id: string; at: number } };
    expect(takeFirstPaintTap("/cek-level")).toBe(false);
    w.__firstPaintTap = { id: "/cek-level", at: 1 };
    expect(takeFirstPaintTap("/scan")).toBe(false);
    expect(takeFirstPaintTap("/cek-level")).toBe(true);
    expect(takeFirstPaintTap("/cek-level")).toBe(false);
  });

  it("carries the picked choice (D-168), only a safe value", () => {
    const w = window as { __firstPaintTap?: { id: string; at: number; choice?: string } };
    w.__firstPaintTap = { id: "/cek-level", at: 1, choice: "cewek" };
    expect(takeFirstPaintPick("/cek-level")).toEqual({ choice: "cewek" });
    expect(takeFirstPaintPick("/cek-level")).toBeNull();
    w.__firstPaintTap = { id: "/cek-level", at: 1, choice: "<x>" };
    expect(takeFirstPaintPick("/cek-level")).toEqual({});
  });
});
