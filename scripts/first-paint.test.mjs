import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { firstPaints } from "../apps/app/src/features/first-paint.ts";
import { featureMessages } from "../apps/app/src/features/messages.ts";
import product from "../product.config.ts";
import {
  buildFirstPaints,
  checkFirstPaints,
  facesFor,
  firstPaintFile,
  firstPaintHtml,
  TAP_SCRIPT,
  tapScriptFile,
} from "./first-paint.mjs";
import { renderIndexHtml } from "./gen-theme.mjs";

// D-156: static first paints for public routes. Built from the template's own index.html and a
// stand-in message catalog, so it holds in every product repo whatever its list says.
const scripts = '<script src="/_expo/static/js/web/entry-abc.js" defer></script>';
const indexHtml = renderIndexHtml(product).replace("</body>", `${scripts}\n</body>`);
const messages = { "x.title": 'Cek <Peluang> & "Lolos"', "x.body": "8 soal, 5 menit.", "x.cta": "Mulai →" };
const entry = {
  path: "/cek-level",
  title: "x.title",
  body: "x.body",
  className: { screen: "max-w-lg px-5", block: "rounded-[28px] bg-primary p-6", title: "text-4xl font-heading-800" },
};

describe("first paint (D-156)", () => {
  it("puts the route's heading and line in #root, in place of the splash", () => {
    const html = firstPaintHtml(indexHtml, entry, messages, product);
    expect(html).toContain(
      '<div id="root"><div id="first-paint" aria-busy="true"><div class="max-w-lg px-5"><div class="rounded-[28px] bg-primary p-6">' +
        '<h1 class="text-4xl font-heading-800">Cek &lt;Peluang&gt; &amp; &quot;Lolos&quot;</h1><p>8 soal, 5 menit.</p></div></div></div></div>',
    );
    expect(html).not.toContain('id="splash"');
    // Everything else is the exported page: head, CSS, scripts.
    expect(html).toContain(scripts);
    expect(html.split('<style id="first-paint-style">')[0]).toBe(indexHtml.split('<div id="root">')[0]);
    // Defaults carry no specificity, so the product's Tailwind classes win.
    expect(html).toContain(":where(#first-paint){");
    expect(html).toContain(`background:${product.brand.tokens.colors.light.background}`);
  });

  it("without classes or a line: a bare heading", () => {
    const html = firstPaintHtml(indexHtml, { path: "/scan", title: "x.title" }, messages, product);
    expect(html).toContain('<div id="first-paint" aria-busy="true"><div><div><h1>');
    expect(html).not.toContain("<p>");
  });

  it("the heading's bundled font is inlined and blocks, so it paints in the first frame at its real size", () => {
    const fonts = {
      brand: {
        tokens: {
          fonts: [
            { family: "Heading", weight: 800, file: "Heading-XB.ttf" },
            { family: "Body", weight: 400, file: "Body.ttf" },
          ],
        },
      },
    };
    const css =
      ".rounded-\\[28px\\]{border-radius:28px}.font-heading-800{font-family:Heading_800,system-ui,sans-serif}" +
      '.font-other{font-family:"Not Bundled_400",system-ui}';
    const used = { className: { title: "rounded-[28px] font-heading-800 font-other", body: "text-lg" } };
    expect(facesFor(used, css, fonts)).toEqual([{ key: "Heading_800", file: "Heading-XB.ttf" }]);
    expect(facesFor({ title: "x" }, css, fonts)).toEqual([]);

    // Inlined, never a URL: a URL raced the bundle, and when React won the static heading was never
    // painted (D-157). Nothing in the head waits for it.
    const face = { key: "Heading_800", ext: "woff2", bytes: Buffer.from("wOF2 bytes") };
    const html = firstPaintHtml(indexHtml, entry, messages, product, [face]);
    expect(html).toContain(
      `@font-face{font-family:"Heading_800";src:url(data:font/woff2;base64,${Buffer.from("wOF2 bytes").toString("base64")}) format("woff2");font-display:block}`,
    );
    expect(html).not.toContain('rel="preload" href="/_expo/static/fonts');
    expect(html.split("</head>")[0]).toBe(indexHtml.split("</head>")[0]);
    const ttf = firstPaintHtml(indexHtml, entry, messages, product, [{ ...face, ext: "ttf" }]);
    expect(ttf).toContain("url(data:font/ttf;base64,");
    expect(ttf).toContain('format("truetype")');
    // Like react-native-web's <Text>: a line's trailing space counts, as in the real heading.
    expect(html).toContain("white-space:pre-wrap");
    expect(firstPaintHtml(indexHtml, entry, messages, product)).not.toContain("@font-face");
  });

  it("a photo and a main button that works before the bundle (D-165)", () => {
    const withCta = {
      ...entry,
      className: { ...entry.className, page: "bg-primary" },
      image: {
        asset: "lanyard/hero.webp",
        position: "50% 20%",
        className: { area: "flex-1", box: "absolute inset-0" },
      },
      cta: {
        label: "x.cta",
        clickwrap: true,
        className: { footer: "bg-card", button: "rounded-full", text: "font-sans-700", note: "text-center" },
      },
    };
    const core = {
      "common.loading": "Memuat…",
      "consent.clickwrap": "Dengan lanjut, kamu setuju {terms} & {privacy} {name}.",
      "consent.clickwrapTerms": "Syarat",
      "consent.clickwrapPrivacy": "Privasi",
    };
    const html = firstPaintHtml(indexHtml, withCta, messages, product, [], {
      core,
      legal: { terms: "https://x.test/syarat/", privacy: "https://x.test/privasi/" },
      assetUrl: (a) => `/assets/assets/${a.replace(".webp", ".abc123.webp")}`,
    });
    expect(html).toContain('<div id="first-paint" class="bg-primary" aria-busy="true">');
    expect(html).toContain('<img src="/assets/assets/lanyard/hero.abc123.webp" alt="" fetchpriority="high"');
    expect(html).toContain("object-position:50% 20%");
    expect(html).toContain(
      '<button id="first-paint-cta" type="button" class="rounded-full" data-tap="/cek-level" data-busy="Memuat…"><span class="font-sans-700">Mulai →</span></button>',
    );
    expect(html).toContain(
      `<p class="text-center">Dengan lanjut, kamu setuju <a href="https://x.test/syarat/" target="_blank" rel="noopener">Syarat</a> &amp; <a href="https://x.test/privasi/" target="_blank" rel="noopener">Privasi</a> ${product.name}.</p>`,
    );
    // The script is a file (CSP script-src 'self'), deferred, before the bundle in document order.
    const tag = `<script src="/${tapScriptFile()}" defer></script>`;
    expect(html.indexOf(tag)).toBeGreaterThan(html.indexOf("first-paint-cta"));
    expect(html.indexOf(tag)).toBeLessThan(html.indexOf(scripts));
    expect(html.split("</head>")[0]).toBe(indexHtml.split("</head>")[0]);
    const built = buildFirstPaints({ indexHtml, entries: [withCta], messages, product });
    expect(built[tapScriptFile()]).toBe(TAP_SCRIPT);
    expect(Object.keys(buildFirstPaints({ indexHtml, entries: [entry], messages, product }))).toEqual([
      "cek-level.html",
    ]);
  });

  it("the button's script marks the first tap for the app and shows the busy label", () => {
    const attrs = { "data-tap": "/cek-level", "data-busy": "Memuat…" };
    let onClick = () => {};
    const button = {
      firstChild: { textContent: "Mulai" },
      getAttribute: (k) => attrs[k] ?? null,
      setAttribute: (k, v) => {
        attrs[k] = v;
      },
      addEventListener: (_type, fn) => {
        onClick = fn;
      },
    };
    const win = {};
    new Function("document", "window", TAP_SCRIPT)({ getElementById: () => button }, win);
    onClick();
    const first = win.__firstPaintTap;
    onClick();
    expect(first).toMatchObject({ id: "/cek-level" });
    expect(win.__firstPaintTap).toBe(first);
    expect(attrs["aria-busy"]).toBe("true");
    expect(button.firstChild.textContent).toBe("Memuat…");
  });

  it("serves /<path> from <path>.html", () => {
    expect(firstPaintFile("/cek-level")).toBe("cek-level.html");
    expect(firstPaintFile("/a/b")).toBe("a/b.html");
  });

  it("refuses bad entries, all problems at once", () => {
    const bad = [
      { path: "/", title: "x.title" },
      { path: "/Cek", title: "x.title" },
      { path: "/ok", title: "missing.key" },
      { path: "/ok", title: "x.title", body: "nope" },
      { path: "/img", title: "x.title", image: { asset: "../secret.txt" }, cta: { label: "no.cta" } },
    ];
    let error = "";
    try {
      checkFirstPaints(bad, messages);
    } catch (e) {
      error = String(e);
    }
    expect(error).toContain("- /: a path is lowercase segments");
    expect(error).toContain("- /Cek: a path is lowercase segments");
    expect(error).toContain('- /ok: no message "missing.key"');
    expect(error).toContain("- /ok: listed twice");
    expect(error).toContain('- /ok: no message "nope"');
    expect(error).toContain('- /img: no message "no.cta"');
    expect(error).toContain("- /img: image.asset is a file under apps/app/assets");
    expect(() => checkFirstPaints([entry], messages)).not.toThrow();
  });

  it("refuses to replace a real file, and an index.html without the splash", () => {
    expect(() =>
      buildFirstPaints({ indexHtml, entries: [entry], messages, product, exists: (f) => f === "cek-level.html" }),
    ).toThrow(/would replace dist\/cek-level.html/);
    expect(() => firstPaintHtml('<html><div id="root"></div></html>', entry, messages, product)).toThrow(/splash/);
  });

  it("the repo's own list is valid against its messages and index.html", () => {
    const built = buildFirstPaints({
      indexHtml: readFileSync(new URL("../apps/app/public/index.html", import.meta.url), "utf8"),
      entries: firstPaints,
      messages: featureMessages[product.locale.default],
      product,
    });
    expect(Object.keys(built)).toEqual(firstPaints.map((e) => firstPaintFile(e.path)));
  });
});
