import { entitlements, payments, user } from "@factory/db";
import { and, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { type Db, latestExpiry } from "../entitlements";

// Plans bought before signing in (D-154). The buyer gives an email, pays, and the payment's
// `user_id` is a per-checkout guest id with `buyer_email` set, like a digital purchase (D-130).
// The access period belongs to the email:
//   - settling: an account that already has the email gets the period at once;
//   - otherwise the guest id holds it until an account with that email exists, and the first
//     sign-in (any device, any method) moves it over with `claimGuestPlans`.

/** A guest id (`guest_<uuid>`, D-130): exact prefix, no LIKE wildcards. */
const isGuest = (col: SQLiteColumn): SQL => sql`substr(${col}, 1, 6) = 'guest_'`;

/** The account id for an email, or null when nobody has signed up with it. */
export async function userIdForEmail(db: Db, email: string): Promise<string | null> {
  const row = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(sql`lower(${user.email})`, email.toLowerCase()))
    .get();
  return row?.id ?? null;
}

/**
 * Moves every paid guest plan period bought with this email onto the account. Each keeps its
 * length and starts no earlier than the account's latest expiry, so periods never overlap.
 * Safe to call on every sign-in: once moved, nothing matches. Returns how many were moved.
 */
export async function claimGuestPlans(db: Db, owner: { id: string; email: string }): Promise<number> {
  const mail = owner.email.toLowerCase();
  const bought = await db
    .select({ id: payments.id })
    .from(payments)
    .where(and(eq(payments.buyerEmail, mail), eq(payments.status, "paid"), isGuest(payments.userId)));
  if (bought.length === 0) return 0;
  const ids = bought.map((p) => p.id);
  const rows = await db
    .select()
    .from(entitlements)
    .where(and(inArray(entitlements.paymentId, ids), isGuest(entitlements.userId)))
    .orderBy(entitlements.startsAt);
  let moved = 0;
  for (const row of rows) {
    const length = row.expiresAt.getTime() - row.startsAt.getTime();
    const latest = await latestExpiry(db, owner.id);
    const startsAt = latest && latest > row.startsAt ? latest : row.startsAt;
    const done = await db
      .update(entitlements)
      .set({ userId: owner.id, startsAt, expiresAt: new Date(startsAt.getTime() + length) })
      // Conditional: two sign-ins at once move a period once.
      .where(and(eq(entitlements.id, row.id), eq(entitlements.userId, row.userId)))
      .returning({ id: entitlements.id });
    if (done.length > 0) moved++;
  }
  await db
    .update(payments)
    .set({ userId: owner.id })
    .where(and(inArray(payments.id, ids), isGuest(payments.userId)));
  return moved;
}
