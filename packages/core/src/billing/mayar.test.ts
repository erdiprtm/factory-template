import { describe, expect, it } from "vitest";
import { MAYAR_API, MayarProvider } from "./mayar";
import { FakeMayarApi } from "./mayar-fake";
import { ProviderBusyError, ProviderTemporaryError } from "./provider";

const PAYMENT_ID = `pay_${"ab12".repeat(8)}`;

const input = {
  paymentId: PAYMENT_ID,
  amountIdr: 49_000,
  planId: "3m",
  customer: { name: "Budi Santoso", email: "budi@example.com" },
  methods: ["QRIS"],
  successUrl: `https://app.example/billing/return?paymentId=${PAYMENT_ID}`,
  failureUrl: `https://app.example/billing/return?paymentId=${PAYMENT_ID}`,
  callbackUrl: "https://app.example/api/webhooks/mayar",
  expiresInMinutes: 60,
};

const make = (api = new FakeMayarApi(), mode: "sandbox" | "live" = "sandbox") =>
  new MayarProvider({ apiKey: api.apiKey, webhookToken: api.webhookToken, mode, fetchImpl: api.fetch });

describe("config", () => {
  it("refuses a missing key or a short webhook token", () => {
    expect(() => new MayarProvider({ apiKey: "", webhookToken: "x".repeat(40), mode: "sandbox" })).toThrow(/API key/);
    expect(() => new MayarProvider({ apiKey: "k", webhookToken: "short", mode: "sandbox" })).toThrow(/at least 32/);
  });

  it("talks to the sandbox API in sandbox mode and the live API only in live mode", async () => {
    for (const mode of ["sandbox", "live"] as const) {
      const api = new FakeMayarApi();
      const seen: string[] = [];
      const provider = new MayarProvider({
        apiKey: api.apiKey,
        webhookToken: api.webhookToken,
        mode,
        fetchImpl: (url, init) => {
          seen.push(String(url));
          return api.fetch(String(url).replace(MAYAR_API.live, MAYAR_API.sandbox), init);
        },
      });
      await provider.createCheckout(input);
      expect(seen[0]?.startsWith(MAYAR_API[mode])).toBe(true);
    }
  });
});

describe("createCheckout", () => {
  it("throws ProviderBusyError for a duplicate (429) or an existing request (409), a plain error otherwise (D-178)", async () => {
    const reply = (status: number, messages: string) =>
      new MayarProvider({
        apiKey: "k",
        webhookToken: "x".repeat(40),
        mode: "sandbox",
        fetchImpl: async () => Response.json({ statusCode: status, messages }, { status }),
      });
    const dup = reply(429, "Duplicate request detected. Please wait 1 minute before trying again.");
    const err = await dup.createCheckout(input).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderBusyError);
    expect((err as ProviderBusyError).retryAfterSec).toBe(60);
    expect((err as Error).message).toMatch(/HTTP 429, 429: Duplicate request detected/);
    await expect(reply(409, "already exist").createCheckout(input)).rejects.toBeInstanceOf(ProviderBusyError);
    const plain = await reply(400, "Validation Error")
      .createCheckout(input)
      .catch((e: unknown) => e);
    expect(plain).not.toBeInstanceOf(ProviderBusyError);
    expect((plain as Error).message).toMatch(/Validation Error/);
  });

  it("creates one payment request with the documented body and Bearer auth", async () => {
    const api = new FakeMayarApi();
    const { redirectUrl, providerRef } = await make(api).createCheckout(input);
    const call = api.calls[0];
    expect(call).toMatchObject({
      method: "POST",
      path: "/hl/v2/payments/create",
      auth: `Bearer ${api.apiKey}`,
      body: {
        name: "Langganan 3m",
        amount: 49_000,
        email: "budi@example.com",
        redirectUrl: input.successUrl,
        extraData: { paymentId: PAYMENT_ID, planId: "3m" },
      },
    });
    const expiredAt = Date.parse((call?.body as { expiredAt?: string } | undefined)?.expiredAt ?? "");
    expect(Math.abs(expiredAt - (Date.now() + 60 * 60_000))).toBeLessThan(5_000);
    const pr = api.requestFor(PAYMENT_ID);
    expect(providerRef).toBe(pr?.id);
    expect(redirectUrl).toBe(pr?.link);
  });

  it("uses the line item's name for a digital purchase", async () => {
    const api = new FakeMayarApi();
    await make(api).createCheckout({ ...input, itemName: "Paket Soal TWK" });
    expect(api.calls[0]?.body).toMatchObject({ name: "Paket Soal TWK" });
  });

  it("retries without redirectUrl when Mayar refuses it, as documented", async () => {
    const api = new FakeMayarApi();
    api.refuseRedirect = true;
    const { providerRef } = await make(api).createCheckout(input);
    expect(api.calls).toHaveLength(2);
    expect(api.calls[1]?.body).not.toHaveProperty("redirectUrl");
    expect(providerRef).toBe(api.requestFor(PAYMENT_ID)?.id);
  });

  it("throws with Mayar's message when refused", async () => {
    const api = new FakeMayarApi();
    const wrongKey = new MayarProvider({
      apiKey: "other",
      webhookToken: api.webhookToken,
      mode: "sandbox",
      fetchImpl: api.fetch,
    });
    await expect(wrongKey.createCheckout(input)).rejects.toThrow(/HTTP 401, 401: Unauthorized/);
    await expect(make(api).createCheckout({ ...input, amountIdr: 0 })).rejects.toThrow(/positive integer/);
  });

  it("treats a 200 HTTP answer with another body statusCode as a failure", async () => {
    const provider = new MayarProvider({
      apiKey: "k",
      webhookToken: "t".repeat(40),
      mode: "sandbox",
      fetchImpl: async () => Response.json({ statusCode: 429, messages: "Duplicate request detected" }),
    });
    await expect(provider.createCheckout(input)).rejects.toThrow(/429: Duplicate/);
  });
});

describe("passing faults (D-180)", () => {
  const failing = (fetchImpl: typeof fetch) =>
    new MayarProvider({ apiKey: "k", webhookToken: "x".repeat(40), mode: "sandbox", fetchImpl })
      .createCheckout(input)
      .catch((e: unknown) => e);

  it("401, 5xx and no answer are temporary; only the last two may have made it", async () => {
    const unauthorized = await failing(async () =>
      Response.json({ statusCode: 401, messages: "Unauthorized" }, { status: 401 }),
    );
    expect(unauthorized).toBeInstanceOf(ProviderTemporaryError);
    expect((unauthorized as ProviderTemporaryError).maybeMade).toBe(false);
    const badGateway = await failing(async () => new Response("<html>", { status: 502 }));
    expect(badGateway).toBeInstanceOf(ProviderTemporaryError);
    expect((badGateway as ProviderTemporaryError).maybeMade).toBe(true);
    expect((badGateway as Error).message).toBe("Mayar checkout failed (HTTP 502, -: -)");
    const dropped = await failing(async () => {
      throw new TypeError("Network connection lost.");
    });
    expect(dropped).toBeInstanceOf(ProviderTemporaryError);
    expect((dropped as ProviderTemporaryError).maybeMade).toBe(true);
    const refused = await failing(async () =>
      Response.json({ statusCode: 400, messages: "Validation Error" }, { status: 400 }),
    );
    expect(refused).not.toBeInstanceOf(ProviderTemporaryError);
  });

  it("gives every create a time limit", async () => {
    let signal: AbortSignal | null | undefined;
    await failing(async (_url, init) => {
      signal = init?.signal;
      return new Response("", { status: 500 });
    });
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it("finds the request made for this payment only: same id in the description, same amount, unpaid", async () => {
    const api = new FakeMayarApi();
    const provider = make(api);
    expect(await provider.findCheckout(input)).toBeNull();
    await provider.createCheckout({ ...input, paymentId: "pay_other" });
    expect(await provider.findCheckout(input)).toBeNull();
    const made = await provider.createCheckout(input);
    expect(await provider.findCheckout(input)).toEqual(made);
    expect(await provider.findCheckout({ ...input, amountIdr: input.amountIdr + 1 })).toBeNull();
    api.pay(PAYMENT_ID);
    expect(await provider.findCheckout(input)).toBeNull();
  });
});

describe("verifyWebhook", () => {
  async function setup() {
    const api = new FakeMayarApi();
    const provider = make(api);
    await provider.createCheckout(input);
    return { api, provider, pr: api.requestFor(PAYMENT_ID) };
  }

  it("accepts payment.received with our token and names the payment request", async () => {
    const { api, provider, pr } = await setup();
    const result = await provider.verifyWebhook(api.webhook(PAYMENT_ID));
    expect(result).toMatchObject({
      paymentId: "",
      providerRef: pr?.id,
      status: "paid",
      eventKey: `payment.received:${pr?.transactionId}:paid:${pr?.id}`,
    });
  });

  it("rejects a missing, wrong or truncated token", async () => {
    const { api, provider } = await setup();
    for (const token of [null, "", "guess", api.webhookToken.slice(1), `${api.webhookToken}x`]) {
      expect(await provider.verifyWebhook(api.webhook(PAYMENT_ID, { token }))).toBeNull();
    }
  });

  it("with our token, a body that is no payment event names no payment (ignored, not an alert)", async () => {
    const { api, provider } = await setup();
    for (const body of ["nope", { data: {} }, { event: "", data: {} }]) {
      expect(await provider.verifyWebhook(api.webhook(PAYMENT_ID, { body }))).toMatchObject({
        paymentId: "",
        providerRef: null,
        status: "pending",
      });
    }
  });

  it("a reminder or an unpaid transaction state is pending; other events name no payment", async () => {
    const { api, provider, pr } = await setup();
    expect(await provider.verifyWebhook(api.webhook(PAYMENT_ID, { event: "payment.reminder" }))).toMatchObject({
      providerRef: pr?.id,
      status: "pending",
    });
    expect(await provider.verifyWebhook(api.webhook(PAYMENT_ID, { transactionStatus: "created" }))).toMatchObject({
      status: "pending",
    });
    const member = { event: "membership.memberExpired", data: { memberId: "MBR8X2QK" } };
    expect(await provider.verifyWebhook(api.webhook(PAYMENT_ID, { body: member }))).toMatchObject({
      paymentId: "",
      providerRef: null,
      status: "pending",
    });
  });
});

describe("getStatus", () => {
  it("asks by the payment request id: unpaid, then paid", async () => {
    const api = new FakeMayarApi();
    const provider = make(api);
    const { providerRef } = await provider.createCheckout(input);
    const ref = { providerRef, amountIdr: 49_000 };
    expect(await provider.getStatus(PAYMENT_ID, ref)).toBe("pending");
    api.pay(PAYMENT_ID);
    expect(await provider.getStatus(PAYMENT_ID, ref)).toBe("paid");
    expect(api.calls.at(-1)).toMatchObject({ method: "GET", path: `/hl/v2/payments/${providerRef}` });
  });

  it("never says paid for another amount, an unknown id or no id", async () => {
    const api = new FakeMayarApi();
    const provider = make(api);
    const { providerRef } = await provider.createCheckout(input);
    api.pay(PAYMENT_ID);
    expect(await provider.getStatus(PAYMENT_ID, { providerRef, amountIdr: 99_000 })).toBe("failed");
    expect(await provider.getStatus(PAYMENT_ID, { providerRef: crypto.randomUUID(), amountIdr: 49_000 })).toBe(
      "pending",
    );
    expect(await provider.getStatus(PAYMENT_ID, { providerRef: null, amountIdr: 49_000 })).toBe("pending");
  });

  it("maps closed to expired", async () => {
    const api = new FakeMayarApi();
    const provider = make(api);
    const { providerRef } = await provider.createCheckout(input);
    const pr = api.requestFor(PAYMENT_ID);
    if (pr) pr.status = "closed";
    expect(await provider.getStatus(PAYMENT_ID, { providerRef, amountIdr: 49_000 })).toBe("expired");
  });
});
