import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { PITI_API, PitiProvider, parsePitiSignature, pitiSignature } from "./piti";
import { FakePitiApi } from "./piti-fake";

const NOW_S = 1_796_600_000;
const PAYMENT_ID = `pay_${"ab12".repeat(8)}`;

const input = {
  paymentId: PAYMENT_ID,
  amountIdr: 49_000,
  planId: "3m",
  customer: { name: "Budi Santoso", email: "budi@example.com" },
  methods: ["qris"],
  successUrl: `https://app.example/billing/return?paymentId=${PAYMENT_ID}`,
  failureUrl: `https://app.example/billing/return?paymentId=${PAYMENT_ID}`,
  callbackUrl: "https://app.example/api/webhooks/piti",
  expiresInMinutes: 60,
};

const make = (api = new FakePitiApi(), nowS = NOW_S) =>
  new PitiProvider({
    apiKey: api.apiKey,
    webhookSecret: api.webhookSecret,
    mode: "test",
    fetchImpl: api.fetch,
    now: () => nowS * 1000,
  });

describe("signature", () => {
  it('matches an independent Node HMAC of t + "." + raw body, lowercase hex', async () => {
    const raw = '{"id":"evt_1","type":"payment.paid"}';
    const node = createHmac("sha256", "whsec_x").update(`${NOW_S}.`).update(raw).digest("hex");
    expect(await pitiSignature("whsec_x", String(NOW_S), raw)).toBe(node);
  });

  it("parses t and v1; refuses malformed headers", () => {
    const v = "a".repeat(64);
    expect(parsePitiSignature(`t=${NOW_S},v1=${v}`)).toEqual({ t: String(NOW_S), v1: [v] });
    expect(parsePitiSignature(`t=${NOW_S}, v1=${v}, v1=${"b".repeat(64)}`)?.v1).toHaveLength(2);
    expect(parsePitiSignature("")).toBeNull();
    expect(parsePitiSignature(`v1=${v}`)).toBeNull();
    expect(parsePitiSignature(`t=${NOW_S}`)).toBeNull();
    expect(parsePitiSignature(`t=abc,v1=${v}`)).toBeNull();
    expect(parsePitiSignature(`t=${NOW_S},v1=${"A".repeat(64)}`)).toBeNull();
    expect(parsePitiSignature(`t=${NOW_S},v1=${v.slice(1)}`)).toBeNull();
    expect(parsePitiSignature(`t=1,t=2,v1=${v}`)).toBeNull();
  });
});

describe("verifyWebhook", () => {
  async function paidSetup() {
    const api = new FakePitiApi();
    const provider = make(api);
    await provider.createCheckout(input);
    api.pay(PAYMENT_ID);
    return { api, provider };
  }

  it("accepts a correctly signed payment.paid and keys it by the event id", async () => {
    const { api, provider } = await paidSetup();
    const result = await provider.verifyWebhook(await api.webhook(PAYMENT_ID, { eventId: "evt_1", t: NOW_S }));
    expect(result).toMatchObject({
      eventKey: "evt_1",
      paymentId: PAYMENT_ID,
      providerRef: api.paymentFor(PAYMENT_ID)?.id,
      status: "paid",
    });
  });

  it("rejects a wrong secret, a tampered body, and a missing or garbled header", async () => {
    const { api, provider } = await paidSetup();
    expect(await provider.verifyWebhook(await api.webhook(PAYMENT_ID, { t: NOW_S, secret: "whsec_guess" }))).toBeNull();
    expect(
      await provider.verifyWebhook(
        await api.webhook(PAYMENT_ID, { t: NOW_S, tamper: (raw) => raw.replace('"amount":49000', '"amount":1000') }),
      ),
    ).toBeNull();
    expect(await provider.verifyWebhook(await api.webhook(PAYMENT_ID, { header: null }))).toBeNull();
    expect(await provider.verifyWebhook(await api.webhook(PAYMENT_ID, { header: `t=${NOW_S},v1=zz` }))).toBeNull();
  });

  it("enforces the 5-minute window both ways (a valid signature on an old t is a replay)", async () => {
    const { api, provider } = await paidSetup();
    for (const t of [NOW_S - 300, NOW_S + 300]) {
      expect(await provider.verifyWebhook(await api.webhook(PAYMENT_ID, { t }))).not.toBeNull();
    }
    for (const t of [NOW_S - 301, NOW_S + 301, NOW_S - 86_400]) {
      expect(await provider.verifyWebhook(await api.webhook(PAYMENT_ID, { t }))).toBeNull();
    }
  });

  it("refuses a correctly signed event of the other mode (wrong secret configured)", async () => {
    const { api, provider } = await paidSetup();
    const body = {
      id: "evt_live",
      object: "event",
      type: "payment.paid",
      mode: "live",
      data: api.paymentFor(PAYMENT_ID),
    };
    expect(await provider.verifyWebhook(await api.webhook(PAYMENT_ID, { t: NOW_S, body }))).toBeNull();
  });

  it("verifies webhook.test and refund events but names no payment (ignored, answered 2xx)", async () => {
    const { api, provider } = await paidSetup();
    const test = {
      id: "evt_t",
      object: "event",
      type: "webhook.test",
      mode: "test",
      data: { object: "webhook_test", endpoint_id: "we_1", message: "hi" },
    };
    expect(await provider.verifyWebhook(await api.webhook(PAYMENT_ID, { t: NOW_S, body: test }))).toMatchObject({
      eventKey: "evt_t",
      paymentId: "",
      status: "pending",
    });
  });

  it("maps payment.expired to expired", async () => {
    const api = new FakePitiApi();
    const provider = make(api);
    await provider.createCheckout(input);
    const req = await api.webhook(PAYMENT_ID, {
      t: NOW_S,
      body: {
        id: "evt_e",
        object: "event",
        type: "payment.expired",
        mode: "test",
        data: { ...api.paymentFor(PAYMENT_ID), status: "expired" },
      },
    });
    expect((await provider.verifyWebhook(req))?.status).toBe("expired");
  });
});

describe("createCheckout", () => {
  it("posts the documented body with Bearer auth and our payment id as Idempotency-Key", async () => {
    const api = new FakePitiApi();
    const { redirectUrl, providerRef } = await make(api).createCheckout(input);
    const call = api.calls[0];
    expect(call).toMatchObject({
      method: "POST",
      path: "/v1/payments",
      auth: `Bearer ${api.apiKey}`,
      idempotencyKey: PAYMENT_ID,
      body: {
        amount: 49_000,
        reference: PAYMENT_ID,
        method: "qris",
        expires_in: 3600,
        description: "Langganan 3m",
        customer: { name: "Budi Santoso", email: "budi@example.com" },
        return_url: input.successUrl,
      },
    });
    expect(providerRef).toBe(api.paymentFor(PAYMENT_ID)?.id);
    expect(redirectUrl).toBe(`https://pay.piti.id/pay/${providerRef}`);
  });

  it("a retried checkout replays the same Piti payment", async () => {
    const api = new FakePitiApi();
    const a = await make(api).createCheckout(input);
    const b = await make(api).createCheckout(input);
    expect(b.providerRef).toBe(a.providerRef);
    expect(api.payments.size).toBe(1);
  });

  it("sends `any` when configured, clamps expires_in to Piti's 60 s – 24 h", async () => {
    const api = new FakePitiApi();
    await make(api).createCheckout({ ...input, methods: ["any"], expiresInMinutes: 60 * 48 });
    expect(api.calls[0]?.body).toMatchObject({ method: "any", expires_in: 86_400 });
  });

  it("throws with Piti's error code when refused", async () => {
    const api = new FakePitiApi();
    await expect(make(api).createCheckout({ ...input, amountIdr: 500 })).rejects.toThrow(/1000/);
    const refusing = vi.fn(async () =>
      Response.json({ error: { code: "live_not_enabled", message: "x" } }, { status: 403 }),
    );
    const p = new PitiProvider({ apiKey: "lbp_test_x", webhookSecret: "whsec_x", mode: "test", fetchImpl: refusing });
    await expect(p.createCheckout(input)).rejects.toThrow(/HTTP 403: live_not_enabled/);
    expect(String((refusing.mock.calls[0] as unknown[])[0])).toBe(`${PITI_API}/v1/payments`);
  });
});

describe("getStatus (missed-webhook fallback)", () => {
  it("asks by Piti's id, or by our reference when no id was stored", async () => {
    const api = new FakePitiApi();
    const provider = make(api);
    const { providerRef } = await provider.createCheckout(input);
    expect(await provider.getStatus(PAYMENT_ID, { providerRef, amountIdr: 49_000 })).toBe("pending");
    api.pay(PAYMENT_ID);
    expect(await provider.getStatus(PAYMENT_ID, { providerRef, amountIdr: 49_000 })).toBe("paid");
    expect(await provider.getStatus(PAYMENT_ID)).toBe("paid");
    expect(await provider.getStatus("pay_other")).toBe("pending");
  });

  it("never trusts an answer about another reference, and treats errors as pending", async () => {
    const api = new FakePitiApi();
    const provider = make(api);
    await provider.createCheckout(input);
    await provider.createCheckout({ ...input, paymentId: "pay_other" });
    api.pay("pay_other");
    const otherRef = api.paymentFor("pay_other")?.id ?? null;
    expect(await provider.getStatus(PAYMENT_ID, { providerRef: otherRef, amountIdr: 49_000 })).toBe("pending");
    expect(await provider.getStatus(PAYMENT_ID, { providerRef: "pay_missing", amountIdr: 49_000 })).toBe("pending");
  });

  it("simulatePaid marks a test payment paid; live mode refuses", async () => {
    const api = new FakePitiApi();
    const provider = make(api);
    const { providerRef } = await provider.createCheckout(input);
    expect(await provider.simulatePaid(providerRef)).toBe("paid");
    expect(api.paymentFor(PAYMENT_ID)?.status).toBe("paid");
    const live = new PitiProvider({
      apiKey: "lbp_live_x",
      webhookSecret: "whsec_x",
      mode: "live",
      fetchImpl: api.fetch,
    });
    await expect(live.simulatePaid(providerRef)).rejects.toThrow(/test keys only/);
  });
});

describe("keys", () => {
  it("refuses a key of the other mode and a missing webhook secret", () => {
    expect(() => new PitiProvider({ apiKey: "lbp_live_x", webhookSecret: "whsec_x", mode: "test" })).toThrow();
    expect(() => new PitiProvider({ apiKey: "lbp_test_x", webhookSecret: "whsec_x", mode: "live" })).toThrow();
    expect(() => new PitiProvider({ apiKey: "lbp_test_x", webhookSecret: "", mode: "test" })).toThrow();
    expect(new PitiProvider({ apiKey: "lbp_test_x", webhookSecret: "whsec_x", mode: "test" }).name).toBe("piti");
  });
});
