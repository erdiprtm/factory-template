/**
 * An in-memory stand-in for Mayar's Headless API V2 (D-150), for tests without a Mayar account.
 * Pass `fetch` as MayarProvider's fetchImpl: the real provider code runs against it, request shapes
 * included. Every request is recorded in `calls`. `webhook()` builds a delivery shaped like the
 * payment.received payloads in Mayar's webhook history docs.
 */
type FakePaymentRequest = {
  id: string;
  transactionId: string;
  name: string;
  amount: number;
  status: "unpaid" | "paid" | "closed";
  link: string;
  redirectUrl: string | null;
  extraData: Record<string, unknown> | null;
};

const uuid = () => crypto.randomUUID();

export class FakeMayarApi {
  readonly calls: { method: string; path: string; auth: string | null; body: unknown }[] = [];
  readonly requests = new Map<string, FakePaymentRequest>();
  /** Set to make /payments/create refuse redirectUrl, as Mayar documents it may. */
  refuseRedirect = false;

  constructor(
    readonly apiKey = "mayar_fake_key",
    readonly webhookToken = "fake-webhook-token-0123456789abcdef",
  ) {}

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    const body = req.method === "POST" ? await req.json().catch(() => null) : null;
    this.calls.push({ method: req.method, path: url.pathname, auth: req.headers.get("authorization"), body });
    // Mayar answers with its envelope; the body statusCode is what counts.
    const answer = (statusCode: number, messages: string, data?: unknown) =>
      Response.json(data === undefined ? { statusCode, messages } : { statusCode, messages, data }, {
        status: statusCode,
      });
    if (req.headers.get("authorization") !== `Bearer ${this.apiKey}`) return answer(401, "Unauthorized");
    if (!url.pathname.startsWith("/hl/v2/")) return answer(404, "Not Found");
    const path = url.pathname.slice("/hl/v2".length);

    if (path === "/payments/create" && req.method === "POST") {
      const b = (body ?? {}) as Record<string, unknown>;
      if (typeof b.name !== "string" || !Number.isInteger(b.amount)) return answer(400, "Validation Error");
      if (b.redirectUrl !== undefined && this.refuseRedirect)
        return answer(400, "redirectUrl is not supported on payment requests and was not saved");
      const id = uuid();
      const slug = id.replaceAll("-", "").slice(0, 11);
      const pr: FakePaymentRequest = {
        id,
        transactionId: uuid(),
        name: b.name,
        amount: b.amount as number,
        status: "unpaid",
        link: `https://lolostes.myr.id/pl/${slug}`,
        redirectUrl: typeof b.redirectUrl === "string" ? b.redirectUrl : null,
        extraData: (b.extraData as Record<string, unknown>) ?? null,
      };
      this.requests.set(id, pr);
      return answer(200, "success", {
        id,
        transactionId: pr.transactionId,
        link: pr.link,
        redirectUrl: pr.redirectUrl,
      });
    }
    const detail = /^\/payments\/([^/]+)$/.exec(path);
    if (detail && req.method === "GET") {
      const pr = this.requests.get(decodeURIComponent(detail[1] ?? ""));
      if (!pr) return answer(404, "Not Found");
      return answer(200, "success", {
        id: pr.id,
        link: pr.link.split("/").at(-1),
        name: pr.name,
        type: "payment_request",
        amount: pr.amount,
        status: pr.status,
        transactions: [],
        linkUrl: pr.link,
        linkPayment: pr.link,
      });
    }
    return answer(404, "Not Found");
  };

  /** The payment request created for our payment id (from extraData). */
  requestFor(paymentId: string): FakePaymentRequest | undefined {
    return [...this.requests.values()].filter((p) => p.extraData?.paymentId === paymentId).at(-1);
  }

  /** "The buyer paid": marks our payment's request paid. */
  pay(paymentId: string): FakePaymentRequest | undefined {
    const pr = this.requestFor(paymentId);
    if (pr?.status === "unpaid") pr.status = "paid";
    return pr;
  }

  /**
   * The webhook Mayar would deliver for our payment. `token` is the URL token (default: ours;
   * null = none). `body` replaces the whole payload.
   */
  webhook(
    paymentId: string,
    opts: {
      event?: string;
      transactionStatus?: string;
      token?: string | null;
      body?: unknown;
      url?: string;
    } = {},
  ): Request {
    const pr = this.requestFor(paymentId);
    const payload = opts.body ?? {
      event: opts.event ?? "payment.received",
      data: {
        id: pr?.transactionId ?? uuid(),
        transactionId: pr?.transactionId ?? uuid(),
        status: "SUCCESS",
        transactionStatus: opts.transactionStatus ?? "paid",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        merchantId: "348e083d-315a-4e5c-96b1-5a2a98c48413",
        customerName: "Sari",
        customerEmail: "sari@example.com",
        amount: pr?.amount ?? 0,
        productId: pr?.id ?? uuid(),
        productName: pr?.name ?? "Langganan",
        productType: "payment_request",
        qty: 1,
      },
    };
    const url = new URL(opts.url ?? "https://api.example/api/webhooks/mayar");
    const token = opts.token === undefined ? this.webhookToken : opts.token;
    if (token !== null) url.searchParams.set("token", token);
    return new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  }
}
