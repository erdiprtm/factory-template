# cpns-app — Spec v1

> Working name and slug `cpns-app`. The planned brand "dapatkerja" is taken as a domain, so the brand and domain are chosen in parallel before launch. Source PRD: "PRD: dapatkerja, latihan tes masuk kerja" (claude.ai/artifact/7qQyVrbekzcd7Ws5NmyqBV, 2026-11-28). The PRD stays the long-term direction. This spec is v1 only.

## One-liner
A mobile-first tryout web app that helps CPNS applicants raise their SKD score. Questions always come from the AEF engine, and TIU questions are always new.

## Target user & problem
- **Who:** CPNS 2026 applicants. Most are fresh graduates and young workers aged 21–35, practising on their phones.
  - Registration runs 27 Nov – 21 Dec 2026 (check SSCASN for the closing date).
  - Administration results come out 5–8 Jan 2027.
  - SKD runs 2–21 Feb 2027.
- **Pain:** they must pass the TWK, TIU and TKP passing grades but don't know where they are weak.
  - Bank-based tryouts can be memorised, and answers get shared.
  - TIU (number series, arithmetic, logic) needs practice on questions they haven't seen.
- **Today:** Ambis.id and other bank-based tryouts, PDF question collections, YouTube, and Telegram groups. We don't compete on the number of questions. We win on TIU questions that are always new and on quick-method explanations.

## Core features (v1 — max 3)
1. **Cek Level** (the entry point and the most polished screen).
   - 8 mixed SKD questions from AEF, with a strict timer, **without sign-in** (anonymous cookie session).
   - Result: a score of 0–100 with strengths and weaknesses per section, labelled "skor latihan, bukan hasil tes resmi".
   - A shareable 9:16 card (IG Story/WA) with the score, one strength, one weakness and "cek levelmu". It carries no personal data.
   - "Simpan hasilmu" asks for sign-up after the result, never before it.
2. **Simulasi SKD**, a CAT-style tryout.
   - Full format: TWK 30, TIU 35, TKP 45 = 110 questions. Check the official 2026 format and duration before these become constants.
   - Total timer counted on the server, question-number navigation, "ragu-ragu" flag, one-tap A–E answers.
   - Answers are kept locally if the connection drops and sent when it returns.
   - The result page is the **main paywall**:
     - score per section against the general-track passing grades, TWK 65 / TIU 80 / TKP 166 (KepmenPANRB 674/2026), shown "sebagai acuan; cek ambang formasimu di pengumuman resmi";
     - "3 fokus berikutnya", the three lowest-accuracy topics;
     - full explanations are locked for free users.
   - One short free tryout (~30 questions, proportional across sections). Full simulations are paid.
3. **Latihan harian.**
   - **Soal Harian:** 5 questions a day with instant feedback and a streak. Free.
   - **Belajar:** practice per section and topic, no timer, with right/wrong and the quick-method explanation after each answer. Paid after 5 free explanations.
   - Wrong answers from any mode go to a "daftar ulang" that can be practised again.

## Core loop & funnel
- **Core loop:** practise SKD questions (Soal Harian, Belajar or Simulasi) → see the score and explanations → practise the weakest section again. Suggested flow: Cek Level → Belajar → Simulasi → back to the weak section → Simulasi again.
- **First 30 seconds:** short video or ad → lander `/l/<slug>` with the ad's hook word for word → Cek Level starts at once without sign-in → result + share card → "simpan hasilmu" (sign-up) → free short tryout → paywall on the tryout result.
- **The "aha":** the Cek Level result, before anything is asked: a score per section, the weakest section, and how far it is from the passing grade ("TIU-mu 62, ambang 80. Fokus deret angka dan perbandingan.").
- **Why they come back tomorrow:** Soal Harian (5 new questions every day) and its streak, the SKD date counting down, and the weak sections waiting in "daftar ulang".
- **Quiz:** the core quiz carries the 8 Cek Level questions (AEF questions, not personal questions), then 2 short questions that personalise the result:
  1. jalur: umum, cumlaude/diaspora, disabilitas/Papua (sets which passing grades are shown);
  2. first name (for the result and the card).
- **Free uses before the paywall:**
  - anonymous: Cek Level only;
  - signed in: 1 short tryout, Soal Harian every day, 5 Belajar explanations, 7 days of history;
  - the paywall shows on the tryout result, on locked explanations, and when a second tryout is started.
- **First ad hooks** (Meta standards apply; no personal attributes about the viewer, no "pasti lolos"):
  - "Untuk yang sedang persiapan SKD CPNS 2026, dapatkan skor TWK, TIU dan TKP-mu dalam 5 menit."
  - "Untuk yang ingin tahu bagian SKD mana yang paling lemah, dapatkan 3 fokus latihanmu dalam 5 menit, tanpa daftar."
  - "Untuk yang bosan soal TIU itu-itu saja, dapatkan soal deret dan hitungan yang selalu baru, mulai hari ini."
  - "Untuk yang lolos administrasi CPNS, dapatkan tryout SKD lengkap ala CAT dengan pembahasan cara cepat, hari ini juga." (for the 5–8 Jan moment)

## Paid vs free
- **Free:** Cek Level, 1 short tryout, Soal Harian + streak, 5 Belajar explanations, 7 days of history. No trial and no automatic renewal.
- **Paid (1 or 3 months, prepaid, same features):** unlimited Simulasi SKD, Belajar per section and topic, all explanations, "3 fokus berikutnya", "daftar ulang", full history.
  - Renewal uses the template's early-renewal carry-over with reminder emails (an H-3 reminder).

## Plans & prices
- 1 bulan: Rp39.000 (≈ Rp9.000/minggu)
- 3 bulan: Rp79.000 (≈ Rp6.100/minggu), highlighted
- **Introductory price** (template founder price, D-116): 1 bulan Rp29.000 and 3 bulan Rp59.000 for the **first 300 buyers of each plan**. It is shown clearly, with no fake struck-through price (Erdi, 2026-12-07).
  - The PRD also wants introductory buyers to keep that price on renewal. Check whether the template's founder price supports this; if not, record it as a template gap.
- The template says "6 and 12 months". cpns-app uses 1 and 3 (the config accepts any `months`, as Myna Run's 3 and 6 do). This is a PRD decision by Erdi.
- **Payments: Piti** (piti.id, processed by the licensed PJP Manjo) **as the main provider, DOKU as the fallback** (Erdi, 2026-12-07).
  - QRIS is free up to Rp100.000 per payment, so every plan pays Rp0 in QRIS fees.
  - Piti is **not in the template yet.** Add it as a template provider first (create payment + signed `payment.paid` webhook, HMAC-SHA256, test mode with `lbp_test_` keys), then sync it into this product.
  - Until Piti is live (template provider + Erdi's business verification), the config uses DOKU.
  - The merchant fee is never charged to the buyer for QRIS.
- The PRD's Mayar is not used in v1.

## Data the product stores
- **Not sensitive** (no health, children, finance or precise location), so `legal.sensitiveDataConsent: false`.
- Account: email, sign-up date, traffic source (UTM), chosen jalur, first name.
- Practice data, keyed to the user, or to an anonymous cookie session that is attached on sign-up:
  - sessions: mode, seed, start and end time on the server;
  - answers: question id + version, chosen option, points, time taken;
  - streak and "daftar ulang".
- AEF's store rows in the app's own D1: served questions (with keys, **server only**), question stats and reports ("Laporkan soal").
- Template data: consent, entitlements, orders/payments with webhook payloads, funnel events.
- No WhatsApp number in v1 (reminders by email).

## Content & data sources
- **All questions come from AEF** (`@aef/engine`, github.com/erdiprtm/aef). The app never makes questions.
  - TIU: generated by code, about 390k unique, levels 1–5.
  - TWK: 299 published, from AEF's bank checked by two independent checkers.
  - TKP: 130 published, covering all six aspects. TKP options score 1–5.
- **Calls:**
  - `getQuestions({ brand: "dapatkerja", exam: "SKD CPNS", section, count, seed, excludeIds })`, `getQuestion`, `toClientQuestion`, `scoreAnswer`, `submitStats`, `reportQuestion`.
  - The brand string "dapatkerja" is only a label in AEF and can be renamed later.
- **Hard rules:**
  - Answer keys and TKP option scores never reach the browser. Browsers get only `toClientQuestion()`, and grading (`scoreAnswer`) runs on the server at submit.
  - Exam time is counted on the server.
  - Figural questions render `question.figure` / `option.svg` as images, with `option.text` as the alt text.
- **Integration:**
  - Until about 10 Dec, the API installs AEF as a library (git dependency on erdiprtm/aef; the pnpm release-age rule stays).
  - AEF then becomes its own Cloudflare Worker with the same call shapes. All AEF calls go through one adapter in `apps/api/src/features/`, so the switch is one place.
  - AEF never imports app code.
- **Prefer unseen questions** (`excludeIds`). When the TWK/TKP bank can't fill a request (AEF throws `AefError`), repeat the questions the user got wrong first, then the oldest seen.
  - 130 TKP questions are less than 3 full simulations without repeats.
- **Scoring:** SKD rules from AEF's `scoreAnswer`: TIU and TWK 5 or 0, TKP 1–5 per option. Passing grades per jalur:
  - umum: TWK 65, TIU 80, TKP 166;
  - cumlaude/diaspora: total 311 and TIU 85;
  - disabilitas/Papua: total 286 and TIU 60.
  - Verify against KepmenPANRB 674/2026 before they become constants.
- **Explanations:** from AEF's question records ("pembahasan cara cepat"). The app writes none.
- **"Laporkan soal"** on every explanation goes to `aef.reportQuestion`, and answers go to `aef.submitStats`.
- **Claims not allowed until true:** "SKD lengkap", "soal selalu baru" for TWK/TKP (only TIU is generated), "pasti lolos", and anything that looks like an official test result.
- **No generative AI in the app** in v1.

## Out of scope for v1
- Psikotes kerja (verbal, numeric, logic), Kraepelin/Pauli: AEF has no such questions yet.
- Percentile against other users, and "Latihan Fokus" auto-picked from the Simulasi result (Phase 3 in the PRD).
- AI interview add-on, affiliate program.
- Other exams: PPPK, kedinasan, BUMN, UTBK, LPDP/Garuda, JFT-Basic, everything in the PRD's catalog §13.
- Mayar, WhatsApp reminders, TikTok Pixel (Meta Pixel via the template only).
- Native store apps. Web first; the template stays native-ready.
- Free-text answers (multiple choice A–E only).

## Launch & distribution
- **Launch date:**
  - Cek Level + lander + Soal Harian live as soon as possible, target **before 21 Dec 2026**.
  - Simulasi, paywall and payment live **before 5 Jan 2027** (administration results).
  - SKD runs 2–21 Feb 2027.
- **First channels:**
  - organic short videos (20–30 s: 3 s hook, question, 5–10 s timer, answer + explanation, CTA to Cek Level);
  - Meta retargeting at about Rp2–3jt/month ("selesai quiz belum daftar", "selesai tryout belum bayar"), especially 5–8 Jan;
  - SEO lander for SKD CPNS.
  - Prospecting ads only after cost per payer is proven under about Rp55.000.
- **Success metric at day 30:**
  - finished Cek Level → sign-up ≥ 10%;
  - finished Cek Level → paid ≥ 2,5%;
  - ≥ 40% of payers choose 3 bulan.
- **Gate 21 Dec 2026:** if finished-quiz → sign-up is under 10%, fix the funnel before adding features.
- **Kill criteria at day 60 (21 Feb 2027, last SKD day):** fewer than 75 paying users, or a net loss (ads + costs) above Rp10.000.000. Then stop the ads and decide with Erdi whether to pivot to psikotes kerja or stop. (Erdi asked for a lenient criterion on 2026-12-07.)

## Open questions
- **Brand and domain** (dapatkerja.id/.com are taken), IG/TikTok handles, and a PDKI trademark check. Chosen in parallel before launch; only the site copy and config change.
- **Piti:**
  - business verification documents, review time, whether NPWP/NIB is needed;
  - whether digital education products are allowed;
  - which entity is the merchant (perorangan, or PT Musim Panen Harmonis).
  - Erdi asks Piti.
- Official SKD 2026 format: question counts per section, total duration, TKP aspects, and passing grades per jalur (KepmenPANRB 674/2026).
- When AEF moves to its own Worker (~10 Dec): its URL, auth between Workers, and whether the AEF store rows stay in the app's D1.
- Whether introductory-price buyers keep the price on renewal (template founder price).
- Who reviews reported TWK/TKP questions after launch (the AEF side).
