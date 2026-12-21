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
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { escapeHtml } from "./gen-theme.mjs";

const APP_FONTS = fileURLToPath(new URL("../apps/app/assets/fonts/", import.meta.url));
const SITE_FONTS = fileURLToPath(new URL("../apps/site/public/fonts/", import.meta.url));
const ROOT_SPLASH = /<div id="root"><div id="splash"[^>]*>[\s\S]*?<\/div><\/div>/g;
const PATH = /^\/[a-z0-9-]+(\/[a-z0-9-]+)*$/;

/** The button's script (D-165): scripts/first-paint-tap.js, copied as a file (CSP script-src 'self'). */
export const TAP_SCRIPT = readFileSync(new URL("./first-paint-tap.js", import.meta.url), "utf8");
export const tapScriptFile = () =>
  `first-paint-tap.${createHash("sha256").update(TAP_SCRIPT).digest("hex").slice(0, 12)}.js`;

/** The arm picker (D-173): scripts/first-paint-arm.js, copied as a file like the tap script. */
export const ARM_SCRIPT = readFileSync(new URL("./first-paint-arm.js", import.meta.url), "utf8");
export const armScriptFile = () =>
  `first-paint-arm.${createHash("sha256").update(ARM_SCRIPT).digest("hex").slice(0, 12)}.js`;
const tapTag = () => `<script src="/${tapScriptFile()}" defer></script>`;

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
  for (const c of [entry.className?.title, entry.className?.body, entry.tag?.className?.tag]
    .join(" ")
    .split(/\s+/)
    .filter(Boolean)) {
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
    // D-173: one entry per experiment arm may share a path; arm groups are checked below.
    if (seen.has(e.path) && !e.arm) problems.push(`${e.path}: listed twice`);
    seen.add(e.path);
    if (e.arm !== undefined || e.experiment !== undefined) {
      const x = e.experiment;
      if (!x || !/^[a-z][a-z0-9_]{1,30}$/.test(x.name ?? "") || typeof x.variants !== "object")
        problems.push(`${e.path}: an arm entry needs experiment { name, variants }`);
      else if (!(e.arm in x.variants)) problems.push(`${e.path}: arm "${e.arm}" is not one of experiment.variants`);
      else if (Object.values(x.variants).reduce((a, b) => a + b, 0) !== 100)
        problems.push(`${e.path}: experiment.variants weights sum to 100`);
    }
    for (const key of [
      e.title,
      e.body,
      e.cta?.label,
      e.tag?.before,
      e.tag?.flip?.from,
      e.tag?.flip?.to,
      e.tag?.mark,
    ].filter((k) => k !== undefined))
      if (typeof messages[key] !== "string") problems.push(`${e.path}: no message "${key}" in features/messages.ts`);
    for (const k of [e.cta?.prompt, e.cta?.clickwrapText, ...(e.cta?.choices ?? []).map((c) => c.label)])
      if (k !== undefined && typeof messages[k] !== "string")
        problems.push(`${e.path}: no message "${k}" in features/messages.ts`);
    if (e.cta?.choices?.some((c) => c.image && !/^[a-z0-9_/-]+\.(webp|png|jpe?g|avif)$/i.test(c.image.asset ?? "")))
      problems.push(`${e.path}: cta.choices[].image.asset is a file under apps/app/assets`);
    if (e.cta?.choices && !e.cta.choices.every((c) => /^[a-z0-9_-]{1,16}$/.test(c.value ?? "")))
      problems.push(`${e.path}: cta.choices[].value is up to 16 of a-z 0-9 _ -`);
    if (e.cta?.choices && !/^[a-z][a-z0-9_]{0,15}$/.test(e.cta.param ?? ""))
      problems.push(`${e.path}: cta.param (the query name the choices set) is a short lowercase name`);
    if (e.cta?.busyNote !== undefined && typeof messages[e.cta.busyNote] !== "string")
      problems.push(`${e.path}: no message "${e.cta.busyNote}" in features/messages.ts`);
    if (e.cta?.beacon?.touch && !/^[a-z0-9_-]{1,16}$/.test(e.cta.beacon.touch.detailPrefix ?? ""))
      problems.push(`${e.path}: cta.beacon.touch.detailPrefix is up to 16 of a-z 0-9 _ -`);
    if (e.cta?.beacon && !/^\/api\/[a-z0-9/_-]+$/.test(e.cta.beacon.url ?? ""))
      problems.push(`${e.path}: cta.beacon.url is one of this app's own /api/ paths`);
    if (e.image && !/^[a-z0-9_/-]+\.(webp|png|jpe?g|avif)$/i.test(e.image.asset ?? ""))
      problems.push(`${e.path}: image.asset is a file under apps/app/assets, like "lanyard/hero.webp"`);
  }
  for (const group of Object.values(groupByPath(entries))) {
    if (group.length < 2 && !group[0].arm) continue;
    const path = group[0].path;
    const x = JSON.stringify(group[0].experiment ?? null);
    if (group.some((e) => !e.arm)) problems.push(`${path}: every entry of a path with arms has an arm`);
    if (group.some((e) => JSON.stringify(e.experiment ?? null) !== x))
      problems.push(`${path}: its arm entries share one experiment`);
    if (new Set(group.map((e) => e.arm)).size !== group.length) problems.push(`${path}: an arm is listed twice`);
    const control = Object.keys(group[0].experiment?.variants ?? {})[0];
    if (control && !group.some((e) => e.arm === control))
      problems.push(`${path}: the first variant ("${control}") needs an entry: visitors outside the experiment see it`);
  }
  if (problems.length) throw new Error(`features/first-paint.ts:\n- ${problems.join("\n- ")}`);
}

/** { path: entries }, in list order. */
function groupByPath(entries) {
  const out = {};
  for (const e of entries) {
    out[e.path] = out[e.path] ?? [];
    out[e.path].push(e);
  }
  return out;
}

/**
 * The #root markup and its style for one route. Defaults use :where() (no specificity), so the
 * product's Tailwind classes always win over them.
 */
export function renderFirstPaint(entry, messages, product, faces = [], extras = {}) {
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
  const body =
    (entry.body ? `<p${cls("body")}>${escapeHtml(messages[entry.body])}</p>` : "") + tagHtml(entry, messages);
  const root =
    `<div id="root"><div id="first-paint"${attr("data-arm", entry.arm)}${cls("page")} aria-busy="true"><div${cls("screen")}><div${cls("block")}>` +
    `<h1${cls("title")}>${escapeHtml(messages[entry.title])}</h1>${body}</div>${imageHtml(entry, extras)}</div>` +
    `${ctaHtml(entry, messages, product, extras)}</div></div>`;
  const extra = (entry.cta || entry.image ? EXTRA_CSS : "") + (entry.tag ? TAG_CSS : "");
  return { style: extra ? style.replace("</style>", `${extra}</style>`) : style, root };
}

// D-165: a button that looks like a button before the app's CSS, its pressed state (a small spinner
// beside the label, outside the flow so nothing moves; one gentle press), and links. Reduced motion:
// no press, the spinner stands still.
/** D-171: the tag line. The words read as one ("#2027JadiPNS"); the flip's old word is hidden from readers. */
function tagHtml(entry, messages) {
  const t = entry.tag;
  if (!t) return "";
  const m = (k) => (k ? escapeHtml(messages[k]) : "");
  const flip = t.flip
    ? `<span class="fp-flip"><span class="fp-old" aria-hidden="true">${m(t.flip.from)}</span><span class="fp-new">${m(t.flip.to)}</span></span>`
    : "";
  const mark = t.mark
    ? `<span class="fp-mark${t.className?.markText ? ` ${escapeHtml(t.className.markText)}` : ""}"><span class="fp-mark-bg${t.className?.mark ? ` ${escapeHtml(t.className.mark)}` : ""}" aria-hidden="true"></span>${m(t.mark)}</span>`
    : "";
  return `<p id="first-paint-tag"${attr("class", t.className?.tag)}>${m(t.before)}${flip}${mark}</p>`;
}

// D-171: split-flap (the old word turns away 0.1–0.45 s, the new one turns in 0.45–0.8 s), then the
// highlighter sweeps left to right (0.75–1.05 s). Transforms only: nothing reflows.
const TAG_CSS =
  "#first-paint-tag .fp-flip{display:inline-grid;perspective:300px;vertical-align:bottom}" +
  "#first-paint-tag .fp-flip>span{grid-area:1/1;backface-visibility:hidden;transform-origin:50% 55%}" +
  "#first-paint-tag .fp-old{animation:fp-out .35s ease-in .1s both}" +
  "#first-paint-tag .fp-new{animation:fp-in .35s ease-out .45s both}" +
  "#first-paint-tag .fp-mark{position:relative;display:inline-block;z-index:0;padding:0 .15em;animation:fp-ink .3s ease-out .75s both}" +
  "#first-paint-tag .fp-mark-bg{position:absolute;inset:.1em 0;z-index:-1;border-radius:.2em;transform-origin:0 50%;animation:fp-sweep .3s ease-out .75s both}" +
  "@keyframes fp-out{from{transform:rotateX(0)}to{transform:rotateX(90deg);visibility:hidden}}" +
  "@keyframes fp-in{from{transform:rotateX(-90deg)}to{transform:rotateX(0)}}" +
  "@keyframes fp-sweep{from{transform:scaleX(0)}to{transform:scaleX(1)}}" +
  // The marked word keeps the line's colour until the highlighter is behind it (markText after).
  "@keyframes fp-ink{from{color:inherit}}" +
  "@media (prefers-reduced-motion:reduce){#first-paint-tag .fp-old{animation:none;visibility:hidden}#first-paint-tag .fp-new,#first-paint-tag .fp-mark-bg,#first-paint-tag .fp-mark{animation:none}}";

const EXTRA_CSS =
  "#first-paint button{display:flex;flex-direction:column;border:0;margin:0;font:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}" +
  ":where(#first-paint button){font-weight:700}" +
  "#first-paint button>span{position:relative}" +
  '#first-paint button[aria-busy="true"]{opacity:.85;animation:fp-press .4s ease-out 1}' +
  '#first-paint button[aria-busy="true"]>span::before{content:"";position:absolute;left:-24px;top:50%;width:14px;height:14px;margin-top:-9px;' +
  "border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:fp-spin .9s linear infinite}" +
  "@keyframes fp-spin{to{transform:rotate(360deg)}}@keyframes fp-press{50%{transform:scale(.97)}}" +
  "@media (prefers-reduced-motion:reduce){#first-paint button,#first-paint button>span::before{animation:none}}" +
  "#first-paint a{color:inherit;text-decoration:underline}" +
  // D-168: choices are links that look like buttons, pressed under the finger.
  '#first-paint-cta[role="group"]{flex-direction:row}:where(#first-paint a[data-choice]){font-weight:700}' +
  "#first-paint a[data-choice]{display:flex;flex-direction:column;flex:1 1 0;text-decoration:none;-webkit-tap-highlight-color:transparent;transition:transform .08s ease-out}" +
  '#first-paint a[data-choice]:active,#first-paint a[data-choice][aria-busy="true"]{transform:scale(.96)}' +
  '#first-paint a[data-choice][aria-busy="true"]{opacity:.85}' +
  "#first-paint a[data-choice]>span{display:flex;flex-direction:column}" +
  "@media (prefers-reduced-motion:reduce){#first-paint a[data-choice]{transition:none}}";

const attr = (name, value) => (value ? ` ${name}="${escapeHtml(value)}"` : "");

/** The photo (D-165): an area that takes the space, a frame inside it, the image covering the frame. */
function imageHtml(entry, { assetUrl = (a) => `/assets/assets/${a}` } = {}) {
  const img = entry.image;
  if (!img) return "";
  const pos = img.position ? `;object-position:${img.position}` : "";
  return (
    `<div${attr("class", img.className?.area)} style="position:relative"><div id="first-paint-photo"${attr("class", img.className?.box)} style="overflow:hidden">` +
    `<img src="${escapeHtml(assetUrl(img.asset))}" alt="" fetchpriority="high" decoding="async" style="display:block;width:100%;height:100%;object-fit:cover${pos}"></div></div>`
  );
}

/**
 * The main button (D-165) and, with `clickwrap`, core's consent line under it with both links
 * (the same words and documents as core's ClickwrapLine).
 */
function ctaHtml(entry, messages, product, { core = {}, legal = {}, assetUrl = (a) => `/assets/assets/${a}` } = {}) {
  const cta = entry.cta;
  if (!cta) return "";
  const c = cta.className ?? {};
  let note = "";
  const clickwrapText = cta.clickwrapText ? messages[cta.clickwrapText] : core["consent.clickwrap"];
  if (cta.clickwrap && clickwrapText) {
    const link = (href, key) =>
      `<a href="${escapeHtml(href ?? "#")}" target="_blank" rel="noopener">${escapeHtml(core[key] ?? "")}</a>`;
    const html = clickwrapText
      .replaceAll("{name}", product.name)
      .split(/(\{terms\}|\{privacy\})/)
      .map((p) =>
        p === "{terms}"
          ? link(legal.terms, "consent.clickwrapTerms")
          : p === "{privacy}"
            ? link(legal.privacy, "consent.clickwrapPrivacy")
            : escapeHtml(p),
      )
      .join("");
    note = html;
  }
  const noteHtml = note || cta.busyNote ? `<p id="first-paint-note"${attr("class", c.note)}>${note}</p>` : "";
  const data =
    `${attr("data-tap", entry.path)}${attr("data-busy", core["common.loading"])}` +
    `${attr("data-busy-note", cta.busyNote ? messages[cta.busyNote] : "")}` +
    `${attr("data-beacon", cta.beacon?.url)}${attr("data-beacon-body", cta.beacon ? JSON.stringify(cta.beacon.body ?? {}) : "")}` +
    `${attr("data-touch-body", cta.beacon?.touch ? JSON.stringify(cta.beacon.touch.body ?? {}) : "")}` +
    `${attr("data-touch-prefix", cta.beacon?.touch?.detailPrefix)}`;
  const prompt = cta.prompt ? `<p${attr("class", c.prompt)}>${escapeHtml(messages[cta.prompt])}</p>` : "";
  if (cta.choices)
    return (
      `<div${attr("class", c.footer)}>${prompt}<div id="first-paint-cta" role="group"${attr("class", c.choices)}${data}>` +
      cta.choices
        .map((ch) => {
          const open = `<a id="first-paint-choice-${ch.value}" data-choice="${ch.value}" href="${escapeHtml(`${entry.path}?${cta.param}=${ch.value}`)}"`;
          // D-173: a choice may look different (an outline "no" beside a filled "yes").
          const text = `<span${attr("class", ch.className?.text ?? c.text)}>${escapeHtml(messages[ch.label])}</span>`;
          const button = ch.className?.button ?? c.button;
          if (!ch.image) return `${open}${attr("class", button)}>${text}</a>`;
          // With a photo: the photo and the button under it are one link (the whole column picks).
          const pos = ch.image.position ? `;object-position:${ch.image.position}` : "";
          // D-169: an optional mark on the photo (a ring, a chip) so it reads as something to pick.
          const mark = c.mark ? `<span${attr("class", c.mark)} aria-hidden="true"></span>` : "";
          return (
            `${open}${attr("class", c.choice)}><span${attr("class", c.photo)} style="position:relative;overflow:hidden">` +
            `<img src="${escapeHtml(assetUrl(ch.image.asset))}" alt="" decoding="async" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover${pos}">${mark}</span>` +
            `<span${attr("class", button)}>${text}</span></a>`
          );
        })
        .join("") +
      `</div>${noteHtml}</div><script src="/${tapScriptFile()}" defer></script>`
    );
  return (
    `<div${attr("class", c.footer)}>${prompt}<button id="first-paint-cta" type="button"${attr("class", c.button)}` +
    `${attr("data-tap", entry.path)}${attr("data-busy", core["common.loading"])}` +
    `${attr("data-busy-note", cta.busyNote ? messages[cta.busyNote] : "")}` +
    `${attr("data-beacon", cta.beacon?.url)}${attr("data-beacon-body", cta.beacon ? JSON.stringify(cta.beacon.body ?? {}) : "")}` +
    `${attr("data-touch-body", cta.beacon?.touch ? JSON.stringify(cta.beacon.touch.body ?? {}) : "")}` +
    `${attr("data-touch-prefix", cta.beacon?.touch?.detailPrefix)}>` +
    `<span${attr("class", c.text)}>${escapeHtml(messages[cta.label])}</span></button>${noteHtml}</div>` +
    `<script src="/${tapScriptFile()}" defer></script>`
  );
}

/**
 * The first paint's own faces, inlined as data: URIs (CSP font-src allows data:), font-display: block.
 * The heading then paints in the first frame, in its real font, at the size the real one will have.
 * Two ways it went wrong before (D-157):
 * - a fallback-font paint measures smaller, so Chrome took React's heading as a new, larger LCP;
 * - a preloaded URL raced the bundle: when React replaced #root before the font arrived, the static
 *   heading was never painted at all, and React's heading became the LCP (~4.3 s on half the runs).
 * `bytes`: the product's .woff2 when it ships one (D-155), else the bundled .ttf/.otf.
 */
const FORMAT = { woff2: "woff2", ttf: "truetype", otf: "opentype" };
const fontFace = (f) =>
  `@font-face{font-family:"${f.key}";src:url(data:font/${f.ext};base64,${f.bytes.toString("base64")}) format("${FORMAT[f.ext]}");font-display:block}`;

/** index.html with the route's first paint in place of the splash. */
export function firstPaintHtml(indexHtml, entry, messages, product, faces = [], extras = {}) {
  const found = indexHtml.match(ROOT_SPLASH) ?? [];
  if (found.length !== 1) throw new Error("index.html has no single D-146 splash in #root (run: pnpm theme)");
  const { style, root } = renderFirstPaint(entry, messages, product, faces, extras);
  return indexHtml.replace(ROOT_SPLASH, () => `${style}\n    ${root}`);
}

/**
 * index.html with one first paint per experiment arm (D-173). The control arm (the experiment's
 * first variant, which visitors outside the experiment get) is in #root, so the page works with no
 * script; the others wait in <template>s. first-paint-arm.js runs before #root (it picks the arm and
 * hides the control's paint when another is due) and after the templates (it swaps that arm in), so
 * the control never shows to a visitor in another arm. The tap script comes once, after the swap.
 */
export function firstPaintArmsHtml(indexHtml, group, messages, product, faces = [], extras = {}) {
  const found = indexHtml.match(ROOT_SPLASH) ?? [];
  if (found.length !== 1) throw new Error("index.html has no single D-146 splash in #root (run: pnpm theme)");
  const rule = group[0].experiment;
  const arms = Object.keys(rule.variants);
  const control = arms[0];
  const ordered = [...group].sort((a, b) => (a.arm === control ? -1 : b.arm === control ? 1 : 0));
  const renders = ordered.map((e) => ({ arm: e.arm, ...renderFirstPaint(e, messages, product, faces, extras) }));
  let style = renders[0].style;
  for (const css of [EXTRA_CSS, TAG_CSS])
    if (!style.includes(css) && renders.some((r) => r.style.includes(css)))
      style = style.replace("</style>", `${css}</style>`);
  const hide = arms
    .slice(1)
    .map((a) => `html[data-fp-arm="${a}"] #first-paint[data-arm="${control}"]{visibility:hidden}`)
    .join("");
  style = style.replace("</style>", `${hide}</style>`);
  const strip = (root) => root.replace(tapTag(), "");
  const inner = (root) =>
    strip(root)
      .replace(/^<div id="root">/, "")
      .replace(/<\/div>$/, "");
  const ruleJson = JSON.stringify({
    name: rule.name,
    variants: rule.variants,
    ...(rule.when ? { when: rule.when } : {}),
  });
  const templates = renders
    .slice(1)
    .map((r) => `<template data-fp-arm="${r.arm}">${inner(r.root)}</template>`)
    .join("");
  const markup =
    `<script src="/${armScriptFile()}" data-step="pick"${attr("data-experiment", ruleJson)}></script>` +
    `${strip(renders[0].root)}${templates}<script src="/${armScriptFile()}" data-step="swap"></script>` +
    (group.some((e) => e.cta) ? tapTag() : "");
  return indexHtml.replace(ROOT_SPLASH, () => `${style}\n    ${markup}`);
}

/** Every route's file: { "cek-level.html": html }. Refuses a path that is a file already. */
export function buildFirstPaints({
  indexHtml,
  entries,
  messages,
  product,
  exists = () => false,
  faces = () => [],
  extras = {},
}) {
  checkFirstPaints(entries, messages);
  const out = {};
  for (const group of Object.values(groupByPath(entries))) {
    const e = group[0];
    const file = firstPaintFile(e.path);
    if (exists(file)) throw new Error(`features/first-paint.ts: ${e.path} would replace dist/${file}`);
    if (!e.arm) {
      out[file] = firstPaintHtml(indexHtml, e, messages, product, faces(e), extras);
      continue;
    }
    // Every arm's faces, once.
    const all = new Map(group.flatMap((g) => faces(g)).map((f) => [f.key, f]));
    out[file] = firstPaintArmsHtml(indexHtml, group, messages, product, [...all.values()], extras);
    out[armScriptFile()] = ARM_SCRIPT;
  }
  // The button's script, once for every route that has one (D-165).
  if (entries.some((e) => e.cta)) out[tapScriptFile()] = TAP_SCRIPT;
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
  const faces = (entry) =>
    facesFor(entry, css, product).flatMap(({ key, file }) => {
      const name = file.replace(/\.[^.]+$/, "");
      // The site's .woff2 (D-155): a third of the bytes of the .ttf the app bundles.
      const woff2 = join(SITE_FONTS, `${name}.woff2`);
      const src = existsSync(woff2) ? woff2 : join(APP_FONTS, file);
      if (!existsSync(src)) return [];
      return [{ key, ext: src.split(".").pop(), bytes: readFileSync(src) }];
    });
  const locale = product.locale.default;
  // Literal paths: a template-string import makes Vite (the tests) inject a helper above the shebang.
  const core =
    locale === "en"
      ? (await import("../apps/app/src/core/i18n/en.ts")).en
      : (await import("../apps/app/src/core/i18n/id.ts")).id;
  // Where core's consent line links (core/auth/legal-links.ts, D-074): own domain, factory.json, local.
  const registry = JSON.parse(readFileSync(new URL("../factory.json", import.meta.url), "utf8"));
  const site =
    (product.domain?.site ? `https://${product.domain.site}` : null) ??
    registry.products?.find((p) => p.slug === product.slug)?.urls?.site ??
    "http://localhost:4321";
  // The exported photo's hashed URL (assets/assets/<dir>/<name>.<hash>.<ext>); a missing one fails the build.
  const assetUrl = (asset) => {
    const dir = dirname(asset) === "." ? "" : dirname(asset);
    const base = asset.split("/").pop();
    const [name, ext] = [base.replace(/\.[^.]+$/, ""), base.split(".").pop()];
    const folder = join(dist, "assets", "assets", dir);
    const hit =
      existsSync(folder) &&
      readdirSync(folder).find((f) => f === base || new RegExp(`^${name}\\.[0-9a-f]+\\.${ext}$`).test(f));
    if (!hit)
      throw new Error(`features/first-paint.ts: image ${asset} is not in the export (is it imported by the app?)`);
    return `/assets/assets/${dir ? `${dir}/` : ""}${hit}`;
  };
  const files = buildFirstPaints({
    indexHtml,
    faces,
    extras: { core, legal: { terms: `${site}/syarat/`, privacy: `${site}/privasi/` }, assetUrl },
    entries: firstPaints,
    messages: featureMessages[product.locale.default],
    product,
    // A file from an earlier build of this script may stay; anything else at that path is refused.
    exists: (file) =>
      file.endsWith(".html") &&
      existsSync(join(dist, file)) &&
      !readFileSync(join(dist, file), "utf8").includes('id="first-paint"'),
  });
  for (const [file, html] of Object.entries(files)) {
    mkdirSync(dirname(join(dist, file)), { recursive: true });
    writeFileSync(join(dist, file), html);
    console.log(`First paint: dist/${file}`);
  }
}
