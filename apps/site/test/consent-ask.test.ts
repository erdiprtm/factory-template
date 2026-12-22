import { readFileSync } from "node:fs";
import { defineProduct, type ProductConfigInput } from "@factory/config";
import { describe, expect, it } from "vitest";
import product from "../../../product.config";
import { siteAsksConsent } from "../src/lib/site";

// D-132: which site pages show the "iklan/marketing" banner on a first visit. Holds in every product.
const base: ProductConfigInput = JSON.parse(JSON.stringify(product));
const consent = (c: Partial<{ askAt: string; siteAskPaths: string[] }>) => ({
  askAt: "after_first_result",
  siteAskPaths: [],
  ...c,
});

describe("site consent ask (D-107, D-132)", () => {
  it("never without a Pixel", () => {
    expect(
      siteAsksConsent("/ebook/x/", { metaPixelId: undefined, consent: consent({ siteAskPaths: ["/ebook/"] }) }),
    ).toBe(false);
  });

  it("every page when the product asks at first visit", () => {
    expect(siteAsksConsent("/harga/", { metaPixelId: "1234567890", consent: consent({ askAt: "first_visit" }) })).toBe(
      true,
    );
  });

  it("otherwise only under siteAskPaths", () => {
    const m = { metaPixelId: "1234567890", consent: consent({ siteAskPaths: ["/ebook/", "/l/"] }) };
    expect(siteAsksConsent("/ebook/pria-kuat/", m)).toBe(true);
    expect(siteAsksConsent("/l/promo/", m)).toBe(true);
    expect(siteAsksConsent("/", m)).toBe(false);
    expect(siteAsksConsent("/harga/", m)).toBe(false);
  });

  it("config: no paths and equal buttons by default; paths must look like site paths", () => {
    const c = defineProduct({ ...base, marketing: { metaPixelId: null } } as ProductConfigInput).marketing.consent;
    expect(c).toMatchObject({ siteAskPaths: [], allowStyle: "equal" });
    expect(() =>
      defineProduct({
        ...base,
        marketing: { metaPixelId: null, consent: { siteAskPaths: ["ebook"] } },
      } as ProductConfigInput),
    ).toThrow(/site path/);
  });
});

describe("site Pixel on a test visit (D-174)", () => {
  it("every loadPixel in the layout waits for pixelOn, which is off for utm_content qa-…", () => {
    const src = readFileSync(new URL("../src/layouts/Base.astro", import.meta.url), "utf8");
    expect(src).toMatch(/const pixelOn = Boolean\(metaPixel\) && !isQaContent\(touch\.utm_content\);/);
    const loads = src.split("\n").filter((l) => l.includes("loadPixel(metaPixel)"));
    expect(loads.length).toBeGreaterThan(0);
    // Each call sits right under a condition that includes pixelOn.
    const lines = src.split("\n");
    for (const [i, l] of lines.entries()) {
      if (!l.includes("loadPixel(metaPixel)")) continue;
      expect(`${lines[i - 1]}\n${l}`).toMatch(/pixelOn/);
    }
  });
});

describe("site consent card (D-175)", () => {
  const src = readFileSync(new URL("../src/layouts/Base.astro", import.meta.url), "utf8");

  it("config: card mode and a site-path picture; anything else is refused", () => {
    const c = defineProduct({
      ...base,
      marketing: { metaPixelId: null, consent: { siteAskMode: "card", image: "/img/mascot.svg" } },
    } as ProductConfigInput).marketing.consent;
    expect(c).toMatchObject({ siteAskMode: "card", image: "/img/mascot.svg" });
    expect(() =>
      defineProduct({
        ...base,
        marketing: { metaPixelId: null, consent: { image: "https://x.test/a.png" } },
      } as ProductConfigInput),
    ).toThrow(/site path/);
  });

  it("slides up after 1.5 s or the first scroll, shows at once with reduced motion, and clears the CTA", () => {
    expect(src).toMatch(/window\.setTimeout\(revealCard, 1500\)/);
    expect(src).toMatch(/prefers-reduced-motion: reduce\)"\)\.matches\) revealCard\(\)/);
    expect(src).toMatch(/motion-reduce:transition-none/);
    expect(src).toMatch(/querySelectorAll\("\[data-consent-clear\]"\)/);
    // No close button and no timer that hides it: it stays until answered.
    const card = src.slice(src.indexOf("{consentCard ? ("), src.indexOf(") : consentCompact ? ("));
    expect(card).not.toMatch(/consent-close|✕/);
    expect(card).toMatch(/id="consent-deny"/);
    expect(card).toMatch(/id="consent-allow"/);
    expect(card).toMatch(/href="\/privasi\/"/);
  });

  it("the site's choice is sent with where it was made (bar)", () => {
    expect(src).toMatch(/"consent_denied", CONSENT_WHERE\.bar\)/);
  });
});
