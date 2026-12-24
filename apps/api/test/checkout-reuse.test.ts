import { env } from "cloudflare:workers";
import { forSale } from "@factory/config";
import { config } from "@factory/config/product";
import { recentPayments } from "@factory/core/admin";
import { ProviderBusyError } from "@factory/core/billing";
import { payments, schema } from "@factory/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeProvider } from "../src/core/payments";
import { call } from "./helpers";

// D-178: a second tap reopens the buyer's open checkout instead of asking the provider again
// (Mayar refuses a duplicate within a minute); a refusal "for now" answers provider_busy with a
// wait; a failed checkout keeps the provider's reason for /admin.
const db = drizzle(env.DB, { schema });
const payCfg = config.payments as typeof config.payments & { guestPlans: boolean };
const plan = forSale(config.plans)[0] as (typeof config.plans)[number];
const email = (tag: string) => `${tag}-${crypto.randomUUID()}@example.com`;
const ip = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.7`;

beforeAll(() => {
  payCfg.guestPlans = true;
});
afterAll(() => {
  payCfg.guestPlans = false;
});

async function buy(to: string, planId = plan.id) {
  const res = await call(`/api/plans/${planId}/guest-checkout`, {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": ip() },
    body: JSON.stringify({ email: to, accept: ["terms", "privacy"] }),
  });
  return {
    res,
    body: await res.json<{ paymentId?: string; redirectUrl?: string; error?: string; retryAfterSec?: number }>(),
  };
}

describe("checkout reuse, busy and failure reason (D-178)", () => {
  it("reopens the same buyer's open checkout, with a fresh proof cookie; another buyer gets a new one", async () => {
    const a = email("reuse");
    const first = await buy(a);
    expect(first.res.status).toBe(200);
    const calls = fakeProvider().checkouts.length;
    const second = await buy(a.toUpperCase());
    expect(second.res.status).toBe(200);
    expect(second.body.paymentId).toBe(first.body.paymentId);
    expect(second.body.redirectUrl).toBe(first.body.redirectUrl);
    expect(second.res.headers.get("set-cookie")).toMatch(/guest_checkout=/);
    expect(fakeProvider().checkouts.length).toBe(calls);

    const other = await buy(email("other"));
    expect(other.body.paymentId).not.toBe(first.body.paymentId);
  });

  it("never reopens one that is almost expired, expired or failed", async () => {
    const a = email("late");
    const first = await buy(a);
    const id = first.body.paymentId as string;
    await db
      .update(payments)
      .set({ expiresAt: new Date(Date.now() + 2 * 60_000) })
      .where(eq(payments.id, id));
    const second = await buy(a);
    expect(second.body.paymentId).not.toBe(id);
    await db
      .update(payments)
      .set({ status: "expired" })
      .where(eq(payments.id, second.body.paymentId as string));
    expect((await buy(a)).body.paymentId).not.toBe(second.body.paymentId);
  });

  it("answers provider_busy with a wait when the provider refuses for now, and keeps the reason", async () => {
    const a = email("busy");
    fakeProvider().failNext = new ProviderBusyError(
      "Mayar checkout failed (HTTP 429, 429: Duplicate request detected.)",
    );
    const busy = await buy(a);
    expect(busy.res.status).toBe(429);
    expect(busy.body).toEqual({ error: "provider_busy", retryAfterSec: 60 });

    fakeProvider().failNext = new Error("Mayar checkout failed (HTTP 500, 500: boom)");
    const broken = await buy(email("broken"));
    expect(broken.res.status).toBe(502);
    expect(broken.body.error).toBe("provider_error");

    const rows = await recentPayments(db, 50);
    const failed = rows.filter((r) => r.email === a);
    expect(failed[0]?.status).toBe("failed");
    expect(failed[0]?.failReason).toContain("Duplicate request detected");
    // A later tap creates a new checkout (the failed one is never reopened).
    const ok = await buy(a);
    expect(ok.res.status).toBe(200);
  });
});
