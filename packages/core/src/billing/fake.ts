import {
  CHECKOUT_RETRY_AT_MS,
  type CheckoutInput,
  type PaymentProvider,
  type ProviderStatus,
  ProviderTemporaryError,
  type WebhookResult,
} from "./provider";

/**
 * In-memory provider for tests and local dev without sandbox credentials. Webhooks are signed
 * with a shared secret in an `x-fake-signature` header so the signature path is exercised too.
 */
export class FakeProvider implements PaymentProvider {
  readonly name = "fake";
  readonly checkouts: CheckoutInput[] = [];
  readonly statuses = new Map<string, ProviderStatus>();
  /** Tests set this to act like DOKU's missed-webhook fallback (D-128); unset acts like Duitku. */
  statusFallbackMs?: number;
  /** How many times getStatus was called, per payment (tests check the throttle). */
  readonly statusCalls = new Map<string, number>();

  constructor(private readonly secret = "fake-secret") {}

  /** Tests set this to make the next createCheckout throw it, once (D-178: busy, broken). */
  failNext?: Error;
  /** D-180: tests shorten this. */
  checkoutRetryAtMs: readonly number[] = CHECKOUT_RETRY_AT_MS;
  private readonly refusals = new Map<string, number>();

  async createCheckout(input: CheckoutInput) {
    if (this.failNext) {
      const err = this.failNext;
      this.failNext = undefined;
      throw err;
    }
    // D-180, for E2E: "tolak2-…@example.com" is refused twice, as Mayar does, then gets its page.
    const refuse = Number(/^tolak(\d)-[^@]*@example\.com$/.exec(input.customer.email)?.[1] ?? 0);
    const refused = this.refusals.get(input.customer.email) ?? 0;
    if (refused < refuse) {
      this.refusals.set(input.customer.email, refused + 1);
      throw new ProviderTemporaryError("Fake checkout failed (HTTP 401, 401: Unauthorized)", false);
    }
    this.checkouts.push(input);
    this.statuses.set(input.paymentId, "pending");
    // Local dev "hosted payment page": apps/api serves /api/dev/fake-pay (development + localhost only).
    const origin = new URL(input.successUrl).origin;
    return {
      redirectUrl: `${origin}/api/dev/fake-pay?paymentId=${input.paymentId}`,
      providerRef: `FAKE-${input.paymentId}`,
    };
  }

  async verifyWebhook(request: Request): Promise<WebhookResult | null> {
    if (request.headers.get("x-fake-signature") !== this.secret) return null;
    const body = (await request.json()) as { eventId: string; paymentId: string; status: WebhookResult["status"] };
    return {
      eventKey: body.eventId,
      paymentId: body.paymentId,
      providerRef: `FAKE-${body.paymentId}`,
      status: body.status,
      raw: body,
    };
  }

  async getStatus(paymentId: string): Promise<ProviderStatus> {
    this.statusCalls.set(paymentId, (this.statusCalls.get(paymentId) ?? 0) + 1);
    return this.statuses.get(paymentId) ?? "pending";
  }

  webhookAck(): Response {
    return new Response("OK");
  }

  /** Test helper: mark paid at the "provider" and build the matching signed webhook request. */
  pay(paymentId: string, eventId = crypto.randomUUID()): Request {
    this.statuses.set(paymentId, "paid");
    return this.webhook(paymentId, "paid", eventId);
  }

  webhook(paymentId: string, status: WebhookResult["status"], eventId = crypto.randomUUID(), secret = this.secret) {
    return new Request("https://api.example/api/webhooks/fake", {
      method: "POST",
      headers: { "content-type": "application/json", "x-fake-signature": secret },
      body: JSON.stringify({ eventId, paymentId, status }),
    });
  }
}
