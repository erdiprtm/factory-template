import { paymentCharges, payments, webhookEvents } from "@factory/db";
import { and, countDistinct, desc, eq, gt, isNotNull, isNull, lt, lte, ne, or } from "drizzle-orm";
import { type Db, type Entitlement, grantFromPayment } from "../entitlements";
import { type Download, grantDownload, isGuestId } from "./digital";
import { userIdForEmail } from "./guest-plan";
import {
  CHECKOUT_MAX_MS,
  type CheckoutInput,
  type PaymentProvider,
  type ProviderStatus,
  ProviderTemporaryError,
} from "./provider";

export type Plan = {
  id: string;
  label: string;
  months: number;
  priceIdr: number;
  /** Extra months granted on top of `months`, free (D-116). */
  bonusMonths?: number;
  /** Access never ends before this ISO instant (D-176): the later of the months and this. */
  accessUntil?: string;
  /**
   * A lower price when the product turns it on (D-116): for the first `limit` paid buyers and/or
   * until `endsAt` (an ISO time with offset, D-152).
   */
  founder?: { priceIdr: number; limit?: number; endsAt?: string; label?: string };
};

/** How many months a paid plan grants: what was paid for plus the bonus (D-116). */
export function grantMonths(plan: Pick<Plan, "months" | "bonusMonths">): number {
  return plan.months + (plan.bonusMonths ?? 0);
}

/**
 * Founder slots left for a plan (D-116): its limit minus the buyers who already paid for it at the
 * founder price. Buyers, not payments (D-141): a founder who renews at their price doesn't use a
 * second slot. Null when the plan has no founder price or the product hasn't turned it on.
 */
export async function founderSlotsLeft(db: Db, plan: Plan, founderPrice: boolean): Promise<number | null> {
  if (!founderPrice || !plan.founder || plan.founder.limit === undefined) return null;
  const row = await db
    .select({ n: countDistinct(payments.userId) })
    .from(payments)
    .where(
      and(eq(payments.planId, plan.id), eq(payments.status, "paid"), eq(payments.amountIdr, plan.founder.priceIdr)),
    )
    .get();
  return Math.max(0, plan.founder.limit - (row?.n ?? 0));
}

/**
 * Whether this user already paid for this plan at its founder price (D-141): with
 * pricing.founderRenewal on, they renew at that price, slots or not.
 */
export async function paidFounderPrice(db: Db, plan: Plan, userId: string): Promise<boolean> {
  if (!plan.founder) return false;
  const row = await db
    .select({ id: payments.id })
    .from(payments)
    .where(
      and(
        eq(payments.userId, userId),
        eq(payments.planId, plan.id),
        eq(payments.status, "paid"),
        eq(payments.amountIdr, plan.founder.priceIdr),
      ),
    )
    .get();
  return Boolean(row);
}

/** Whether a founder price's end time has passed (D-152). No `endsAt` = never ends by time. */
export function founderEnded(founder: Plan["founder"], now: Date = new Date()): boolean {
  return founder?.endsAt !== undefined && now.getTime() >= Date.parse(founder.endsAt);
}

/**
 * What a plan costs right now, decided on the server only (D-116): the founder price while slots
 * are left and (D-152) before its `endsAt`, else the normal price. `left` is null when the offer
 * has no buyer limit (time-only). Checkouts started while one slot is left may all get it: a
 * payment keeps the price it was offered (a few over `limit` at most, never a higher charge).
 *
 * `renewal` (D-141, pricing.founderRenewal): a buyer who already paid this plan's founder price
 * keeps it (`kept: true`), even once the slots are gone or founderPrice is switched off.
 */
export async function currentPrice(
  db: Db,
  plan: Plan,
  founderPrice: boolean,
  renewal?: { founderRenewal: boolean; userId: string | null },
  now: Date = new Date(),
): Promise<{ priceIdr: number; founder: { left: number | null; kept: boolean } | null }> {
  if (!plan.founder) return { priceIdr: plan.priceIdr, founder: null };
  const left = await founderSlotsLeft(db, plan, founderPrice);
  if (renewal?.founderRenewal && renewal.userId && (await paidFounderPrice(db, plan, renewal.userId)))
    return { priceIdr: plan.founder.priceIdr, founder: { left: left ?? 0, kept: true } };
  if (!founderPrice || founderEnded(plan.founder, now) || left === 0) return { priceIdr: plan.priceIdr, founder: null };
  return { priceIdr: plan.founder.priceIdr, founder: { left, kept: false } };
}
export type Payment = typeof payments.$inferSelect;

const PENDING_MINUTES = 60;
/** D-178: an open checkout is reused only while at least this much of it is left to pay in. */
export const REUSE_MIN_LEFT_MINUTES = 5;

/**
 * The buyer's open checkout for the same plan and amount (D-178), if one was made in the last
 * hour and has time left: its hosted page is reopened instead of asking the provider again, which
 * Mayar refuses within a minute ("Duplicate request detected"). Same buyer means the same guest
 * email for a checkout without an account, else the same user. Never across plans or amounts,
 * and never for our own checkout screen (no stored page).
 */
async function openCheckout(
  db: Db,
  provider: string,
  input: { userId: string; buyerEmail: string | null; planId: string; amountIdr: number },
  now: Date,
): Promise<{ id: string; checkoutUrl: string } | null> {
  const buyer = input.buyerEmail ? eq(payments.buyerEmail, input.buyerEmail) : eq(payments.userId, input.userId);
  const row = await db
    .select({ id: payments.id, checkoutUrl: payments.checkoutUrl })
    .from(payments)
    .where(
      and(
        buyer,
        eq(payments.provider, provider),
        eq(payments.planId, input.planId),
        eq(payments.amountIdr, input.amountIdr),
        eq(payments.status, "pending"),
        isNotNull(payments.providerRef),
        isNotNull(payments.checkoutUrl),
        gt(payments.createdAt, new Date(now.getTime() - PENDING_MINUTES * 60_000)),
        gt(payments.expiresAt, new Date(now.getTime() + REUSE_MIN_LEFT_MINUTES * 60_000)),
      ),
    )
    .orderBy(desc(payments.createdAt))
    .get();
  return row?.checkoutUrl ? { id: row.id, checkoutUrl: row.checkoutUrl } : null;
}

const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 500);

/** One refused try (D-180): the provider's reason, and how long after the tap it came. */
export type CheckoutRefusal = { atMs: number; error: string };
/** Kept in raw_payload as `checkout`: every refused try, and when a page was made after all. */
export type CheckoutTries = { refused: CheckoutRefusal[]; okAtMs?: number };

/** D-178: why a checkout failed, kept on the payment for /admin. Short, and never the request. */
export function checkoutFailure(err: unknown, refused: CheckoutRefusal[] = []): string {
  return JSON.stringify({ error: reasonOf(err), ...(refused.length > 1 ? { checkout: { refused } } : {}) });
}

/** The tries kept on a payment (D-180), or null when the first one worked. */
export function checkoutTries(raw: string | null): CheckoutTries | null {
  if (!raw?.includes('"checkout"')) return null;
  try {
    const tries = (JSON.parse(raw) as { checkout?: CheckoutTries } | null)?.checkout;
    return Array.isArray(tries?.refused) && tries.refused.length > 0 ? tries : null;
  } catch {
    return null;
  }
}

/** The provider's later answer replaces raw_payload; the refused tries stay with it (D-180). */
function keepTries(before: string | null, raw: string): string {
  const checkout = checkoutTries(before);
  if (!checkout) return raw;
  try {
    return JSON.stringify({ ...(JSON.parse(raw) as object | null), checkout });
  } catch {
    return raw;
  }
}

/** Time for the retries; tests bring their own. */
export type RetryClock = { now: () => number; sleep: (ms: number) => Promise<unknown> };

/**
 * D-180: asks the provider for one checkout, trying again on a passing fault at the provider's own
 * times. Always the same payment, one try at a time. After a try that may have worked with only the
 * answer lost, it first looks for that checkout and uses it, so there are never two. Anything else
 * (a refused request, "busy") ends it at once. A provider that hangs is cut off so that the last
 * try and its look-up end within CHECKOUT_MAX_MS. `onRefused` hears of each refused try as it happens.
 */
async function createCheckout(
  provider: PaymentProvider,
  input: CheckoutInput,
  onRefused: (err: unknown, refused: CheckoutRefusal[]) => Promise<unknown>,
  clock: RetryClock,
) {
  const start = clock.now();
  const elapsed = () => clock.now() - start;
  const refused: CheckoutRefusal[] = [];
  let maybeMade = false;
  for (;;) {
    try {
      const timeoutMs = Math.max(1_000, CHECKOUT_MAX_MS - elapsed() - (provider.findCheckoutMs ?? 0));
      return { ...(await provider.createCheckout({ ...input, timeoutMs })), refused, atMs: elapsed() };
    } catch (err) {
      const atMs = elapsed();
      refused.push({ atMs, error: reasonOf(err) });
      await onRefused(err, refused);
      const passing = err instanceof ProviderTemporaryError;
      if (passing && err.maybeMade) maybeMade = true;
      const next = passing ? provider.checkoutRetryAtMs?.find((at) => at > atMs) : undefined;
      if (next !== undefined) await clock.sleep(Math.max(0, next - elapsed()));
      if (maybeMade) {
        const made = await provider.findCheckout?.(input).catch(() => null);
        if (made) return { ...made, charge: undefined, refused, atMs: elapsed() };
      }
      if (next === undefined) throw err;
    }
  }
}

/**
 * Step 1 of the flow: create a pending payment row, then ask the provider for a hosted checkout.
 * The row exists before the provider call, so every attempt is recorded even if the call fails
 * (with the reason, D-178). The same buyer's open checkout for this plan is reopened instead (D-178).
 * A passing fault at the provider is tried again for up to about 11 s (D-180), on the same row: it
 * reads "failed" with the reason until a try works, so a buyer who leaves meanwhile counts as failed.
 */
export async function startCheckout(
  db: Db,
  provider: PaymentProvider,
  input: {
    user: { id: string; name: string; email: string };
    plan: Plan;
    methods: string[];
    /** The method picked in our own checkout (Pakasir, D-092); validated by the provider. */
    method?: string;
    origin: string;
    /** The buyer's first-touch ad attribution (@factory/core/attribution paymentAttribution). */
    attribution?: Partial<Pick<Payment, "utmSource" | "utmMedium" | "utmCampaign" | "utmContent" | "fbclid">>;
    /** product.config.ts pricing.founderPrice (D-116): charge plan.founder.priceIdr while slots are left. */
    founderPrice?: boolean;
    /** product.config.ts pricing.founderRenewal (D-141): a founder buyer renews at the founder price. */
    founderRenewal?: boolean;
    /**
     * A one-time digital purchase without an account (D-130): `plan` is then the product (months 0),
     * `user.id` a guest id, and the provider returns the buyer to `returnPath(paymentId)`.
     */
    digital?: { returnPath: (paymentId: string) => Promise<string> };
    now?: Date;
    clock?: RetryClock;
  },
): Promise<{ paymentId: string; redirectUrl: string; amountIdr: number; reused: boolean }> {
  const now = input.now ?? new Date();
  // The amount is decided here, from the config and the database: never from the browser.
  const { priceIdr: amountIdr } = await currentPrice(
    db,
    input.plan,
    input.founderPrice ?? false,
    {
      founderRenewal: input.founderRenewal ?? false,
      userId: input.user.id,
    },
    now,
  );
  const buyerEmail = input.digital ? input.user.email.toLowerCase() : null;
  const open = await openCheckout(
    db,
    provider.name,
    { userId: input.user.id, buyerEmail, planId: input.plan.id, amountIdr },
    now,
  );
  if (open) {
    // The return page needs this browser's proof again (a guest's token for this payment).
    if (input.digital) await input.digital.returnPath(open.id);
    return { paymentId: open.id, redirectUrl: open.checkoutUrl, amountIdr, reused: true };
  }
  const paymentId = `pay_${crypto.randomUUID().replaceAll("-", "")}`;
  await db.insert(payments).values({
    id: paymentId,
    userId: input.user.id,
    provider: provider.name,
    providerRef: null,
    planId: input.plan.id,
    amountIdr,
    status: "pending",
    createdAt: now,
    expiresAt: new Date(now.getTime() + PENDING_MINUTES * 60_000),
    paidAt: null,
    rawPayload: null,
    buyerEmail,
    checkoutOrigin: input.digital ? input.origin : null,
    ...input.attribution,
  });
  const back = `${input.origin}${input.digital ? await input.digital.returnPath(paymentId) : `/billing/return?paymentId=${paymentId}`}`;
  const fail = (err: unknown, refused?: CheckoutRefusal[]) =>
    db
      .update(payments)
      .set({ status: "failed", rawPayload: checkoutFailure(err, refused) })
      .where(eq(payments.id, paymentId));
  let failed = false;
  try {
    const { redirectUrl, providerRef, charge, refused, atMs } = await createCheckout(
      provider,
      {
        paymentId,
        amountIdr,
        planId: input.plan.id,
        itemName: input.digital ? input.plan.label : undefined,
        customer: { name: input.user.name || input.user.email, email: input.user.email },
        methods: input.methods,
        successUrl: back,
        failureUrl: back,
        callbackUrl: `${input.origin}/api/webhooks/${provider.name}`,
        expiresInMinutes: PENDING_MINUTES,
        method: input.method,
      },
      async (err, tries) => {
        await fail(err, tries);
        failed = true;
      },
      input.clock ?? { now: Date.now, sleep },
    );
    // A later try worked: open again, with the refused ones kept for /admin.
    const open = failed
      ? { status: "pending" as const, rawPayload: JSON.stringify({ checkout: { refused, okAtMs: atMs } }) }
      : {};
    if (charge) {
      // Our own checkout screen (D-092). Never later than the provider's own expiry: past it the
      // QR or VA can't be paid. Our earlier expiry is enforced by cancelling at the provider.
      const ours = now.getTime() + PENDING_MINUTES * 60_000;
      const expiresAt = new Date(Math.min(ours, charge.providerExpiresAt.getTime()));
      await db.insert(paymentCharges).values({
        paymentId,
        method: charge.method,
        feeIdr: charge.feeIdr,
        totalIdr: charge.totalIdr,
        qrString: charge.qrString,
        vaNumber: charge.vaNumber,
        providerExpiresAt: charge.providerExpiresAt,
        isSandbox: charge.isSandbox,
        statusCheckedAt: null,
        createdAt: now,
      });
      await db
        .update(payments)
        .set({ ...open, providerRef, expiresAt })
        .where(eq(payments.id, paymentId));
    } else {
      await db
        .update(payments)
        .set({ ...open, providerRef, checkoutUrl: redirectUrl })
        .where(eq(payments.id, paymentId));
    }
    return { paymentId, redirectUrl, amountIdr, reused: false };
  } catch (err) {
    if (!failed) await fail(err);
    throw err;
  }
}

export type WebhookOutcome =
  | { kind: "unauthorized" }
  | { kind: "duplicate" }
  /** The webhook said paid but the provider doesn't confirm yet: answer non-2xx so it retries. */
  | { kind: "retry" }
  | { kind: "ignored"; reason: string }
  /**
   * `entitlement` (a plan) or `download` (a digital purchase, D-130) is set only for the one caller
   * that moved the payment to paid (D-092), so the purchase events and the email go out once.
   */
  | {
      kind: "processed";
      payment: Payment;
      entitlement: Entitlement | null;
      download?: Download | null;
      /** A guest plan (D-154) settled onto an existing account: the guest id the checkout used. */
      fromGuest?: string;
    };

export type SettleOutcome = Extract<WebhookOutcome, { kind: "ignored" | "processed" }>;

/**
 * Step 3: verify → record the event once → confirm with the provider → update the payment →
 * grant access if paid. Safe to replay: duplicates stop at the webhook_events unique key, and a
 * payment can grant at most one entitlement.
 */
export async function handleWebhook(
  db: Db,
  provider: PaymentProvider,
  request: Request,
  plans: Plan[],
  now = new Date(),
): Promise<WebhookOutcome> {
  const event = await provider.verifyWebhook(request);
  if (!event) return { kind: "unauthorized" };

  const inserted = await db
    .insert(webhookEvents)
    .values({
      id: crypto.randomUUID(),
      provider: provider.name,
      eventKey: event.eventKey,
      receivedAt: now,
      processedAt: null,
      status: "received",
    })
    .onConflictDoNothing()
    .returning({ id: webhookEvents.id });
  const eventRow = inserted[0];
  if (!eventRow) return { kind: "duplicate" };

  const finish = async (status: string) =>
    db.update(webhookEvents).set({ status, processedAt: new Date() }).where(eq(webhookEvents.id, eventRow.id));

  // Mayar (D-150) never echoes our id: its payment request id is our providerRef (unique per provider).
  const payment = event.paymentId
    ? await db.select().from(payments).where(eq(payments.id, event.paymentId)).get()
    : event.providerRef
      ? await db
          .select()
          .from(payments)
          .where(and(eq(payments.provider, provider.name), eq(payments.providerRef, event.providerRef)))
          .get()
      : undefined;
  if (!payment || payment.provider !== provider.name) {
    await finish("unknown_payment");
    return { kind: "ignored", reason: "unknown payment" };
  }
  if (payment.status === "paid") {
    await finish("already_paid");
    return { kind: "ignored", reason: "already paid" };
  }

  // Never trust the callback body alone: ask the provider (throttled for Pakasir, D-092).
  const confirmed = await throttledStatus(db, provider, payment, now, { wait: true });
  if ((confirmed === "pending" || confirmed === null) && event.status === "paid") {
    // Status APIs can lag the notification (DOKU: up to ~60 s). Release the event key so the
    // provider's retry is processed again instead of being dropped as a duplicate.
    await db.delete(webhookEvents).where(eq(webhookEvents.id, eventRow.id));
    return { kind: "retry" };
  }
  if (confirmed === "pending" || confirmed === null) {
    await finish("still_pending");
    return { kind: "ignored", reason: "still pending at provider" };
  }

  const outcome = await settlePayment(db, payment, confirmed, {
    raw: JSON.stringify(event.raw),
    providerRef: event.providerRef,
    plans,
    now,
  });
  await finish(outcome.kind === "ignored" ? outcome.reason : confirmed === "paid" ? "processed" : confirmed);
  return outcome;
}

/**
 * Applies the provider's confirmed answer to a payment. Shared by the webhook, the status poll,
 * the cancel and the cron (D-092), and safe when they race: the entitlement is granted first (at
 * most one per payment, by its unique key), then the payment moves to paid only if it isn't
 * already. Only that one winner gets `entitlement`, so its caller sends the purchase events and
 * the receipt once. If the worker dies between the two steps, the next confirmation finds the
 * payment unpaid, gets the same entitlement back and finishes.
 */
export async function settlePayment(
  db: Db,
  payment: Payment,
  confirmed: Exclude<ProviderStatus, "pending">,
  opts: {
    raw: string;
    providerRef?: string | null;
    plans: Plan[];
    now?: Date;
    /** The entitlement's source (D-120): "payment" for web checkout, the store for RevenueCat. */
    source?: "payment" | "app_store" | "play_store";
  },
): Promise<SettleOutcome> {
  const now = opts.now ?? new Date();
  const rawPayload = keepTries(payment.rawPayload, opts.raw);
  if (confirmed !== "paid") {
    const rows = await db
      .update(payments)
      .set({ status: confirmed, rawPayload })
      .where(and(eq(payments.id, payment.id), ne(payments.status, "paid")))
      .returning({ id: payments.id });
    if (rows.length === 0) return { kind: "ignored", reason: "already_paid" };
    return { kind: "processed", payment: { ...payment, status: confirmed, rawPayload }, entitlement: null };
  }
  const plan = opts.plans.find((p) => p.id === payment.planId);
  if (!plan && payment.buyerEmail) {
    // A digital purchase (D-130): its download instead of an access period, same race rules.
    const { download } = await grantDownload(db, { ...payment, buyerEmail: payment.buyerEmail }, now);
    const providerRef = opts.providerRef ?? payment.providerRef;
    const won = await db
      .update(payments)
      .set({ status: "paid", paidAt: now, providerRef, rawPayload })
      .where(and(eq(payments.id, payment.id), ne(payments.status, "paid")))
      .returning({ id: payments.id });
    if (won.length === 0) return { kind: "ignored", reason: "already_paid" };
    return {
      kind: "processed",
      payment: { ...payment, status: "paid", paidAt: now, providerRef, rawPayload },
      entitlement: null,
      download,
    };
  }
  if (!plan) return { kind: "ignored", reason: `unknown_plan ${payment.planId}` };
  // A plan bought before signing in (D-154): an account with the buyer's email gets it now;
  // otherwise the guest id holds it until that account exists (claimGuestPlans on sign-in).
  const owner =
    isGuestId(payment.userId) && payment.buyerEmail
      ? ((await userIdForEmail(db, payment.buyerEmail)) ?? payment.userId)
      : payment.userId;
  if (owner !== payment.userId) await db.update(payments).set({ userId: owner }).where(eq(payments.id, payment.id));
  const settled = { ...payment, userId: owner };
  const entitlement = await grantFromPayment(
    db,
    {
      userId: owner,
      paymentId: payment.id,
      planId: plan.id,
      months: grantMonths(plan),
      atLeastUntil: plan.accessUntil ? new Date(plan.accessUntil) : undefined,
      source: opts.source,
    },
    now,
  );
  const providerRef = opts.providerRef ?? payment.providerRef;
  const won = await db
    .update(payments)
    .set({ status: "paid", paidAt: now, providerRef, rawPayload })
    .where(and(eq(payments.id, payment.id), ne(payments.status, "paid")))
    .returning({ id: payments.id });
  if (won.length === 0) return { kind: "ignored", reason: "already_paid" };
  return {
    kind: "processed",
    payment: { ...settled, status: "paid", paidAt: now, providerRef, rawPayload },
    entitlement,
    ...(owner !== payment.userId ? { fromGuest: payment.userId } : {}),
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Asks the provider for a payment's status. For providers with `statusIntervalMs` (Pakasir: once
 * per transaction every 4 s, D-092), at most once per interval per payment across every caller
 * and worker: the slot is claimed with one conditional UPDATE on payment_charges.status_checked_at.
 * Null = the slot was taken. With `wait` (the webhook, which must get an answer) it waits for the
 * next slot once.
 */
export async function throttledStatus(
  db: Db,
  provider: PaymentProvider,
  payment: Pick<Payment, "id" | "providerRef" | "amountIdr">,
  now = new Date(),
  opts: { wait?: boolean } = {},
): Promise<ProviderStatus | null> {
  const ref = { providerRef: payment.providerRef, amountIdr: payment.amountIdr };
  const interval = provider.statusIntervalMs;
  if (!interval) return provider.getStatus(payment.id, ref);
  const claim = async (at: Date) => {
    const rows = await db
      .update(paymentCharges)
      .set({ statusCheckedAt: at })
      .where(
        and(
          eq(paymentCharges.paymentId, payment.id),
          or(
            isNull(paymentCharges.statusCheckedAt),
            lte(paymentCharges.statusCheckedAt, new Date(at.getTime() - interval)),
          ),
        ),
      )
      .returning({ id: paymentCharges.paymentId });
    return rows.length > 0;
  };
  if (await claim(now)) return provider.getStatus(payment.id, ref);
  if (!opts.wait) return null;
  const row = await db
    .select({ at: paymentCharges.statusCheckedAt })
    .from(paymentCharges)
    .where(eq(paymentCharges.paymentId, payment.id))
    .get();
  // No charge row: nothing was created at the provider for this payment.
  if (!row) return "pending";
  const waitMs = Math.min(interval, Math.max(0, (row.at?.getTime() ?? 0) + interval - now.getTime()));
  await sleep(waitMs);
  return (await claim(new Date(now.getTime() + waitMs))) ? provider.getStatus(payment.id, ref) : null;
}

/**
 * The status poll's step, for providers with `statusIntervalMs` (D-092): ask the provider about
 * an unpaid payment, throttled, and settle it on a definite answer. Null when nothing changed
 * (other providers, throttled, still pending, not pending here, not the owner's).
 */
export async function confirmPayment(
  db: Db,
  provider: PaymentProvider,
  input: { userId?: string; paymentId: string; plans: Plan[]; now?: Date },
): Promise<SettleOutcome | null> {
  if (!provider.statusIntervalMs) return null;
  const payment = await db.select().from(payments).where(eq(payments.id, input.paymentId)).get();
  if (!payment || payment.provider !== provider.name || payment.status !== "pending") return null;
  if (input.userId !== undefined && payment.userId !== input.userId) return null;
  const confirmed = await throttledStatus(db, provider, payment, input.now);
  if (confirmed === null || confirmed === "pending") return null;
  return settlePayment(db, payment, confirmed, {
    raw: JSON.stringify({ source: "status_api", status: confirmed }),
    plans: input.plans,
    now: input.now,
  });
}

export type CancelOutcome =
  | { kind: "not_found" }
  | { kind: "not_pending"; status: Payment["status"] }
  /** The provider had a definite answer first (usually: it was just paid). */
  | { kind: "settled"; outcome: SettleOutcome }
  | { kind: "cancelled" }
  | { kind: "cancel_failed" };

/**
 * Cancels an unpaid payment at the provider (Pakasir, D-092): when the buyer picks another
 * method, when the countdown ends, or from the cron past our expiry. Asks the status first (when
 * the throttle allows), so a payment that just completed is granted instead. The row becomes
 * `expired` only after the provider confirmed the cancel; a payment that completes anyway is
 * still granted by its webhook (settlePayment accepts expired → paid).
 */
export async function cancelPayment(
  db: Db,
  provider: PaymentProvider,
  input: { userId?: string; paymentId: string; plans: Plan[]; now?: Date },
): Promise<CancelOutcome> {
  const payment = await db.select().from(payments).where(eq(payments.id, input.paymentId)).get();
  if (!payment || payment.provider !== provider.name) return { kind: "not_found" };
  if (input.userId !== undefined && payment.userId !== input.userId) return { kind: "not_found" };
  if (payment.status !== "pending") return { kind: "not_pending", status: payment.status };
  if (!provider.cancel) return { kind: "cancel_failed" };
  const confirmed = await throttledStatus(db, provider, payment, input.now);
  if (confirmed && confirmed !== "pending") {
    const raw = JSON.stringify({ source: "status_api", status: confirmed });
    const outcome = await settlePayment(db, payment, confirmed, { raw, plans: input.plans, now: input.now });
    return { kind: "settled", outcome };
  }
  const ok = await provider.cancel(payment.id, { providerRef: payment.providerRef, amountIdr: payment.amountIdr });
  if (!ok) return { kind: "cancel_failed" };
  await db
    .update(payments)
    .set({ status: "expired" })
    .where(and(eq(payments.id, payment.id), eq(payments.status, "pending")));
  return { kind: "cancelled" };
}

/** The checkout screen's details for the owner of a payment (D-092), or null. */
export async function paymentCharge(db: Db, userId: string, paymentId: string) {
  const row = await db
    .select({
      status: payments.status,
      planId: payments.planId,
      amountIdr: payments.amountIdr,
      expiresAt: payments.expiresAt,
      method: paymentCharges.method,
      feeIdr: paymentCharges.feeIdr,
      totalIdr: paymentCharges.totalIdr,
      qrString: paymentCharges.qrString,
      vaNumber: paymentCharges.vaNumber,
      isSandbox: paymentCharges.isSandbox,
    })
    .from(payments)
    .innerJoin(paymentCharges, eq(paymentCharges.paymentId, payments.id))
    .where(and(eq(payments.id, paymentId), eq(payments.userId, userId)))
    .get();
  return row ?? null;
}

/** A provider's pending payments past our expiry, for the cron to cancel there first (D-092). */
export async function overduePayments(db: Db, providerName: string, now = new Date(), limit = 20) {
  return db
    .select({ id: payments.id })
    .from(payments)
    .where(and(eq(payments.provider, providerName), eq(payments.status, "pending"), lt(payments.expiresAt, now)))
    .limit(limit);
}

/** Step 5 (cron): pending payments past their expiry become expired. Returns how many. */
export async function expirePendingPayments(db: Db, now = new Date()): Promise<number> {
  const rows = await db
    .update(payments)
    .set({ status: "expired" })
    .where(and(eq(payments.status, "pending"), lt(payments.expiresAt, now)))
    .returning({ id: payments.id });
  return rows.length;
}

/** Step 4: the return page polls this. Only the owner may read a payment. */
export async function paymentStatus(db: Db, userId: string, paymentId: string) {
  const row = await db
    .select({
      status: payments.status,
      planId: payments.planId,
      amountIdr: payments.amountIdr,
      paidAt: payments.paidAt,
    })
    .from(payments)
    .where(and(eq(payments.id, paymentId), eq(payments.userId, userId)))
    .get();
  return row ?? null;
}
