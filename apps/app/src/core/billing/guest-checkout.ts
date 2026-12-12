import { api } from "../api";
import { currentTouch } from "../attribution";
import { fbIds, marketingChoice } from "../marketing";

// Buying a plan before signing in (D-154), for a product's own paywall (product.config.ts
// payments.guestPlans). Web only: callers check showsWebPrices first. The server decides the
// price; the answer's redirectUrl is the provider's page, and the provider comes back to
// /beli/selesai, which signs this browser in and goes on to `next`.

export type GuestCheckoutResult =
  | { ok: true; paymentId: string; redirectUrl: string; amountIdr: number }
  | { ok: false; error: "invalid_body" | "unknown_plan" | "payments_unavailable" | "provider_error" | "network" };

/**
 * `next`: where to land once signed in, a path in this app ("/belajar"). Clicking pay records terms
 * and privacy, like the digital buy page (D-130); marketing only if this device already allowed it.
 */
export async function startGuestCheckout(input_: {
  planId: string;
  email: string;
  next?: string;
}): Promise<GuestCheckoutResult> {
  const accept: ("terms" | "privacy" | "marketing")[] = ["terms", "privacy"];
  if (marketingChoice() === "granted") accept.push("marketing");
  const touch = currentTouch();
  // Built first: the route reads its body itself, so the RPC type has no json field to check.
  const input = {
    param: { id: input_.planId },
    json: {
      email: input_.email.trim(),
      accept,
      ...(touch ? { touch } : {}),
      ...(input_.next ? { next: input_.next } : {}),
      ...fbIds(),
    },
  };
  const res = await api.api.plans[":id"]["guest-checkout"].$post(input).catch(() => null);
  if (!res) return { ok: false, error: "network" };
  const body = (await res.json().catch(() => null)) as
    | { paymentId: string; redirectUrl: string; amountIdr: number }
    | { error: string }
    | null;
  if (res.ok && body && "redirectUrl" in body) return { ok: true, ...body };
  const error = body && "error" in body ? body.error : "provider_error";
  return { ok: false, error: error as Exclude<GuestCheckoutResult, { ok: true }>["error"] };
}
