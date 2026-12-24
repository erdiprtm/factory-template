import { describe, expect, it, vi } from "vitest";
import { whenSeen } from "./visible";

function fakeDoc(state: DocumentVisibilityState) {
  const listeners = new Set<() => void>();
  return {
    visibilityState: state,
    addEventListener: (_: string, cb: () => void) => listeners.add(cb),
    removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
    show(next: DocumentVisibilityState) {
      this.visibilityState = next;
      for (const cb of [...listeners]) cb();
    },
    listeners,
  };
}

describe("whenSeen (D-177)", () => {
  it("runs at once on a visible page", () => {
    const seen = vi.fn();
    whenSeen(fakeDoc("visible") as never, seen);
    expect(seen).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("waits while hidden and never runs for a page that is never shown", () => {
    const doc = fakeDoc("hidden");
    const seen = vi.fn();
    whenSeen(doc as never, seen);
    doc.show("hidden");
    expect(seen).not.toHaveBeenCalled();
  });

  it("runs once, marked loaded hidden, when a preloaded page is shown", () => {
    const doc = fakeDoc("hidden");
    const seen = vi.fn();
    whenSeen(doc as never, seen);
    doc.show("visible");
    doc.show("hidden");
    doc.show("visible");
    expect(seen).toHaveBeenCalledExactlyOnceWith(true);
    expect(doc.listeners.size).toBe(0);
  });
});
