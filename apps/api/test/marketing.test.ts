import { env } from "cloudflare:workers";
import { saveCheckoutContext } from "@factory/core/meta";
import { payments, paymentTracking, schema } from "@factory/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vitest";
import { sendPaymentConversion } from "../src/core/marketing";
import { browserCapiEvent } from "../src/core/meta-lead";
import { fakeProvider } from "../src/core/payments";
import { app } from "../src/index";
import { firstPlan, get, post, signInWithConsent } from "./helpers";

// Sell engine, Module 2 (D-034): marketing consent and the Meta Conversions API.
const db = drizzle(env.DB, { schema });
const uniqueEmail = (tag: string) => `${tag}-${crypto.randomUUID()}@example.com`;
const me = async (cookie: string) => (await get("/api/me", cookie)).json<{ marketingConsent: boolean }>();

async function pay(cookie: string) {
  const { paymentId } = await (await post("/api/billing/checkout", cookie, { planId: firstPlan.id })).json<{
    paymentId: string;
  }>();
  return paymentId;
}
async function confirm(paymentId: string) {
  const hook = fakeProvider().pay(paymentId);
  await app.request(hook.url, hook, env);
  return (await db.select().from(payments).where(eq(payments.id, paymentId)).get()) as typeof payments.$inferSelect;
}
const context = (paymentId: string) =>
  saveCheckoutContext(db, paymentId, {
    fbp: "fb.1.1596403881668.1116446470",
    clientIp: "203.0.113.5",
    userAgent: "Mozilla/5.0 (Linux; Android 14)",
    sourceUrl: "http://localhost/pricing",
  });

function fakeMeta() {
  const bodies: { data: Record<string, unknown>[] }[] = [];
  return {
    bodies,
    opts: {
      pixelId: "1234567890",
      accessToken: "test-token",
      fetchImpl: async (_url: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(JSON.parse(init?.body as string));
        return new Response("{}", { status: 200 });
      },
    },
  };
}

describe("marketing consent", () => {
  it("is off by default, can be granted and withdrawn, and is recorded in consents", async () => {
    const cookie = await signInWithConsent(uniqueEmail("mc"));
    expect((await me(cookie)).marketingConsent).toBe(false);
    expect((await post("/api/consents/marketing", cookie, { granted: true })).status).toBe(200);
    expect((await me(cookie)).marketingConsent).toBe(true);
    await post("/api/consents/marketing", cookie, { granted: false });
    expect((await me(cookie)).marketingConsent).toBe(false);
    expect((await post("/api/consents/marketing", null, { granted: true })).status).toBe(401);
    expect((await post("/api/consents/marketing", cookie, { granted: "yes" })).status).toBe(400);
  });
});

describe("billing status tells the Pixel which event to send", () => {
  it("purchase for the first payment, renewal after", async () => {
    const cookie = await signInWithConsent(uniqueEmail("status"));
    const first = await pay(cookie);
    expect((await (await get(`/api/billing/status?paymentId=${first}`, cookie)).json()) as object).toMatchObject({
      status: "pending",
      event: null,
    });
    await confirm(first);
    const second = await pay(cookie);
    await confirm(second);
    const event = async (id: string) =>
      ((await (await get(`/api/billing/status?paymentId=${id}`, cookie)).json()) as { event: string }).event;
    expect([await event(first), await event(second)]).toEqual(["purchase", "renewal"]);
  });
});

describe("Conversions API", () => {
  it("sends the confirmed purchase with consent, deduplicated by the payment id, then drops the context", async () => {
    const email = uniqueEmail("capi");
    const cookie = await signInWithConsent(email);
    await post("/api/consents/marketing", cookie, { granted: true });
    const paymentId = await pay(cookie);
    await context(paymentId);
    const payment = await confirm(paymentId);
    const meta = fakeMeta();
    expect(await sendPaymentConversion(db, meta.opts, { event: "purchase", payment, email })).toBe(true);
    const sent = meta.bodies[0]?.data[0] as Record<string, unknown> & { user_data: Record<string, unknown> };
    expect(sent).toMatchObject({
      event_name: "Purchase",
      event_id: paymentId,
      action_source: "website",
      // What was paid: the founder price when that applies (D-116).
      custom_data: { value: payment.amountIdr, currency: "IDR", order_id: paymentId },
    });
    expect(sent.user_data).toMatchObject({
      fbp: "fb.1.1596403881668.1116446470",
      client_ip_address: "203.0.113.5",
      client_user_agent: "Mozilla/5.0 (Linux; Android 14)",
    });
    expect(JSON.stringify(sent)).not.toContain(email);
    expect(await db.select().from(paymentTracking).where(eq(paymentTracking.paymentId, paymentId))).toEqual([]);
  });

  it("sends nothing after consent is withdrawn, and forgets the context", async () => {
    const email = uniqueEmail("capi-revoked");
    const cookie = await signInWithConsent(email);
    await post("/api/consents/marketing", cookie, { granted: true });
    const paymentId = await pay(cookie);
    await context(paymentId);
    await post("/api/consents/marketing", cookie, { granted: false });
    const payment = await confirm(paymentId);
    const meta = fakeMeta();
    expect(await sendPaymentConversion(db, meta.opts, { event: "purchase", payment, email })).toBe(false);
    expect(meta.bodies).toEqual([]);
    expect(await db.select().from(paymentTracking).where(eq(paymentTracking.paymentId, paymentId))).toEqual([]);
  });

  it("a test visit (utm_content qa-…, D-174) sends nothing and forgets the context", async () => {
    const email = uniqueEmail("capi-qa");
    const cookie = await signInWithConsent(email);
    await post("/api/consents/marketing", cookie, { granted: true });
    const paymentId = await pay(cookie);
    await context(paymentId);
    const payment = await confirm(paymentId);
    const meta = fakeMeta();
    expect(
      await sendPaymentConversion(db, meta.opts, {
        event: "purchase",
        payment: { ...payment, utmContent: "qa-1" },
        email,
      }),
    ).toBe(false);
    expect(meta.bodies).toEqual([]);
    expect(await db.select().from(paymentTracking).where(eq(paymentTracking.paymentId, paymentId))).toEqual([]);
  });

  it("checkout keeps no browser context when CAPI isn't configured (template: no Pixel ID)", async () => {
    const cookie = await signInWithConsent(uniqueEmail("capi-off"));
    await post("/api/consents/marketing", cookie, { granted: true });
    const paymentId = await pay(cookie);
    expect(await db.select().from(paymentTracking).where(eq(paymentTracking.paymentId, paymentId))).toEqual([]);
  });

  it("account deletion removes the context", async () => {
    const cookie = await signInWithConsent(uniqueEmail("capi-delete"));
    const paymentId = await pay(cookie);
    await context(paymentId);
    await post("/api/account/delete", cookie, { confirm: "HAPUS" });
    expect(await db.select().from(paymentTracking).where(eq(paymentTracking.paymentId, paymentId))).toEqual([]);
  });
});

describe("Meta Lead endpoint (D-159)", () => {
  const lead = (body: unknown) =>
    app.request(
      "/api/meta/lead",
      {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0" },
        body: JSON.stringify(body),
      },
      env,
    );
  it("refuses a body without the granted choice or a valid event id", async () => {
    expect((await lead({ eventId: "cek-abc123", sourceUrl: "http://localhost/cek-level" })).status).toBe(400);
    expect((await lead({ eventId: "x", sourceUrl: "http://localhost/cek-level", marketing: "granted" })).status).toBe(
      400,
    );
  });
  it("answers 204 and sends nothing when CAPI isn't configured (template: no Pixel ID)", async () => {
    const res = await lead({ eventId: "cek-abc123", sourceUrl: "http://localhost/cek-level", marketing: "granted" });
    expect(res.status).toBe(204);
  });
});

describe("browser events through CAPI (D-174)", () => {
  const base = {
    eventId: "ic-abc123",
    sourceUrl: "https://example.com/cek-level",
    userId: "anon:device-1234567890123456",
    fbp: "fb.1.1596403881668.1116446470",
    fbc: "fb.1.1554763741205.IwAR2F4",
    clientIp: "203.0.113.5",
    userAgent: "Mozilla/5.0",
  };
  it("InitiateCheckout carries the server's plan price, fbp/fbc, IP and user agent", async () => {
    const e = await browserCapiEvent({ ...base, event: "checkout_start", planPriceIdr: 79000 });
    expect(e).toMatchObject({
      event_name: "InitiateCheckout",
      event_id: "ic-abc123",
      custom_data: { value: 79000, currency: "IDR" },
      user_data: {
        fbp: base.fbp,
        fbc: base.fbc,
        client_ip_address: "203.0.113.5",
        client_user_agent: "Mozilla/5.0",
      },
    });
    expect(e?.user_data).not.toHaveProperty("em");
  });
  it("InitiateCheckout without a plan price is not sent", async () => {
    expect(await browserCapiEvent({ ...base, event: "checkout_start" })).toBeNull();
  });
  it("Lead has no value, even if a price is passed", async () => {
    const e = await browserCapiEvent({ ...base, event: "quiz_complete", planPriceIdr: 79000 });
    expect(e?.event_name).toBe("Lead");
    expect(e).not.toHaveProperty("custom_data");
  });
  it("the endpoint takes checkout_start and refuses an unknown event", async () => {
    const send = (body: unknown) =>
      app.request(
        "/api/meta/lead",
        {
          method: "POST",
          headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0" },
          body: JSON.stringify(body),
        },
        env,
      );
    const ok = { eventId: "ic-abc123", sourceUrl: "http://localhost/cek-level", marketing: "granted" };
    expect((await send({ ...ok, event: "checkout_start", planId: firstPlan.id })).status).toBe(204);
    expect((await send({ ...ok, event: "purchase" })).status).toBe(400);
  });
});
