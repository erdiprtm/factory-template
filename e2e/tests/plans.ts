import product from "../../product.config";

// Plans come from product.config.ts, so these specs pass in every product repo (D-028).
type Plan = (typeof product.plans)[number];

/**
 * What checkout charges for a plan today (D-116, D-152): its founder price while the product has
 * founderPrice on and the offer hasn't ended, else priceIdr. A buyer-limited offer is assumed to
 * have slots left (the e2e database starts empty).
 */
const charged = (plan: Plan): Plan => {
  const f = plan.founder;
  const on = product.pricing.founderPrice && f && !(f.endsAt && Date.now() >= Date.parse(f.endsAt));
  return on ? { ...plan, priceIdr: f.priceIdr } : plan;
};
// Plans for sale only (D-160): the schema requires at least one. priceIdr = the price charged now.
const sale = product.plans.filter((p) => !p.retired) as Plan[];
export const firstPlan = charged(sale[0] as Plan);
export const lastPlan = charged((sale[sale.length - 1] ?? sale[0]) as Plan);
export const idr = (n: number) => `Rp${n.toLocaleString("id-ID")}`;
