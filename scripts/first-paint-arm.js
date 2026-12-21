// TEMPLATE-OWNED (D-173): picks a static first paint's experiment arm before anything paints.
// scripts/first-paint.mjs copies it to dist/first-paint-arm.<hash>.js (CSP script-src 'self') and
// loads it twice, both times parser-blocking: before #root ("pick"), and after the other arms'
// <template>s ("swap"). Plain ES2015, no build step, for old in-app browsers.
// - pick: reads (or makes, exactly as first-paint-tap.js and core/attribution.web.ts do) the
//   device's first touch, computes its arm with the rule in data-experiment (armFor in
//   @factory/core/experiments: FNV-1a of "<name>:<anonId>" mod 100 against the weights, and `when`
//   on the touch's tags), leaves it on window.__fpArm (null = not in the experiment) and sets
//   <html data-fp-arm>, which hides the control arm's first paint while another arm is due;
// - swap: puts that arm's first paint in #root in place of the control's.
(() => {
  const s = document.currentScript;
  const step = s && s.getAttribute("data-step");
  const html = document.documentElement;
  if (step === "swap") {
    const shown = html.getAttribute("data-fp-arm");
    const tpl = shown && document.querySelector(`template[data-fp-arm="${shown}"]`);
    const root = document.getElementById("root");
    if (!tpl || !root) return;
    while (root.firstChild) root.removeChild(root.firstChild);
    root.appendChild(document.importNode(tpl.content, true));
    return;
  }
  let rule = null;
  try {
    rule = JSON.parse(s.getAttribute("data-experiment") || "null");
  } catch (_e) {}
  if (!rule) return;
  const arms = Object.keys(rule.variants);
  const ID = /^[A-Za-z0-9_-]{16,64}$/;
  const MAX = { utm_source: 100, utm_medium: 100, utm_campaign: 200, utm_content: 200, fbclid: 500 };
  function newId() {
    if (crypto.randomUUID) return crypto.randomUUID().replace(/-/g, "");
    const a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return Array.prototype.map.call(a, (x) => (x + 256).toString(16).slice(1)).join("");
  }
  // Same as touch() in first-paint-tap.js.
  function touch() {
    let t = null;
    try {
      t = JSON.parse(localStorage.getItem("factory.touch") || "null");
    } catch (_e) {}
    if (t && ID.test(t.anonId) && typeof t.firstSeenAt === "number") return t;
    const q = new URLSearchParams(location.search);
    if (q.get("hx")) return null;
    const aid = q.get("aid") || "";
    const fst = Number(q.get("fst"));
    const now = Date.now();
    const handed = ID.test(aid);
    t = {
      anonId: handed ? aid : newId(),
      firstSeenAt: handed && Math.floor(fst) === fst && fst > 0 && fst <= now ? fst : now,
      landingPath: location.pathname.slice(0, 300),
    };
    for (const k in MAX) {
      // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters, as core does
      const v = (q.get(k) || "").replace(/[\u0000-\u001f\u007f]/g, "").trim();
      if (v && v.length <= MAX[k]) t[k] = v;
    }
    try {
      localStorage.setItem("factory.touch", JSON.stringify(t));
    } catch (_e) {}
    return t;
  }
  function fnv1a(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }
  function armOf(t) {
    if (!t || !t.anonId) return null;
    const when = rule.when || {};
    for (const f of ["utm_medium", "utm_source"]) if (when[f] && when[f].indexOf(t[f] || "") < 0) return null;
    const bucket = fnv1a(`${rule.name}:${t.anonId}`) % 100;
    let edge = 0;
    for (const a of arms) {
      edge += rule.variants[a];
      if (bucket < edge) return a;
    }
    return arms[arms.length - 1];
  }
  let arm = null;
  try {
    arm = armOf(touch());
  } catch (_e) {}
  window.__fpArm = arm;
  html.setAttribute("data-fp-arm", arm || arms[0]);
})();
