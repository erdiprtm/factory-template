import { describe, expect, it } from "vitest";
import product from "../../../product.config";
import { defineProduct, forSale, type ProductConfigInput } from "./index";

const base: ProductConfigInput = JSON.parse(JSON.stringify(product));

describe("defineProduct", () => {
  // Must hold in every product repo too (D-028): no template-specific values here.
  it("accepts this repo's product.config.ts", () => {
    expect(product.slug).toMatch(/^[a-z][a-z0-9-]{1,38}[a-z0-9]$/);
    expect(product.plans.length).toBeGreaterThan(0);
  });

  it("experiments: none by default; one at a time, 2+ arms, weights summing to 100 (D-094)", () => {
    expect(defineProduct({ ...base, experiments: undefined }).experiments).toEqual({});
    const ok = { quiz_length: { variants: { short: 50, long: 50 } } };
    expect(defineProduct({ ...base, experiments: ok }).experiments).toEqual(ok);
    expect(() =>
      defineProduct({ ...base, experiments: { quiz_length: { variants: { short: 60, long: 50 } } } }),
    ).toThrow(/sum to 100/);
    expect(() => defineProduct({ ...base, experiments: { quiz_length: { variants: { short: 100 } } } })).toThrow(
      /at least 2 variants/,
    );
    expect(() => defineProduct({ ...base, experiments: { ...ok, cta: { variants: { a: 50, b: 50 } } } })).toThrow(
      /at most one experiment/,
    );
    expect(() => defineProduct({ ...base, experiments: { "Quiz Length": { variants: { a: 50, b: 50 } } } })).toThrow();
  });

  it("plans: accessUntil is an ISO time with offset (D-176)", () => {
    const plan = { id: "skd", label: "Sampai SKD", months: 3, priceIdr: 79000 };
    const until = "2027-02-21T23:59:59+07:00";
    expect(defineProduct({ ...base, plans: [{ ...plan, accessUntil: until }] }).plans[0]?.accessUntil).toBe(until);
    expect(() => defineProduct({ ...base, plans: [{ ...plan, accessUntil: "21 Feb 2027" }] })).toThrow();
    expect(() => defineProduct({ ...base, plans: [{ ...plan, accessUntil: "2027-02-21T23:59:59" }] })).toThrow();
  });

  it("plans: tier, bonus months and founder price (D-116)", () => {
    const plan = { id: "12m", label: "12 bulan", months: 12, priceIdr: 249000 };
    const parsed = defineProduct({ ...base, plans: [plan], pricing: undefined });
    expect(parsed.pricing).toEqual({ founderPrice: false, founderRenewal: false, tiers: {} });
    expect(parsed.plans[0]).toEqual({ ...plan, bonusMonths: 0 });
    const full = {
      ...plan,
      tier: "juragan",
      bonusMonths: 2,
      founder: { priceIdr: 149000, limit: 50 },
    };
    const on = defineProduct({
      ...base,
      plans: [full],
      pricing: { founderPrice: true, tiers: { juragan: "Juragan" } },
    });
    expect(on.plans[0]).toEqual(full);
    expect(on.pricing.founderPrice).toBe(true);
    expect(on.pricing.founderRenewal).toBe(false);
    expect(defineProduct({ ...base, pricing: { founderRenewal: true } }).pricing).toEqual({
      founderPrice: false,
      founderRenewal: true,
      tiers: {},
    });
    expect(() => defineProduct({ ...base, plans: [{ ...plan, bonusMonths: -1 }] })).toThrow();
    expect(() => defineProduct({ ...base, plans: [{ ...plan, bonusMonths: 1.5 }] })).toThrow();
    expect(() => defineProduct({ ...base, plans: [{ ...plan, founder: { priceIdr: 249000, limit: 5 } }] })).toThrow(
      /lower than priceIdr/,
    );
    expect(() => defineProduct({ ...base, plans: [{ ...plan, founder: { priceIdr: 1000, limit: 0 } }] })).toThrow();
    // D-152: a time-limited offer, with a name; it needs a limit or an end; the end has an offset.
    const timed = { priceIdr: 69000, endsAt: "2027-01-31T23:59:59+07:00", label: "Diskon Tahun Baru" };
    expect(defineProduct({ ...base, plans: [{ ...plan, founder: timed }] }).plans[0]?.founder).toEqual(timed);
    expect(() => defineProduct({ ...base, plans: [{ ...plan, founder: { priceIdr: 1000 } }] })).toThrow(
      /limit, an endsAt/,
    );
    expect(() =>
      defineProduct({ ...base, plans: [{ ...plan, founder: { priceIdr: 1000, endsAt: "2027-01-31" } }] }),
    ).toThrow(/ISO time with offset/);
    expect(() => defineProduct({ ...base, plans: [{ ...plan, tier: "Juragan" }] })).toThrow();
    expect(() => defineProduct({ ...base, plans: [{ ...plan, tier: "juragan" }], pricing: { tiers: {} } })).toThrow(
      /tier juragan has no label/,
    );
  });

  it("app web capabilities: camera, microphone and wasm off by default (D-115)", () => {
    expect(defineProduct({ ...base, app: undefined }).app).toEqual({
      permissions: { camera: false, microphone: false },
      wasm: false,
    });
    expect(defineProduct({ ...base, app: { permissions: { camera: true } } }).app).toEqual({
      permissions: { camera: true, microphone: false },
      wasm: false,
    });
    expect(defineProduct({ ...base, app: { wasm: true } }).app.wasm).toBe(true);
    // @ts-expect-error: a string is not a switch
    expect(() => defineProduct({ ...base, app: { wasm: "yes" } })).toThrow();
  });

  it("site header and PNG favicons: today's look by default; logo height and file paths checked (D-096)", () => {
    const brand = { ...base.brand, header: undefined, faviconPng: undefined };
    const parsed = defineProduct({ ...base, brand }).brand;
    expect(parsed.header).toEqual({ show: "name", logoHeight: 32 });
    expect(parsed.faviconPng).toBeNull();
    expect(
      defineProduct({ ...base, brand: { ...brand, header: { show: "logo", logoHeight: 36 } } }).brand.header,
    ).toEqual({
      show: "logo",
      logoHeight: 36,
    });
    expect(() => defineProduct({ ...base, brand: { ...brand, header: { show: "logo", logoHeight: 10 } } })).toThrow();
    expect(() =>
      defineProduct({ ...base, brand: { ...brand, faviconPng: { 16: "/abs/f.png", 32: "assets/f32.png" } } }),
    ).toThrow();
  });

  it("marketing consent: today's ask by default; product words checked (D-107)", () => {
    const marketing = { metaPixelId: null };
    expect(defineProduct({ ...base, marketing }).marketing.consent).toEqual({
      askAt: "first_visit",
      copy: {},
      siteAskPaths: [],
      allowStyle: "equal",
      siteAskMode: "bar",
    });
    const copy = {
      id: {
        title: "Bantu iklan kami?",
        body: "Kalau kamu izinkan, Meta bisa mengukur iklan kami.",
        allow: "Izinkan",
        deny: "Tidak, terima kasih",
      },
    };
    expect(
      defineProduct({ ...base, marketing: { ...marketing, consent: { askAt: "after_first_result", copy } } }).marketing
        .consent,
    ).toEqual({ askAt: "after_first_result", copy, siteAskPaths: [], allowStyle: "equal", siteAskMode: "bar" });
    expect(() =>
      defineProduct({ ...base, marketing: { ...marketing, consent: { askAt: "never" as never } } }),
    ).toThrow();
    expect(() =>
      defineProduct({ ...base, marketing: { ...marketing, consent: { copy: { id: { ...copy.id, allow: "" } } } } }),
    ).toThrow();
  });

  it("rejects a default locale that isn't supported", () => {
    expect(() => defineProduct({ ...base, locale: { default: "en", supported: ["id"] } })).toThrow(
      /default locale must be in supported/,
    );
  });

  it("rejects duplicate plan ids", () => {
    const plan = { id: "6m", label: "6 bulan", months: 6, priceIdr: 149000 };
    expect(() => defineProduct({ ...base, plans: [plan, plan] })).toThrow(/plan ids must be unique/);
  });

  it("retired plans (D-160): not sold, never highlighted, at least one plan for sale", () => {
    const sale = { id: "6m", label: "6 bulan", months: 6, priceIdr: 149000 };
    const old = { id: "1m", label: "1 bulan", months: 1, priceIdr: 39000, retired: true };
    const ok = defineProduct({ ...base, plans: [sale, old] });
    expect(ok.plans.map((p) => p.retired)).toEqual([undefined, true]);
    expect(forSale(ok.plans).map((p) => p.id)).toEqual(["6m"]);
    expect(() => defineProduct({ ...base, plans: [old] })).toThrow(/at least one plan must be for sale/);
    expect(() => defineProduct({ ...base, plans: [sale, { ...old, highlight: true }] })).toThrow(
      /a retired plan can't be highlighted/,
    );
  });

  it("rejects non-integer prices", () => {
    expect(() =>
      defineProduct({ ...base, plans: [{ id: "6m", label: "6 bulan", months: 6, priceIdr: 1490.5 }] }),
    ).toThrow(/Invalid product.config.ts/);
  });

  it("anonymousHome: a site path, only on one domain (D-068)", () => {
    const one = { app: "fit.example.id", site: "fit.example.id" };
    expect(defineProduct({ ...base, domain: { ...one, anonymousHome: "/mulai/" } }).domain.anonymousHome).toBe(
      "/mulai/",
    );
    expect(defineProduct({ ...base, domain: one }).domain.anonymousHome).toBeNull();
    for (const bad of ["/", "mulai/", "/mulai", "/api/x/", "/_expo/x/", "https://x.id/mulai/"]) {
      expect(() => defineProduct({ ...base, domain: { ...one, anonymousHome: bad } }), bad).toThrow(/a site path/);
    }
    // Two domains (or none): "/" isn't shared, so there's nothing to redirect.
    expect(() =>
      defineProduct({ ...base, domain: { app: "app.example.id", site: "example.id", anonymousHome: "/mulai/" } }),
    ).toThrow(/needs one domain/);
    expect(() => defineProduct({ ...base, domain: { app: null, site: null, anonymousHome: "/mulai/" } })).toThrow(
      /needs one domain/,
    );
  });

  it("consent style and placement: today's behaviour by default, the single inline row on request (D-074)", () => {
    const parsed = defineProduct(base);
    if (!("consentStyle" in (base.legal as object))) expect(parsed.legal.consentStyle).toBe("separate");
    if (!("consentPlacement" in (base.legal as object))) expect(parsed.legal.consentPlacement).toBe("screen");
    const legal = { ...base.legal, consentStyle: "single" as const, consentPlacement: "quiz_last" as const };
    expect(defineProduct({ ...base, legal }).legal).toMatchObject({
      consentStyle: "single",
      consentPlacement: "quiz_last",
    });
    expect(() => defineProduct({ ...base, legal: { ...base.legal, consentPlacement: "popup" as never } })).toThrow();
  });

  it("clickwrap consent only without health data (D-164)", () => {
    const legal = { ...base.legal, consentStyle: "clickwrap" as const };
    expect(defineProduct({ ...base, legal: { ...legal, sensitiveDataConsent: false } }).legal.consentStyle).toBe(
      "clickwrap",
    );
    expect(() => defineProduct({ ...base, legal: { ...legal, sensitiveDataConsent: true } })).toThrow(/explicit tick/);
  });

  it("rejects slugs that can't be Worker names", () => {
    expect(() => defineProduct({ ...base, slug: "Bad_Slug" })).toThrow(/slug/);
  });

  it("needs a public entry screen when visitors get free uses before signup (D-043)", () => {
    const funnel = { ...base.funnel, freeUses: 1, anonymousFreeUses: 1 };
    expect(() => defineProduct({ ...base, funnel: { ...funnel, anonymousEntry: null } })).toThrow(/anonymousEntry/);
    expect(() => defineProduct({ ...base, funnel: { ...funnel, anonymousEntry: "scan" } })).toThrow(/anonymousEntry/);
    expect(defineProduct({ ...base, funnel: { ...funnel, anonymousEntry: "/scan" } }).funnel.anonymousEntry).toBe(
      "/scan",
    );
    // A public screen that spends nothing (a story, D-125).
    const story = { ...base.funnel, anonymousFreeUses: 0, anonymousEntry: "/rencana" };
    expect(defineProduct({ ...base, funnel: story }).funnel.anonymousEntry).toBe("/rencana");
  });

  it("darkMode: false needs no colors.dark; true (the default) still does (D-076)", () => {
    const light = base.brand.tokens.colors.light;
    const brand = (darkMode: boolean | undefined) => ({
      ...base,
      brand: { ...base.brand, darkMode, tokens: { ...base.brand.tokens, colors: { light } } },
    });
    const off = defineProduct(brand(false)).brand;
    expect(off.darkMode).toBe(false);
    expect(off.tokens.colors.dark).toEqual(light); // mirrors light, so a palette lookup never fails
    expect(() => defineProduct(brand(true))).toThrow(/colors.dark is required unless brand.darkMode is false/);
    expect(() => defineProduct(brand(undefined))).toThrow(/colors.dark is required/);
    expect(defineProduct({ ...base, brand: { ...base.brand, darkMode: undefined } }).brand.darkMode).toBe(true);
  });

  describe("design tokens (D-052)", () => {
    const tokens = (extra: Record<string, unknown>) => ({
      ...base,
      brand: { ...base.brand, tokens: { ...base.brand.tokens, ...extra } },
    });

    it("defaults to the template's look when nothing is set", () => {
      // Every optional look token unset, whatever the product's own config sets (a product with
      // controlHeight failed this template test).
      const t = defineProduct(
        tokens({
          radii: undefined,
          shadow: undefined,
          density: undefined,
          fonts: undefined,
          weights: undefined,
          controlHeight: undefined,
        }),
      ).brand.tokens;
      expect(t).toMatchObject({ radii: {}, shadow: "none", density: "regular", weights: {}, fonts: [] });
      expect(t.controlHeight).toBeUndefined();
    });

    it("accepts a full custom set", () => {
      const t = defineProduct(
        tokens({
          radii: { card: "20px", button: "9999px", chip: "8px", input: "1rem", sheet: "24px" },
          controlHeight: 56,
          shadow: "soft",
          density: "compact",
          weights: { heading: "extrabold", body: "medium" },
          fonts: [
            { family: "Fredoka", file: "Fredoka-SemiBold.ttf", weight: 600 },
            { family: "Plus Jakarta Sans", file: "PlusJakartaSans-Regular.otf" },
          ],
          fontFamily: { sans: "Plus Jakarta Sans", heading: "Fredoka" },
        }),
      ).brand.tokens;
      expect(t.fonts[1]?.weight).toBe(400);
    });

    it("accepts several weights of one family, but not the same weight twice (D-057)", () => {
      const fonts = [400, 500, 600, 700, 800].map((weight) => ({
        family: "Plus Jakarta Sans",
        file: `PlusJakartaSans-${weight}.ttf`,
        weight,
      }));
      const fontFamily = { sans: "Plus Jakarta Sans" };
      expect(defineProduct(tokens({ fonts, fontFamily })).brand.tokens.fonts).toHaveLength(5);
      expect(() => defineProduct(tokens({ fonts: [...fonts, fonts[0]], fontFamily }))).toThrow(/listed twice/);
    });

    it("rejects invalid values", () => {
      for (const bad of [
        { radii: { card: "big" } },
        { radii: { button: "12" } },
        { controlHeight: 40 },
        { controlHeight: 48.5 },
        { shadow: "huge" },
        { density: "airy" },
        { weights: { heading: "thin" } },
        { fonts: [{ family: "Inter", file: "../evil.ttf" }] },
        { fonts: [{ family: "Inter", file: "Inter.exe" }] },
        // Metro and expo-font on native can't load woff/woff2.
        { fonts: [{ family: "Inter", file: "Inter.woff2" }], fontFamily: { sans: "Inter" } },
        { fonts: [{ family: "Inter", file: "Inter.ttf", weight: 450 }] },
        // Once fonts are bundled, fontFamily must name them.
        { fonts: [{ family: "Inter", file: "Inter.ttf" }], fontFamily: { sans: "Roboto" } },
      ]) {
        expect(() => defineProduct(tokens(bad)), JSON.stringify(bad)).toThrow(/Invalid product.config.ts/);
      }
    });
  });

  describe("ai providers (D-083, D-084)", () => {
    const withAi = (ai: unknown, sensitiveDataConsent = false) =>
      defineProduct({
        ...base,
        legal: { ...base.legal, sensitiveDataConsent, ...(sensitiveDataConsent ? { consentStyle: "single" } : {}) },
        ai,
      } as ProductConfigInput);

    it("openai keeps its shape and defaults", () => {
      expect(withAi({ provider: "openai", model: "gpt-6-luna" }).ai).toEqual({
        provider: "openai",
        model: "gpt-6-luna",
        tier: "default",
        perUserPerDay: 20,
        anonymousPerDay: 300,
      });
    });

    it("openrouter: private routing by default, zdr on with sensitive data", () => {
      const ai = withAi({ provider: "openrouter", model: "google/gemini-3.8-flash" }).ai;
      expect(ai).toMatchObject({
        provider: "openrouter",
        fallbackModels: [],
        prices: {},
        tier: "default",
        routing: { requireParameters: true, dataCollection: "deny", zdr: false },
      });
      const health = withAi({ provider: "openrouter", model: "google/gemini-3.8-flash" }, true).ai;
      expect(health?.provider === "openrouter" && health.routing.zdr).toBe(true);
      // An explicit choice wins, and re-parsing a parsed config gives the same result.
      const off = withAi({ provider: "openrouter", model: "google/gemini-3.8-flash", routing: { zdr: false } }, true);
      expect(off.ai?.provider === "openrouter" && off.ai.routing.zdr).toBe(false);
      expect(defineProduct(JSON.parse(JSON.stringify(off))).ai).toEqual(off.ai);
    });

    it("openrouter: rejects bad slugs and free models", () => {
      for (const model of ["gemini-3.8-flash", "Google/Gemini", "google/gemini-3.8-flash:free"])
        expect(() => withAi({ provider: "openrouter", model }), model).toThrow(/Invalid product.config.ts/);
      expect(() =>
        withAi({ provider: "openrouter", model: "google/gemini-3.8-flash", fallbackModels: ["x/y:free"] }),
      ).toThrow(/free OpenRouter models/);
    });

    it("gemini: a Gemini model id with the documented knobs", () => {
      expect(
        withAi({ provider: "gemini", model: "gemini-3.8-flash", thinking: "low", mediaResolution: "high" }).ai,
      ).toEqual({
        provider: "gemini",
        model: "gemini-3.8-flash",
        thinking: "low",
        mediaResolution: "high",
        prices: {},
        tier: "default",
        perUserPerDay: 20,
        anonymousPerDay: 300,
      });
      for (const bad of [
        { model: "gpt-6-luna" },
        { model: "gemini-3.8-flash", thinking: "max" },
        { model: "gemini-3.8-flash", tier: "fast" },
      ])
        expect(() => withAi({ provider: "gemini", ...bad }), JSON.stringify(bad)).toThrow(/Invalid product.config.ts/);
      expect(() => withAi({ provider: "anthropic", model: "x" })).toThrow(/Invalid product.config.ts/);
    });
  });
});

describe("digital products (D-130)", () => {
  const ebook = { id: "ebook-a", label: "Ebook A", priceIdr: 149_000, fileKey: "products/ebook-a.pdf" };
  const plan = (base.plans as { id: string }[])[0]?.id ?? "";
  const doku = { ...base.payments, provider: "doku" as const };

  it("default to none, and take a well-formed product", () => {
    // Holds in a product that sells one too (D-028): the default is checked without its list.
    expect(defineProduct({ ...base, digitalProducts: undefined }).digitalProducts).toEqual([]);
    expect(defineProduct({ ...base, payments: doku, digitalProducts: [ebook] }).digitalProducts).toEqual([ebook]);
  });

  it("refuse clashing ids, tiny prices, odd file keys and Pakasir", () => {
    const bad =
      (d: unknown[], payments: ProductConfigInput["payments"] = doku) =>
      () =>
        defineProduct({ ...base, payments, digitalProducts: d as (typeof ebook)[] });
    expect(bad([ebook, ebook])).toThrow(/unique/);
    expect(bad([{ ...ebook, id: plan }])).toThrow(/differ from plan ids/);
    expect(bad([{ ...ebook, priceIdr: 5000 }])).toThrow();
    expect(bad([{ ...ebook, fileKey: "../secret" }])).toThrow();
    expect(bad([ebook], { ...base.payments, provider: "pakasir", methods: ["qris"] })).toThrow(/hosted-page/);
    // D-136: a sale is cheaper than the price and ends at a real time with an offset.
    const sale = { priceIdr: 89_000, until: "2026-12-31T23:59:59+07:00" };
    expect(
      defineProduct({ ...base, payments: doku, digitalProducts: [{ ...ebook, sale }] }).digitalProducts[0]?.sale,
    ).toEqual(sale);
    expect(bad([{ ...ebook, sale: { ...sale, priceIdr: 149_000 } }])).toThrow(/lower than priceIdr/);
    expect(bad([{ ...ebook, sale: { ...sale, until: "31 Des" } }])).toThrow();
    expect(bad([{ ...ebook, sale: { ...sale, until: "2026-12-31T23:59:59" } }])).toThrow();
  });
});
