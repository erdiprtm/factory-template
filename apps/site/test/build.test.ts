import { existsSync, readdirSync, readFileSync } from "node:fs";
import { comparedPlan, highlightedPlan, methodChips, savingVs } from "@factory/core/pricing";
import { describe, expect, it } from "vitest";
import product from "../../../product.config";

// Plans for sale only (D-160).
const salePlans = product.plans.filter((p) => !p.retired);

// Checks the built site (dist/), produced by `astro build` before this runs (turbo test → build).
const dist = new URL("../dist/", import.meta.url);
const page = (path: string) => readFileSync(new URL(path, dist), "utf8");
const idr = (n: number) => `Rp${n.toLocaleString("id-ID")}`;

describe("built site", () => {
  it("dark mode follows brand.darkMode: /theme.js with it, color-scheme light without (D-076)", () => {
    const html = page("index.html");
    expect(html.includes('src="/theme.js"')).toBe(product.brand.darkMode);
    expect(html.includes('<meta name="color-scheme" content="light"')).toBe(!product.brand.darkMode);
  });

  it("links PNG and ICO favicons before the SVG one, and serves them at their sizes (D-096)", () => {
    const html = page("index.html");
    const at = (s: string) => html.indexOf(s);
    expect(at('<link rel="icon" href="/favicon.ico" sizes="16x16 32x32"')).toBeGreaterThan(-1);
    expect(at('sizes="32x32" href="/favicon-32.png"')).toBeGreaterThan(-1);
    expect(at('sizes="16x16" href="/favicon-16.png"')).toBeGreaterThan(-1);
    expect(at('sizes="16x16" href="/favicon-16.png"')).toBeLessThan(at(`href="${product.brand.favicon}"`));
    for (const [file, size] of [
      ["favicon-16.png", 16],
      ["favicon-32.png", 32],
    ] as const) {
      const png = readFileSync(new URL(file, dist));
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], file).toEqual([size, size]);
    }
    expect(readFileSync(new URL("favicon.ico", dist)).readUInt16LE(4)).toBe(2);
  });

  it("the header shows the name, the logo or both, per brand.header (D-096)", () => {
    const header = page("index.html").match(/<header[\s\S]*?<\/header>/)?.[0] ?? "";
    const link = header.match(/<a href="[^"]*" class="inline-flex min-h-11[^>]*>[\s\S]*?<\/a>/)?.[0] ?? "";
    const { show, logoHeight } = product.brand.header;
    expect(link.includes("<img")).toBe(show !== "name");
    expect(link.replace(/<[^>]+>/g, "").includes(product.name)).toBe(show !== "logo");
    if (show !== "name") {
      expect(link).toContain(`src="${product.brand.logo}"`);
      expect(link).toContain(`height="${logoHeight}"`);
      // Astro writes an empty alt as a bare `alt` (decorative: the name follows as text).
      if (show === "logo") expect(link).toContain(`alt="${product.name}"`);
      else expect(link).toMatch(/<img[^>]*\salt(="")?[\s>]/);
    }
  });

  it("the product's header (D-142) keeps the skip link first and a signup_started 'Masuk' link", () => {
    for (const path of ["index.html", "harga/index.html", "kontak/index.html"]) {
      const html = page(path);
      const skip = html.indexOf('href="#main"');
      const header = html.match(/<header[\s\S]*?<\/header>/);
      expect(skip, path).toBeGreaterThan(-1);
      expect(skip, path).toBeLessThan(header?.index ?? -1);
      // Every sign-in link in the header carries the funnel event, and there is one.
      const signIns = (header?.[0] ?? "").match(/<a[^>]*href="[^"]*\/sign-in"[^>]*>/g) ?? [];
      expect(signIns.length, path).toBeGreaterThan(0);
      for (const a of signIns) expect(a, path).toContain('data-event="signup_started"');
    }
  });

  it("landers keep core's logo-only header: one link, home, whatever the product's header is (D-035, D-142)", () => {
    const dir = new URL("../src/content/landers/", import.meta.url);
    const slugs = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".md")) : [];
    for (const file of slugs) {
      const html = page(`l/${file.replace(/\.md$/, "")}/index.html`);
      const header = html.match(/<header[\s\S]*?<\/header>/)?.[0] ?? "";
      expect(html.indexOf('href="#main"'), file).toBeGreaterThan(-1);
      expect(header.match(/<a\s/g) ?? [], file).toHaveLength(1);
      expect(header, file).not.toContain("/sign-in");
    }
  });

  it("landers list the configured methods and follow the terms switch (D-109)", () => {
    // Every lander the product ships (products replace the template's example, D-035); none = nothing to check.
    const dir = new URL("../src/content/landers/", import.meta.url);
    const slugs = existsSync(dir)
      ? readdirSync(dir)
          .filter((f) => f.endsWith(".md"))
          .map((f) => f.replace(/\.md$/, ""))
      : [];
    for (const slug of slugs) {
      const html = page(`l/${slug}/index.html`);
      // The line under the CTA only, by its test id: the lander's own text may say "Mulai dari" too.
      const line = html.match(/data-testid="cta-terms"[^>]*>([^<]*)/)?.[1] ?? "";
      expect(line, slug).toMatch(/^\s*Mulai dari/);
      expect(line, slug).toContain(methodChips(product.payments.methods).join(", "));
      expect(line.includes("tanpa tagihan otomatis"), slug).toBe(product.payments.showTerms);
      expect(html, slug).not.toContain("QRIS, e-wallet, virtual account");
    }
    // Turned off, core's /harga intro sentence is gone (turned on, a product may have reworded its page).
    if (!product.payments.showTerms) expect(page("harga/index.html")).not.toContain("Tidak ada tagihan otomatis.");
  });

  it("the plans' terms show once under the cards, not on every card (D-099)", () => {
    const html = page("harga/index.html");
    // Once, or not at all when the product turns it off (payments.showTerms, D-109).
    const on = product.payments.showTerms;
    expect(html.match(/tanpa perpanjangan otomatis<\/p>/g) ?? []).toHaveLength(on ? 1 : 0);
    expect(html.includes('data-testid="plan-terms"')).toBe(on);
  });

  it("tiers, bonus months and the founder price follow product.config.ts (D-116)", () => {
    const html = page("harga/index.html");
    const bonuses = salePlans.filter((p) => p.bonusMonths > 0);
    expect(html.match(/data-testid="plan-bonus"/g) ?? []).toHaveLength(bonuses.length);
    for (const p of bonuses) expect(html).toContain(`+ bonus ${p.bonusMonths} bulan`);
    const founders = product.pricing.founderPrice ? salePlans.filter((p) => p.founder) : [];
    expect(html.match(/data-testid="founder-price"/g) ?? []).toHaveLength(founders.length);
    for (const p of founders) expect(html).toContain(idr(p.founder?.priceIdr ?? 0));
    for (const tier of new Set(salePlans.flatMap((p) => (p.tier ? [p.tier] : []))))
      expect(html).toContain(`data-tier="${tier}"`);
  });

  it("the highlighted plan's saving uses the prices charged now, offer prices included (D-153)", () => {
    const html = page("harga/index.html");
    const best = highlightedPlan(salePlans);
    const base = best ? comparedPlan(salePlans, best) : undefined;
    if (!best || !base) return;
    const now = (p: typeof best) => {
      const f =
        product.pricing.founderPrice && p.founder && !(p.founder.endsAt && Date.now() >= Date.parse(p.founder.endsAt))
          ? p.founder
          : null;
      return { ...p, priceIdr: f?.priceIdr ?? p.priceIdr };
    };
    const s = savingVs(now(best), now(base));
    if (s) expect(html).toContain(`Hemat ${idr(s.idr)} (${s.percent}%) dibanding ${base.label}`);
  });

  it("payment methods are compact chips from config, and the FAQ lists the same ones (D-098)", () => {
    const html = page("harga/index.html");
    const chips = methodChips(product.payments.methods);
    const block = html.match(/data-testid="pay-methods"[\s\S]*?<\/div>/)?.[0] ?? "";
    for (const chip of chips) expect(block).toContain(`>${chip}</span>`);
    expect(html).toContain(`${chips.join(", ")}.`);
    expect(html).not.toContain("e-wallet (seperti DANA");
  });

  it("prices come from product.config.ts (no code edits needed)", () => {
    const html = page("harga/index.html");
    for (const plan of salePlans) {
      expect(html).toContain(plan.label);
      expect(html).toContain(idr(plan.priceIdr));
    }
  });

  it("every page has a title, description, canonical, OG image and lang", () => {
    for (const path of [
      "index.html",
      "harga/index.html",
      "privasi/index.html",
      "syarat/index.html",
      "kontak/index.html",
    ]) {
      const html = page(path);
      expect(html, path).toMatch(new RegExp(`<html lang="${product.locale.default}"`));
      expect(html, path).toMatch(/<title>[^<]{5,}<\/title>/);
      expect(html, path).toMatch(/<meta name="description" content="[^"]{50,}"/);
      expect(html, path).toMatch(/<link rel="canonical" href="https?:\/\/[^"]+\/"/);
      expect(html, path).toMatch(/<meta property="og:image" content="https?:\/\/[^"]+\.png"/);
    }
  });

  it("legal pages have no unfilled placeholders and show the TEMPLATE banner outside reviewed production", () => {
    for (const path of ["privasi/index.html", "syarat/index.html"]) {
      const html = page(path);
      expect(html).not.toContain("{{");
      expect(html).toContain(product.legal.companyName);
      expect(html).toContain("TEMPLATE — perlu review hukum sebelum launch");
    }
    // D-161: the trial section matches product.config.ts.
    expect(page("syarat/index.html").includes("Masa coba gratis selama")).toBe(product.trial.enabled);
  });

  it("/harga's title names the product and the plan lengths, once (D-145)", () => {
    const title = page("harga/index.html").match(/<title>([^<]+)<\/title>/)?.[1] ?? "";
    expect(title.startsWith(`Harga ${product.name}: paket `)).toBe(true);
    expect(title.split(product.name)).toHaveLength(2);
  });

  it("every SEO article ships Article JSON-LD with its own URL and date (D-145)", () => {
    const slugs = readdirSync(new URL("artikel/", dist));
    expect(slugs.length).toBeGreaterThan(0);
    for (const slug of slugs) {
      const html = page(`artikel/${slug}/index.html`);
      const json = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1] ?? "[]";
      const article = (JSON.parse(json) as { "@type": string; url: string; dateModified: string }[]).find(
        (x) => x["@type"] === "Article",
      );
      expect(article, slug).toBeDefined();
      expect(article?.url.endsWith(`/artikel/${slug}/`), slug).toBe(true);
      expect(article?.dateModified, slug).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("ships structured data, sitemap, robots and OG images", () => {
    expect(page("index.html")).toContain('"@type":"FAQPage"');
    expect(page("index.html")).toContain('"priceCurrency":"IDR"');
    expect(existsSync(new URL("sitemap-index.xml", dist))).toBe(true);
    expect(page("robots.txt")).toMatch(/User-agent: \*/);
    expect(readFileSync(new URL("og/home.png", dist)).subarray(1, 4).toString()).toBe("PNG");
  });

  it("landing: the closing CTA repeats the hero's label; the header's sign-in isn't a second filled button (D-077)", () => {
    const html = page("index.html");
    const label = (where: string) => html.match(new RegExp(`<a[^>]*data-cta="${where}"[^>]*>([^<]+)</a>`))?.[1]?.trim();
    // Products that restructure their landing without these markers skip the label check.
    if (label("hero") !== undefined) expect(label("close")).toBe(label("hero"));
    const header = html.match(/<header[\s\S]*?<\/header>/)?.[0] ?? "";
    expect(header).not.toMatch(/bg-primary/);
    expect(header).toMatch(/min-h-11/);
  });

  it("CSP meta forbids inline scripts, none are needed, and _headers ships", () => {
    for (const path of ["index.html", "harga/index.html", "privasi/index.html", "404.html"]) {
      const html = page(path);
      const csp = html.match(/<meta http-equiv="content-security-policy" content="([^"]+)"/)?.[1];
      expect(csp, path).toContain("default-src 'self'");
      expect(csp, path).not.toContain("unsafe-inline");
      // No inline executable scripts at all (JSON-LD data blocks are fine): nothing to hash.
      const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*application\/ld\+json)[^>]*>/g)];
      expect(inline, path).toEqual([]);
    }
    const headers = page("_headers");
    expect(headers).toContain("frame-ancestors 'none'");
    expect(headers).toContain("X-Content-Type-Options: nosniff");
  });

  it("non-production builds never send analytics (no OpenPanel client ID, no Clarity, D-137)", () => {
    expect(page("index.html")).not.toContain("data-op-client");
    expect(page("index.html")).not.toContain("data-clarity");
  });

  it("every link into the app's quiz is a cta_tap, also the home and article CTAs (D-147)", () => {
    const htmlFiles = (dir: URL, rel = ""): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? htmlFiles(new URL(`${e.name}/`, dir), `${rel}${e.name}/`)
          : e.name.endsWith(".html")
            ? [`${rel}${e.name}`]
            : [],
      );
    const quizLinks = (html: string) => html.match(/<a[^>]*href="[^"]*\/quiz(\?[^"]*)?"[^>]*>/g) ?? [];
    let total = 0;
    for (const path of htmlFiles(dist)) {
      for (const a of quizLinks(page(path))) {
        expect(a, path).toContain('data-event="cta_tap"');
        total++;
      }
    }
    expect(total).toBeGreaterThan(0);
    // The SEO article's CTA (template-owned page) leads to the quiz, not to sign-in.
    for (const slug of readdirSync(new URL("artikel/", dist))) {
      const html = page(`artikel/${slug}/index.html`);
      expect(quizLinks(html).length, slug).toBeGreaterThan(0);
      expect(html.match(/<article[\s\S]*?<\/article>/)?.[0] ?? "", slug).not.toContain('data-event="signup_started"');
    }
  });

  it("ad landers: hook as the headline, one way forward to the quiz, noindex, not in the sitemap", () => {
    // Whichever lander the product ships first (products replace the template's example, D-035).
    // A product that sends every ad to its home page ships none: nothing to check.
    const dir = new URL("../src/content/landers/", import.meta.url);
    const file = (existsSync(dir) ? readdirSync(dir) : []).filter((f) => f.endsWith(".md")).sort()[0];
    if (!file) return;
    const hook = readFileSync(new URL(file, dir), "utf8").match(/^hook: "(.*)"$/m)?.[1] ?? "";
    const html = page(`l/${file.replace(/\.md$/, "")}/index.html`);
    expect(html).toContain(
      `<h1 class="text-3xl font-extrabold leading-tight tracking-tight sm:text-5xl">${hook.replaceAll("&", "&amp;")}</h1>`,
    );
    expect(html).toContain('<meta name="robots" content="noindex"');
    expect(html).toContain('data-page-event="lp_view"');
    expect(html).toMatch(/href="[^"]+\/quiz" data-event="cta_tap"/);
    expect(html).not.toContain(`href="/harga/"`); // no nav: the CTA is the only way forward
    expect(html).toContain("/minggu");
    expect(page("sitemap-0.xml")).not.toContain("/l/");
  });
});
