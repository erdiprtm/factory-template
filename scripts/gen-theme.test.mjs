import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defineProduct } from "../packages/config/src/index.ts";
import product from "../product.config.ts";
import {
  APP_LINK_FILES,
  decodeIco,
  encodeIco,
  FAVICON_FILES,
  faviconTags,
  fillFor,
  fontKey,
  hexToHslChannels,
  PWA_FILES,
  PWA_START_URL,
  renderAppFonts,
  renderAppHeaders,
  renderAppLinks,
  renderFavicons,
  renderFontFaces,
  renderIcons,
  renderIndexHtml,
  renderManifest,
  renderTheme,
  renderTokens,
  siteWoff2,
  sizeVars,
} from "./gen-theme.mjs";
import { encodePng, pngSize } from "./png.mjs";

describe("gen-theme", () => {
  it("--link is the link colour, else primary (D-125)", () => {
    const scale = { primary: "#2563eb" };
    const out = (colors) => renderTokens({ radius: "0.75rem", radii: {}, colors: { light: colors } }, false);
    expect(out(scale)).toContain("--link: 221.2 83.2% 53.3%;");
    expect(out({ ...scale, link: "#dc2626" })).toContain("--link: 0 72.2% 50.6%;");
  });

  it("converts hex to HSL channels", () => {
    expect(hexToHslChannels("#ffffff")).toBe("0 0% 100%");
    expect(hexToHslChannels("#000000")).toBe("0 0% 0%");
    expect(hexToHslChannels("#2563eb")).toBe("221.2 83.2% 53.3%");
    expect(hexToHslChannels("#dc2626")).toBe("0 72.2% 50.6%");
  });

  it("renders light and dark blocks with kebab-case token names", () => {
    const css = renderTheme({
      colors: { light: { primaryForeground: "#ffffff" }, dark: { primaryForeground: "#000000" } },
      radius: "0.75rem",
    });
    expect(css).toContain(":root {\n    --primary-foreground: 0 0% 100%;\n    --radius: 0.75rem;");
    expect(css).toContain(".dark:root {\n    --primary-foreground: 0 0% 0%;");
  });

  it("light-only products (darkMode false) get no .dark block (D-076)", () => {
    const tokens = { colors: { light: { primaryForeground: "#ffffff" } }, radius: "0.75rem" };
    const css = renderTheme(tokens, false);
    expect(css).not.toContain(".dark");
    expect(css).toContain(":root {\n    --primary-foreground: 0 0% 100%;");
    expect(renderTokens(tokens, false)).toMatchInlineSnapshot(`
      "@layer base {
        :root {
          --primary-foreground: 0 0% 100%;
          --radius: 0.75rem;
          --radius-card: 0.75rem;
          --radius-button: 0.75rem;
          --radius-input: 0.75rem;
          --radius-chip: 9999px;
          --radius-sheet: 0.75rem;
          --control-height: 3rem;
        }
      }
      "
    `);
    // Default (true): the dark block stays, as before.
    expect(renderTokens({ ...tokens, colors: { ...tokens.colors, dark: { primaryForeground: "#000000" } } })).toContain(
      ".dark:root {",
    );
  });

  it("writes per-element sizes; the defaults reproduce today's look (D-052)", () => {
    expect(sizeVars({ radius: "0.75rem" })).toEqual({
      "radius-card": "0.75rem",
      "radius-button": "0.75rem",
      "radius-input": "0.75rem",
      "radius-chip": "9999px",
      "radius-sheet": "0.75rem",
      "control-height": "3rem",
    });
    const css = renderTheme({
      colors: { light: {}, dark: {} },
      radius: "0.75rem",
      radii: { button: "9999px", card: "20px" },
      controlHeight: 56,
    });
    expect(css).toContain("--radius-button: 9999px;");
    expect(css).toContain("--radius-card: 20px;");
    expect(css).toContain("--radius-input: 0.75rem;");
    expect(css).toContain("--control-height: 3.5rem;");
  });

  it("self-hosts bundled fonts on the site and maps them for expo-font", () => {
    const tokens = {
      fontFamily: { sans: "Plus Jakarta Sans", heading: "Fredoka" },
      fonts: [
        { family: "Fredoka", file: "Fredoka-SemiBold.ttf", weight: 600 },
        { family: "Plus Jakarta Sans", file: "PlusJakartaSans.otf", weight: 400 },
      ],
    };
    const faces = renderFontFaces(tokens);
    expect(faces).toContain('src: url("/fonts/Fredoka-SemiBold.ttf") format("truetype");');
    expect(faces).toContain('format("opentype")');
    expect(faces).toContain('--font-heading: "Fredoka", system-ui, sans-serif;');
    expect(faces).not.toContain("googleapis");
    expect(renderAppFonts(tokens)).toContain('"Fredoka_600": require("../../assets/fonts/Fredoka-SemiBold.ttf"),');
    expect(renderFontFaces({ fontFamily: { sans: "Inter" }, fonts: [] })).toBe("");
    expect(renderAppFonts({ fonts: [] })).toContain("bundledFonts: Record<string, number> = {\n};");
  });

  it("bundles several weights of one family under distinct names (D-057)", () => {
    const weights = [400, 500, 600, 700, 800];
    const tokens = {
      fontFamily: { sans: "Plus Jakarta Sans" },
      fonts: weights.map((weight) => ({ family: "Plus Jakarta Sans", file: `PlusJakartaSans-${weight}.ttf`, weight })),
    };
    const app = renderAppFonts(tokens);
    const keys = [...app.matchAll(/^ {2}"([^"]+)":/gm)].map((m) => m[1]);
    expect(keys).toEqual(weights.map((w) => fontKey("Plus Jakarta Sans", w)));
    expect(new Set(keys).size).toBe(keys.length); // no duplicate object keys (TS1117)
    expect(app).toMatchInlineSnapshot(`
      "// GENERATED by scripts/gen-theme.mjs from product.config.ts brand.tokens.fonts. Do not edit.
      // Files live in apps/app/assets/fonts (product-owned), one entry per family and weight, named
      // "<family>_<weight>". Empty = the system font, as before (D-052, D-057).
      export const bundledFonts: Record<string, number> = {
        "Plus Jakarta Sans_400": require("../../assets/fonts/PlusJakartaSans-400.ttf"),
        "Plus Jakarta Sans_500": require("../../assets/fonts/PlusJakartaSans-500.ttf"),
        "Plus Jakarta Sans_600": require("../../assets/fonts/PlusJakartaSans-600.ttf"),
        "Plus Jakarta Sans_700": require("../../assets/fonts/PlusJakartaSans-700.ttf"),
        "Plus Jakarta Sans_800": require("../../assets/fonts/PlusJakartaSans-800.ttf"),
      };
      "
    `);
    // The site keeps one family with a face per weight.
    expect(renderFontFaces(tokens).match(/font-family: "Plus Jakarta Sans";/g)).toHaveLength(5);
    expect(renderFontFaces(tokens)).toContain("font-weight: 800;");
  });

  it("serves a shipped .woff2 first and keeps the .ttf as fallback (D-155)", () => {
    const tokens = {
      fontFamily: { sans: "Inter" },
      fonts: [
        { family: "Inter", file: "Inter-Regular.ttf", weight: 400 },
        { family: "Inter", file: "Inter-Bold.ttf", weight: 700 },
      ],
    };
    const faces = renderFontFaces(tokens, new Set(["Inter-Bold.woff2"]));
    expect(faces).toContain(
      'src: url("/fonts/Inter-Bold.woff2") format("woff2"), url("/fonts/Inter-Bold.ttf") format("truetype");',
    );
    expect(faces).toContain('src: url("/fonts/Inter-Regular.ttf") format("truetype");');
    const dir = mkdtempSync(join(tmpdir(), "fonts-"));
    writeFileSync(join(dir, "Inter-Bold.woff2"), "");
    expect([...siteWoff2(tokens.fonts, `${dir}/`)]).toEqual(["Inter-Bold.woff2"]);
  });
});

describe("installable web app (D-080)", () => {
  const base = { ...product, pwa: { ...product.pwa, enabled: true, shortName: null } };

  it("the manifest has everything Chrome needs to install, colours from the brand", () => {
    const m = renderManifest(base);
    expect(m.name).toBe(product.name);
    expect(m.short_name).toBe(product.name);
    expect(m.lang).toBe(product.locale.default);
    expect(m.start_url).toBe(PWA_START_URL);
    expect(m.start_url).toBe("/?source=pwa");
    expect(m.scope).toBe("/");
    expect(m.display).toBe("standalone");
    expect(m.theme_color).toBe(product.brand.tokens.colors.light.primary);
    expect(m.background_color).toBe(product.brand.tokens.colors.light.background);
    expect(m).not.toHaveProperty("prefer_related_applications");
    const sizes = m.icons.map((i) => `${i.sizes} ${i.purpose}`);
    expect(sizes).toEqual(["192x192 any", "512x512 any", "512x512 maskable"]);
    expect(renderManifest({ ...base, pwa: { ...base.pwa, shortName: "Fit" } }).short_name).toBe("Fit");
  });

  it("index.html carries the manifest, theme-color and Apple tags only when enabled", () => {
    const html = renderIndexHtml({ ...base, seo: undefined, name: 'A & "B"' });
    expect(html).toContain(`<html lang="${product.locale.default}">`);
    expect(html).toContain("<title>A &amp; &quot;B&quot;</title>");
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(html).toContain(`<meta name="theme-color" content="${product.brand.tokens.colors.light.primary}" />`);
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />');
    expect(html).toContain('<meta name="apple-mobile-web-app-capable" content="yes" />');
    // D-146: the first paint is the name (and icon) inside #root, replaced by React on mount.
    expect(html).toMatch(
      /<div id="root"><div id="splash" aria-busy="true"><img src="\/icons\/icon-192.png"[^>]*\/><span>A &amp; &quot;B&quot;<\/span><\/div><\/div>/,
    );
    expect(html).toContain(`background:${product.brand.tokens.colors.light.background}`);
    expect(html).toContain("prefers-reduced-motion");
    // D-127: link previews of the app shell show the name and tagline.
    // Without a domain (a product repo's own config may have one, D-151).
    // A product repo's config may set seo (D-171): these cases test the name and tagline fallback.
    const noDomain = { ...base, seo: undefined, domain: { app: null, site: null, anonymousHome: null } };
    const og = renderIndexHtml({ ...noDomain, name: "Fit", tagline: 'Latihan & "protein"' });
    expect(og).toContain('<meta name="description" content="Latihan &amp; &quot;protein&quot;" />');
    expect(og).toContain('<meta property="og:title" content="Fit" />');
    expect(og).toContain('<meta property="og:site_name" content="Fit" />');
    expect(og).toContain('<meta property="og:description" content="Latihan &amp; &quot;protein&quot;" />');
    expect(og).not.toContain("og:image");
    // D-171: a product's search title and description win over the name and tagline.
    const seo = renderIndexHtml({
      ...noDomain,
      name: "Fit",
      seo: { title: "Tryout & Latihan | Fit", description: "Latihan soal bareng Fit, lengkap dengan pembahasannya." },
    });
    expect(seo).toContain("<title>Tryout &amp; Latihan | Fit</title>");
    expect(seo).toContain('<meta property="og:title" content="Tryout &amp; Latihan | Fit" />');
    expect(seo).toContain(
      '<meta name="description" content="Latihan soal bareng Fit, lengkap dengan pembahasannya." />',
    );
    // D-151: with its own domain, the app shell shows the site's home card.
    const img = renderIndexHtml({ ...base, domain: { app: "fit.id", site: "fit.id", anonymousHome: null } });
    expect(img).toContain('<meta property="og:image" content="https://fit.id/og/home.png" />');
    expect(img).toContain('<meta name="twitter:card" content="summary_large_image" />');
    const off = renderIndexHtml({ ...base, pwa: { ...base.pwa, enabled: false } });
    expect(off).not.toContain("manifest");
    expect(off).not.toContain("apple-");
    expect(off).not.toContain("<img");
  });

  it("makes every size from one source; transparent sources get the background behind padded icons", () => {
    const src = { width: 512, height: 512, data: new Uint8Array(512 * 512 * 4) }; // fully transparent
    const icons = renderIcons(src, "#ffffff");
    const dims = Object.fromEntries(Object.entries(icons).map(([k, v]) => [k, `${v.width}x${v.height}`]));
    expect(dims).toEqual({
      [PWA_FILES.icon192]: "192x192",
      [PWA_FILES.icon512]: "512x512",
      [PWA_FILES.maskable]: "512x512",
      [PWA_FILES.appleTouch]: "180x180",
    });
    expect(fillFor(src, "#ffffff")).toEqual([255, 255, 255]);
    // Maskable and apple-touch are opaque (full-bleed); the "any" icons keep transparency.
    expect([...icons[PWA_FILES.maskable].data.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
    expect([...icons[PWA_FILES.appleTouch].data.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
    expect(icons[PWA_FILES.icon192].data[3]).toBe(0);
  });

  it("favicons (D-096): pwa.icon scaled to 16 and 32, or hand-made ones at exactly those sizes", () => {
    const blank = (n) => ({ width: n, height: n, data: new Uint8Array(n * n * 4).fill(200) });
    const scaled = renderFavicons(blank(512));
    expect([scaled[FAVICON_FILES.png16].width, scaled[FAVICON_FILES.png32].width]).toEqual([16, 32]);
    const own = { 16: blank(16), 32: blank(32) };
    expect(renderFavicons(null, own)[FAVICON_FILES.png32]).toBe(own[32]);
    expect(() => renderFavicons(null, { 16: blank(16), 32: blank(48) })).toThrow(/faviconPng\.32 must be 32x32/);
  });

  it("a .ico holds the PNGs and reads back pixel for pixel", () => {
    const imgs = [16, 32].map((n) => ({ width: n, height: n, data: new Uint8Array(n * n * 4).fill(n) }));
    const ico = encodeIco(imgs.map((img) => ({ size: img.width, bytes: encodePng(img) })));
    expect([
      ico.readUInt16LE(0),
      ico.readUInt16LE(2),
      ico.readUInt16LE(4),
      ico.readUInt8(6),
      ico.readUInt8(22),
    ]).toEqual([0, 1, 2, 16, 32]);
    const back = decodeIco(ico);
    expect(back.map((b) => b.width)).toEqual([16, 32]);
    expect(Buffer.from(back[1].data).equals(Buffer.from(imgs[1].data))).toBe(true);
    expect(() => decodeIco(Buffer.alloc(8))).toThrow(/not an .ico/);
  });

  it("index.html links the PNG and ICO favicons, installable or not", () => {
    for (const enabled of [true, false]) {
      const html = renderIndexHtml({ ...base, pwa: { ...base.pwa, enabled } });
      for (const tag of faviconTags()) expect(html).toContain(tag);
    }
  });

  it("this product's favicons are written for the app and the site (pnpm theme)", () => {
    for (const dir of ["../apps/app/public/", "../apps/site/public/"]) {
      const pub = new URL(dir, import.meta.url);
      expect(pngSize(readFileSync(new URL("favicon-16.png", pub)))).toEqual({ width: 16, height: 16 });
      expect(pngSize(readFileSync(new URL("favicon-32.png", pub)))).toEqual({ width: 32, height: 32 });
      expect(decodeIco(readFileSync(new URL("favicon.ico", pub))).map((i) => i.width)).toEqual([16, 32]);
    }
  });

  it("config: on by default, offered nowhere until the product picks a moment", () => {
    const { pwa: _drop, ...input } = product;
    const parsed = defineProduct({ ...input, brand: { ...input.brand } });
    expect(parsed.pwa).toEqual({
      enabled: true,
      icon: "assets/icon.png",
      maskableIcon: null,
      shortName: null,
      promptAfter: "never",
    });
    expect(() => defineProduct({ ...input, pwa: { promptAfter: "soon" } })).toThrow();
    expect(() => defineProduct({ ...input, pwa: { icon: "/abs/icon.svg" } })).toThrow();
  });

  it.skipIf(!product.pwa.enabled)("this product's generated files are there, at the stated sizes (pnpm theme)", () => {
    const pub = new URL("../apps/app/public/", import.meta.url);
    const manifest = JSON.parse(readFileSync(new URL("manifest.webmanifest", pub), "utf8"));
    expect(manifest).toEqual(renderManifest(product));
    for (const icon of manifest.icons) {
      const file = new URL(icon.src.slice(1), pub);
      expect(existsSync(file), icon.src).toBe(true);
      const { width, height } = pngSize(readFileSync(file));
      expect(`${width}x${height}`).toBe(icon.sizes);
    }
    expect(manifest.icons.some((i) => i.purpose === "maskable")).toBe(true);
    expect(pngSize(readFileSync(new URL("apple-touch-icon.png", pub)))).toEqual({ width: 180, height: 180 });
    const source = pngSize(readFileSync(new URL(`../apps/app/${product.pwa.icon}`, import.meta.url)));
    expect(source.width).toBe(source.height);
    expect(source.width).toBeGreaterThanOrEqual(512);
    expect(readFileSync(new URL("index.html", pub), "utf8")).toBe(renderIndexHtml(product));
  });

  describe("app headers (D-115)", () => {
    const off = { app: { permissions: { camera: false, microphone: false }, wasm: false } };
    const csp = (h) => h.match(/^ {2}Content-Security-Policy: (.*)$/m)[1];
    const perms = (h) => h.match(/^ {2}Permissions-Policy: (.*)$/m)[1];

    it("off by default: camera and microphone blocked, no wasm, no worker-src", () => {
      for (const h of [renderAppHeaders(off), renderAppHeaders({})]) {
        expect(perms(h)).toBe("camera=(), microphone=(), geolocation=(), payment=()");
        expect(csp(h)).toContain("script-src 'self' https://connect.facebook.net;");
        expect(csp(h)).not.toContain("wasm-unsafe-eval");
        expect(csp(h)).not.toContain("worker-src");
        expect(h).toContain("frame-ancestors 'none'");
        expect(h).toContain("X-Frame-Options: DENY");
      }
    });

    it("camera and microphone: allowed for the app's own origin only", () => {
      const cam = renderAppHeaders({ app: { ...off.app, permissions: { camera: true, microphone: false } } });
      expect(perms(cam)).toBe("camera=(self), microphone=(), geolocation=(), payment=()");
      const both = renderAppHeaders({ app: { ...off.app, permissions: { camera: true, microphone: true } } });
      expect(perms(both)).toBe("camera=(self), microphone=(self), geolocation=(), payment=()");
      expect(csp(cam)).toBe(csp(renderAppHeaders(off)));
    });

    it("wasm: wasm-unsafe-eval (never unsafe-eval) and worker-src; the rest of the CSP unchanged", () => {
      const on = csp(renderAppHeaders({ app: { ...off.app, wasm: true } }));
      expect(on).toContain("script-src 'self' 'wasm-unsafe-eval' https://connect.facebook.net;");
      expect(on).not.toMatch(/'unsafe-eval'/);
      expect(on.endsWith("; worker-src 'self' blob:")).toBe(true);
      const base = csp(renderAppHeaders(off));
      expect(on.replace(" 'wasm-unsafe-eval'", "").replace("; worker-src 'self' blob:", "")).toBe(base);
    });

    it("the checked-in _headers matches this repo's config", () => {
      expect(readFileSync(new URL("../apps/app/public/_headers", import.meta.url), "utf8")).toBe(
        renderAppHeaders(product),
      );
    });
  });

  describe("app links (D-120)", () => {
    const fp = Array.from({ length: 32 }, () => "AB").join(":");
    const native = {
      androidPackage: "id.example.app",
      iosBundleId: "id.example.app",
      androidCertSha256: [fp],
      iosTeamId: "ABCDE12345",
    };

    it("none without the ids, so links open the web; nothing in _headers", () => {
      expect(renderAppLinks({ native: { ...native, androidCertSha256: [], iosTeamId: null } })).toEqual({
        android: null,
        ios: null,
      });
      expect(renderAppLinks({})).toEqual({ android: null, ios: null });
      expect(renderAppHeaders({ native: { ...native, iosTeamId: null } })).not.toContain(APP_LINK_FILES.ios);
    });

    it("with the ids: Digital Asset Links and apple-app-site-association for /app/*, served as JSON", () => {
      const { android, ios } = renderAppLinks({ native });
      expect(android).toEqual([
        {
          relation: ["delegate_permission/common.handle_all_urls"],
          target: { namespace: "android_app", package_name: "id.example.app", sha256_cert_fingerprints: [fp] },
        },
      ]);
      expect(ios).toEqual({
        applinks: { details: [{ appIDs: ["ABCDE12345.id.example.app"], components: [{ "/": "/app/*" }] }] },
      });
      expect(renderAppHeaders({ native })).toContain(`/${APP_LINK_FILES.ios}\n  Content-Type: application/json`);
    });

    it("the template ships no link files", () => {
      const { android, ios } = renderAppLinks(product);
      expect(existsSync(`apps/app/public/${APP_LINK_FILES.android}`)).toBe(android !== null);
      expect(existsSync(`apps/app/public/${APP_LINK_FILES.ios}`)).toBe(ios !== null);
    });
  });
});
