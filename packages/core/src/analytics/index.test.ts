import { describe, expect, it, vi } from "vitest";
import {
  CLIENT_FUNNEL_EVENTS,
  createAnalytics,
  FUNNEL_EVENTS,
  FUNNEL_STEPS,
  isClientFunnelEvent,
  isValidEvent,
  openPanelProvider,
  openPanelServer,
  scrubProps,
} from "./index";

describe("analytics", () => {
  it("accepts standard and feature_ events only", () => {
    expect(isValidEvent("pricing_view")).toBe(true);
    expect(isValidEvent("feature_mode_selected")).toBe(true);
    expect(isValidEvent("PricingView")).toBe(false);
    expect(isValidEvent("feature_")).toBe(false);
  });

  it("scrubs PII keys and values", () => {
    expect(
      scrubProps({ plan: "12m", email: "a@b.co", name: "Budi", note: "call 081234567890", who: "x@y.id", ok: true }),
    ).toEqual({ plan: "12m", ok: true });
  });

  it("drops unknown events and scrubs before sending", () => {
    const track = vi.fn();
    const a = createAnalytics({ track });
    a.track("checkout_start", { plan: "6m", email: "budi@example.com" });
    a.track("not_an_event" as never);
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith("checkout_start", { plan: "6m" });
  });
});

describe("funnel events", () => {
  it("are standard events; browsers can't report money events", () => {
    for (const e of FUNNEL_EVENTS) expect(isValidEvent(e)).toBe(true);
    expect(isClientFunnelEvent("paywall_view")).toBe(true);
    // Money events stay server-only. site_view is a browser visit since D-117.
    for (const e of ["purchase", "renewal", "refund"]) expect(isClientFunnelEvent(e)).toBe(false);
    expect(CLIENT_FUNNEL_EVENTS.every((e) => (FUNNEL_EVENTS as readonly string[]).includes(e))).toBe(true);
  });

  it("steps run from lander to purchase", () => {
    expect(FUNNEL_STEPS[0]).toBe("lp_view");
    expect(FUNNEL_STEPS.at(-1)).toBe("purchase");
  });

  it("the signup step sits between the first result and the paywall (D-147)", () => {
    const at = (s: string) => FUNNEL_STEPS.indexOf(s as (typeof FUNNEL_STEPS)[number]);
    expect(at("signup_completed")).toBe(at("first_result") + 1);
    expect(at("paywall_view")).toBe(at("signup_completed") + 1);
  });
});

describe("openPanelProvider", () => {
  it("forwards valid events with scrubbed properties, drops unknown ones", () => {
    const sent: [string, unknown][] = [];
    const analytics = createAnalytics(openPanelProvider({ track: (n, p) => sent.push([n, p]) }));
    analytics.track("checkout_start", { plan: "6m", email: "budi@example.com" });
    analytics.track("not_a_standard_event" as never);
    expect(sent).toEqual([["checkout_start", { plan: "6m" }]]);
  });
});

describe("openPanelServer", () => {
  it("posts a scrubbed track event with the secret and an opaque profile id", async () => {
    const calls: [string, RequestInit][] = [];
    const op = openPanelServer({
      clientId: "cid",
      clientSecret: "sec",
      fetchImpl: async (url, init) => {
        calls.push([String(url), init as RequestInit]);
        return new Response(null, { status: 202 });
      },
    });
    await op.track("purchase", { plan: "6m", email: "budi@example.com" }, "user_1");
    await op.track("not_standard" as never);
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.openpanel.dev/track");
    expect(init.headers).toMatchObject({ "openpanel-client-id": "cid", "openpanel-client-secret": "sec" });
    expect(JSON.parse(init.body as string)).toEqual({
      type: "track",
      payload: { name: "purchase", profileId: "user_1", properties: { plan: "6m" } },
    });
  });

  it("never throws when OpenPanel is down", async () => {
    const op = openPanelServer({
      clientId: "cid",
      clientSecret: "sec",
      fetchImpl: async () => {
        throw new Error("network down");
      },
    });
    await expect(op.track("purchase")).resolves.toBeUndefined();
  });
});

describe("site_view (D-117)", () => {
  it("is a first-party funnel event the site may send, and no Meta event", async () => {
    const { isClientFunnelEvent, FUNNEL_EVENTS, STANDARD_EVENTS } = await import("./index");
    const { isMetaEvent } = await import("../meta/events");
    expect(isClientFunnelEvent("site_view")).toBe(true);
    expect(FUNNEL_EVENTS).toContain("site_view");
    expect(STANDARD_EVENTS.filter((e) => e === "site_view")).toHaveLength(1);
    expect(isMetaEvent("site_view")).toBe(false);
  });
});
