import { env } from "cloudflare:workers";
import { forSale } from "@factory/config";
import { config } from "@factory/config/product";
import { recentPayments } from "@factory/core/admin";
import {
  CHECKOUT_MAX_MS,
  CHECKOUT_RETRY_AT_MS,
  FakeMayarApi,
  handleWebhook,
  MAYAR_CREATE_TIMEOUT_MS,
  MAYAR_FIND_TIMEOUT_MS,
  MayarProvider,
  ProviderBusyError,
  ProviderTemporaryError,
  startCheckout,
} from "@factory/core/billing";
import { payments, schema } from "@factory/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fakeProvider } from "../src/core/payments";
import { call } from "./helpers";

// D-180: a passing fault at the provider (401, 5xx, no answer) is tried again on the server, inside
// the one request the buyer's tap made: one payment, never two checkouts, at most four tries.
const db = drizzle(env.DB, { schema });
const plan = { id: "3m", label: "3 bulan", months: 3, priceIdr: 49_000 };

let api: FakeMayarApi;
let provider: MayarProvider;
let email: string;
let time: number;
const clock = {
  now: () => time,
  sleep: async (ms: number) => {
    time += ms;
  },
};

beforeEach(() => {
  time = 0;
  api = new FakeMayarApi();
  provider = new MayarProvider({
    apiKey: api.apiKey,
    webhookToken: api.webhookToken,
    mode: "sandbox",
    fetchImpl: api.fetch,
  });
  email = `retry-${crypto.randomUUID()}@example.com`;
});

const checkout = () =>
  startCheckout(db, provider, {
    user: { id: `guest_${crypto.randomUUID()}`, name: "", email },
    plan,
    methods: ["QRIS"],
    origin: "https://app.example",
    digital: { returnPath: async (id) => `/back?paymentId=${id}` },
    clock,
  });
const rows = () => db.select().from(payments).where(eq(payments.buyerEmail, email)).all();
const shown = async () => (await recentPayments(db, 100)).filter((p) => p.email === email);
const creates = () => api.calls.filter((c) => c.path.endsWith("/payments/create")).length;
const lookups = () => api.calls.filter((c) => c.method === "GET" && c.path.endsWith("/payments")).length;

describe("startCheckout tries a passing fault again (D-180)", () => {
  it("401, then a page: one open payment, with the refusal kept for /admin and never read as failed", async () => {
    api.failCreates.push({ status: 401, messages: "Unauthorized" });
    const out = await checkout();
    expect(creates()).toBe(2);
    expect(lookups()).toBe(0); // a 401 is refused before anything is made
    expect(time).toBe(CHECKOUT_RETRY_AT_MS[0]);
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ id: out.paymentId, status: "pending", checkoutUrl: out.redirectUrl });
    expect((await shown())[0]).toMatchObject({
      status: "pending",
      failReason: null,
      refused: { count: 1, okAfterSec: 1, reason: "Mayar checkout failed (HTTP 401, 401: Unauthorized)" },
    });
  });

  it("502 with nothing made, then a page: one payment request at Mayar", async () => {
    api.failCreates.push({ status: 502 }, { status: 502 });
    const out = await checkout();
    expect(creates()).toBe(3);
    expect(api.requests.size).toBe(1);
    expect(out.redirectUrl).toBe(api.requestFor(out.paymentId)?.link);
    expect((await shown())[0]?.refused).toMatchObject({ count: 2, okAfterSec: 4 });
  });

  it("502 after Mayar made it: that one is found and used, no second is asked for", async () => {
    api.failCreates.push({ status: 502, made: true });
    const out = await checkout();
    expect(creates()).toBe(1);
    expect(api.requests.size).toBe(1);
    const made = api.requestFor(out.paymentId);
    expect(out.redirectUrl).toBe(made?.link);
    const row = (await rows())[0];
    expect(row).toMatchObject({ status: "pending", providerRef: made?.id, checkoutUrl: made?.link });
    // Paid: its webhook finds the payment, and the refusal stays readable.
    api.pay(out.paymentId);
    const paid = await handleWebhook(db, provider, api.webhook(out.paymentId), [plan]);
    expect(paid.kind).toBe("processed");
    expect((await shown())[0]).toMatchObject({ status: "paid", refused: { count: 1 } });
  });

  it("a dropped connection counts too, also when it is the last try that was made", async () => {
    api.failCreates.push(...[0, 1, 2].map(() => ({ status: 0 })), { status: 0, made: true });
    const out = await checkout();
    expect(creates()).toBe(4);
    expect(out.redirectUrl).toBe(api.requestFor(out.paymentId)?.link);
  });

  it("a made one the look-up misses: Mayar's duplicate refusal finds it, or answers busy, never a loop", async () => {
    const real = provider.findCheckout.bind(provider);
    let asked = 0;
    provider.findCheckout = async (input) => (asked++ === 0 ? null : real(input));
    api.failCreates.push({ status: 502, made: true }, { status: 429, messages: "Duplicate request detected." });
    const out = await checkout();
    expect(creates()).toBe(2);
    expect(api.requests.size).toBe(1);
    expect(out.redirectUrl).toBe(api.requestFor(out.paymentId)?.link);

    email = `retry-${crypto.randomUUID()}@example.com`;
    provider.findCheckout = async () => null;
    api.failCreates.push({ status: 502, made: true }, { status: 409, messages: "already exist" });
    await expect(checkout()).rejects.toBeInstanceOf(ProviderBusyError);
    expect(creates()).toBe(4);
    expect((await rows())[0]?.status).toBe("failed");
  });

  it("every try refused: four in about 11 s, then one failed payment with its reason and count", async () => {
    api.failCreates.push(...Array.from({ length: 9 }, () => ({ status: 401, messages: "Unauthorized" })));
    await expect(checkout()).rejects.toBeInstanceOf(ProviderTemporaryError);
    expect(creates()).toBe(4);
    expect(time).toBe(11_000);
    expect(await rows()).toHaveLength(1);
    expect((await shown())[0]).toMatchObject({
      status: "failed",
      failReason: "Mayar checkout failed (HTTP 401, 401: Unauthorized)",
      refused: { count: 4, okAfterSec: null },
    });
  });

  it("a Mayar that hangs: tries are skipped or cut short, and it all ends within 20 s", async () => {
    const real = provider.createCheckout.bind(provider);
    const starts: number[] = [];
    provider.createCheckout = async (input) => {
      starts.push(time);
      time += Math.min(MAYAR_CREATE_TIMEOUT_MS, input.timeoutMs ?? Number.POSITIVE_INFINITY);
      return real(input);
    };
    provider.findCheckout = async () => {
      time += MAYAR_FIND_TIMEOUT_MS;
      return null;
    };
    api.failCreates.push(...Array.from({ length: 9 }, () => ({ status: 502 })));
    await expect(checkout()).rejects.toThrow(/HTTP 502/);
    expect(starts).toEqual([0, 11_000 + MAYAR_FIND_TIMEOUT_MS]);
    expect(time).toBe(CHECKOUT_MAX_MS);
  });

  it.each([
    [400, "Validation Error"],
    [403, "Forbidden"],
    [409, "already exist"],
    [429, "Duplicate request detected. Please wait 1 minute before trying again."],
  ])("a lasting refusal or busy (%i) is asked once", async (status, messages) => {
    api.failCreates.push({ status, messages }, { status, messages });
    await expect(checkout()).rejects.toThrow(messages);
    expect(creates()).toBe(1);
    expect(time).toBe(0);
    expect((await shown())[0]).toMatchObject({ status: "failed", refused: null });
  });

  it("a buyer who leaves while it waits reads as failed, not as an open checkout", async () => {
    api.failCreates.push({ status: 502 });
    let during: string | undefined;
    await startCheckout(db, provider, {
      user: { id: `guest_${crypto.randomUUID()}`, name: "", email },
      plan,
      methods: ["QRIS"],
      origin: "https://app.example",
      digital: { returnPath: async () => "/back" },
      clock: {
        now: () => time,
        sleep: async (ms) => {
          during = (await rows())[0]?.status;
          time += ms;
        },
      },
    });
    expect(during).toBe("failed");
    expect((await rows())[0]?.status).toBe("pending");
  });
});

describe("the checkout route (D-180)", () => {
  const payCfg = config.payments as typeof config.payments & { guestPlans: boolean };
  const before = payCfg.guestPlans;
  beforeAll(() => {
    payCfg.guestPlans = true;
    fakeProvider().checkoutRetryAtMs = [100, 200, 300, 400];
  });
  afterAll(() => {
    payCfg.guestPlans = before;
    fakeProvider().checkoutRetryAtMs = CHECKOUT_RETRY_AT_MS;
  });

  it("answers the one request with the page, on one payment", async () => {
    fakeProvider().failNext = new ProviderTemporaryError("Mayar checkout failed (HTTP 502, -: -)", true);
    const made = fakeProvider().checkouts.length;
    const res = await call(`/api/plans/${forSale(config.plans)[0]?.id}/guest-checkout`, {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "10.9.8.7" },
      body: JSON.stringify({ email, accept: ["terms", "privacy"] }),
    });
    expect(res.status).toBe(200);
    expect(fakeProvider().checkouts.length).toBe(made + 1);
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]?.id).toBe((await res.json<{ paymentId: string }>()).paymentId);
  });
});
