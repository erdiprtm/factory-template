import { env } from "cloudflare:workers";
import { forSale } from "@factory/config";
import { config } from "@factory/config/product";
import { saveCheckoutContext } from "@factory/core/meta";
import { consents, entitlements, payments, schema } from "@factory/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sendPaymentConversion } from "../src/core/marketing";
import { fakeProvider } from "../src/core/payments";
import { app } from "../src/index";
import { BASE, call, get, signIn } from "./helpers";

// D-154: a plan bought before signing in, end to end on the FakeProvider: checkout with an email →
// signed webhook → the browser that paid is signed in (its cookie only) → the period is the
// email's, on every device. Turned on for this file only.
const db = drizzle(env.DB, { schema });
const payCfg = config.payments as typeof config.payments & { guestPlans: boolean };
const plan = forSale(config.plans)[0] as (typeof config.plans)[number];
const uniqueEmail = (tag: string) => `${tag}-${crypto.randomUUID()}@example.com`;
const ip = () =>
  `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

beforeAll(() => {
  payCfg.guestPlans = true;
});
afterAll(() => {
  payCfg.guestPlans = false;
});

async function buy(email: string, accept = ["terms", "privacy"]) {
  const res = await call(`/api/plans/${plan.id}/guest-checkout`, {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": ip() },
    body: JSON.stringify({ email, accept, next: "/belajar" }),
  });
  const body = await res.json<{ paymentId: string; redirectUrl: string; error?: string }>();
  const cookie = res.headers.get("set-cookie")?.match(/guest_checkout=[^;]+/)?.[0] ?? "";
  return { res, body, cookie, setCookie: res.headers.get("set-cookie") ?? "" };
}
const pay = (paymentId: string) => {
  const hook = fakeProvider().pay(paymentId, `evt-${crypto.randomUUID()}`);
  return app.request(hook.url, hook, env);
};
const claim = (paymentId: string, cookie: string) =>
  call("/api/auth/guest-checkout/claim", {
    method: "POST",
    headers: { "content-type": "application/json", cookie, origin: BASE, "cf-connecting-ip": ip() },
    body: JSON.stringify({ paymentId }),
  });
const sessionOf = (res: Response) => res.headers.get("set-cookie")?.match(/better-auth\.session_token=[^;]+/)?.[0];
const me = async (cookie: string) =>
  (await get("/api/me", cookie)).json<{ user: { email: string } | null; access?: boolean }>();
const periodsOf = (userId: string) => db.select().from(entitlements).where(eq(entitlements.userId, userId));

describe("guest plan checkout (D-154)", () => {
  it("is off unless the product turns it on", async () => {
    payCfg.guestPlans = false;
    expect((await buy(uniqueEmail("off"))).res.status).toBe(404);
    payCfg.guestPlans = true;
  });

  it("needs terms and privacy, a valid email and a known plan; a bad next path is refused", async () => {
    expect((await buy(uniqueEmail("x"), ["terms"])).res.status).toBe(400);
    const bad = await call(`/api/plans/${plan.id}/guest-checkout`, {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": ip() },
      body: JSON.stringify({ email: uniqueEmail("x"), accept: ["terms", "privacy"], next: "//evil.example" }),
    });
    expect(bad.status).toBe(400);
    const unknown = await call("/api/plans/nothing/guest-checkout", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": ip() },
      body: JSON.stringify({ email: uniqueEmail("x"), accept: ["terms", "privacy"] }),
    });
    expect(unknown.status).toBe(404);
  });

  it("starts a guest payment at the server's price, sets an HttpOnly cookie, returns to /beli/selesai", async () => {
    const email = uniqueEmail("Start");
    const { res, body, setCookie } = await buy(email);
    expect(res.status).toBe(200);
    expect(setCookie).toMatch(/guest_checkout=[^;]+;.*HttpOnly/i);
    expect(setCookie).toMatch(/Path=\/api\/auth\/guest-checkout/);
    const row = await db.select().from(payments).where(eq(payments.id, body.paymentId)).get();
    expect(row).toMatchObject({ planId: plan.id, status: "pending", buyerEmail: email.toLowerCase() });
    expect(row?.userId).toMatch(/^guest_[0-9a-f]{32}$/);
    const back = fakeProvider().checkouts.find((c) => c.paymentId === body.paymentId)?.successUrl ?? "";
    expect(back).toMatch(/\/beli\/selesai\?paymentId=pay_[0-9a-f]{32}&k=[^&]+&next=%2Fbelajar$/);
  });

  it("paid, new email: the paying browser is signed in with the plan; the link alone is not enough", async () => {
    const email = uniqueEmail("new");
    const { body, cookie } = await buy(email);
    const back = new URL(fakeProvider().checkouts.find((c) => c.paymentId === body.paymentId)?.successUrl ?? "");
    const status = `/api/plans/guest-status?${back.searchParams.toString()}`;
    expect(await (await get(status, null)).json()).toMatchObject({ status: "pending", email: email.toLowerCase() });
    // Before paying: nothing to claim yet.
    expect(await (await claim(body.paymentId, cookie)).json()).toEqual({ signIn: "pending" });

    expect((await pay(body.paymentId)).status).toBe(200);
    expect(await (await get(status, null)).json()).toMatchObject({ status: "paid" });
    // The period waits on the guest id: no account exists yet.
    const row = await db.select().from(payments).where(eq(payments.id, body.paymentId)).get();
    expect(row?.userId).toMatch(/^guest_/);

    // Another browser with the payment id (no cookie, or a wrong one) gets nothing.
    expect((await claim(body.paymentId, "")).status).toBe(400);
    expect((await claim(body.paymentId, "guest_checkout=wrong")).status).toBe(400);

    const ok = await claim(body.paymentId, cookie);
    expect(await ok.clone().json()).toEqual({ signIn: "done" });
    const session = sessionOf(ok);
    expect(session).toBeTruthy();
    const who = await me(session as string);
    expect(who.user?.email).toBe(email.toLowerCase());
    const owner = await db.select().from(payments).where(eq(payments.id, body.paymentId)).get();
    expect(owner?.userId).not.toMatch(/^guest_/);
    expect(await periodsOf(owner?.userId ?? "")).toHaveLength(1);
    // Single use: the same cookie can't make a second session.
    expect((await claim(body.paymentId, cookie)).status).toBe(400);
  });

  it("the consents ticked at checkout become the new account's: no /consent after paying (D-162)", async () => {
    const email = uniqueEmail("consent");
    const { body, cookie } = await buy(email, ["terms", "privacy", "marketing"]);
    await pay(body.paymentId);
    const guest = (await db.select().from(payments).where(eq(payments.id, body.paymentId)).get())?.userId ?? "";
    const session = sessionOf(await claim(body.paymentId, cookie)) as string;
    const who = await (await get("/api/me", session)).json<{ missingConsents: string[] }>();
    expect(who.missingConsents).toEqual([]);
    const owner = (await db.select().from(payments).where(eq(payments.id, body.paymentId)).get())?.userId ?? "";
    const held = await db.select().from(consents).where(eq(consents.userId, owner));
    expect(held.map((r) => r.type).sort()).toEqual(["marketing", "privacy", "terms"]);
    const original = await db.select().from(consents).where(eq(consents.userId, guest));
    // Same versions and times as at checkout; the guest's rows stay for CAPI (D-158).
    expect(original).toHaveLength(3);
    for (const r of held)
      expect(original.find((o) => o.type === r.type)).toMatchObject({ version: r.version, grantedAt: r.grantedAt });
    // Signing in again copies nothing twice.
    await signIn(email);
    expect(await db.select().from(consents).where(eq(consents.userId, owner))).toHaveLength(3);
  });

  it("the owner's first real sign-in ends the session the guest checkout made", async () => {
    const email = uniqueEmail("owner");
    const { body, cookie } = await buy(email);
    await pay(body.paymentId);
    const guestSession = sessionOf(await claim(body.paymentId, cookie)) as string;
    expect((await me(guestSession)).user?.email).toBe(email.toLowerCase());
    // The email's owner signs in with a magic link (proves the email): the other session ends.
    const ownerSession = await signIn(email);
    expect((await me(ownerSession)).user?.email).toBe(email.toLowerCase());
    expect((await me(guestSession)).user).toBeNull();
    // Only once: the owner's next sign-in elsewhere keeps the first one.
    const second = await signIn(email);
    expect((await me(ownerSession)).user?.email).toBe(email.toLowerCase());
    expect((await me(second)).user?.email).toBe(email.toLowerCase());
  });

  it("paid, email already has an account: no session here, the period lands on that account", async () => {
    const email = uniqueEmail("existing");
    const existing = await signIn(email);
    const { body, cookie } = await buy(email);
    await pay(body.paymentId);
    const res = await claim(body.paymentId, cookie);
    expect(await res.json()).toEqual({ signIn: "email", email: email.toLowerCase() });
    expect(sessionOf(res)).toBeUndefined();
    const owner = await db.select().from(payments).where(eq(payments.id, body.paymentId)).get();
    expect(owner?.userId).not.toMatch(/^guest_/);
    expect(await periodsOf(owner?.userId ?? "")).toHaveLength(1);
    expect((await me(existing)).user?.email).toBe(email.toLowerCase());
  });

  it("an unclaimed guest period moves to the account at its first sign-in on another device", async () => {
    const email = uniqueEmail("other-device");
    const { body } = await buy(email);
    await pay(body.paymentId);
    const guest = (await db.select().from(payments).where(eq(payments.id, body.paymentId)).get())?.userId ?? "";
    expect(await periodsOf(guest)).toHaveLength(1);
    await signIn(email);
    const owner = (await db.select().from(payments).where(eq(payments.id, body.paymentId)).get())?.userId ?? "";
    expect(owner).not.toMatch(/^guest_/);
    expect(await periodsOf(guest)).toHaveLength(0);
    expect(await periodsOf(owner)).toHaveLength(1);
  });

  it("CAPI: marketing ticked at a guest checkout counts when the plan lands on an existing account (D-158)", async () => {
    const email = uniqueEmail("capi-guest");
    await signIn(email); // an account without marketing consent
    const { body } = await buy(email, ["terms", "privacy", "marketing"]);
    const guest = (await db.select().from(payments).where(eq(payments.id, body.paymentId)).get())?.userId as string;
    const context = () =>
      saveCheckoutContext(db, body.paymentId, {
        fbp: "fb.1.1596403881668.1116446470",
        clientIp: "203.0.113.5",
        userAgent: "Mozilla/5.0 (Linux; Android 14)",
        sourceUrl: "http://localhost/cek-level",
      });
    await context();
    await pay(body.paymentId);
    const payment = (await db
      .select()
      .from(payments)
      .where(eq(payments.id, body.paymentId))
      .get()) as typeof payments.$inferSelect;
    expect(payment.userId).not.toBe(guest);
    const sent: unknown[] = [];
    const opts = {
      pixelId: "1234567890",
      accessToken: "test-token",
      fetchImpl: async (_url: RequestInfo | URL, init?: RequestInit) => {
        sent.push(JSON.parse(init?.body as string));
        return new Response("{}", { status: 200 });
      },
    };
    // The account alone has no marketing consent: before D-158 the Purchase was dropped here.
    expect(await sendPaymentConversion(db, opts, { event: "purchase", payment, email })).toBe(false);
    await context();
    expect(await sendPaymentConversion(db, opts, { event: "purchase", payment, email, guestId: guest })).toBe(true);
    expect(JSON.stringify(sent)).toContain('"event_name":"Purchase"');
  });
});
