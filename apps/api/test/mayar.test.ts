import { env as workerEnv } from "cloudflare:workers";
import { MAYAR_METHOD_CODES as CONFIG_MAYAR_METHOD_CODES } from "@factory/config";
import {
  checkPaymentStatus,
  FakeMayarApi,
  handleWebhook,
  MAYAR_METHOD_CODES,
  MayarProvider,
  startCheckout,
} from "@factory/core/billing";
import { hasAccess } from "@factory/core/entitlements";
import { entitlements, payments, schema } from "@factory/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vitest";
import { getProvider, type PaymentEnv } from "../src/core/payments";

// Mayar (D-150) through the shared billing service, against real local D1 and the in-memory Mayar
// API: Mayar signs nothing, so access comes only from a webhook carrying our token that Mayar's own
// status then confirms, once per payment. Config-agnostic: builds its own provider.
const db = drizzle(workerEnv.DB, { schema });
const plans = [{ id: "3m", label: "3 bulan", months: 3, priceIdr: 49_000 }];

let api: FakeMayarApi;
let provider: MayarProvider;
let user: { id: string; name: string; email: string };

beforeEach(() => {
  api = new FakeMayarApi();
  provider = new MayarProvider({
    apiKey: api.apiKey,
    webhookToken: api.webhookToken,
    mode: "sandbox",
    fetchImpl: api.fetch,
  });
  const id = `user-${crypto.randomUUID()}`;
  user = { id, name: "Sari", email: `${id}@example.com` };
});

const checkout = () =>
  startCheckout(db, provider, {
    user,
    plan: plans[0] as (typeof plans)[number],
    methods: ["QRIS"],
    origin: "https://app.example",
  });
const grants = async (paymentId: string) =>
  (await db.select().from(entitlements).where(eq(entitlements.paymentId, paymentId))).length;

it("config's Mayar method codes are core's", () => {
  expect([...CONFIG_MAYAR_METHOD_CODES]).toEqual([...MAYAR_METHOD_CODES]);
});

describe("checkout", () => {
  it("redirects to Mayar's hosted page and stores the payment request id", async () => {
    const { paymentId, redirectUrl } = await checkout();
    const pr = api.requestFor(paymentId);
    expect(redirectUrl).toBe(pr?.link);
    const row = await db.select().from(payments).where(eq(payments.id, paymentId)).get();
    expect(row).toMatchObject({ provider: "mayar", status: "pending", amountIdr: 49_000, providerRef: pr?.id });
  });
});

describe("webhook", () => {
  it("paid flow: payment.received that Mayar confirms grants access once, found by providerRef", async () => {
    const { paymentId } = await checkout();
    api.pay(paymentId);
    const out = await handleWebhook(db, provider, api.webhook(paymentId), plans);
    expect(out.kind === "processed" && out.entitlement).toBeTruthy();
    expect(await hasAccess(db, user.id)).toBe(true);
    const row = await db.select().from(payments).where(eq(payments.id, paymentId)).get();
    expect(row?.status).toBe("paid");
  });

  it("dedupe: the same delivery again is a duplicate; nothing is granted twice", async () => {
    const { paymentId } = await checkout();
    api.pay(paymentId);
    expect((await handleWebhook(db, provider, api.webhook(paymentId), plans)).kind).toBe("processed");
    expect((await handleWebhook(db, provider, api.webhook(paymentId), plans)).kind).toBe("duplicate");
    expect(await handleWebhook(db, provider, api.webhook(paymentId, { event: "payment.reminder" }), plans)).toEqual({
      kind: "ignored",
      reason: "already paid",
    });
    expect(await grants(paymentId)).toBe(1);
  });

  it("without our token it is unauthorized and grants nothing", async () => {
    const { paymentId } = await checkout();
    api.pay(paymentId);
    for (const token of [null, "guess"]) {
      expect(await handleWebhook(db, provider, api.webhook(paymentId, { token }), plans)).toEqual({
        kind: "unauthorized",
      });
    }
    expect(await grants(paymentId)).toBe(0);
  });

  it("a forged 'paid' body Mayar doesn't confirm never grants (asks for a retry)", async () => {
    const { paymentId } = await checkout();
    const out = await handleWebhook(db, provider, api.webhook(paymentId), plans);
    expect(out.kind).toBe("retry");
    expect(await grants(paymentId)).toBe(0);
    api.pay(paymentId);
    expect((await handleWebhook(db, provider, api.webhook(paymentId), plans)).kind).toBe("processed");
  });

  it("another product's sale on the same Mayar account is acknowledged and ignored", async () => {
    await checkout();
    const other = {
      event: "payment.received",
      data: { id: crypto.randomUUID(), transactionStatus: "paid", productId: crypto.randomUUID(), amount: 99_000 },
    };
    expect(await handleWebhook(db, provider, api.webhook("x", { body: other }), plans)).toEqual({
      kind: "ignored",
      reason: "unknown payment",
    });
  });
});

describe("missed webhook (D-128 fallback)", () => {
  it("'Saya sudah bayar' grants when Mayar says paid but no webhook came", async () => {
    const { paymentId } = await checkout();
    api.pay(paymentId);
    const out = await checkPaymentStatus(db, provider, { paymentId, userId: user.id, source: "manual", plans });
    expect(out).toMatchObject({ kind: "settled", missedWebhook: true });
    expect(await grants(paymentId)).toBe(1);
  });
});

describe("wiring", () => {
  const base = { APP_ENV: "test", PAYMENTS_PROVIDER: "mayar" } as const;
  const secrets = { MAYAR_API_KEY: "k", MAYAR_WEBHOOK_TOKEN: "t".repeat(40) };
  it("uses Mayar with a key and a token", () => {
    expect(getProvider({ ...base, ...secrets } satisfies PaymentEnv).name).toBe("mayar");
  });
  it("falls back to the fake locally without secrets, and refuses a short token", () => {
    expect(getProvider(base).name).toBe("fake");
    expect(() => getProvider({ ...base, ...secrets, MAYAR_WEBHOOK_TOKEN: "short" })).toThrow(/at least 32/);
  });
});
