// Signing in after paying (D-154). The Better Auth endpoint POST /api/auth/guest-checkout/claim
// turns a paid guest plan payment into a session, only in the browser that started the checkout:
// it must send the HttpOnly cookie set at checkout start, whose hash was stored for that payment.
// A payment link alone (or the return URL) is never enough.
//
// - No account with the email yet: one is created (email not verified) and signed in. It is marked,
//   and the first sign-in that proves the email (magic link, code, Google) ends every other session
//   of that account (auth.ts session hook): someone who paid with another person's email can't keep
//   a session once the owner signs in. The consents ticked at checkout are copied to it (D-162),
//   so the buyer goes straight on and is not asked again at /consent.
// - An account already has the email: no session here. The period is already on that account
//   (settlePayment); the page asks the buyer to sign in as usual.
import { claimGuestPlans } from "@factory/core/billing";
import { copyConsents } from "@factory/core/consents";
import { schema } from "@factory/db";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as z from "zod";
import product from "../../../../product.config";

export const GUEST_CHECKOUT_COOKIE = "guest_checkout";
export const GUEST_CHECKOUT_HOURS = 24;
export const GUEST_CLAIM_PATH = "/guest-checkout/claim";

/** The verification row holding the browser token's hash for one payment. */
export const guestTokenId = (paymentId: string) => `guest-checkout-${paymentId}`;
/** Marks an account created by a guest checkout until its email is proven by a real sign-in. */
export const guestUserId = (userId: string) => `guest-user-${userId}`;

export async function sha256Url(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return btoa(String.fromCharCode(...digest))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/** Constant-time comparison of two strings of the same alphabet. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function readCookie(header: string | null | undefined, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

type D1 = Parameters<typeof drizzle>[0];

export const guestCheckout = (database: D1) =>
  ({
    id: "guest-checkout",
    endpoints: {
      claimGuestCheckout: createAuthEndpoint(
        GUEST_CLAIM_PATH,
        { method: "POST", body: z.object({ paymentId: z.string().regex(/^pay_[0-9a-f]{32}$/) }) },
        async (ctx) => {
          const bad = () => new APIError("BAD_REQUEST", { message: "invalid_claim" });
          if (!product.payments.guestPlans) throw bad();
          const adapter = ctx.context.internalAdapter;
          const token = readCookie(
            ctx.request?.headers.get("cookie") ?? ctx.headers?.get("cookie"),
            GUEST_CHECKOUT_COOKIE,
          );
          const stored = await adapter.findVerificationValue(guestTokenId(ctx.body.paymentId));
          if (!token || !stored || stored.expiresAt < new Date() || !sameText(await sha256Url(token), stored.value))
            throw bad();
          const d = drizzle(database, { schema });
          const payment = await d
            .select()
            .from(schema.payments)
            .where(eq(schema.payments.id, ctx.body.paymentId))
            .get();
          if (!payment?.buyerEmail || !product.plans.some((p) => p.id === payment.planId)) throw bad();
          if (payment.status !== "paid") return ctx.json({ signIn: "pending" as const });
          // Single use from here on, whatever happens next.
          await adapter.deleteVerificationByIdentifier(guestTokenId(payment.id));
          const email = payment.buyerEmail;
          const existing = await adapter.findUserByEmail(email);
          // An account already has this email: its owner signs in as usual (the period is theirs).
          if (existing) return ctx.json({ signIn: "email" as const, email });
          const user = await adapter.createUser({ email, name: "", emailVerified: false }, ctx);
          if (!user) throw new APIError("INTERNAL_SERVER_ERROR", { message: "user_failed" });
          await adapter.createVerificationValue({
            identifier: guestUserId(user.id),
            value: payment.id,
            expiresAt: new Date(Date.now() + 365 * 86_400_000),
          });
          // The terms and privacy this browser accepted at checkout are the new account's (D-162).
          await copyConsents(d, payment.userId, user.id);
          await claimGuestPlans(d, { id: user.id, email });
          const session = await adapter.createSession(user.id);
          if (!session) throw new APIError("INTERNAL_SERVER_ERROR", { message: "session_failed" });
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ signIn: "done" as const });
        },
      ),
    },
  }) satisfies BetterAuthPlugin;
