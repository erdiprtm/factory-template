// TEMPLATE-OWNED (D-165): the script of a static first paint's main button. scripts/first-paint.mjs
// copies it to dist/first-paint-tap.<hash>.js (CSP script-src 'self', no inline scripts); it runs
// deferred, before the app's bundle. Plain ES2015, no build step, for old in-app browsers. On the first tap it:
// - leaves the tap on window for the app (core/first-paint-tap.web.ts takes it when the screen renders);
// - shows the pressed state: the busy line (data-busy-note) in place of the line under the button,
//   or core's "Memuat…" on the button; CSS adds the spinner;
// - with data-beacon, sends one event first-party right away, so a tap followed by leaving still
//   counts. It carries the device's first touch, made exactly as core/attribution.web.ts makes it
//   (resolveTouch in @factory/core/attribution/touch) and stored where the app reads it, so the app
//   later keeps the same anonId and ad tags;
// - with data-touch-body, reports each kind of touch on the static page once (D-166).
(() => {
  const b = document.getElementById("first-paint-cta");
  if (!b) return;
  // D-171: this page's first paint was on screen (its one-time animations have played).
  window.__firstPaintSeen = b.getAttribute("data-tap");
  const ID = /^[A-Za-z0-9_-]{16,64}$/;
  const MAX = { utm_source: 100, utm_medium: 100, utm_campaign: 200, utm_content: 200, fbclid: 500 };

  function newId() {
    if (crypto.randomUUID) return crypto.randomUUID().replace(/-/g, "");
    const a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return Array.prototype.map.call(a, (x) => (x + 256).toString(16).slice(1)).join("");
  }

  // The stored touch wins (first touch). Otherwise the anonId handed over from the site (aid, fst)
  // or a new one, with this URL's tags. null for sign-in's in-app escape link (hx, D-121): the app
  // adopts the touch that link carries, so nothing is written or sent here.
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

  function send(body) {
    const url = b.getAttribute("data-beacon");
    if (!url) return;
    const t = touch();
    if (!t) return;
    body.anonId = t.anonId;
    body.utm_source = t.utm_source;
    body.utm_campaign = t.utm_campaign;
    body.utm_content = t.utm_content;
    // D-173: the experiment arm first-paint-arm.js picked, when this device is in one.
    if (window.__fpArm) body.arm = window.__fpArm;
    const data = JSON.stringify(body);
    if (navigator.sendBeacon?.(url, new Blob([data], { type: "text/plain" }))) return;
    fetch(url, { method: "POST", body: data, keepalive: true, headers: { "content-type": "text/plain" } }).catch(
      () => {},
    );
  }

  // With choices (D-168) #first-paint-cta is a group of real links (a[data-choice]): each works with
  // no script at all (it opens the screen with ?<param>=<value>). Here they also carry this page's
  // own query (ad tags), and a tap stays on the page for the app to take over, like the button.
  const choices = b.querySelectorAll ? b.querySelectorAll("a[data-choice]") : [];
  for (let i = 0; i < choices.length; i++) {
    try {
      const u = new URL(choices[i].getAttribute("href"), location.href);
      const q = new URLSearchParams(location.search);
      q.forEach((v, k) => {
        if (!u.searchParams.has(k)) u.searchParams.set(k, v);
      });
      choices[i].setAttribute("href", u.pathname + u.search);
    } catch (_e) {}
  }
  function target(el) {
    if (!choices.length) return b;
    const c = el && el.closest ? el.closest("a[data-choice]") : null;
    return c && b.contains(c) ? c : null;
  }

  function press(el) {
    if (window.__firstPaintTap) return;
    const choice = el.getAttribute("data-choice");
    window.__firstPaintTap = { id: b.getAttribute("data-tap"), at: Date.now() };
    if (choice) window.__firstPaintTap.choice = choice;
    el.setAttribute("aria-busy", "true");
    const note = document.getElementById("first-paint-note");
    const busyNote = b.getAttribute("data-busy-note");
    if (busyNote && note) {
      note.style.minHeight = `${note.offsetHeight}px`;
      note.textContent = busyNote;
    } else if (!choice) {
      const label = b.getAttribute("data-busy");
      if (label && b.firstChild) b.firstChild.textContent = label;
    }
    try {
      const body = JSON.parse(b.getAttribute("data-beacon-body") || "{}");
      if (choice) body.detail = body.detail ? `${body.detail}-${choice}` : choice;
      send(body);
    } catch (_e) {}
    // A choice whose app never comes (10 s): follow the link after all.
    if (choice)
      setTimeout(() => {
        if (document.getElementById("first-paint")) location.href = el.getAttribute("href");
      }, 10000);
  }
  b.addEventListener("click", (e) => {
    const el = target(e.target);
    if (!el) return;
    if (choices.length) e.preventDefault();
    press(el);
  });
  // A touch that starts and ends on the button (or the same choice) presses at touchend (D-167):
  // Facebook's in-app browser on Android often never sends the click after a touch. The click that
  // may follow is cancelled. A tap is up to 20 px within 2 s, or up to 40 px within 1 s (D-170),
  // measured on the screen (screenX/Y): in-app browsers can shift the page under a still finger
  // (their bar hides or shows), which moves clientX/Y. More is a drag and presses nothing.
  let down = null;
  function pt(t) {
    return {
      x: t.clientX,
      y: t.clientY,
      sx: Number.isFinite(t.screenX) ? t.screenX : t.clientX,
      sy: Number.isFinite(t.screenY) ? t.screenY : t.clientY,
    };
  }
  b.addEventListener(
    "touchstart",
    (e) => {
      const p = e.touches.length === 1 ? e.touches[0] : null;
      const el = p ? target(e.target) : null;
      down = el ? Object.assign(pt(p), { at: e.timeStamp, el }) : null;
    },
    { passive: true },
  );
  // Why a touch on the button or a choice pressed nothing (D-169), once per reason, with the same
  // beacon as the touch kinds below: "<prefix>-<what>-rej-moved-<20|40|80|160>", "-rej-long-<s>",
  // "-rej-off", or "-cancel" when the browser took the touch (a scroll, the in-app browser's sheet).
  const rejected = {};
  function reject(el, why) {
    const detail = `${b.getAttribute("data-touch-prefix") || "touch"}-${what(el)}-${why}`;
    if (rejected[detail] || !b.getAttribute("data-touch-body")) return;
    rejected[detail] = true;
    try {
      const body = JSON.parse(b.getAttribute("data-touch-body"));
      body.detail = detail;
      send(body);
    } catch (_e) {}
  }
  b.addEventListener("touchcancel", () => {
    if (down) reject(down.el, "cancel");
    down = null;
  });
  b.addEventListener(
    "touchend",
    (e) => {
      const d = down;
      down = null;
      const p = e.changedTouches[0];
      if (!d || !p) return;
      const q = pt(p);
      const moved = Math.hypot(q.sx - d.sx, q.sy - d.sy);
      const held = e.timeStamp - d.at || 0;
      const under = document.elementFromPoint(q.x, q.y);
      const on = !!under && d.el.contains(under);
      if (!on || !((moved <= 20 && held <= 2000) || (moved <= 40 && held <= 1000))) {
        if (moved > 20) return reject(d.el, `rej-moved-${moved > 160 ? 160 : moved > 80 ? 80 : moved > 40 ? 40 : 20}`);
        if (held > 2000) return reject(d.el, `rej-long-${Math.min(9, Math.round(held / 1000))}`);
        return reject(d.el, "rej-off");
      }
      if (e.cancelable) e.preventDefault();
      press(d.el);
    },
    { passive: false },
  );

  // With data-touch-body: each kind of touch on this static page, once (D-166): what was touched
  // (cta = this button, link, photo, other) and how (tap, up = finger lifted, click, scroll, key; up
  // and click since D-167), as detail
  // "<data-touch-prefix>-<what>-<how>". It stops once the app has replaced the page.
  const touchBody = b.getAttribute("data-touch-body");
  if (!touchBody) return;
  const seen = {};
  const kinds = {
    pointerdown: "tap",
    touchstart: "tap",
    touchend: "up",
    click: "click",
    wheel: "scroll",
    scroll: "scroll",
    keydown: "key",
  };
  function what(el) {
    if (!el || !el.closest) return "other";
    const c = el.closest("a[data-choice]");
    if (c) return c.getAttribute("data-choice");
    if (el.closest("#first-paint-cta")) return "cta";
    if (el.closest("a")) return "link";
    if (el.closest("#first-paint img, #first-paint-photo")) return "photo";
    return "other";
  }
  function onTouch(e) {
    if (!document.getElementById("first-paint")) {
      for (const k in kinds) window.removeEventListener(k, onTouch, true);
      return;
    }
    const detail = `${b.getAttribute("data-touch-prefix") || "touch"}-${what(e.target)}-${kinds[e.type]}`;
    if (seen[detail]) return;
    seen[detail] = true;
    try {
      const body = JSON.parse(touchBody);
      body.detail = detail;
      send(body);
    } catch (_e) {}
  }
  for (const k in kinds) window.addEventListener(k, onTouch, { capture: true, passive: true });
})();
