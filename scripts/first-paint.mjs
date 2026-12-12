#!/usr/bin/env node
// Static first paints for public routes (D-156). Runs after `expo export` in the app's `build`:
// for each entry in apps/app/src/features/first-paint.ts it writes dist/<path>.html, a copy of the
// exported index.html (same scripts, CSS and head) whose #root holds the route's heading and intro
// instead of the D-146 splash. Workers static assets serve /<path> from <path>.html
// (html_handling "auto-trailing-slash"), query strings included; every other path still gets
// index.html through the single-page fallback. React replaces #root's children on its first render.
//
// Why: the screen an ad opens (lolostes' /cek-level) showed its <h1> only after the ~430 KB gzip
// entry bundle downloaded and ran, so Lighthouse mobile measured LCP ~4.1 s (score 82). With the
// heading in the HTML the largest paint happens on the first frame.
//
// Usage: node scripts/first-paint.mjs [distDir]   (default apps/app/dist)

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { escapeHtml } from "./gen-theme.mjs";

const SITE_FONTS = fileURLToPath(new URL("../apps/site/public/fonts/", import.meta.url));
const ROOT_SPLASH = /<div id="root"><div id="splash"[^>]*>[\s\S]*?<\/div><\/div>/g;
const PATH = /^\/[a-z0-9-]+(\/[a-z0-9-]+)*$/;

/** The served file for a route: "/cek-level" → "cek-level.html". */
export const firstPaintFile = (path) => `${path.slice(1)}.html`;

/**
 * The bundled faces ("Bricolage Grotesque_800") the entry's title and line use, read from the app's
 * compiled CSS (Tailwind's font classes), with their files from brand.tokens.fonts.
 */
export function facesFor(entry, css, product) {
  const files = new Map((product.brand.tokens.fonts ?? []).map((f) => [`${f.family}_${f.weight ?? 400}`, f.file]));
  // A class as the CSS writes it (rounded-[28px] → rounded-\[28px\]), then as a RegExp source.
  const cssName = (c) => c.replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
  const reSource = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const keys = new Set();
  for (const c of [entry.className?.title, entry.className?.body].join(" ").split(/\s+/).filter(Boolean)) {
    const m = css.match(new RegExp(`\\.${reSource(cssName(c))}\\{[^}]*?font-family:([^;}]+)`));
    const first = m?.[1]
      .split(",")[0]
      .trim()
      .replace(/^["']|["']$/g, "");
    if (first && files.has(first)) keys.add(first);
  }
  return [...keys].map((key) => ({ key, file: files.get(key) }));
}

/** Checks the product's list; throws with every problem at once so the build fails clearly. */
export function checkFirstPaints(entries, messages) {
  const problems = [];
  const seen = new Set();
  for (const e of entries) {
    if (!PATH.test(e.path ?? ""))
      problems.push(`${e.path}: a path is lowercase segments like "/cek-level" (not "/", which the Worker answers)`);
    if (seen.has(e.path)) problems.push(`${e.path}: listed twice`);
    seen.add(e.path);
    for (const key of [e.title, e.body].filter((k) => k !== undefined))
      if (typeof messages[key] !== "string") problems.push(`${e.path}: no message "${key}" in features/messages.ts`);
  }
  if (problems.length) throw new Error(`features/first-paint.ts:\n- ${problems.join("\n- ")}`);
}

/**
 * The #root markup and its style for one route. Defaults use :where() (no specificity), so the
 * product's Tailwind classes always win over them.
 */
export function renderFirstPaint(entry, messages, product, faces = []) {
  const { light, dark } = product.brand.tokens.colors;
  const cls = (k) => (entry.className?.[k] ? ` class="${escapeHtml(entry.className[k])}"` : "");
  const sys = 'system-ui,"Segoe UI",Roboto,sans-serif';
  const darkCss =
    product.brand.darkMode && dark
      ? `@media (prefers-color-scheme: dark){:where(#first-paint){background:${dark.background};color:${dark.foreground}}}`
      : "";
  // The page's background fills #root; the screen inside mirrors core's <Screen> (screenClasses:
  // max-w-lg, centred, px-5 py-8, gap-5) unless the product gives its own classes.
  const style =
    `<style id="first-paint-style">#first-paint{flex:1;display:flex;flex-direction:column}` +
    `:where(#first-paint){background:${light.background};color:${light.foreground};font:16px/1.5 ${sys}}` +
    `#first-paint>div,#first-paint>div>div{display:flex;flex-direction:column}` +
    `:where(#first-paint>div){box-sizing:border-box;width:100%;max-width:32rem;margin:0 auto;padding:32px 20px;gap:20px}` +
    `:where(#first-paint>div>div){gap:12px}` +
    // react-native-web's <Text> base: pre-wrap keeps a line's trailing space, so the heading measures
    // what the real one does. If the real heading were larger, Chrome would make it the LCP again.
    `#first-paint h1,#first-paint p{margin:0;white-space:pre-wrap;overflow-wrap:break-word}` +
    `:where(#first-paint h1){font:800 32px/1.2 ${sys}}${darkCss}${faces.map(fontFace).join("")}</style>`;
  const body = entry.body ? `<p${cls("body")}>${escapeHtml(messages[entry.body])}</p>` : "";
  const root =
    `<div id="root"><div id="first-paint" aria-busy="true"><div${cls("screen")}><div${cls("block")}>` +
    `<h1${cls("title")}>${escapeHtml(messages[entry.title])}</h1>${body}</div></div></div></div>`;
  return { style, root };
}

/**
 * The first paint's own faces, preloaded, with font-display: block. The heading then paints once, in
 * its real font, at the size the real heading will have. A fallback-font paint first would measure
 * smaller, and Chrome would take the real heading as a new, larger LCP when React renders it.
 * `urls`: served paths, the .woff2 first when the product ships one (D-155).
 */
const fontFace = (f) =>
  `@font-face{font-family:"${f.key}";src:${f.urls.map((u) => `url(${u}) format("${u.endsWith(".woff2") ? "woff2" : u.endsWith(".otf") ? "opentype" : "truetype"}")`).join(",")};font-display:block}`;
const preload = (f) =>
  `<link rel="preload" href="${f.urls[0]}" as="font" type="font/${f.urls[0].split(".").pop()}" crossorigin>`;

/** index.html with the route's first paint in place of the splash. */
export function firstPaintHtml(indexHtml, entry, messages, product, faces = []) {
  const found = indexHtml.match(ROOT_SPLASH) ?? [];
  if (found.length !== 1) throw new Error("index.html has no single D-146 splash in #root (run: pnpm theme)");
  const { style, root } = renderFirstPaint(entry, messages, product, faces);
  const html = faces.length ? indexHtml.replace("</head>", () => `${faces.map(preload).join("")}</head>`) : indexHtml;
  return html.replace(ROOT_SPLASH, () => `${style}\n    ${root}`);
}

/** Every route's file: { "cek-level.html": html }. Refuses a path that is a file already. */
export function buildFirstPaints({ indexHtml, entries, messages, product, exists = () => false, faces = () => [] }) {
  checkFirstPaints(entries, messages);
  const out = {};
  for (const e of entries) {
    const file = firstPaintFile(e.path);
    if (exists(file)) throw new Error(`features/first-paint.ts: ${e.path} would replace dist/${file}`);
    out[file] = firstPaintHtml(indexHtml, e, messages, product, faces(e));
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dist = process.argv[2] ?? fileURLToPath(new URL("../apps/app/dist/", import.meta.url));
  const { default: product } = await import("../product.config.ts");
  const { firstPaints } = await import("../apps/app/src/features/first-paint.ts");
  const { featureMessages } = await import("../apps/app/src/features/messages.ts");
  const indexHtml = readFileSync(join(dist, "index.html"), "utf8");
  const cssHref = indexHtml.match(/<link rel="stylesheet" href="\/([^"]+\.css)"/)?.[1];
  const css = cssHref ? readFileSync(join(dist, cssHref), "utf8") : "";
  // Exported font files: assets/**/<name>.<hash>.<ext>, as expo export names them.
  const exported = [];
  const walk = (dir) => {
    for (const d of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : [])
      d.isDirectory() ? walk(join(dir, d.name)) : exported.push(join(dir, d.name));
  };
  walk(join(dist, "assets"));
  const served = (abs) => `/${abs.slice(dist.length).replace(/^\/+/, "")}`;
  const faces = (entry) =>
    facesFor(entry, css, product).flatMap(({ key, file }) => {
      const [name, ext] = [file.replace(/\.[^.]+$/, ""), file.split(".").pop()];
      const ttf = exported.find((f) => new RegExp(`^${name}\\.[0-9a-f]{32}\\.${ext}$`).test(basename(f)));
      if (!ttf) return [];
      // The site's .woff2 (D-155), copied into the app's hashed files: a third of the bytes, cached
      // as immutable like the bundle (D-138), and served by the app even where /fonts is the site's.
      const woff2 = join(SITE_FONTS, `${name}.woff2`);
      const urls = [served(ttf)];
      if (existsSync(woff2)) {
        const bytes = readFileSync(woff2);
        const out = join(dist, "_expo/static/fonts", `${name}.${createHash("md5").update(bytes).digest("hex")}.woff2`);
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, bytes);
        urls.unshift(served(out));
      }
      return [{ key, urls }];
    });
  const files = buildFirstPaints({
    indexHtml,
    faces,
    entries: firstPaints,
    messages: featureMessages[product.locale.default],
    product,
    // A file from an earlier build of this script may stay; anything else at that path is refused.
    exists: (file) =>
      existsSync(join(dist, file)) && !readFileSync(join(dist, file), "utf8").includes('id="first-paint"'),
  });
  for (const [file, html] of Object.entries(files)) {
    mkdirSync(dirname(join(dist, file)), { recursive: true });
    writeFileSync(join(dist, file), html);
    console.log(`First paint: dist/${file}`);
  }
}
