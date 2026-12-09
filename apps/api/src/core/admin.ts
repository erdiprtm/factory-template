// requireAdmin first (D-125): this re-export loads the leaf module before the imports below, which
// reach product code (erase-account → features/user-data) that may import requireAdmin back.
import { requireAdmin } from "./require-admin";

export { requireAdmin };

import { config } from "@factory/config/product";
import { adminStats, findUserByEmail, isAdminEmail, recentPayments, recentWebhookEvents } from "@factory/core/admin";
import { loadDashboard, loadFeed } from "@factory/core/admin/dashboard";
import { FUNNEL_STEPS, type FunnelStep } from "@factory/core/analytics";
import { checkPaymentStatus, grantMonths } from "@factory/core/billing";
import {
  deleteSpend,
  jakartaDay,
  loadEconomics,
  markRefunded,
  recentSpend,
  spendFromMetaCsv,
  upsertSpend,
} from "@factory/core/economics";
import { grantAdminDays, latestExpiry } from "@factory/core/entitlements";
import { refundText } from "@factory/core/notify";
import { schema } from "@factory/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import { z } from "zod";
import type { Bindings } from "../index";
import { experiment, serverAnalytics } from "./analytics";
import { eraseAccount } from "./erase-account";
import { ownerAlert } from "./notify";
import { afterStatusCheck, resendReceipt } from "./payment-events";
import { configuredProvider } from "./payments";
import { type SessionVariables, sessionMiddleware } from "./session";
import { botReady, connectBot } from "./telegram-bot";

const grantBody = z.object({ email: z.email(), days: z.int().min(1).max(366) });
// D-110: the email typed twice, so a slip in one field can't delete the wrong person.
const deleteUserBody = z.object({ email: z.email(), confirm: z.string().max(320) });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const spendBody = z.object({
  date: day,
  channel: z.string().regex(/^[a-z0-9_-]{2,30}$/),
  campaign: z.string().trim().min(1).max(200),
  amountIdr: z.int().min(0).max(10_000_000_000),
});
const dashboardQuery = z.object({ range: z.enum(["today", "7d", "30d"]).default("7d") });
const economicsQuery = z.object({ from: day.optional(), to: day.optional(), campaign: z.string().max(200).optional() });
const refundBody = z.object({ paymentId: z.string().regex(/^pay_[0-9a-f]{32}$/) });
const recheckBody = refundBody.extend({ grantMode: z.enum(["replace", "stack"]).optional() });

/**
 * The funnel /admin shows. after_quiz puts the paywall before any result, so first_result drops out.
 * The signup step (D-147) follows the first result when visitors get one before signing up, on the
 * product's public entry screen (anonymousEntry, D-042/D-043); otherwise the quiz leads to sign-in,
 * so it comes before first_result.
 */
export const funnelSteps = (
  funnel: Pick<typeof config.funnel, "paywallPlacement" | "anonymousEntry"> = config.funnel,
) => {
  const steps: FunnelStep[] = FUNNEL_STEPS.filter((s) => s !== "signup_completed");
  const at = funnel.anonymousEntry ? steps.indexOf("first_result") + 1 : steps.indexOf("first_result");
  steps.splice(at, 0, "signup_completed");
  return funnel.paywallPlacement === "after_quiz" ? steps.filter((s) => s !== "first_result") : steps;
};
const db = (env: Bindings) => drizzle(env.DB, { schema });

/** /api/admin/*: portfolio numbers for this product (Section 7, Phase 7). */
export const adminRoutes = new Hono<{ Bindings: Bindings; Variables: SessionVariables }>()
  .use("*", sessionMiddleware, requireAdmin)
  .get("/stats", async (c) => c.json(await adminStats(db(c.env))))
  // The monitoring dashboard (D-113): KPIs with trends, per-day series, sources; and the live feed.
  .get("/dashboard", async (c) => {
    const q = dashboardQuery.safeParse(c.req.query());
    if (!q.success) return c.json({ error: "invalid_query" as const }, 400);
    return c.json(await loadDashboard(db(c.env), q.data.range));
  })
  .get("/feed", async (c) => c.json({ items: await loadFeed(db(c.env)) }))
  // D-114: point Telegram at this Worker and set the owner's command menu, from Worker secrets.
  .post("/telegram/connect", async (c) => {
    if (!botReady(c.env)) {
      const missing = (["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "TELEGRAM_WEBHOOK_SECRET"] as const).filter(
        (k) => !c.env[k],
      );
      return c.json({ error: "not_configured" as const, missing }, 409);
    }
    const r = await connectBot(c.env, new URL(c.req.url).origin);
    return r.ok ? c.json({ ok: true as const }) : c.json({ error: "telegram_refused" as const, ...r }, 502);
  })
  .get("/payments", async (c) => c.json({ payments: await recentPayments(db(c.env)) }))
  .get("/webhooks", async (c) => c.json({ events: await recentWebhookEvents(db(c.env)) }))
  // Unit economics (D-038): CAC, ROAS d7/d30, AOV, renewal rate, LTV per campaign, and the funnel.
  // Default range: the last 30 Jakarta days.
  .get("/economics", async (c) => {
    const q = economicsQuery.safeParse(c.req.query());
    if (!q.success) return c.json({ error: "invalid_query" as const }, 400);
    const today = jakartaDay(new Date());
    const to = q.data.to ?? today;
    const from = q.data.from ?? jakartaDay(new Date(Date.now() - 29 * 86_400_000));
    const data = await loadEconomics(db(c.env), {
      from,
      to,
      campaign: q.data.campaign,
      // Access length, bonus included (D-116): renewals are due when access ends.
      plans: config.plans.map((p) => ({ id: p.id, months: grantMonths(p) })),
      steps: funnelSteps(),
      benchmarks: config.economics.benchmarks,
      experiment,
    });
    return c.json({ ...data, settings: config.economics });
  })
  .get("/spend", async (c) => c.json({ spend: await recentSpend(db(c.env)) }))
  .post("/spend", async (c) => {
    const parsed = spendBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_body" as const }, 400);
    await upsertSpend(db(c.env), [parsed.data], "manual");
    return c.json({ ok: true as const });
  })
  .delete("/spend/:id", async (c) =>
    (await deleteSpend(db(c.env), c.req.param("id")))
      ? c.json({ ok: true as const })
      : c.json({ error: "not_found" as const }, 404),
  )
  // Ads Manager CSV export (Breakdown → By time → Day), sent as the raw text body.
  .post("/spend/import", async (c) => {
    const { rows, errors } = spendFromMetaCsv(await c.req.text());
    if (rows.length === 0) return c.json({ error: "nothing_imported" as const, errors }, 400);
    await upsertSpend(db(c.env), rows, "csv");
    return c.json({ ok: true as const, imported: rows.length, errors });
  })
  // After refunding at the provider's dashboard: mark it here so access ends and numbers stay right.
  .post("/refund", async (c) => {
    const parsed = refundBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_body" as const }, 400);
    const r = await markRefunded(db(c.env), parsed.data.paymentId, new Date(), { experiment });
    if (r.kind === "not_found") return c.json({ error: "not_found" as const }, 404);
    if (r.kind === "not_paid") return c.json({ error: "not_paid" as const }, 409);
    if (r.kind === "refunded") {
      const { userId, planId, amountIdr } = r.payment;
      await serverAnalytics(c.env).track("refund", { plan: planId, amount_idr: amountIdr, ...r.tag }, userId);
      const plan = config.plans.find((p) => p.id === planId)?.label ?? planId;
      await ownerAlert(c.env, "refund", refundText({ product: config.name, plan, amountIdr, paymentId: r.payment.id }));
    }
    return c.json({ ok: true as const });
  })
  // "Cek ulang di provider" (D-128): asks the provider about one unpaid payment (any provider, once:
  // a human click, not polling) and settles it like a webhook: access, receipt, purchase event,
  // Telegram, CAPI rules unchanged. A manual grant made after the payment (the stand-in for it)
  // makes this answer needs_confirm first; the admin then replaces that grant or stacks on it.
  .post("/payments/recheck", async (c) => {
    const parsed = recheckBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_body" as const }, 400);
    const provider = configuredProvider(c.env);
    if (!provider) return c.json({ error: "payments_unavailable" as const }, 503);
    const check = await checkPaymentStatus(db(c.env), provider, {
      paymentId: parsed.data.paymentId,
      source: "admin",
      plans: config.plans,
      grantMode: parsed.data.grantMode,
    });
    if (check.kind === "not_found") return c.json({ error: "not_found" as const }, 404);
    if (check.kind === "needs_confirm") {
      const payment = await db(c.env)
        .select({ planId: schema.payments.planId })
        .from(schema.payments)
        .where(eq(schema.payments.id, parsed.data.paymentId))
        .get();
      const plan = config.plans.find((p) => p.id === payment?.planId);
      return c.json(
        {
          error: "needs_confirm" as const,
          currentExpiry: check.currentExpiry?.toISOString() ?? null,
          adminGrantUntil: check.adminGrantUntil.toISOString(),
          planLabel: plan?.label ?? payment?.planId ?? "",
          months: plan ? grantMonths(plan) : 0,
        },
        409,
      );
    }
    await afterStatusCheck(c.env, check, "admin", async (work) => {
      try {
        c.executionCtx.waitUntil(work);
      } catch {
        await work;
      }
    });
    const row = await db(c.env)
      .select({ status: schema.payments.status, userId: schema.payments.userId })
      .from(schema.payments)
      .where(eq(schema.payments.id, parsed.data.paymentId))
      .get();
    const until = row?.status === "paid" ? await latestExpiry(db(c.env), row.userId) : null;
    return c.json({
      ok: true as const,
      result: check.kind,
      status: row?.status ?? null,
      accessUntil: until ? until.toISOString() : null,
    });
  })
  // "Kirim ulang struk" (D-128): the receipt email of a paid payment again.
  .post("/payments/receipt", async (c) => {
    const parsed = refundBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_body" as const }, 400);
    return (await resendReceipt(c.env, parsed.data.paymentId))
      ? c.json({ ok: true as const })
      : c.json({ error: "not_paid" as const }, 409);
  })
  // Manual access for support and partners. Extends from the user's latest expiry.
  .post("/grant", async (c) => {
    const parsed = grantBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_body" as const }, 400);
    const target = await findUserByEmail(db(c.env), parsed.data.email);
    if (!target) return c.json({ error: "user_not_found" as const }, 404);
    const e = await grantAdminDays(db(c.env), target.id, parsed.data.days);
    return c.json({ ok: true as const, expiresAt: e.expiresAt.toISOString() });
  })
  // Delete someone's account on their request (support, UU PDP) or a test account (D-110): the same
  // erasure as Akun → Hapus akun. Not an admin's own account (use Akun) and not another admin's.
  .post("/delete-user", async (c) => {
    const parsed = deleteUserBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_body" as const }, 400);
    const email = parsed.data.email.trim().toLowerCase();
    if (parsed.data.confirm.trim().toLowerCase() !== email)
      return c.json({ error: "confirmation_mismatch" as const }, 400);
    const target = await findUserByEmail(db(c.env), email);
    if (!target) return c.json({ error: "user_not_found" as const }, 404);
    const me = c.get("user");
    if (!me) return c.json({ error: "unauthorized" as const }, 401);
    if (target.id === me.id) return c.json({ error: "own_account" as const }, 409);
    if (isAdminEmail(email, config.admin.emails, c.env.ADMIN_EMAILS))
      return c.json({ error: "admin_account" as const }, 409);
    await eraseAccount(c.env, target.id);
    // Workers logs keep who deleted whom by opaque ids only, never the email.
    console.info("admin_delete_user", JSON.stringify({ by: me.id, user: target.id }));
    return c.json({ ok: true as const });
  });
