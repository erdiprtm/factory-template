import { beforeEach, describe, expect, it, vi } from "vitest";

// D-174: Lead and InitiateCheckout through the Pixel and CAPI with one event id, only with a
// "granted" choice, in production, and never on a test visit (first-touch utm_content "qa-…").
const s = vi.hoisted(() => ({ utmContent: undefined as string | undefined, env: "production" }));

vi.mock("../../../product.config", async (orig) => {
  const real = ((await orig()) as { default: Record<string, unknown> }).default;
  return {
    default: {
      ...real,
      marketing: { ...(real.marketing as object), metaPixelId: "1234567890" },
      plans: [{ id: "pro", label: "Pro", months: 3, priceIdr: 79000 }],
    },
  };
});
vi.mock("../src/core/deploy-env", () => ({ deployInfo: async () => ({ env: s.env }) }));
vi.mock("../src/core/attribution", () => ({
  currentTouch: () => ({ anonId: "device-1234567890123456", utm_content: s.utmContent }),
}));

type Call = unknown[];
let fbq: Call[];
let posts: { url: string; body: Record<string, unknown> }[];

async function load(choice: "granted" | "denied" | null) {
  vi.resetModules();
  window.localStorage.clear();
  if (choice) window.localStorage.setItem("factory.consent.marketing", JSON.stringify({ choice, synced: false }));
  fbq = [];
  posts = [];
  const f = Object.assign((...args: unknown[]) => fbq.push(args), { callMethod: undefined });
  (window as unknown as { fbq?: unknown }).fbq = undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      posts.push({ url, body: JSON.parse(init.body as string) });
      return new Response(null, { status: 204 });
    }),
  );
  const m = await import("../src/core/marketing");
  // loadPixel would add Meta's script; a recorder stands in for the loaded Pixel.
  if (choice === "granted" && !s.utmContent?.startsWith("qa-")) (window as unknown as { fbq: unknown }).fbq = f;
  return m;
}

const tracked = () => fbq.filter((c) => c[0] === "track");

beforeEach(() => {
  s.utmContent = undefined;
  s.env = "production";
});

describe("Meta Lead and InitiateCheckout (D-174)", () => {
  it("Lead: Pixel and CAPI with the same event id when granted", async () => {
    const m = await load("granted");
    expect(await m.metaLead("lead-abc123")).toBe(true);
    expect(tracked()).toEqual([["track", "Lead", {}, { eventID: "lead-abc123" }]]);
    expect(posts).toHaveLength(1);
    expect(posts[0]?.url).toMatch(/\/api\/meta\/lead$/);
    expect(posts[0]?.body).toMatchObject({ eventId: "lead-abc123", event: "quiz_complete", marketing: "granted" });
  });

  it("InitiateCheckout: the plan's IDR value on the Pixel, the plan id to the server, one event id", async () => {
    const m = await load("granted");
    expect(await m.metaCheckout("ic-abc123", "pro")).toBe(true);
    expect(tracked()).toEqual([
      ["track", "InitiateCheckout", { value: 79000, currency: "IDR" }, { eventID: "ic-abc123" }],
    ]);
    expect(posts[0]?.body).toMatchObject({ eventId: "ic-abc123", event: "checkout_start", planId: "pro" });
    expect(posts[0]?.body).not.toHaveProperty("value");
  });

  it("an unknown plan sends nothing", async () => {
    const m = await load("granted");
    expect(await m.metaCheckout("ic-abc123", "nope")).toBe(false);
    expect(tracked()).toEqual([]);
    expect(posts).toEqual([]);
  });

  it("a later plain checkout_start (the pay button's track) doesn't count a second InitiateCheckout", async () => {
    const m = await load("granted");
    await m.metaCheckout("ic-abc123", "pro");
    m.metaTrack("checkout_start");
    expect(tracked()).toHaveLength(1);
  });

  it("consent gate: nothing without a granted choice", async () => {
    for (const choice of ["denied", null] as const) {
      const m = await load(choice);
      expect(await m.metaLead("lead-abc123")).toBe(false);
      expect(await m.metaCheckout("ic-abc123", "pro")).toBe(false);
      expect(tracked()).toEqual([]);
      expect(posts).toEqual([]);
    }
  });

  it("nothing outside production", async () => {
    s.env = "preview";
    const m = await load("granted");
    expect(await m.metaLead("lead-abc123")).toBe(false);
    expect(posts).toEqual([]);
  });

  it("qa skip: a test visit sends nothing, even granted, and never loads the Pixel", async () => {
    s.utmContent = "qa-cek-1";
    const m = await load("granted");
    expect(m.qaVisit()).toBe(true);
    expect(await m.metaLead("lead-abc123")).toBe(false);
    expect(await m.metaCheckout("ic-abc123", "pro")).toBe(false);
    m.metaTrack("lp_view");
    await m.initMarketing();
    expect((window as unknown as { fbq?: unknown }).fbq).toBeUndefined();
    expect(posts).toEqual([]);
  });
});
