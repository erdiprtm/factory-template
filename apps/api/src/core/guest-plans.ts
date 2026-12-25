import { forSale } from "@factory/config";
import { config } from "@factory/config/product";
import { saveAttribution } from "@factory/core/attribution";
import {
  checkPaymentStatus,
  checkPurchaseKey,
  guestId,
  ProviderBusyError,
  purchaseKey,
  startCheckout,
} from "@factory/core/billing";
import { recordConsents } from "@factory/core/consents";
import { cleanFbId, readFbCookies, saveCheckoutContext } from "@factory/core/meta";
import { schema } from "@factory/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import { z } from "zod";
import type { Bindings } from "../index";
import { downloadSecret } from "./auth";
import { GUEST_CHECKOUT_COOKIE, GUEST_CHECKOUT_HOURS, guestTokenId, sha256Url } from "./guest-checkout";
import { marketingTrackingOn } from "./marketing";
import { afterStatusCheck } from "./payment-events";
import { configuredProvider } from "./payments";
import { clientIp, rateLimit } from "./rate-limit";

// Plans bought before signing in (D-154), when product.config.ts sets payments.guestPlans.
// 1. POST /api/plans/:id/guest-checkout: the buyer's email and the consents. A guest id holds the
//    payment (like a digital purchase, D-130), and this browser gets an HttpOnly cookie whose hash
//    is stored for the payment: only this browser can turn the paid payment into a session.
// 2. The provider returns to /beli/selesai?paymentId&k, which polls GET /api/plans/guest-status.
// 3. Paid: the page calls POST /api/auth/guest-checkout/claim (guest-checkout.ts) for the session.
// The access period belongs to the email: settlePayment and claimGuestPlans in core move it.

const db = (env: Bindings) => drizzle(env.DB, { schema });

/** The app's return page; `k` lets this browser read that one payment's status. */
export const guestReturnPath = (paymentId: string, key: string, next?: string) =>
  `/beli/selesai?paymentId=${paymentId}&k=${encodeURIComponent(key)}${next ? `&next=${encodeURIComponent(next)}` : ""}`;

/** Where to go once signed in: a path in this app only ("/x", never "//x" or a URL). */
const nextPath = z
  .string()
  .max(200)
  .regex(/^\/(?![/\\])[\w\-/.?=&%]*$/);

const checkoutBody = z.object({
  email: z.email().max(254),
  accept: z
    .array(z.enum(["terms", "privacy", "marketing"]))
    .refine((a) => a.includes("terms") && a.includes("privacy")),
  touch: z
    .object({
      anonId: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
      firstSeenAt: z.int().positive(),
      landingPath: z.string().max(300).optional(),
      utm_source: z.string().max(100).optional(),
      utm_medium: z.string().max(100).optional(),
      utm_campaign: z.string().max(200).optional(),
      utm_content: z.string().max(200).optional(),
      fbclid: z.string().max(500).optional(),
    })
    .optional(),
  fbp: z.string().max(600).optional(),
  fbc: z.string().max(600).optional(),
  next: nextPath.optional(),
});
const statusQuery = z.object({ paymentId: z.string().regex(/^pay_[0-9a-f]{32}$/), k: z.string().max(100) });

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export const guestPlanRoutes = new Hono<{ Bindings: Bindings }>()
  .use("/plans/:id/guest-checkout", rateLimit("CHECKOUT_LIMITER", clientIp))
  .post("/plans/:id/guest-checkout", async (c) => {
    if (!config.payments.guestPlans) return c.json({ error: "not_found" as const }, 404);
    const plan = forSale(config.plans).find((p) => p.id === c.req.param("id"));
    if (!plan) return c.json({ error: "unknown_plan" as const }, 404);
    const parsed = checkoutBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_body" as const }, 400);
    const provider = configuredProvider(c.env);
    // A provider with our own method screen (Pakasir) needs a session: not for guests.
    if (!provider || provider.needsMethod) return c.json({ error: "payments_unavailable" as const }, 503);
    const d = db(c.env);
    const buyer = guestId();
    const { email, accept, touch, next } = parsed.data;
    await recordConsents(d, buyer, accept);
    if (touch) await saveAttribution(d, buyer, touch);
    const token = newToken();
    const tokenHash = await sha256Url(token);
    const expiresAt = new Date(Date.now() + GUEST_CHECKOUT_HOURS * 3_600_000);
    const origin = new URL(c.req.url).origin;
    const secret = downloadSecret(c.env);
    // D-178: a provider that refused for now (a duplicate, a rate limit) is "busy", not broken.
    const failed = { retryAfterSec: 0 };
    const started = await startCheckout(d, provider, {
      user: { id: buyer, name: "", email },
      plan,
      methods: config.payments.methods,
      origin,
      founderPrice: config.pricing.founderPrice,
      founderRenewal: config.pricing.founderRenewal,
      attribution: touch
        ? {
            utmSource: touch.utm_source ?? null,
            utmMedium: touch.utm_medium ?? null,
            utmCampaign: touch.utm_campaign ?? null,
            utmContent: touch.utm_content ?? null,
            fbclid: touch.fbclid ?? null,
          }
        : undefined,
      digital: {
        returnPath: async (paymentId) => {
          // Stored before the provider is called: the browser's proof for this one payment. A
          // reopened checkout (D-178) replaces the earlier proof: this browser is the one paying.
          await d.delete(schema.verification).where(eq(schema.verification.identifier, guestTokenId(paymentId)));
          await d.insert(schema.verification).values({
            id: crypto.randomUUID(),
            identifier: guestTokenId(paymentId),
            value: tokenHash,
            expiresAt,
            createdAt: new Date(),
            updatedAt: new Date(),
          });
          return guestReturnPath(paymentId, await purchaseKey(secret, paymentId), next);
        },
      },
    }).catch((err: unknown) => {
      if (err instanceof ProviderBusyError) failed.retryAfterSec = err.retryAfterSec;
      console.error("guest plan checkout failed", err instanceof Error ? err.message : err);
      return null;
    });
    if (!started)
      return failed.retryAfterSec
        ? c.json({ error: "provider_busy" as const, retryAfterSec: failed.retryAfterSec }, 429)
        : c.json({ error: "provider_error" as const }, 502);
    const local = c.env.APP_ENV === "development" || c.env.APP_ENV === "test";
    setCookie(c, GUEST_CHECKOUT_COOKIE, token, {
      httpOnly: true,
      secure: !local,
      sameSite: "Lax",
      path: "/api/auth/guest-checkout",
      maxAge: GUEST_CHECKOUT_HOURS * 3600,
    });
    if (accept.includes("marketing") && marketingTrackingOn(c.env)) {
      const cookies = readFbCookies(c.req.header("cookie") ?? "");
      await saveCheckoutContext(d, started.paymentId, {
        fbp: cleanFbId(parsed.data.fbp) ?? cookies.fbp,
        fbc: cleanFbId(parsed.data.fbc) ?? cookies.fbc,
        clientIp: c.req.header("cf-connecting-ip"),
        userAgent: c.req.header("user-agent"),
        sourceUrl: `${origin}/pricing`,
      });
    }
    return c.json({ paymentId: started.paymentId, redirectUrl: started.redirectUrl, amountIdr: started.amountIdr });
  })
  // The return page polls this with its key. DOKU-style missed-webhook fallback (D-128) runs here too.
  .get("/plans/guest-status", async (c) => {
    const q = statusQuery.safeParse(c.req.query());
    if (!q.success || !(await checkPurchaseKey(downloadSecret(c.env), q.data.paymentId, q.data.k)))
      return c.json({ error: "not_found" as const }, 404);
    const d = db(c.env);
    const payment = await d.select().from(schema.payments).where(eq(schema.payments.id, q.data.paymentId)).get();
    const plan = payment ? config.plans.find((p) => p.id === payment.planId) : undefined;
    if (!payment?.buyerEmail || !plan) return c.json({ error: "not_found" as const }, 404);
    const provider = configuredProvider(c.env);
    if (provider?.statusFallbackMs && payment.status !== "paid") {
      const check = await checkPaymentStatus(d, provider, {
        userId: payment.userId,
        paymentId: payment.id,
        source: "return",
        plans: config.plans,
      });
      await afterStatusCheck(c.env, check, "return", async (work) => {
        try {
          c.executionCtx.waitUntil(work);
        } catch {
          await work;
        }
      });
    }
    const now = await d
      .select({ status: schema.payments.status })
      .from(schema.payments)
      .where(eq(schema.payments.id, payment.id))
      .get();
    return c.json(
      {
        status: now?.status ?? payment.status,
        plan: { id: plan.id, label: plan.label },
        amountIdr: payment.amountIdr,
        email: payment.buyerEmail,
      },
      200,
      { "cache-control": "no-store" },
    );
  });
