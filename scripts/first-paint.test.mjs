import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { firstPaints } from "../apps/app/src/features/first-paint.ts";
import { featureMessages } from "../apps/app/src/features/messages.ts";
import { isAnonId, parseTouch, resolveTouch } from "../packages/core/src/attribution/touch.ts";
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
      `<p id="first-paint-note" class="text-center">Dengan lanjut, kamu setuju <a href="https://x.test/syarat/" target="_blank" rel="noopener">Syarat</a> &amp; <a href="https://x.test/privasi/" target="_blank" rel="noopener">Privasi</a> ${product.name}.</p>`,
    );
    // D-171: a tag line under the body: a flip (old word hidden from readers) and a highlighter.
    const tagged = firstPaintHtml(
      indexHtml,
      {
        ...entry,
        tag: {
          before: "x.title",
          flip: { from: "x.body", to: "x.cta" },
          mark: "x.title",
          className: { tag: "text-lg", mark: "bg-accent", markText: "text-foreground" },
        },
      },
      messages,
      product,
      [],
    );
    expect(tagged).toContain(
      '<p id="first-paint-tag" class="text-lg">Cek &lt;Peluang&gt; &amp; &quot;Lolos&quot;<span class="fp-flip"><span class="fp-old" aria-hidden="true">8 soal, 5 menit.</span><span class="fp-new">Mulai →</span></span><span class="fp-mark text-foreground"><span class="fp-mark-bg bg-accent" aria-hidden="true"></span>',
    );
    expect(tagged).toContain("@keyframes fp-in");
    expect(tagged).toContain("@media (prefers-reduced-motion:reduce){#first-paint-tag .fp-old");
    expect(() => checkFirstPaints([{ ...entry, tag: { mark: "x.nope" } }], messages)).toThrow('no message "x.nope"');
    // Choices (D-168): one real link per choice, the prompt above, the product's own consent words.
    const picks = firstPaintHtml(
      indexHtml,
      {
        ...withCta,
        cta: {
          ...withCta.cta,
          label: undefined,
          prompt: "x.title",
          promptNote: "x.note",
          param: "k",
          clickwrapText: "x.pick",
          choices: [
            { value: "cowok", label: "x.title" },
            { value: "cewek", label: "x.title", image: { asset: "lanyard/f.webp", position: "50% 20%" } },
          ],
          className: {
            ...withCta.cta.className,
            choices: "flex-row gap-3",
            prompt: "text-lg",
            promptNote: "text-xs",
            choice: "gap-2",
            photo: "flex-1",
            mark: "ring",
          },
        },
      },
      { ...messages, "x.pick": "Dengan memilih, kamu setuju {terms} & {privacy}", "x.note": "1 menit · kartu" },
      product,
      [],
      { core, legal: { terms: "https://x.test/syarat/", privacy: "https://x.test/privasi/" } },
    );
    expect(picks).toContain('<div id="first-paint-cta" role="group" class="flex-row gap-3" data-tap="/cek-level"');
    expect(picks).toContain(
      '<a id="first-paint-choice-cowok" data-choice="cowok" href="/cek-level?k=cowok" class="rounded-full">',
    );
    expect(picks).toContain('<p class="text-lg">');
    // D-172: the small line right under the prompt, before the choices.
    expect(picks).toMatch(
      /<p class="text-lg">[^<]*<\/p><p class="text-xs">1 menit · kartu<\/p><div id="first-paint-cta"/,
    );
    expect(() => checkFirstPaints([{ ...withCta, cta: { ...withCta.cta, promptNote: "x.gone" } }], messages)).toThrow(
      'no message "x.gone"',
    );
    expect(picks).toContain('Dengan memilih, kamu setuju <a href="https://x.test/syarat/"');
    expect(picks).not.toContain("<button");
    // A choice with a photo: the photo and its button are one link.
    expect(picks).toContain(
      '<a id="first-paint-choice-cewek" data-choice="cewek" href="/cek-level?k=cewek" class="gap-2"><span class="flex-1" style="position:relative;overflow:hidden"><img src="/assets/assets/lanyard/f.webp"',
    );
    expect(picks).toContain(
      'object-position:50% 20%"><span class="ring" aria-hidden="true"></span></span><span class="rounded-full">',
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

  // Runs the button's script against a fake page; returns what it did.
  function runTap({ href = "https://x.test/cek-level", stored = null, attrs = {}, note = true } = {}) {
    const a = { "data-tap": "/cek-level", "data-busy": "Memuat…", ...attrs };
    const on = new Map();
    const inside = {};
    let under = inside;
    const button = {
      contains: (el) => el === inside,
      firstChild: { textContent: "Mulai" },
      getAttribute: (k) => a[k] ?? null,
      setAttribute: (k, v) => {
        a[k] = v;
      },
      addEventListener: (type, fn) => on.set(type, fn),
    };
    const noteEl = { textContent: "Dengan lanjut…", offsetHeight: 40, style: {} };
    const store = new Map(stored ? [["factory.touch", JSON.stringify(stored)]] : []);
    const beacons = [];
    const listeners = new Map();
    const page = { replaced: false };
    const win = {
      addEventListener: (k, fn) => listeners.set(k, fn),
      removeEventListener: (k) => listeners.delete(k),
    };
    const url = new URL(href);
    new Function("document", "window", "localStorage", "location", "navigator", "crypto", "fetch", TAP_SCRIPT)(
      {
        elementFromPoint: () => under,
        getElementById: (id) =>
          id === "first-paint-cta" ? button : id === "first-paint" ? (page.replaced ? null : {}) : note ? noteEl : null,
      },
      win,
      { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
      { search: url.search, pathname: url.pathname },
      { sendBeacon: (u, blob) => beacons.push({ u, blob }) > 0 },
      crypto,
      () => Promise.resolve(),
    );
    const fire = (type, closest = () => null) => listeners.get(type)?.({ type, target: { closest } });
    // A finger on the button: down at (0,0), up at (dx,0); `off` lifts it somewhere else.
    const touchTap = ({ dx = 0, off = false } = {}) => {
      on.get("touchstart")?.({ touches: [{ clientX: 0, clientY: 0 }] });
      under = off ? {} : inside;
      const up = { cancelable: true, defaultPrevented: false, changedTouches: [{ clientX: dx, clientY: 0 }] };
      up.preventDefault = () => {
        up.defaultPrevented = true;
      };
      on.get("touchend")?.(up);
      return up.defaultPrevented;
    };
    return {
      tap: () => on.get("click")?.({ target: button, preventDefault: () => {} }),
      touchTap,
      fire,
      listeners,
      page,
      win,
      attrs: a,
      button,
      noteEl,
      store,
      beacons,
    };
  }
  const bodies = async (beacons) =>
    Promise.all(beacons.map(async (x) => ({ u: x.u, ...JSON.parse(await x.blob.text()) })));

  it("the button's script marks the first tap for the app and shows it pressed", () => {
    const plain = runTap({ note: false });
    plain.tap();
    const first = plain.win.__firstPaintTap;
    plain.tap();
    expect(first).toMatchObject({ id: "/cek-level" });
    expect(plain.win.__firstPaintTap).toBe(first);
    expect(plain.attrs["aria-busy"]).toBe("true");
    expect(plain.button.firstChild.textContent).toBe("Memuat…");
    expect(plain.beacons).toEqual([]);
    // With a busy line: the label stays, the line under it changes and keeps its height.
    const story = runTap({ attrs: { "data-busy-note": "Lolo lagi nyiapin kartumu…" } });
    story.tap();
    expect(story.button.firstChild.textContent).toBe("Mulai");
    expect(story.noteEl.textContent).toBe("Lolo lagi nyiapin kartumu…");
    expect(story.noteEl.style.minHeight).toBe("40px");
  });

  it("a touch that ends on the button presses it at touchend, without the click (D-167)", () => {
    const dragged = runTap();
    expect(dragged.touchTap({ dx: 60 })).toBe(false); // up to 40 px within 1 s is still a tap (D-170)
    expect(dragged.touchTap({ off: true })).toBe(false);
    expect(dragged.win.__firstPaintTap).toBeUndefined();
    const t = runTap();
    expect(t.touchTap()).toBe(true); // the click that may follow is cancelled
    expect(t.win.__firstPaintTap).toMatchObject({ id: "/cek-level" });
    expect(t.attrs["aria-busy"]).toBe("true");
  });

  it("choices: real links with the page's query; a tap stays for the app with its choice (D-168)", async () => {
    const attrs = {
      "data-tap": "/cek-level",
      "data-beacon": "/api/x/event",
      "data-beacon-body": '{"event":"gas","detail":"static"}',
      "data-touch-body": '{"event":"step"}',
      "data-touch-prefix": "touch-s",
    };
    const link = (value) => {
      const a = { href: `/cek-level?k=${value}`, "data-choice": value };
      return {
        getAttribute: (k) => a[k] ?? null,
        setAttribute: (k, v) => {
          a[k] = v;
        },
        contains: (el) => el === self[value],
        attrs: a,
      };
    };
    const self = {};
    self.cowok = link("cowok");
    self.cewek = link("cewek");
    for (const v of ["cowok", "cewek"]) self[v].closest = (q) => (q === "a[data-choice]" ? self[v] : null);
    const on = new Map();
    const group = {
      getAttribute: (k) => attrs[k] ?? null,
      setAttribute: () => {},
      addEventListener: (type, fn) => on.set(type, fn),
      querySelectorAll: () => [self.cowok, self.cewek],
      contains: (el) => el === self.cowok || el === self.cewek,
    };
    const beacons = [];
    const win = { addEventListener: () => {}, removeEventListener: () => {} };
    const url = new URL("https://x.test/cek-level?utm_source=meta&utm_content=ad5&k=zzz");
    new Function(
      "document",
      "window",
      "localStorage",
      "location",
      "navigator",
      "crypto",
      "fetch",
      "setTimeout",
      TAP_SCRIPT,
    )(
      {
        getElementById: (id) => (id === "first-paint-cta" ? group : id === "first-paint" ? {} : null),
        elementFromPoint: () => self.cewek,
      },
      win,
      { getItem: () => null, setItem: () => {} },
      { search: url.search, pathname: url.pathname, href: url.href },
      { sendBeacon: (u, blob) => beacons.push({ u, blob }) > 0 },
      crypto,
      () => Promise.resolve(),
      () => 0,
    );
    // The page's tags ride along; the link's own choice wins over a stale one in the URL.
    expect(self.cowok.attrs.href).toBe("/cek-level?k=cowok&utm_source=meta&utm_content=ad5");
    expect(win.__firstPaintSeen).toBe("/cek-level"); // D-171
    // A swipe and a touch the browser took press nothing and say why, once each (D-169).
    on.get("touchstart")({ touches: [{ clientX: 0, clientY: 0 }], target: self.cewek, timeStamp: 1 });
    on.get("touchend")({ changedTouches: [{ clientX: 0, clientY: 100 }], timeStamp: 50 });
    on.get("touchstart")({ touches: [{ clientX: 0, clientY: 0 }], target: self.cowok, timeStamp: 60 });
    on.get("touchcancel")({});
    on.get("touchstart")({ touches: [{ clientX: 0, clientY: 0 }], target: self.cewek, timeStamp: 70 });
    on.get("touchend")({ changedTouches: [{ clientX: 0, clientY: 120 }], timeStamp: 80 });
    expect(win.__firstPaintTap).toBeUndefined();
    const why = await bodies(beacons.splice(0));
    expect(why.map((b) => b.detail)).toEqual(["touch-s-cewek-rej-moved-80", "touch-s-cowok-cancel"]);
    // The page shifted 100 px under a still finger (an in-app browser's bar): still a tap (D-170).
    on.get("touchstart")({
      touches: [{ clientX: 0, clientY: 300, screenX: 0, screenY: 400 }],
      target: self.cewek,
      timeStamp: 90,
    });
    on.get("touchend")({
      changedTouches: [{ clientX: 0, clientY: 200, screenX: 0, screenY: 400 }],
      timeStamp: 150,
      cancelable: true,
      preventDefault: () => {},
    });
    expect(win.__firstPaintTap).toMatchObject({ choice: "cewek" });
    delete win.__firstPaintTap;
    delete self.cewek.attrs["aria-busy"];
    beacons.splice(0);
    let prevented = false;
    on.get("touchstart")({ touches: [{ clientX: 0, clientY: 0 }], target: self.cewek, timeStamp: 1 });
    on.get("touchend")({
      changedTouches: [{ clientX: 2, clientY: 0 }],
      timeStamp: 90,
      cancelable: true,
      preventDefault: () => {
        prevented = true;
      },
    });
    expect(prevented).toBe(true);
    expect(win.__firstPaintTap).toMatchObject({ id: "/cek-level", choice: "cewek" });
    expect(self.cewek.attrs["aria-busy"]).toBe("true");
    const [sent] = await bodies(beacons);
    expect(sent).toMatchObject({ event: "gas", detail: "static-cewek", utm_content: "ad5" });
  });

  it("reports each kind of touch on the static page once, until the app replaces it (D-166)", async () => {
    const attrs = {
      "data-beacon": "/api/x/event",
      "data-beacon-body": '{"event":"gas"}',
      "data-touch-body": '{"event":"step"}',
      "data-touch-prefix": "touch-s",
    };
    const t = runTap({ href: "https://x.test/cek-level?utm_content=ad4", attrs });
    // closest(): matches when the selector list names this element's selector.
    const on = (sel) => (q) => (q.split(",").some((x) => x.trim() === sel) ? {} : null);
    t.fire("scroll");
    t.fire("touchstart", on("#first-paint-cta"));
    t.fire("pointerdown", on("#first-paint-cta")); // the same tap: one event
    t.fire("touchend", on("#first-paint-cta"));
    t.fire("pointerdown", on("#first-paint img"));
    t.fire("pointerdown", on("a"));
    t.page.replaced = true;
    t.fire("pointerdown"); // the app's page now: nothing, and the listeners go
    const got = await bodies(t.beacons);
    expect(got.map((b) => `${b.event}:${b.detail}`)).toEqual([
      "step:touch-s-other-scroll",
      "step:touch-s-cta-tap",
      "step:touch-s-cta-up",
      "step:touch-s-photo-tap",
      "step:touch-s-link-tap",
    ]);
    expect(new Set(got.map((b) => b.anonId)).size).toBe(1);
    expect(got[0].utm_content).toBe("ad4");
    expect(t.listeners.size).toBe(0);
    // Without data-touch-body: no listeners at all.
    expect(runTap({ attrs: { "data-beacon": "/api/x/event" } }).listeners.size).toBe(0);
  });

  it("the tap's beacon carries the first touch core would make, stored for the app", async () => {
    const attrs = { "data-beacon": "/api/x/event", "data-beacon-body": '{"event":"gas","detail":"static"}' };
    const href =
      "https://x.test/cek-level?utm_source=facebook&utm_medium=paid&utm_campaign=w1&utm_content=ad4&fbclid=Iw_Ab";
    const fresh = runTap({ href, attrs });
    fresh.tap();
    fresh.tap();
    const stored = JSON.parse(fresh.store.get("factory.touch"));
    const { anonId, firstSeenAt, ...rest } = stored;
    const core = resolveTouch(null, href);
    expect(rest).toEqual({ ...core, anonId: undefined, firstSeenAt: undefined, ...rest });
    expect(Object.keys(stored).sort()).toEqual(Object.keys(core).sort());
    for (const k of ["landingPath", "utm_source", "utm_medium", "utm_campaign", "utm_content", "fbclid"])
      expect(stored[k]).toBe(core[k]);
    expect(isAnonId(anonId)).toBe(true);
    expect(parseTouch(fresh.store.get("factory.touch"))).toEqual(stored);
    expect(await bodies(fresh.beacons)).toEqual([
      {
        u: "/api/x/event",
        event: "gas",
        detail: "static",
        anonId,
        utm_source: "facebook",
        utm_campaign: "w1",
        utm_content: "ad4",
      },
    ]);
    // A device that has a touch keeps it: same anonId, its own ad tags, nothing rewritten.
    const old = { anonId: "a".repeat(32), firstSeenAt: 1, utm_content: "first" };
    const back = runTap({ href, attrs, stored: old });
    back.tap();
    expect(JSON.parse(back.store.get("factory.touch"))).toEqual(old);
    expect((await bodies(back.beacons))[0]).toMatchObject({ anonId: old.anonId, utm_content: "first" });
    // Handed over from the site (aid, fst), as resolveTouch adopts it.
    const handed = runTap({ href: `${href}&aid=${"b".repeat(32)}&fst=5`, attrs });
    handed.tap();
    expect(JSON.parse(handed.store.get("factory.touch"))).toMatchObject({ anonId: "b".repeat(32), firstSeenAt: 5 });
    // Sign-in's in-app escape link (D-121): the app adopts its touch, so nothing here.
    const viaEscape = runTap({ href: `${href}&hx=1`, attrs });
    viaEscape.tap();
    expect(viaEscape.beacons).toEqual([]);
    expect(viaEscape.store.size).toBe(0);
    expect(viaEscape.win.__firstPaintTap).toBeTruthy();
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
      {
        path: "/b",
        title: "x.title",
        cta: { label: "x.cta", busyNote: "no.busy", beacon: { url: "https://evil.test/x" } },
      },
      {
        path: "/t",
        title: "x.title",
        cta: { label: "x.cta", beacon: { url: "/api/x", touch: { detailPrefix: "Bad Prefix" } } },
      },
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
    expect(error).toContain('- /b: no message "no.busy"');
    expect(error).toContain("- /b: cta.beacon.url is one of this app's own /api/ paths");
    expect(error).toContain("- /t: cta.beacon.touch.detailPrefix is up to 16 of a-z 0-9 _ -");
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
    // Plus the button's script when an entry has a button (D-165).
    expect(Object.keys(built)).toEqual([
      ...firstPaints.map((e) => firstPaintFile(e.path)),
      ...(firstPaints.some((e) => e.cta) ? [tapScriptFile()] : []),
    ]);
  });
});
