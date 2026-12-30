// Provider-agnostic payments (FACTORY_BLUEPRINT.md Section 6). Duitku, DOKU, Pakasir (D-092), Piti (D-140) and Mayar (D-150);
// Xendit/Midtrans later need only a new class implementing this and a config switch.

export type CheckoutInput = {
  paymentId: string;
  amountIdr: number;
  planId: string;
  /** The line item's name for a digital purchase (D-130); plans say "Langganan <planId>". */
  itemName?: string;
  customer: { name: string; email: string };
  methods: string[];
  successUrl: string;
  failureUrl: string;
  callbackUrl: string;
  expiresInMinutes: number;
  /** How long this call may take, when less than the provider's own limit (D-180). */
  timeoutMs?: number;
  /** The one method the buyer picked in our own checkout (Pakasir, D-092). Hosted pages ignore it. */
  method?: string;
};

/**
 * What the buyer needs to pay in our own checkout screen (Pakasir, D-092): the QR string or the
 * VA number, and the total with the provider's fee. Hosted-page providers return none.
 */
export type Charge = {
  method: string;
  feeIdr: number;
  totalIdr: number;
  qrString: string | null;
  vaNumber: string | null;
  providerExpiresAt: Date;
  isSandbox: boolean;
};

/** What a status check needs besides our payment id (Pakasir asks by its own transaction id). */
export type PaymentRef = { providerRef: string | null; amountIdr: number };

export type WebhookResult = {
  /** Unique per provider event; webhook_events.event_key makes processing idempotent. */
  eventKey: string;
  /**
   * Our payment id as echoed by the provider (Duitku: merchantOrderId). Empty when the provider
   * never echoes it (Mayar, D-150): handleWebhook then finds the payment by `providerRef`.
   */
  paymentId: string;
  providerRef: string | null;
  status: "paid" | "failed" | "expired" | "pending";
  raw: unknown;
};

export type ProviderStatus = "paid" | "pending" | "failed" | "expired";

/**
 * The provider refused a new checkout for now (D-178): a duplicate of one made moments ago, or a
 * rate limit (Mayar: 429 "Duplicate request detected. Please wait 1 minute", 409 "already exist").
 * Routes answer `provider_busy` with `retryAfterSec`, so the buyer's screen can wait and retry.
 */
export class ProviderBusyError extends Error {
  constructor(
    message: string,
    readonly retryAfterSec = 60,
  ) {
    super(message);
    this.name = "ProviderBusyError";
  }
}

/**
 * The provider failed in a way that usually passes by itself (D-180): a 5xx, no answer in time, or
 * Mayar's now-and-then 401 for a key that works seconds later. startCheckout tries again for a
 * provider with `checkoutRetryAtMs`. `maybeMade`: the checkout may exist there with only the answer
 * lost, so startCheckout looks for it (`findCheckout`) before asking for another.
 */
export class ProviderTemporaryError extends Error {
  constructor(
    message: string,
    readonly maybeMade: boolean,
  ) {
    super(message);
    this.name = "ProviderTemporaryError";
  }
}

/**
 * When the next tries start, in ms after the first one (D-180). How fast Mayar recovers isn't known:
 * the times kept on each payment (/admin) will tell. Much longer and a buyer refreshes or leaves.
 * Fixed starts, so slow answers skip a try instead of stretching the wait.
 */
export const CHECKOUT_RETRY_AT_MS = [1_000, 4_000, 11_000] as const;

/** A provider that hangs: the whole tap, look-ups included, ends by about this long (D-180). */
export const CHECKOUT_MAX_MS = 20_000;

export interface PaymentProvider {
  readonly name: string;
  createCheckout(input: CheckoutInput): Promise<{ redirectUrl: string; providerRef: string; charge?: Charge }>;
  /** Set when a ProviderTemporaryError is worth trying again: when each next try starts (D-180). */
  readonly checkoutRetryAtMs?: readonly number[];
  /** The longest a findCheckout takes, kept free at the end of a tap (D-180). */
  readonly findCheckoutMs?: number;
  /** The checkout the provider already made for this payment, when its answer was lost (D-180). */
  findCheckout?(input: CheckoutInput): Promise<{ redirectUrl: string; providerRef: string } | null>;
  /** Verifies the signature. Returns null for a bad signature (the route answers 401). */
  verifyWebhook(request: Request): Promise<WebhookResult | null>;
  /** Asks the provider directly; never grant access on the webhook body alone. */
  getStatus(paymentId: string, ref?: PaymentRef): Promise<ProviderStatus>;
  /**
   * Set when the provider allows status polling (Pakasir: once per transaction every 4 s). The
   * status endpoint then asks the provider too, at most once per this many ms per payment.
   * Unset (Duitku, DOKU): the webhook asks; Duitku blocks merchants that poll. DOKU: statusFallbackMs.
   */
  readonly statusIntervalMs?: number;
  /**
   * Set when a provider whose webhook is the main path may still be asked now and then, as a
   * fallback for a notification that never arrived (DOKU, D-128; Piti, D-140): the return page, "Saya sudah
   * bayar" and the cron ask at most once per this many ms per payment. Unset for Duitku.
   */
  readonly statusFallbackMs?: number;
  /** True when the buyer picks one method in the app's own checkout first (Pakasir, D-092). */
  readonly needsMethod?: boolean;
  /** Cancels an unpaid transaction at the provider (Pakasir). True when the provider confirmed. */
  cancel?(paymentId: string, ref: PaymentRef): Promise<boolean>;
  /** HTTP response body the provider expects after a processed webhook. */
  webhookAck(): Response;
}
