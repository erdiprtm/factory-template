import type { CheckoutInput, PaymentProvider, PaymentRef, ProviderStatus, WebhookResult } from "./provider";
import { CHECKOUT_RETRY_AT_MS, ProviderBusyError, ProviderTemporaryError } from "./provider";

// Mayar (mayar.id), D-150. Headless API V2 (V1 stopped on 1 Oct 2026). Read 2026-12-12:
//   https://docs.mayar.id/api-reference-v2/introduction, …/migration-from-v1, …/reqpayment/create,
//   …/reqpayment/detail, …/webhook/history, …/rate-limit, https://docs.mayar.id/integration/webhook
// - Base URL per environment: https://api.mayar.id/hl/v2 (production, keys from web.mayar.id) and
//   https://api.mayar.io/hl/v2 (sandbox, keys from web.mayar.io). `Authorization: Bearer <key>`,
//   a "Read & Write" key. Every answer is {statusCode, messages, data}; the body statusCode is
//   authoritative (some endpoints answer HTTP 200 with another statusCode).
// - POST /payments/create (single payment request): {name, amount, email?, description?,
//   redirectUrl?, expiredAt? ISO, extraData?} → data {id, transactionId, link}. redirectUrl may be
//   refused with 400 "redirectUrl is not supported on payment requests…": then we send none.
//   A repeat within a minute answers 429 "Duplicate request detected".
// - GET /payments/{id} → data {id, amount, status: "unpaid" | "paid" | "closed" | …}.
//   `linkUrl` is the page's full address (`link` is only its slug).
// - GET /payments?status=unpaid&limit=50 → data [{id, amount, status, description, …}], newest first
//   (read 2026-12-30). Our payment id is in the description, so a lost answer can be found again.
// - Webhook: one URL per Mayar account (dashboard Integrasi → Webhook), JSON POST
//   {event: "payment.received" | "payment.reminder" | …, data: {id, transactionId, transactionStatus,
//   productId (= the payment request id), productType, amount, …}}. **Mayar signs nothing**, so the
//   URL carries our own secret token (`?token=`), compared in constant time, and the payment is
//   granted only after GET /payments/{id} says paid with our amount (handleWebhook asks).
// - 50 requests a minute per key.

export const MAYAR_API = { sandbox: "https://api.mayar.io/hl/v2", live: "https://api.mayar.id/hl/v2" } as const;

/**
 * Missed-webhook fallback (D-128): the return page, "Saya sudah bayar" and the cron ask Mayar at most
 * once per 30 s per payment (50 requests a minute per key). Also carries a product whose Mayar
 * account's single webhook URL points elsewhere.
 */
export const MAYAR_STATUS_FALLBACK_MS = 30_000;

/** No answer to a create (D-180), and to the look-up of a lost one, within this long counts as none. */
export const MAYAR_CREATE_TIMEOUT_MS = 8_000;
export const MAYAR_FIND_TIMEOUT_MS = 2_500;

/**
 * Mayar's hosted page shows the channels switched on in the Mayar dashboard (Pengaturan → Metode
 * Pembayaran); the API's paymentMethod changes only the code it returns, not the page. So, as for
 * Duitku and DOKU (D-017), payments.methods only names what the site and /pricing show ("Bayar
 * dengan QRIS"), and must match what the human switched on there. Never sent to Mayar.
 */
export const MAYAR_METHOD_CODES = ["QRIS", "VIRTUAL_ACCOUNT", "DANA", "SHOPEEPAY", "OVO", "GOPAY", "LINKAJA"] as const;

/** The webhook token is ours (Mayar has none): long enough that guessing it is hopeless. */
export const MAYAR_MIN_TOKEN_LENGTH = 32;

export type MayarConfig = {
  /** A "Read & Write" API key from web.mayar.io (sandbox) or web.mayar.id (live). */
  apiKey: string;
  /** Our random secret, also in the webhook URL registered at Mayar (`?token=`). */
  webhookToken: string;
  mode: "sandbox" | "live";
  fetchImpl?: typeof fetch;
};

type Envelope<T> = { statusCode?: number; messages?: string; message?: string; data?: T };
type MayarPaymentRequest = {
  id?: string;
  amount?: number;
  status?: string;
  link?: string;
  linkUrl?: string;
  description?: string | null;
};
type MayarCreated = { id?: string; transactionId?: string; link?: string };
type MayarHook = {
  event?: string;
  data?: {
    id?: string;
    transactionId?: string;
    transactionStatus?: string;
    productId?: string;
    productType?: string;
    amount?: number;
  };
};

/** Constant-time string comparison; a length mismatch is answered at once (lengths aren't secret). */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Mayar → our status. Unknown words stay pending: never grant on a guess. */
function mapStatus(status: string | undefined): ProviderStatus {
  switch ((status ?? "").toLowerCase()) {
    case "paid":
      return "paid";
    case "closed":
    case "expired":
      return "expired";
    case "failed":
    case "cancelled":
      return "failed";
    default:
      return "pending";
  }
}

const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9A-Za-z-]{8,64}$/.test(v);

export class MayarProvider implements PaymentProvider {
  readonly name = "mayar";
  readonly statusFallbackMs = MAYAR_STATUS_FALLBACK_MS;
  readonly checkoutRetryAtMs = CHECKOUT_RETRY_AT_MS;
  readonly findCheckoutMs = MAYAR_FIND_TIMEOUT_MS;
  private readonly fetchImpl: typeof fetch;
  private readonly base: string;

  constructor(private readonly config: MayarConfig) {
    if (!config.apiKey) throw new Error("Mayar needs its API key");
    if (config.webhookToken.length < MAYAR_MIN_TOKEN_LENGTH)
      throw new Error(`Mayar's webhook token must be at least ${MAYAR_MIN_TOKEN_LENGTH} characters`);
    this.fetchImpl = config.fetchImpl ?? ((...args) => fetch(...args));
    this.base = MAYAR_API[config.mode];
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<{ http: number; json: Envelope<T> }> {
    const res = await this.fetchImpl(`${this.base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
    const json = await res.json().catch((err: unknown) => {
      // Cut off while reading: no answer, not an empty one.
      if (signal?.aborted) throw err;
      return {};
    });
    return { http: res.status, json: json as Envelope<T> };
  }

  async createCheckout(input: CheckoutInput): Promise<{ redirectUrl: string; providerRef: string }> {
    if (!Number.isInteger(input.amountIdr) || input.amountIdr < 1) {
      throw new Error("Mayar needs a positive integer IDR amount");
    }
    const body = {
      name: (input.itemName ?? `Langganan ${input.planId}`).slice(0, 100),
      amount: input.amountIdr,
      email: input.customer.email,
      description: `${input.itemName ?? `Langganan ${input.planId}`} · ${input.paymentId}`.slice(0, 250),
      expiredAt: new Date(Date.now() + input.expiresInMinutes * 60_000).toISOString(),
      extraData: { paymentId: input.paymentId, planId: input.planId },
    };
    const signal = AbortSignal.timeout(Math.min(MAYAR_CREATE_TIMEOUT_MS, input.timeoutMs ?? MAYAR_CREATE_TIMEOUT_MS));
    const create = (b: unknown) =>
      this.request<MayarCreated>("POST", "/payments/create", b, signal).catch((err: unknown) => {
        // The network failed or nothing came in time (D-180): Mayar may have made it all the same.
        const why = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
        throw new ProviderTemporaryError(`Mayar checkout failed (no answer, ${why})`, true);
      });
    let out = await create({ ...body, redirectUrl: input.successUrl });
    // Documented: a payment request that can't keep redirectUrl is refused loudly. Then the buyer
    // comes back by hand, and the status fallback still settles the payment.
    const refusedRedirect = out.json.statusCode === 400 && /redirectUrl/i.test(out.json.messages ?? "");
    if (refusedRedirect) out = await create(body);
    const data = out.json.data;
    if (out.json.statusCode !== 200 || !isId(data?.id) || typeof data?.link !== "string" || !data.link) {
      const why = out.json.messages ?? out.json.message ?? "-";
      const message = `Mayar checkout failed (HTTP ${out.http}, ${out.json.statusCode ?? "-"}: ${why})`;
      // A duplicate of a request made moments ago, or "already exist" (D-178): retry in a minute.
      const code = out.json.statusCode ?? out.http;
      if (code === 429 || code === 409 || out.http === 429 || out.http === 409)
        throw new ProviderBusyError(message, 60);
      // Passing faults (D-180). A 401 is refused before anything is made; a 5xx may come after.
      if (code === 401 || code >= 500) throw new ProviderTemporaryError(message, code !== 401);
      throw new Error(message);
    }
    return { redirectUrl: data.link, providerRef: data.id };
  }

  /**
   * D-180: after a lost answer, the unpaid payment request Mayar made for this payment, or null. Its
   * description carries our payment id; the detail call gives the page's full address.
   */
  async findCheckout(input: CheckoutInput): Promise<{ redirectUrl: string; providerRef: string } | null> {
    const signal = AbortSignal.timeout(MAYAR_FIND_TIMEOUT_MS);
    const list = await this.request<MayarPaymentRequest[]>(
      "GET",
      "/payments?status=unpaid&limit=50",
      undefined,
      signal,
    );
    if (list.json.statusCode !== 200 || !Array.isArray(list.json.data)) return null;
    const mine = list.json.data.find(
      (p) => isId(p?.id) && p.amount === input.amountIdr && (p.description ?? "").includes(input.paymentId),
    );
    if (!mine?.id) return null;
    const path = `/payments/${encodeURIComponent(mine.id)}`;
    const { json } = await this.request<MayarPaymentRequest>("GET", path, undefined, signal);
    const url = json.data?.linkUrl;
    if (json.statusCode !== 200 || json.data?.id !== mine.id || !url?.startsWith("https://")) return null;
    return { redirectUrl: url, providerRef: mine.id };
  }

  /**
   * Mayar signs nothing: the request is ours only if the URL carries our token. The body then just
   * says "look at this payment request"; handleWebhook asks Mayar itself before granting.
   */
  async verifyWebhook(request: Request): Promise<WebhookResult | null> {
    const token = new URL(request.url).searchParams.get("token") ?? "";
    if (!timingSafeEqual(token, this.config.webhookToken)) return null;
    const raw = await request.text().catch(() => "");
    let hook: MayarHook | null = null;
    try {
      hook = JSON.parse(raw) as MayarHook;
    } catch {
      hook = null;
    }
    // Our token was right, so this is Mayar (or our own setup), but no payment event, e.g. the
    // dashboard's "Test" with a shape the docs don't show: acknowledge and ignore it (200, no alert).
    if (raw.length > 100_000 || !hook || typeof hook.event !== "string" || !hook.event) {
      return {
        eventKey: `other:${crypto.randomUUID()}`,
        paymentId: "",
        providerRef: null,
        status: "pending",
        raw: null,
      };
    }
    const data = hook.data ?? {};
    const tx = isId(data.transactionId) ? data.transactionId : isId(data.id) ? data.id : "";
    const isPayment = hook.event.startsWith("payment.") && isId(data.productId);
    return {
      // Mayar sends no event id: the event, its transaction and that transaction's state are one delivery.
      eventKey: `${hook.event}:${tx || "-"}:${data.transactionStatus ?? "-"}:${isPayment ? data.productId : "-"}`,
      // Mayar never echoes our id: handleWebhook finds the payment by providerRef (the payment request id).
      paymentId: "",
      providerRef: isPayment ? (data.productId as string) : null,
      status: hook.event === "payment.received" && data.transactionStatus === "paid" ? "paid" : "pending",
      raw: hook,
    };
  }

  /** Asks Mayar by the payment request id. A different id or amount never counts as paid. */
  async getStatus(_paymentId: string, ref?: PaymentRef): Promise<ProviderStatus> {
    if (!ref?.providerRef) return "pending";
    const { json } = await this.request<MayarPaymentRequest>("GET", `/payments/${encodeURIComponent(ref.providerRef)}`);
    const data = json.data;
    if (json.statusCode !== 200 || !data || data.id !== ref.providerRef) return "pending";
    const status = mapStatus(data.status);
    // Paid, but not what we asked for: never grant. Failed stops the retries; the owner sees it.
    if (status === "paid" && data.amount !== ref.amountIdr) return "failed";
    return status;
  }

  webhookAck(): Response {
    return Response.json({ ok: true }, { status: 200 });
  }
}
