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
// The schema requires at least one plan. priceIdr = the price charged now.
export const firstPlan = charged(product.plans[0] as Plan);
export const lastPlan = charged((product.plans[product.plans.length - 1] ?? product.plans[0]) as Plan);
export const idr = (n: number) => `Rp${n.toLocaleString("id-ID")}`;
