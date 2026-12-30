# Status

Progress log, newest entry on top.

---

## 2026-12-30: a passing fault at Mayar is tried again inside the buyer's one tap (D-180)

- `startCheckout` tries a 401, 5xx or missing answer again 1, 4 and 11 s after the tap (at most 20 s in total), on one payment, and first looks for a checkout whose answer was lost. /admin shows how often the provider refused and when it worked. Tested with a fake Mayar only.

## 2026-12-26: test runs stay out of the dashboard (D-179)

- /admin's visitors, conversion and "Sumber pengunjung" leave out anything tagged `qa-…` (utm_campaign or utm_content), so test runs on a live site no longer show as an ad.

## 2026-12-25: a second tap reopens the open checkout (D-178)

- The same buyer tapping pay again within the hour gets their open checkout back, not a new one the provider may refuse as a duplicate.
- A provider that refuses for now answers `provider_busy` with a wait; core's plan cards retry once by themselves. A failed checkout keeps the provider's reason, shown in /admin.

## 2026-12-24: A site visit counts only once the page is seen (D-177)

- The site's page view, its first-party visit row and the consent ask's "shown" wait for `document.visibilityState` "visible". An in-app browser's hidden preload of an ad's destination is no visit; a preload that is opened later carries `step` 1 (`VISIT_LOADED_HIDDEN`).

## 2026-12-23: A plan can end no earlier than a date: `accessUntil` (D-176)

- A payment grants until the later of the plan's months and `accessUntil` (e.g. the exam's last day). Optional; plans without it are unchanged.

## 2026-12-22: Consent "card" ask; where each choice was made (D-175)
- `siteAskMode: "card"` + optional `consent.image`: a floating card (picture, bold title, body + policy link, two equal 50 px buttons), slides up after 1.5 s or the first scroll, gets out of a `[data-consent-clear]` CTA's way; the app banner draws the same card (`consentBannerArt` slot). Consent events carry `step` = `CONSENT_WHERE` (bar 1, flow 2, banner 3); /admin's "Izin iklan" card splits the latest choices by where.

## 2026-12-22: Meta InitiateCheckout through CAPI; test visits never reach Meta (D-174)
- `metaCheckout(eventId, planId)` (Pixel + CAPI, one event id, server's plan price); `/api/meta/lead` takes `event: "checkout_start"`; `metaLead` returns whether it went; purchases send `order_id`; first-touch `utm_content` "qa-…" loads no Pixel (site and app) and sends no CAPI event (`isQaContent`).

## 2026-12-21: A static first paint per A/B arm, picked before it paints (D-173)
- `arm` + `experiment` on first-paint entries; `scripts/first-paint-arm.js`; `armFor` in `@factory/core/experiments`; `firstPaintArm()` in core/first-paint-tap; the arm on the static page's beacons.

## 2026-12-21: gen-theme test holds in a product that sets `seo` (D-171 fix)
- The name and tagline fallback cases pass `seo: undefined`, so a product's own search title doesn't fail them.

## 2026-12-21: App search title and description; first paint flip tag (D-171)
- `product.seo` sets the app's <title> and description; first paint `tag` draws a split-flap + highlighter line under the body.

## 2026-12-20: The static page measures a touch on the screen (D-170)
- In-app browsers can shift the page under a still finger; a press is ≤20 px in 2 s or ≤40 px in 1 s on the screen.

## 2026-12-20: The static page says why a touch pressed nothing; choice photos can carry a mark (D-169)
- `touch-s-<what>-rej-moved-N / rej-long-N / rej-off / cancel`, and `cta.className.mark`.

## 2026-12-20: First paint choices as real links (D-168)
- `cta.choices` + `cta.param`: one `<a href>` per answer that works with no script; the script carries the ad tags and hands the pick to the app (`takeFirstPaintPick`). A choice may have a photo; photo and button are one link.

## 2026-12-20: The first paint's button presses at touchend (D-167)
- Facebook's Android in-app browser often drops the click after a touch; the static button now presses when the finger lifts on it.

## 2026-12-20: First paint can report touches before the app loads (D-166)
- `cta.beacon.touch`: each kind of touch on the static page (button, link, photo, other; tap, scroll, key) is sent once with the same anonId the app will use.
## 2026-12-19: First paint with a photo and a working button (D-165)
- A route's static first paint may show its photo and main button (with the clickwrap line); a tap before the bundle runs is carried out when the screen renders (`takeFirstPaintTap`).
## 2026-12-19: Clickwrap consent (D-164)
- `legal.consentStyle: "clickwrap"`: no checkbox; a line under the main button links Syarat & Privasi, and pressing it records the consents. Refused with health data (`sensitiveDataConsent`).
## 2026-12-19: Guest checkout consents and Google in in-app browsers (D-162, D-163)
- A guest checkout's consents are copied to the account it creates, so the buyer is not sent to /consent after paying.
- /sign-in shows no Google button inside Instagram/Facebook & co. (Google refuses them), also after "Tetap di sini".
## 2026-12-19: Legal pages follow trial and review settings (D-161)
- Syarat's trial section only with a trial; the "template" note goes away once reviewed in production.
## 2026-12-18: Retired plans (D-160)
- `plans[].retired: true` stops selling a plan everywhere (pricing, checkout, site, app) while payments already started for it still grant.
## 2026-12-18: Meta Lead for a product's first result, browser + CAPI (D-159)
- `metaLead(eventId)` in the app; `POST /api/meta/lead` sends the same Lead server-side with the device's marketing consent.
## 2026-12-13: CAPI sends guest-checkout purchases that land on an existing account (D-158)
- The marketing consent ticked at a guest checkout now counts after the plan moves onto the email's account.
## 2026-12-13: The first paint's font is inlined (D-157)
- A preloaded font raced the bundle: on about half of the runs React replaced the static heading before it ever painted, and LCP went back to ~4.3 s. The heading's face is now a `data:` URI in that page, so the heading always paints in the first frame.

## 2026-12-12: A route's own first paint (D-156)
- `apps/app/src/features/first-paint.ts` lists public routes (e.g. a product's `funnel.anonymousEntry`); `pnpm build` writes `dist/<path>.html` with the screen's real heading and line inside `#root`, its heading font preloaded. lolostes `/cek-level` locally: Lighthouse mobile 86 → 99–100 (LCP 4.0 → 1.3 s).

## 2026-12-12: Site serves .woff2 fonts when the product ships them (D-155)
- `pnpm theme` puts `<name>.woff2` from `apps/site/public/fonts` before the .ttf/.otf in the site's `@font-face`. Native keeps .ttf/.otf.
## 2026-12-12: Buy a plan before signing in (D-154)
- `payments.guestPlans`: pay a plan with just an email; the browser that paid comes back signed in (HttpOnly checkout cookie, never the link alone); the period belongs to the email on every device. An email that already has an account signs in as usual.

## 2026-12-12: /harga's saving follows the offer price (D-153)
- The "Hemat Rp… (…%)" line on /harga is worked out from the prices charged now, so during an offer it matches the app's /pricing. After the offer's end the page swaps to the normal-price saving.

## 2026-12-12: Time-limited founder price (D-152)

- `founder.endsAt` (ISO with offset) and `founder.label`: an offer like "Diskon Tahun Baru · berlaku sampai 31 Januari" ends on its own, decided on the server; `limit` is now optional (one of the two is required).
- The site swaps to the normal price past the end without a rebuild; the app shows the label and date from `GET /api/pricing`.
- `savingVs` rounds the percent down. Built for lolostes (cpns-app).

---

## 2026-12-12: A product's own link-preview card; smaller OG images (D-151)

- `apps/site/src/features/og.ts` (`export const ogCard: OgCard`) lets a product draw its 1200×630 card: mascot, photos, hero style, and per-article cards from `kind: "seo"`. Without it, the default card stays.
- OG PNGs go through sharp as palette PNGs: a photo card is ~90 KB instead of ~385 KB, small enough for WhatsApp's preview.
- The app shell's link preview shows the site's home card once the product has a domain (one-domain `https://<domain>/` was imageless).
- Built for lolostes (cpns-app).

---

## 2026-12-12: Mayar as a payment provider (D-150)

- `payments.provider: "mayar"` (methods name the channels switched on in the Mayar dashboard, e.g. `["QRIS"]`, for the site copy only) uses Mayar's hosted page, through a V2 single payment request.
- Mayar signs nothing, so its webhook URL carries our own `?token=`. Access opens only after Mayar's status API says paid with our amount.
- The webhook finds the payment by `providerRef`, and the D-128 fallback covers a missed webhook.
- Sandbox (`api.mayar.io`) unless production sets `MAYAR_MODE` to "live".
- Human steps: SETUP_HUMAN 3e. Built for lolostes (cpns-app).

---

## 2026-12-09: Short public share links at /s/* (D-149)

- `/s/*` now runs the Worker first. Core mounts the product's `apps/api/src/features/share-pages.ts` router there (empty in the template), so a product can share `https://<host>/s/<id>` with og: tags instead of a link under `/api`.
- Its responses get the API's strict headers; a path it doesn't answer is the app's shell, as before.
- First user: lolostes' score links. Test: `apps/api/test/share-pages.test.ts`.

## 2026-12-09: A product may ship no ad landers (D-148)

- The lander build test passes when a product has no landers, so a product can send every ad to its home page. Per-ad numbers still come from `utm_content`.

## 2026-12-09: Signups keep their device and campaign; a sign-up step in the funnel (D-147)

- `signup_completed` no longer loses its device and campaign when consent came before sign-up (or on `/consent`): the server attaches the device's touch first, from the new `x-touch` header the app sends with `/me` and `/consents`, else from the device's own funnel events. The app's later `/api/attribution` fills what's missing (fbclid) on the same device's row.
- `/admin`'s funnel and the bot's `/funnel` have a "Daftar" step (after the first result when the product has a public entry screen, else after the quiz). Default benchmark 0.4.
- Site: the home's hero and closing CTAs and the article CTA go to the app's `/quiz` with `cta_tap`; "Masuk" keeps `signup_started`.
- The quiz sends `quiz_start` once per run, not again on a return to the summary.
- Found in lolostes. Tests: `signup-completed.test.ts`, `economics.test.ts`, core `analytics`, site `build.test.ts`, app `quiz-info.test.tsx`.

## 2026-12-09: The app paints its name at once, before the bundle runs (D-146)

- `apps/app/public/index.html` (from `renderSplash` in `scripts/gen-theme.mjs`) now has the product's name, and its icon when the PWA is on, inside `#root`. It uses the brand's background and primary colours, with dark mode when the brand has it, and a soft pulse that stops under reduced motion.
- React replaces it on the first render. Measured on lolostes (throttled 4G, CPU 4× slower), the page stayed blank for ~4.1 s before.
- Test: `gen-theme.test.mjs` checks the splash, its colours and the icon only with the PWA on.

## 2026-12-09: Article JSON-LD and a /harga title that says what it is (D-145)

- Every SEO article (`/artikel/<slug>/`) now ships schema.org `Article` JSON-LD (headline, description, `dateModified` from `updated`, URL, OG image, the product as author and publisher), next to its FAQ.
- `/harga`'s title is "Harga <name>: paket 1, 3 atau 12 bulan" (from the plans), without a second " | <name>". Base now skips the suffix for any title that already names the product.
- Tests: `apps/site/test/build.test.ts` checks both on the built site.

## 2026-12-08: Desktop sidebar for the signed-in app (D-144)

- New `nav.desktop` in `product.config.ts`: `"side"` puts the tabs in a 240 px left sidebar on web screens from 1024 px. Default `"top"`, so every existing product looks the same.
- Phones and native keep the bottom bar; 768–1023 px keeps the top bar.
- New slot `sideNavFooter` (streak, avatar at the bottom of the sidebar); `centerAction` gets `placement: "side"`.
- Tests: `navPlacement` widths in `nav.test.ts`, the sidebar in `nav-render.test.tsx`. First user: cpns-app (lolostes).

## 2026-12-07: Smoke test waits ~2 minutes before a rollback (D-143)

- The post-deploy smoke test now retries 20 times with a growing delay (2 s up to 8 s, about 2 minutes in total) instead of 10 × 3 s.
- Why: on cpns-app a good deploy was rolled back because the edge was still serving the old version 30 s later.
- The logic is in `scripts/smoke-backoff.mjs` (tested). `deploy.yml` uses 20 attempts; the rollback drill keeps 2.

---

## 2026-12-07: Product-owned site nav (D-142)

- `apps/site/src/features/SiteHeader.astro` is the product's: the site's top nav on every page but ad landers, with core's props (`homeUrl`, `appUrl`, `path`, `signIn` with `signup_started`). The template's default is today's header, unchanged. Core keeps the skip link and the landers' logo-only header. For lolostes's playful nav (sync with `/sync-template`).

---

## 2026-12-07: Founder price safe to switch on, founder renewal (D-141)

- The 6 API tests that failed with `pricing.founderPrice` on assumed the normal price; they now assert what the server charged, so template tests pass with founder prices on or off. Full suite run both ways.
- `pricing.founderRenewal` (default off): a buyer who paid a plan's founder price renews at it, even after the slots are gone or `founderPrice` is off. Slots count buyers, not payments. /pricing shows a founder "Harga founder kamu tetap berlaku". For cpns-app (sync with `/sync-template`).
- `turbo.json` hashes `product.config.ts`, so tests rerun after a config change instead of replaying cached results.

---

## 2026-12-07: Piti as a payment provider (D-140)

- `payments.provider: "piti"` (methods `qris` or `any`): Piti's hosted checkout, a signed webhook (`LayerbeatPay-Signature`, 5-minute window, dedupe by event id) confirmed by Piti's status API before access, and the D-128 missed-webhook fallback. Sandbox (`lbp_test_`) unless production sets `PITI_MODE` "live". Human steps: SETUP_HUMAN 3d. For cpns-app.

---

## 2026-11-23: One-row "compact" consent mode for phones (D-139)

- `marketing.consent.siteAskMode: "compact"`: sticky's behaviour in one row (a short line + "Kebijakan", Tolak and Izinkan side by side, 44px buttons), about 61px tall on a 390px phone instead of the sticky sheet's ~259px. Optional `copy.<locale>.short`. For Myna Fit's ebook lander (visitors stalled on the sheet).

---

## 2026-11-23: Hashed build files cached only when they exist (D-138)

- `/_astro/*` (site Worker script) and `/_expo/static/*` (API Worker) are immutable only for a real file; a 404 or the SPA fallback is an uncached 404, so a miss during a release rollout (version skew) no longer breaks a page for a year. Found by Fit CMO on Myna Fit.

---

## 2026-11-23: Clarity cookieless for every visitor, opt-in (D-137 update)

- `analytics.clarityCookieless: true` runs Clarity for every visitor with consent denied until "Izinkan". Only with cookies OFF in the Clarity project; re-tested clean (no cookies, no Bing call before consent or after Tolak). Default stays consent-only.

---

## 2026-11-23: Microsoft Clarity on the site, only after "Izinkan" (D-137)

- `analytics.clarityProjectId`: Clarity on production site builds, loaded only after the consent banner's "Izinkan" (with consent denied it still set Microsoft cookies, incl. MUID, in testing). Privacy policy line, banner wording, CSP hosts only when set.

---

## 2026-11-22: Time-limited sale price for digital products (D-136)

- `digitalProducts[].sale { priceIdr, until, label? }`: the server charges the sale price until `until`, then the normal price; the catalog and buy page show the normal price struck through. For Myna Fit's ebook (Rp89.000 until 31 Dec 2026 23:59 WIB).

---

## 2026-11-22: Sticky consent sheet that never locks the page (D-135)

- `marketing.consent.siteAskMode: "sticky"`: the sheet stays at the bottom until "Izinkan"/"Tolak", but the page scrolls and taps normally behind it, with bottom padding as tall as the sheet. For Myna Fit's ebook lander (the D-134 lock lost cold visitors).

---

## 2026-11-22: Slot contract test waits for lazy slots

- `digital-slots-contract.test.tsx` waits up to 10 s for a product's lazy `digitalBuy` / `digitalThanks` slot (the 1 s default failed under a full verify in Myna Fit).

---

## 2026-11-22: Consent sheet that must be answered (D-134)

- `marketing.consent.siteAskMode: "sheet"`: on the asking site pages, a bottom sheet over a dimmed, locked page until "Izinkan" or "Tolak" (one tap each); unlocked at once after. Default stays "bar". For Myna Fit's ebook lander (91% ignored the bar).

---

## 2026-11-21: Per-page and per-ad funnel data (D-133)

- `funnel_events.path` and `utm_content` (expand-only migration), sent by the site and app beacons; `buy_view` from `/beli/<id>`. For Myna Fit's daily ebook funnel summary.

---

## 2026-11-21: Marketing ask on chosen site pages; "Izinkan"-first style (D-132)

- `marketing.consent.siteAskPaths` shows the ads banner on a first visit to those site pages (Myna Fit: `/ebook/`, `/l/`), so an ebook purchase can reach Meta. `allowStyle: "primary"` fills "Izinkan" (Erdi's call for Myna Fit, risk noted in D-132); default stays equal.

---

## 2026-11-21: Ebook pages scroll on iPhone Safari (D-131 fix)

- The `digitalBuy` / `digitalThanks` slots render inside core's ScrollView; the web export locks body scrolling, so a long slot page couldn't scroll on iPhone Safari. Found by Myna Fit.

---

## 2026-11-21: Slots for the ebook buy and thank-you pages (D-131)

- `digitalBuy` / `digitalThanks`: the product draws `/beli/<id>` and `/beli/terima-kasih` around core's email field, "Bayar <price>", consent line, download and resend form. A contract test in every product checks the pieces are still shown.

---

## 2026-11-21: Template tests hold in a product that sells an ebook (D-130)

- `apps/site/test/legal.test.ts` (switches to Pakasir) and the config test's default check drop the product's `digitalProducts` first. Found by Myna Fit's sync; the whole unit suite was also run with an ebook-selling config.

---

## 2026-11-21: Simpler ebook checkout: no checkboxes (D-130)

- `/beli/<id>`: email and "Bayar" only, with "Dengan klik Bayar, kamu setuju dengan Syarat & Ketentuan dan Kebijakan Privasi" under the button (Erdi, after Ratio's checkout). Marketing consent comes from the device's ads-banner choice, never pre-assumed.

---

## 2026-11-21: One-time digital purchases without an account (D-130)

- `digitalProducts` in config; `/beli/<id>` → DOKU/Duitku hosted page → `/beli/terima-kasih` with the download; the link (72 h, 5 downloads, HMAC-signed) streams the PDF from private R2; "kirim ulang link" by email. One download and one email per payment, even with replayed webhooks. Funnel purchase, CAPI (consent only), Telegram, /admin revenue. Export/erase by email. Human step: upload the PDF (SETUP_HUMAN §16).

---

## 2026-11-15: Quiz E2E when the last screen is an info screen

- `e2e/tests/quiz.spec.ts` waits for the next screen or the summary before each step, so a quiz ending on an info screen (Myna Fit: analysis → plan) reaches the summary instead of waiting for a step that isn't there. Found by Myna Fit's quiz v2 sync.

---

## 2026-11-15: Info screens in the core quiz (D-129)

- `kind: "info"` quiz screens (intro, analysis, proof) for Myna Fit's quiz v2: no answer, not counted as questions (max 8), counted by the progress bar, before the consent screen when they come before the first question. New `quizInfo` slot; `quiz_start` stays on the first question.

---

## 2026-11-14: Quiz E2E follows D-125's options

- `e2e/tests/quiz.spec.ts` now treats `anonymousEntry` as set whenever the config sets it (also with 0 free uses, like the app), and answers a `kind: "text"` step. Found by the Myna Run sync: with those options the test stalled at "Langkah 1".

---

## 2026-11-11: DOKU status fallback for a missed webhook, "Saya sudah bayar", /admin payment tools (D-128), from the Myna Fit incident

- A paid QRIS whose webhook never came (notify URL left on DOKU's default) is now found:
  - by the return page: first check 60 s after landing, then at most once per 20 s per payment;
  - by "Saya sudah bayar, cek status": `POST /api/billing/check`, `PaymentCheckButton` in `core/billing/payment-check.tsx`;
  - by the cron: payments 5 min–2 h old, once per run.
- A found payment settles exactly like a webhook. Owner alerts: "🛟 Webhook terlewat" (check the notify URLs) and "🔂 Checkout berulang" (2 checkouts in 10 minutes).
- /admin: "Cek ulang di provider" on unpaid payments (asks before doubling a manual stand-in grant: replace or stack) and "Kirim ulang struk" on paid ones. New column `payments.status_next_check_at` (expand-only migration).
- `SETUP_HUMAN` 3b and `/launch-check` item 4: every DOKU channel's notify URL (QRIS separately: QR Payment → Edit), and one real paid transaction per channel family before enabling it.
- Products: `/sync-template`. Myna Fit then shows the status check first on its pending card, and re-checks the incident payment from /admin with "Ganti akses manual dengan paket".

---

## 2026-11-08: Link previews of "/" on one domain (D-127), from Myna Fit

- WhatsApp/Instagram/Facebook previews of the bare domain were blank: crawlers ask for "/" with `Accept: */*`, so they got the app shell instead of the landing. Known link-preview and search crawlers (by User-Agent) now get the same 302 to `anonymousHome` as browsers; `vary: Cookie, Accept, User-Agent`.
- The app shell's head also has `description`, `og:title`, `og:site_name`, `og:description` from `name` + `tagline` (`pnpm theme`), so any app URL a crawler reaches shows a card. Products: `/sync-template`, then `pnpm theme`.

---

## 2026-11-07: "Pasang di HP" guide per browser (D-126), from Myna Fit

- The install guide has one collapsible row per browser: Safari (iPhone/iPad), Chrome (iPhone/iPad), Chrome (Android). Each has a drawn mark and its name. The visitor's own browser opens first (`CriOS` → Chrome). Steps show a drawn glyph of what to tap. The copy is shorter (`pwa.guide.*` replaces `pwa.ios.*`).

---

## 2026-11-07: Template fixes and options from the Myna Run build (D-125)

- Fixed: `new-product.mjs --dir`, the `controlHeight` config test, `requireAdmin` undefined in product routes (now `core/require-admin.ts`), the lander "Mulai dari" test, `pnpm dev` without `apps/app/dist`.
- New: text quiz steps (device only), `anonymousEntry` without free uses, a `link` colour token, `trial.primary` on /pricing, trial copy without "gratis", site copy (plan lengths, trial, methods) from config.

---

## 2026-11-07: Core UX fixes from Myna Fit's screen audit (D-124)

- "‹ Kembali" on sign-in and /admin; the quiz says "Centang persetujuan dulu, ya" instead of ignoring a tap; /billing/return always has a way out ("Cek lagi", "Ke beranda").
- Akun: product cards slot (`accountSections`), title from the tab label, retry on error, sign-out confirmation. Core copy says "Paket", not "Langganan".
- The marketing banner sits above the tab bar and has a ✕; /billing/pay only exists with Pakasir.

---

## 2026-11-05: Store accounts under the holding, PT Musim Panen Harmonis (D-123)

- Apple Developer and Google Play organization accounts are opened once, for the holding, and hold every product's apps; Erdi's personal Apple Account is the Account Holder. Phase 10 plan §8 and `SETUP_HUMAN` §15 updated. Erdi: D-U-N-S for PT Musim Panen Harmonis next (PT Myna's request stays as a fallback).

---

## 2026-11-05: signup_completed from the server, once per account (D-122), from Myna Fit

- Visitors who consented before signup (scan/quiz) skipped `/consent`, so `signup_completed` / CompleteRegistration was never sent. The API now records it when the account first has every required consent (`/consents` or `/me` after the anonymous consent moves over): first-party row with a fixed id, OpenPanel server event, CAPI with marketing consent; the Pixel reuses the event id so Meta counts one.
- Only accounts created in the last 24 hours, so existing users aren't reported as new signups.

---

## 2026-11-04: Phase 10 plan Part C follows the updated Myna Run spec

- No Strava integration at all (the optional write-only adapter is gone); runs written to Health Connect / HealthKit are read like any source.
- Runners and walkers: steps (phone-only: iPhone, Health Connect's on-device counter on Android 14+), walking workouts, a personal step target from the 14-day average.
- New step A6a: local scheduled morning reminders with `expo-notifications`, no FCM or server push. A health number in the text only if the user turns it on (default off).

---

## 2026-11-04: Sign-in offers the real browser inside Instagram/Facebook/Threads/TikTok (D-121), from Myna Fit

- Inside those apps' browsers, sign-in's email stage shows "Buka di browser" (or "Tetap di sini — pakai kode 6 digit"). One tap opens the default browser on the same page via Android intent / Instagram extbrowser / x-safari; a copy-link fallback shows if nothing opens.
- The opened browser adopts the in-app anonId and attribution (`hx=1`), and the quiz progress, `afterSignIn` and first result come along in the URL fragment (never sent to the server). `auth.inAppEscape`, on by default.
- Not yet checked on real phones: the open schemes are undocumented; Myna Fit checks them after its sync.

---

## 2026-11-04: First web bundle free of better-auth again (D-120 follow-up), from Myna Fit's sync

- D-120 made `core/api.ts` import `sessionHeaders` from `auth/client`, which put better-auth's web client into the entry bundle (D-059): 1.40 → 1.52 MB. `sessionHeaders` now lives in `auth/session-headers(.web).ts` (the web one imports nothing): 1.42 MB. The bundle-split test also guards `auth/client.web.ts`, the file the web bundle would carry; it fails on the old code.

---

## 2026-11-04: Native sign-in, web→app hand-off code, app links, RevenueCat purchases (D-120)

- Native: `@better-auth/expo` (secure-storage session, app scheme trusted only with native ids), session header on the RPC client; Google accepts native client ids.
- Hand-off: Akun's "Lanjut di aplikasi" (once a store URL is set) shows a 10-minute single-use code; the app's sign-in and `/app/masuk?c=` redeem it for a new session.
- App Links / universal links files and `app.config` entries from `native.androidCertSha256` / `iosTeamId` (none by default).
- RevenueCat webhook → payments + `app_store`/`play_store` entitlements, confirmed against RevenueCat's API first; refunds end access; off until its two secrets exist. Privacy policy names the stores and RevenueCat when `native.iap` is set.
- Not yet on a device: needs the dev build (Erdi's Expo account).
- Phase 10 plan Part C updated from the Myna Run spec: no generative AI, Strava only via Health Connect/HealthKit (optional write-only summary), no aggregator.

---

## 2026-11-04: Phase 10 starts: plan accepted, Expo SDK 58, native config (D-119)

- `docs/PHASE_10_PLAN.md` accepted by Erdi: Android + iOS together, organization store accounts under the PT, RevenueCat for iOS IAP, Google + Apple sign-in, push later. Myna Fit is the first native product; Myna Run's health data (Part C) waits for its spec.
- Expo SDK 58 (RN 0.88, React 19.3); `asyncRoutes` kept off on web; web and native JS bundles build.
- `product.config.ts` `native` block (store ids, EAS project, version, iOS permission texts, store URLs) → `apps/app/native-config.ts` → `app.config.ts`; `apps/app/eas.json`; native API base from `domain.app`.

---

## 2026-11-02: E2E admin confirmations matched exactly (test fix), from Myna Fit

- `admin.spec.ts` looked for "Tersimpan." as a case-insensitive substring, which also matched the Telegram card's hint ("…secret Telegram tersimpan.") when `notifications.telegram.commands` is on (D-114), so strict mode failed intermittently. The admin confirmations are now matched with `exact: true`.
- `scripts/e2e-state.test.mjs` wrote its test lock into `apps/api/.wrangler/` without creating it, so it failed in a fresh checkout or worktree; it creates the folder first.

---

## 2026-11-01: AI fallback on a rejected request, reasons kept (D-118), Myna Fit

- `ai.fallback` now also answers when the primary rejects the request (`bad_request`, e.g. Gemini 4xx on a photo). Never on bad output or a refusal.
- `ai_usage.detail` and `ai_usage.fallback_from` (expand-only migration) keep the provider's reason and who fell back; `runAi` warns them in the Workers log, without user ids.

---

## 2026-11-01: Organic site visits count as visitors (D-117), Myna Fit

- The site stores `site_view` first-party on every non-lander page; visitors (KPIs, per day, sources, bot) and the funnel's first step count `lp_view` ∪ `site_view` per device. No Meta event, no migration.

---

## 2026-11-01: E2E quiz check waits for the client redirect (test fix), from cektelur

- `quiz.spec.ts` and `experiment.spec.ts` read the URL right after `goto("/quiz")`, before a product without a quiz had redirected, so they failed with `quiz = null`. `hasQuiz(page)` in `e2e/tests/support.ts` waits for a quiz step, the consent screen, or leaving /quiz.

---

## 2026-11-01: Plan tiers, bonus months, founder price (D-116), for cektelur

- Plans may set `tier`, `bonusMonths` and `founder: { priceIdr, limit }`; `pricing.founderPrice` (off by default) and `pricing.tiers` labels. Access = months + bonus; the founder price is charged server-side until `limit` paid buyers. `GET /api/pricing` feeds the app's /pricing; /harga shows bonus, tiers and the founder price.

---

## 2026-11-01: App headers from config: camera, microphone, WebAssembly (D-115), for cektelur

- `app.permissions.camera` / `.microphone` and `app.wasm` (all off by default). `pnpm theme` now writes `apps/app/public/_headers`: `camera=(self)`, `'wasm-unsafe-eval'` + `worker-src 'self' blob:` when turned on.

---

## 2026-10-31: Two-way owner bot on Telegram (D-114), Myna Fit

- `notifications.telegram.commands`: /hari_ini, /minggu, /bulan, /funnel, /sumber, /terakhir, /bantuan, answered for the owner's chat only, read-only. Webhook secret TELEGRAM_WEBHOOK_SECRET; /admin → Bot Telegram → Sambungkan bot (SETUP_HUMAN 14b).

---

## 2026-10-31: /admin monitoring dashboard (D-113), Myna Fit

- Range toggle, KPI cards with trends, revenue and visitors per day, sortable traffic sources, a live feed (masked emails), the funnel's biggest drop. First-party data only; two new indexes.

---

## 2026-10-31: Owner alerts on Telegram (D-112), Myna Fit

- `notifications.telegram`: purchase, renewal, refund (and optionally rejected webhooks) ping the owner, with a masked email or none; optional daily summary at a Jakarta hour. Secrets TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID (SETUP_HUMAN 14).

---

## 2026-10-26: Center action in the bottom bar; `nav.adminTab` (D-111), Myna Fit camera button

- `slots.centerAction` sits between the halves of the bottom tabs (and after the top bar's links). `nav.adminTab: false` moves Admin into Akun.

---

## 2026-10-26: Admin deletes a user by email (D-110); Myna Fit's consent wording and asking later approved by Erdi and his lawyer (D-107)

- /admin "Hapus akun pengguna": the email typed twice, same erasure as Akun, never an admin's account.

---

## 2026-10-26: `payments.showTerms` (D-109), Myna Fit drops "bayar sekali"

- `false` hides the terms line under the site's plans and the app's /pricing subtitle.

---

## 2026-10-25: Site upload retries on Cloudflare's transient error (D-108), incident #112

- D-107's app went live; its site upload hit Cloudflare code 10013. The site upload now retries 3 times, and the incident text tells an app-live/site-failed run apart.

---

## 2026-10-25: Marketing consent: product words, equal buttons, askAt, /admin counts (D-107)

- `marketing.consent.askAt` (first_visit / after_first_result / after_signup) and `copy`; "Izinkan" and "Tidak, terima kasih" side by side; consent counts per campaign and arm on /admin. Nothing reaches Meta before "Izinkan" (D-034). Legal review of the product's wording and of asking later: Erdi.

---

## 2026-10-25: Account deletion wipes the device (D-106), Myna Fit production report

- Quiz answers, attribution, drafts and the product's own storage are cleared after Hapus akun; only theme and language stay. Products clear other storage in `features/device-data.ts` `onDeviceWipe()`.

---

## 2026-10-25: DOKU Checkout checked against the live API (D-105)

- Create checkout and status match the code; DOKU's auth-error object is now read (logs showed "-"). SETUP_HUMAN 3b: the sandbox is a separate site; only Client ID and Secret Key are needed.

## 2026-10-23: No double verify; site-only PRs skip the app's E2E and release only the site (D-104)

- The production workflow skips `verify` when the PR's `verify` passed on the identical tree (`ci/verified-tree` status), and builds instead. Site-only changes run `pnpm verify:site` and release the site alone.

---

## 2026-10-23: Core render tests ignore product slots (D-103), Myna Fit lazy planCard

- The Pakasir checkout and single-consent tests now pass whatever (or however lazily) a product's slots render. Myna Fit can lazy-load `planCard` after the next sync.

---

## 2026-10-23: Docs-only PRs and merges skip CI (D-102), Actions minutes at 90%

- `verify`, the preview and the production deploy are skipped when only docs, specs or Markdown outside apps/site change.

---

## 2026-10-23: `lazySlot` for slots off the first screen (D-101), Myna Fit /quiz Lighthouse

- Products can take slot code out of the first web bundle. Backlog: WOFF2 fonts on the web, and a bundle analysis of the entry.

---

## 2026-10-23: Myna Fit live in factory.json; `adminPanel` slot on /admin (D-100)

- Myna Fit: live since 2026-10-23 on fit.mynahealth.id, with targets from its spec and reviews on 22 Nov (day 30) and 22 Dec (day 60).
- Products can add their own /admin section (e.g. scan feedback), with data from their own `requireAdmin` route.

---

## 2026-10-23: Site plan terms once under the cards (D-099), Myna Fit landing feedback

- The per-card "bayar sekali, tanpa perpanjangan otomatis" moved to one line under the plans. The site's method chips were already in D-098.

---

## 2026-10-23: Quiz summary wording and onChange, pricing footer, compact methods, "Aktif sampai", one verify at a time (D-098)

- Myna Fit template-feedback-2026-10-22c plus the ScreenDesign team's notes. `myna.notice` is product-owned: Myna Fit shortens it.

---

## 2026-10-22: E2E port per repo (D-097)

- E2E's `wrangler dev` listens on a port derived from the product slug (8800–9799; `E2E_PORT` overrides), so the template's and a product's `pnpm verify` can run at the same time.

---

## 2026-10-22: Site header logo and PNG/ICO favicons (D-096), Myna Fit logo follow-up

- `brand.header` (`name` / `logo` / `logo_name`, `logoHeight`) on the site header, with the logo's width read from the served file.
- `pnpm theme` writes `/favicon-16.png`, `/favicon-32.png` and `/favicon.ico` for the app and the site (from `brand.faviconPng` or `pwa.icon`), linked before the SVG favicon.

---

## 2026-10-21: Pakasir checkout fixed for the live API (D-095)

- The live API answers `expires_at` (the docs say `expired_at`), so every real checkout was refused. Both are read now; a test pins the live shape. Status and payment simulation checked against a real sandbox project.
- SETUP_HUMAN 3c step 9: how to simulate a sandbox payment.

## 2026-10-21: A/B experiments and earlier answers in quiz slots (D-094), Myna Fit quiz-length test

- `experiments` in `product.config.ts`: the arm is derived from the device's anonId (site, app and API agree; the browser can't claim one), stored on funnel events, split per arm on `/admin`.
- `features/quiz.ts` may export `quizzes` per arm; quizzes may have 5–16 steps.
- Quiz slots get read-only `answers`.

---

## 2026-10-19: Billing tests hold with any provider; migration meta merged on sync (D-093), Myna Fit Pakasir blocker

- Template tests pick their provider (`PAYMENTS_PROVIDER`, test env only), so a product on Pakasir passes the whole suite.
- TEMPLATE_SYNC: merge `migrations/meta`, never take one side whole.

---

## 2026-10-19: Pakasir payments with the app's own QRIS / VA checkout (D-092)

- `payments.provider: "pakasir"` with Pakasir method codes (`qris`, `bri_va`, …). The buyer picks a method on /pricing, then pays on `/billing/pay`: the QR drawn on the device (`uqr`), or the VA number with copy; price, fee and total; a countdown; "Cek status" plus a 5-second poll.
- Access only when Pakasir's status API confirms the exact order and amount. The webhook checks `X-Secret` in constant time first. A sandbox transaction never grants in live mode, and previews are always sandbox.
- One settle path for the webhook, the poll, cancel and the cron: one entitlement, and one purchase event and receipt per payment. Status calls are throttled to one per payment per 4 s. New `payment_charges` table (expand-only migration).
- The legal pages name the processor from config (`{{paymentProcessor}}`). New docs: SETUP_HUMAN 3c (Bahasa Indonesia) and the manual refund process in OPERATIONS.

---

## 2026-10-19: Gemini Flash-Lite price, product prices, AI fallback, eval error reasons (D-091), Myna Fit ai:eval follow-up

- `gemini-3.1-flash-lite` is priced, and `ai.prices` works on Gemini too.
- `ai.fallback` (e.g. Gemini direct → OpenRouter) is used only on outages, quota or rate limits; `ai_usage` and the privacy policy name who answered.
- The eval report shows why a model failed.

---

## 2026-10-16: tests reliable on a loaded laptop (D-089)

- The two render tests that reset modules per case (`account-theme-render`, `pwa-install-render`) import their heavy modules in a `beforeAll` with its own timeout. `test/setup.ts` also cleans up before each case, so a timed-out case can't cascade into "Found multiple elements". Under 16 busy loops the first case went from up to 15.8 s to at most 1.6 s.
- `apps/api` tests rerun once, only the files whose workerd worker didn't start with `ECONNRESET` and only when nothing else failed (`scripts/vitest-pool-retry.mjs`).
- `pnpm test` runs every package's tests even after one fails (`turbo --continue=dependencies-successful`) and still exits non-zero; `verify` still stops before build and E2E.
## 2026-10-16: Tabs by target, sync skips STATUS, one E2E run at a time (D-087, D-088, D-090), Myna Fit feedback

- Tabs have `nav-<path>` test ids, so products label `/account` freely ("Profil").
- `template-sync` skips the product's `docs/STATUS.md`. TEMPLATE_SYNC notes the privacy page's `{{aiProcessor}}` line.
- E2E holds a PID lock: a second run stops with a clear message instead of emptying the first one's database.

---

## 2026-10-15: AI providers OpenRouter (D-083) and Gemini direct (D-084), Myna Fit scan accuracy

- `ai.provider` is now `"openai" | "openrouter" | "gemini"` (`"openai"` unchanged). OpenRouter: one key for comparing models, `fallbackModels`, private routing by default (`data_collection: "deny"`, `require_parameters`, ZDR on with `legal.sensitiveDataConsent`), cost from OpenRouter's `usage.cost`. Gemini: the Interactions API, `store: false`, `thinking` and `mediaResolution`, no tools or search grounding.
- Both re-validate the answer against the schema on the server (`schemaError`): a non-conforming answer is `bad_output`. Safety blocks are `refused`. Budgets, `ai_usage` rows, the mock in CI/preview and "no key → 503 in production" work as before. `aiProvider()` stays the one place a provider is built.
- The privacy policy's processor list names the configured AI processor (`{{aiProcessor}}`).
- **Human (per product using one):** OpenRouter privacy settings + key with a credit limit (`SETUP_HUMAN.md` 11c), or a paid "Myna Health" Gemini project with a spend cap (11d). Lawyer: Gemini terms note in D-084.

---

## 2026-10-15: `pnpm ai:eval`, models compared on the product's own photos (D-085), Myna Fit feedback item 3

- Runs the product's eval photos (`evals/`, gitignored) through one or more provider/model configs via the real `aiProvider` and the product's own request and scorer (`apps/api/src/features/ai-eval.ts`), and writes a table: top-1/top-3, macros in range, schema failures, p50/p90 latency, Rp per scan.
- Local only, keys from the shell, cost estimate first and `--yes` above Rp 20.000. Guide: `docs/AI_EVAL.md`; human step: `SETUP_HUMAN.md` 11b.
## 2026-10-15: Sign-in slot stage; Akun choices are not primary buttons (D-086)

- `signInHeader` gets `stage` (email/sent). Akun selected language and theme use the secondary style.
## 2026-10-15: Hybrid nutrition guardrail and `checkMacros` (D-082), Myna Fit AI accuracy feedback item 1

- Numbers come from the label, then curated data (exact or alias match), then a labelled, code-checked, editable "Perkiraan AI" estimate. No "similar food" fallbacks, and every number shows its source.
- `@factory/core/nutrition` `checkMacros` holds the plausibility rules.

---

## 2026-10-15: One filled button on the payment success screen (D-081)

- While the install card shows, "Ke beranda" is outlined, so "Pasang" is the one primary action.

---

## 2026-10-15: Installable web app, offered after payment (D-080), Myna Fit feedback part 2

- `pnpm theme` writes the manifest, the static head tags (`apps/app/public/index.html`) and the 192/512/maskable/apple-touch icons from one source icon (`pwa.icon`), with no image library. There's no service worker: Chrome doesn't need one to install.
- `pwa.promptAfter: "payment" | "first_result" | "never"`: a calm "Pasang di HP" card (Android prompt, iPhone Share guide, in-app browser copy link). "Nanti saja" hides it for 14 days, and Akun has the link. Events: `pwa_prompt_*`, `pwa_installed`, `pwa_open`.

---

## 2026-10-15: 6-digit sign-in code in the sign-in email (D-079), Myna Fit real-device feedback part 1

- Masuk lewat kode 6 digit di email, untuk yang membuka tautan dari aplikasi email.
- One email holds both; whichever is used first wins. Codes are hashed, last 5 minutes and allow 3 tries. Max 5 emails per address per 15 minutes.
- On by default (`auth.emailCode`).

---

## 2026-10-15: D-074's tests work in product repos (D-078), Myna Fit sync blocker

- The consent render test mocks the separate style, and the single-consent test uses core keys only. TEMPLATE_SYNC has a note on render tests in products.

---

## 2026-10-15: The template landing passes /design-review (D-077)

- One filled CTA per viewport, 44 px header targets, problem plus points, "Cara kerjanya", and a closing CTA with the hero's label.
- Dark destructive contrast is 4.9:1. The example screen has loading and error states.

---

## 2026-10-15: One consent checkbox, inside the quiz (D-074), Myna Fit feedback round 5 item 1

- `legal.consentStyle: "single"` gives one checkbox with document links; one tick records every document at its version.
- `legal.consentPlacement: "quiz_first" | "quiz_last"` puts it under that question instead of a screen before the quiz.
- The server gate is unchanged. The legal team approved the single checkbox (Erdi, 2026-10-15).

---

## 2026-10-15: `brand.darkMode` for light-only products (D-076), Myna Fit feedback round 5 item 3

- `darkMode: false`: no `colors.dark` needed, no `.dark` CSS, no Tampilan row in Akun, app never dark, site loads no `/theme.js`, and app and site say `color-scheme: light`. Default `true` changes nothing.
## 2026-10-15: `/design-review` skill (D-075), Myna Fit feedback round 5 item 2

- `.claude/skills/design-review/`: read the product's design system first, then a pass/fail rubric (AI defaults, colour, motion, touch, states, words, landing pages) with `file:line`; fix critical failures before the PR. Credits in its `README.md`. `/build-from-spec` and `/add-feature` end with it.
- Planted fixture: all four violations flagged; the clean version passes.
- Open on the template's own pages (follow-ups):
  - landing `index.astro`: header "Masuk" and hero CTA are both filled in the first viewport; three equal feature columns; no "how it works" or final CTA; hero CTA not full width on mobile;
  - `Base.astro` header links and "Masuk" are about 36 px tall (< 44 px);
  - dark `destructive` token `#ef4444` with white text is 3.8:1 (< 4.5:1);
  - `features/example/screen.tsx`: no loading state while running, and a network error throws instead of showing the error text.
  - The lander template `/l/[slug]` passes.
## 2026-10-14: Secret steps that work from the Run button (D-072), Myna Fit feedback round 4 item 3

- SETUP_HUMAN 2a and every secret step: one `pbpaste | pnpm --filter @factory/api exec wrangler versions secret put …` command per block, `--env=""` for production. The same rule is in CLAUDE.md for agents.
## 2026-10-14: The site's local URLs come from the product's factory.json entry (D-073), Myna Fit feedback round 4 item 4

- No hostnames in template-owned site code, so syncs can't bring the template's workers.dev URLs back. `/new-product` writes the product's own registry entry into the new repo.
## 2026-10-14: Local E2E with 2 workers and 10 s expects (D-071), Myna Fit feedback round 4 item 2

- A busy laptop no longer fails random specs on 5 s timeouts. `PW_WORKERS` overrides the worker count. CI is unchanged.
## 2026-10-14: template-sync fails loudly instead of skipping a range (D-070), Myna Fit feedback round 4 item 1

- Paths the product already moved are left out and listed as "Apply by hand", and the rest applies.
- Nothing applied means exit 1 and `.template-version` unchanged. Conflicts or hand steps mean exit 2.

---

## 2026-10-14: One domain as a template pattern (D-069), Myna Fit feedback round 3 item 3

- SEO pages at `/artikel/<slug>/`; FAQ link `/harga/#faq`; production builds use `product.domain`.
- The landing at `domain.anonymousHome`; previews take no routes.
- `apps/site/test/one-domain.test.ts` lists missing or shadowing routes. SETUP_HUMAN section 12 has the human steps.

---

## 2026-10-14: One domain: the landing page at "/" for visitors without a session (D-068), Myna Fit feedback round 3 item 1

- `domain.anonymousHome` (e.g. `/mulai/`). A page load of `/` without a session cookie on the production domain gets a 302 there, keeping the query string, and so does the app's guard at `/`.
- Sign-out lands there. Everything else is unchanged, and so are products without the option. Native unchanged.
## 2026-10-14: Reply-To on every email (D-067), Myna Fit feedback round 3 item 2

- Customers' replies to sign-in, receipt and reminder emails go to `legal.contactEmail`, or to `MAIL_REPLY_TO` when set, not to a sending-only address.

---

## 2026-10-14: Shared CI secrets with one command (D-066)

- `pnpm setup-secrets` sets the names in `factory.secrets.json` (Cloudflare token and account id) on a repo from `~/.config/factory/.env.shared`, so new product repos need no token pasted. `--dry-run`, `--repo`, `--only`; values never printed.
- `/new-product` step 6 now runs it. `docs/SECRETS.md`: what is shared, what stays per repo, how to rotate.

---

## 2026-10-13: Bundled fonts swap in on web (D-065), Myna Fit feedback round 2 item 1

- On web, the first screen no longer waits for font files: it shows the fallback stack, then swaps.
- Local Lighthouse with 4 bundled weights: 63 → 85, the same as the system font. Native unchanged.
- Preloading made it worse (69), so it isn't used. Subsetting stays a product choice (licence per font).
## 2026-10-13: A fresh local D1 per E2E run (D-064), Myna Fit feedback round 2 item 2

- E2E uses its own `.wrangler/e2e`, emptied and migrated each run, so the anonymous per-IP cap and other counters never fill up across runs or from `pnpm dev`.
## 2026-10-13: API test timeouts 15 s (D-063), Myna Fit feedback round 2 item 3

- The first sign-in of an API test file no longer times out at 5 s when every package's tests run at once on a busy machine.

---

## 2026-10-13: Tree shaking for the web export (D-062), Myna Fit feedback item 2c

- Entry −5 KB gzip, and the lazy Sentry chunk is 1.15 MB → 0.62 MB.
- Gated by all E2E and the preview check of error reporting. Rollback: remove the two env vars from the app's `build` script.
## 2026-10-13: Dev sign-in from :8081 and template sync by version (D-061), Myna Fit feedback items 7 and 8

- `pnpm dev` sign-in works from the Expo dev server (development only).
- `/sync-template` applies the template's changes since `.template-version`, with no more `--allow-unrelated-histories` or manual base.
- **Myna Fit:** before its next sync, write `2f425e32baff993910d97b4fb817995de4d7b2e8` into `.template-version` and commit.

---

## 2026-10-13: Native storage that survives restarts (D-060), Myna Fit feedback item 6

- `core/kv`: AsyncStorage behind a cache loaded at start on native, and `localStorage` on web.
- Theme, language, quiz progress and the after-sign-in target now persist on native. Products can keep drafts with it.

---

## 2026-10-13: Smaller first web bundle (D-059), Myna Fit feedback item 2

- Sign-in, Akun, Admin, pricing and the billing return page load as one lazy chunk, and the web Checkbox no longer needs `react-native-svg`.
- Entry bundle: 418 → 366 KB gzip (−52 KB), 1,575 → 1,384 KB raw. better-auth is out of the first load, and a test guards the split.

---

## 2026-10-13: Render tests and slot follow-ups (D-058), Myna Fit feedback items 4 and 5

- App tests render React Native components (react-native-web in jsdom). The consent button is now proven by rendering, with a product slot filled.
- New slots: `quizSummaryBody`, `billingReturn` and `coreTabIcons`. Quiz numbers are formatted for the locale ("71,5 kg"), and Akun's segments stay on one line.

---

## 2026-10-13: Bundled fonts with several weights (D-057), Myna Fit feedback item 1

- One family can bundle several weights. Each weight is registered as `<family>_<weight>`, and `@factory/ui` picks the nearest file for each text.
- Checked in a real web build: headings load the heavy file and body text the regular one.
- Bundled fonts must be `.ttf`/`.otf`: Metro can't load woff.
## 2026-10-13: Free use spent only on success (D-056), Myna Fit feedback item 3

- `checkAccessOrFreeUse` plus `spendFreeUse(c)`: a failed result never costs the free use, and races can't double-spend.
- Myna Fit can replace its P-005 pre-check after the next `/sync-template`.
- Next from the feedback: bundled fonts with several weights, a render-test setup plus slot follow-ups, first-load size, native storage, the dev sign-in origin and the sync base.

---

## 2026-10-13: Template gaps from Myna Fit (D-055)

- `POST /api/consents` (and the pre-signup one) accept the missing documents when they complete what's recorded.
- The paywall copy mentions the trial only when there is one.
- Template API and E2E tests follow the product's config: trial, required consents, nav as links or tabs, the first lander.
- Lander hooks may be up to 160 characters.
- **Myna Fit can run `/sync-template` now.** It picks up product design layers 1–3 (D-052 to D-054) and these fixes.
  - The last template commit already in myna-fit is `0c665ce`, and the histories are unrelated, so the next sync needs `git merge template/main --allow-unrelated-histories`, with `0c665ce` as the manual 3-way base.
  - After the merge, run `pnpm theme`, which regenerates `global.css`, `tokens.css`, `product.generated.json` and the new `fonts.generated.ts`.
  - Then move Myna Fit's look into `brand.tokens`, `features/theme.ts` and `features/slots.tsx` (e.g. the chat-bubble quiz step, P-004).

---

## 2026-10-13: Product design, layer 3: display slots for core screens (D-054)

- `features/slots.tsx` restyles the quiz step (chat bubbles possible), the quiz summary, sign-in, consent and pricing headers, plan cards, the bottom tab items and the Akun header.
- Core keeps consent (one shared form; the accept button is disabled until all are checked), quiz validation, prices from config, no web prices on native, and access.
- Next: the Myna Fit template gaps (consent API, `paywall.body`, config-following tests, lander hook length).

---

## 2026-10-13: Product design, layer 2: component variants (D-053)

- Products restyle Button (per variant, size and label), Card, Badge, Input and Text from `apps/app/src/features/theme.ts`; the classes merge last with `cn()`.
- `cn()` now knows the token utilities, so overrides replace them.
- Next: layer 3 (slots for core screens) and the Myna Fit template gaps.

---

## 2026-10-13: Product design, layer 1: fuller design tokens (D-052)

- `brand.tokens` gained radii per element, control height, card shadow, density, heading and body weights, and bundled fonts (expo-font in the app, self-hosted on the site, no Google).
- Unset gives exactly today's look; a snapshot test pins the default classes.
- Next: layer 2 (product variants for components, `features/theme.ts`), then layer 3 (slots for core screens) and the Myna Fit template gaps.

---

## 2026-10-12: Follow-ups from creating myna-fit (D-050, D-051)

- **New products pass lint on their first `pnpm verify`.** `/new-product` wrote a long tagline on one line, which `biome ci` rejects. The generator now writes it the way Biome does and runs `biome format` on every file it rewrote. A test checks every spec.
- **AI caps per feature (D-050).** `requireAiBudgetFor("meal_scan", 20)` caps one feature next to the shared daily cap, so photo scans and cheap text parsing can have different limits.
- **Local E2E timeouts fixed (D-051).** Another server on :8787 made Playwright's start-up check time out. E2E now starts its own server on :8788, never reuses one, and stops at once if the port is taken.
- Myna Fit picks these up with `/sync-template`.

---

## 2026-10-12: Users' files in R2 (D-049)

- Template gap GAP-3 from the Myna Fit migration, the last one.
  - `FILES` R2 bucket per environment, with owners in the core `files` table.
  - `GET /api/files/:id` serves the owner only.
  - A visitor's files move to the account at signup, are deleted with the account, and are dropped after 90 days if unclaimed.
- The human enabled R2 on the Cloudflare account (`SETUP_HUMAN.md` step 2b). The agent created `factory-template-files`, `factory-template-files-preview`, `myna-fit-files` and `myna-fit-files-preview` (location apac).
- **All 8 template gaps from the Myna Fit migration are done.**

---

## 2026-10-12: Product navigation (D-048)

- Template gap GAP-8 from the Myna Fit migration. Products list their main screens in `apps/app/src/features/nav.ts`: bottom tabs on phones and native, the top bar on wide web.
- **Only GAP-3 (R2 storage for meal thumbnails) is left.** It needs R2 enabled on the Cloudflare account (human).

---

## 2026-10-12: Product scheduled jobs and product dependencies (D-046, D-047)

- Template gaps GAP-6 and GAP-7 from the Myna Fit migration.
- `apps/api/src/features/scheduled.ts` runs the product's own jobs after core's cron; a failure there never stops core's.
- Products may add the dependencies their features need (`CLAUDE.md`, `docs/TEMPLATE_SYNC.md`).

---

## 2026-10-12: AI provider adapter (D-045)

- Template gap GAP-1 from the Myna Fit migration. `@factory/core/ai` calls OpenAI (Responses API, strict JSON, not stored) or a mock, never throwing.
- Every call is logged in `ai_usage` with its cost. `requireAiBudget` caps calls per account or device and for all visitors per day, before a free use is spent.
- **Human (per product with AI):** OpenAI project with a budget limit, `OPENAI_API_KEY` secret (`SETUP_HUMAN.md` step 11).

---

## 2026-10-12: Upload routes get their own body limit (D-044)

- Template gap GAP-2 from the Myna Fit migration. Products list larger bodies per path in `apps/api/src/features/uploads.ts` (capped at 5 MB); everything else stays at 64 KB.
- `readImageUpload` reads a multipart image and checks its real type from the bytes.

---

## 2026-10-12: Consent before signup and a public entry screen (D-043)

- Template gaps GAP-4 and GAP-5 from the Myna Fit migration (`specs/myna-fit.migration.md`).
- Visitors accept the required documents on the device before the quiz and the first use. The API enforces it, and the consent moves to the account at sign-in.
- `funnel.anonymousEntry` names the product's public screen; the quiz leads there in the "pay for proof" flow.
- **Next template gaps for Myna Fit:** GAP-2 (upload body limit), GAP-1 (AI/vision adapter), GAP-3 (R2), GAP-6 (product cron hook), GAP-7 (product app dependencies), GAP-8 (product navigation).

---

## 2026-10-12: Anonymous free uses ("pay for proof", D-042)

- Visitors can get the first real result before signing up, enforced on the server per device and per IP per day.
- Those uses move to the account at signup, and the product hook `claimAnonymousData` moves the results.
- It's off by default (`funnel.anonymousFreeUses: 0`). Myna Fit will be the first product to turn it on.

---

## 2026-10-12: Sell engine acceptance passed ✅

- **The human ran the full flow on production**, with the template as the dummy:
  1. Lander `/l/contoh/` with UTM tags.
  2. Consent "iklan".
  3. Quiz, then sign-in.
  4. Example feature (the first result).
  5. Paywall.
  6. Duitku sandbox VA payment.
- **Meta Events Manager → Test events:** `Purchase`, received from **Server**, **Processed**, event id `pay_3f1b…` (the payment id, for Pixel dedup).
- **OpenPanel:** the ordered funnel, first result → paywall view → checkout start → purchase.
- **Checked by the agent on production:**
  - No Pixel loads before consent. After consent: PageView and ViewContent on the lander, and Lead when the quiz completes.
  - The site's choice and attribution carry into the app (no second banner).
  - The funnel beacon logs no console errors.
- **`/admin` CAC/ROAS for test spend** is covered by `apps/api/test/economics.test.ts`.
- **Fixes and follow-ups:**
  - The consent banner sits below the screens and no longer covers page content.
  - `/launch-check` gained items 14–18: sell engine, Meta Pixel/CAPI, no test code on production, Meta domain verification, ad guardrails.
  - **Human:** remove `META_TEST_EVENT_CODE` from production (`SETUP_HUMAN.md` step 10.5).

---

## 2026-10-12: Template test Pixel set (sell-engine acceptance)

- `marketing.metaPixelId` is the template's own test dataset. `/new-product` clears it.
- Production now shows the "iklan" consent banner, and the Pixel loads only after a yes.
- CAPI stays off until the human sets `META_CAPI_TOKEN` (and `META_TEST_EVENT_CODE` for the test).

---

## 2026-10-12: `sharp` 0.35.5 security override (D-041)

- The remaining audit items are dev/build tooling. Three patches become eligible on 2026-10-14, 16 and 18.

---

## 2026-10-12: Sell engine checked in production

- **Lander `/l/contoh/` (Lighthouse 13.5, mobile, simulated slow 4G):**

  | Measure | Result |
  |---|---|
  | LCP | 1.5 s (target < 2.5 s) |
  | CLS | 0 |
  | TBT | 30 ms |
  | Performance | 98 |
  | Accessibility | 100 |

  SEO scores 66 because landers are `noindex` on purpose.
- **Fixed:** the site → app funnel beacon got `ERR_BLOCKED_BY_RESPONSE.NotSameOrigin` (CORP same-origin on `/api/events`). That route is now `cross-origin`; all others stay `same-origin` (D-033).

---

## 2026-10-11: Sell engine, Module 8: guardrails (branch `feat/ad-guardrails`)

- `CLAUDE.md` gained an "Ads and landers" section covering Meta Advertising Standards, the health/fitness/food rules, promising only what the product does, lander scent, consent-only tracking and server-only money events (D-040).
- **All 8 sell-engine modules are on `main`.** The rest of the flow is live in production, and the Meta parts stay off until a Pixel ID is set.
- **Still pending (human):** the acceptance test with a Meta test Pixel: CAPI Purchase in Events Manager test mode, using the template's production as the dummy (`SETUP_HUMAN.md` step 10).

---

## 2026-10-11: Sell engine, Module 7: playbooks (branch `feat/sell-playbooks`)

- New skills: `/spec-interview`, `/ad-hooks` (not `/hooks`, which is built in), `/creative-brief`, `/ad-test-plan`, `/funnel-diagnose` and `/explain`.
- The spec template gained a "Core loop & funnel" section (D-039).

---

## 2026-10-11: Sell engine, Module 6: unit economics in /admin (branch `feat/unit-economics`)

- Ad spend can be entered by hand or imported from an Ads Manager CSV.
- Per product and per campaign: CAC, ROAS D7/D30, AOV, renewal rate, LTV and LTV − CAC.
- A funnel view flags the first step below its benchmark, and a target-CAC calculator is included.
- Admins can mark a payment refunded (D-038).

---

## 2026-10-11: Sell engine, Module 5: result before paywall (branch `feat/result-paywall`)

- A free quota of the core action is enforced by the API (`requireAccessOrFreeUse`).
- Paywall placement is configurable: after the quiz, after the first result (the default), or after the quota.
- The paywall frames plans per week, highlights the 12-month plan with its saving, and lists the payment methods (D-037).

---

## 2026-10-11: Sell engine, Module 4: quiz onboarding (branch `feat/quiz`)

- The quiz is defined per product in `features/quiz.ts`: 5–8 single, multi or number steps, with a progress bar and back navigation.
- Answers are saved on the device, then attached after sign-in (`quiz_responses`). The quiz ends on "Rencana kamu siap" (D-036).

---

## 2026-10-11: Sell engine, Module 3: landers (branch `feat/landers`)

- `/l/<slug>/` landers come from one Markdown file each. The headline is the ad's hook, word for word, and one CTA leads to the quiz, with price framing per week (D-035).
- The example lander is `/l/contoh/`.

---

## 2026-10-11: Sell engine, Module 2: Meta Pixel + Conversions API (branch `feat/meta-capi`)

- A consent banner with an "iklan/marketing" toggle (site and app). The choice is recorded in `consents` and can be withdrawn from Akun.
- With consent: the Pixel handles top-of-funnel events, and CAPI sends Purchase/Renewal from the webhook, deduplicated by the payment id (D-034).
- **Human:** when the first product runs ads, set up the Meta Business portfolio, ad account, Pixel ID, CAPI token and test code (`SETUP_HUMAN.md` step 10).

---

## 2026-10-11: Sell engine, Module 1: funnel events and attribution (branch `feat/funnel-events`)

- The standard funnel events (`lp_view` … `purchase`, `renewal`, `refund`) go to OpenPanel and to a first-party `funnel_events` table (D-033).
- First-touch attribution (UTM tags plus `fbclid`) is captured on the first visit, carried from the site to the app, attached at sign-in, and copied onto every payment.
- The webhook records `purchase` or `renewal`.
- **Next:** Module 2 (Meta Pixel plus Conversions API with consent), then landers, quiz, free quota with paywall placement, unit economics in `/admin`, playbooks and guardrails.

---

## 2026-10-11: Phase 8 accepted ✅ (dummy built, tested end to end, deleted)

- **Built** `erdiprtm/catatan-harian` from `specs/catatan-harian.md`:
  - `new-product --execute`, then the first `/sync-template`;
  - `/build-from-spec`: notes table, API, screen, and an E2E acceptance path.
- **First production deploy passed.** The new Worker got its auth secret from CI (`--secrets-file`, D-027).
- **The human tested on the dummy's production:** sign in, write a note, free 7-day limit, trial, paid search, Duitku sandbox purchase, receipt.
- **The human deleted** the repo, 4 Workers and 2 D1 databases. The agent verified they are gone and the template is untouched. `factory.json` is back to its example entry.
- **The run found and fixed 9 template gaps** (PRs #20, #22, #23, #24; D-027, D-028):
  - CI auth secrets and the config gate;
  - feature UI strings;
  - UU PDP export and delete hooks;
  - slug, price and DSN assumptions in tests;
  - Worker types regeneration;
  - feature-message typing;
  - generator tests in product repos.
- **The dummy's "rate limited" failures were a credential mix-up.** The Global API Key had been stored as `CLOUDFLARE_API_TOKEN`; Cloudflare answers it with code 10429, not an auth error. The human replaced it with a scoped API Token and rolled the Global API Key. `/new-product` now warns about this (D-029).

## 2026-10-11: Phase 4 acceptance complete; Phase 8 dummy in progress

- **Phase 4 ✅** on production (`DUITKU_MODE=sandbox`). The human paid twice through Duitku POP:
  - 6 months by Virtual Account, using the sandbox simulator;
  - 12 months by ShopeePay QRIS, using the simulator with the merchant order id `pay_…`.
- Both payments were confirmed through the signed webhook, access was granted, and both receipt emails arrived.
- Duitku sandbox secrets are set on preview and production (as undeployed versions, activated by the next CI deploy).
- **Phase 8 dummy** (`erdiprtm/catatan-harian`, public):
  - `new-product --execute` created the repo, both D1 databases, and the CI secrets. The push to `main` skipped the deploy cleanly.
  - The first `/sync-template` worked.
  - Building the notes feature (API, table, screen, E2E acceptance path) found 8 template gaps, fixed in template PRs #20, #22, #23 and #24 (D-027, D-028).
  - The dummy's first PR (#1) is blocked by a Cloudflare API rate limit (code 10429) on creating its preview Worker. It was retried 3 times and will be retried later.
- **Follow-ups:**
  - Retry with backoff around wrangler calls in CI (rate limits).
  - Move template paywall tests off `/example` and the home screen, so products can replace both.
  - Upgrade to Workers Paid before the first real launch or the 5th product: Workers Free allows 5 cron triggers per account and 10 ms CPU per request.

## 2026-10-11: Sentry wired (branch `feat/sentry`, on top of `fix/payments-unavailable`)

- The human created the Sentry org and project (US region, error monitoring only), and the DSN is in `product.config.ts` (D-025).
- Worker (`withSentry` + `onError`, `nodejs_compat`) and web app (lazy `@sentry/browser`), production and preview only, with PII off and scrubbed.
- OpenPanel verified live: site and app send to `api.openpanel.dev/track` → 200 (PR #15).

---

## 2026-10-11: OpenPanel analytics wired (branch `feat/openpanel`, on top of Phase 9)

- The human created the OpenPanel project (allowed domains: production site and app). Its client ID is in `product.config.ts` (D-024).
- Standard events from the site and the web app, production only, with PII scrubbed and opaque-id identify.
- `pnpm verify` green: 191 unit/integration tests plus 8 E2E. App bundle +1 KB.
- After it deploys: confirm events in the OpenPanel dashboard (launch-check item 9).

---

## 2026-10-11: Phase 1 acceptance complete: Expo Go on a real iPhone ✅

- The sign-in screen renders natively with the product tokens. Sending a magic link reached the local API over LAN (`EXPO_PUBLIC_API_URL`).
- The test found that native styling was broken (duplicate css-interop instance), fixed by Metro singletons (D-023, on `feat/phase-9-hardening`).
- Signing in on native needs `@better-auth/expo`, which is Phase 10 by design.
- **Next:** open the Phase 2 PR and merge the stack in order.

---

## 2026-10-11: Phase 9 hardening plus the DOKU adapter (branch `feat/phase-9-hardening`, stacked on Phase 8); not merged

- **Security headers** on the API (Hono `secureHeaders`), the app HTML (`_headers`) and the site (Astro hash CSP plus `_headers`). There are no inline scripts on the site. Checked in a real browser: zero CSP violations. E2E asserts the app's headers (D-021).
- **Rate limits** (Workers rate limiting binding): checkout 10/min per user, webhooks 120/min per IP. **Body limit** 64 KB. Zod on every remaining input.
- **`scripts/check-bundle-secrets.mjs`** runs in `pnpm verify`.
- **`pnpm audit`** triaged: none of the 11 advisories is in the Worker runtime. `fflate` was patched; 4 more patches become eligible 2026-10-12 to 2026-10-18 (follow-up, listed in D-021).
- **`DokuProvider`** (DOKU Checkout, non-SNAP HMAC). FAILED is not final. An unconfirmed "paid" webhook now gets a 503 so any provider retries (D-022). SETUP_HUMAN step 3b is for products that pick DOKU.
- `pnpm verify` green: 188 unit/integration tests (api 52, core 41, config 5, site 5, scripts 85) plus 8 E2E.

**Branch stack:** phases 2 → 3 → 4 → 5 → 6 → 7 → 8 → **9**. The same human blockers as below apply. The template's own `/launch-check` comes after the merges, since most items check `main` and production.

**Follow-ups:**
- Overrides for sharp, source-map-js, shell-quote and http-cache-semantics once they are 14 days old.
- Re-measure the app with Lighthouse on the preview.

---

## 2026-10-11: Phase 7 admin (branch `feat/phase-7-admin`) and Phase 8 factory tooling (branch `feat/phase-8-factory`) built; not merged

- `/admin` (allowlist, metrics, revenue per Jakarta month, recent payments, manual grant, webhook log), with tests that check the numbers against the DB, plus E2E (D-020).
- Spec checker, `new-product` script (dry run default) with tests, 6 playbooks, `docs/TEMPLATE_SYNC.md`, `docs/SPEC_TEMPLATE.md` plus `factory.json` (cherry-picked), and the dummy spec `specs/catatan-harian.md`.
- `pnpm verify` green: 157 unit/integration tests (api 43, core 24, config 5, site 4, scripts 81) plus 7 E2E (3 consecutive clean runs; one sign-out race in the admin E2E was found and fixed).

**Unmerged branch stack, in merge order:**
1. `feat/phase-2-db`
2. `feat/phase-3-auth`
3. `feat/phase-4-billing`
4. `feat/phase-5-app-shell`
5. `feat/phase-6-site`
6. `feat/phase-7-admin`
7. `feat/phase-8-factory`

(`docs/spec-template-and-registry` is now included in phase 8 and can be deleted.)

**Blocked on 🧑 HUMAN:**
- Expo Go test (phase 1 acceptance, then the phase 2 merge).
- Resend key plus approval to set `BETTER_AUTH_SECRET` (phase 3).
- Duitku sandbox (phase 4).
- `SITE_URL` variable approval (phase 6).
- OpenPanel and Sentry accounts (rest of phase 7).
- Deleting the phase 8 dummy.

---

## 2026-10-11: Phase 6 (launch kit / site) built on branch `feat/phase-6-site` (stacked on Phase 5); not merged

- `apps/site` (Astro 7, Tailwind 4, shared tokens): landing, pricing, FAQ, SEO page template, privacy, terms (UU PDP templates with the TEMPLATE banner), contact, 404, sitemap, robots, OG images, JSON-LD (D-019).
- Standard analytics events plus PII scrubbing in `@factory/core/analytics`; the site wires the events (no-op until Phase 7).
- CI/CD: site preview per PR plus a production deploy with its own smoke test and site-only rollback.
- Lighthouse locally: site 100 SEO on every page type; app performance 79–82 after removing lucide (4.2 MB → 2 MB bundle), accessibility 95.
- `pnpm verify` green: 144 unit/integration tests (api 40, core 22, config 5, site 4, scripts 73) plus 6 E2E.

**Before Phase 6 can merge:** repo variable `SITE_URL=https://factory-template-site.erdiprtm.workers.dev`, via `gh variable set` (the agent can do it with approval), plus a Lighthouse re-check on the preview.

---

## 2026-10-11: Phase 5 (app shell) built on branch `feat/phase-5-app-shell` (stacked on Phase 4); not merged

- NativeWind v4, `packages/ui` (Reusables-style), and a theme generated from `product.config.ts` with light/dark/system (D-018).
- i18n provider (`id` default, `en`), navigation bar, and every screen rebuilt mobile-first.
- Akun page: status, history, renew, language, theme, UU PDP data export, account deletion.
- `pnpm verify` green: 137 unit/integration tests (api 40, core 19, config 5, scripts 73) plus 6 Playwright E2E tests. These include the Phase 5 acceptance flow (trial → gated → simulated expiry → paywall → purchase → access restored) and the Akun flow (status, history, language persists, JSON download, delete).
- Visual check in a mobile viewport: light and dark themes render with the product tokens.

**Pending:** Lighthouse on the preview (after the merges), and the Expo Go native render (human).

---

## 2026-10-11: Phase 4 (billing) built on branch `feat/phase-4-billing` (stacked on Phase 3); not merged

- `PaymentProvider` interface, `DuitkuProvider` (POP, HMAC-SHA256 per the Apr 2026 docs), and `FakeProvider` (D-017).
- Checkout, webhook (idempotent, confirmed with the provider, receipt email), status polling, history, and trial endpoints. `requireAccess` middleware plus the example paid feature.
- Cron (production only): pending-payment expiry plus 7-day, 1-day, and on-expiry reminders, each sent once.
- App: pricing screen (no prices or links on native), paywall, billing return page that polls, example feature.
- `pnpm verify` green: 130 unit/integration tests (api 35, core 19, config 5, scripts 71) plus 4 Playwright E2E tests (sign-in ×2, trial unlock, purchase via the fake payment page).

**Before Phase 4 can merge (🧑 HUMAN):**
- Duitku sandbox account, with the merchant code and API key set via `wrangler secret put` (SETUP_HUMAN step 3).
- Enable the payment channels in the Duitku project.
- After the preview deploy: one VA payment (sandbox simulator) and one e-wallet/QRIS payment, then confirm access was granted (Phase 4 acceptance).

**Branch stack, in merge order:**
1. `feat/phase-2-db`
2. `feat/phase-3-auth`
3. `feat/phase-4-billing`

Plus the independent `docs/spec-template-and-registry`.

---

## 2026-10-11: Phase 3 (auth) built on branch `feat/phase-3-auth` (stacked on Phase 2); not merged

- Better Auth with magic link (plus Google when configured), auth tables in D1, D1-backed rate limits, versioned UU PDP consent gate, sign-in, consent and protected screens, sign-out (D-016).
- Email adapter `@factory/core/email`: Resend, plus capture for dev/test (D-004).
- `pnpm verify` green including E2E: 107 unit/integration tests (api 20, core 11, config 5, scripts 71) plus 2 Playwright tests.
- Live browser check on `wrangler dev`: sign-in → magic link → consent → home → sign-out.
- Smoke checks extended (`/sign-in`, signed-out `/api/me`), so a deploy without `BETTER_AUTH_SECRET` fails and rolls back.
- Also on branches: `docs/OPERATIONS.md` (on `feat/phase-2-db`); `docs/SPEC_TEMPLATE.md` + `factory.json` (on `docs/spec-template-and-registry`).

**Order of merging.**
1. Phase 1 Expo Go test (human).
2. `feat/phase-2-db` PR.
3. `feat/phase-3-auth` PR, rebased by merging main.
4. The spec-template docs (Phase 8 material) any time after that.

**Before Phase 3 can merge (🧑 HUMAN plus agent):**
- [ ] `BETTER_AUTH_SECRET` set on production and preview. The agent can generate and set it with `wrangler secret put`, which needs the human's approval prompt.
- [ ] Resend API key, set as the `RESEND_API_KEY` secret by the human (SETUP_HUMAN step 7).
- [ ] Google OAuth client with the two redirect URIs in SETUP_HUMAN step 4 (optional for merge; enables Google sign-in).
- [ ] Acceptance on the real preview: the human signs in with a magic link (and Google on production).

---

## 2026-10-11: Phase 2 (database) built on branch `feat/phase-2-db`; not merged yet

Phase 1 acceptance is complete except the human's Expo Go phone test. Per Operating rule 1, Phase 2 is prepared on a branch and its PR opens after that test.

- **Rollback drill passed** (PR #5 fixed the post-rollback check path; run 38111041768). The deploy went out, the smoke test failed on purpose, auto-rollback ran, the live version was verified as the target `93739ba3…`, and incident #6 was opened, then closed as a drill. The first drill (run 38110730393) had found the path bug; the rollback itself had worked.
- **`packages/db`:** Drizzle schema for the 5 core tables, the first migration `20261011041937_core_tables.sql`, a dev seed, and a README covering how products add tables. D1 databases were created (prod + preview) and bound in `wrangler.jsonc`.
- **`packages/core/entitlements`:** access check, trial-once, extend-never-overlap, idempotent payment grant, admin grant (D-015).
- **`pnpm verify` green:** 92 tests (api 10 incl. 8 on real local D1, core 6, config 5, scripts 71). Local migrate and seed work.
- **When merged:** CI migrates the preview D1 on the PR, and `deploy.yml` takes the first real Time Travel bookmark and migrates production. This is the first real exercise of the D1 steps.

---

## 2026-10-11: Phase 1 checkpoint done; first PR through the pipeline

- Public repo https://github.com/erdiprtm/factory-template created. `scripts/setup-github.sh` applied: squash-only, auto-merge, delete-branch-on-merge, `PRODUCTION_URL`, and the `main` ruleset (active; works on the free plan because the repo is public).
- Secrets `CLOUDFLARE_ACCOUNT_ID` (set by the agent) and `CLOUDFLARE_API_TOKEN` (pasted by the human via `gh secret set`; the agent never saw it). Token: the "Edit Cloudflare Workers" template plus D1:Edit.
- The bootstrap push to `main` ran `deploy.yml` before configuration existed. It failed at "Check configuration" and opened incident #1 as designed. Closed with an explanation.
- **PR #2 went fully hands-off.**
  - `verify` ✅.
  - `preview` ✅: CI bootstrapped the preview Worker, uploaded alias `pr-2`, smoke-tested it, and posted the sticky comment. https://pr-2-factory-template-preview.erdiprtm.workers.dev/api/health returns `env: preview`.
  - It auto-merged, then `deploy.yml` deployed production: version `6c443ae4…`, commit `dcdc88a`, smoke test ✅. https://factory-template.erdiprtm.workers.dev serves the app, and `/api/health` returns `env: production`.
  - A brand-new workers.dev hostname answered `error code: 1042` for its first seconds. The smoke test's retries absorbed this (attempt 3 passed).
- Validated against real Cloudflare output: `versions upload --var` plus alias URL parsing, `deployments status --json` (first deploy correctly reported "none"), a token with Workers Scripts Edit could create both Workers, and the ruleset plus auto-merge work on the free plan for a public repo.
- PR #3 adds a `rollback_drill` input to `deploy.yml` for the rollback proof.

## 2026-10-11: Phase 1 local scaffold green; waiting on 🧑 HUMAN checkpoint

**Done**
- **Monorepo:** pnpm 12.7.0 workspaces + Turborepo 2.11.4, strict TS 6.0.3, Biome 2.5.14. The 14-day version rule is enforced by pnpm (`minimumReleaseAge`), and versions are kept in the catalog (D-012, D-014).
- **`apps/api`:** Hono Worker with `GET /api/health` → `{status, env, commit, version}`. It serves `apps/app/dist` with SPA fallback (only `/api` and `/api/*` run the Worker), has dev-only localhost CORS, and gets its types from `wrangler types`. Tested with `@cloudflare/vitest-plugin` (2 tests).
- **`apps/app`:** Expo SDK 57 + Expo Router (`src/app`), React Query, Hono RPC client, minimal i18n (`id`/`en`). `app.config.ts` reads `product.config.ts`. The web export (`single`) builds.
- **`product.config.ts` + `packages/config`:** Zod-validated `defineProduct` (5 tests).
- **Script tests in Vitest:** migration gate (8) and guard hook (63).
- **`pnpm verify` green locally:** lint, migration check, typecheck, 78 tests, build.
- **Live local check:** `wrangler dev` plus the smoke test pass; deep link `/akun` → `index.html`; `/api/nope` → 404; the browser shows "Selamat datang / Server terhubung / Versi …".
- Also: `CLAUDE.md` written, workflows skip D1 steps until migrations exist (Phase 2), `.dev.vars.example` added.

**Waiting on the human (Phase 1 checkpoint)**
1. Repo name and visibility, then the agent runs `gh repo create` and `scripts/setup-github.sh`.
2. Create the Cloudflare API token and run `gh secret set CLOUDFLARE_API_TOKEN` (`SETUP_HUMAN.md` step 9).
3. Test in Expo Go on a phone (step 8). Do it soon: Expo Go drops SDK 57 when SDK 58 goes stable.

**Remaining Phase 1 acceptance after the checkpoint**
- [ ] Push, open the first PR. CI must pass `verify` + `preview`, and the PR comment must show a working preview URL with the health check.
- [ ] Merge → production deploy + smoke test (first deploy; there is no rollback target yet).
- [ ] Prove the rollback path once (deliberately failing smoke test).
- [ ] Confirm the GitHub plan allows the ruleset (D-007).

**Not done yet (Phase 1 optional):** the Claude Code Stop hook that runs `pnpm verify`. Skipped for now: verify takes ~30 s+, and a Stop hook on every turn end would slow normal conversation. Definition of done plus CI already enforce it. Revisit later.

---

## 2026-10-11: Phase 0 accepted ✅

- Node v24.21.0 (Homebrew `node@24`), pnpm 12.11.2 (standalone installer), git 2.50.1, gh 2.102.0, wrangler 4.149.0 (via npx; project-pinned in Phase 1).
- git identity: Erdi Pratama <erdiprtm@gmail.com>; `gh auth setup-git` done.
- `gh`: logged in as `erdiprtm`, scopes `gist, read:org, repo, workflow`. The token has no `user` scope, so the plan name can't be read via `gh api user`; Phase 1 finds out from the ruleset call.
- Cloudflare: account `f9b33b2c2aa81960b4d3144f45e4065e` (erdiprtm@gmail.com), workers.dev subdomain `erdiprtm.workers.dev`. Wrangler OAuth login works. The human did **not** connect Cloudflare's GitHub integration (Workers Builds), on purpose: deploys go only through GitHub Actions (D-005).
- Next: Phase 1.

---

## 2026-10-11: Blueprint v4 adopted; automated-delivery safeguards set up ahead of Phase 1

**State:** still waiting on 🧑 HUMAN for Phase 0 (`docs/SETUP_HUMAN.md` steps 0–2). Tooling re-checked: Node, pnpm, gh, and Homebrew are still missing.

**Blueprint v4 changes that affect the plan**
- Delivery is fully automated: agent PRs auto-merge on green, `main` auto-deploys to production with a smoke test and auto-rollback. There is no human approval step.
- The app frontend is now **Expo + React Native Web + Expo Router + NativeWind + React Native Reusables** (`apps/app`, replacing `apps/web`), so it is native-ready. A web-to-app funnel (Section 6b) adds the store sources `app_store`/`play_store` to the entitlement enum.
- Phase 1 now also needs proof that the app runs in Expo Go on a phone (added as `SETUP_HUMAN.md` step 8).
- Phase 5 Lighthouse performance target is ≥ 80 for the app (the site still needs ≥ 90/95). Phase 10 (native apps) only starts when the human asks.

**Done (user-requested, ahead of Phase 1)**
- `.claude/settings.json`: allow/ask/deny permissions plus a fail-closed PreToolUse hook `.claude/hooks/guard-destructive.sh`. The hook passes 64 test cases and was live-verified blocking `git -C . push --force` in this session. (D-006)
- `.github/workflows/pr.yml` (`verify` → `preview` on a separate preview Worker → smoke test → sticky PR comment) and `.github/workflows/deploy.yml` (verify → live version record → D1 bookmark → migrations → deploy → smoke → auto-rollback → incident issue). YAML syntax checked; actions pinned by SHA. (D-005, D-008, D-009, D-011)
- `scripts/smoke-test.mjs` + `scripts/smoke-checks.json` (tested against a mock server: pass, wrong commit, server down).
- `scripts/check-migrations.mjs` expand/contract gate (8 scenarios tested). (D-010)
- `scripts/setup-github.sh`: auto-merge, squash-only, `PRODUCTION_URL` variable, `main` ruleset. (D-007)
- `.gitignore`. `docs/SETUP_HUMAN.md` updated for v4.

**Must be validated in Phase 1 (cannot run before the monorepo and accounts exist)**
- [ ] Create `.nvmrc` (exact Node 24 version) and root `package.json` with a `packageManager` pin; the workflows depend on both.
- [ ] Wire `check-migrations` into `pnpm verify`; port its 8 scenarios and the hook cases into Vitest.
- [ ] `/api/health` returns `{ status: "ok", commit: env.COMMIT_SHA }`.
- [ ] Confirm `wrangler versions upload` accepts `--var` and prints the `pr-<n>` alias URL the workflow parses.
- [ ] Confirm the JSON shapes of `wrangler deployments status --json` and `wrangler d1 time-travel info --json` used by `deploy.yml`.
- [ ] Check the GitHub plan (`gh api user --jq .plan.name`) and run `scripts/setup-github.sh`. If the ruleset is refused: public repo or GitHub Pro (Student Pack).
- [ ] Prove a rollback once (deliberately failing smoke test on a throwaway change). This is required by launch-check item "rollback path verified".
- [ ] Write `CLAUDE.md` with the PR → auto-merge → deploy flow, the hard rules, and "use Write/Edit, not heredocs, for text that names blocked commands".

**Known consequences**
- Phase 8's "delete the dummy product and repo" is a human step: deletes are denied for the agent by design (D-006).
- A D1 restore is never automatic (D-009).

**Next**
- After "lanjut": re-check the Phase 0 acceptance items below, then start Phase 1.

---

## 2026-10-11 — Phase 0: Prerequisites and human setup

**State:** waiting on 🧑 HUMAN (`docs/SETUP_HUMAN.md` steps 0, 1, 2).

**Done**
- Tooling check on the dev machine (macOS 26.6.2, Apple Silicon):
  - present: git 2.50.1, Xcode Command Line Tools, bun 1.4.2 (not used by the template)
  - missing: Homebrew, Node.js, pnpm, GitHub CLI, Wrangler
  - leftover `gh` config shows a past login as `erdiprtm`. Validity is unknown until `gh` is installed.
  - global git `user.name` / `user.email` are not set
- Wrote `docs/SETUP_HUMAN.md` (Bahasa Indonesia), covering tool install plus the 7 account setups, checked against current official docs.
- Wrote `docs/DECISIONS.md` D-001 to D-004 (Node 24, Homebrew, project-local Wrangler, Resend for email).
- Copied `FACTORY_BLUEPRINT.md` into the repo root.

**Phase 0 acceptance (pending human)**
- [ ] `node --version` → v24.x
- [ ] `pnpm --version` → prints a version
- [ ] `gh auth status` → logged in, `workflow` scope present
- [ ] `npx wrangler whoami` → shows account
- [ ] `git config --global user.name` / `user.email` set

**Open questions for later phases**
- Phase 3: Workers preview URLs change per version, and Google OAuth needs exact redirect URIs. Plan: deploy previews with a stable preview alias (or Better Auth's OAuth proxy). Decide and document in Phase 1/3.

**Next**
- After the human says "lanjut": re-run the acceptance checks above, then start Phase 1 (monorepo, tooling, CI, `CLAUDE.md`).
