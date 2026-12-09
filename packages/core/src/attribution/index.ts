// First-touch ad attribution and first-party funnel events (sell engine, D-033).
//
// A device gets a random anonId and a "touch" on its first visit: UTM tags, fbclid, landing
// path, time. The touch travels site → app in the CTA link's query string (different origins),
// is attached to the user at signup, and is copied onto every payment at checkout. Funnel events
// are stored first-party (no consent needed: random ids, no personal data) so /admin can show the
// funnel and per-campaign CAC/ROAS without asking a third party.
import { attributions, funnelEvents, payments } from "@factory/db";
import { and, asc, type Column, eq, lt, ne, or, sql } from "drizzle-orm";
import type { ClientFunnelEvent, FunnelEvent } from "../analytics";
import type { Db } from "../entitlements";
import { type Experiment, type ExperimentTag, experimentTag } from "../experiments";
import type { Attribution, Touch } from "./touch";

export * from "./touch";

/**
 * Attaches a touch to a user (at signup). First touch wins: an existing row keeps its values. Only
 * when the row came from the same device does a fuller touch fill the fields it lacked (D-147): the
 * server may save a device's touch from its funnel events first, without fbclid or utm_medium.
 */
export async function saveAttribution(db: Db, userId: string, touch: Touch, now = new Date()): Promise<boolean> {
  const fill = (column: Column, value: string | undefined) =>
    value === undefined ? column : sql`coalesce(${column}, ${value})`;
  const rows = await db
    .insert(attributions)
    .values({
      id: crypto.randomUUID(),
      userId,
      anonId: touch.anonId,
      utmSource: touch.utm_source ?? null,
      utmMedium: touch.utm_medium ?? null,
      utmCampaign: touch.utm_campaign ?? null,
      utmContent: touch.utm_content ?? null,
      fbclid: touch.fbclid ?? null,
      landingPath: touch.landingPath ?? null,
      firstSeenAt: new Date(Math.min(touch.firstSeenAt, now.getTime())),
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: attributions.id });
  if (rows.length > 0) return true;
  await db
    .update(attributions)
    .set({
      utmSource: fill(attributions.utmSource, touch.utm_source),
      utmMedium: fill(attributions.utmMedium, touch.utm_medium),
      utmCampaign: fill(attributions.utmCampaign, touch.utm_campaign),
      utmContent: fill(attributions.utmContent, touch.utm_content),
      fbclid: fill(attributions.fbclid, touch.fbclid),
      landingPath: fill(attributions.landingPath, touch.landingPath),
      firstSeenAt: sql`min(${attributions.firstSeenAt}, ${Math.min(touch.firstSeenAt, now.getTime())})`,
    })
    .where(and(eq(attributions.userId, userId), eq(attributions.anonId, touch.anonId)));
  return false;
}

/**
 * A device's touch as its first-party funnel events know it (D-147): the earliest event's UTM tags
 * and time. The server uses it when it must attach a touch before the app sends its own, so a
 * signup isn't recorded without its device and campaign. Null when the device sent no event.
 */
export async function touchFromEvents(db: Db, anonId: string): Promise<Touch | null> {
  const first = await db
    .select({
      utmSource: funnelEvents.utmSource,
      utmCampaign: funnelEvents.utmCampaign,
      utmContent: funnelEvents.utmContent,
      createdAt: funnelEvents.createdAt,
    })
    .from(funnelEvents)
    .where(eq(funnelEvents.anonId, anonId))
    .orderBy(asc(funnelEvents.createdAt))
    .limit(1)
    .get();
  if (!first) return null;
  return {
    anonId,
    firstSeenAt: first.createdAt.getTime(),
    ...(first.utmSource ? { utm_source: first.utmSource } : {}),
    ...(first.utmCampaign ? { utm_campaign: first.utmCampaign } : {}),
    ...(first.utmContent ? { utm_content: first.utmContent } : {}),
  };
}

export type UserAttribution = typeof attributions.$inferSelect;

export async function attributionFor(db: Db, userId: string): Promise<UserAttribution | null> {
  return (await db.select().from(attributions).where(eq(attributions.userId, userId)).get()) ?? null;
}

/** The payment columns that snapshot the buyer's attribution at checkout. */
export function paymentAttribution(a: UserAttribution | null) {
  return {
    utmSource: a?.utmSource ?? null,
    utmMedium: a?.utmMedium ?? null,
    utmCampaign: a?.utmCampaign ?? null,
    utmContent: a?.utmContent ?? null,
    fbclid: a?.fbclid ?? null,
  };
}

/**
 * Browser funnel events (POST /api/events), keyed by the device's anonId. The A/B arm is derived
 * here from the anonId (D-094), never taken from the browser.
 */
export async function recordClientEvents(
  db: Db,
  input: {
    anonId: string;
    attribution: Pick<Attribution, "utm_source" | "utm_campaign" | "utm_content">;
    /** The page's pathname (D-133), already cleaned by the API. */
    path?: string;
    events: { event: ClientFunnelEvent; step?: number }[];
    experiment?: Experiment | null;
  },
  now = new Date(),
): Promise<void> {
  if (input.events.length === 0) return;
  const tag = experimentTag(input.experiment ?? null, input.anonId);
  const rows = input.events.map((e) => ({
    id: crypto.randomUUID(),
    event: e.event,
    anonId: input.anonId,
    userId: null,
    step: e.step ?? null,
    utmSource: input.attribution.utm_source ?? null,
    utmCampaign: input.attribution.utm_campaign ?? null,
    valueIdr: null,
    experiment: tag?.experiment ?? null,
    variant: tag?.variant ?? null,
    createdAt: now,
    path: input.path ?? null,
    utmContent: input.attribution.utm_content ?? null,
  }));
  // D1 binds at most 100 variables per query: 13 columns → 7 rows a statement (D-113, D-133). A batch of
  // up to 20 events used to fail with "too many SQL variables".
  for (let i = 0; i < rows.length; i += FUNNEL_ROWS_PER_INSERT)
    await db.insert(funnelEvents).values(rows.slice(i, i + FUNNEL_ROWS_PER_INSERT));
}

/** funnel_events has 13 columns (D-133); D1 allows 100 bound variables per statement. */
export const FUNNEL_ROWS_PER_INSERT = 7;

/**
 * Server funnel events (purchase, renewal, refund) for a user, joined to their device's anonId,
 * which also gives the A/B arm (D-094). Returns that arm, for the event's analytics properties.
 */
export async function recordServerEvent(
  db: Db,
  input: {
    event: Extract<FunnelEvent, "purchase" | "renewal" | "refund">;
    userId: string;
    valueIdr: number;
    utmCampaign: string | null;
    utmSource: string | null;
    experiment?: Experiment | null;
  },
  now = new Date(),
): Promise<ExperimentTag | null> {
  const a = await attributionFor(db, input.userId);
  const tag = experimentTag(input.experiment ?? null, a?.anonId);
  await db.insert(funnelEvents).values({
    id: crypto.randomUUID(),
    event: input.event,
    anonId: a?.anonId ?? null,
    userId: input.userId,
    step: null,
    utmSource: input.utmSource,
    utmCampaign: input.utmCampaign,
    valueIdr: input.valueIdr,
    experiment: tag?.experiment ?? null,
    variant: tag?.variant ?? null,
    createdAt: now,
  });
  return tag;
}

/** The id of a user's one signup_completed row, and the shared Pixel eventID / CAPI event_id. */
export const signupEventId = (userId: string) => `signup_completed:${userId}`;

/**
 * Records signup_completed once per user (D-122): the row's id is fixed, so a second call, also a
 * concurrent one, inserts nothing. Returns whether this call recorded it, with the A/B arm.
 */
export async function recordSignupCompleted(
  db: Db,
  input: { userId: string; experiment?: Experiment | null },
  now = new Date(),
): Promise<{ recorded: boolean; tag: ExperimentTag | null; attribution: UserAttribution | null }> {
  const id = signupEventId(input.userId);
  // /me calls this on every load in an account's first day: a read settles the usual case.
  const done = await db.select({ id: funnelEvents.id }).from(funnelEvents).where(eq(funnelEvents.id, id)).limit(1);
  if (done.length > 0) return { recorded: false, tag: null, attribution: null };
  const a = await attributionFor(db, input.userId);
  const tag = experimentTag(input.experiment ?? null, a?.anonId);
  const rows = await db
    .insert(funnelEvents)
    .values({
      id,
      event: "signup_completed",
      anonId: a?.anonId ?? null,
      userId: input.userId,
      step: null,
      utmSource: a?.utmSource ?? null,
      utmCampaign: a?.utmCampaign ?? null,
      utmContent: a?.utmContent ?? null,
      valueIdr: null,
      experiment: tag?.experiment ?? null,
      variant: tag?.variant ?? null,
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: funnelEvents.id });
  return { recorded: rows.length > 0, tag, attribution: a };
}

/** A confirmed payment is the user's "purchase" if no paid one came before it, otherwise a "renewal". */
export async function paidEventKind(
  db: Db,
  payment: { id: string; userId: string; paidAt: Date | null },
): Promise<"purchase" | "renewal"> {
  const paidAt = payment.paidAt ?? new Date();
  const earlier = await db
    .select({ id: payments.id })
    .from(payments)
    .where(
      and(
        eq(payments.userId, payment.userId),
        eq(payments.status, "paid"),
        ne(payments.id, payment.id),
        lt(payments.paidAt, paidAt),
      ),
    )
    .limit(1);
  return earlier.length > 0 ? "renewal" : "purchase";
}

/** UU PDP: the user's attribution and funnel events (export), and their removal (erasure). */
export async function exportAttribution(db: Db, userId: string) {
  const a = await attributionFor(db, userId);
  const events = await db
    .select({ event: funnelEvents.event, step: funnelEvents.step, createdAt: funnelEvents.createdAt })
    .from(funnelEvents)
    .where(
      a?.anonId
        ? or(eq(funnelEvents.userId, userId), eq(funnelEvents.anonId, a.anonId))
        : eq(funnelEvents.userId, userId),
    );
  return { attribution: a, funnelEvents: events };
}

export async function deleteAttribution(db: Db, userId: string): Promise<void> {
  const a = await attributionFor(db, userId);
  if (a?.anonId) await db.delete(funnelEvents).where(eq(funnelEvents.anonId, a.anonId));
  await db.delete(funnelEvents).where(eq(funnelEvents.userId, userId));
  await db.delete(attributions).where(eq(attributions.userId, userId));
}

/** Funnel events are kept 400 days (a year of comparisons). Payments hold the revenue history. */
export const FUNNEL_RETENTION_DAYS = 400;

export async function purgeFunnelEvents(db: Db, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - FUNNEL_RETENTION_DAYS * 86_400_000);
  const rows = await db
    .delete(funnelEvents)
    .where(lt(funnelEvents.createdAt, cutoff))
    .returning({ id: funnelEvents.id });
  return rows.length;
}
