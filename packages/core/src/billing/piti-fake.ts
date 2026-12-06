import { pitiSignature } from "./piti";

/**
 * An in-memory stand-in for Piti's API (D-140), for tests without a Piti account. Pass `fetch` as
 * PitiProvider's fetchImpl: the real provider code runs against it, request shapes included. Every
 * request is recorded in `calls`. `webhook()` builds a delivery signed exactly as Piti signs one.
 */
type FakePayment = {
  id: string;
  object: "payment";
  mode: "test";
  reference: string;
  method: string;
  status: "pending" | "paid" | "expired" | "failed" | "refunded";
  currency: "IDR";
  amount: number;
  checkout_url: string;
  expires_at: string;
  paid_at: string | null;
};

export class FakePitiApi {
  readonly calls: {
    method: string;
    path: string;
    auth: string | null;
    idempotencyKey: string | null;
    body: unknown;
  }[] = [];
  readonly payments = new Map<string, FakePayment>();
  private readonly byKey = new Map<string, string>();

  constructor(
    readonly apiKey = "lbp_test_fake",
    readonly webhookSecret = "whsec_fake",
  ) {}

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    const body = req.method === "POST" ? await req.json().catch(() => null) : null;
    const idempotencyKey = req.headers.get("idempotency-key");
    this.calls.push({
      method: req.method,
      path: url.pathname,
      auth: req.headers.get("authorization"),
      idempotencyKey,
      body,
    });
    const error = (status: number, code: string) => Response.json({ error: { code, message: code } }, { status });
    if (req.headers.get("authorization") !== `Bearer ${this.apiKey}`) return error(401, "unauthorized");

    const parts = url.pathname.split("/").filter(Boolean); // v1, payments, {id}, {action}
    if (parts[0] !== "v1" || parts[1] !== "payments") return error(404, "not_found");

    if (parts.length === 2 && req.method === "POST") {
      if (!idempotencyKey) return error(400, "idempotency_key_required");
      const replay = this.byKey.get(idempotencyKey);
      if (replay) return Response.json(this.payments.get(replay), { status: 201 });
      const { amount, reference, method = "qris", expires_in = 86_400 } = (body ?? {}) as Record<string, unknown>;
      if (!Number.isInteger(amount) || (amount as number) < 1000) return error(400, "invalid_amount");
      if (typeof reference !== "string" || !reference) return error(400, "invalid_request");
      const id = `pay_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
      const payment: FakePayment = {
        id,
        object: "payment",
        mode: "test",
        reference,
        method: String(method),
        status: "pending",
        currency: "IDR",
        amount: amount as number,
        checkout_url: `https://pay.piti.id/pay/${id}`,
        expires_at: new Date(Date.now() + Number(expires_in) * 1000).toISOString(),
        paid_at: null,
      };
      this.payments.set(id, payment);
      this.byKey.set(idempotencyKey, id);
      return Response.json(payment, { status: 201 });
    }
    if (parts.length === 2 && req.method === "GET") {
      const ref = url.searchParams.get("reference");
      const data = [...this.payments.values()].filter((p) => !ref || p.reference === ref).reverse();
      return Response.json({ object: "list", data, has_more: false });
    }
    const payment = this.payments.get(parts[2] ?? "");
    if (!payment) return error(404, "not_found");
    if (parts.length === 3 && req.method === "GET") return Response.json(payment);
    if (parts[3] === "simulate" && req.method === "POST") {
      if (payment.status !== "pending") return error(409, "not_payable");
      this.markPaid(payment);
      return Response.json(payment);
    }
    return error(404, "not_found");
  };

  /** The latest Piti payment for our reference (payment id). */
  paymentFor(reference: string): FakePayment | undefined {
    return [...this.payments.values()].filter((p) => p.reference === reference).at(-1);
  }

  /** "The buyer paid": marks our reference's Piti payment paid. Returns it. */
  pay(reference: string): FakePayment | undefined {
    const payment = this.paymentFor(reference);
    if (payment?.status === "pending") this.markPaid(payment);
    return payment;
  }

  private markPaid(payment: FakePayment) {
    payment.status = "paid";
    payment.paid_at = new Date().toISOString();
  }

  /**
   * The webhook Piti would deliver for our reference's payment, signed with `secret` at unix time
   * `t` (default: now). `body` replaces the whole event; `tamper` edits the body after signing.
   */
  async webhook(
    reference: string,
    opts: {
      eventId?: string;
      type?: string;
      t?: number;
      secret?: string;
      header?: string | null;
      body?: Record<string, unknown>;
      tamper?: (raw: string) => string;
      url?: string;
    } = {},
  ): Promise<Request> {
    const payment = this.paymentFor(reference);
    const event = opts.body ?? {
      id: opts.eventId ?? `evt_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`,
      object: "event",
      type: opts.type ?? "payment.paid",
      mode: "test",
      created_at: new Date().toISOString(),
      data: payment ?? { object: "payment", reference, status: "paid" },
    };
    const raw = JSON.stringify(event);
    const t = String(opts.t ?? Math.floor(Date.now() / 1000));
    const header =
      opts.header === undefined
        ? `t=${t},v1=${await pitiSignature(opts.secret ?? this.webhookSecret, t, raw)}`
        : opts.header;
    return new Request(opts.url ?? "https://api.example/api/webhooks/piti", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "LayerbeatPay-Webhooks/1",
        ...(header === null ? {} : { "LayerbeatPay-Signature": header }),
      },
      body: opts.tamper ? opts.tamper(raw) : raw,
    });
  }
}
