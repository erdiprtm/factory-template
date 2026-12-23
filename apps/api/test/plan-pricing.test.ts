import { env } from "cloudflare:workers";
import {
  currentPrice,
  FakeProvider,
  founderSlotsLeft,
  grantMonths,
  handleWebhook,
  type Plan,
  paidFounderPrice,
  startCheckout,
} from "@factory/core/billing";
import { payments, schema } from "@factory/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vitest";

// D-116: bonus months and the founder price, decided by the server, against real local D1. Each
// test uses its own plan ids, so paid payments from other tests never count toward a limit.
const db = drizzle(env.DB, { schema });
const NOW = new Date("2026-11-01T00:00:00Z");

let provider: FakeProvider;
let tag: string;
beforeEach(() => {
  provider = new FakeProvider();
  tag = crypto.randomUUID().slice(0, 8);
});

const newUser = () => {
  const id = `user-${crypto.randomUUID()}`;
  return { id, name: "Sari", email: `${id}@example.com` };
};

async function buy(
  plan: Plan,
  founderPrice: boolean,
  opts: { user?: ReturnType<typeof newUser>; founderRenewal?: boolean } = {},
) {
  const { paymentId, amountIdr } = await startCheckout(db, provider, {
    user: opts.user ?? newUser(),
    plan,
    methods: ["QRIS"],
    origin: "https://app.example",
    founderPrice,
    founderRenewal: opts.founderRenewal,
    now: NOW,
  });
  const outcome = await handleWebhook(db, provider, provider.pay(paymentId, `evt-${paymentId}`), [plan], NOW);
  return { paymentId, amountIdr, outcome };
}

describe("grant length (D-116)", () => {
  it("months + bonusMonths; no bonus = months", () => {
    expect(grantMonths({ months: 12 })).toBe(12);
    expect(grantMonths({ months: 12, bonusMonths: 0 })).toBe(12);
    expect(grantMonths({ months: 12, bonusMonths: 2 })).toBe(14);
  });

  it("a paid plan with a bonus grants the extra months", async () => {
    const plan: Plan = { id: `b-${tag}`, label: "12 bulan", months: 12, priceIdr: 249000, bonusMonths: 2 };
    const { outcome, amountIdr } = await buy(plan, false);
    expect(amountIdr).toBe(249000);
    expect(outcome.kind).toBe("processed");
    if (outcome.kind === "processed")
      expect(outcome.entitlement?.expiresAt.toISOString()).toBe("2028-01-01T00:00:00.000Z");
  });

  it("accessUntil (D-176): a payment grants until the later of its months and that instant", async () => {
    const until = "2027-06-30T23:59:59+07:00";
    const plan: Plan = { id: `u-${tag}`, label: "Sampai SKD", months: 3, priceIdr: 79000, accessUntil: until };
    const { outcome } = await buy(plan, false);
    expect(outcome.kind).toBe("processed");
    if (outcome.kind === "processed") expect(outcome.entitlement?.expiresAt).toEqual(new Date(until));
  });
});

describe("founder price (D-116)", () => {
  const plan = (): Plan => ({
    id: `f-${tag}`,
    label: "12 bulan",
    months: 12,
    priceIdr: 249000,
    founder: { priceIdr: 149000, limit: 2 },
  });

  it("off: the normal price, whatever the plan says", async () => {
    const p = plan();
    expect(await founderSlotsLeft(db, p, false)).toBeNull();
    expect(await currentPrice(db, p, false)).toEqual({ priceIdr: 249000, founder: null });
    const { amountIdr, paymentId } = await buy(p, false);
    expect(amountIdr).toBe(249000);
    expect((await db.select().from(payments).where(eq(payments.id, paymentId)).get())?.amountIdr).toBe(249000);
    expect(provider.checkouts[0]?.amountIdr).toBe(249000);
  });

  it("on: the founder price until `limit` payments are paid at it, then the normal price", async () => {
    const p = plan();
    expect(await currentPrice(db, p, true)).toEqual({ priceIdr: 149000, founder: { left: 2, kept: false } });
    // A pending (unpaid) checkout doesn't use a slot.
    await startCheckout(db, provider, {
      user: newUser(),
      plan: p,
      methods: ["QRIS"],
      origin: "https://app.example",
      founderPrice: true,
      now: NOW,
    });
    expect(await founderSlotsLeft(db, p, true)).toBe(2);

    const first = await buy(p, true);
    expect(first.amountIdr).toBe(149000);
    expect(provider.checkouts.at(-1)?.amountIdr).toBe(149000);
    expect(await currentPrice(db, p, true)).toEqual({ priceIdr: 149000, founder: { left: 1, kept: false } });
    expect((await buy(p, true)).amountIdr).toBe(149000);

    // Limit reached.
    expect(await currentPrice(db, p, true)).toEqual({ priceIdr: 249000, founder: null });
    const third = await buy(p, true);
    expect(third.amountIdr).toBe(249000);
    expect(third.outcome.kind).toBe("processed");
    // Normal-price payments don't count as founder ones.
    expect(await founderSlotsLeft(db, p, true)).toBe(0);
  });

  it("a plan without a founder price is unaffected by the switch", async () => {
    const p: Plan = { id: `n-${tag}`, label: "6 bulan", months: 6, priceIdr: 149000 };
    expect(await currentPrice(db, p, true)).toEqual({ priceIdr: 149000, founder: null });
  });
});

describe("time-limited founder price (D-152)", () => {
  it("the offer price until endsAt, then the normal price; no buyer limit = no slots", async () => {
    const plan: Plan = {
      id: `t-${tag}`,
      label: "Sampai SKD",
      months: 4,
      priceIdr: 99000,
      founder: { priceIdr: 69000, endsAt: "2027-01-31T23:59:59+07:00", label: "Diskon Tahun Baru" },
    };
    const before = new Date("2027-01-31T16:59:00Z"); // 23:59 WIB
    const after = new Date("2027-01-31T17:00:00Z"); // 00:00 WIB, 1 Feb
    expect(await currentPrice(db, plan, true, undefined, before)).toEqual({
      priceIdr: 69000,
      founder: { left: null, kept: false },
    });
    expect(await currentPrice(db, plan, true, undefined, after)).toEqual({ priceIdr: 99000, founder: null });
    expect(await currentPrice(db, plan, false, undefined, before)).toEqual({ priceIdr: 99000, founder: null });
    const { amountIdr } = await startCheckout(db, provider, {
      user: newUser(),
      plan,
      methods: ["QRIS"],
      origin: "https://app.example",
      founderPrice: true,
      now: after,
    });
    expect(amountIdr).toBe(99000);
  });

  it("with a limit too: whichever runs out first", async () => {
    const plan: Plan = {
      id: `tl-${tag}`,
      label: "1 bulan",
      months: 1,
      priceIdr: 39000,
      founder: { priceIdr: 29000, limit: 1, endsAt: "2027-01-31T23:59:59+07:00" },
    };
    const before = new Date("2027-01-01T00:00:00Z");
    expect((await currentPrice(db, plan, true, undefined, before)).founder).toEqual({ left: 1, kept: false });
    await buy(plan, true);
    expect(await currentPrice(db, plan, true, undefined, before)).toEqual({ priceIdr: 39000, founder: null });
  });
});

describe("founder renewal (D-141)", () => {
  const plan = (): Plan => ({
    id: `r-${tag}`,
    label: "1 bulan",
    months: 1,
    priceIdr: 39000,
    founder: { priceIdr: 29000, limit: 1 },
  });

  it("on: a founder buyer renews at the founder price after the slots are gone; others pay the normal price", async () => {
    const p = plan();
    const founder = newUser();
    expect((await buy(p, true, { user: founder, founderRenewal: true })).amountIdr).toBe(29000);
    expect(await founderSlotsLeft(db, p, true)).toBe(0);

    const renewal = { founderRenewal: true, userId: founder.id };
    expect(await paidFounderPrice(db, p, founder.id)).toBe(true);
    expect(await currentPrice(db, p, true, renewal)).toEqual({ priceIdr: 29000, founder: { left: 0, kept: true } });
    const again = await buy(p, true, { user: founder, founderRenewal: true });
    expect(again.amountIdr).toBe(29000);
    expect(again.outcome.kind).toBe("processed");
    // Buyers, not payments: the renewal used no second slot.
    expect(await founderSlotsLeft(db, p, true)).toBe(0);
    expect(await founderSlotsLeft(db, { ...p, founder: { priceIdr: 29000, limit: 2 } }, true)).toBe(1);

    const other = newUser();
    expect(await paidFounderPrice(db, p, other.id)).toBe(false);
    expect((await buy(p, true, { user: other, founderRenewal: true })).amountIdr).toBe(39000);
    // Signed out: the public price.
    expect(await currentPrice(db, p, true, { founderRenewal: true, userId: null })).toEqual({
      priceIdr: 39000,
      founder: null,
    });
  });

  it("on: still kept once founderPrice is switched off (new founder sales closed)", async () => {
    const p = plan();
    const founder = newUser();
    await buy(p, true, { user: founder });
    expect(await currentPrice(db, p, false, { founderRenewal: true, userId: founder.id })).toEqual({
      priceIdr: 29000,
      founder: { left: 0, kept: true },
    });
    expect((await buy(p, false, { user: founder, founderRenewal: true })).amountIdr).toBe(29000);
  });

  it("off: a founder buyer pays the normal price once the slots are gone", async () => {
    const p = plan();
    const founder = newUser();
    expect((await buy(p, true, { user: founder })).amountIdr).toBe(29000);
    expect(await currentPrice(db, p, true, { founderRenewal: false, userId: founder.id })).toEqual({
      priceIdr: 39000,
      founder: null,
    });
    expect((await buy(p, true, { user: founder })).amountIdr).toBe(39000);
  });

  it("only the plan they bought at the founder price, and only that exact amount", async () => {
    const p = plan();
    const founder = newUser();
    await buy(p, true, { user: founder });
    const longer: Plan = { ...p, id: `r3-${tag}`, months: 3, priceIdr: 79000, founder: { priceIdr: 59000, limit: 1 } };
    // Another plan: its own slots decide (one left here), not the founder status from the 1-month plan.
    expect(await paidFounderPrice(db, longer, founder.id)).toBe(false);
    expect(await currentPrice(db, longer, true, { founderRenewal: true, userId: founder.id })).toEqual({
      priceIdr: 59000,
      founder: { left: 1, kept: false },
    });
    // A plan whose founder price changed no longer matches the old payments.
    expect(await paidFounderPrice(db, { ...p, founder: { priceIdr: 25000, limit: 1 } }, founder.id)).toBe(false);
  });
});
