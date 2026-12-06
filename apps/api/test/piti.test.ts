import { env as workerEnv } from "cloudflare:workers";
import { PITI_METHOD_CODES as CONFIG_PITI_METHOD_CODES } from "@factory/config";
import {
  checkPaymentStatus,
  FakePitiApi,
  handleWebhook,
  PITI_METHOD_CODES,
  PitiProvider,
  startCheckout,
} from "@factory/core/billing";
import { hasAccess } from "@factory/core/entitlements";
import { entitlements, payments, schema, webhookEvents } from "@factory/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vitest";
import { getProvider, type PaymentEnv } from "../src/core/payments";

// Piti (D-140) through the shared billing service, against real local D1 and the in-memory Piti
// API: access only from a verified webhook that Piti's own status confirms, once per payment.
// Config-agnostic: builds its own provider, whatever this product's payments.provider is.
const db = drizzle(workerEnv.DB, { schema });
const plans = [{ id: "3m", label: "3 bulan", months: 3, priceIdr: 49_000 }];

let api: FakePitiApi;
let provider: PitiProvider;
let user: { id: string; name: string; email: string };

beforeEach(() => {
  api = new FakePitiApi();
  provider = new PitiProvider({
    apiKey: api.apiKey,
    webhookSecret: api.webhookSecret,
    mode: "test",
    fetchImpl: api.fetch,
  });
  const id = `user-${crypto.randomUUID()}`;
  user = { id, name: "Sari", email: `${id}@example.com` };
});

const checkout = () =>
  startCheckout(db, provider, {
    user,
    plan: plans[0] as (typeof plans)[number],
    methods: ["qris"],
    origin: "https://app.example",
  });
const grants = async (paymentId: string) =>
  (await db.select().from(entitlements).where(eq(entitlements.paymentId, paymentId))).length;

it("config's Piti method codes are core's", () => {
  expect([...CONFIG_PITI_METHOD_CODES]).toEqual([...PITI_METHOD_CODES]);
});

describe("checkout", () => {
  it("redirects to Piti's hosted page and stores Piti's payment id", async () => {
    const { paymentId, redirectUrl } = await checkout();
    const piti = api.paymentFor(paymentId);
    expect(redirectUrl).toBe(piti?.checkout_url);
    const row = await db.select().from(payments).where(eq(payments.id, paymentId)).get();
    expect(row).toMatchObject({ provider: "piti", status: "pending", amountIdr: 49_000, providerRef: piti?.id });
  });
});

describe("webhook", () => {
  it("paid flow: a signed payment.paid that Piti confirms grants access once", async () => {
    const { paymentId } = await checkout();
    api.pay(paymentId);
    const out = await handleWebhook(db, provider, await api.webhook(paymentId, { eventId: "evt_paid" }), plans);
    expect(out.kind === "processed" && out.entitlement).toBeTruthy();
    expect(await hasAccess(db, user.id)).toBe(true);
    const row = await db.select().from(payments).where(eq(payments.id, paymentId)).get();
    expect(row?.status).toBe("paid");
  });

  it("dedupe: the same event id delivered again is a duplicate; a second event grants nothing more", async () => {
    const { paymentId } = await checkout();
    api.pay(paymentId);
    const deliver = () => api.webhook(paymentId, { eventId: "evt_dup" });
    expect((await handleWebhook(db, provider, await deliver(), plans)).kind).toBe("processed");
    expect((await handleWebhook(db, provider, await deliver(), plans)).kind).toBe("duplicate");
    expect(await handleWebhook(db, provider, await api.webhook(paymentId, { eventId: "evt_other" }), plans)).toEqual({
      kind: "ignored",
      reason: "already paid",
    });
    expect(await grants(paymentId)).toBe(1);
    const events = await db.select().from(webhookEvents).where(eq(webhookEvents.eventKey, "evt_dup"));
    expect(events).toHaveLength(1);
  });

  it("a bad signature or a stale timestamp is unauthorized and grants nothing", async () => {
    const { paymentId } = await checkout();
    api.pay(paymentId);
    const stale = Math.floor(Date.now() / 1000) - 301;
    for (const req of [
      await api.webhook(paymentId, { secret: "whsec_guess" }),
      await api.webhook(paymentId, { t: stale }),
      await api.webhook(paymentId, { header: null }),
    ]) {
      expect(await handleWebhook(db, provider, req, plans)).toEqual({ kind: "unauthorized" });
    }
    expect(await grants(paymentId)).toBe(0);
  });

  it("a signed 'paid' event Piti doesn't confirm yet never grants (asks for a retry)", async () => {
    const { paymentId } = await checkout();
    const early = () =>
      api.webhook(paymentId, {
        body: {
          id: "evt_early",
          object: "event",
          type: "payment.paid",
          mode: "test",
          data: { ...api.paymentFor(paymentId), status: "paid" },
        },
      });
    const out = await handleWebhook(db, provider, await early(), plans);
    expect(out.kind).toBe("retry");
    expect(await grants(paymentId)).toBe(0);
    // The retry is processed, not dropped as a duplicate, once Piti says paid.
    api.pay(paymentId);
    expect((await handleWebhook(db, provider, await early(), plans)).kind).toBe("processed");
  });

  it("webhook.test and unknown references are acknowledged and ignored", async () => {
    const test = {
      id: "evt_test",
      object: "event",
      type: "webhook.test",
      mode: "test",
      data: { object: "webhook_test" },
    };
    expect((await handleWebhook(db, provider, await api.webhook("x", { body: test }), plans)).kind).toBe("ignored");
    expect((await handleWebhook(db, provider, await api.webhook("pay_unknown"), plans)).kind).toBe("ignored");
  });
});

describe("missed webhook (D-128 fallback)", () => {
  it("'Saya sudah bayar' grants when Piti says paid but no webhook came", async () => {
    const { paymentId } = await checkout();
    api.pay(paymentId);
    const out = await checkPaymentStatus(db, provider, { paymentId, userId: user.id, source: "manual", plans });
    expect(out).toMatchObject({ kind: "settled", missedWebhook: true });
    expect(await grants(paymentId)).toBe(1);
  });
});

describe("wiring", () => {
  const base = { APP_ENV: "preview", PAYMENTS_PROVIDER: "piti" } as const;
  it("uses Piti in test mode with an lbp_test_ key", () => {
    const env: PaymentEnv = { ...base, APP_ENV: "test", PITI_API_KEY: "lbp_test_x", PITI_WEBHOOK_SECRET: "whsec_x" };
    expect(getProvider(env).name).toBe("piti");
  });
  it("never runs a live key outside production with PITI_MODE live", () => {
    const live = { PITI_API_KEY: "lbp_live_x", PITI_WEBHOOK_SECRET: "whsec_x", PITI_MODE: "live" };
    expect(() => getProvider({ ...base, APP_ENV: "test", ...live })).toThrow(/lbp_test_/);
  });
});
