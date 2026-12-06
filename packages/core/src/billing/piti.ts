import type { CheckoutInput, PaymentProvider, PaymentRef, ProviderStatus, WebhookResult } from "./provider";

// Piti (piti.id, Layerbeat Pay; processed by the licensed PJP Manjo), D-140. Read 2026-12-07:
//   https://pay.piti.id/openapi.yaml, https://docs.piti.id/id/ (quickstart, authentication,
//   payments/payment-page, webhooks).
// - One base URL for test and live; the key decides the mode (lbp_test_… / lbp_live_…). Server only.
// - POST /v1/payments (Idempotency-Key header) → 201 Payment {id, status, checkout_url, expires_at, …}.
// - GET /v1/payments/{id} → Payment. 404 for another app's or mode's payment.
// - POST /v1/payments/{id}/simulate (test keys only) → 200 Payment, marked paid.
// - Webhook: header `LayerbeatPay-Signature: t=<unix s>,v1=<hex>`, v1 = lowercase hex
//   HMAC-SHA256(whsec_ secret, `${t}.${raw body}`). Reject |now - t| > 300 s. At-least-once: dedupe
//   by event `id`. Body {id, object: "event", type, mode, created_at, data: Payment}. Answer 2xx in 10 s.

export const PITI_API = "https://pay.piti.id";

/** Piti's own tolerance for the signed timestamp, both directions (docs: 5 minutes). */
export const PITI_SIGNATURE_TOLERANCE_S = 300;

/**
 * Missed-webhook fallback (D-128 as for DOKU): the return page, "Saya sudah bayar" and the cron
 * ask Piti at most once per 20 s per payment. Piti allows 120 requests a minute per key.
 */
export const PITI_STATUS_FALLBACK_MS = 20_000;

/**
 * The method sent to Piti: the first of product.config.ts payments.methods. `qris` = QRIS only
 * (Piti charges no QRIS fee up to Rp100.000); `any` = the buyer picks on Piti's page among the
 * methods that accept the amount. VA and card need more fields and are not offered yet.
 */
export const PITI_METHOD_CODES = ["qris", "any"] as const;
export type PitiMethod = (typeof PITI_METHOD_CODES)[number];

/** Piti's limits for `expires_in` (seconds): min 60, and QRIS/VA at most 24 hours. */
const MIN_EXPIRES_S = 60;
const MAX_EXPIRES_S = 86_400;

export type PitiConfig = {
  /** lbp_test_… in test mode, lbp_live_… in live mode; a key of the other mode is refused. */
  apiKey: string;
  /** The app's whsec_… signing secret (dashboard > Developer > app > Webhook). */
  webhookSecret: string;
  mode: "test" | "live";
  fetchImpl?: typeof fetch;
  now?: () => number;
};

type PitiPayment = {
  id?: string;
  object?: string;
  mode?: string;
  reference?: string;
  status?: string;
  amount?: number;
  checkout_url?: string;
};

type PitiEvent = {
  id?: string;
  object?: string;
  type?: string;
  mode?: string;
  data?: PitiPayment;
};

const encoder = new TextEncoder();

function toHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Lowercase hex HMAC-SHA256 of `${t}.${rawBody}`, as Piti signs a webhook. */
export async function pitiSignature(secret: string, t: string, rawBody: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  return toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(`${t}.${rawBody}`)));
}

/** Constant-time string comparison (length is not secret: hex digests are always 64 chars). */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Parses `t=<unix>,v1=<hex>[,v1=<hex>…]`. Null when it is malformed. */
export function parsePitiSignature(header: string): { t: string; v1: string[] } | null {
  let t: string | null = null;
  const v1: string[] = [];
  for (const part of header.split(",")) {
    const eq = part.indexOf("=");
    if (eq < 0) return null;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k === "t") {
      if (t !== null || !/^\d{1,12}$/.test(v)) return null;
      t = v;
    } else if (k === "v1") {
      if (!/^[0-9a-f]{64}$/.test(v)) return null;
      v1.push(v);
    }
  }
  return t !== null && v1.length > 0 ? { t, v1 } : null;
}

/**
 * Piti → our status. A paid payment is never undone, only refunded (then we treat it as failed,
 * like DOKU's REFUNDED). `paid` can still follow `expired` (paid_late), which settlePayment allows.
 */
function mapStatus(status: string | undefined): ProviderStatus {
  switch (status) {
    case "paid":
      return "paid";
    case "expired":
      return "expired";
    case "failed":
    case "refunded":
      return "failed";
    default:
      return "pending";
  }
}

export class PitiProvider implements PaymentProvider {
  readonly name = "piti";
  readonly statusFallbackMs = PITI_STATUS_FALLBACK_MS;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly config: PitiConfig) {
    // Sandbox only unless the human switched production live (Operating rule 7): a live key never
    // runs in test mode, and a test key never pretends to be live.
    const prefix = config.mode === "live" ? "lbp_live_" : "lbp_test_";
    if (!config.apiKey.startsWith(prefix)) throw new Error(`Piti ${config.mode} mode needs a ${prefix}… key`);
    if (!config.webhookSecret) throw new Error("Piti needs its whsec_… webhook secret");
    this.fetchImpl = config.fetchImpl ?? ((...args) => fetch(...args));
    this.now = config.now ?? Date.now;
  }

  private request(method: string, path: string, init: { body?: unknown; idempotencyKey?: string } = {}) {
    return this.fetchImpl(`${PITI_API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        Accept: "application/json",
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(init.idempotencyKey ? { "Idempotency-Key": init.idempotencyKey } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  }

  async createCheckout(input: CheckoutInput): Promise<{ redirectUrl: string; providerRef: string }> {
    if (!Number.isInteger(input.amountIdr) || input.amountIdr < 1000) {
      throw new Error("Piti needs an integer IDR amount of at least 1000");
    }
    const method = (PITI_METHOD_CODES as readonly string[]).includes(input.methods[0] ?? "")
      ? (input.methods[0] as PitiMethod)
      : "qris";
    const expiresIn = Math.min(MAX_EXPIRES_S, Math.max(MIN_EXPIRES_S, Math.round(input.expiresInMinutes * 60)));
    const res = await this.request("POST", "/v1/payments", {
      // One Piti payment per our payment: a retried request replays the first answer.
      idempotencyKey: input.paymentId,
      body: {
        amount: input.amountIdr,
        reference: input.paymentId,
        method,
        expires_in: expiresIn,
        description: (input.itemName ?? `Langganan ${input.planId}`).slice(0, 255),
        customer: { name: input.customer.name.slice(0, 120), email: input.customer.email.slice(0, 120) },
        return_url: input.successUrl,
        metadata: { payment_id: input.paymentId, plan_id: input.planId },
      },
    });
    const json = (await res.json().catch(() => ({}))) as PitiPayment & { error?: { code?: string; message?: string } };
    if (!res.ok || !json.id || !json.checkout_url) {
      const why = [json.error?.code, json.error?.message].filter(Boolean).join(": ") || "-";
      throw new Error(`Piti checkout failed (HTTP ${res.status}: ${why})`);
    }
    return { redirectUrl: json.checkout_url, providerRef: json.id };
  }

  async verifyWebhook(request: Request): Promise<WebhookResult | null> {
    const parsed = parsePitiSignature(request.headers.get("layerbeatpay-signature") ?? "");
    if (!parsed) return null;
    // Replays: Piti re-signs every retry with a fresh t, so an old t is never legitimate.
    const nowS = Math.floor(this.now() / 1000);
    if (Math.abs(nowS - Number(parsed.t)) > PITI_SIGNATURE_TOLERANCE_S) return null;

    // The signature covers the raw bytes as received, never a re-serialized copy.
    const raw = await request.text().catch(() => "");
    const expected = await pitiSignature(this.config.webhookSecret, parsed.t, raw);
    let match = false;
    for (const v of parsed.v1) match = timingSafeEqual(v, expected) || match;
    if (!match) return null;

    let event: PitiEvent;
    try {
      event = JSON.parse(raw) as PitiEvent;
    } catch {
      return null;
    }
    if (typeof event.id !== "string" || !event.id || typeof event.type !== "string") return null;
    // The secret is per mode, so this only fails when the wrong secret is configured: say so (401).
    if (event.mode !== undefined && event.mode !== this.config.mode) return null;

    const data = event.data;
    const isPayment = event.type.startsWith("payment.") && data?.object === "payment";
    return {
      // Delivery is at least once; webhook_events.event_key makes the event id count once.
      eventKey: event.id,
      // Other events (webhook.test, refund.*, …) name no payment of ours: handleWebhook ignores them, 200.
      paymentId: isPayment && typeof data.reference === "string" ? data.reference : "",
      providerRef: isPayment && typeof data.id === "string" ? data.id : null,
      status: isPayment ? mapStatus(data.status) : "pending",
      raw: event,
    };
  }

  /** Asks Piti by its own payment id; falls back to a lookup by our reference. */
  async getStatus(paymentId: string, ref?: PaymentRef): Promise<ProviderStatus> {
    let payment: PitiPayment | undefined;
    if (ref?.providerRef) {
      const res = await this.request("GET", `/v1/payments/${encodeURIComponent(ref.providerRef)}`);
      if (!res.ok) return "pending";
      payment = (await res.json().catch(() => ({}))) as PitiPayment;
    } else {
      const res = await this.request("GET", `/v1/payments?reference=${encodeURIComponent(paymentId)}&limit=1`);
      if (!res.ok) return "pending";
      payment = ((await res.json().catch(() => ({}))) as { data?: PitiPayment[] }).data?.[0];
    }
    // Never trust an answer about another order.
    if (!payment || payment.reference !== paymentId) return "pending";
    return mapStatus(payment.status);
  }

  /** Test mode only: Piti marks the test payment paid and sends payment.paid, like a real buyer. */
  async simulatePaid(providerRef: string): Promise<ProviderStatus> {
    if (this.config.mode !== "test") throw new Error("Piti simulate works with test keys only");
    const res = await this.request("POST", `/v1/payments/${encodeURIComponent(providerRef)}/simulate`);
    const json = (await res.json().catch(() => ({}))) as PitiPayment & { error?: { code?: string } };
    if (!res.ok) throw new Error(`Piti simulate failed (HTTP ${res.status}: ${json.error?.code ?? "-"})`);
    return mapStatus(json.status);
  }

  webhookAck(): Response {
    return new Response("OK", { status: 200 });
  }
}
