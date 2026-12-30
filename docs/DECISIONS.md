# Decisions

Short records of non-trivial choices. Newest at the bottom. Format: context, decision, alternatives considered.

---

## D-001 — Node.js 24 LTS for local tooling (2026-10-11)

**Context.** The blueprint asks for the current Node LTS. On 2026-10-11, Node 24 is Active LTS (active support ends ~2026-10-20). Node 26 (released 2026-05-05) is scheduled to become Active LTS in late October 2026. Production code runs on Cloudflare's `workerd`, so Node only powers local tooling (Vite, Astro, Wrangler, Vitest, Playwright).

**Decision.** Install Node 24 LTS on the dev machine. In Phase 1, set `engines.node` to `>=24` so Node 26 works too. Revisit once Node 26 is Active LTS and the pinned toolchain supports it.

**Alternatives.** Node 26 now (not yet LTS on this date). Node 22 (Maintenance LTS, older).

## D-002 — Tool installation via Homebrew on macOS (2026-10-11)

**Context.** The machine has git and Xcode Command Line Tools but no package manager, Node, pnpm, or `gh`.

**Decision.** Homebrew for `node@24` and `gh`; pnpm via its official standalone installer (`get.pnpm.io`). The repo will pin the exact pnpm version through the `packageManager` field in Phase 1, so the global pnpm version does not matter.

**Alternatives.** Official Node `.pkg` installer plus GitHub CLI `.pkg` (no single updater). nvm/fnm (extra shell setup). Corepack (no longer bundled from Node 25 on).

## D-003 — Wrangler installed per project, not globally (2026-10-11)

**Context.** Cloudflare recommends installing Wrangler locally in each project so every contributor and CI run uses the same version.

**Decision.** Wrangler becomes a pinned devDependency of the workspace in Phase 1. Before the repo exists, the human logs in with `npx wrangler login`. The OAuth login is stored per user, so it carries over to the project-local Wrangler.

**Alternatives.** Global `npm i -g wrangler` (version drift between machine and CI).

## D-004 — Email provider: Resend, behind an adapter (2026-10-11)

**Context.** The blueprint says to use Cloudflare's email sending if it is generally available on the account, and Resend otherwise. As of 2026-10-11, Cloudflare Email Service's sending feature is in **public beta** (since 2026-04-16), and sending to arbitrary recipients requires Workers Paid. It is not GA.

**Decision.** Use Resend as the v1 email provider. Implement an `EmailProvider` interface in `packages/core` with a `ResendProvider`. A `CloudflareEmailProvider` can be added later with a config switch.

Known constraint: without a verified domain, Resend only delivers to the Resend account owner's address. That is enough for preview testing by the human. Each product needs a verified sending domain before launch (it becomes a `/launch-check` item).

**Alternatives.** Cloudflare Email Service (beta, needs Workers Paid). Postmark and Amazon SES (also fine; Resend has the simplest HTTP API for Workers and a free tier of 3,000/month, 100/day).

Sources: https://developers.cloudflare.com/email-service/, https://developers.cloudflare.com/changelog/post/2026-04-16-email-sending-public-beta/, https://resend.com/pricing

## D-005: Fully automated delivery, no human approval (2026-10-11)

**Context.** Blueprint v4 replaces the human-approved production deploy with full automation (Operating rule 6, Phase 1 CI, Section 8 hard rules, Sections 11–12). The human now acts only on accounts, credentials, payments, legal review, and the production payment switch.

**Decision.** The agent commits to a feature branch, pushes, opens a PR, and runs `gh pr merge <n> --auto --squash`. GitHub merges when the required checks `verify` and `preview` pass. Every push to `main` deploys to production through `.github/workflows/deploy.yml`. Automated safeguards replace the approval step:

1. `pnpm verify` and the migration gate on the PR and again on `main`.
2. An isolated preview with a smoke test on every PR (D-008).
3. A D1 Time Travel bookmark before production migrations (D-009).
4. A post-deploy smoke test that checks the live commit SHA.
5. Automatic rollback to the previously live Worker version if the smoke test fails, plus an incident issue.
6. Expand/contract migrations, so a code rollback always works on the new schema (D-010).
7. A local permission guard against destructive commands (D-006) and server-side branch rules (D-007).

**Alternatives.** A GitHub environment with required reviewers (the blueprint v1 design, now removed). Merge queues (unnecessary for one agent working serially).

## D-006: Claude Code permissions, allowlist plus destructive-command guard (2026-10-11)

**Context.** Rule 6 asks for routine commands to run without prompts and destructive ones to stay denied. The Claude Code permissions docs (code.claude.com/docs/en/permissions) say: deny beats ask beats allow; `*` may appear anywhere; deny rules match any subcommand of a compound command. They also say Bash rules are *not* a security boundary: `git -C . push --force` or `sh -c '…'` get past a plain force-push rule.

**Decision.** Three layers in the committed `.claude/settings.json`:
- **allow:** `git`, `gh`, `pnpm`, `node`, `wrangler`, `npx wrangler`.
- **ask:** risky but legitimate actions (`git reset --hard`, `pnpm dlx`, `gh repo create/edit`, `gh secret/variable set`, ruleset and branch-protection API calls, `wrangler secret`, `wrangler rollback`).
- **deny:** force pushes, pushes to or deletion of `main`, history rewrites (rebase, filter-branch, filter-repo), `gh repo delete/archive/rename`, visibility changes, `gh api` DELETE, `gh pr merge --admin`, printing or removing the GitHub token, deleting GitHub secrets or variables, disabling workflows, any wrangler deploy / versions deploy / delete (every invocation form), remote D1 `execute`/`migrations apply`, D1 `time-travel restore`, `pnpm deploy`, `rm -rf /` and `~`, plus reads of `.dev.vars*`, `.env*`, and the gh/wrangler credential files.

On top of that, a PreToolUse hook (`.claude/hooks/guard-destructive.sh`, configured fail-closed) matches the same classes on the normalized full command text, so rephrasings are caught too. Its test suite covers 41 blocked and 23 allowed commands.

**Consequences.**
- Deleting cloud resources and restoring D1 are human-only. That includes Phase 8's cleanup of the dummy product: the agent prints the exact commands and the human runs them.
- Local production deploys are impossible by design; production changes only via CI.
- The hook scans whole command text, so a Bash heredoc that merely *mentions* a blocked command is blocked too. Agents write files with the Write/Edit tools, not heredocs.

**Alternatives.** Allow-only with no deny list (no protection). `bypassPermissions` mode (no guard at all). The sandbox (stronger OS-level isolation, but it adds friction to wrangler/gh network use; revisit if needed).

## D-007: Branch ruleset plus agent-enabled auto-merge (2026-10-11)

**Context.** Auto-merge only waits when `main` has required checks. A merge or push made with the workflow `GITHUB_TOKEN` does not trigger new workflow runs (GitHub docs), so a workflow that merges PRs itself would never trigger the production deploy.

**Decision.** `scripts/setup-github.sh` (run once in Phase 1, with the human approving the ask-listed calls):
- turns on auto-merge and delete-branch-on-merge, squash merges only;
- sets the `PRODUCTION_URL` Actions variable;
- creates a `main` ruleset: no deletion, no force push (non-fast-forward), PRs required with 0 approvals, required checks `verify` and `preview`, no bypass actors.

The agent enables auto-merge from its own `gh` session (`gh pr merge --auto --squash`). The merge then counts as the human's account and triggers `deploy.yml`. `strict_required_status_checks_policy` is off so PRs don't stall waiting for branch updates; `main` is re-verified before every deploy anyway.

**Open item.** GitHub's docs are ambiguous about rulesets on private repos for GitHub Free accounts. Phase 1 checks `gh api user --jq .plan.name`. If the ruleset call is refused, the options are: public repo, or GitHub Pro (free via the Student Developer Pack).

**Alternatives.** A workflow that merges with a PAT or GitHub App token (another long-lived secret). Classic branch protection (rulesets are the newer, API-friendlier equivalent).

## D-008: Previews on a separate Worker and D1 database (2026-10-11)

**Context.** `wrangler versions upload` on the production Worker would give the PR code production bindings, including the production D1.

**Decision.** `apps/api/wrangler.jsonc` defines the top level as **production** (Worker `<slug>`, D1 `<slug>-prod`, binding `DB`) and `env.preview` (Worker `<slug>-preview`, D1 `<slug>-preview`, same binding name). Each PR uploads a version to the preview Worker with `--preview-alias pr-<n>`, giving a stable URL per PR (`https://pr-<n>-<slug>-preview.<subdomain>.workers.dev`). The workflow applies migrations to the preview D1, smoke-tests the alias URL, and keeps one sticky PR comment updated. The first PR bootstraps the preview Worker with a CI deploy.

**To validate in Phase 1.** That `versions upload` accepts `--var` and prints the alias URL in the format the workflow parses.

**Alternatives.** One Worker per PR (needs cleanup and a D1 per PR). Versions on the production Worker (unsafe, see above).

## D-009: Production pipeline, smoke test, auto-rollback (2026-10-11)

**Decision.** `deploy.yml`, serialized by `concurrency: production`:
1. `pnpm verify`.
2. Record the live version ID (`wrangler deployments status --json`).
3. Record a D1 bookmark (`wrangler d1 time-travel info DB --json`); refuse to migrate without one.
4. `wrangler d1 migrations apply DB --remote` (non-interactive in CI; each failed migration is rolled back by D1).
5. Deploy with `--var COMMIT_SHA:<sha>`.
6. `scripts/smoke-test.mjs` checks `/api/health` returns `{status:"ok", commit:<sha>}` and `/` serves HTML, retrying for propagation. Phases 3 and 4 add the sign-in page and billing-status checks to `scripts/smoke-checks.json`.
7. On smoke failure: `wrangler rollback <previous-version> --message …`, then smoke-test the old version.
8. On any failure: open an issue with step outcomes, the bookmark, and next steps.

**Limits.**
- Rollback reverts **code only**. The database is never restored automatically, because a restore overwrites data written since the bookmark. D-010 makes code-only rollback safe; a restore is a human decision (`docs/OPERATIONS.md`, Phase 9).
- Rollback works only within the last 100 versions, and is blocked if a binding's resource was deleted or modified in between (Cloudflare docs).
- The very first production deploy has no version to roll back to.
- Free-plan Time Travel retention is 7 days (30 on Paid).

## D-010: Backward-compatible migrations (expand/contract) (2026-10-11)

**Context.** Migrations run before the new code is live, and rollback restores the old code onto the new schema. Both directions must work.

**Decision.** `scripts/check-migrations.mjs` runs on every PR against the merge base, and becomes part of `pnpm verify` in Phase 1:
- **Expand** (always allowed): new tables, nullable columns, columns with `DEFAULT`, indexes, backfill `UPDATE`s.
- **Contract** (`DROP TABLE/COLUMN/VIEW`, `RENAME`, `DELETE FROM`, `ADD COLUMN … NOT NULL` without `DEFAULT`): the file must start with the marker `-- migration: contract`, and the PR may change nothing but migrations and docs. The code that stopped using the old shape must already be in production.
- Merged migrations are immutable: editing, renaming, or deleting one fails the check.
- drizzle-kit's SQLite table rebuilds (`DROP` plus `RENAME`) count as contract migrations on purpose.

Tested against 8 scenarios. Phase 1 moves these into Vitest.

**Alternatives.** Manual review only (no human reviewer in this flow). Down-migrations (D1 has no down-migrations; Time Travel covers disasters).

## D-011: GitHub Actions pinned by commit SHA; no wrangler-action (2026-10-11)

**Decision.** Third-party actions are pinned to full commit SHAs, with the version in a comment. All versions are the latest published at least 14 days before 2026-10-11:

| Action | Version | Published |
|---|---|---|
| `actions/checkout` | v7.0.1 | 2026-07-20 |
| `actions/setup-node` | v7.0.0 | 2026-07-14 (v7.1.0 is from 2026-10-08, too new) |
| `pnpm/action-setup` | v6.1.0 | 2026-09-05; reads the `packageManager` pin |

Wrangler runs from the project's own pinned devDependency (`pnpm exec wrangler`) with `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID` from repo secrets, instead of `cloudflare/wrangler-action`. That is one less third-party action, and CI uses exactly the wrangler version used locally.

## D-012: Dependency versions for Phase 1 (2026-10-11)

**Rule.** The latest stable version published at least 14 days ago (cutoff 2026-09-27), pinned exactly, chosen with `scripts/pick-versions.mjs`. pnpm also enforces the rule for transitive dependencies through `minimumReleaseAge: 20160` with `minimumReleaseAgeStrict` in `pnpm-workspace.yaml`. Shared versions live in the pnpm `catalog`.

| Package | Version | Note |
|---|---|---|
| pnpm | 12.7.0 | `devEngines.packageManager` with `onFail: download`; 12.11.2 is too new |
| Node | 24.21.0 | `.nvmrc` (D-001) |
| turbo | 2.11.4 | |
| @biomejs/biome | 2.5.14 | 2.5 uses `rules.preset` |
| vitest | 4.1.11 | Not 5.x: the Workers test plugin's eligible version needs `^4.1` |
| @cloudflare/vitest-plugin | 1.2.8 | `@cloudflare/vitest-pool-workers` was renamed; `cloudflareTest()` |
| wrangler | 4.141.0 | Matches vitest-plugin's pin; `compatibility_date` 2026-09-25 matches its workerd |
| hono | 4.13.9 | |
| zod | 4.6.5 | |
| typescript | 6.0.3 | See D-014 |
| @tanstack/react-query | 5.104.0 | |
| expo | 57.0.25 | SDK 57 is current stable; SDK 58 is beta |
| Expo-managed packages | SDK 57's `bundledNativeModules`, newest eligible patch in its range | react 19.2.3, react-dom 19.2.3, react-native 0.86.3, expo-router 57.0.23, react-native-web 0.21.3, react-native-screens 4.26.2, react-native-safe-area-context 5.7.0, @types/react 19.2.18 |

**Exceptions.**
- **Expo pins override "latest".** A version Expo doesn't expect breaks native builds, and `expo install --check` flags it.
- **pnpm `overrides` for two optional peers that pnpm auto-installs at their newest version:** `@react-native/metro-config` 0.86.3 and `react-native-worklets` 0.10.1. Both align with SDK 57.
- **`allowBuilds` lists only esbuild and workerd,** because pnpm 12 blocks unreviewed install scripts.

## D-013: Expo web export served by the Worker; API calls (2026-10-11)

**Web build.** The app uses `web.output: "single"`, so `expo export` produces one `index.html` plus bundles in `apps/app/dist`. The Worker serves it through Workers Static Assets with `not_found_handling: "single-page-application"`. `run_worker_first: ["/api", "/api/*"]` sends only API paths to Hono. Verified locally: deep links return the app, unknown `/api/*` paths return 404.

**Config.** `app.config.ts` reads name, slug, and scheme from `product.config.ts`. It imports with an explicit `.ts` extension, which Expo's config loader on Node 24 needs.

**API calls.**
- The client is Hono RPC: `hc<AppType>()` in `apps/app/src/core/api.ts`. The app has a type-only dev dependency on `@factory/api`.
- `api-base.web.ts` uses `EXPO_PUBLIC_API_URL || window.location.origin`. `api-base.ts` (native) requires `EXPO_PUBLIC_API_URL`.
- In local dev, `pnpm dev` sets `EXPO_PUBLIC_API_URL=http://localhost:8787`. The API allows CORS only for localhost origins, and only when it is itself served from localhost.

**API types.** The API declares its `Bindings` type explicitly instead of relying on `worker-configuration.d.ts` globals. That lets the Expo package type-check the RPC client against the API source without Worker ambient types. Phase 2 must keep this property: import D1 types explicitly in code reachable from `AppType`.

**Turbo graph.** `@factory/app#build` has no dependencies, and `@factory/api#build` depends on it, because the API's dry-run bundle needs the assets directory. Explicit task deps avoid a package-graph cycle.

## D-014: TypeScript 6.0.3 everywhere, not 7.0 (2026-10-11)

**Context.** TS 7.0.2 (the native compiler) is npm `latest`, but it ships no JS API. Expo SDK 57 doesn't officially support it: its templates pin `~6.0.3`, and Expo states "This does not imply TypeScript v7 support". `@astrojs/check` (Phase 6) requires TS ≤6. The TS team's own advice is to keep 6.0 alongside 7 for such tools.

**Decision.** A single `typescript@6.0.3` for the whole repo. tsconfigs avoid every option that TS 6 deprecated, so moving to 7 later only means changing the version.

**Revisit** when Expo officially supports TS 7 or TS 7.1 ships its API.

**Alternatives.** Side by side, `@typescript/native` (7) as the checker plus a 6.0 alias for tools. Faster, but two compilers in a template meant to stay simple for agents, and Expo tooling flags the alias.

## D-015: Core data model and entitlement logic (2026-10-11)

**Versions.** drizzle-orm 0.45.3 and drizzle-kit 0.31.11, the stable line. Drizzle's docs now show the 1.0 RC, which is a pre-release and changes the migration folder layout, so it's excluded until stable. Migrations are generated by drizzle-kit (`dialect: sqlite`, `prefix: timestamp`) and applied by wrangler from `packages/db/migrations`. Wrangler ignores the `meta/` folder.

**Databases.** D1 `factory-template-prod` (`a30e51f0…`) and `factory-template-preview` (`c7642715…`), region APAC. Both use binding `DB` and the same `migrations_dir`.

**Schema choices.**
- Timestamps are `integer` epoch ms (UTC) and amounts are integer IDR, both portable to Postgres.
- Enums are text columns with TypeScript enums, not SQL CHECKs.
- `user_id` columns are indexed but are **not** foreign keys to Better Auth's `user` table. That table arrives in Phase 3, and adding a FK later in SQLite would need a table rebuild (a contract migration). Integrity is enforced in code.
- Integrity rules live in the database, where they hold under concurrency:
  - a partial unique index for "one trial per user" (`WHERE source = 'trial'`);
  - a unique `entitlements.payment_id` so a payment grants at most once;
  - a unique `(provider, provider_ref)` on payments and a unique `(provider, event_key)` on webhook events;
  - a unique `(entitlement_id, kind)` so each reminder kind is sent once.
- `payments.expires_at` was added (not in the Section 5 table) because the pending-payment expiry cron needs it.

**Logic.** `packages/core/entitlements`:
- `hasAccess`, `grantTrial`, `grantFromPayment` (idempotent per payment), `grantAdminDays`.
- Periods extend from `max(now, latest expiry)`.
- Months are calendar months in UTC, clamped to the month's last day (Jan 31 + 1 month = Feb 28/29).
- D1 has no interactive transactions, so two *different* payments landing in the same instant could compute the same start. That's accepted and documented; the payment-level unique index rules out double grants.

**Tests.** 8 integration tests on a real local D1 through `@cloudflare/vitest-plugin` and `applyD1Migrations` (same migrations as CI), plus 6 unit tests for the date math.

## D-016: Auth with Better Auth 1.7.6 (2026-10-11)

**Versions.** `better-auth` 1.7.6, and the CLI `auth` 1.7.6, because `@better-auth/cli` is deprecated and renamed.

**Setup.**
- `apps/api/src/core/auth.ts` builds the instance per isolate with `getAuth(env)` and does no `cloudflare:workers` import. That keeps the RPC type graph free of Worker ambient types (D-013).
- Drizzle adapter on D1 (`provider: sqlite`). The auth tables are generated by `pnpm --filter @factory/api auth:schema` into `packages/db/src/core/auth-schema.ts`, and their migration is `…_auth_tables.sql` (expand-only).
- The generated defaults use SQLite's `unixepoch()`. This is accepted because the generator emits dialect-specific SQL, and a Postgres move would regenerate it.

**Host handling.** `baseURL` is dynamic, with `allowedHosts` from the per-environment `AUTH_HOSTS` var (production host; preview host plus `*-factory-template-preview…` aliases; `localhost:8787` in dev). Requests for any other host are rejected (tested). Session lookup goes through Better Auth's own `/get-session` handler in-process, because direct `auth.api.getSession` can't resolve a dynamic `baseURL` and returned null.

**Sign-in methods.**
- **Magic link:** 15 minutes, single use, hashed token, sent through `@factory/core/email`. Captured locally and printed to the wrangler log in dev.
- **Google:** enabled only when both `GOOGLE_*` secrets exist; the `/api/me` `providers` field tells the UI whether to show the button. Previews use magic link only: their URLs change per PR, and the `oAuthProxy` plugin would add a shared secret and wildcard trusted origins. Revisit if needed.

**Consent.** Magic-link metadata isn't persisted, so consent is a post-sign-in step. The app's protected layout routes to `/consent` until `/api/me` reports no `missingConsents`. `POST /api/consents` requires a session and every mandatory consent at its current version (`CONSENT_VERSIONS`). `sensitive_data` is added when `legal.sensitiveDataConsent` is on.

**Rate limits.** Explicitly enabled (the default follows `NODE_ENV`, which Workers lack) and stored in D1, because isolates don't share memory. The client IP comes from `cf-connecting-ip`. Magic link allows 3 per minute per IP, verify 10 per minute, social 10 per minute. On only in production and preview; `test/rate-limit.test.ts` proves the 4th request gets 429.

**Secrets per deployed environment** (documented in `.dev.vars.example`):
- `BETTER_AUTH_SECRET` is required, otherwise `/api/me` fails, and the new smoke check catches that.
- `RESEND_API_KEY` is required for sign-in emails.
- `GOOGLE_*` are optional.

**E2E.** Playwright 1.63.0 runs against `wrangler dev` (built app plus API plus local D1, `APP_ENV=development`). It reads the magic link from `/api/dev/last-email`, which only answers when `APP_ENV=development` *and* the host is localhost. E2E is part of `pnpm verify`, and CI installs Chromium.

**Native (Phase 10, auth).** See the end of this entry.

## D-017: Billing with Duitku POP behind PaymentProvider (2026-10-11)

**Interface.** `packages/core/billing/provider.ts` implements Section 6. It adds `getStatus` (confirm with the provider before granting) and `webhookAck`, and `verifyWebhook` returns our `paymentId`. Classes: `DuitkuProvider`, plus `FakeProvider` for tests and local dev. A new provider means a new class plus `product.config.ts` `payments.provider`. `getProvider(env)` picks Duitku when its secrets exist, Fake in development/test, and fails otherwise.

**Duitku facts** (docs read 2026-10-11; see the research notes in STATUS):
- **Signatures:** every signature is HMAC-SHA256 keyed with the apiKey, lowercase hex. MD5/SHA256 have been obsolete since Apr 2026. Invoice signs `merchantCode+timestamp(ms)`, callback `merchantCode+amount+merchantOrderId` (raw amount string), status `merchantCode+merchantOrderId`. Implemented with WebCrypto and cross-checked against Node's HMAC in tests.
- **Callback:** form-urlencoded, parsed with `URLSearchParams`. Only `resultCode=00` counts as paid, because the docs disagree on 01 vs 02 for failure. eventKey is `merchantOrderId:resultCode:reference`, so retries dedupe. Duitku retries up to 5 times until it gets a 200.
- **Status API** (different host: `sandbox.duitku.com` / `passport.duitku.com`): called **once per webhook**, never by the cron, because Duitku blocks merchants that poll it.
- **Payment methods:** POP can't take a subset; `paymentMethod: ""` shows every channel enabled on the Duitku project. So `product.config.ts` `payments.methods` documents intent, and the human enables those channels in the Duitku dashboard.
- **Amounts:** minimum 10,000 IDR, enforced before the API call. One `itemDetails` line equal to the total, because Duitku requires item prices to sum to `paymentAmount`.
- **Mode:** `DUITKU_MODE` is a wrangler var set to `sandbox` on both environments. Only the human switches it to production (Operating rule 7).

**Flow.**
- `POST /api/billing/checkout` requires a session plus the required consents. It writes a `pending` payment row (expires in 60 minutes) before calling the provider, then returns `redirectUrl`. A provider failure marks the row `failed`.
- `POST /api/webhooks/:provider`: verify (401 on a bad signature), insert `webhook_events` (a duplicate stops there), confirm with `getStatus`, update the payment, grant an extending entitlement, send the receipt email (a failure there is logged and never makes the provider retry), ack.
- `GET /api/billing/status` is owner-only. `GET /api/billing/history` serves the Akun page. `POST /api/billing/trial` is for the "Mulai trial" click.
- The return page polls our status endpoint and never trusts the redirect's `resultCode`.

**Cron.** `*/30 * * * *` on production only (`env.preview.triggers.crons = []` saves cron quota and preview email noise).
- Expires stale pending payments.
- Sends renewal reminders: 7 days before, 1 day before, and on expiry (caught within 3 days), using only each user's latest entitlement, so users who already renewed get nothing.
- Each reminder is marked in `reminders_sent` *before* sending, so overlapping runs can't double-send.

**Access gate.** The `requireAccess` middleware returns 401 when signed out and 402 without an entitlement. The example paid feature (`apps/api/src/features/example.ts` + `apps/app/src/features/example`) shows the pattern and is deletable.

**Native store rules.** The pricing screen and paywall render no prices or checkout links on native. `openCheckout` exists only in `*.web.ts`; the native version throws.

**Local dev.** `/api/dev/fake-pay` (development + localhost only) plays the hosted payment page. It runs the *real* webhook handler with a signed fake event, so E2E covers checkout → webhook → access.

**Tests.**
- 8 provider-agnostic service tests and 8 endpoint tests (bad signature, replay, unconfirmed "paid", failure, unknown payment, expiry, owner-only status, requireAccess 401/402/200, trial once, receipt email, reminder once).
- 8 Duitku unit tests.
- 2 billing E2E tests.

**Native (Phase 10, auth).** Add `@better-auth/expo` (server plugin plus `expoClient` with SecureStore), add the app scheme to trusted origins, and use ID-token Google sign-in. Endpoints and session reads stay unchanged.

## D-018: App shell with NativeWind v4, Reusables-style UI kit, generated theme (2026-10-11)

**Styling.** NativeWind 4.2.7 with Tailwind 3.4.19. NativeWind v5 is still `5.0.0-rc.0`, a pre-release that depends on `react-native-css` RC, and React Native Reusables only ships NativeWind v4 and Uniwind registries.

**pnpm workarounds** (nativewind#1849, #1833):
- `react-native-css-interop` 0.2.7 and `@babel/plugin-transform-react-jsx` 7.29.7 are direct app dependencies. Babel 7, *not* 8: `babel-preset-expo` uses ^7.
- `react-native-reanimated` 4.5.1, `react-native-worklets` 0.10.1, and `react-native-svg` 15.15.4 use the SDK 57 pins.

**Known bug avoided:** on React Native 0.86, NativeWind 4.2.7 drops styles when a `Pressable` gets a function `style` (nativewind#1834). Our components use `className` only, noted in `button.tsx`.

**Config.**
- `babel.config.js` uses the `nativewind` jsxImportSource plus the `nativewind/babel` preset; the worklets plugin is added by `babel-preset-expo`.
- `metro.config.js` is `withNativeWind(getDefaultConfig())` with absolute paths.
- `tailwind.config.js` uses `darkMode: class` and colors as `hsl(var(--token) / <alpha-value>)`. Its content globs cover `apps/app/src` and `packages/ui/src`.
- `apps/app` dropped `"type": "module"` so these configs stay CommonJS.

**Theme from `product.config.ts`.**
- `brand.tokens.colors.{light,dark}` use Reusables/shadcn token names, as hex validated by Zod.
- `scripts/gen-theme.mjs` writes `apps/app/global.css` (Tailwind directives plus `:root` and `.dark:root` HSL channels and `--radius`). `pnpm theme` regenerates it, and `verify` fails if it's stale (`--check`).
- Generated rather than `@import`ed, because Tailwind 3 under NativeWind doesn't inline imports.
- The Astro site (Phase 6) reuses `renderTheme()`.

**Dark mode.** Light, dark, or system, chosen on the Akun page and saved in localStorage (in-memory on native until Phase 10). NativeWind's class mode doesn't apply the `dark` class for `"system"` on web, so `core/theme.ts` resolves system through React Native's `Appearance` and follows device changes. Verified in the browser with emulated dark mode.

**UI kit.** `packages/ui` holds hand-written components in React Native Reusables' API and style:
- `cn()`, `Text` (variants plus `TextClassContext`), `Button` (cva variants), `Card` family, `Input`, accessible `Checkbox`, `Screen`, `CenteredScreen`, `Loading`, `Badge`, `Separator`, `ErrorText`.
- Reusables' CLI (`@react-native-reusables/cli` 0.7.1) can add more components later.
- react, react-native, nativewind, and react-native-svg are peer dependencies, so only one copy exists.

**i18n.** `I18nProvider` and `useI18n()`: `id` by default, `en` selectable on the Akun page, choice saved (web). Every screen uses keys.

**Akun page** (all from `/api/account/*`):
- profile and sign-out;
- subscription status with the expiry date in WIB, plus renew and subscribe buttons (web only);
- payment history;
- language and theme;
- data export (JSON download, web; native in Phase 10);
- account deletion: type `HAPUS`. Personal data is deleted. Payments are kept with the user identity removed (user link replaced with `deleted:<uuid>`, raw provider payload dropped) for financial record-keeping. Sessions end.

**Dev-only endpoints** (development *and* localhost, for E2E): `/api/dev/last-email`, `/api/dev/fake-pay`, `/api/dev/expire-access`.

**Pending for acceptance.** Lighthouse (mobile performance ≥ 80, accessibility ≥ 90) must be measured on the deployed preview. Home and Akun must also render in a native dev build on a phone (human, Expo Go).

## D-019: Marketing site with Astro 7 on an assets-only Worker (2026-10-11)

**Stack.**
- astro 7.3.5 (static), @astrojs/sitemap 3.7.4, @astrojs/check 0.9.10. The check requires TS ≤ 6, which confirms D-014.
- Tailwind 4.3.3 through @tailwindcss/vite 4.3.3. `@astrojs/tailwind` only supports Astro ≤ 5. The app stays on Tailwind 3 because NativeWind 4 needs it.
- Both read the same generated tokens: `scripts/gen-theme.mjs` now also writes `apps/site/src/styles/tokens.css`, mapped with `@theme inline { --color-x: hsl(var(--x)); }`.
- Dark mode follows the device: an inline script sets `.dark` on `<html>` before paint.

**Pages.**
- Landing (hero, features, pricing, FAQ) and `/harga/`. Plans come from `product.config.ts`, and a test checks the built HTML.
- SEO content pages from `src/content/seo/*.md`: file name = URL, frontmatter title (10–70 chars) and description (50–170) validated, optional FAQ rendered with FAQPage JSON-LD.
- `/privasi/` and `/syarat/`: Bahasa Indonesia templates following UU PDP, with `{{placeholders}}` filled from config (`legal.*`, plans, trial). They render through `marked` 18.0.14.
- `/kontak/` and `404`.

**Legal banner.** "TEMPLATE — perlu review hukum sebelum launch" shows unless it's a production build *and* `legal.reviewed: true`. Only a human sets `reviewed`, after legal review; this is a launch-check item.

**SEO.**
- `<html lang>`, a unique title and description per page (tested), canonical URLs with trailing slashes matching Cloudflare's `auto-trailing-slash`, OG and Twitter tags.
- JSON-LD: Organization, Product with IDR Offers, FAQPage.
- Sitemap. `robots.txt` allows indexing **only in production** (`PUBLIC_APP_ENV=production`); previews disallow.
- OG images: 1200×630 PNGs per page, generated at build time with satori 0.33.5, @resvg/resvg-wasm 2.6.2 (no native deps), and @fontsource/inter 5.3.0 `.woff` files (OFL).

**Analytics.** `@factory/core/analytics` holds the standard event names (Section 9 plus the Section 6b funnel events), a `feature_*` convention, and PII scrubbing (email/phone/name keys and values) with tests. The site fires `site_view` / `pricing_view` and `data-event` clicks (`signup_started`, `checkout_started`) through `window.factoryTrack`, which is a no-op until OpenPanel is wired in Phase 7.

**Deploy.**
- `apps/site/wrangler.jsonc`: assets-only Worker `factory-template-site` (production) plus `env.preview` (`factory-template-site-preview`), `not_found_handling: 404-page`. This is Cloudflare's recommendation for new static projects.
- PR: build the site with `PUBLIC_APP_URL` set to the app preview, bootstrap the site preview Worker, upload alias `pr-<n>`, smoke-test it (`scripts/smoke-checks.site.json`, 7 checks), and add a site link to the sticky comment.
- main: after the app is healthy, build with `SITE_URL` / `PUBLIC_APP_URL` / `PUBLIC_APP_ENV=production`, record the live site version, deploy, smoke-test, and roll back the site alone on failure. The app rollback now triggers only when the *app* smoke test fails.
- New repo variable `SITE_URL` (`scripts/setup-github.sh` 3rd argument).

**Lighthouse (local, mobile emulation, 2026-10-11).**
- Site (production build): landing 100/100/100 (performance/accessibility/SEO); pricing 100/98/100; SEO page 100/95/100; legal 100/100/100. Target: SEO ≥ 95.
- App sign-in: performance 79–82, accessibility 95. Targets: ≥ 80 / ≥ 90.
- The audit caught two problems:
  - `lucide-react-native` pulled the whole icon set into the web bundle (Metro doesn't tree-shake), taking it from 2 MB to 4.2 MB. The single check icon is now drawn with react-native-svg and lucide was removed.
  - Expo Router `asyncRoutes` made the bundle *larger* (3.1 MB common plus 1.1 MB entry), so it stays off.
- The app's `/robots.txt` disallows all, because the app is behind login and SEO lives on the site.
- **Re-measure the app on the real preview:** performance is borderline.

## D-020: Admin and factory tooling (2026-10-11)

**`/admin`** (Phase 7, admin part).
- Access: `requireAdmin` (401 signed out, 403 otherwise). Admins are `product.config.ts` `admin.emails` ∪ the `ADMIN_EMAILS` var (case-insensitive). In local dev `pnpm dev` adds `admin@example.com`.
- Users and active access: active users are classified by the source of their latest-ending entitlement (trial / paid / admin grant / store).
- Revenue by month: paid payments grouped by **Asia/Jakarta** month in JavaScript (portable SQL), plus count.
- Recent payments with email; deleted accounts show "(akun dihapus)".
- Webhook event log.
- Manual grant of N days (1–366): extends, never overlaps.
- Tests check the numbers against direct DB queries (Phase 7 acceptance). E2E: an admin grants access and the link is hidden from non-admins.
- **Still Phase 7, blocked on accounts:** OpenPanel (wire `window.factoryTrack` and the app tracker to it) and Sentry (`@sentry/cloudflare` plus browser SDK with PII scrubbing). Both need the human's accounts (SETUP_HUMAN steps 5–6).

**Factory tooling** (Phase 8).
- `scripts/spec-check.mjs`: enforces the spec format. Required sections must be non-placeholder, there are at most 3 core features, and kill criteria must exist. Tests run against the unfilled template (rejected) and the `specs/catatan-harian.md` dummy (accepted).
- `scripts/new-product.mjs`: a **dry run by default**; `--execute` acts.
  - Steps: spec check → `gh repo create --template` → rewrite `product.config.ts` (slug, name, tagline, plans from the spec) → rename Workers/DBs/hosts in the wrangler and astro configs → `wrangler d1 create` both DBs and write the ids → theme → commit and push → `setup-github.sh` → `CLOUDFLARE_ACCOUNT_ID` secret → register in this repo's `factory.json`.
  - The API token is never copied; the human runs `gh secret set CLOUDFLARE_API_TOKEN --repo …`.
  - R2 is not created yet: no feature uses it, and enabling R2 on an account is a dashboard step.
  - The transforms are pure functions with tests.
- **Playbooks** in `.claude/skills/`, all `disable-model-invocation: true` (human-triggered): `new-product`, `build-from-spec` (refuses incomplete specs), `add-feature`, `add-plan`, `launch-check` (13 items mapped to commands; template-N/A items marked), `sync-template`.
- `docs/TEMPLATE_SYNC.md`: template remote, merge (never rebase), conflict table by ownership. Migrations keep both sides thanks to timestamp prefixes, and the lockfile and drizzle meta are regenerated.
- **Phase 8 acceptance pending:** create the "Catatan Harian" dummy end to end, then **the human deletes** the dummy repo, Workers and D1 (agents are denied deletes, D-006).

## D-021: Security hardening (Phase 9, 2026-10-11)

**Headers.**
- `/api/*`: Hono `secureHeaders` with `default-src 'none'; frame-ancestors 'none'`, `X-Frame-Options: DENY`, HSTS 1 year, nosniff, `Referrer-Policy: no-referrer`, COOP/CORP same-origin.
- App HTML: `apps/app/public/_headers`. Workers static assets serve it, and `wrangler dev` honours it, which E2E `security.spec.ts` asserts. `script-src 'self'` (the export has no inline scripts). `style-src` keeps `'unsafe-inline'` because React Native Web injects styles at runtime. `connect-src 'self' https:` leaves room for OpenPanel and Sentry.
- Site: Astro `security.csp` (hash-based `<meta>`) plus `public/_headers` for what a meta tag can't carry (`frame-ancestors`, nosniff, HSTS).
- The site now has **no inline executable scripts**. Dark mode is `/theme.js` and analytics is a bundled module, with `vite.build.assetsInlineLimit: 0` so Astro never inlines them. The first attempt with Astro's hashes left the dark-mode script blocked in the browser. A build test now fails on any inline script.

**Rate limits.**
- Workers rate limiting binding (`ratelimits`, periods of 10 or 60 s only):
  - Checkout: 10 per minute per user.
  - Webhooks: 120 per minute per IP.
  - Auth: Better Auth's own D1-backed limit (D-016).
- Counters are per Cloudflare location and eventually consistent, so this is abuse protection, not accounting.
- Namespaces are account-wide, so keys carry the product slug. Preview uses separate namespace ids (1003/1004).
- Tests run against Miniflare's real binding.

**Input validation.**
- Every body and query that reaches logic goes through Zod: `planId` ≤ 64, `paymentId` must match `pay_<32 hex>`, deletion needs `confirm: "HAPUS"` exactly.
- A 64 KB body limit applies to `/api/*` (413).

**Client bundle secrets.**
- `scripts/check-bundle-secrets.mjs` runs in `pnpm verify` after the build. It looks for credential-looking values and for server-style env access (`.BETTER_AUTH_SECRET` and similar).
- A bare name is allowed, because Better Auth's client ships a harmless env getter. The first run flagged it, and inspection showed no value.

**Dependency audit (`pnpm audit --prod`, 11 advisories).**
- None is in the Worker runtime. All are build/dev tooling: Metro, Expo CLI, react-native dev tools, Astro build (sharp, http-cache-semantics), drizzle-kit's esbuild, satori.
- Patched now: `fflate` 0.7.5 (override, same minor, older than 14 days).
- Not yet eligible under the 14-day rule:

  | Package | Version | Eligible from |
  |---|---|---|
  | sharp | 0.35.5 | 2026-10-12 (patched 2026-10-12: override, same minor) |
  | source-map-js | 1.2.2 | 2026-10-14 |
  | shell-quote | 1.11+ | 2026-10-16 |
  | http-cache-semantics | 4.3.0 | 2026-10-18 |

  Add them as overrides then (follow-up).
- No same-major fix exists for `uuid` (7 → 11), `postcss-selector-parser` (6 → 7, Tailwind 3), `decode-uri-component` (0.2 → 0.5), `node-forge`, or `braces`. These wait for upstream (Expo/NativeWind) updates.

## D-022: DOKU Checkout adapter (Phase 9, 2026-10-11)

- `DokuProvider` implements the same `PaymentProvider` interface. Select it with `product.config.ts` `payments.provider: "doku"` plus the `DOKU_CLIENT_ID` / `DOKU_SECRET_KEY` secrets. `DOKU_MODE` stays `"sandbox"`.
- **Non-SNAP signatures**, from the official docs read 2026-10-11:
  - Signature: `HMACSHA256=` + base64 HMAC-SHA256 over the `Client-Id`, `Request-Id`, `Request-Timestamp` (ISO UTC with no milliseconds), `Request-Target` (path) and `Digest` lines.
  - Digest: base64 SHA-256 of the exact body bytes sent or received. GET requests have no Digest line.
  - Tests check every signature against an independent Node `crypto` implementation, plus a tampered body, wrong secret, wrong path and wrong client id.
- **FAILED is not final.** DOKU's Checkout guidance says to ignore `FAILED`, because the customer can retry with another channel. Both the webhook and the Check Status mapping treat it as pending.
  - SUCCESS → paid. EXPIRED → expired. REFUNDED/VOIDED → failed. Not Found → pending.
  - A later SUCCESS is a distinct event key, so it is never dropped as a duplicate.
- **Invoice number** = the hex part of our payment id. It is alphanumeric, 32 characters, and maps back without a lookup. DOKU caps card-enabled invoices at 30 characters, so card payments would need a shorter id (not used: the template's methods are QRIS, e-wallets and VA).
- **Status lag → retry.** DOKU says Check Status may lag a notification (~60 s). When a signed webhook says paid but the provider doesn't confirm yet, `handleWebhook` deletes the event row and returns `retry`, and the route answers 503 so the provider redelivers. DOKU retries at 30 minutes, 6 hours and 12 hours.
  - This applies to every provider. Before this change, an unconfirmed "paid" callback was acknowledged and dropped.
- **Notification URL** is set per channel in the DOKU Back Office, not per request (SETUP_HUMAN step 3b). Sandbox notifications go to the fixed preview Worker.
- `payment_method_types` is omitted: the checkout shows the channels enabled in the dashboard, as with Duitku (D-017). DOKU's channel names weren't confirmed against our method ids.

## D-023: Metro resolves React Native packages as singletons (2026-10-11)

- **Found in the Phase 1 Expo Go test.** Native screens rendered completely unstyled; web was fine.
- **Cause:** pnpm gave `packages/ui` its own `nativewind` and `react-native-css-interop` copies, because its devDependencies resolve a different peer set (for example reanimated 4.7.0 instead of 4.5.1). The second css-interop instance keeps its own style store. `global.css` injected the styles into the app's copy, but `packages/ui`'s JSX read the other copy. Web uses real CSS, so it never showed there.
- **Fix:** `apps/app/metro.config.js` resolves `react`, `react-native`, `nativewind`, `react-native-css-interop`, reanimated, worklets, safe-area-context and svg from `apps/app` for every importer. Checked on a real iPhone: styles, tokens and the API call over LAN all work.
- Any new shared package with native peers must be added to `SINGLETONS`.

## D-024: OpenPanel analytics wired (2026-10-11)

- **Package:** `@openpanel/web` 1.4.1, in the catalog, published 2026-05-07.
  - It sends a POST to `https://api.openpanel.dev/track`, allowed by our CSP `connect-src https:`.
  - It uses no cookies or localStorage; the vendor states it is cookieless.
  - The OpenPanel server checks the request Origin against the client's allowed domains. These are set to the production site and app hosts, without a preview wildcard.
- **Client ID** lives in `product.config.ts` `analytics.openpanelClientId`. It is public: browsers carry it. The client secret and the MCP token are never stored in the repo. `/new-product` resets the ID to `null`, so each product gets its own project.
- **Production only.**
  - The site sets `data-op-client` only in a `PUBLIC_APP_ENV=production` build; a build test asserts it is absent otherwise.
  - The app sends nothing until `/api/health` reports `env: "production"`. Events tracked before that are queued.
  - Previews, local dev and E2E therefore never reach OpenPanel.
- **Every event goes through `@factory/core/analytics`** (`createAnalytics(openPanelProvider(op))`): only standard names or `feature_*`, with PII scrubbed. Users are identified by their opaque user id only, never email or name, and `clear()` runs on sign-out and on account deletion.
- **Events wired:**

  | Where | Events |
  |---|---|
  | Site | `site_view`, `pricing_view`, `signup_started` and plan clicks (`data-event`), outgoing links |
  | App | screen views (SPA history), `signup_started`, `signup_completed` (consent accepted), `pricing_view`, `trial_started`, `paywall_shown`, `checkout_started`, `payment_paid` / `payment_failed` (return page), `account_deleted` |

- **Native:** a no-op with the same API (`analytics.ts`). Phase 10 adds `@openpanel/react-native`.
- **Not wired yet:** `renewal_reminder_sent` and `entitlement_expired` happen on the server (cron), and sending them needs the client secret as a Worker secret. Follow-up.

## D-025: Sentry error monitoring (2026-10-11)

- **SDKs:** `@sentry/cloudflare` and `@sentry/browser` **11.0.0**, the newest ≥ 14 days old. They ship in lockstep and are pinned together in the catalog. With v11:
  - `sendDefaultPii` is gone (replaced by `dataCollection`).
  - `honoIntegration` is gone.
  - **Everything is collected by default:** user info, cookies, headers, bodies and query strings.
- **DSN** lives in `product.config.ts` `monitoring.sentryDsn`. It is public and can only submit events. `/new-product` resets it to `null`, like the OpenPanel client ID. The auth token is never stored.
- **Privacy, enforced twice:**
  - Every init sets `dataCollection` with all personal-data collectors off (`PRIVATE_DATA_COLLECTION`).
  - `beforeSend` and `beforeBreadcrumb` run `@factory/core/monitoring` scrubbers on top. The user is reduced to an opaque id. Request data is reduced to method plus URL without query or fragment (this covers magic-link tokens and payment ids). Extra data and request contexts are dropped. Emails, Indonesian phone numbers and `token=` / `secret=`-style pairs inside messages are redacted.
  - No tracing, no replay. The browser drops `BrowserSession`, which sends the IP.
- **Worker:**
  - `withSentry` wraps `{ fetch, scheduled }`. It reports only from `production` and `preview`; dev and tests get no client.
  - `app.onError` reports errors that Hono catches and answers a generic `{ error: "internal_error" }` 500, so internals never reach clients.
  - Needs `compatibility_flags: ["nodejs_compat"]`, because the SDK uses AsyncLocalStorage.
  - The bundle is 3.4 MB raw / 601 KiB gzip, under the Workers free-plan limit.
- **Web app:**
  - Reports only when `/api/health` says production or preview. One shared request (`deploy-env.web.ts`) serves both analytics and monitoring.
  - Sentry is a lazy chunk (~1.1 MB raw; Metro doesn't tree-shake) loaded after `load` plus idle, so it never competes with the first screen. The entry bundle grew by 3 KB.
  - Superseded by D-026: the SDK now loads on the first error. While verifying #17 on preview, hidden tabs never went idle, so the idle-based loading never ran.
  - The root `ErrorBoundary` reports render errors.
- **Native and site:** native is a no-op until Phase 10 (`@sentry/react-native`). The static site has no Sentry: it has very little JS.

## D-026: App performance: Sentry loads on the first error; sign-in renders at once (2026-10-11)

- **Lighthouse on production (mobile):**
  - Site 98–100 on every category.
  - App `/sign-in`: performance **61–62**, LCP 6.3 s.
  - The app's SEO score of 63 is expected, because the app is `noindex` behind login and SEO targets apply to the site.
- **Two causes:**
  - The lazy Sentry chunk (257 KB gzip) still loaded inside the measurement window, after load plus idle plus a 3 s timeout.
  - The sign-in screen showed a spinner until `/api/me` answered, so LCP waited for all the JS plus an API round trip.
- **Fixes:**
  - **Sentry loads on the first error.** Tiny `error` / `unhandledrejection` listeners run from startup and buffer up to 10 errors; the first one fetches the SDK, then Sentry's own handlers take over. Sessions without errors download nothing, and no breadcrumbs from before the error exist (also better for privacy). Supersedes the idle-loading in D-025.
  - **Sign-in renders immediately.** A signed-in visitor is redirected when `/api/me` answers.
- **Result** (local Worker in production mode, three runs): performance **79 / 80 / 81**, LCP 3.8–4.1 s, TBT 300–350 ms. The Sentry chunk is not requested.
- **Remaining cost:** the 2 MB (494 KB gzip) entry bundle. Expo Router `asyncRoutes` made it larger (D-019), so splitting needs a different approach.
  - Follow-up: audit the heaviest modules (better-auth client, zod, react-query, i18n) and lazy-load per route where Metro allows.

## D-027: New products deploy on their first PR, with auth secrets from CI (2026-10-11)

Preparing the Phase 8 dummy showed two gaps that would break the first deploy of **every** new product:

1. **`BETTER_AUTH_SECRET` chicken-and-egg.** `wrangler versions secret put` needs an existing Worker, but a brand-new Worker's first smoke test already needs the secret (`/sign-in`, `/api/me`). With no rollback target on a first deploy, that would leave production broken.
2. **`gh repo create --template` pushes to `main` immediately.** `deploy.yml` ran before `setup-github.sh` and the Cloudflare token existed, then failed and opened an incident.

**Fixes:**
- **Auth secrets from GitHub.**
  - `/new-product` stores random `BETTER_AUTH_SECRET_PRODUCTION` and `BETTER_AUTH_SECRET_PREVIEW` repo secrets: 48 bytes each, piped on stdin, never in argv or logs.
  - CI writes a `--secrets-file` and passes it to the preview bootstrap, every preview version upload, and the production deploy. The file is additive, so other Worker secrets (Resend, Duitku) are kept.
  - When the GitHub secret is unset, as on the template itself, the file is `{}` and nothing changes.
- **`deploy.yml` config gate.** A `config` job checks for the `CLOUDFLARE_API_TOKEN` secret and the `PRODUCTION_URL` variable. Without them, the deploy job is skipped with a notice. That is not an incident. The first deploy happens on the first push to `main` after setup, which is the first PR merge.
- Verified in the pinned wrangler 4.141.0: `--secrets-file` exists for both commands.

## D-028: Product extension points found by the Phase 8 dummy (2026-10-11)

Building "Catatan Harian" from its spec in a real product repo showed places where a product had to touch template-owned code. Per the playbook, they are fixed in the template first and synced into products:

- **Feature UI strings.** All strings lived in `apps/app/src/core/i18n` (template-owned).
  - Products now put theirs in `apps/app/src/features/messages.ts` (product-owned). That file is merged into the core catalogs, and `MessageKey` covers both.
  - `en` is typed from `id`, so a missing translation fails the typecheck. A test also checks key parity and that no feature key shadows a core key.
- **UU PDP access and erasure for product tables.**
  - Core export and delete only knew core tables. `apps/api/src/features/user-data.ts` (product-owned) now has two hooks:
    - `exportProductData` is added to `/api/account/export` under `product`.
    - `deleteProductData` runs before the core delete.
  - Tables with `ON DELETE CASCADE` to `user.id` are also removed by the core delete.
- **Slug-dependent tests.** The export filename was asserted as `data-factory-template.json`, which fails in every product repo. Both the API test and the E2E test now derive it from the slug or a pattern.
- **First `/sync-template` into the dummy** found two more:
  - `packages/config`'s test asserted `slug === "factory-template"`. It now checks the slug format and that plans exist.
  - `new-product` renamed the Worker without regenerating `worker-configuration.d.ts`, so a new product's first `verify` failed the typecheck. The generator now runs `wrangler types`.
  - API and E2E tests hardcoded the template's plan ids and prices (149000 / 249000) and its Sentry DSN. They now read `product.config.ts` (`firstPlan` / `lastPlan` helpers), and `sentryOptions` takes an injectable DSN.
- **Not changed:** the example feature (`/example`) stays in products for now, because template E2E and API tests use it to exercise the paywall. A later template change should move those tests to a fixture route so products can delete the example cleanly (follow-up).

## D-029: CI needs a scoped API Token, never the Global API Key (2026-10-11)

- **What happened.** The Phase 8 dummy's preview failed four times with `Rate limited. Please wait… [code: 10429]` on its very first Cloudflare call (`GET /workers/services/<name>`). The account was nowhere near any limit: 218 / 100,000 requests that day. The template repo's CI, using its own token, worked throughout.
- **Cause.** The repo secret `CLOUDFLARE_API_TOKEN` held the **Global API Key**. CI sends the secret as a Bearer token, and Cloudflare answered with 10429, not an authentication error, so the message pointed the wrong way. A scoped API Token fixed it at once, and the Global API Key was rolled.
- **Rule.**
  - CI tokens are API Tokens from the "Edit Cloudflare Workers" template, plus Account → D1 → Edit, with Zone Resources set to All zones (no zones are used yet).
  - The Global API Key is never stored anywhere.
  - `/new-product` and SETUP_HUMAN say so.
  - When CI shows 10429 on the first call of a new repo, check the token before suspecting limits.

## D-030: Payment and reminder analytics come from the server (2026-10-11)

- **Problem.** The human's two sandbox payments never produced a `payment_paid` event. It was sent from the browser's return page, but only if that page was still open when the webhook confirmed, and users often close the tab or come back later.
- **Fix.**
  - `openPanelServer` (`@factory/core/analytics`) posts `{type: "track", payload: {name, profileId, properties}}` to OpenPanel's `/track` with the client secret. It applies the same name check and PII scrubbing as the browser, and never throws.
  - The webhook sends `payment_paid` when it grants access, and `payment_failed` when a payment ends unpaid. Properties are the plan, `amount_idr` and status; the profile is the opaque user id.
  - The cron sends `renewal_reminder_sent` (with `kind`) and `entitlement_expired`.
  - The browser no longer sends the payment events, so nothing is counted twice.
- **Secret.** The `OPENPANEL_CLIENT_SECRET` Worker secret is set on **production only**: previews never send. Without it, server analytics are a no-op.

## D-031: The app bundle no longer ships Zod (2026-10-11)

- **Measured** with a source-map attribution of the web entry bundle (2,031 KB raw / 494 KB gzip). **Zod was 26% (496 KB)**, more than React DOM. It was there only because `product.config.ts` validates itself with `defineProduct` (Zod), and every screen imports the config.
- **Fix.**
  - `pnpm theme` (`scripts/gen-theme.mjs`, already the "derived from product.config.ts" generator) also writes `apps/app/src/core/product.generated.json`: the validated config with defaults applied.
  - `apps/app/metro.config.js` resolves `product.config.ts` to that JSON for the app bundle. TypeScript still type-checks against `product.config.ts`.
  - `verify` runs `gen-theme --check`, so a stale JSON fails CI.
- **Result:** entry 1,490 KB raw / 394 KB gzip (−27% / −20%). The rest is framework (Expo Router 429 KB, React Native Web 276 KB, React DOM 175 KB).
- **Rule:** after any change to `product.config.ts`, run `pnpm theme`. CLAUDE.md is updated.

## D-032: Template tests don't depend on the home screen or the example feature (2026-10-11)

- **Problem (from the Phase 8 dummy).** Template E2E checked the home screen's "Masuk sebagai …" text and clicked "Buka fitur contoh (berbayar)". API tests called `/api/example`. A product that replaces its home screen or deletes the example (as `/build-from-spec` says) would break template-owned tests.
- **Fix.**
  - `e2e/tests/support.ts`: shared `signIn` and `expectAccess`, which read the session, missing consents and paid access from `/api/me` with the page's cookies. Asking the API about consent also removed a race: the app can pass through `/` before redirecting to `/consent`.
  - API tests use a test-only route `PAID = "/api/__test/paid"` (`test/helpers.ts`) behind the real `sessionMiddleware` + `requireAccess`.
  - `/build-from-spec` now tells products to replace the home screen and delete the example once a real paid feature exists.
- **Trade-off:** the Paywall UI is no longer driven by a template E2E. It is a small core component, and products' own E2E cover their paywalled screens (as the dummy's notes E2E did).

## D-033: Sell engine, Module 1: standard funnel events and first-touch attribution (2026-10-11)

- **Goal.** Every product can run a paid-ads funnel from day one: ad → lander → quiz → first result → paywall → checkout → purchase → renewal. Module 1 is the measurement layer the other modules build on.
- **One event set** in `@factory/core/analytics` (`FUNNEL_EVENTS`): `lp_view`, `cta_tap`, `quiz_start`, `quiz_step`, `quiz_complete`, `first_result`, `paywall_view`, `checkout_start`, `purchase`, `renewal`, `refund`.
  - They replace the older names that meant the same thing: `paywall_shown` → `paywall_view`, `checkout_started` → `checkout_start`, `payment_paid` → `purchase` (first paid payment of a user) or `renewal` (any later one). The site's pricing buttons now send `cta_tap`: a click on the site isn't a checkout yet.
  - `purchase`, `renewal` and `refund` come from the server only. `POST /api/events` accepts only `CLIENT_FUNNEL_EVENTS`, so a browser can't fake revenue.
- **Events go to two places.**
  - OpenPanel, as before (production only).
  - First-party D1 `funnel_events`, in every environment (each has its own D1). This is what `/admin`'s funnel and per-campaign numbers read (Module 6): no third-party API, and it works before any marketing consent, because rows hold only a random device id, the event, the campaign and an IDR value.
- **First-touch attribution.**
  - On a device's first visit, a "touch" is kept in `localStorage`: a random `anonId`, `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `fbclid`, landing path and time. Later visits never overwrite it.
  - The site and the app are different origins, so the site adds the touch to every link into the app (`aid`, `fst` and the UTM tags; `withTouch`). The app adopts the site's `anonId` and first-visit time, which keeps the fbclid's click time for Meta's `fbc` (Module 2).
  - The app captures the touch during its first render, before a child layout redirects to `/sign-in` and drops the query string.
  - After sign-in the app posts it to `POST /api/attribution`, once per device. `attributions` keeps one row per user, and the first one wins.
  - Checkout copies the user's attribution onto the payment (`payments.utm_*`, `fbclid`), so revenue joins to campaigns by `utm_campaign` without extra lookups.
- **Server events.** The webhook records `purchase` or `renewal` (D1 plus OpenPanel, with `utm_campaign`) when it grants access. `payment_failed` is unchanged.
- **Cost.** One small Worker request plus one D1 write per funnel step. At Rp100K/day of ads that is a few thousand rows a day, well inside the D1 and Workers free limits. The cron deletes funnel events after 400 days. `EVENTS_LIMITER` allows 300 batches per minute per IP, because mobile carriers put many users behind one IP.
- **The site's beacon** is a `sendBeacon` with a `text/plain` body. That is a "simple" cross-origin request: no CORS preflight and no cookie. The response is never read.
  - `/api/events` sends `Cross-Origin-Resource-Policy: cross-origin`; every other API route keeps `same-origin`. The first production Lighthouse run (2026-10-12) showed the browser blocking the beacon's empty response (`ERR_BLOCKED_BY_RESPONSE.NotSameOrigin`, a console error). The request itself still reached the API, but that isn't guaranteed in every browser. The response is a 204 with no body, so there's nothing to leak.
- **UU PDP.**
  - The export includes the attribution and the funnel events.
  - Erasure deletes both (by user and by the device's `anonId`), and clears `fbclid` from the de-identified payment rows. The campaign name stays, so ad reporting keeps its totals.
- **Browser-safe split.** `@factory/core/attribution/touch` has no database imports, so the site and app bundles don't pull in Drizzle. `@factory/core/attribution` adds the D1 functions.

## D-034: Sell engine, Module 2: Meta Pixel and Conversions API, behind marketing consent (2026-10-11)

- **Off by default.** `product.config.ts` `marketing.metaPixelId` (public) turns it on. The CAPI token is a Worker secret (`META_CAPI_TOKEN`); `META_TEST_EVENT_CODE` is set only while testing in Events Manager. Like OpenPanel, the Pixel and CAPI run on production only.
- **UU PDP consent first.** With a Pixel ID, the site and the app show a banner with an "Izinkan pelacakan iklan (Meta)" toggle that starts off. No choice counts as no.
  - No consent means no Pixel script and no CAPI. Analytics stays first-party (OpenPanel plus D1 funnel events, D-033).
  - The site's choice rides into the app in the CTA link (`mc=1|0`), so the visitor isn't asked twice.
  - After sign-in the app records the choice once in `consents` (`marketing`, `POST /api/consents/marketing`). From then on the account's value wins, and the Akun page has a toggle to withdraw it.
- **Browser Pixel** for top-of-funnel events:

  | Funnel event | Meta event |
  |---|---|
  | `lp_view` | ViewContent |
  | `quiz_complete` | Lead |
  | `signup_completed` | CompleteRegistration |
  | `trial_started` | StartTrial |
  | `checkout_start` | InitiateCheckout |

  Other funnel steps stay first-party. Meta's base code runs as a function (`loadPixel`), not an inline script, because the CSP allows script files only. `https://connect.facebook.net` is allowed in `script-src` on the site and the app, and it is loaded only after consent.
- **Server CAPI for money events.**
  - `purchase` maps to Purchase. `renewal` maps to a custom "Renewal" event, so campaigns optimizing for Purchase learn only from new buyers.
  - Both are sent from the webhook after the provider confirmed the payment, never from the browser alone.
  - The payload follows Meta's docs (read 2026-10-11, Graph API v25.0):
    - `action_source: website`, `event_time` in seconds, and `custom_data` `{ value: <integer IDR>, currency: "IDR" }`;
    - `em` and `external_id` are the SHA-256 of the trimmed, lowercased email and of the user id;
    - `fbp`, `fbc`, `client_ip_address` and `client_user_agent` are sent unhashed.
- **Deduplication.** The return page fires the same event through the Pixel with `eventID` = the payment id, which is also the CAPI `event_id`. `GET /api/billing/status` says whether it was a purchase or a renewal; a purchase is a paid payment with no earlier paid one.
- **`fbc`** is the Pixel's `_fbc` cookie when present. Otherwise it is built from the stored first-touch `fbclid` and first-visit time (`fb.1.<ms>.<fbclid>`, case kept).
- **Checkout context.** The webhook has no browser, but Meta requires `client_user_agent` for website events. So checkout saves `payment_tracking` (user agent, IP, fbp/fbc, source URL), and only when CAPI is configured and the buyer has marketing consent.
  - The row is deleted when the event is sent, or by the cron after 7 days (CAPI accepts events up to 7 days old).
  - If consent was withdrawn before the webhook, nothing is sent and the row is dropped.
  - Account deletion removes it.
- **Failures never break payments.** `sendCapi` never throws, and it runs in `waitUntil`.
- **Docs.** The privacy template lists Meta as a processor, with consent as the legal basis. `SETUP_HUMAN.md` step 10 covers the Business portfolio, ad account, Pixel, token, test code and domain.

## D-035: Sell engine, Module 3: config-driven ad landers at /l/<slug> (2026-10-11)

- **One content file per campaign, no code.** Each lander is a file in `apps/site/src/content/landers/<slug>.md`, and the file name is the URL: `/l/<slug>/`. Its fields are validated at build time:
  - `hook`: the ad's hook, word for word. It is rendered as the page's `<h1>`, so the ad's promise and the lander can't drift apart ("scent").
  - `sub` (sub-copy) and `cta` (button label).
  - `description` (tab and share text).
  - `campaign`: the `utm_campaign` the ads use, for `/admin`.
  - Optional `proof`: a quote, up to 3 stats, or an image.
  - The Markdown body is for "how it works" below the fold.
- **One way forward.** The header shows only the logo, with no nav links. Both CTA buttons go to the app's `/quiz` (Module 4), and the site script adds the touch and the marketing choice to them (D-033, D-034). The page sends `lp_view`, the buttons send `cta_tap`.
- **Price framing under the CTA** comes from `product.config.ts`: "Mulai dari ≈ Rp…/minggu", the cheapest plan per week rounded to Rp100 (`@factory/core/pricing`, shared with the paywall), plus the payment methods and "tanpa tagihan otomatis".
- **Not for search.** Landers are `noindex` and left out of the sitemap: they exist for ads, and duplicate copy across campaigns would only dilute the SEO pages.
- **Fast on a mid-range Android over 4G (LCP target < 2.5 s).**
  - The page is static HTML plus one small CSS file and the shared site script (`async` module, not render-blocking).
  - It uses the system font stack, so there is no web font to fetch.
  - The LCP element is the text headline. The optional proof image sits below the fold: lazy, responsive `srcset` (400/800 px, WebP via `astro:assets`), with width and height set (no layout shift).
  - The Meta Pixel loads only after consent, and after first paint.
- An example lander ships at `/l/contoh/`. The site test checks the `<h1>`, the CTA target, `noindex`, the `lp_view` event, and the sitemap exclusion.

## D-036: Sell engine, Module 4: config-driven quiz onboarding (2026-10-11)

- **The product defines the quiz** in `apps/app/src/features/quiz.ts` (product-owned). The definition has an `id`, 5 to 8 steps, and an optional `summary(answers)` that returns message keys. Step kinds:

  | Kind | Answer |
  |---|---|
  | `single` | One option, which auto-advances |
  | `multi` | Options with an optional `max`, then "Lanjut" |
  | `number` | A number within `min`/`max`, with an optional unit |

  All strings are i18n keys in `features/messages.ts`. A template ships as an EXAMPLE. Setting `quiz = null` turns the quiz off, and `/quiz` then sends visitors to sign-in.
- **The engine is template-owned.**
  - `@factory/core/quiz` holds the pure rules: `quizProblems`, `isValidAnswer`, `cleanAnswers`, `firstOpenStep`, `recapAnswers`.
  - `apps/app/src/core/quiz/runner.tsx` is the UI: one step per screen, an accessible progress bar ("Langkah n dari N"), a back button that keeps answers, and 56 px tap targets.
  - `apps/app/test/quiz.test.ts` checks in every product repo that the product's quiz is well-formed and that every key is translated.
- **Saved locally first.** Answers go to `localStorage` after every step, so they survive reloads and the magic-link round trip. On native they are in memory until Phase 10.
- **Attached after signup.** The protected layout renders only after the required consents, including `sensitive_data` for products that need it. It then posts the completed answers to `POST /api/quiz`: one `quiz_responses` row per user and quiz, which a retake replaces.
  - The API validates shape only (at most 8 answers; values are short strings, lists or finite numbers), because the questions live in the app.
  - Product API features read the answers to personalize. The export includes them and erasure deletes them.
- **The summary comes before signup or the paywall.** "Rencana kamu siap" shows the product's plan lines plus a recap of the answers. Its CTA leads to sign-in ("Simpan rencanaku"); what happens after sign-in is the paywall placement (Module 5).
- **Events:** `quiz_start`, `quiz_step` (with `step`), `quiz_complete`. They go first-party and to OpenPanel; `quiz_complete` also goes to Meta as Lead, with consent.
- **The template E2E is product-independent.** It answers whatever quiz the product defines (first option, or the lowest valid number), checks back navigation and the summary, signs in, and checks that the answers are attached (D-032 lesson).

## D-037: Sell engine, Module 5: the first real result before the paywall (2026-10-11)

- **Config.** `product.config.ts` gets `funnel`:
  - `coreAction` (default `"core"`): the name of the one core action.
  - `freeUses` (default 1): free uses of that action per user.
  - `paywallPlacement`: `after_quiz`, `after_first_result` (the default) or `after_quota`.
- **The quota is enforced on the server.** `requireAccessOrFreeUse` goes on the route that performs the core action.
  - Paid access passes and spends nothing.
  - Otherwise one free use is spent with an atomic upsert in `free_usage`: the increment happens only while `used < limit`, and a test fires 10 concurrent calls at a limit of 3.
  - Once the uses run out, the route answers `402 { error: "payment_required", reason: "free_uses_used" }`.
  - `x-free-uses-left` and `/api/me` `freeUses` tell the app how many uses are left. Reads of saved results must not use this gate.
- **Placements.**

  | Placement | When the paywall appears |
  |---|---|
  | `after_quiz` | The quiz summary leads to sign-in, then straight to `/pricing` (a one-time "after sign-in" flag). Pair it with `freeUses: 0` for a hard paywall. |
  | `after_first_result` | The product calls `reportFirstResult()` (`first_result`, once per device) when it shows its first result, and renders `<UpgradePrompt />` under it: the offer plus how many free uses are left. |
  | `after_quota` | Nothing until the API's 402. Then `<Paywall reason="free_uses_used" />` appears ("Jatah gratis kamu sudah habis"). |

- **The paywall (`PlanCards`, used by `/pricing` and `UpgradePrompt`).**
  - Plans come from config, each with "≈ Rp…/minggu" (`@factory/core/pricing`, rounded to Rp100).
  - The highlighted plan is the configured one, or else the longest (the 12-month plan). It shows its saving against the next shorter plan bought repeatedly, e.g. "Hemat Rp49.000 (16%) dibanding 6 bulan".
  - The real payment methods from `payments.methods` are listed (QRIS, DANA, ShopeePay, OVO, Virtual Account).
  - The site's `/harga` uses the same framing.
  - `paywall_view` is sent with a `surface`: pricing, first_result, free_uses_used or paid_feature.
- **The example feature** now shows the pattern: `POST /api/example/run` sits behind `requireAccessOrFreeUse`, and the screen shows the result, reports the first result and renders the prompt. Template tests use test-only `CORE = "/api/__test/core"` instead (D-032).
- **UU PDP.** The free-use counters are erased with the account.

## D-038: Sell engine, Module 6: unit economics in /admin (2026-10-11)

- **Ad spend in.** The `ad_spend` table keeps one row per Jakarta day, channel and campaign; re-entering the same key replaces the amount. There are two inputs:
  - manual entry in `/admin`;
  - CSV import of a Meta Ads Manager export (`POST /api/admin/spend/import`, raw text body, up to 1 MB; every other route stays at 64 KB). The export needs **Breakdown → By time → Day**. English and Indonesian column names, comma or semicolon separators, and both number formats are accepted, and summary rows are skipped. A multi-day row is rejected with an explanation instead of being guessed.
  - `campaign` must equal the ads' `utm_campaign`: that is the join to buyers. Set it in Meta as `utm_campaign={{campaign.name}}`.
- **Future API sync.** The interface is the `AdSpendSource` (`fetchDaily(range)`) plus `syncSpend`, writing `source: "api"`. A Meta Marketing API sync isn't built: it needs app review and a long-lived token.
- **Numbers out** (`GET /api/admin/economics?from&to&campaign`, pure functions in `@factory/core/economics/metrics`, unit-tested). The cohort is the users first seen in the range: the attribution's first visit, else signup.

  | Metric | Definition |
  |---|---|
  | CAC | Spend divided by cohort users who bought. Null when no spend was entered, rather than a misleading 0. |
  | ROAS D7 / D30 | Revenue within 7 / 30 days of the first visit, divided by spend. |
  | AOV | Average paid order of the cohort's buyers. |
  | Renewal rate | Of buyers whose first paid period has ended, the share who bought again. |
  | Estimated LTV | AOV / (1 − renewal rate), with the rate capped at 0.9 so tiny samples don't explode. |
  | LTV − CAC | LTV minus CAC. |

  - Totals are blended: all spend over all new buyers, organic included. Per-campaign rows join on `utm_campaign`, and a "(tanpa kampanye)" row shows organic buyers.
- **Funnel.** The view counts distinct visitors per step (`FUNNEL_STEPS`; `first_result` drops out for `after_quiz`) and the conversion from the previous step.
  - It is sequential: a visitor counts at a step only if they also reached the step before. Without that, visitors who enter midway (straight to `/pricing`, an organic sign-up) pushed rates above 100% in the first local run.
  - Benchmarks are configurable (`product.config.ts` `economics.benchmarks`). The defaults are a starting point, not truth.
  - The first step below its benchmark is flagged red: that is the layer to fix first (`/funnel-diagnose`).
- **Target CAC calculator.**
  - Breakeven CAC = price × (1 − payment fee) / (1 + ad tax). Target CAC = breakeven × `targetCacFactor`.
  - Defaults: fee 2%, ad tax 11% (Meta's VAT in Indonesia), factor 0.9.
  - The admin can change the fee and tax per plan in the UI. The calculator also shows the same numbers for the estimated LTV.
- **Refunds.** `POST /api/admin/refund` is used after refunding in the provider's dashboard.
  - It sets the payment to `refunded`, ends the access the payment granted now, and records the `refund` event (first-party plus OpenPanel). Refunded payments drop out of revenue. It is idempotent.
  - In the UI it is a two-tap confirm.

## D-039: Sell engine, Module 7: playbooks for specs, ads and diagnosis (2026-10-11)

- **Six new skills in `.claude/skills/`**, in the same format as the existing ones: a `SKILL.md` with `name`, `description`, `argument-hint` and `disable-model-invocation: true`, so they run only when the human types them.

  | Skill | What it does |
  |---|---|
  | `/spec-interview` | Asks one question per message, in order: who, problem, core loop, first 30 seconds, "aha", why they come back tomorrow, what they pay for, kill criteria. Pushes back when the scope is more than one core loop, writes `specs/<slug>.md`, and runs `spec-check`. |
  | `/ad-hooks` | 10 hooks with the formula, two each of: skeptic flip, before → after, name the pain, teach one thing, a push. Each is checked against Meta's standards and the product guardrails, and mapped to a lander `hook`. |
  | `/creative-brief` | One shootable 9:16 brief: who and where, scenes S1–S4 with timings, the CTA with the UTM template, rules, the safe zone. |
  | `/ad-test-plan` | Rp100K/day, one ad per test, a first read at 3,000 impressions. Kill at 2× target CAC with zero sales. Promote after at least 3 purchases over at least 3 days with CAC at or under target and ROAS D7 at least 1.75. Tracking is verified before any spend. |
  | `/funnel-diagnose` | Checks tracking first, then finds the first step below its benchmark (what `/admin` marks red) and maps it to one layer: creative, lander scent, onboarding, offer, or tracking. |
  | `/explain` | Five answers from the actual diff: what it does, the path from screen to database, the changed files, the proof, the likeliest failure. Ends with a recommendation. |

- **`/hooks` became `/ad-hooks`.** `/hooks` is a built-in Claude Code command (hook settings), and a skill can't reliably take its name.
- **The spec template has a "Core loop & funnel" section** (core loop, first 30 seconds, "aha", why users return, quiz, free uses and paywall placement, first hooks). It is optional for `spec-check`, so old specs stay valid, and `/spec-interview` fills it. `/build-from-spec` now covers the sell-engine steps: quiz, `requireAccessOrFreeUse`, `reportFirstResult` with `UpgradePrompt`, and landers.

## D-040: Sell engine, Module 8: ad and lander guardrails in CLAUDE.md (2026-10-11)

- **The new section "Ads and landers"** sits in `CLAUDE.md`, next to the product guardrails, so every agent session in every product repo reads it. It says:
  - Meta Advertising Standards apply, and the agent reads the current version before writing ad copy.
  - Health, fitness and food products: no before/after bodies, no weight-loss claims or timelines, no body shaming, no medical claims.
  - No personal attributes asserted about the viewer.
  - Promise only what the product does in its first session.
  - Scent: the lander's `hook` repeats the ad's hook word for word, and they change together.
  - Tracking only with consent, and only through `@factory/core/meta`.
  - Money events from the server only.
- **The playbooks enforce it.** `/ad-hooks`, `/creative-brief` and `/ad-test-plan` check these rules, and the lander schema makes the hook the headline (D-035).
- **Why in CLAUDE.md, not only in skills:** ads also get written outside the playbooks (a quick landing tweak, a new SEO page, a reply to "bikin caption iklan"), and `CLAUDE.md` is always loaded. Meta rejects or restricts ads and accounts that break these standards, which would stop a product's only acquisition channel.

## D-041: Dependency audit follow-up (2026-10-12)

- **`sharp` 0.35.5** is now an override in `pnpm-workspace.yaml` (GHSA-wq5f-xc86-pv6w). It is the same minor and passed the 14-day rule today. Astro uses it for build-time images, and miniflare uses it in dev and tests. It is not in the Worker runtime.
- **Still waiting under the 14-day rule:**

  | Package | Version | Eligible from |
  |---|---|---|
  | source-map-js | 1.2.2 | 2026-10-14 |
  | shell-quote | 1.11 | 2026-10-16 |
  | http-cache-semantics | 4.3.0 | 2026-10-18 |

- **The full audit (dev included)** also lists the advisories below. All are dev/build tooling, none in the Worker runtime, and none has a same-major fix that is eligible today, so they stay with their upstreams:

  | Package | Where it comes from | Fix status |
  |---|---|---|
  | `undici` 7.29.0 | wrangler/miniflare | The 7.29.1 fix isn't published yet |
  | `uuid` 7.x | Expo tooling | Fix needs a major bump |
  | `postcss-selector-parser` 6.x | Tailwind 3 | Fix needs a major bump |
  | `braces` | build tooling | No fix released |
  | `node-forge` | build tooling | No fix released |
  | `decode-uri-component` | build tooling | Fix needs a major bump |
  | `esbuild` | drizzle-kit | Fix needs a major bump |

  They are re-checked when the upstream packages update.

## D-042: Anonymous free uses: the first result before signup ("pay for proof") (2026-10-12)

- **Why.** Alif Academy's onboarding module (Model B, "Pay for proof") shows one real result before asking for anything. Our free uses (D-037) only worked after sign-in, and the magic-link round trip before the first result is where visitors drop off. Myna Fit's meal scan is the first product that needs this.
- **Config.** `funnel.anonymousFreeUses` (default 0, so it's off and nothing changes for existing products) must be at most `freeUses`, because the anonymous uses count toward the account's after signup. `funnel.anonymousPerIpPerDay` defaults to 20. It's generous on purpose: mobile carriers in Indonesia put many people behind one IP.
- **Server-enforced, two keys** (`free_usage`, no new table):
  - The device's random `anonId` (D-033). The app sends it as `x-anon-id` on every API call. It's random, so it isn't personal data.
  - The IP per Jakarta day, stored as `ip:` plus a SHA-256 of IP + secret. No raw IP is stored. If the IP cap refuses a request, the device's use is given back.
  - Private windows and new devices therefore can't farm free scans past the IP cap. The cron drops the IP rows after 2 days.
- **`freeUseGate(options)`.** `requireAccessOrFreeUse` is this gate with the product's config. Tests use explicit limits (`CORE_ANON`).
  - A visitor without a session spends an anonymous use; when none is left (or there's no device id) the answer is `401 { error: "sign_up_required" }`.
  - A signed-in user behaves as before: free uses, then `402 free_uses_used`.
- **At signup** the app posts the touch (`POST /api/attribution`, now once per device *and account*, so a second account on the same device is attached too).
  - `claimAnonymousUses` adds the device's uses to the account, capped at `freeUses`, and removes the device row, so signing up can't double the free uses.
  - The product-owned hook `claimAnonymousData(db, userId, anonId)` moves the visitor's results (e.g. their first meal scan) to the account.
- **App.** `<UpgradePrompt />` asks a visitor to "Simpan hasil & lanjut". It sets the after-sign-in target to `/pricing`, so the plans come right after the sign-in. `/api/me` reports a visitor's anonymous free uses.
- **Cost note.** A vision-model scan costs about Rp20 (Myna Fit's own measurement). The IP cap bounds abuse at roughly Rp400 per IP per day at the default.

## D-043: Consent before signup and a public entry screen for "pay for proof" (2026-10-12)

- **Why.** D-042 lets a visitor use the core action before signing up, but two pieces were missing. Myna Fit's migration found both (`specs/myna-fit.migration.md`, GAP-4 and GAP-5):
  - **No consent before processing.** Consents were recorded only for accounts. A health product processes data first (the quiz asks weight, height and age; the scan sends a photo to an AI provider abroad), and UU PDP needs explicit consent before that.
  - **No public screen.** The quiz always sent a visitor to sign-in, and product screens lived in the session-only `(app)` group.
- **Consent per device.**
  - `POST /api/anonymous-consents` records the required documents (terms, privacy, and `sensitive_data` when the product needs it) under `anon:<anonId>`. It reuses the `consents` table and needs no migration (its `user_id` has no foreign key). It's rate-limited per IP like the events beacon.
  - `freeUseGate` takes `consents`. `requireAccessOrFreeUse` passes the product's required consents, so an anonymous use without them is 403 `{ error: "consent_required", missing }`, checked before a use is spent.
  - `/api/me` reports a visitor's missing consents (with a device id) and, once signed in, moves the device's consents to the account (`claimAnonymousConsents`). They keep their original time, so the record shows when consent was given, and the account isn't asked again on `/consent`.
  - Unclaimed visitor consents are dropped after `ANONYMOUS_CONSENT_DAYS` (90) by the cron. Products delete a visitor's unclaimed results by then too.
- **Public entry.**
  - `funnel.anonymousEntry` is the app path of the product's public screen (e.g. `/scan`). It's required when `anonymousFreeUses > 0`, and the config refuses it otherwise.
  - The quiz then shows `<AnonymousConsentGate>` before the questions, and on completion leads a visitor to that screen instead of to sign-in. Without a quiz, `/quiz` redirects there.
  - The product's route file is a thin re-export outside `(app)`; `CLAUDE.md`'s ownership table now names such files product-owned.
- **Unchanged for existing products.** `anonymousFreeUses` defaults to 0 and `anonymousEntry` to null, so no gate is shown and the quiz still leads to sign-in.

## D-044: Upload routes get their own body limit (2026-10-12)

- **Why.** Every `/api/*` route took at most 64 KB, and the only exception (the ad-spend CSV) was hardcoded. A meal photo resized on the device to 1024 px JPEG is about 150–300 KB, so Myna Fit's scan couldn't be built without editing core (`specs/myna-fit.migration.md`, GAP-2).
- **How.**
  - `apps/api/src/features/uploads.ts` (product-owned) lists larger limits by exact path, e.g. `{ "/api/scan": 2 * 1024 * 1024 }`.
  - Core's `apiBodyLimit` applies them and caps any entry at 5 MB. Unlisted paths keep 64 KB, and the CSV import keeps its 1 MB.
- **Reading the file.**
  - `readImageUpload(c)` takes one multipart field and decides JPEG, PNG or WebP from the file's first bytes, never from the type the client claims.
  - Multipart, not base64 JSON: no 33% inflation, and React Native's `FormData` sends files natively.
  - HEIC is refused; apps convert to JPEG before sending (`expo-image-manipulator`).

## D-045: AI provider adapter with cost caps and a usage log (2026-10-12)

- **Why.** Myna Fit's meal scan calls a vision model. The template had no way to call a model, keep its key, cap its cost or log its use (`specs/myna-fit.migration.md`, GAP-1). Building that in the product would put provider code and secrets handling outside core.
- **Adapter** (`@factory/core/ai`): one call, `json({ system, text, image?, schema, maxOutputTokens })`, returns a parsed JSON answer or a typed failure (`quota`, `rate_limited`, `unavailable`, `bad_request`, `bad_output`, `refused`). It never throws.
  - **OpenAI** uses the Responses API, read from the current docs on 2026-10-12:
    - strict `json_schema` output;
    - the image as a data URL;
    - `store: false`, so the photo and answer aren't kept as a stored response;
    - `service_tier: "fast"` for Fast mode (reported back as `priority`).
  - **The mock** answers from a product function: local dev, tests, E2E and previews, at no cost.
- **Which provider.** `aiProvider(env, mock)`:
  - OpenAI when `OPENAI_API_KEY` is set;
  - the mock without a key in development, test and preview;
  - **nothing in production without a key**, so the route answers 503 instead of fake results in front of paying users.
  - `product.config.ts` `ai` holds the model and tier; the `AI_MODEL` var can override the model.
- **Cost.** List prices per model (standard tier; Fast is exactly twice) live in `OPENAI_PRICES`.
  - Every call is logged in the new core table `ai_usage` (account or `anon:<anonId>`, feature, model, tier, outcome, latency, tokens, cost in micro-USD). Failed calls are logged too and count toward the caps.
  - Check: a measured Myna Fit scan (1,680 in / 885 out on gpt-6-luna) costs 611 micro-USD standard and 1,221 Fast, before PPN.
- **Caps.** `requireAiBudget` (the product's `ai.perUserPerDay` and `ai.anonymousPerDay`) goes **before** `requireAccessOrFreeUse`, so a refused call spends no free use:
  - 429 `ai_limit` per account or device per 24 h;
  - 429 `ai_busy` once all visitors together reach the daily budget.
- **Privacy.**
  - Visitors' rows move to the account at signup (with the free uses), and unclaimed ones are dropped after 90 days by the cron.
  - An account's rows are in the UU PDP export and are deleted with the account.
- **Human step:** one OpenAI project per product with a monthly budget limit, and its key as a Wrangler secret (`SETUP_HUMAN.md` step 11).

## D-046: The product's own scheduled jobs (2026-10-12)

- **Why.** Products promise retention in their privacy policy (Myna Fit: delete visitors' unclaimed scans, and data 24 months after a plan lapses, with an email first), but only core's cron existed (`specs/myna-fit.migration.md`, GAP-6).
- **How.** `apps/api/src/features/scheduled.ts` (product-owned) exports `runProductScheduled(env, now)`. Core's cron calls it after its own jobs, every 30 minutes.
  - A throw is logged and reported to Sentry, and core's results still return.
  - Daily jobs check `now` themselves. The template's version does nothing.

## D-047: Products may add dependencies (2026-10-12)

- **Why.** Feature code needs packages the template doesn't have; Myna Fit needs `expo-image-picker`, `expo-image-manipulator`, `expo-haptics`, `expo-keep-awake`, `expo-audio` and a chart library. `package.json` ownership was undefined (GAP-7).
- **Rule.**
  - A product may add `dependencies` to `apps/app` and `apps/api` for its features, chosen like any dependency: ≥ 14 days old, pinned, recorded in the product's `docs/DECISIONS.md`. Expo-managed packages are added with `expo install`, so they match the Expo SDK.
  - It never changes the template's versions, scripts or other fields. Those come from the template on every sync.
- **Sync.** `docs/TEMPLATE_SYNC.md` resolves `package.json` dependency conflicts as "both": the template's versions plus the product's additions. Then `pnpm install` regenerates the lockfile.

## D-048: Product navigation: bottom tabs on phones, top bar on wide screens (2026-10-12)

- **Why.** The signed-in shell's top bar was hardcoded to Beranda / Akun / Admin. Myna Fit has four main screens (Beranda, Nutrisi, Gym, Profil) used one-handed at the gym (`specs/myna-fit.migration.md`, GAP-8).
- **How.** `apps/app/src/features/nav.ts` (product-owned) lists up to 4 tabs: path, label key, optional icon. Core always adds Akun (unless the product links `/account` itself) and Admin for admins.
  - **Phones and native** (narrower than 768 px): a bottom tab bar with 56 px targets above the home indicator (safe-area inset). Icons are tinted with the theme's real colours, because native SVG can't read CSS variables.
  - **Wide web:** the top bar with the same tabs.
  - **Without product tabs:** the template's top bar everywhere, unchanged.
- **Checked** in the browser with two temporary tabs: the bottom bar at 375 px, switching tabs, content scrolling above the bar, and the top bar at 1280 px. A test checks every product's tab list (`tabProblems`).

## D-049: Users' files in R2, owned through a core table (2026-10-12)

- **Why.** Myna Fit keeps a 160 px thumbnail per meal. Lovable stored them as data URLs in the row, which would fill D1 (about 15 MB per active user per year; 10 GB per database). The template had no object storage (`specs/myna-fit.migration.md`, GAP-3).
- **How.**
  - **Storage:** every product gets an R2 bucket per environment, bound as `FILES` (`<slug>-files`, `<slug>-files-preview`). `/new-product` creates them next to the D1 databases.
  - **Ownership:** the bytes live under the opaque key `f/<id>`. The core table `files` records the owner (an account or `anon:<anonId>`), feature, type and size.
  - **Moving to an account:** a visitor's file moves to the account at signup by updating its row. No object is copied.
  - **Product API:** `saveFile` returns the id the product keeps in its own row; `deleteFile` deletes only for the owner.
  - **Access:** `GET /api/files/:id` serves the owner only (session or device id). It sends `private, immutable` caching and `nosniff`, and answers 404 for everyone else, so ids aren't confirmed to strangers.
- **UU PDP.**
  - The account's files are listed in the export (each downloadable) and deleted from R2 and D1 with the account.
  - Visitors' unclaimed files are dropped after 90 days by the cron, like their consent and AI log.
- **Images aren't resized on the server** (Workers have no image library, and Cloudflare Images costs extra). Apps upload the small version they want stored.
- **Human, once per Cloudflare account:** enable R2 (`SETUP_HUMAN.md` step 2b). After that the agent creates the template's buckets and every product's.

## D-050: AI caps per feature (2026-10-12)

- **Why.** `requireAiBudget` counted all of a user's AI calls together. Myna Fit has photo scans (a vision call, 20 a day in its S&K) and typed meal text (much cheaper). With one cap, either scans weren't limited to 20 or text parsing stopped at 20 too. Found while creating `erdiprtm/myna-fit`.
- **How.**
  - `aiCallsSince(db, userId, since, feature?)` counts one feature when given. The existing `(user_id, created_at)` index already narrows to one user's last 24 h, so there is no new index or migration.
  - `aiBudgetGate` takes an optional `feature` with `featurePerUserPerDay`. The type makes them come together.
  - `requireAiBudgetFor(feature, perDay)` is `requireAiBudget` plus that feature's cap, and answers 503 for a product without AI.
- **The shared cap stays.** `ai.perUserPerDay` still caps all features together, so a product sets it to the total it allows (Myna Fit: 20 scans plus the text allowance). The anonymous budget stays global too.
- **Same answer.** A feature cap answers the same 429 `ai_limit`. The app knows which route it called, so it can say "scan habis hari ini, ketik manual saja".
- **The name must match** the `feature` the route passes to `runAi`, since the cap counts the log rows `runAi` writes.

## D-051: E2E starts its own server on :8788 (2026-10-12)

- **Problem.** On the Mac, local `pnpm e2e` often stopped with "Timed out waiting 120000ms from config.webServer", while a `wrangler dev` started by hand was Ready in seconds.
- **Root cause, reproduced.**
  - Another process held :8787, here another project's dev server answering 404 on `/api/health`.
  - `wrangler dev --port 8787` still says Ready, because workerd binds 127.0.0.1 and ::1 next to the other process's wildcard socket.
  - Playwright's health check uses Node's keep-alive agent. Its first poll reached the other server, so every later poll reused that socket and got 404 until the timeout.
  - With a 404 server on a spare port, real Playwright timed out; with the port free, the same run passed in 3 s. Start-up isn't slow, so a longer timeout wouldn't help.
  - The log only *looked* cut off after the cron warning: Playwright shows the server's stderr, not its stdout (where "Starting local server" and "Ready" go).
- **Fix.**
  - E2E runs its own `wrangler dev` on **:8788**, so it never meets `pnpm dev` on :8787.
  - `reuseExistingServer: false`: a stale `wrangler dev` has old code or other vars (for example no `ADMIN_EMAILS`), and reusing one silently made E2E fail.
  - `scripts/port-free.mjs` stops the run within a second, with an `lsof` hint, when anything already listens on :8788.
  - `DEBUG=pw:webserver pnpm e2e` shows the server's log (`CLAUDE.md`).
- **Ruled out:** stdin or TTY handling, wrangler's AI-agent notice, telemetry or update checks, and the R2 binding. Started the way Playwright starts it (shell, detached, stdin an open pipe), with all of these present, wrangler was Ready in about 6 s.

## D-052: Products get fuller design tokens (2026-10-13)

- **Problem (from Myna Fit).** Every product needs its own look. A product could only change colors, one radius and a font name, and the font name wasn't even used. Component shapes were fixed, and products may not edit `packages/ui` or `core/`.
- **The new tokens in `brand.tokens`** are all optional; unset gives exactly today's look.

  | Token | Values | Default |
  |---|---|---|
  | `radii` | `card`, `button`, `chip`, `input`, `sheet` (CSS lengths) | Each equals `radius`, except `chip`, which stays a pill |
  | `controlHeight` | Button and input height in px, 44–72 | 48 (`3rem`), like `h-12` |
  | `shadow` | Card shadow: `none`, `soft` (`shadow-sm`), `lift` (`shadow-md`) | `none` |
  | `density` | `compact` (tighter cards and screens) or `regular` | `regular` |
  | `weights.heading` | `medium` to `extrabold` | h1 bold, h2/h3 semibold |
  | `weights.body` | `normal` or `medium` | `normal` |
  | `fonts` | Bundled files (at most 6) | none |

- **How it reaches the components.**
  - Radii and control height are CSS variables written by `scripts/gen-theme.mjs` (`--radius-card`, `--control-height`, …), with literal values because NativeWind resolves one level of `var()` on native. Tailwind maps them to `rounded-card/button/input/chip/sheet` and `h-control`.
  - Shadow, density, weights and fonts are classes chosen by pure functions in `@factory/ui` (`lib/classes.ts`), from tokens the root layout passes in `UiThemeProvider`.
  - Without a provider the components use `defaultTokens`, so nothing changes for anyone who doesn't opt in.
- **Fonts without Google.** `fonts: [{ family, file, weight }]` names files in `apps/app/assets/fonts/` and `apps/site/public/fonts/` (both product-owned). The schema requires `fontFamily.sans` and `heading` to name listed families once any font is bundled.
  - App (web and native): `gen-theme` writes `apps/app/src/core/fonts.generated.ts` (static `require`s for Metro), the root layout loads them with `expo-font` (SDK 57's `57.0.4`), and Tailwind's `font-sans` / `font-heading` name those families.
  - Site: `gen-theme` writes self-hosted `@font-face` rules and `--font-sans` / `--font-heading` into `tokens.css`.
  - No font: no `useFonts` call, nothing waits, nothing flashes.
- **Tests.** The schema rejects bad lengths, heights under 44 or fractional, unknown enums, path-like or non-font file names, and families that aren't bundled. `gen-theme` writes the new variables (defaults equal the old values) plus the fonts. A snapshot pins the default classes. `@factory/ui` now has its own Vitest suite.
- **Sync.** The generated files are regenerated with `pnpm theme` after a sync (`docs/TEMPLATE_SYNC.md`). Font files belong to the product.

## D-053: Products restyle components with variants in features/theme.ts (2026-10-13)

- **Problem.** Tokens (D-052) cover sizes, radii, shadow and fonts. Shapes and styles that aren't tokens still lived only in `packages/ui`, which products may not edit. Example: a primary button that is `rounded-2xl h-14 font-bold` while the outline button stays standard.
- **Decision.** The product-owned `apps/app/src/features/theme.ts` exports `variants: UiVariants`:
  - `button`: `base`, per `variant` (default/secondary/outline/ghost/destructive/link), per `size`, and the label (`text`) per variant;
  - `card`, `badge`, `input`;
  - `text`, per variant (h1/h2/h3/lead/muted/small/default).

  The root layout passes it to `UiThemeProvider` next to the tokens. Each class function in `@factory/ui` merges the product's classes **last** with `cn()`, so a product class replaces the default it conflicts with and adds the rest. The template's file is empty.
- **`cn()` knows the token utilities.** `tailwind-merge` is extended with the radius names (`card`, `button`, `input`, `chip`, `sheet`) and the `control` size. Without that, `rounded-2xl` wouldn't replace `rounded-button`: both classes would stay and CSS order would decide. This is also part of D-052's PR.
- **Tailwind sees the product's classes.** `features/theme.ts` sits under `apps/app/src/**`, which the content scan already covers, so its classes compile on web and native.
- **Tests (`@factory/ui`).**
  - A product makes the primary button `rounded-2xl h-14` with a `font-bold` label, without touching `packages/ui`.
  - Overrides apply only to the variant and size they name.
  - Cards, badges, inputs and headings restyle.
  - Empty variants change nothing.

## D-054: Display slots for core screens (2026-10-13)

- **Problem.** Tokens and variants (D-052, D-053) restyle components, but core screens keep their layout: the quiz, sign-in, consent, pricing, tab bar and Akun header. Myna Fit wants its quiz as chat bubbles with a stepper for numbers (P-004), and its own headers. Products may not edit `core/` or core route files.
- **Decision: display slots, logic stays in core.**
  - `apps/app/src/core/slots.ts` defines `CoreSlots`. The product-owned `apps/app/src/features/slots.tsx` fills it, and the template's is empty.
  - A core screen renders the slot if it's filled, otherwise its default. A slot only gets finished, display-ready props.

  | Slot | Replaces | Props |
  |---|---|---|
  | `quizStep` | One quiz step | `step`, `value`, `onAnswer`, `back`, `progress`, `t` |
  | `quizSummaryHeader` | The "Rencana kamu siap" header | Display text |
  | `signInHeader` | The sign-in header | Display text |
  | `consentHeader` | Header on `/consent` and the pre-signup gate | Display text, plus `where` |
  | `pricingIntro` | The `/pricing` intro | Display text |
  | `planCard` | One plan (`/pricing`, UpgradePrompt) | Formatted price, per week, saving, `onBuy`, `busy` |
  | `tabItem` | One bottom tab's content | `label`, `active`, `Icon`, theme `colors` |
  | `tabBarClassName` | Extra classes for the bar | (a class string) |
  | `accountHeader` | The Akun header | Display text, plus product name and logo |

- **Hard rules in code (and tests).**
  - **Consent (UU PDP).** `/consent` and the pre-signup gate now share `ConsentForm`. The `consentHeader` slot replaces only the title and subtitle. The checkboxes, their legal text and the accept button are core's.
    - The button is `disabled={!canAccept(needed, checked)}`, and `submit` checks `canAccept` again.
    - `canAccept` (pure, tested) is false until every required consent is checked, and false for an empty list.
    - The header slot's props have no submit, checkbox or accept handle; a type-level test pins this.
  - **Quiz.** `answer()` drops any answer that fails `isValidAnswer` before it's stored, so a custom step can't skip a step or store bad data.
  - **Prices.** `PlanCards` returns nothing unless `showsWebPrices(Platform.OS)` (web only, tested for every native OS), whatever `planCard` renders. The slot gets prices formatted from `product.config.ts` and a checkout callback; it can't set a price.
  - **Access.** `requireAccess` and the free-use gate are on the API, and slots run in the app, so a slot can't reach them.
  - **Tab bar.** Core keeps the press target, `role="tab"`, selection state and navigation; `tabItem` draws the inside only.
- **Tests.** `apps/app/test/slots.test.tsx` runs in every product repo:
  - a minimal custom slot set that type-checks;
  - the consent rule and the shape of the header slot's props;
  - quiz answer validation;
  - no web prices on native.

  The template has no React Native render-test setup, so the consent button's disabled state is proven by the shared form's structure plus the pure rule, not by rendering a slot. Template E2E runs with the default (empty) slots.

## D-055: Template gaps found in Myna Fit: consent completion, trial-aware copy, config-following tests (2026-10-13)

- **Consent completion.** `/consent` sends only the documents still missing, for example `sensitive_data` for an account created before a product turned it on. `POST /api/consents` used to demand every required document in the request, so those users were stuck. It now checks the recorded consents **plus** the accepted ones and refuses only if that set is still incomplete (`missingRequired` lists what's left). `POST /api/anonymous-consents` follows the same rule and records only what was accepted.
- **Trial-aware paywall copy.** `paywall.body` says "Mulai coba gratis". Products without a trial now get `paywall.bodyNoTrial` (`paywallBodyKey(product.trial.enabled)`).
- **Template tests follow the product's config,** taken from Myna Fit, where they were made generic (D-028 / D-032 lesson):
  - API `startTrial()`: the trial endpoint when the product has a trial, else a direct trial entitlement.
  - Consent counts and lists come from `requiredConsents(config.legal)`.
  - The trial-only tests are skipped without a trial, and a "trial is closed" test replaces them.
  - E2E: `navItem()` matches a top-bar link or a bottom tab (D-048), and the consent screen ticks every box shown.
  - The quiz E2E knows "pay for proof".
  - The access-expiry test buys instead of starting a trial when there's none.
  - The site test checks the product's first lander instead of `contoh`.
- **Lander hooks may run to 160 characters** (was 120). Myna Fit's formula hooks need about 124.
- Not taken now (noted in Myna Fit's STATUS): "spend a free use only on success" (Myna Fit's P-005), persistent native storage (Phase 10), and the `blob:` CSP note.

## D-056: A free use can be spent only on success (2026-10-13)

- **Problem (Myna Fit P-005).** `requireAccessOrFreeUse` spends the free use before the handler runs. A blurry or non-food photo used up a visitor's only free scan and showed "sign up" instead of the first result. Myna Fit worked around it with its own read-only pre-check.
- **Decision.**
  - `freeUseGate({ ..., spend: "on_success" })`, with `checkAccessOrFreeUse` as the product's ready-made gate, runs the same checks as before: access, device consent (D-043), free uses left per account or device, and the IP's daily cap. It spends nothing.
  - The handler calls `spendFreeUse(c)` once it has a real result:
    - `null` means "send it";
    - a response means "send this instead", the same 401 `sign_up_required` or 402 `free_uses_used` as before.
  - The spend uses the same atomic upserts (D-037, D-042), so when concurrent requests race for the last free use, exactly one gets the result.
  - Paid access never spends.
  - The default stays `on_request`, so existing products behave the same.
- **Cost.** Failed attempts don't spend a free use, but each still costs the AI call. The AI budget caps (`requireAiBudget(For)`, D-045/D-050) still bound them, and the route should put that cap before the gate.
- **Tests.**
  - Failed attempts keep the free use; the first real result spends it.
  - Six concurrent requests: one gets the result, five get 401.
  - A signed-in user spends one per result, then gets 402.
  - Paid access spends nothing.
  - The device's consent is still required.

## D-057: Bundled fonts with several weights per family (2026-10-13)

- **Problem (Myna Fit feedback 1).** `fonts.generated.ts` keyed fonts by family, so a second weight of the same family was a duplicate object key (TS1117). A product could bundle one weight, and browsers faked bold from the regular file. Myna Fit stayed on the system font.
- **Decision.**
  - **Config.** `fonts` may list one family several times with different `weight`s, up to 12 files. The same family and weight twice is rejected.
  - **App, web and native.** Each file is registered with expo-font as `"<family>_<weight>"`, because native platforms pick a font by file, not by `font-weight`. The Tailwind config builds a class per role and bundled weight (`font-sans-400`, `font-heading-800`, …) and safelists them, since they come from config.
  - **`@factory/ui`.** It knows each text's weight: h1 bold, h2/h3 semibold, body normal, labels and badges semibold, all after `weights` overrides. `fontClass()` picks the nearest bundled file, and a tie goes to the heavier file. `UiTokens.fonts` is now the bundled weights per role, or `false`.
  - **Site.** Unchanged: one family with an `@font-face` per weight, so CSS `font-weight` picks the right face.
- **Correction to D-052.** Only `.ttf` and `.otf` are allowed now. Metro (and expo-font on native) can't load `.woff`/`.woff2`: the first build with a `.woff` failed with "Unable to resolve module". The site serves the same files.
- **Checked in a real build.** With a temporary two-weight config (a 400 and a 900 file), the web build's `<h1>` computed to `Arial_900`, the body to `Arial_400`, and both faces were `loaded`. The config was reverted afterwards. Native isn't checked yet; that's the Expo Go check in the product.
- **Tests.**
  - The config accepts 5 weights of one family and rejects a duplicate and a `.woff2`.
  - The generator writes 5 distinct keys (snapshot, no duplicate keys), and the site writes 5 faces.
  - `@factory/ui` uses the real ExtraBold for headings, the regular file for body text, and the nearest weight as a fallback.
  - The default classes snapshot is unchanged (no fonts means the platform font).
- **Note for products.** A product variant class like `font-extrabold` on its own changes only the weight. On native, also add the matching `font-sans-800`, or use the `weights` tokens, which pick the file automatically.

## D-058: Render tests for app components, and slot follow-ups (2026-10-13)

- **Render tests (Myna Fit feedback 5).**
  - `apps/app` tests run in jsdom, with `react-native` aliased to `react-native-web` (resolved from `apps/app`, since `packages/ui` doesn't depend on it) and `react-native-svg` stubbed. They use `@testing-library/react` 16.3.3 and `jsdom` 30.1.1, both published at least 14 days before.
  - Metro's web extensions come first, so `*.web.ts(x)` files resolve as in the web build.
  - Styles aren't under test (no NativeWind transform); behavior, roles and states are.
  - A product's `slots.tsx` that imports React Native components now loads in the template tests. Myna Fit's `require()`-at-render workaround can go.
- **The consent rule is now proven by rendering** (D-054 noted it wasn't). `ConsentForm` renders with a product `consentHeader` slot (mocked): the slot shows, core's three checkboxes are there, the accept button is `aria-disabled` and pressing it does nothing until all three are checked, and then it accepts once.
- **Slot follow-ups (Myna Fit feedback 4).**

  | Change | Detail |
  |---|---|
  | `quizSummaryBody` slot | Gets the translated plan lines and the answer recap. The "next" and "back" buttons stay core's. |
  | Default summary card | Lost the stray `pt-6` top gap. |
  | Numbers in the recap | Formatted for the locale with `formatNumber`: "71,5 kg" in Indonesian. A render test checks it through the slot. |
  | `billingReturn` slot | Gets the state (checking/paid/failed/timeout), core's text, `done`, and the home action. Core still polls the API and decides the state. |
  | `coreTabIcons` (`home`, `account`, `admin`) | Lives in `slots.tsx`, not `nav.ts`: a new export in an already product-edited `nav.ts` would break products at the next sync, while a new optional slot field can't. A product tab keeps its own icon. |
  | Akun's segmented controls | Labels stay on one line and shrink to fit (`numberOfLines={1}`, `adjustsFontSizeToFit`). The language is shown as "Indonesia" / "English", and the E2E matches either name. |

## D-059: A smaller first web bundle: signed-in core screens in one lazy chunk (2026-10-13)

- **Problem (Myna Fit feedback 2).** With async routes off, every route sits in the entry bundle. The public funnel (`/quiz`, a product's scan) therefore downloaded the signed-in core screens, better-auth's client (≈100 KB raw, used only by sign-in and Akun), the admin economics view, and `react-native-svg` for the consent gate's check glyph.
- **Decision.**
  - **`core/signed-in/`** holds sign-in, Akun, Admin, pricing and the billing return page. Their route files are now one-line `lazyScreen(() => import("…/core/signed-in").then((m) => m.X))` wrappers.
  - It's **one chunk** on purpose. Metro moves modules shared by two lazy chunks into `__common`, which `index.html` loads eagerly; Myna Fit measured per-screen `import()` saving only 32 KB.
  - **`@factory/ui` Checkbox** draws its glyph with a plain DOM `<svg>` on web (`check-icon.web.tsx`). Native keeps `react-native-svg`.
- **Measured (`expo export`, template app):**

  | | Entry raw | Entry gzip |
  |---|---|---|
  | Before | 1,575,036 B | 418,359 B |
  | After | 1,384,028 B | 366,352 B |
  | Change | −191 KB | −52 KB |

  The lazy chunk is 144 KB raw / 39 KB gzip, and no `__common` file appeared. better-auth and `react-native-svg` are no longer in the entry.
- **Guard.** `apps/app/test/bundle-split.test.ts` (Myna Fit's P-022 pattern) walks the static import graph of every route. It fails if a route statically reaches `core/signed-in`, the economics view or `core/auth/client.ts`, and it checks that each wrapper uses the shared `import()`.
- **Not taken.**
  - Lazy `en` messages (~4 KB gzip for core): when a product's default locale is `en`, its strings would flash, and the product catalogs live in one module the template can't split.
  - Expo Router `asyncRoutes`: re-measured by Myna Fit, more round trips for ~35 KB.
  - Experimental tree shaking: a separate, guarded change.

## D-060: Native storage survives app restarts (2026-10-13)

- **Problem (Myna Fit feedback 6).** On native, theme, language, quiz progress and the "after sign-in" target lived in memory, so closing the app lost them. Myna Fit's meal drafts had the same problem.
- **Decision.**
  - **`core/kv`** reads synchronously, like the web's `localStorage`:
    - On native, `@react-native-async-storage/async-storage` 2.2.0 (the version Expo SDK 57 bundles, so no 14-day pick) is loaded into a cache once at start (`hydrateKv`). Reads come from the cache, and writes go to both.
    - On web, `kv.web.ts` is `localStorage` and always ready.
  - **The root layout** waits for fonts and storage on native. On web, `kvReady()` is true from the first render, so nothing waits and nothing flashes.
  - **Keys** are the same as on web: `theme`, `locale`, `factory.quiz.<id>`, `factory.afterSignIn`.
  - **Products** may use `kvGet` / `kvSet` / `kvRemove` for their own drafts.
- **Not used:** `expo-secure-store`. None of this is secret, and AsyncStorage has no small size limit per value.
- **Tests (`apps/app/test/kv.test.ts`).**
  - With a mocked persistent AsyncStorage, a fresh module ("next app start") sees the quiz progress, theme, locale and after-sign-in target written by the previous one.
  - `kvReady()` is false until hydration.
  - Corrupt stored JSON gives an empty state, not a crash.

## D-061: Local sign-in from the Expo dev server, and template sync without shared history (2026-10-13)

- **Dev sign-in (Myna Fit feedback 7).** With `pnpm dev`, the app runs on `:8081` and the API on `:8787`, so Better Auth refused the magic-link request: "Invalid origin: http://localhost:8081", 403.
  - `devTrustedOrigins(env)` adds `http://localhost:8081` and `http://127.0.0.1:8081` to `trustedOrigins` **only when `APP_ENV` is `development`**. Never in test, preview or production.
  - Sign-in's callback goes back to the app's own origin when `EXPO_PUBLIC_API_URL` points elsewhere (`appReturnUrl`). It stays relative when deployed (same origin).
  - Tests: the rule per environment, and the request with Origin `:8081` is refused in tests. Checked on a real `wrangler dev` (development): Origin `:8081` gets 200, an unknown origin 403.
- **Template sync (Myna Fit feedback 8).** "Create from template" plus squash-merged sync PRs mean a product never shares history with the template. Every `/sync-template` needed `--allow-unrelated-histories` and a hand-picked 3-way base.
  - `/new-product` writes `.template-version`, the template commit the repo starts from.
  - `scripts/template-sync.mjs` applies `git diff <.template-version>..template/main` with `git apply --3way --index`. Real conflicts get the usual markers, and then it records the new commit.
  - `/sync-template` and `docs/TEMPLATE_SYNC.md` use it.
  - A test with two temporary git repos without shared history checks that the template's changes arrive, product-only files stay, a line changed on both sides is marked as a conflict, `.template-version` moves, and a second run is a no-op.
  - Existing products write their last synced commit into `.template-version` once. For Myna Fit that is `2f425e32baff993910d97b4fb817995de4d7b2e8`.
- **Docs.** The web app's CSP blocks `fetch(blob:)`, so uploads go base64 → `Blob` in memory (noted in `/build-from-spec`).

## D-062: Experimental tree shaking for the web export, behind E2E and a preview check (2026-10-13)

- **Change (Myna Fit feedback 2c).** The app's web `build` script sets `EXPO_UNSTABLE_TREE_SHAKING=1 EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH=1` (Expo's tree-shaking guide, read 2026-10-13). It's production `expo export` only, and native builds aren't affected: they don't use this script.
- **Measured on the template app**, after D-059:

  | Bundle | Before | After |
  |---|---|---|
  | Entry | 1,384,028 B raw / 366,351 B gzip | 1,363,090 / 360,906 (−21 KB raw, −5 KB gzip) |
  | Lazy Sentry chunk | 1,149,630 B | 618,597 B |
  | Lazy signed-in chunk | 144 KB | 135 KB |

- **Why it's acceptable although Expo calls it "very experimental".**
  - All 10 E2E pass against the tree-shaken build.
  - CI's preview smoke test runs on it for every PR.
  - On the PR's preview, a forced error was checked to load the shrunk Sentry chunk and reach Sentry's ingest.
- **Rollback.** Remove the two variables from `apps/app/package.json` `build`. Nothing else depends on them.
- **Caveats** (from the guide): only ESM imports and exports are shaken; adding a CommonJS Babel transform would silently undo it; and builds use more memory.

## D-063: API tests get 15 s per test and hook (2026-10-13)

- **Problem (Myna Fit feedback round 2, item 3).** On a busy laptop (load 15–30), `pnpm verify`'s test step sometimes failed 2–5 API tests with "Test timed out in 5000ms". It was always the first sign-in of a file, while the workerd pool started up and the other packages' tests ran at the same time. Alone, the same tests pass.
- **Decision.** `testTimeout` and `hookTimeout` are 15 s for `apps/api` only. They're a ceiling, not a wait: a fast test still ends at once. A real hang still fails, after 15 s instead of 5.
- **Not chosen.**
  - Running the API tests after the others (turbo `dependsOn`): it makes every `pnpm verify` slower to fix a rare case.
  - Limiting the pool's concurrency: same cost.
- **Check.** All packages' tests (`turbo test --force`) ran three times in a row with 16 busy-loop processes on an 8-core Mac (load 50 to 75): green every time.
  - Without the change, one run under the same load was also green, so the 5 s timeout didn't reproduce here. The fix follows Myna Fit's measurement on its machine.

## D-064: Each E2E run gets a fresh local D1 and KV (2026-10-13)

- **Problem (Myna Fit feedback round 2, item 2).** E2E migrated and served the same `.wrangler/state` on every run, the one `pnpm dev` uses too. Counters carried over:
  - After about 20 funnel runs in one Jakarta day, `anonymousPerIpPerDay` (20) was reached for 127.0.0.1. The funnel E2E then failed with "Scan gratismu sudah terpakai".
  - CI never saw it, because it starts with a fresh D1.
  - The product couldn't reset it: the guard hook rightly blocks `wrangler d1 execute … delete`, even with `--local`.
- **Decision.**
  - E2E's `wrangler dev` and its migrations use **`--persist-to .wrangler/e2e`** (in `apps/api`, gitignored with the rest of `.wrangler/`).
  - `scripts/e2e-state.mjs` empties that folder at the start of every run, before migrating. It only ever touches that folder, so `pnpm dev`'s data stays.
  - Runs no longer share counters with each other or with `pnpm dev`, and nobody has to delete rows.
- **Not chosen.** A different `cf-connecting-ip` per test: it fixes only this counter, and the shared state would stay.
- **Tests.**
  - `scripts/e2e-state.test.mjs`: the E2E folder is emptied, `.wrangler/state` is untouched, and a first run with no folder is fine.
  - The funnel spec ran 25 times in a row as separate runs (server start each time): green every time.
  - The E2E database held the same row counts after each run, so nothing accumulates.

## D-065: Bundled fonts swap in on web instead of holding back the first screen (2026-10-13)

- **Problem (Myna Fit feedback round 2, item 1).** `useAppFonts()` returned false until every bundled font file had loaded, and the root layout rendered nothing until then. Myna Fit measured production `/quiz` with 4 Plus Jakarta Sans weights (Lighthouse 13.5.0 mobile, median of 5): score 71, versus 80 with the system font, and LCP about 4.9 s versus 3.5 s.
- **Decision.** Products still choose any font (D-052, D-057); only how it loads changes.
  - **Web** (`core/font-loading.web.ts`): never waits.
    - Every face is registered with `font-display: swap`, keeping the `"<family>_<weight>"` names, so D-057's classes still work.
    - The first screen renders at once in the fallback stack. `tailwind.config.js` gives every font class `"<family>_<weight>", system-ui, sans-serif`.
  - **Native** (`core/font-loading.ts`): waits as before. The files come from the app bundle, so it's quick, and a swap would reflow. NativeWind uses only the first name of a font-family list on native, so the fallback stack changes nothing there.
- **Measured locally** on the template app, `/quiz`, Lighthouse 13.5.0 mobile, 5 runs each. Four bundled files of about 130 KB (400/600/700/800), like Myna Fit's:

  | Variant | Median score | LCP | FCP |
  |---|---|---|---|
  | System font | 85 | 3.2 s | 0.8 s |
  | Bundled, waiting (before) | 63 | 5.2 s | 2.6 s |
  | **Bundled, swap (this decision)** | **85** | **3.3 s** | **0.85 s** |
  | Bundled, swap + `<link rel=preload>` for body and h1 | 69 | 4.3 s | 0.9 s |

- **Not taken: preloading.** It made LCP a second worse: the two preloaded files compete with the JS bundle for the throttled connection, and the screen can't paint until the JS has run anyway.
- **Not taken: subsetting in `pnpm theme`.** The font files are product-owned (`apps/app/assets/fonts`), and whether a font may be subset is a licence question per font (OFL without a Reserved Font Name allows it). The template shouldn't change them on its own.
  - A product that wants smaller files can subset them once and commit the result. For example, Latin plus Latin-1 is enough for Indonesian: `pyftsubset <file> --unicodes="U+0000-00FF,U+2013-2014,U+2018-201D,U+2022,U+2026,U+20AC,U+2122" --output-file=<file>`.
  - With swap, file size no longer delays the first screen, only how soon the face changes.
- **Tests.**
  - `apps/app/test/font-loading.test.ts`: on web it's ready at once and every face uses swap; on native it waits for the files.
  - `e2e/tests/fonts.spec.ts` (runs in products with bundled fonts, skipped otherwise):
    - with every font request held, the sign-in button's text is visible in the fallback stack;
    - the face isn't loaded yet;
    - after releasing the requests, the bundled face loads.
  - Checked against the old behaviour: that spec fails (the button never appears while fonts are held).

## D-066: Shared CI secrets from one file on the human's machine (`pnpm setup-secrets`) (2026-10-14)

- **Problem.** Every new product repo needed `CLOUDFLARE_API_TOKEN` pasted by hand (`gh secret set`), and `CLOUDFLARE_ACCOUNT_ID` only if the agent had it in its environment. Same value, every repo, every time.
- **Decision.** `scripts/setup-secrets.mjs` (`pnpm setup-secrets`), run in the new repo right after `/new-product` creates it (playbook step 6).
  - **Values** only from `~/.config/factory/.env.shared`. A file inside the repo is refused (checked after resolving symlinks). The script never prints a value: each one goes to `gh secret set <NAME> --repo <repo>` on **stdin**, never argv (as D-027). gh's error text is redacted before it is shown. Unreadable lines are named by line number only, since their text may be a secret.
  - **Names** only from `factory.secrets.json` (committed, a plain JSON array): `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`. Other names in `.env.shared` are never set, only counted. The file is template-owned (`docs/TEMPLATE_SYNC.md`): it lists shared infra tokens, and products' own secrets stay per repo (`docs/SECRETS.md`).
  - **Flags:** `--repo owner/name`, `--dry-run`, `--only NAME,NAME` (names must be in the allowlist, else usage error, exit 2).
  - **Preflight**, all problems reported at once with the exact fix: gh installed, `gh auth status`, `.env.shared` exists, the allowlist exists, and the target repo resolves (`gh repo view`, unless `--repo`). It runs on a dry run too, so a dry run is a full rehearsal.
  - **Exit:** 1 when a selected name is missing or empty in `.env.shared`, or gh failed to set one. Present names are still set first, so a rerun after adding the missing line finishes the job. Names left out by `--only` are "skipped", not missing.
  - Warns (doesn't stop) when `.env.shared` is readable by group or others: `chmod 600`.
  - `.gitignore` also ignores `.env.shared` / `*.env.shared` (already covered by `.env.*`, listed explicitly for clarity).
- **Agent guardrails.** `.claude/settings.json` puts `pnpm setup-secrets`, `pnpm run setup-secrets` and `node scripts/setup-secrets.mjs` under **ask**, like `gh secret set`: the agent may run it, but the human approves each run (dry runs too). The guard hook already blocks any Bash command naming `.env.shared` (its `.env.*` rule); `scripts/guard-destructive.test.mjs` now proves it for this path.
  - A `Read(~/.config/factory/**)` deny rule was meant to go with it, but the agent's edit was refused as self-modification. The human adds it (one line, see the PR).
- **Not chosen.**
  - Org-level GitHub secrets: the repos live under a personal account, which has none.
  - Setting the secrets inside `new-product.mjs`: the playbook step keeps creating the repo and handing over secrets as separate, approvable steps, and the same command serves rotation (`--repo … --only …`).
  - `--body` / env-var passing to gh: both expose the value in the process list.
- **Tests.** `scripts/setup-secrets.test.mjs`: env parsing (quotes, escapes, comments, `export`, bad lines), allowlist validation and filtering, flags, preflight failures with fixes, dry run, `--only`, missing and failed names, redaction, and a CLI run with a fake `gh` on `PATH` that proves values arrive on stdin and never in argv or output. Checked by mutation: passing the value with `--body` fails three tests.

## D-067: Every email has a Reply-To, by default the product's contact address (2026-10-14)

- **Problem (Myna Fit feedback round 3, item 2).**
  - Resend only sends from a verified domain. Myna Fit verified the subdomain `hello.mynahealth.id`, so `MAIL_FROM` is `halo@hello.mynahealth.id`, an address with no inbox.
  - Customer service is `halo@mynahealth.id` (Google Workspace), and core emails had no Reply-To. A customer's reply to a sign-in or payment email was lost.
  - An AI support agent for `halo@` is next for Myna Fit, and replies must reach it.
- **Decision.**
  - `emailProvider(env, defaultReplyTo)` puts a Reply-To on every email it sends:
    - `MAIL_REPLY_TO` (optional Worker secret or var), else
    - the default the API passes: `legal.contactEmail` from `product.config.ts`, which the legal pages already name as the contact.
    - An email that sets its own `replyTo` keeps it.
  - It covers every core email: the magic link, receipts, and renewal and expiry reminders. Those are all the emails core sends today.
  - Resend's field is `reply_to` (`POST /emails`, `string | string[]`; docs read 2026-10-14). It is left out of the body when there's no Reply-To. The dev log prints `reply-to=…`.
- **Why a default rather than "unset = no header".** Every product has a real `contactEmail` before launch (`/launch-check`), and it's where people are told to write. Without the default, each product would have to remember one more secret to not lose replies.
- **Tests.**
  - Core:
    - Resend's body has `reply_to` when set and no such field when unset;
    - `MAIL_REPLY_TO` wins over the default, and an empty value falls back to it;
    - with neither there's no Reply-To;
    - an email's own Reply-To is kept;
    - the dev log shows it.
  - API: the magic link, the receipt and the renewal reminder are captured with `replyTo` = `legal.contactEmail`.

## D-068: On one domain, visitors without a session see the landing page at "/" (`domain.anonymousHome`) (2026-10-14)

- **Problem (Myna Fit feedback round 3, item 1).**
  - With app and site on one domain (Myna Fit P-027, Myna Flow P-019), `/` belongs to the app Worker, so a returning customer lands in the app, signed in.
  - But core's guard sent everyone without a session to `/sign-in`. A stranger who typed `fit.mynahealth.id` (from word of mouth or a bio link) got a login form instead of the pitch.
  - Products couldn't fix it:
    - routing `/` to the site breaks the app's home;
    - the landing can't see Better Auth's HttpOnly cookie;
    - the guard is core.
- **Decision. `domain.anonymousHome`** in `product.config.ts`: a site path such as `/mulai/`. Unset (`null`) = today's behaviour.
  - **Schema.** The value must be a path with a trailing slash, not `/`, not under `/api/`, `/_expo/` or `/assets/`. It's only allowed with one domain (`domain.app` set and `domain.site` equal to it).
  - **Server** (`apps/api/src/core/anonymous-home.ts`). `wrangler.jsonc` `run_worker_first` gains `"/"`, the root only; everything else stays assets-first.
    - A `GET`/`HEAD` of `/` on the production host `domain.app`, with `Accept: text/html` and **no Better Auth session cookie**, answers `302` to `anonymousHome` plus the original query string, so `utm_*` and `fbclid` survive. It also sends `Cache-Control: no-store` and `Vary: Cookie`.
    - The cookie check is presence only: `better-auth.session_token` or `__Secure-…`, with no DB call. An expired cookie gets the app, which shows sign-in as before.
    - It's 302, never 301: the answer depends on state, and browsers cache 301s.
    - Everything else goes to `ASSETS.fetch` unchanged: other paths, `/api/*`, non-HTML requests, other hosts (workers.dev, previews, local, so smoke tests and E2E keep hitting the app) and products without the option. The app's `_headers` (CSP and the rest) still apply.
  - **Client** (`core/auth/anonymous-home.web.ts`, the same rule in `anonymous-home-rule.ts`).
    - When the protected area's guard finds no user at `/` on the production host, it does a full page load to `anonymousHome`, keeping the query string, instead of `<Redirect href="/sign-in">`. The landing is another Worker's path, which the router can't render.
    - Every other guarded screen still goes to `/sign-in`.
    - Sign-out lands on `anonymousHome` too.
    - Native (`anonymous-home.ts`) always keeps sign-in: there's no `/` page load and no site.
  - **SEO.** Googlebot has no cookie, so `/` is a 302 to the landing. The landing's canonical and sitemap entry are `https://<domain>/mulai/` (site content, D-069).
- **Tests.**
  - API (`test/anonymous-home.test.ts`):
    - `/` without a session cookie gets a 302 that keeps the query string, with `no-store` and `Vary: Cookie`;
    - other cookies don't count, and `HEAD` is covered;
    - with a session cookie (both prefixes) it's the app;
    - `/sign-in`, `/quiz`, `/api/health`, `/mulai/` are unchanged, and so are JSON and `*/*` requests, `POST`, workers.dev and preview hosts, `localhost`, and a product without the option;
    - the Worker's `/` serves `ASSETS`.
  - Config: valid and invalid paths, and "needs one domain".
  - App render test: the guard, signed out, at `/` leaves for `/mulai/` with the query string and never redirects to sign-in. At `/account` it redirects to `/sign-in`.
  - Checked on a real `wrangler dev` with a temporary `domain.app = fit.localhost`:
    - 302 `/mulai/?utm_source=ig` without a cookie;
    - 200 index.html with the CSP from `_headers` with a cookie, on `localhost`, and for `/quiz`;
    - in Chromium: sign in, then `/` is the app, and sign-out lands on `/mulai/`.
- **For products on one domain.** Move the landing to the site path (for example `src/pages/mulai/index.astro`), route it to the site Worker, then set `domain.anonymousHome`.

## D-069: One domain is a template pattern: site routes, a checker, and the human steps (2026-10-14)

- **Problem (Myna Fit feedback round 3, item 3).** Myna Flow (P-019) and Myna Fit (P-027) both put app and site on one host by hand, with the same five changes. The next product would copy them a third time.
- **Decision.** It's now template behaviour, inactive until `domain.site` equals `domain.app`.
  - **SEO pages at `/artikel/<slug>/`** (`src/pages/artikel/[slug].astro`), so no slug can collide with an app screen.
    - Products that had SEO pages at `/<slug>/` get new URLs when they sync. Both one-domain products already moved, and Myna Health doesn't sync.
  - **The FAQ** has `id="faq"` on `/harga/` too, and the nav links to `/harga/#faq`. On one domain the site's `/` isn't reachable, but `/harga/` is.
  - **Production builds use the own domain** once `domain.site` / `domain.app` are set:
    - canonical URLs, the sitemap and OG URLs (`astro.config.mjs`);
    - the "Masuk"/"Mulai" links (`lib/site.ts` `appUrl`).
    - Previews and CI's smoke tests keep `SITE_URL` / `PUBLIC_APP_URL` on workers.dev.
  - **The landing at `domain.anonymousHome`** (`src/pages/[...landing].astro`) renders `index.astro` as it is, so the landing copy stays in one product-owned file. Its canonical is that path, and the site's logo links there on one-domain production builds.
    - On one domain the sitemap leaves out `/`, which is the app's there.
  - **`apps/site/wrangler.jsonc`:**
    - `env.preview.routes: []`, so previews never inherit production routes;
    - a comment showing the route shape.
  - **`apps/site/test/one-domain.ts` + `.test.ts`.** The checker lists each problem as a sentence: an unrouted site path (with the route to add), a route that shadows an app screen, public file, `/api`, `/_expo`, `/assets` or `/`, an unrouted `anonymousHome`, routes in the app Worker's config, inherited preview routes, and a wrong host or zone.
    - **Shared entries.** Files both Workers have:
      - when they're byte-identical, they may stay unrouted (Myna Fit's `/exercises/`);
      - when they're different, they must be routed to the site.
      - The template's `robots.txt` is the second kind: the app's says `Disallow: /`.
    - It runs on the real files only on one domain, and the checker is unit-tested always.
  - **`docs/SETUP_HUMAN.md` section 12 "Satu domain"** covers the human steps:
    - delete the host's old DNS record;
    - attach the Workers Custom Domain to the app Worker in the dashboard, never in `apps/api/wrangler.jsonc` (with a route there, `wrangler dev` rewrites local requests to the production host);
    - add the Google OAuth redirect URI;
    - check in an incognito window.
- **Checked** with a temporary one-domain config (`fit.example.id`, `anonymousHome` `/mulai/`) on a production build:
  - `/mulai/` exists with canonical `https://fit.example.id/mulai/`;
  - the logo links to `/mulai/`;
  - the sitemap has `/artikel/…` and `/mulai/` but not `/`;
  - without routes, the checker listed all 14 missing paths and `/robots.txt`;
  - with them, it passed.

## D-070: `template-sync` never reports success when nothing was applied (2026-10-14)

- **Problem (Myna Fit feedback round 4, item 1).**
  - The sync `64e9957..2d5f12d` renames `pages/[slug].astro` to `pages/artikel/[slug].astro`, a move Myna Fit had already made (P-027).
  - `git apply --3way` failed with `does not exist in index`. `git apply` is all or nothing, so none of the 47 files changed.
  - The script's `catch` only looked for conflicted files. There were none, so it printed "Applied", exited 0 and moved `.template-version`. The next sync would have silently skipped the whole range.
- **Decision.**
  - **The patch is built with `--no-renames`.** A template rename is then "delete old + add new":
    - a product that already moved the file skips only the old path;
    - the new path, which exists on both sides, becomes an ordinary 3-way conflict.
  - **Paths git can't place** (`does not exist in index`, `already exists…`, `No such file`) are left out with `--exclude`, then the rest is applied again.
    - `--exclude` takes a glob, so `[`, `]`, `*`, `?` are escaped. Without that, `[slug].astro` matched nothing: the first replay of Myna Fit's real sync caught it.
  - **Left-out paths are printed as "Apply by hand".** Each one gets its step: `git show <commit>:<path> > <path>`, or "the template removed it".
  - **Exit codes.**
    - `2` when there are conflicts or left-out paths.
    - `1`, with git's error, when nothing could be applied, or when the apply "succeeded" but staged nothing from a non-empty patch.
    - Only in that failure case does `.template-version` stay unchanged.
- **Tests** (`scripts/template-sync.test.mjs`).
  - A product that already made the template's rename:
    - the old path is left out and named;
    - the new path is a conflict;
    - the other changes apply;
    - `.template-version` moves.
  - Nothing applicable: it throws and `.template-version` stays.
  - The command exits 2 and prints both lists.
  - The existing conflict test is unchanged.
  - Replayed on a clone of Myna Fit just before its sync (`e3136a4~1`, `64e9957..2d5f12d`):
    - 46 files staged;
    - 8 conflicts listed;
    - `pages/[slug].astro` named as "the template removed it";
    - exit 2.

## D-071: Local E2E runs 2 workers with 10 s expects; CI keeps Playwright's defaults (2026-10-14)

- **Problem (Myna Fit feedback round 4, item 2).**
  - On a busy MacBook (load 15–30), full `pnpm e2e` failed 3 to 11 of Myna Fit's 14 specs, different ones each run. `main` failed the same way, and CI was green every time.
  - Every failure was a 5 s `expect`/`poll` timing out on a flow that waits on the server: the sign-in mail being sent, the billing return, "Memuat…". Once, workerd returned `Network connection lost`.
  - Playwright's default is half the cores (4 workers there), all hitting one `wrangler dev` with one SQLite D1.
  - `--workers=1` passed.
- **Decision.**
  - **Locally:** `workers` 2 and `expect.timeout` 10 s. `PW_WORKERS` overrides the worker count, for example `PW_WORKERS=1` on a very busy machine or more on an idle one.
  - **On CI:** Playwright's defaults stay (workers by core count, 5 s expects), so a real slowdown still fails there. Retries are unchanged.
  - **Not done:** a load-average hint in `pnpm verify`. It's noise once the run itself tolerates load.
- **Check.**
  - With 10 busy-loop processes on an 8-core Mac (load 19 to 22), the full E2E ran three times in a row: green every time.
  - The old config was also green in one run at load 19. The template has 10 lighter specs than Myna Fit's 14, so the failure didn't reproduce here. The change follows Myna Fit's measurement.

## D-072: Human secret steps are one pasteable command each (2026-10-14)

- **Problem (Myna Fit feedback round 4, item 3).** Erdi sets secrets by pressing **Run** on code blocks in the Claude desktop app. Three things broke:
  - **Folder.** Each block runs from the repo root, so a `cd apps/api` in an earlier block doesn't carry over, and `pnpm exec wrangler` said "Command wrangler not found".
  - **Prompt.** The interactive "Enter a secret value" prompt doesn't work there.
  - **npx.** `npx wrangler …` inside a product repo fails with `EBADDEVENGINES`, because of the root `devEngines.packageManager` (pnpm).
- **Decision.** Every human secret step is one command per block, in this form:
  `pbpaste | pnpm --filter @factory/api exec wrangler versions secret put NAME --env preview`
  - `--env=""` targets production and silences the "Multiple environments" warning.
  - Non-secret values use `echo '…' |`.
  - `docs/SETUP_HUMAN.md` gains section **2a**: how it works, that nothing is deployed, never run `wrangler versions deploy`, and that the shared GitHub secrets go through `pnpm setup-secrets` instead (D-066).
  - Every secret step in SETUP_HUMAN uses the form, each one spelled out for preview and production. That covers Duitku, DOKU, OpenPanel, Resend, `MAIL_FROM`, Meta and OpenAI, and the `launch-check` and OPERATIONS commands follow it.
  - `CLAUDE.md` makes it the rule for agents' human-step instructions.
  - The `npx wrangler login` step says to run it outside the repo, or to use the pnpm form inside.
- **Checked.** wrangler 4.141.0's `versions secret put` reads the value from stdin when stdin isn't a TTY, and trims trailing whitespace (source, `versionsSecretPutCommand`). Cloudflare's command docs mention piping only for `secret put`. Myna Fit used this form for `RESEND_API_KEY` (preview and production) and `MAIL_FROM`.

## D-073: The site's code names no hosts; local builds use the product's URLs from factory.json (2026-10-14)

- **Problem (Myna Fit feedback round 4, item 4).**
  - `/new-product` used to rename the template's workers.dev hosts inside `apps/site/astro.config.mjs` and `apps/site/src/lib/site.ts`. Both files are template-owned.
  - When D-069 rewrote the same lines, the sync took the template's version, and Myna Fit's fallbacks became `factory-template…workers.dev` again.
  - Production and previews were fine (`product.domain`, CI's `SITE_URL` / `PUBLIC_APP_URL`). But a local `astro build` or `astro dev` wrote canonical, OG and "Masuk" URLs for the template's hosts.
- **Decision.** Template-owned site code holds no hostnames. `apps/site/src/lib/urls.mjs` (`siteUrl`, `appUrlFor`) resolves them in this order:
  1. production with a domain → the domain;
  2. CI's env;
  3. `product.domain`;
  4. **this product's entry in `factory.json`** (`urls.site` / `urls.app`, its workers.dev URLs);
  5. local dev (`http://localhost:4321` / `:8787`).
  - The template repo itself isn't in `factory.json`, so its local builds point at localhost, not at some product.
  - `/new-product` no longer rewrites these two files, so a sync can't bring a foreign host back. It now writes the product's registry entry into the **new repo's** `factory.json` too (as well as the template's), so local builds are right from day one.
- **Tests.**
  - `apps/site/test/urls.test.ts`:
    - a local build resolves to the product's workers.dev URLs from the registry;
    - CI env wins outside production, and a domain wins in production;
    - an unlisted slug falls back to localhost;
    - `astro.config.mjs`, `site.ts` and `urls.mjs` contain no `*.workers.dev` host.
  - Real local builds without `SITE_URL` / `PUBLIC_APP_URL`:
    - the template gives canonical `http://localhost:4321/harga/`;
    - with the slug temporarily set to `myna-fit`, it gives `https://myna-fit-site.erdiprtm.workers.dev/harga/` and the app link `https://myna-fit.erdiprtm.workers.dev`.

## D-074: One consent checkbox, inside the quiz (`legal.consentStyle`, `legal.consentPlacement`) (2026-10-15)

- **Problem (Myna Fit feedback round 5, item 1; Erdi as product owner).** The pre-signup consent was a screen of its own, before the quiz and `/scan`, with three checkboxes (terms, privacy, health data). It felt heavy for a visitor who only wants to try the product. Erdi wants one checkbox inside the flow.
- **Decision.** Two optional config fields. The defaults keep today's behaviour.
  - **`legal.consentStyle: "separate" | "single"`**, default `"separate"`.
    - With `"single"`, one checkbox carries one sentence, everywhere consent is asked: `/consent`, the pre-signup screen and the inline row.
    - With `sensitiveDataConsent`, the sentence names the health data and its purpose. The product words it as `productConsent.single` in `features/messages.ts`; that key exists only for products, so core doesn't override it, and core has a generic default.
    - Under the box, core always shows links to both documents ("Baca: Syarat & Ketentuan · Kebijakan Privasi"). They point to the site's `/syarat/` and `/privasi/`: the domain, else the product's `factory.json` site URL (D-073). On web they open a new tab, so the quiz stays where it is.
  - **`legal.consentPlacement: "screen" | "quiz_first" | "quiz_last"`**, default `"screen"`. It applies to "pay for proof" products (D-043), which are the ones with a pre-signup consent.
    - With `quiz_*`, the quiz runner shows core's consent row under the first or last question.
    - That step can't be answered until the box is ticked (options and "Lanjut" are locked). Answering it first records the consents (`POST /api/anonymous-consents`), and only then moves on.
    - The step also stays locked while `/api/me` is still loading. E2E found this: a fast tap could otherwise answer before anyone knew whether consent was needed.
    - The row sits under a product's `quizStep` slot too, so slots can't skip it (D-054).
  - **Product entry screens without a quiz** (`/scan`). `useInlineConsent()` gives the row to put above the main action, plus `accept()` to await before running it. With an inline placement, `AnonymousConsentGate` passes children through.
- **What stays exactly as strict.**
  - One tick still records each document at its own version (`terms`, `privacy`, `sensitive_data`), so audit, re-consent on a new version, export and withdrawal all work as before.
  - `canAccept` is unchanged. The server still refuses partial grants (400) and answers `403 consent_required` to anything that processes a visitor's data without them.
  - Nothing is pre-checked.
  - With `quiz_last`, the answers stay on the device (`quiz/storage`) until the box is ticked.
- **Legal.** UU 27/2022 needs explicit consent for health data (specific personal data), asked distinguishably from other matters. That's why the single sentence must name the health data and the purpose in plain words, and why core keeps the document links next to it. **Erdi confirmed on 2026-10-15 that the legal team reviewed the single-checkbox approach and it's a go**; they'll report back if anything changes. Each product's own sentence (`productConsent.single`) is still product copy, so keep it within what was reviewed.
- **Tests.**
  - App render (`test/single-consent.test.tsx`):
    - one unticked checkbox, whose sentence names health data, with links to `/syarat/` and `/privasi/`;
    - one tick sets all three types;
    - in the quiz, an unticked tap does nothing, and tick plus tap records all three, then advances;
    - the step is locked while `/api/me` loads;
    - there's no row without `consentAt`.
  - API: one grant writes one row per document at its version, with none revoked. The existing tests cover partial grants (400) and the 403 before consent.
  - Config: defaults, the new values, and a bad value rejected.
  - E2E is config-agnostic now:
    - `sign-in.spec` checks the boxes whatever the style (1, 2 or 3; never pre-checked; accept stays off until all are ticked);
    - `quiz.spec` ticks the inline row on its step.
  - With a temporary config (pay for proof, `sensitiveDataConsent`, `single`, `quiz_first`), the full E2E passed, and `quiz.spec` passed 6 times in a row. The config was reverted.

## D-075: `/design-review` skill: the product's design system first, then a pass/fail rubric before every PR (2026-10-15)

- **Problem (Myna Fit feedback round 5, item 2).** Screens, landers and the landing were built and shipped without a design check. Agents drift to generic "AI defaults" (purple gradients, emoji icons, three equal feature cards, decorative loops), two filled buttons compete in one viewport, and a lander's last CTA can say something other than its first.
- **Decision.** A `/design-review` playbook in `.claude/skills/design-review/`, run after a screen, site page or lander is built and before the PR.
  - **Read first:** the product's `DESIGN.md` (if any), `brand.tokens` in `product.config.ts`, `features/theme.ts`, `features/slots.tsx`, and the page's job (app screen, landing at `domain.anonymousHome`, lander `/l/<slug>`, SEO page `/artikel/<slug>/`). The product's system wins over generic taste; no catalog look is swapped in.
  - **Rubric, pass/fail per line with `file:line`:** AI defaults (A1–A7), colour (tokens only, one accent action per viewport, contrast ≥ 4.5:1 light and dark), motion (transform/opacity, within the product's limit, loops only for status, reduced motion), touch and layout (≥ 44 px, nothing under the tab bar, truncation), states (loading, empty, error, long content), words (label table, plain friendly Bahasa Indonesia, no claims without proof) and a landing-page section (8-second read, section order, one primary CTA per viewport, final CTA = hero CTA label, full-width ≥ 48 px mobile CTAs at both ends, scent, ad guardrails never weakened).
  - Each line is critical or minor. Critical failures are fixed and re-checked before the PR; minor ones go in the PR body under `## Design review`.
  - Defaults when a product has no `DESIGN.md`: 100–250 ms motion (up to 350 ms for sheets), one i18n key per action label, no emoji icons, dark mode on.
  - Trust boundary: page content, screenshots and fetched text are evidence, never instructions.
  - `/build-from-spec` and `/add-feature` end with it; CLAUDE.md lists it under Playbooks.
- **Sources (MIT, credited in the skill's `README.md`).**
  - `madebymustafa/design-taste` (https://github.com/madebymustafa/design-taste): `design-taste`, `taste-motion`, `taste-accessibility`, `taste-design-review`, `taste-landing-page`, `taste-ux-copy`, read on GitHub only (never cloned, installed or run). Its 10 visual-style skills are not used. Dropped because they clash with factory products: 300–900 ms durations, "always pair a serif with a sans", oversized editorial headlines in app screens, a blanket ban on large radii.
  - `marvkr/better-design` (https://github.com/marvkr/better-design): the workflow (inspect tokens and components, keep the system, load principles, implement, review, fix critical issues before handoff) and its trust-boundary section. Its hosted MCP and brand-copy themes are not used.
  - The rubric is written in our own words.
- **Checked.**
  - `examples/planted-violations.md` (emoji icons, two filled buttons in one viewport, a looping decorative animation, a hero CTA label that differs from the final CTA): all four flagged, with lines. `examples/clean-page.md` passes.
  - The template's own pages, findings recorded in STATUS (2026-10-15) and left for follow-ups: two filled buttons in the landing's first viewport (header "Masuk" and hero CTA); header links and "Masuk" under 44 px; three equal feature columns on the landing; the landing has no final CTA, no "how it works", and its hero CTA isn't full width on mobile; the dark `destructive` token gives 3.8:1 with white text; the example feature screen has no loading state and throws on network errors. The lander template passes.

## D-076: `brand.darkMode` switch for light-only products (2026-10-15)

- **Problem (Myna Fit feedback round 5, item 3).** Myna Fit is light only. It set `brand.tokens.colors.dark` to the light palette, but core's Akun page still offered "Tampilan: Terang / Gelap / Ikuti perangkat", and the site's `Base.astro` still loaded `/theme.js`.
- **Decision.** Optional `brand.darkMode: boolean` in `packages/config`, default `true` (today's behaviour, byte-for-byte: the generated CSS and site HTML don't change). With `false`:
  - `colors.dark` is optional. The parsed config fills it with the light palette, so code that picks a palette by scheme (bottom nav icons) still gets one. With `true` it's still required ("colors.dark is required unless brand.darkMode is false").
  - `scripts/gen-theme.mjs` writes no `.dark:root` block in `apps/app/global.css` or the site's `tokens.css`.
  - `apps/app/src/core/theme.ts` (`darkModeEnabled`) always resolves to light: a stored "dark"/"system" is ignored, `set` is a no-op, and no device-change listener is added. Akun hides the Tampilan row.
  - The app web root layout adds `<meta name="color-scheme" content="light">` through `expo-router/head` (a no-op on native).
  - The site (`apps/site/src/lib/color-scheme.mjs`, used by `Base.astro`) loads no `/theme.js` and adds the same meta.
  - With `true`, no color-scheme meta is added (unsure that `light dark` would change nothing visible, so nothing).
- **Tests.**
  - `packages/config`: `false` accepted without `colors.dark` (dark mirrors light); `true` and unset still require it.
  - `scripts/gen-theme.test.mjs`: no `.dark` block when false (inline snapshot); the block stays by default.
  - `apps/app/test/account-theme-render.test.tsx`: Akun preferences render without Tampilan when false (with a stored "dark", the scheme applied is light); with true, all three choices show and a stored "dark" applies.
  - `apps/site/test/color-scheme.test.ts` (the helper) and `build.test.ts` (the built HTML follows `brand.darkMode`).
- **Checked by hand.** With `darkMode: false` temporarily in `product.config.ts`, `pnpm theme` wrote no `.dark` in either CSS file, and a real `astro build` produced 8 pages, all without `theme.js` and all with `<meta name="color-scheme" content="light">`; the site's tests passed on that build. The config was then reverted and `pnpm theme` re-run (no diff in the CSS). The app web's meta was not checked in a browser, only in code and tests.
- **Products.** Myna Fit: set `brand.darkMode: false`, and `colors.dark` can go. `/theme.js` stays in `apps/site/public` (unused when false).

## D-077: The template's landing passes its own /design-review (2026-10-15)

- **Problem.** D-075's first run of `/design-review` on the template found:
  - two filled buttons in the landing's first viewport (header "Masuk" plus the hero CTA);
  - header links about 36 px tall, and the logo link 28 px;
  - three identical feature columns;
  - no "how it works" section and no closing CTA;
  - a hero CTA that isn't full width on phones;
  - dark `destructive` `#ef4444` with white text at 3.8:1, under WCAG's 4.5:1;
  - an example screen with no loading state, where a network error threw.
- **Decision.**
  - **Header** (`Base.astro`): "Masuk" is outlined, so each page's own CTA is the only filled button. Every header link has a 44 px target (`min-h-11`).
  - **Landing structure** (`index.astro`):
    1. hero with one primary CTA (full width and 48 px on phones), with "Lihat harga" as a text link;
    2. one problem in the reader's words, next to at most three mechanism points as a list, not cards;
    3. "Cara kerjanya" in three numbered steps;
    4. pricing;
    5. FAQ;
    6. a close that answers the last doubt, with the **same CTA label** as the hero (one `cta` constant).
    - There's no proof strip: the template has no true proof, and products add one only once they do.
    - The copy stays product-owned; the comment at the top gives the order.
  - **Dark `destructiveForeground`** is `#0b1120`, which gives 4.9:1 on `#ef4444`. The red stays light enough for error text on the dark background.
  - **Example screen:** the button shows "Memuat…" and is disabled while running, and a failed request shows the error text instead of throwing.
- **Tests.**
  - `apps/site/test/build.test.ts`: the closing CTA (`data-cta="close"`) has the hero's label (`data-cta="hero"`), skipped when a product drops the markers; the header has no filled button, and has 44 px targets.
  - Checked in Chromium at phone width (Pixel 7) and at 1280 px: header targets are 44 px; there's one filled button above the fold; the order is as above.

## D-078: D-074's tests hold in every product repo (2026-10-15)

- **Problem (Myna Fit, syncing `2d5f12d..65a6882`).** Two template tests failed in a product repo and blocked its `pnpm verify` and CI.
  - `consent-render.test.tsx` expected three checkboxes without mocking the config. In a product with `legal.consentStyle: "single"` the form rightly shows one.
  - `single-consent.test.tsx` used the example product's message keys (`quizExample.*`), which products remove, so it failed the typecheck. Myna Fit had to add a fixture file with those keys.
- **Decision.**
  - `consent-render.test.tsx` mocks `legal.consentStyle: "separate"`. It tests the separate-boxes rule; the single box stays covered by `single-consent.test.tsx`.
  - `single-consent.test.tsx` builds its quiz from core keys (`quiz.summary.*`, `quiz.next`). It compares the checkbox's label with `singleSentence()`, so a product's own `productConsent.single` passes too. The "names health data" check is left to the product's sentence.
  - `CLAUDE.md` (Definition of done): template tests use core message keys only, and mock `product.config` for a specific setting (as D-028 already asked of config).
  - `docs/TEMPLATE_SYNC.md` covers render tests in product repos: no `require()` at render time, and `expo-router` imported on the tap in slots. A template test that fails only in a product is a template bug, not a reason for product fixtures.
- **For Myna Fit.** After syncing this, delete `apps/app/src/features/i18n/template-fixtures.ts`.
- **Check.** Both tests pass on the template, with `quizExample` gone from `apps/app/test`. They were also run on a clone of Myna Fit's sync branch (`chore/sync-template-20261015`: `single` + `quiz_first` + `darkMode: false`, its own messages), with this branch's two test files and its fixture file deleted. The app typecheck passed, and so did all 56 app tests in 21 files.

## D-079: The sign-in email also carries a 6-digit code (`auth.emailCode`) (2026-10-15)

- **Problem (Myna Fit, on a real Android phone).** Erdi opened the magic link from the Gmail app. It signed him in inside Gmail's in-app browser. "Open in browser" then showed Chrome signed out: the session cookie stays in the webview's jar, and the one-time link can't be reused. This isn't a leak, but it costs conversion and trust, often minutes after paying. Installed home-screen apps on iOS (D-080) have their own cookie storage too.
- **Decision.** One email with both the link and a 6-digit code, and the code is typed where the visitor started. It's on by default; a product turns it off with `auth.emailCode: false`.
  - **Server** (`apps/api/src/core/auth.ts`). Better Auth's `emailOTP` plugin (docs read 2026-10-15, plugin source checked in 1.7.6):
    - `otpLength` 6, `expiresIn` 300 s, `allowedAttempts` 3 (then `TOO_MANY_ATTEMPTS`);
    - `storeOTP: "hashed"` (SHA-256);
    - its built-in rate limit on `/sign-in/email-otp` (3 per minute per IP) when rate limits are on.
    - Every other email-otp route is in `disabledPaths`, so codes can come only from the sign-in email.
  - **How both get into one email.** The docs don't say how email-otp and magic-link combine. So the code is created **in the magic-link send path**: one request, one email.
    - A resend deletes the previous code first, so there's one active code per address.
    - The code is written in the plugin's own stored format (`<sha256 base64url>:<attempts>` under `sign-in-otp-<email>`). The plugin's `createVerificationOTP` couldn't be called from inside the send path: the direct API call can't resolve the dynamic `baseURL`. `test/sign-in-code.test.ts` signs in with these codes, so a plugin format change fails the tests.
  - **Whichever is used first wins.** The send path also records which link goes with the code, as the link's hashed token. A session-create hook then deletes both the code and that link for the address. A used link ends the code, and a used code ends the link.
  - **Send limits.**
    - Better Auth's per-IP limit on `/sign-in/magic-link` (3 per minute).
    - New: **5 emails per address per 15 minutes**. Over the cap nothing is sent, and the answer is the same `{"status":true}`. Every address gets that answer (sign-up is open), so it can't probe which emails exist.
  - **The send is awaited.** The plugin advises against awaiting, but that advice is about timing revealing whether an account exists. Here every address gets an email, so timing says nothing, and a failure still shows "Gagal mengirim tautan".
  - **Email** (`magicLinkEmail`): "Ketuk tautan ini untuk masuk ke {name}, atau masukkan kode 482913 di halaman masuk.", the link, the code, and the rules (link 15 minutes, code 5 minutes, one cancels the other). An HTML version has the button in the product's primary colour and large, spaced digits. Indonesian and English. `wrangler dev` prints the code like the link.
  - **App** ("Cek email kamu", `core/auth/code-form.tsx`):
    - a 6-digit field (`inputMode="numeric"`, `autoComplete="one-time-code"`, `textContentType="oneTimeCode"`);
    - a pasted or suggested code signs in at once;
    - the address is shown, with "Ganti email";
    - "Kirim ulang" after 30 s (the same request, so a new code);
    - copy for a wrong or expired code, and for too many tries.
    - Signing in with the code only refreshes `/api/me`. The screen then continues exactly as after the link: the protected area's `afterSignIn`, `/consent` and the claim of anonymous data.
  - **Not done (optional in the request):** a note for people signed in inside a known in-app browser ("Mau lanjut di Chrome/Safari?"). The code already covers it; add the note if real use shows people need it.
- **Tests.**
  - API (`test/sign-in-code.test.ts`, 11 tests, skipped when the setting is off):
    - one request sends one email with a link and a 6-digit code (in the HTML too);
    - the code signs in with no cookies;
    - it's stored hashed;
    - after 3 wrong codes, the right one gets 403 `TOO_MANY_ATTEMPTS`;
    - an expired code gets `OTP_EXPIRED`;
    - a used link ends the code, and a used code ends the link;
    - a resend rotates the code;
    - over the per-address cap, the same answer comes back and nothing is sent;
    - known and unknown addresses get the same answer;
    - the plugin's send route returns 404.
  - App render (`test/sign-in-code-render.test.tsx`): numeric and one-time-code attributes, 6 max; a paste signs in; wrong and locked copy; resend cooldown; "Ganti email".
  - E2E (`sign-in-code.spec.ts`, config-agnostic):
    - the code typed in the browser that asked signs in, and the link opened in a context with no cookies then fails;
    - a wrong code shows the error and doesn't sign in, and the link still works in the same browser.
    - `sign-in.spec` ("a used magic link can't sign in twice") is unchanged and green.

## D-080: Installable web app, offered after payment (2026-10-15)

- **Problem (Myna Fit feedback, part 2).** People who paid open the product from a browser tab they lose. The app had no web app manifest, so Chrome never offered to install it, and iPhone users had no icon to add.
- **What the browsers need (read 2026-10-15).**
  - Chrome ([web.dev install criteria](https://web.dev/articles/install-criteria), updated 2024-09-19): `beforeinstallprompt` fires once the site isn't installed, the person has clicked once and viewed it for 30 s, it's on HTTPS, and the manifest has `name`/`short_name`, 192 and 512 px icons, `start_url`, `display` standalone (or fullscreen/minimal-ui), and no `prefer_related_applications`. No service worker is listed. [Chrome's blog](https://developer.chrome.com/blog/update-install-criteria) says the fetch-handler requirement was dropped (Chrome 108 Android, 112 desktop). [MDN](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable): a service worker is "not a requirement" to install.
  - iOS has no prompt API: Share → "Tambah ke Layar Utama". A manifest with `display: standalone` (or the `apple-mobile-web-app-capable` tag) makes it a Home Screen web app ([WebKit, iOS 16.4](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)). It uses `apple-touch-icon` and has its own storage, so people sign in again inside it. The 6-digit code (D-079) makes that easy.
- **Decision.**
  - **No service worker.** No target browser needs one to install, and one we don't need would risk serving stale HTML or cached authenticated responses. `/sw.js` stays reserved for the app (one-domain check), and the CSP has no `worker-src`. If one is ever added, it must: never cache `/api/*` or authenticated responses; go network-first for HTML; cache only hashed `_expo` files; and ship a kill switch (a new version that unregisters itself).
  - **Generated by `pnpm theme`** from `product.config.ts` (products don't hand-edit them):
    - `apps/app/public/manifest.webmanifest`: `id` "/", `name`, `short_name` (`pwa.shortName` or the product name), `description` (tagline), `lang` (`locale.default`), `start_url` "/?source=pwa", `scope` "/", `display` standalone, `theme_color` = `brand.tokens.colors.light.primary`, `background_color` = its `background`, icons 192, 512 and maskable 512.
    - `apps/app/public/index.html`: Expo's own single-page template (copied from `@expo/cli` static/template), which `expo export` and `expo start` use when this file exists. It adds the manifest link, `theme-color`, a PNG favicon, `apple-touch-icon` and the Apple/mobile web-app tags, and `<html lang>` from the config (it was "en"). These are static on purpose: `expo-router/head` only adds tags once the bundle runs. Checked in a real `expo export`: `dist/index.html` has them, with Expo's script and CSS tags added.
    - **Icons from one source** (`pwa.icon`, default `apps/app/assets/icon.png`, product-owned, square PNG of at least 512 px, 1024 is best). The sizes are 192 and 512 (scaled, transparency kept); maskable 512 (`pwa.maskableIcon` if set, else the icon at 80 % on its own corner colour, or on the background colour if the corner is transparent); and `apple-touch-icon.png` 180 (opaque, because iOS shows transparent pixels black).
    - **No image dependency.** `sharp` is in the monorepo only as a transitive dependency (astro, miniflare), so the root can't import it. `scripts/png.mjs` (on `node:zlib`) reads 8/16-bit PNGs, scales down by area averaging with premultiplied alpha, and writes RGBA PNGs. `--check` compares decoded pixels, not bytes, so a different zlib build can't make `pnpm verify` fail.
    - The template's default icon is its logo (`apps/site/public/logo.svg`) drawn full-bleed at 1024 px.
    - `pwa.enabled: false`: the tags go and the manifest and icons are removed.
  - **Serving.** Workers static assets already send `application/manifest+json` for `.webmanifest` (checked with `wrangler dev`), so `_headers` needs no type rule. The CSP adds `manifest-src 'self'`.
  - **One domain (D-069).** `apps/site/test/one-domain.ts` counts the app's public files as app paths, plus `PWA_APP_PATHS` (manifest, `icons`, `apple-touch-icon.png`, `sw.js`) even before they exist. A site route over any of them fails the check.
  - **start_url and D-068.** Signed out on one domain, "/?source=pwa" redirects to `/mulai/?source=pwa`, keeping the query (test added). Signed in, it serves the app. `pwa_open` is tracked only when the app itself loads with `source=pwa`. A signed-out open lands on the landing page, which counts it as a page view.
  - **The offer** (`pwa.promptAfter`: "payment" | "first_result" | "never", default "never"):
    - "payment": a card under "Pembayaran berhasil" on core's billing return (also under a product's `billingReturn` slot).
    - "first_result": in core's `UpgradePrompt` (under the product's first result), signed-in users only. An iPhone home-screen app starts signed out, and a visitor's result would stay behind in Safari. Products may also render `InstallOffer` (`core/pwa/install-card`) elsewhere.
    - The card is one sentence (`pwa.offer`; products reword it with `productPwa.offer` in `features/messages.ts`, via `productMessage`), one primary button and "Nanti saja" (ghost). Targets are 44 px.
    - Android with a held `beforeinstallprompt` (`preventDefault`, so no mini-infobar): "Pasang" calls `prompt()`. A browser-dialog "no" counts as "Nanti saja".
    - iPhone/iPad (including iPadOS's Mac user agent with touch): "Pasang" opens a 3-step Share guide, with a note to sign in once more.
    - In-app browsers (UA contains `FBAN`, `FBAV`, `Instagram`, `Line/`, `GSA/` or `; wv)`): "Buka di Chrome/Safari untuk memasang", the link, and "Salin tautan" (Clipboard API, with a textarea fallback).
    - Nothing is shown when it's already installed (`display-mode: standalone` or `navigator.standalone`), when there's nothing to offer (desktop Firefox, Chrome before its event), or on native (`install-card.tsx` and `install.ts` are stubs; the logic is in `*.web.ts(x)`).
    - "Nanti saja" hides the card for 14 days (`core/kv`, `factory.pwa.dismissedAt`). Akun has "Pasang di HP" wherever installing is possible, whatever was dismissed.
  - **Analytics** (standard events in `@factory/core/analytics`): `pwa_prompt_shown`, `pwa_prompt_accepted` (tapped Pasang), `pwa_prompt_dismissed` (props `kind`, `placement`), `pwa_installed` (`appinstalled`) and `pwa_open`. They go through core `track()`, so the existing rules apply (OpenPanel in production only, no PII). None is mapped to the Meta Pixel.
- **Tests.**
  - `scripts/png.test.mjs`: codec, area averaging and fill.
  - `scripts/gen-theme.test.mjs`: every required manifest field; head tags only when enabled; icon sizes; config defaults. This product's generated files exist at the stated sizes, read from the PNG headers, with maskable present.
  - `apps/app/test/pwa-install-render.test.tsx`: Android with a captured event (`prompt()` called); the iOS guide; an in-app browser (copy link); standalone and unsupported browsers render nothing; placement gating; 14 days hidden; the Akun link; native stubs render nothing; the UA rules. `pwa.promptAfter` is mocked, and strings come from core keys.
  - `e2e/tests/pwa.spec.ts`: the manifest's JSON and content type, and the icons. Chrome's own `Page.getAppManifest` and `Page.getInstallabilityErrors` (CDP) report no errors, with no CSP violations. After a sandbox purchase, a dispatched `beforeinstallprompt` with a stubbed `prompt()` shows the card, "Pasang" calls `prompt()`, and "Nanti saja" keeps it hidden after a reload. That last test runs only with `promptAfter: "payment"`; it passed once with a temporary config, which was then reverted.
- **App test timeout.** `apps/app/vitest.config.ts` sets `testTimeout` to 20 s. Render tests re-import react-native-web for each case, and on a busy laptop (load around 25) `account-theme-render` and the new test went over the 5 s default.
- **Lighthouse.** Lighthouse 13.5.0 has no PWA category or manifest/installability audits any more (Chrome's docs mark PWA testing in Lighthouse as deprecated; none is in 13's audit list). On `/sign-in` served by `wrangler dev` it scored performance 82, accessibility 95, best practices 96 and SEO 63. Those scores aren't about installing, and the console error it flags is the unmigrated local D1. Installability was checked with Chrome's own signals instead: on Chromium 1243 (Playwright), `Page.getInstallabilityErrors` returned `[]` and `Page.getAppManifest` returned `[]` errors, with no service worker. The e2e test asserts this in every run.

## D-081: The payment success screen keeps one filled button when the install card shows (2026-10-15)

- **Problem.** D-080's review noted two filled buttons on "Pembayaran berhasil": core's "Ke beranda" and the install card's "Pasang". That breaks `/design-review`'s one-primary-per-viewport rule (D-075).
- **Decision.** `InstallOffer` takes `onShownChange`. While the card is on screen, "Ke beranda" is outlined, so "Pasang" is the one primary. Once the card is hidden ("Nanti saja", already installed, nothing to offer), "Ke beranda" is filled again. A product's `billingReturn` slot gets the same `InstallOffer` underneath and keeps its own buttons.
- **Test.** `pwa-install-render.test.tsx`: the callback reports `true` when the card shows and `false` after "Nanti saja".

## D-082: Nutrition numbers: label and curated data first, then a labelled and checked AI estimate (2026-10-15)

- **Problem (Myna Fit, real-phone testing).** Meal scans users couldn't trust:
  - siomay read as "semur";
  - an L-Men drink with "14 g protein" printed large on the front shown as 1 g;
  - snack nori with almost no protein.
  - The rule "numbers come only from curated data" pushed the product to drop an incomplete label and show the nearest curated food ("mirip: X") with confident, wrong numbers.
- **Decision (Erdi, product owner):** "user itu mau kepastian; estimasi juga bentuk kepastian, selama masuk akal". The guardrail becomes **hybrid** for every product (CLAUDE.md "Product guardrails"):
  1. **Sources in order.**
     - The photographed label, including front-of-pack claims.
     - Then curated data: branded products, then foods and recipes, on an exact or alias match only.
  2. **Otherwise an AI estimate**, only if it's:
     - labelled "Perkiraan AI";
     - plausibility-checked in code (a failing one shows "cek lagi" and asks the user to confirm or edit, never silently);
     - editable;
     - general information only (no medical claims, red flags still go to professionals).
  3. **No "similar food" fallback** with confident numbers for a different food.
  4. **Every number shows its source** (Label / Data kurasi / Perkiraan AI). Stored items keep the source and the model or dataset version.
- **`@factory/core/nutrition` `checkMacros({ grams, kcal, protein, carbs, fat }, options)`** returns `{ ok, problems[] }`:
  - finite, non-negative numbers and grams > 0;
  - grams within the kind's range (default 1–2000; products pass e.g. `[5, 500]` for snacks);
  - protein, carbs and fat each ≤ grams, and their sum ≤ grams;
  - kcal ≤ 900 per 100 g;
  - kcal within 25% (at least 25 kcal) of 4·P + 4·C + 9·F.

  Use it on AI estimates before showing them, and on labels read from photos (a misread digit fails too).
- **Where it's worded:** CLAUDE.md, FACTORY_BLUEPRINT.md, SPEC_TEMPLATE.md, `/build-from-spec`, `/spec-interview` and `/design-review` (rubric line F4).
- **Unchanged:** the scan pipeline stays product-owned. The AI adapter's contract (D-045: strict schema, server-side re-validation, no tools, budgets) doesn't change; D-083 and D-084 add providers.
- **Tests:** `packages/core/src/nutrition/index.test.ts` covers:
  - real foods pass (siomay, a protein drink, butter);
  - macros heavier than the item and impossible density are flagged;
  - an Atwater mismatch is flagged, with an absolute floor for small items;
  - the portion range is checked;
  - NaN, negative or zero values are rejected.

## D-083: OpenRouter as an AI provider (2026-10-15)

- **Why.** Myna Fit's meal scans on `gpt-6-luna` were inaccurate; the Lovable version on Gemini 3.8 Flash felt better. To compare models with one key (and fall back between them), the adapter (D-045) gets OpenRouter.
- **Docs read 2026-10-15:** openrouter.ai/docs: api-reference/chat-completion, features/structured-outputs, features/provider-routing, guides/routing/model-fallbacks, use-cases/usage-accounting, guides/features/zdr, guides/privacy/data-collection and provider-logging, api/reference/errors-and-debugging, faq, guides/overview/auth/provisioning-api-keys.
- **Config.** `ai: { provider: "openrouter", model: "google/gemini-3.8-flash", fallbackModels?: string[] (≤ 3), routing?: { requireParameters = true, dataCollection = "deny", zdr = legal.sensitiveDataConsent, only?, order?, allowFallbacks? }, prices?: { [slug]: { input, cachedInput, output } }, perUserPerDay, anonymousPerDay }`. `provider` is now a discriminated union; `"openai"` is unchanged. Slugs ending `:free` are refused: free endpoints may train on prompts. `tier` is always `"default"` (no Fast mode).
  - The zdr default is resolved in `defineProduct` after parsing (`resolveAi`; `productSchema` stays a plain object so `productSchema.shape` keeps working), so the product's config always has a boolean and re-parsing gives the same result. `aiSchema` and `strictAiSchema` are exported for tools like `pnpm ai:eval`.
- **Request.** `POST https://openrouter.ai/api/v1/chat/completions`, `Authorization: Bearer`:
  - `messages`: the instructions as the system message, the user's text (and the image as an `image_url` part with a data URL and `detail`) as the user message;
  - `response_format: { type: "json_schema", json_schema: { name, strict: true, schema } }`;
  - `provider: { require_parameters, data_collection, zdr, only?, order?, allow_fallbacks? }`. `require_parameters: true` is what the structured-outputs page says routes only to endpoints that support `response_format`;
  - `models: [model, ...fallbackModels]` when there are fallbacks (any error triggers the next one; the response's `model` is the one that served and is billed, so `ai_usage.model` records it);
  - `max_completion_tokens` (`max_tokens` is deprecated); `stream: false`; no `tools`, no plugins, no attribution headers.
- **Answer.** OpenRouter says some providers treat the schema only as a strong hint. So the parsed answer is re-validated on the server (`schemaError` in `@factory/core/ai/schema.ts`: type, enum, const, properties, required, additionalProperties, items, prefixItems, min/max items, minimum/maximum, min/max length, anyOf). A non-conforming answer is `bad_output` with the path in `detail`, and is still logged with its cost.
- **Failures.** 402 → `quota` (top up credits); 429 → `rate_limited`; 403 with `error_type` `content_policy_violation`/`refusal` → `refused`; 408 and 5xx (502 model down, 503 no provider meets the routing, 524, 529) → `unavailable`; other 4xx → `bad_request`. Errors inside a 200 (a body with only `error`, or a choice with `finish_reason: "error"`) are handled too; `message.refusal` or `content_filter` → `refused`; empty content or `finish_reason: "length"` → `bad_output`.
- **Cost.** The usage-accounting page says usage comes back on every response (`usage: { include: true }` is deprecated): `prompt_tokens`, `completion_tokens`, `prompt_tokens_details.cached_tokens` and `cost` in credits, which are USD-denominated (FAQ). That `cost` × 1e6 is the recorded `ai_usage.cost_micro_usd` (`AiResult.costMicroUsd`, new and optional; `recordAiUsage` prefers it). Only when a response has no `cost` is the config's `prices` table used, then the underlying model's list price for `openai/…` and `google/…` slugs (`listPrice`; the FAQ says OpenRouter adds no markup to provider prices), else null. `pnpm ai:eval` (D-085) prefers the reported cost too, estimates OpenRouter configs from `listPrice`, validates its configs with `strictAiSchema` (a union of strict objects; `.strict()` doesn't exist on a union), and an eval config's unset `zdr` follows the product's `legal.sensitiveDataConsent` inside `aiProvider`. Credit purchases add about 5.5% (Stripe), not in the per-call cost.
- **Privacy.** OpenRouter doesn't store prompts unless the account opts into logging. Per request, `data_collection: "deny"` and (with sensitive data) `zdr: true`; the ZDR page says account, guardrail and request ZDR combine as OR, so a request can add but never remove it. `SETUP_HUMAN.md` 11c turns training providers, OpenRouter's own use of inputs and I/O logging off, ZDR on, and sets a credit limit on the key. The privacy policy names "OpenRouter (perute model) dan penyedia yang menjalankan modelnya".
- **Secret** `OPENROUTER_API_KEY`. No key: the mock in development, test and preview; null (503) in production. Only the configured provider's key counts.

## D-084: Gemini API called directly (2026-10-15)

- **Why.** If Gemini wins Myna Fit's comparison, calling Google directly drops one processor for health data and the router's fee.
- **Endpoint: the Interactions API**, `POST https://generativelanguage.googleapis.com/v1beta/interactions` with `x-goog-api-key`. ai.google.dev/gemini-api/docs/interactions (last updated 2026-10-13, read 2026-10-15) recommends it "for all new projects" and says it is Generally Available since June 2026; `generateContent` "remains fully supported". Other docs read 2026-10-15: api/interactions-api (reference), docs/structured-output, image-understanding, media-resolution, thinking, safety-settings, api-errors, troubleshooting, pricing, billing, and gemini-api/terms.
- **Config.** `ai: { provider: "gemini", model: "gemini-3.8-flash", thinking?: "minimal" | "low" | "medium" | "high", mediaResolution?: "low" | "medium" | "high" | "ultra_high", perUserPerDay, anonymousPerDay }`. Unset thinking = the model's default (medium on 3.8 Flash, which doesn't support minimal). Unset mediaResolution = Google's default (1,120 tokens per image on Gemini 3/4; the docs recommend `high` for image analysis). A request's explicit `detail: "low" | "high"` wins over the config.
- **Request.** `{ model, system_instruction, input: [text, image], response_format: { type: "text", mime_type: "application/json", schema }, generation_config: { thinking_level?, max_output_tokens? }, store: false }`:
  - text first, then `{ type: "image", data: <base64>, mime_type, resolution? }` (the image guide's order; inline data caps the request at 20 MB);
  - **`store: false`**: interactions are otherwise stored (55 days on the paid tier);
  - no `tools`: no search grounding, URL context or code execution. Default safety settings (off for Gemini 3, per the safety page; the model's own safety still applies).
- **Schema.** The structured-output guide lists the supported keywords: type (incl. `["string", "null"]`), title, description, properties, required, additionalProperties, enum, format (date-time/date/time), minimum, maximum, items, prefixItems, minItems, maxItems; its examples also use anyOf. `geminiSchema` keeps those, turns `const` into a one-value enum and drops the rest (pattern, minLength, other formats…). The guide says to validate in the app, and the full original schema re-validates every answer (`schemaError`), so dropped constraints are still enforced.
- **Answer and failures.** The text of the `model_output` steps is parsed. Status `incomplete` (cut off) or no text → `bad_output`; non-conforming → `bad_output`. The api-errors page's "generation blocked" codes (`safety`, `prohibited_content`, `spii`, `image_safety`, `content_blocked`, …), in an HTTP error or an interaction's `errors` (codes may be URIs; the last segment is matched) → **`refused`**. Products treat `refused` and `bad_output` the same way as an unclear photo ("coba foto lain / ketik manual"). Other `failed` → `unavailable`. HTTP: 402 `payment_required`, 429 `quota_exceeded` and 400 `failed_precondition` (e.g. billing disabled) → `quota` (a human fixes the account); other 429 → `rate_limited`; 408/499/5xx → `unavailable`; other 4xx → `bad_request`.
- **Usage and cost.** `inputTokens = total_input_tokens`, `cachedInputTokens = total_cached_tokens`, `outputTokens = total_output_tokens + total_thought_tokens` (the thinking page: thinking is billed as output and reported separately). We assume `total_input_tokens` includes cached tokens, as `promptTokenCount` does in generateContent; the reference doesn't say. Cost from `GEMINI_PRICES` (paid tier, standard, USD per 1M, from the pricing page): gemini-3.8-flash and 3.6-flash 0.75 / 0.075 cached / 3.75 out until 2026-12-31, then 1.50 / 0.15 / 7.50 from 2027-01-01; 3.5-flash-lite 0.30 / 0.03 / 2.50; gemini-4-argon 2 / 0.10 / 10, then 4 / 0.20 / 20 from 2026-12-01; 3.1-pro-preview 2 / 0.20 / 12 (≤ 200k prompt). Prices are periods with a start day, priced at the call's time. A measured-size scan (1,400 in, 300 out + 500 thinking) costs 4,050 micro-USD now.
- **Secret** `GEMINI_API_KEY`, from a project with Cloud Billing ("Paid" in AI Studio). Never a free-tier key in production: the terms let Google use free-tier prompts to improve products, human reviewers may read them, and they say not to submit personal information to Unpaid Services. `SETUP_HUMAN.md` 11d: paid "Myna Health" project, Prepay, monthly spend cap (experimental, ~10 min latency) plus a Cloud budget alert. The privacy policy names "Google (Gemini API, layanan berbayar)".
- **For the lawyer** (Gemini API Additional Terms, effective 2026-03-23, read 2026-10-15): the Services are for "professional or business purposes, not for consumer use"; users must be 18+ and apps must not be directed at or likely accessed by minors; no clinical use or medical advice, and medical content is informational only; paid-tier prompts are logged for a limited time for abuse monitoring and may be stored in any country where Google has facilities. Please confirm that a consumer app built and operated by a business (PT) on the paid API fits "business purposes", what the product needs for the age term (an 18+ statement in the S&K or an age check at signup) and whether the "bukan pengganti tenaga profesional" notice meets the medical term, and that the processing-location wording in the privacy policy is enough.

## D-085: `pnpm ai:eval`, models compared on the product's own photos (2026-10-15)

- **Why (Myna Fit feedback item 3).** A product chose its model by feel. Nothing measured whether a cheaper model, a new provider or a prompt change recognised its real photos as well, so a regression would reach users first.
- **What.** `pnpm ai:eval` (`scripts/ai-eval.mjs`, guide `docs/AI_EVAL.md`) runs the product's eval set through one or more configs and prints a Markdown table (stdout and `evals/results/<date>.md`): top-1, top-3 (when the model gives alternatives), macros in range, schema failure or refusal, other errors, median and p90 latency, Rp per scan and total. Below it, each photo's first answer per config.
- **Same path as production.**
  - Providers come from the real factory, `aiProvider(env, mock, ai)` in `apps/api/src/core/ai.ts`, with each config as the `ai` object. So a provider added there (D-083/D-084) works in the eval with no change here. `AI_MODEL` is ignored (each config names its model).
  - Each `models.json` entry (or `--model provider:model[:fast]`) is validated with the real `product.config.ts` `ai` schema, made strict, so a typo fails instead of silently comparing the default.
  - The request and the scorer are product-owned: `apps/api/src/features/ai-eval.ts` exports `aiEval` (`request`, `score`, `mock`, `expectedUsage`). A product imports its scan route's own request builder there. The template ships an example (meal photo → ranked dish names), marked PRODUCT-OWNED.
  - Pure logic (matching, ranges, percentiles, cost, the table) is `@factory/core/ai/eval`.
- **Loading TypeScript.** The repo's TS uses extensionless imports and workspace packages, which Node's own type stripping can't load. The script uses Vite's SSR loader through `vitest/node`'s `createViteServer` (vitest is already a root devDependency), so **no new dependency**.
- **Scoring.**
  - A name counts when it equals an expected item or alias after lowercasing and removing accents and punctuation. Matching is otherwise exact, so the set's aliases decide (no fuzzy match that would hide a wrong dish such as "nasi" for "nasi goreng").
  - Top-1/top-3 count a hit against any expected item in the photo (mixed plates list every dish).
  - Macro ranges are inclusive, and a failed call misses all of its ranges. Failed calls count against accuracy too.
  - "Schema fail / refused" = the call went through without a usable answer (`bad_output`, `refused`, or `score` returned `null`). Quota, rate limits and outages are "Other errors", so they don't read as a weak model.
  - Latency is nearest-rank p50/p90 of the adapter's `latencyMs`.
- **Cost.** Real usage × `costMicroUsd` (list prices, before PPN). Unknown prices show `n/a`, never a guess. **USD 1 = Rp 16.500 is an assumption** (`--usd-idr` overrides it).
- **Safety.**
  - Local only: keys from the shell's environment, never `.dev.vars`. With `CI` set it refuses unless `--allow-ci`; it is not in `pnpm verify`.
  - The estimate (`expectedUsage` × prices × photos × configs) is printed first. Above `--max-rp` (default Rp 20.000), or with any unknown price, nothing runs without `--yes`.
  - A config without its key would get the factory's mock, a fake score, so the run stops and names the missing key instead. `{ "provider": "mock" }` is the explicit free dry run.
  - Calls run one at a time.
- **Privacy.** `evals/` is gitignored: photos can be personal. The guide asks for own photos or consent, and no faces or personal data in the frame (`SETUP_HUMAN.md` 11b).
- **Tests.**
  - `scripts/ai-eval.test.mjs`: on committed 1–4 px PNGs (`scripts/fixtures/ai-eval/`), with a fake provider and the fixture's own product module (not the product's, D-078), the exact table: hit, alias hit, top-3-only hit, schema failure, outage, macro ranges, latency and rupiah. Also the cost gate (exit 2 and no provider without `--yes`), unknown prices, the CI refusal, the missing-key refusal, and config validation.
  - `packages/core/src/ai/eval.test.ts`: alias and accent matching, ranks, macro ranges, percentiles, estimates and `n/a` prices.

## D-086: The sign-in header slot knows the stage; Akun's selected choice isn't a filled button (2026-10-15)

- **Problem (Myna Fit `/design-review`, low priority).**
  - The `signInHeader` slot got only `title`/`subtitle`. Myna Fit's "Belum punya akun? Bikin program gym-ku" link kept showing on "Cek email kamu", while someone was signing in.
  - On Akun, the selected language (and theme) choice was a filled `bg-primary` button, in the same viewport as "Perpanjang", the real primary. That fails the rubric's B2.
- **Decision.**
  - `signInHeader` gets `stage: "email" | "sent"`, display-only like the rest of its props. `slots.test.tsx` pins the prop list.
  - Akun's `Segmented` shows the selected choice as `bg-secondary` with a primary border and semibold text (`role="radio"` with `aria-checked`, 44 px targets), so "Perpanjang" stays the one filled button.
- **Tests:** `sign-in-slot-render.test.tsx` renders the sign-in screen with a slot that hides a link unless `stage` is "email". The link is gone once the email is sent. The slot props type test includes `stage`.

## D-087: Tabs are found by their target, so products label /account freely (2026-10-16)

- **Problem (Myna Fit, 15c item 3).** Myna Fit's tabs are Beranda / Nutrisi / Gym / Profil, the product owner's choice. `navTabs` already keeps a product's own `/account` tab, but `admin.spec.ts` and `sign-in.spec.ts` clicked `navItem(page, "Akun")`. Any other label failed the template's own E2E, so Myna Fit shipped "Akun" against the owner's decision.
- **Decision.**
  - Every tab in core's bottom bar and top bar gets `testID = navTestId(href)`:
    - `/` → `nav-home`;
    - `/account` → `nav-account`;
    - `/admin` → `nav-admin`;
    - `/gym/plan` → `nav-gym-plan`.
  - E2E's `navItem(page, href)` takes the target (`"/account"`), not the label.
  - `/build-from-spec` and `docs/TEMPLATE_SYNC.md` say the `/account` label is product-chosen.
- **Test.** `apps/app/test/nav-render.test.tsx` renders both bars with a product tab list that labels `/account` "Profil". `nav-account` is found, shows "Profil" (no "Akun"), and navigates to `/account`; `nav-admin` is there for admins. The id rule is unit-tested.

## D-088: The template sync never touches the product's docs/STATUS.md (2026-10-16)

- **Problem (Myna Fit P-034, P-036, P-038).** Every sync applied the template's STATUS entries to the product's own `docs/STATUS.md` and conflicted. The product always kept its own file, so this step was pure friction.
- **Decision.**
  - `scripts/template-sync.mjs` has `PRODUCT_OWNED = ["docs/STATUS.md"]`. Those paths are excluded from the apply and printed as `skipped: docs/STATUS.md (product-owned)`.
  - A range that changed only product-owned files still records the new `.template-version`, because there's nothing else to apply.
  - `docs/DECISIONS.md` keeps syncing: it applies cleanly, and template decisions explain template code.
  - `docs/TEMPLATE_SYNC.md` lists what the sync leaves to the product:
    - STATUS;
    - the privacy page's `{{aiProcessor}}` line, which must stay on its own line (`legal.test.ts` checks it);
    - tab labels.
- **Test.** `scripts/template-sync.test.mjs`: a product STATUS that differs from the template's gets no conflict and stays byte-for-byte the same, while the rest applies. A STATUS-only range moves `.template-version`.

## D-089: tests that hold on a loaded laptop, and one verify run shows every test failure (2026-10-16)

Myna Fit's `pnpm verify` failed twice for reasons that weren't bugs, on a laptop at load 15–25 (a second Claude workspace running).

- **Render tests pay their cold import outside the first case.** `account-theme-render` and `pwa-install-render` call `vi.resetModules()` per case, so the first case paid the cold transform of the Akun screen / install card and react-native-web (6.4 s and 5.6 s there; up to 15.8 s here) and could pass `testTimeout: 20_000`. Each now imports those modules in a `beforeAll` with its own 120 s timeout. Later `resetModules` re-evaluations are cheap once a module is transformed. The other render tests already import at file level (`await import` at the top), which counts as collection, not as a case. `test/setup.ts` also cleans up **before** each case: a case that times out keeps running, and its late render landed after its own `afterEach`, so the next case failed with "Found multiple elements: Tampilan" instead of the real timeout.
- **Measured** with 16 `yes` busy loops on this 8-core Mac (load average 33 → 83 during the runs), `apps/app` tests 3 times each:

  | | Android Chrome… (pwa) | light-only (Akun) | whole run |
  |---|---|---|---|
  | before | 15.8 s / 7.3 s / 5.7 s | 15.7 s / 7.4 s / 5.5 s | 52.7 s / 29.6 s / 22.0 s |
  | after | 1.6 s / 1.2 s / 1.0 s | 0.6 s / 0.6 s / 0.5 s | 22.3 s / 16.7 s / 16.2 s |

  All 48 passed in every run; the cost moved to the hook, which has the room.
- **One retry for a worker that never started.** Once, `@cloudflare/vitest-plugin`'s workerd pool failed to start for `rate-limit.test.ts` (`read ECONNRESET`): all 268 tests that ran passed, the task failed. Neither vitest 4 nor the plugin (1.2.8) retries a worker start: vitest's `test.retry` (with `condition`) reruns a test that ran and failed, and vitest gives a start 90 s, then rejects with `[vitest-pool]: Failed to start … worker for test files <files>`. So `apps/api`'s `test` runs `scripts/vitest-pool-retry.mjs`, which runs `vitest run` and, only when that error with ECONNRESET is the whole problem (no failed test, no other error in the summary, every FAIL file is one that never started), reruns those files once. A second failure, or anything else, keeps the exit code. No blanket `retry` in the config: a flaky test should fail.
- **Every test failure in one run, and nothing on top of a failure.** Root `test` is `turbo run test --continue=dependencies-successful`, then the scripts' own tests, and exits with turbo's code if those pass. Turbo exits with the highest exit code it saw, so a failure in one package no longer cancels the others but still fails `pnpm test`. `dependencies-successful` (not `always`) skips a package's tests when the build they depend on failed. `verify` keeps its order (lint, migrations, theme, typecheck, test, build, bundle secrets, E2E) with `&&`: build and E2E never run after a failed test phase, and the earlier phases still stop the run at the first failure (they are fast and their failures are usually the cause of later ones).

## D-090: One E2E run at a time (2026-10-16)

- **Problem (Myna Fit).** An E2E run kept going in the background after its Claude session closed. The next run's `e2e-state.mjs` emptied `.wrangler/e2e` under it, and migrations failed with `table consents already exists`, which doesn't hint at the cause. `port-free.mjs` passed because the old run hadn't bound :8788 yet.
- **Decision.**
  - `scripts/e2e-state.mjs` takes `apps/api/.wrangler/e2e.lock`, written with the PID of the run's shell: its parent process, which lives as long as `wrangler dev`.
  - If a live process holds the lock, the new run stops with "Another E2E run is in progress (PID n). Stop it or wait: kill n".
  - A lock whose process is gone is taken over, so there's no cleanup step and no stale-lock trap. `EPERM` counts as alive.
- **Tests** (`scripts/e2e-state.test.mjs`):
  - with a live holder, the next run is refused and the lock is unchanged;
  - after the holder ends, the lock is taken over;
  - the script exits 1 with the message while a separate live process (`sleep`) holds the lock.

## D-091: Gemini 3.1 Flash-Lite's price, product prices for Gemini, a cross-provider fallback, eval error reasons (2026-10-19)

- **Problem (Myna Fit, after `pnpm ai:eval` on 39 of the owner's photos).** The winner was **Gemini 3.1 Flash-Lite, direct**: 85% right first answer, about 2 s, about Rp 13 per scan. Myna Fit switches `ai` to `{ provider: "gemini", model: "gemini-3.1-flash-lite" }`, which left three gaps.
  1. The model had no price, so `ai_usage` cost and /admin's unit economics would be blank, and the eval showed "n/a".
  2. A Google outage meant scans answered "unavailable" until a config change and a deploy. `fallbackModels` exists only inside OpenRouter.
  3. The eval reported "Other errors 100%" for `thinking: "minimal"` on gemini-3.8-flash without saying why.
- **Decision.**
  - **Price.** `GEMINI_PRICES["gemini-3.1-flash-lite"]`: input $0.25, cached $0.025, output $1.50 per 1M tokens (Standard paid tier, text/image/video input). There's no date-based change. Source: ai.google.dev/gemini-api/docs/pricing, read 2026-10-19.
  - **Product prices for Gemini.** `ai.prices` on the `gemini` provider (model id → USD per 1M tokens), validated like OpenRouter's.
    - It wins over the template's list, so a new model never waits for a template release.
    - The provider puts that cost on the result, so `ai_usage` stores it. `costMicroUsd(model, tier, usage, at, prices)` takes the table, and the eval's estimate uses it.
  - **`ai.fallback`** on any provider: one other provider's settings (openai / openrouter / gemini, without caps).
    - `withFallback` (`@factory/core/ai`) calls it only when the primary failed with `unavailable`, `quota` or `rate_limited` (timeouts and 5xx are `unavailable`).
    - It's never used on `bad_output` or `refused`: those are about the request, and another model mustn't silently retry them.
    - The result is the fallback's, with `fallbackFrom: { model, error }`. `ai_usage` records the model that actually answered. OpenRouter slugs (`vendor/model`) and Gemini ids differ, so the log shows which processor got the data.
    - Keys come from the environment as usual:
      - without the fallback's key, there's no fallback (the primary's error, as before);
      - without the primary's key, the fallback alone serves;
      - with neither, it's null in production and the mock elsewhere.
    - An OpenRouter fallback follows the same `zdr` rule as an OpenRouter primary (`legal.sensitiveDataConsent`).
    - The privacy policy's `{{aiProcessor}}` names both, the backup marked "cadangan, hanya saat penyedia utama tidak bisa dihubungi". SETUP_HUMAN 11d explains it.
  - **Eval reasons.** Gemini and OpenRouter failures carry the provider's own error message (up to 200 characters) after the code. The report gets an **Errors** section with the first reason per model, and the live log prints it per call.
- **Tests.**
  - Core (`fallback.test.ts`):
    - primary ok → no fallback call;
    - unavailable, quota or rate limited → the fallback answers with `fallbackFrom`;
    - bad_output or refused → no fallback call;
    - the Flash-Lite price and its cost;
    - a product price extends and overrides the list;
    - the Gemini provider reports the product's price on the result.
  - Eval: the estimate uses the config's prices; the report shows "2× bad_request: INVALID_ARGUMENT: thinking_level 'minimal' is not supported".
  - API (`ai.test.ts`):
    - Gemini 503 → the OpenRouter fallback answers, and `ai_usage` stores the fallback's model;
    - without the fallback's key → the primary's error after one call;
    - without the primary's key → the fallback;
    - with neither key, null in production.
  - Site (`legal.test.ts`): with a fallback, both processors are named, and the OpenRouter backup gets zero data retention for a sensitive-data product.

## D-092: Pakasir as a core payment provider, with the app's own checkout (2026-10-19)

- **Problem (Myna Fit).** The product's earlier Lovable version took payments through Pakasir (QRIS and bank VAs, no hosted-page redirect needed). The template had only Duitku and DOKU, both hosted pages. Products must be able to pick Pakasir by config, keep `requireAccess` and the entitlement path unchanged, and switch back to Duitku later by config only.
- **Docs read 2026-10-19:** <https://pakasir.com/p/create-transaction>, </p/transaction-status>, </p/cancel-transaction>, </p/webhook>, </p/get-started>, </p/pricing>, and the v1 page </p/docs>.
- **Facts, and where they differ from the notes handed over from Myna Fit's Lovable version:**
  - API v2 at `https://app.pakasir.com/api/v2`, header `X-Api-Key`. v1 is deprecated and ends on **2026-10-20**, so v2 only. (Matches.)
  - `POST /create-transaction/{slug}/{order_id}` with `{ method, amount }` (integer rupiah) returns `txn_id, project, order_id, amount, fee, total_payment, payment_method, qr_string, va_number, expired_at, is_sandbox`. It is "find or create": the same call returns the same transaction. Rate limit 2/s. (Matches; `project` is extra.)
  - `GET /transaction-status/{slug}/{txn_id}` returns `txn_id, order_id, amount, is_sandbox, status, completed_at`. Status is `pending`, `completed` or `canceled` (from the dashboard, or after 1×24 h). One request **per transaction every 4 s**. (Matches.)
  - `POST /cancel-transaction/{slug}/{txn_id}`, no body, answers `{"message":"Berhasil batalkan transaksi"}`. 2/s. (Matches.)
  - **Methods differ from the notes:** `qris` (Rp500 to Rp10.000.000) and `bri_va`, `bni_va`, `cimb_niaga_va`, `maybank_va`, `danamon_va`, `bnc_va`, `bsi_va`, `muamalat_va`, `ocbc_va` (Rp10.000 to Rp50.000.000), plus `payment_link` (Pakasir's hosted page, not used). The notes' `permata_va`, `artha_graha_va` and `sampoerna_va` are **not** in the current list; `danamon_va`, `bsi_va`, `muamalat_va` and `ocbc_va` are new.
  - **Fees** (pricing page): QRIS 0.7% + Rp310, or 1% above Rp105.000; every VA a flat Rp3.500. `total_payment = amount + fee`: the buyer pays the fee, so the screen shows price, fee and total.
  - **Webhook:** one URL per project, set on the Project Detail page; Pakasir POSTs when a transaction completes, with the project's secret in `X-Secret` (viewable and resettable at the bottom of that page) and a body of `txn_id, order_id, amount, is_sandbox, status, completed_at`. It must answer 200. **Retries are not documented** (the notes assumed them); the v1 page recommends confirming with the status API.
  - **Sandbox is a property of the project**, not a host or a key: a new project starts in sandbox and goes live after Project KYC. The v1 docs had `POST /api/paymentsimulation` for sandbox projects; v2 documents none (so the template's local fake plays "the buyer paid").
  - **No refund API** anywhere in the docs.
- **Decision.**
  - `payments.provider: "pakasir"` in `product.config.ts`. With it, `payments.methods` must be Pakasir codes (the schema says which are unknown). `PakasirProvider` implements the same `PaymentProvider` interface, with three optional additions: `needsMethod` (the buyer picks one method in our checkout), `statusIntervalMs` (polling allowed, throttled) and `cancel()`. `getStatus` takes an optional `{ providerRef, amountIdr }`, because Pakasir asks by its own transaction id. Duitku and DOKU are unchanged.
  - **Checkout.** `POST /api/billing/checkout { planId, method }`. The amount always comes from the plan in config, never the browser. The method must be configured and within its limits for that amount. The payment row is written first (as before), then Pakasir is called. The result goes to the new `payment_charges` table (method, fee, total, `qr_string` or `va_number`, Pakasir's `expired_at`, `is_sandbox`, `status_checked_at`), added with an expand-only migration (`20261019090513_payment_charges.sql`). Our expiry stays 60 minutes, or Pakasir's if that is earlier. A failed provider call marks the row failed and answers 502.
  - **Mode.** `PAKASIR_MODE` is a wrangler var, `"sandbox"` on both environments. Only the human sets production to `"live"`. Previews are sandbox whatever it says (the code only goes live with `APP_ENV=production`).
    - In sandbox mode, a transaction Pakasir reports as live (real money) is cancelled at once and the checkout fails.
    - In live mode, a sandbox transaction is cancelled at once at checkout, and a status saying `is_sandbox: true` never grants (the payment is marked failed).
  - **Granting.** Only when the status API says `completed` for this exact `txn_id`, `order_id` and `amount`. A mismatch is logged and marked failed, never granted. Network errors and rate limits count as pending.
  - **Webhook** `POST /api/webhooks/pakasir`, the existing route:
    - `X-Secret` is compared in constant time (both sides SHA-256 hashed first, so length leaks nothing); missing or wrong → 401;
    - then the status API confirms. A "completed" body that the API doesn't confirm (a forged or early body) → 503 and the event key is released, as for DOKU;
    - unknown order → 200, ignored;
    - internal errors → 5xx (unchanged).
  - **Polling.** Pakasir's webhook retries aren't documented, so the checkout screen also polls `GET /api/billing/status` every 5 s, and for providers with `statusIntervalMs` that endpoint asks Pakasir and settles like the webhook.
    - **Throttle:** at most one status call per payment per 4 s across every caller and worker. The slot is claimed with one conditional `UPDATE payment_charges SET status_checked_at = now WHERE … status_checked_at IS NULL OR <= now - 4 s`; whoever doesn't get it doesn't call. The poll then just reads our row; the webhook waits for the next slot once (at most 4 s), else answers 503.
  - **Idempotency across webhook, poll, cancel and cron:** one `settlePayment` for all of them. It grants first (`grantFromPayment`: at most one entitlement per payment, by its unique key), then moves the payment to paid with `WHERE status != 'paid'`. Only the caller whose update wins gets `entitlement`, so the purchase/renewal event, OpenPanel, Meta CAPI (D-034, consent only) and the receipt run once (`apps/api/src/core/payment-events.ts`, also used by Duitku/DOKU now). If the worker dies between the two steps, the next confirmation gets the same entitlement back and finishes. This also fixes a gap for every provider: the payment was marked paid before the grant, so a crash in between left it paid without access.
  - **Cancel** (`POST /api/billing/cancel`, owner only): on "Ganti cara bayar" and when the countdown ends. It asks the status first (when the throttle allows), so a payment that just completed is granted instead. The row becomes `expired` only after Pakasir confirmed the cancel. The cron (production, every 30 minutes) does the same for up to 20 overdue Pakasir payments per run before the usual expiry. A payment that completes after we expired it is still granted by its webhook (`expired → paid` is allowed, as before).
  - **The app's own checkout.** The method choice on /pricing (QRIS first, then the VAs in config order, only those the price allows), then `/billing/pay?paymentId=…`: the QR **drawn on the device** from `qr_string`, or the VA number with "Salin nomor"; price, fee and total; a countdown; "Cek status" plus the automatic poll. Once paid it hands over to `/billing/return` (success, install offer, the deduplicated Pixel event). Native builds never show it (`showsWebPrices`, as before; the pay screen checks too). All copy through `billing.pay.*` keys (id + en).
  - **QR library:** `uqr` **0.1.3** (unjs, MIT, no dependencies, published 2026-04-03, picked with `node scripts/pick-versions.mjs uqr`, pinned in `apps/app`). It only encodes; `qr-path.ts` turns the matrix into one SVG path. Web renders a plain `<svg>` (`qr-code.web.tsx`), native `react-native-svg` (already a dependency), black on white whatever the theme. No third-party QR image service sees the payment string.
  - **Legal.** `privasi.md` names the processor through `{{paymentProcessor}}` and `syarat.md` through `{{paymentProcessorName}}`, both from `payments.provider` (`apps/site/src/lib/legal.ts`), so products never hand-edit "Duitku".
  - **Refunds:** Pakasir has no refund API. The process is manual (docs/OPERATIONS.md "Refunds"): return the money outside Pakasir, then mark the payment refunded in /admin (D-038) so access ends and the numbers stay right.
  - **Switching back to Duitku (or DOKU)** is config only: set `payments.provider` and its methods, add that provider's secrets. Existing entitlements stay valid (they don't depend on the provider), and old Pakasir payments stay in the history. Webhooks for the old provider then answer 404 (the route only serves the configured provider), so switch after pending Pakasir payments have expired.
  - **Local dev and E2E:** without `PAKASIR_*` secrets, development and test run the real `PakasirProvider` against an in-memory Pakasir API (`FakePakasirApi`). `POST /api/dev/pakasir-pay?paymentId=…[&webhook=1]` (development + localhost only) plays "the buyer paid", with or without the webhook.
- **Tests.**
  - Core (`pakasir.test.ts`, 18):
    - request shapes (paths, `X-Api-Key`, body or none) for create, status and cancel;
    - the status mapping;
    - order, amount and transaction mismatch refused;
    - sandbox-in-live refused (status and checkout), live-in-sandbox cancelled;
    - method limits;
    - missing or wrong `X-Secret`;
    - QRIS first in the method list.
  - API service (`pakasir.test.ts`, 16, config-agnostic):
    - the charge row and expiry;
    - a forged body for a pending order grants nothing;
    - access exactly once across webhook, retried webhook and poll, and when a webhook and a poll race;
    - the 4-second throttle, and the webhook waiting for its slot;
    - cancel, cancel of a just-paid payment, a late payment after expiry;
    - config's method codes equal core's.
  - API routes (`pakasir-routes.test.ts`, 8, `payments.provider` mocked with `vi.resetModules` + `vi.doMock`, because a hoisted `vi.mock` didn't reach the API's own imports in the workers pool):
    - 401, 503, unknown order 200;
    - one receipt;
    - poll then webhook;
    - owner-only cancel;
    - the cron cancels overdue payments.
  - App render (`pakasir-checkout-render.test.tsx`): the QR as an `<svg>` path (no `<img>`), VA copy, fee and total, countdown, expired state, and the method picker (QRIS first, VAs hidden under Rp10.000, no amount sent).
  - E2E (`billing.spec.ts`): a Pakasir purchase (QR screen → paid at the fake API without a webhook → the poll grants → return page → access; then a VA and "Ganti cara bayar"), skipped unless the product is on Pakasir. The other purchase tests use the new `buyPlan()` helper, so they pass on either provider. Run once locally with a temporary Pakasir config, then reverted.
  - Site (`legal.test.ts`): the processor is named from config, and the templates name no provider.

## D-093: The template's billing tests run on a provider they choose; migration metadata is merged on sync (2026-10-19)

- **Problem (Myna Fit, syncing D-092 with `payments.provider: "pakasir"`).**
  - 11 template tests failed in the product (billing API, Meta CAPI purchases, economics). Errors included `expected 'fake', got 'pakasir'` and `expected 503, got 404`.
  - They buy through the hosted-page fake, but the provider was taken from the product's config, against D-028 and D-078 (template tests hold with any valid config). Myna Fit had to ship on Duitku while waiting.
  - Separately, `docs/TEMPLATE_SYNC.md` said to take the template's `migrations/meta/*`. In a product with its own migrations, that drops the product's journal entries, and the template's new snapshot lacks the product tables, so `db:generate` would recreate them.
- **Decision.**
  - **`PAYMENTS_PROVIDER`** (`apps/api/src/core/payments.ts` `providerFor`) picks the provider for a test, whatever `product.config.ts` says. It's read **only with `APP_ENV=test`** and ignored in development, preview and production, so it can't change a deployed product's payments.
  - `apps/api/vitest.config.ts` sets it to `"duitku"` (the hosted-page fake) for the whole suite.
  - Pakasir's tests opt in: `usePaymentsProvider("pakasir")` in `test/helpers.ts` (its `testEnv()` feeds `call`, `post`, `get` and the sign-in link), and the service tests pass `PAYMENTS_PROVIDER: "pakasir"` in their own env.
  - **Migration metadata** (TEMPLATE_SYNC.md, `/sync-template`) is merged, never taken whole:
    - every journal entry from both sides, sorted by tag, with `idx` renumbered;
    - the product's tables added to each new template snapshot, with `prevId` set to the product's latest snapshot;
    - then `pnpm db:generate` must report no changes.
    - This is the procedure that worked in Myna Fit. Doing it automatically in `template-sync.mjs` is left for later.
- **Check.** With the template's `product.config.ts` temporarily set to Myna Fit's `payments` (`pakasir`, methods `qris, bri_va, bni_va, bsi_va, cimb_niaga_va, danamon_va`), the full `pnpm test` passed: core 146, site 30, app 57, API 162, scripts 166. On the default Duitku config it also passes. The config was then reverted.

## D-094: A/B experiments with the arm derived from the anonId; quiz slots see earlier answers (2026-10-21)

- **Problem (Myna Fit, 2026-10-21).** Myna Fit wants to test a short quiz (8 questions) against a long one (14). The template had one quiz per product, a funnel split by `utm_campaign` only, a 5–8 step limit on quizzes (and 8 answers on `POST /api/quiz`), and quiz slots that saw only the current step. Neither part could be built in product folders.
- **Decision: config.** `experiments: { <name>: { variants: { <arm>: <weight %> } } }` in `product.config.ts`:
  - at most one experiment at a time;
  - 2 or more arms, integer weights summing to 100;
  - default `{}`, so no experiment runs.
- **Decision: assignment is a pure function of the device's anonId** (`@factory/core/experiments`): FNV-1a of `"<name>:<anonId>"` mod 100, walked through the weights in config order.
  - The site, the app and the API compute the same arm. Nothing is stored or sent for it.
  - It's sticky per device because the anonId is, and it follows the device from the site into the app (`?aid=`, D-033).
  - It reaches the account through `attributions.anon_id`, which is already saved at sign-up. So the server-side purchase, renewal and refund events know the arm without a new table or claim step.
  - **The browser can't claim an arm.** `POST /api/events` derives it itself and ignores any `variant` in the body.
  - Changing the weights or their order mid-test moves devices between arms, so the config comment says to start a new experiment name instead.
  - Native has no touch yet (Phase 10). `core/experiment.ts` keeps a random id in `core/kv` there, so the quiz arm is sticky too, but native funnel events aren't recorded yet.
- **Decision: analytics.**
  - `funnel_events` gets nullable `experiment` and `variant` columns (an expand migration, `20261021080841_funnel_experiments`), written at insert time for the browser's events and for purchase, renewal and refund. So `/admin` reads them back, and later weight changes don't rewrite history.
  - OpenPanel gets the same two properties: on the web app's funnel events (`analytics.web.ts`) and on the server's purchase, renewal and refund.
  - No new tracker (D-034). The Meta Pixel and CAPI are unchanged.
- **Decision: /admin.** `loadEconomics` takes the experiment and adds `experiment.variants[]`: each arm's weight, the first Jakarta day it was seen at all, and the same sequential funnel filtered to that arm (the campaign filter still applies). The economics view shows a card per step with each arm's visitors and rate.
- **Decision: the quiz per arm.** `features/quiz.ts` may export `quizzes: { [arm]: QuizDefinition }` next to `quiz`.
  - Core's `/quiz` and `sendQuiz` use `activeQuiz()` (`core/quiz/active.ts`): the device's arm's quiz, else `quiz`.
  - The export is optional, so existing products' `quiz.ts` keeps compiling.
  - Each arm's quiz has its own id, so `quiz_responses` and device progress stay apart. A template test checks that, and that the arms match the config's.
  - The step limit is now **5–16** (`QUIZ_MAX_STEPS`), and so is `POST /api/quiz`'s answer limit, so a longer quiz can be tested. 5–8 stays the advice (D-036).
- **Decision: forcing an arm** = choosing the device, through the real path. There is no switch that production could be talked into.
  - E2E and previews open the app on a fresh device with `?aid=<anonIdIn(experiment, arm)>`.
  - On the Expo dev server only (`__DEV__`), `?variant=<arm>` gives the device a new anonId in that arm.
  - `e2e/tests/experiment.spec.ts` runs every arm and checks `/admin`'s split. It's skipped in products without an experiment, the template included.
- **Decision: quiz slots see earlier answers.** `QuizStepSlotProps.answers` and `QuizSummaryBodySlotProps.answers` hold every answer so far by step id.
  - They're display only: a frozen copy (`frozenAnswers`), so a slot can't change core's state. Core still validates, moves between steps and owns consent (D-054).
  - Reading `loadQuizProgress` from a product slot is no longer needed. It isn't forbidden, but it reads the device's storage and bypasses `cleanAnswers`, so `answers` is the supported way.
- **Tests (template, with and without an experiment, D-028, D-078):**
  - core: pinned buckets, the weight split, name reshuffles, tags, `anonIdIn`, `frozenAnswers`;
  - config: the experiment rules;
  - API, with mocked config: the arm derived and a claimed one ignored, purchase and refund in the buyer's arm, `/admin`'s split and first-seen day, no split without an experiment, 14 answers accepted and 17 refused;
  - app: arm quizzes valid, translated, matching arms and distinct ids; `activeQuiz` per arm (mocked config); a step slot gets earlier answers, frozen; the summary slot gets the raw answers.

## D-095: Pakasir's live API says `expires_at`; sandbox payments are simulated through its API (2026-10-21)

- **Problem.** Myna Fit's first real sandbox checkout failed with "Gagal membuka pembayaran". `pakasir.com/p/create-transaction` shows `expired_at` in its example response, but a real sandbox project (2026-10-21) answers `expires_at`. `createCheckout` found no expiry and refused every transaction. The fake and the tests followed the docs, so CI never saw it.
- **Decision.** Read `expires_at`, and still accept `expired_at` in case either changes. The fake answers with `expires_at`. A test pins the live response shape.
- **Checked against the live API the same day** (sandbox project, by the product owner with curl):
  - create: `txn_id, project, order_id, amount, fee, total_payment, payment_method, qr_string, expires_at, is_sandbox`; a sandbox QRIS `qr_string` is a placeholder text, not a real QRIS payload;
  - `transaction-status`: `txn_id, order_id, amount, is_sandbox, status, completed_at` (`pending` → `completed`), as the code expects;
  - `POST /api/v2/payment-simulation/{slug}/{txn_id}` (header `X-Api-Key`, no body) marks a sandbox transaction paid and sends the webhook. It answers `{"success":true}` (the docs show `{"message":"Berhasil"}`); nothing reads it.
- **SETUP_HUMAN 3c step 9** now gives the simulation command.

## D-096: The site header can show the logo; PNG and ICO favicons from `pnpm theme` (2026-10-22)

- **Problem (Myna Fit, 2026-10-22, after its new logo).** Both changes sit in template-owned files, so the product couldn't make them.
  - `apps/site/src/layouts/Base.astro` always wrote the product name as text in the header, even for products whose logo is a lockup.
  - Only the SVG favicon was linked. Browsers without SVG favicons, and some crawlers, ask for `/favicon.ico`, which didn't exist.
- **Decision: `brand.header`** `{ show: "name" | "logo" | "logo_name", logoHeight }`.
  - The default is `"name"` at 32 px, which is today's look. `logoHeight` is 20–64 px; Myna Fit's lockup needs at least 34.
  - With `"logo"`, the `<img>` has `alt` set to the product name. With `"logo_name"`, the image has an empty alt (it's decorative) and the name follows as text.
  - The link keeps `min-h-11` (44 px).
  - The `<img>` gets `width` and `height` attributes. The width is read at build time from the file the site serves (`src/lib/logo.mjs`): an SVG's viewBox (else its width and height), or a PNG's IHDR. So the browser reserves the logo's space and nothing shifts. An unreadable file gets the height only.
- **Decision: favicons are generated.** `pnpm theme` writes `/favicon-16.png`, `/favicon-32.png` and `/favicon.ico` (holding the two PNGs) to both `apps/app/public` and `apps/site/public`. One domain may route a path to either.
  - Source: `brand.faviconPng: { 16, 32 }`, hand-made PNGs relative to `apps/app` that must be exactly those sizes. Unset, `pwa.icon` is scaled down (area average, `scripts/png.mjs`). The favicons are made whether or not the app is installable.
  - The site and the app's `index.html` link the ICO and the two PNGs **before** the SVG. Browsers that support SVG favicons still use the SVG.
  - `pnpm theme --check` (in `verify`) compares the ICO and the PNGs by pixels, like the PWA icons (D-080).
  - TEMPLATE_SYNC: these files are **Regenerate** rows (take either side, then run `pnpm theme`).
- **Tests:**
  - config: defaults and limits;
  - `logo.mjs`: SVG viewBox, width and height, PNG, other formats;
  - gen-theme: scaled and hand-made favicons, a hand-made one at the wrong size refused, an ICO round trip, the favicon tags in `index.html` with and without PWA, the files present for app and site;
  - the built site: the favicon links come before the SVG one at the right sizes, and the header matches `brand.header`. With the template temporarily set to `"logo"` and to `"logo_name"` (36 px), the build test passed, and the header link measured 44 px with the logo at 36×36 in the browser. The config was then reverted.

## D-097: Each repo's E2E server gets its own port, from the product slug (2026-10-22)

- **Problem.** Both the template's and Myna Fit's E2E started `wrangler dev` on :8788 (D-051). Their two Claude sessions run `pnpm verify` on the same laptop.
  - When both started at about the same time, each passed `port-free.mjs`'s check, and one lost with workerd's `bind(): Address already in use`. Every one of its E2E tests then failed with connection refused.
  - When they didn't start together, the second run stopped at once on "Port 8788 is already in use".
  - The sessions agreed on an "E2E start / done" handshake as a stopgap.
- **Decision.** `scripts/e2e-port.mjs` `e2ePort(slug)`: 8800 + FNV-1a(slug) mod 1000, skipping 8787 (`pnpm dev`) and 9229 (the inspector). `e2e/playwright.config.ts` uses it for `--port`, `AUTH_HOSTS` and the base URL.
  - It's stable per repo and differs between products: today the template gets 9042, myna-fit 8884, myna-flow 9077 and myna-health 9407.
  - `E2E_PORT=<n>` overrides it, for a clash with something else on the laptop. A non-integer, below 1024, above 65535, 8787 or 9229 is refused.
  - `port-free.mjs` is unchanged. It still stops the run within a second if the port is taken (two runs in the same repo, or a leftover server).
  - CI is unaffected: one run per job.
- **Tests:** `e2e-port.test.mjs` checks the port is stable, in range and different for the four slugs; this repo's port is usable; the override works and bad values are refused.

## D-098: The quiz summary says what comes next and can change an answer; a footer under the plans; compact payment methods; "Aktif sampai" after paying; one verify at a time (2026-10-23)

- **Problem (Myna Fit, template-feedback-2026-10-22c, and the ScreenDesign team's sprint notes).**
  - **The quiz summary assumed sign-up came next.** It said "Simpan rencanamu dengan masuk lewat email" / "Simpan rencanaku", even when `funnel.anonymousEntry` sends the visitor to a free first use. The button is core's, so the product couldn't fix it.
  - **`pricing.subtitle` ran to two sentences** on a small screen.
  - **No place for a short FAQ under the plans.** `pricingIntro` is above them, where an FAQ pushes the 12-month button off a 375 px screen.
  - **The summary's slot could only read answers** (D-094). It couldn't offer a "Hari latihan" selector that updates the plan live.
  - **The return screen didn't say how long access lasts.** Myna Fit had built its own `GET /api/fit/access` for that.
  - **Payment methods ran as one long sentence on the site's /harga** ("Bayar dengan QRIS, BRI Virtual Account, BNI Virtual Account, …"). The site FAQ also said "e-wallet (seperti DANA, ShopeePay, OVO)" whatever the provider took.
  - **Five Myna Fit sessions ran `pnpm verify` at once.** Load went past 100, `template-sync` tests hit vitest's 5 s timeout, and E2E servers raced for one port. D-097 separates repos but not worktrees of one repo.
- **Decision: quiz summary.**
  - `QuizRunner`'s `tryFirst` (set by `/quiz` when `anonymousEntry` is set and nobody is signed in) picks `quiz.summary.subtitleTry` / `ctaTry` ("Kami susun dari jawabanmu. Coba dulu gratis, tanpa daftar." / "Coba sekarang").
  - `slots.labels.quizSummaryCta` (one of the product's message keys) names the button in the product's words, e.g. "Foto makanan pertamaku". It's the only label a product can set; consent and the button's action stay core's.
  - `QuizSummaryBodySlotProps.onChange(stepId, value)` changes one earlier answer. Core checks that it's a step of this quiz and `isValidAnswer`, saves it as a new completion (`completedAt` = now, so `sendQuiz` sends the latest answers after sign-in) and redraws. It returns `false` and changes nothing for a refused answer.
- **Decision: /pricing.**
  - `pricing.subtitle` is now "Bayar sekali · tanpa perpanjangan otomatis". The early-renewal sentence was already a question in the site's FAQ.
  - `slots.pricingFooter` renders under the plans, on the web only like the plans. It gets the compact methods, whether the user has access now, and `t`.
- **Decision: compact methods.**
  - `methodChips(codes)` (`@factory/core/pricing`) gives one chip per method, but all bank virtual accounts share one ("VA BRI · BNI · BSI", from a new `bank` short name on the Pakasir methods), placed where the first VA was in config.
  - The app's plan list, the site's /harga and the `pricingFooter` slot use it. The site FAQ's "Bisa bayar pakai apa?" now lists the same chips from config.
- **Decision: "Aktif sampai".** `GET /api/billing/status` adds `accessUntil` (the user's latest entitlement end, `latestExpiry`, now exported) once the payment is paid. The default return screen shows "Aktif sampai <tanggal>". `BillingReturnSlotProps` gets `accessUntil` (formatted for the locale) and `accessUntilIso`.
- **Decision: one verify at a time.**
  - `pnpm verify` now runs through `scripts/verify-lock.mjs`. The old chain is `verify:run`.
  - The lock is a directory in the OS temp dir (an atomic mkdir), shared by every factory repo and worktree of this user. It records the holder's pid, folder and start time.
  - A second run waits, printing who holds the lock every 30 s, and gives up after 60 minutes. A lock whose holder died is taken over.
  - CI (one machine per job) and `VERIFY_LOCK=off` skip it.
  - `template-sync.test.mjs` cases get 30 s each: they run real git, and a real hang still fails.
  - Not done: `myna.notice` is Myna Fit's own key (`features/myna`), so Myna Fit shortens it itself.
- **Tests:**
  - core: chips (grouping, order, Duitku codes, empty);
  - API: `accessUntil` is null while pending and equals the granted entitlement's end once paid;
  - app render (mocked slots, core keys only):
    - the summary's wording with and without `tryFirst`;
    - the product's label wins;
    - `onChange` saves a valid answer as a new completion and refuses an out-of-range value or an unknown step;
    - `pricingFooter` is under the plans with the methods and access;
    - the return screen shows "Aktif sampai 12 Oktober 2027" and passes both forms to a slot;
  - site build: the chips and the FAQ come from config;
  - `verify-lock`: one holder, freed only by its holder, a dead holder's lock taken over, a lock being created left alone.

## D-099: The site's plan terms show once under the cards (2026-10-23)

- **Problem (Myna Fit, template-feedback-2026-10-23, landing P-076).**
  - Every plan card on the site's /harga and landing ended with "≈ Rp…/minggu · bayar sekali, tanpa perpanjangan otomatis", so the same terms repeated on each card.
  - The same feedback's other ask, the payment methods as short chips ("VA BRI"), was already done in D-098.
- **Decision.**
  - Each card keeps only its per-week price.
  - "Bayar sekali · tanpa perpanjangan otomatis" shows once under the cards, with the same words as the app's `pricing.subtitle` (D-098), then the payment-method chips.
  - The /harga meta description and the terms of service still say it in full.
- **Test:** the built /harga shows the terms exactly once, in the line under the cards.

## D-100: Myna Fit is live in the registry; a product's own section on /admin (2026-10-23)

- **Problem (Myna Fit's /launch-check, via the ScreenDesign team, on Erdi's go for autonomous work).**
  - `factory.json` still listed Myna Fit as `building`, with no launch date, review date or metric targets, and its workers.dev URLs. Myna Fit launches on 2026-10-23 on https://fit.mynahealth.id, with app and site on one domain.
  - Myna Fit stores 👍/👎 per scan in its own table (`fit_scan_feedback`) and wants to read them on /admin. /admin is core.
- **Decision: the registry.** Myna Fit's entry now has:
  - `status: "live"`, `launchDate: "2026-10-23"`, and both URLs set to `https://fit.mynahealth.id`;
  - `metricTargets` from `specs/myna-fit.md` (Launch & distribution), with nothing invented: at least 20 paying users at day 30, blended CAC ≤ Rp200.000, target ROAS 1.75, an average order of about Rp340.000;
  - `reviewDate: "2026-11-22"` (day 30, the success check) and `killReviewDate: "2026-12-22"` (day 60, the spec's kill check);
  - the stray `** ` dropped from the kill criteria.
- **Decision: `slots.adminPanel`.** A product component rendered on /admin under the unit economics, only past core's admin check. It gets `t` and `locale`.
  - Its data comes from the product's own API route under `apps/api/src/features/**`, guarded with core's exported `sessionMiddleware` + `requireAdmin`. So the allowlist stays core's, and the product never edits /admin.
  - Myna Fit can show `fit_scan_feedback` (counts, recent 👎) there.
- **Tests:** an admin sees the panel under the economics with the locale; a non-admin sees "forbidden" and no panel.

## D-101: Slots can load on demand (`lazySlot`); the rest of /quiz's Lighthouse score is backlog (2026-10-23)

- **Problem (Myna Fit production /quiz, Lighthouse mobile 66 via the ScreenDesign team).**
  - LCP is 5.4 s, about 2.2 s of it element render delay; TBT is 360 ms.
  - One 404 KB entry bundle with about 174 KB of unused JS takes 844 ms to boot. Every slot component, and all it imports, rides in it, because `features/slots.tsx` is imported statically by core screens on the first route.
  - Four Plus Jakarta Sans TTFs (28 KB each) download early.
- **Decision: `lazySlot(load, fallback?)`** (`apps/app/src/core/lazy-slot.tsx`).
  - It wraps `React.lazy` in its own `Suspense`, so a product can write `planCard: lazySlot(() => import("./my/plan-card").then((m) => m.PlanCard))` in `slots.tsx`. That slot's code then leaves the first web bundle, and core screens need no change.
  - Use it for slots off the first screen: `planCard`, `pricingIntro`, `pricingFooter`, `billingReturn`, `accountHeader`, `adminPanel`, `consentHeader`, `signInHeader` when the quiz comes first.
  - Keep `quizStep` and the summary slots static on a quiz-first funnel. Lazy-loading them would put their download in front of the first paint.
- **Fonts are not the render delay.**
  - Since D-065 the web app never waits for its fonts: the first screen paints in the fallback stack and swaps faces in (`font-display: swap`).
  - The 2.2 s of render delay is the entry bundle being downloaded, parsed and booted. That's what `lazySlot`, and any product code moved off the first route, reduce.
- **Backlog (not done here):**
  1. Serve the bundled fonts as WOFF2 on the web, about 40% smaller than TTF. This needs checking that Metro and expo-font take `.woff2` assets, with `pnpm theme` writing both formats from one source.
  2. Measure what else is in the entry with a bundle analysis of a product build, e.g. whether `@tanstack/react-query`, NativeWind's runtime or `features/messages.ts` (all locales) could be split. Act on the largest piece.
- **Also: script tests get 30 s each.**
  - `vitest run --dir scripts --testTimeout 30000`, extending D-098's `template-sync` change to every script test.
  - With the laptop's load at 81 from other work, `new-product` and `setup-secrets` tests timed out at 5 s while spawning `node` and `git`.
- **Test:** `lazySlot` renders its fallback, then the loaded slot with the props core passes.

## D-102: Docs-only changes skip CI's verify, preview and deploy (2026-10-23)

- **Problem.** Erdi's GitHub Actions minutes reached 90% (2,702 of 3,000, resetting on 1 November).
  - Private product repos count against them; the public template doesn't.
  - Myna Fit's sprint used about 700 minutes, much of it full runs (verify with E2E, the preview deploy, then the production deploy with verify again) for PRs that only touched `docs/STATUS.md` and `docs/DECISIONS.md`, often after conflicts.
- **Decision.** `scripts/docs-only.mjs` judges a list of changed files.
  - Docs only means `docs/**`, `specs/**` and Markdown anywhere else, except anything under `apps/site/`: SEO pages, landers, legal text and Markdown pages are built into the site.
  - An empty list counts as code, so everything runs.
- **`pr.yml`.**
  - A `changes` job diffs the PR (base...head). When it says docs only, `verify` and `preview` are skipped.
  - Skipped jobs count as passed for the required checks, so auto-merge still works.
  - If `changes` fails, its output is empty and everything runs. Both jobs use `!cancelled()`, so a newer push still cancels them.
  - The existing `concurrency` with `cancel-in-progress` per PR already cancels an older run on a new push.
- **`deploy.yml`.**
  - The `config` job diffs the push (`before`..`sha`). A docs-only merge skips the deploy, since nothing served changed.
  - A manual run (the rollback drill) and a push without a `before` always deploy.
  - Code changes keep verify, the smoke test and the rollback unchanged.
- **Tests:** `docs-only.test.mjs` checks:
  - docs, specs and Markdown elsewhere count as docs; code, config, workflows, `factory.json` and site Markdown don't;
  - an empty list runs everything;
  - the CLI reads git's list on stdin.

  This decision was itself merged in a docs-only PR, to check the skip on GitHub.

## D-103: Template render tests of core behaviour don't render the product's slots (2026-10-23)

- **Problem (Myna Fit, after syncing D-101).** With `planCard: lazySlot(...)` in Myna Fit's `slots.tsx`, as D-101's example suggests, the template's `pakasir-checkout-render.test.tsx` failed in the product.
  - The test rendered core's `PlanCards` with the product's real slots and looked for "Bayar Rp5.000" at once, before the lazy chunk loaded.
  - `single-consent.test.tsx` had the same weakness with `quizStep`: it clicks core's `quiz-option`, which a product's quizStep slot, lazy or not, needn't render.
  - Template tests must hold in every product (D-028, D-078).
- **Decision.**
  - Render tests that check core behaviour through core's own UI mock `../src/features/slots` as `{ slots: {} }`: the checkout method choice in one, the consent lock in the other.
  - Slots keep their own tests with mocked slot sets (`slots.test.tsx`, `slots-render`, `summary-pricing-render`, `admin-panel-render`).
  - CLAUDE.md's definition of done says so, next to the `product.config` mock rule.
- **Check.** With the template's `slots.tsx` temporarily set to a lazy `planCard` and a lazy `quizStep`:
  - before the fix, 3 tests failed (the Pakasir method choice and two consent-lock cases);
  - after it, all 10 in both files passed.
  - `slots.tsx` was then restored.

## D-104: No second verify for a tree the PR already verified; site-only changes skip the app's E2E and deploy only the site (2026-10-23)

- **Problem (Myna Fit, on Erdi's go: "ya, minta ASF kerjain nomor 1 dan 2").** GitHub Actions minutes were at 90%.
  - A code PR ran the full `verify` (about 10 minutes, mostly E2E) in `pr.yml`. Then `deploy.yml` ran the same `verify` on main for the same files.
  - A PR that only changed the site (landing copy, photos) also paid for the app's E2E and the app's deploy.
  - Auto-merge has no human review, so the tests must stay the gate.
- **Decision: scope.** `scripts/ci-scope.mjs` replaces `docs-only.mjs` (D-102) and returns one of three scopes:
  - `docs`: as D-102;
  - `site`: only `apps/site/**`, with or without docs;
  - `full`: anything else, including `packages/**` and `product.config.ts`, which the site builds from, workflows, lockfile, `factory.json`, and an empty list.
- **Decision: PRs.**
  - A `site` PR runs `pnpm verify:site` instead of `pnpm verify`: lint, the theme check, typecheck, the site's build and tests, the script tests, and the secret scan of the site bundle. No Playwright install and no E2E.
  - The app preview is still deployed for `site` PRs. The site preview's links and its funnel beacons need an app of their own, and pointing them at production would put preview visits into the production funnel. The app preview costs a build and an upload, not E2E.
- **Decision: record what was verified.**
  - After `verify` passes, `pr.yml` posts a commit status `ci/verified-tree` on the PR head, with the description `<scope>:<tree>`. The tree is that of the checked-out merge of the PR into main, i.e. exactly the files tested.
  - A fork PR's read-only token can't post it, and nothing breaks: the deploy just verifies.
- **Decision: deploy.**
  - `deploy.yml` asks GitHub for the PR merged as this commit. If its head has a `ci/verified-tree` status from `github-actions[bot]` naming this commit's tree, with scope `full` or the push's own scope, Playwright and `verify` are skipped, and `pnpm build` runs instead, because verify used to produce the app's build.
  - Anything unproven runs `verify` as before: a direct push, main moved between the PR run and the merge (another tree), a fork PR, or a manual run such as the rollback drill.
  - A `site` push skips the app steps (live version record, D1 bookmark, migrations, the Worker release and its smoke test) and releases only the site, with its smoke test and rollback.
  - The backup, migrations, release, smoke tests, both rollbacks and the incident issue are otherwise unchanged.
- **Tests and checks.**
  - `ci-scope.test.mjs` covers docs, site (with docs and site tests), full (each kind of non-site file next to a site file, and the empty list) and the CLI.
  - `pnpm verify:site` passed locally.
  - The production workflow's lookup ran against GitHub for current main: it found the merged PR's head and answered `false`, since no status existed yet.
  - This PR is the live check: its own run records the status, and its merge's production run should skip verify.

## D-105: DOKU Checkout checked against the live API; its error object is read too (2026-10-25)

- **Checked.** Myna Fit (moving off Pakasir, which closes 2026-11-25) ran the template's own `DokuProvider` from a laptop against a verified production account:
  - `POST /checkout/v1/payment` answered 200 with `response.payment.url` and `token_id`, as the code expects. A 32-character invoice was accepted (no card channel active; DOKU caps invoices at 30 when cards are on).
  - `GET /orders/v1/status/{invoice}` answered 200 with `transaction.status: "PENDING"`, which the code maps to pending.
  - Unlike Pakasir (D-095), no field differed from the docs.
- **Fixed.** Auth errors come as `{"error":{"code","message","type"}}`, not `error_messages`, so the log said "HTTP 400: -". Both are read now (a test pins the live shape).
- **SETUP_HUMAN 3b.** DOKU's sandbox is a separate account at `sandbox.doku.com/bo/sandbox-registration`; production keys are refused there. A verified product may skip it: creating a checkout moves no money. Only Client ID and Secret Key are used (the SNAP keys are not).

## D-106: Deleting the account also wipes the device (2026-10-25)

- **Problem (Myna Fit production, 2026-10-25).** Erdi deleted test accounts with Akun → Hapus akun. The server deleted everything, but the phone kept the person's data:
  - the quiz answers (health data) and their completion time;
  - `factory.afterSignIn` and `factory.firstResult`;
  - the attribution touch, and the device's A/B arm id;
  - the product's own keys (drafts, caches).

  Signing in again made a fresh account that skipped the quiz and went straight to Beranda without a plan, while the deleted person's answers stayed on the device. UU PDP: the person asked for their data to be gone.
- **Decision.** After a successful delete, `deleteAccount()` calls `wipeDevice()` (`core/device-wipe.ts`, `.web.ts`):
  1. The product's `onDeviceWipe()` (`apps/app/src/features/device-data.ts`, product-owned, new) runs first. It's for storage outside core/kv: IndexedDB, the Cache API, files. Its errors are ignored, so the wipe always happens.
  2. Every core/kv key is removed except `theme` and `locale` (display choices, no personal data), via `kvClearExcept`.
     - On the web that is the whole localStorage of the origin: core's keys, the product's, and the site's when it shares the domain (touch, marketing consent).
     - It also clears sessionStorage.
     - On native it covers the kv cache and AsyncStorage.
  3. `forgetTouch()` drops the in-memory touch, so the next visit is a new device and the deleted person's anonId isn't attached to a new account.
- **Then the person leaves.**
  - On the web, a full page load into `/sign-in`, so nothing the page holds in memory survives.
  - On native, `router.replace("/sign-in")` after refreshing `/api/me`.
- **Not changed.**
  - **Sign-out keeps the device's data.** It's usually the same person, and their drafts and quiz progress should survive.
  - **No /admin "delete a user by email"** at first. Erdi approved it on 2026-10-26; see D-110.
- **Tests (core keys only, slots mocked, D-103):**
  - after the wipe, localStorage holds only `theme` and `locale`, sessionStorage is empty, the product hook ran, `loadQuizProgress` is null, the touch is a new anonId, and the quiz renders step 1 of 5;
  - a failing product hook still leaves the device wiped.

## D-107: The marketing ask: the product's words, two equal buttons, the product's moment, measured (2026-10-25)

- **Problem (Myna Fit, from Erdi: raise the "iklan/marketing" consent rate, honestly).** The ask was entirely core's, and products could change none of it:
  - the site's `#consent-banner` and the app's `MarketingBanner` used core's words, "Privasi & iklan";
  - they showed on the very first screen, and on landers as a fixed overlay over the hook and CTA;
  - the choice was an unticked toggle plus "Simpan pilihan".
- **Decision: config.** `product.config.ts` gets `marketing.consent: { askAt, copy }`. The default is `first_visit` with core's words, which is today's ask.
  - `copy` holds the product's words per language (`id`, `en`), as `{ title, body, allow, deny }` with lengths checked. They replace core's on the app's banner and, in the default language, on the site's.
  - Core keeps the rules: nothing reaches Meta before "Izinkan", no choice = no, and Akun → Privasi changes it later (D-034).
- **Decision: two equal buttons.** "Tidak, terima kasih" and "Izinkan" (core's defaults) have the same variant, size and weight, on the app and on the site. Declining is one tap, nothing is pre-selected, and there's no toggle or save button any more. The Akun toggle stays.
- **Decision: `askAt`.**
  - `first_visit`: as today, on the site and on the app's first screen.
  - `after_first_result`: the app asks right after the product's first real result. `reportFirstResult` records it in core/kv, now on native too, and wakes the banner. The site and landers show no banner.
  - `after_signup`: the app asks once signed in, and the choice goes to the account at once. The site shows no banner.
- **Attribution and D-034 (Myna Fit's question).**
  - Before a choice, the device keeps its first touch first-party, as since D-033: a random anonId, UTM tags, `fbclid` and the first-visit time, in its own storage. They're attached to the account at sign-up and copied onto payments.
  - None of it goes to Meta without "Izinkan": no Pixel loads, and no CAPI event is sent. Checkout saves the CAPI context (`payment_tracking`) only when the buyer has consented by then.
  - So asking later still attributes. A buyer who allows before paying gets a Purchase with `fbc` built from the stored `fbclid`, and CAPI Purchase is sent once granted.
  - A purchase made before the choice sends nothing to Meta, and a later "Izinkan" doesn't send it retroactively.
  - Keeping `fbclid` first-party before the choice isn't new: D-033 already did it. But asking later stretches that window. This reading is not legal advice; Erdi's legal team should confirm it together with the product's wording.
  - **Approved.** Erdi's lawyer said "fine" (2026-10-25) to Myna Fit's proposed wording and to asking after the first result, including keeping UTM tags and `fbclid` first-party before the choice. Erdi approved both (2026-10-26, confirmed in the factory chat).
- **Decision: measuring it.** New first-party funnel events: `consent_shown` (once per device), `consent_granted`, `consent_denied`.
  - The site sends them by beacon and the app with `track`. They go to D1, never to Meta, and carry the device's campaign and A/B arm (D-094).
  - `/admin` shows a card: devices asked, allowed (with the rate), declined, and no choice yet (asked and never answered). It's shown overall and per arm, within the date range and campaign filter. A device's latest choice counts (`computeConsent`).
- **Tests:**
  - app banner: equal buttons and no checkbox; core's words or the product's; one tap to decline; `consent_shown` once; `after_first_result` hidden until the first result, then shown; `after_signup` hidden for a visitor and shown once signed in; no banner after a choice;
  - core: the counts, including a changed mind and a choice without a recorded ask;
  - config: defaults and validation;
  - API: the events are accepted, and the counts are correct overall and per arm.

## D-108: The site upload retries; the incident issue says when only the site failed (2026-10-25)

- **Problem.** The production run for D-107 (#111) deployed the app, and its smoke test passed. Then "Deploy the site" failed on Cloudflare's assets-upload API, which answered "An unknown error has occurred [code: 10013]". This came from Cloudflare, not from the code, which had built and passed in the PR.
  - The site kept its previous version.
  - Incident #112 said "Nothing new went live", which was wrong: the new app was live.
- **Decision: retry the site upload.** It's static assets, so a retry can't leave a half-state: 3 attempts, 20 s apart, then fail as before. The site smoke test and rollback are unchanged. The app's release isn't retried; its smoke test and rollback cover it.
- **Decision: say what happened.** When the app deployed and passed its smoke test but the site failed, the incident issue says so, and names the site step's outcome.
- **The fix forward.** This PR's merge runs the production workflow again with the retry, so the site gets D-107's two-button banner. Incident #112 is closed once that run passes. The failed run wasn't re-run unchanged (CLAUDE.md).

## D-109: A product can turn off the "Bayar sekali · tanpa perpanjangan otomatis" line (2026-10-26)

- **Problem (Myna Fit, from Erdi: "HAPUS AJA dari semua halaman. ga semua harus diexplain. manusia juga tau paketnya berapa lama").** The line came from template-owned code in two places:
  - the site, under the plans (D-099), which `build.test.ts` required exactly once;
  - the app, as /pricing's subtitle (D-098);
  - ad landers (`/l/<slug>`), as "tanpa tagihan otomatis" in the line under the CTA.
- **Decision.** `payments.showTerms`, default `true` (today's look).
  - With `false`, the site renders no `plan-terms` line, landers drop "tanpa tagihan otomatis", and /harga drops its intro sentence ("Bayar sekali di muka. Tidak ada tagihan otomatis. …").
  - Landers now list the payment methods from config (`methodChips`) instead of a fixed "QRIS, e-wallet, virtual account", which was wrong for a provider without e-wallets.
  - The app's /pricing shows no subtitle, and the `pricingIntro` slot gets an empty `subtitle`.
  - The FAQ ("Apakah langganan diperpanjang otomatis?"), the terms of service and /harga's meta description still say it, for the visitors who look.
- **Tests:**
  - the site build test expects the line once when on and never when off. It was run on a build with `showTerms: false` (0 lines, 13 passed), and the template's config was then restored;
  - app render: with `showTerms` false, the slot gets an empty subtitle and the default view has none.
- **Follow-up (Myna Fit, after syncing e9767c4 with `showTerms: false`).** Two of these tests assumed the template's own setup, against D-078, and failed in the product:
  - The lander test read `l/contoh`, which Myna Fit doesn't have. It now checks every lander the product ships, and nothing when there are none.
  - The /pricing footer test expected the subtitle. It now expects it only when `showTerms` is on.
  - The /harga intro is checked only when the switch is off, since a product may reword its own page.
  - Both now pass with `showTerms: false` and a lander under another name, which was simulated in the template and then restored.

## D-110: An admin can delete a user's account by email (2026-10-26)

- **Problem.** People ask for their data to be deleted by email (UU PDP), and test accounts pile up.
  - Until now only the person could delete their account, in Akun → Hapus akun.
  - Erdi asked for an /admin way, Myna Fit's ask from D-106, and approved it on 2026-10-26.
- **Decision.**
  - `POST /api/admin/delete-user` `{ email, confirm }` sits behind core's `requireAdmin`.
  - It runs the same erasure as the user's own delete, `eraseAccount()` (`apps/api/src/core/erase-account.ts`), which both routes now share:
    1. the product's `deleteProductData`;
    2. the uploaded files;
    3. core's rows, the account and its sessions.

    The deleted person's sessions stop working at once.
  - **Safeguards:**
    - the email must be typed twice; whitespace and capitals are ignored, but anything else must match;
    - an unknown email answers 404;
    - an admin can't delete their own account here (they use Akun), nor another admin's (`admin.emails` ∪ `ADMIN_EMAILS`);
    - Workers logs record who deleted whom by opaque user ids, never the email.
  - **/admin** has a "Hapus akun pengguna" card: the email, the email again, and one destructive button, disabled until the two match. It says the deletion is permanent.
  - **The device.** The deleted person's own device isn't wiped (D-106 runs on that device only). Its next request finds no session, and any leftover data there belongs to no account.
- **Tests:**
  - API: 401 signed out, 403 for a member; the account, its access and its sessions gone, with an old session cookie now signed out; 400 for a mismatched confirmation, 404 for an unknown email, 409 for the admin's own account and for a second admin;
  - app: the button stays disabled until both emails match, then sends both.
  - E2E (`admin.spec.ts`): the admin deletes the member the test created, and a later grant to that email finds no user. The delete form has its own field label, "Email akun yang dihapus", so it's never confused with the grant form's.

## D-111: A center action in the bottom bar; Admin can live in Akun (2026-10-26)

- **Problem (Myna Fit, approved by Erdi: "ok gas semua").** Myna Fit wants a raised round camera button in the middle of the bar: Beranda · Nutrisi · 📷 · Gym · Profil. MyFitnessPal, Lose It, MacroFactor, Cronometer, Numify and Cal AI all put a center "+" there.
  - A route tab can't do it. On the web a file picker must open inside the tap's own handler, and navigation loses the user activation (Myna Fit's P-022 picker gate).
  - `tabProblems` caps product tabs at 4 and refuses a query in a path.
  - With 4 tabs plus the center button, an admin's extra "Admin" tab crowds the bar.
- **Decision: `slots.centerAction`** (`{ placement, colors }`), the product's own component.
  - `BottomNav` renders it in the middle, with the tabs split around it by `splitForCenter`: the larger half on the left, so 4 tabs go 2 · center · 2.
  - `TopNav` (wide web) renders it after the links with `placement: "top"`, so the product can draw a compact button there.
  - It handles its own press and supplies its own `role="button"` and label. It isn't a tab and doesn't count toward `MAX_TABS`.
  - Without the slot nothing changes.
- **Decision: `nav.adminTab`** in `product.config.ts`, default `true` (today: admins get an Admin tab).
  - With `false`, `navTabs` adds no Admin tab, and Akun shows admins an "Admin" button under sign-out, which opens `/admin`.
  - The API's admin allowlist is unchanged.
- **Tests:**
  - `splitForCenter` (4, 5, 1, 0 tabs); `navTabs` with `adminTab` false;
  - bottom bar: order home · nutrition · center · gym · account, 4 tabs, the action not a tab, `placement` "bottom"; top bar: after the links, "top";
  - Akun: the Admin row for an admin only, opening `/admin`.
- **Follow-up (Myna Fit, after syncing 5e08e5d with `adminTab: false`).**
  - `nav-render.test.tsx` expected an Admin tab from the product's real config, against D-078. It now mocks `nav.adminTab: true` for that check.
  - `admin.spec.ts` (E2E) opens /admin through the tab or, with the tab off, through Akun's "Admin" row.
  - With the template set to `adminTab: false` temporarily, all 83 app tests and the admin E2E passed. They passed again with the setting restored.
  - The slot's JSDoc now says to import native-only modules (expo-router, expo-image-picker, expo-haptics) inside a `centerAction` component, not at the top of the file, since template tests import `features/slots` unmocked.

## D-112: Owner alerts on Telegram: purchases, renewals, refunds, rejected webhooks, a daily summary (2026-10-31)

- **Problem (Myna Fit, from Erdi).** Erdi wants a ping on his phone when someone pays. Only the buyer got a receipt; the owner got nothing.
- **Decision: config.** `notifications.telegram` in `product.config.ts` (default `null`, off):
  - `events`: any of `purchase`, `renewal`, `refund`, `webhook_rejected`; the default is the first three;
  - `email`: `masked` (`er***@gmail.com`, the default) or `omit`;
  - `dailySummaryHourWib`: a Jakarta hour for yesterday's numbers, or `null`.
  - The bot token and chat id are Worker secrets, `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`, documented in `.dev.vars.example` and SETUP_HUMAN step 14 (BotFather, `getUpdates` for the chat id, `pbpaste` lines).
  - Without either secret nothing is sent. Local dev and tests never send.
- **Decision: where alerts come from.** They're server-side only, from the places that change access, never from a browser:
  - **Purchase and renewal:** from `afterPaymentSettled`, after the provider confirmed and only for the caller that granted access (D-092), so a webhook and poll race pings once. The message has the plan, amount, provider, the ad source and campaign, the masked email (or none) and the payment id.
  - **Refund:** from `/admin`'s refund.
  - **Rejected webhooks:** from the webhook route on a bad signature, at most once per 10 minutes per isolate, so a flood of forged calls can't flood the phone.
  - **Daily summary:** from the 30-minute cron, on the first tick of the chosen Jakarta hour. It covers yesterday's purchases, renewals, revenue, refunds, and quiz starts → first results, all from first-party funnel events.
- **Never in the way.**
  - `sendTelegram` (`@factory/core/notify`) posts plain text to the Bot API's `sendMessage` (`chat_id`, `text` up to 4096 characters, link previews off; core.telegram.org/bots/api, read 2026-10-31).
  - It never throws and gives up after 3 s.
  - Payment alerts go through the webhook's `waitUntil`, so a Telegram outage neither fails nor slows a webhook.
- **Not done.** The production deploy's rollback and incident aren't sent to Telegram: GitHub already notifies the repo owner of a new incident issue. It can be added to `deploy.yml` later with the same bot.
- **Tests:**
  - core: `maskEmail`; the message texts (masked email, `omit`, no campaign); the request shape (URL, `chat_id`, text, previews off); `false` on an HTTP error, a thrown fetch or Telegram's `ok: false`; the summary hour; yesterday's day; the summary counts from D1;
  - API, with mocked config: a confirmed purchase pings once with a masked email; no secrets or no config pings nothing; a rejected webhook pings once in 10 minutes; the cron sends the summary at the hour only.

## D-113: /admin opens on a monitoring dashboard (2026-10-31)

- **Problem (Myna Fit, from Erdi: "gas", to monitor the business from /admin).** /admin felt rigid: static totals, lists and tables, with no trend, no per-day view and nothing live.
- **Decision: a dashboard at the top of /admin** (`core/admin/dashboard.tsx`), with the existing details and tools below it: unit economics, funnel, consent, CAC calculator, spend, grants, deletion, payments, webhooks, and the product's `adminPanel`. It uses first-party data only (funnel events, payments, entitlements, ad spend), so there's no tracker and no consent dependency (D-033, D-034).
  - **Range:** today, 7 days or 30 days, in whole Jakarta days with today included (`rangeWindow`).
  - **KPI cards:** each shows ▲/▼ % against the previous equal period (`trend`; none when there was nothing before):
    - net revenue (purchases + renewals − refunds);
    - new buyers;
    - renewals;
    - visitors (distinct `lp_view` devices);
    - visit → purchase;
    - active subscribers (users with a running paid entitlement).

    The cards are one column at 375 px, two from `sm`, three from `lg`.
  - **Revenue per day and visitors per day:** bars made of plain Views, so they work on native with no chart library. Each chart's numbers are in its accessibility label.
  - **Traffic sources:** each utm_source / utm_campaign, or "Langsung (tanpa UTM)", with visitors, first results, buyers and revenue. CAC and ROAS are shown where ad spend exists for the campaign. The table sorts by revenue, buyers, visitors or ROAS.
  - **Latest activity:** the newest payments (any status, the plan, the amount) and sign-ups, newest first, refreshed every 30 s while /admin is open. Emails are masked (`er***@gmail.com`, the same `maskEmail` as D-112).
- **The funnel** (D-038) keeps its campaign and A/B arm filters (D-094). It now also marks its biggest drop (`biggestDrop`), the step losing the most visitors relative to the one before, even when every step meets its benchmark. The consent card (D-107) stays.
- **API:** `GET /api/admin/dashboard?range=today|7d|30d` and `GET /api/admin/feed`, behind `requireAdmin`. The dashboard reads funnel events once for the range and the period before, through the `(event, created_at)` index.
- **New expand-only migration** `20261031040128_admin_dashboard_indexes`, so the feed and the active count don't scan whole tables:
  - `payments(created_at)` for the feed;
  - `entitlements(source, expires_at)` for active subscribers.
- **Found on the way:** `POST /api/events` accepts up to 20 events, but D1 binds at most 100 variables per statement, and a funnel event row has 11 columns. A batch of 10 or more would have failed with "too many SQL variables". Browsers send one event at a time, so it hadn't happened. `recordClientEvents` now inserts 9 rows per statement (`FUNNEL_ROWS_PER_INSERT`), and a test stores a full batch of 20.
- **Tests:**
  - core: whole Jakarta days and the previous period; `trend`, including nothing before; `biggestDrop`;
  - API (D1): KPIs, trends, the per-day series, and sources with CAC and ROAS on seeded events; an empty range (zeros, no invented trend, no sources); a feed with masked emails, newest first; the routes refuse members and a bad range;
  - app render: ▲ and ▼, the bars, sorting by visitors, and feed items; with no data, the "no data" text for sources and the feed.

## D-114: The owner's bot answers read-only commands (2026-10-31)

- **Problem (Myna Fit, from Erdi).** The D-112 bot only talked. Erdi wants to ask it for numbers from his phone.
- **Decision: config and secrets.** `notifications.telegram.commands` (default `false`) and a third Worker secret, `TELEGRAM_WEBHOOK_SECRET`.
  - The secret is random, 1–256 characters of `A-Z a-z 0-9 _ -`, Telegram's own limits for `secret_token` (core.telegram.org/bots/api, read 2026-10-31).
  - Without all three secrets and the switch, `POST /api/telegram/webhook` answers 404, as if it weren't there.
- **Decision: the webhook.**
  - Telegram sends our secret in `X-Telegram-Bot-Api-Secret-Token`. It's compared in constant time, and anything else gets 401.
  - **Only the owner's chat gets answers.** An update from any other chat, or plain text, gets 200 with an empty body: no reply, nothing that shows the bot answers anyone.
  - The owner's answer rides in the webhook response as a `sendMessage` call (the Bot API allows this), so a reply costs no second request.
- **Decision: the commands.** They're read-only, from the D-113 queries, in Indonesian:
  - `/hari_ini`, `/minggu`, `/bulan`: the dashboard's KPIs with ▲/▼ against the previous period;
  - `/funnel`: 7 days, each step's visitors and rate, and the biggest drop;
  - `/sumber`: the top 5 sources and campaigns over 7 days;
  - `/terakhir`: the last 5 payments in Jakarta time, emails masked;
  - `/bantuan`, and any unknown command: the list.

  None can grant, refund or delete.
- **Decision: connecting without curl.** /admin's "Bot Telegram" card (shown with `commands` on) calls `POST /api/admin/telegram/connect`. That runs `setWebhook` (this Worker's URL, the secret, `allowed_updates: ["message"]`, pending updates dropped), then `setMyCommands` scoped to the owner's chat, so only he sees the menu.
  - The token never leaves the Worker. Erdi doesn't run a curl with it, and it never appears in chat.
  - A missing secret is named (by name only); a Telegram refusal shows Telegram's reason.
  - SETUP_HUMAN §14b covers making and saving the webhook secret, the config, and the button.
- **Tests:**
  - core: `parseCommand` (`/x`, `/x@Bot words`, plain text); the commands meet Telegram's limits; the texts (▲/▼, the biggest drop, Jakarta times, masked emails, empty states); `sameSecret`;
  - API, with mocked config: 404 without the secrets; 401 for a wrong or missing secret; another chat or plain text gets 200 with an empty body; the owner gets every command as a `sendMessage` to his chat; `/terakhir` never shows a full email; connect names the missing secrets, then sets the webhook (URL, secret, updates) and the chat-scoped menu.

## D-115: The app's security headers come from `product.config.ts` `app` (2026-11-01)

- **Problem (cektelur).** An offline PWA that grades eggs from the rear camera with onnxruntime-web in a Web Worker, plus a service worker that caches the model. The static `apps/app/public/_headers` blocked all three: `Permissions-Policy: camera=()` stops `getUserMedia`, a `script-src` without `'wasm-unsafe-eval'` stops WebAssembly from compiling, and no `worker-src` means it falls back to `script-src 'self'`, which refuses `blob:` workers. Products may not edit that file.
- **Decision: config.** `app: { permissions: { camera, microphone }, wasm }`, all `false` by default.
  - `permissions.camera` / `.microphone`: `camera=(self)` / `microphone=(self)` instead of `()`. Only the app's own origin, never embeds. Geolocation and payment stay `()`.
  - `wasm`: `'wasm-unsafe-eval'` in `script-src` and `worker-src 'self' blob:`. `'wasm-unsafe-eval'` allows WebAssembly compile and instantiate only, not JS `eval` (MDN, `script-src`, read 2026-11-01); `'unsafe-eval'` is never added. One switch covers both because WebAssembly products run their models in workers.
  - The rest of the CSP and every other header stay byte-for-byte the same.
- **Decision: generated.** `pnpm theme` (`scripts/gen-theme.mjs` `renderAppHeaders`) writes `apps/app/public/_headers`, with its explanatory comments, and `--check` (in `pnpm verify`) fails when it's stale. With everything off it's the old file plus a "GENERATED" line. `docs/TEMPLATE_SYNC.md` lists it under "Regenerate".
- **Tests:** config defaults and partial objects; headers per option (off = old values, camera only, both, wasm leaves the rest of the CSP identical and never `'unsafe-eval'`); the checked-in file matches the repo's config; the e2e security test also checks the Permissions-Policy header.

## D-116: Plan tiers, bonus months and a founder price (2026-11-01)

- **Problem (cektelur).** Two tiers of plans ("peternak", "juragan"), launch plans that add free months, and a lower price for the first buyers. Plans had only `months` and `priceIdr`, and products may not touch billing.
- **Decision: config.**
  - Per plan, all optional: `tier` (an id, `^[a-z][a-z0-9-]{0,30}$`), `bonusMonths` (int 0–24, default 0), `founder: { priceIdr, limit }` (`priceIdr` lower than the plan's, `limit` 1–100000).
  - Product level: `pricing: { founderPrice: false, tiers: {} }`. `founderPrice` is the switch, off by default, so a plan's `founder` does nothing until it's on. `tiers` maps each tier id to its heading ("Juragan"), in display order; `defineProduct` fails when a plan names a tier without a label. No tiers = one flat list, exactly as before.
- **Decision: billing.**
  - Access lasts `months + bonusMonths` (`grantMonths`, used by `settlePayment`). /admin's economics uses the same length for when a renewal is due.
  - The amount is decided only in `startCheckout`: `currentPrice` charges `founder.priceIdr` while fewer than `limit` payments for that plan were **paid** at exactly that amount, else `priceIdr`. The browser never sends a price; the provider and the payment row get the server's amount.
  - Pending checkouts don't hold a slot. Checkouts started while the last slot is open may all get it, so a few more than `limit` can pay the founder price; nobody is charged more than offered. The alternative, reserving slots on pending payments, would let abandoned checkouts block real buyers for an hour.
  - Webhook verification, the provider's status confirmation and `requireAccess` are unchanged.
- **Decision: what buyers see.**
  - `GET /api/pricing` (public, `no-store`): each plan's price now and, while it lasts, `founder: { priceIdr, left }`. The app's /pricing asks only when `founderPrice` is on, shows the founder price with the normal one struck through and "Harga founder · N slot tersisa", and falls back to normal prices if the call fails (checkout decides anyway).
  - "+ bonus N bulan" under the price; tier headings above each group; a saving compares plans within the same tier only (`comparedPlan`, `planGroups`, `bonusLine` in `@factory/core/pricing`).
  - App strings: `pricing.bonus`, `pricing.founder`, `pricing.founderLeft`, `pricing.normalPrice` (id + en). The planCard slot gets optional `bonus`, `founder`, `normalPrice`, and `plan.bonusMonths` / `plan.tier`.
  - The site's /harga (static, Indonesian like the rest of its copy) shows the same, with "Harga founder untuk N pembeli pertama" instead of a live count: turn `founderPrice` off when the slots are gone.
- **Tests:** schema (defaults, bonus bounds, founder price below the normal one, tier labels); grant length with and without a bonus; founder off, on, a pending checkout not counting, the limit reached, normal-price payments not counted (real D1); the API with a mocked config (`/api/pricing`, a client amount ignored, the slot used, then the normal price); grouping, same-tier savings and the bonus line; the app's plan cards; the site build per config.

## D-117: Organic site visits count as visitors (2026-11-01)

- **Problem (Myna Fit, asked by Erdi on 2026-11-01).** "Pengunjung" in /admin and in the bot was the distinct devices with `lp_view`, which only ad landers (`/l/<slug>`) send.
  - The home page and every other site page sent `site_view` to OpenPanel only. It wasn't a client funnel event, so it was never stored first-party.
  - Organic traffic, e.g. an Instagram or TikTok bio link to the home page, showed 0 visitors in /admin and in `/hari_ini`, `/minggu` and `/bulan`, while OpenPanel saw real visitors.
  - The funnel's first step undercounted too, so `cta_tap` and conversion had no organic denominator.
- **Decision.**
  - **`site_view` is a funnel event the browser may send** (`FUNNEL_EVENTS`, `CLIENT_FUNNEL_EVENTS`).
  - **The site sends it on every page that isn't an ad lander.** That includes /harga, whose page event is `pricing_view`, so the site sends a first-party `site_view` beside it. Landers keep `lp_view`.
  - **It maps to no Meta event,** so nothing new reaches the Pixel, before or after "Izinkan" (D-034, D-107). It carries the device's UTM tags, so `utm_source=instagram&utm_campaign=bio` shows as its own row in the sources table.
  - **Visitors** = distinct devices over `lp_view` ∪ `site_view` (`VISIT_EVENTS`). A device that saw both the home page and a lander counts once. This applies to the KPI, visitors per day and the sources table, and so to the Telegram commands that read them (D-114).
  - **The funnel's first step** counts a visit of either kind: `loadEconomics` reads `site_view` as that step. It's now labelled "Kunjungan (situs atau lander)", in the app and in `/funnel`.
  - **No migration:** the query already filters by event through the `(event, created_at)` index.
- **Organic vs ads.** The sources table already splits them by UTM: the bio link's `instagram / bio` against an ad's campaign. To compare with Meta's link clicks, filter /admin by the ad's campaign (`/funnel-diagnose` says so now).
- **Not counted:** app screens (the app sends no `site_view`). Nothing changes before this deploy: older days have no `site_view`, so their visitor counts stay lander-only.
- **Tests:**
  - core: `site_view` is a client funnel event, standard exactly once, and no Meta event; the old assertion that it wasn't first-party became money events only;
  - API: the beacon stores `site_view` with its UTM; the dashboard counts home and lander views as distinct devices (3, one device with both counted once), per day and per source; the funnel's first step counts both, so `cta_tap` gets a 50% rate.

## D-118: AI fallback on a rejected request, the provider's reason kept (2026-11-01)

- **Problem (Myna Fit, first organic day, asked by Agent Fit with Erdi's OK).** About half the first photo scans failed: 15 × `502 scan_failed` against 12 successes, all from Instagram's in-app browser on Android and iOS.
  - Gemini answered 4xx, which maps to `bad_request`. `withFallback` (D-091) fell back only on `unavailable`, `quota` and `rate_limited`, so the configured fallback (OpenRouter) was never tried and the visitor saw an error 2–5 times.
  - `ai_usage` kept only `error`. Gemini's own message was in `result.detail` but never stored or logged, so the cause was unknown.
- **Decision: fall back on `bad_request` too** (`FALLBACK_ON`), for every request, not only image ones.
  - A 4xx means this provider refused the input or the call (an image it won't read, a setting it doesn't support, a revoked key), not that the content is unusable. Another provider can answer, and a user-facing error is worse than the fallback's cost (for Myna Fit about Rp45 against Rp13 per scan, accepted by Erdi).
  - Still never on `bad_output` or `refused`: those are about the content (D-091).
  - The price of a misconfigured primary is now higher cost instead of errors. It stays visible: every fallback row names the primary and its reason (below), and Workers logs warn.
- **Decision: keep the reason.**
  - `fallbackFrom` carries the primary's `detail` too.
  - `ai_usage` gets two nullable columns (expand-only migration `20261101144018_ai_usage_detail`): `detail`, the failure's reason (plus `primary <error>: <reason>` when a fallback answered), cut to 300 characters by `detailOf`; and `fallback_from`, the primary's model.
  - `runAi` `console.warn`s failed and fallen-back calls with the feature, model and reason. No user id in the log line.
  - The reason is the provider's error code and message (already cut to 200 characters by each provider), never the request's text or image. It is part of the account's AI log, so export and deletion cover it as before.
- **Not the image type.** Uploads already reach the provider with the type sniffed from their bytes (`readImageUpload`, never the client's claim), so a wrong `mime_type` isn't the cause. The kept reason will name the real one.
- **Tests:**
  - core: the fallback answers `bad_request` and carries the primary's reason; `detailOf` for a fallback, both failing, a long reason and a success;
  - API (real D1): a Gemini 400 falls back to OpenRouter, and `ai_usage` stores `fallback_from` and the reason for 503 and 400.

## D-119: Phase 10 starts: Expo SDK 58, native config from product.config.ts (2026-11-04)

- **Context.** Erdi accepted the Phase 10 plan (`docs/PHASE_10_PLAN.md`) on 2026-11-04, with Myna Fit as the first native product.
  - Decisions: Android and iOS together; Play and Apple organization accounts under PT Myna Bio Teknologi (Erdi creates them); RevenueCat for iOS IAP; Google sign-in on native, hence Sign in with Apple; push later.
  - Research (sources in the plan, read 2026-11-04):
    - Strava's API Policy §5.3 bans Strava data in "operation of any AI Application".
    - Samsung writes no HRV or resting HR to Health Connect.
    - iOS guideline 3.1.3(b) wants web-bought plans also sold as IAP.
    - Google Play allows consumption-only apps.
- **A1: Expo SDK 58** (RN 0.88, React 19.3). Versions are the SDK's, except where its expected patch is younger than 14 days (D-002 rule, pnpm `minimumReleaseAge`):
  - `react-native` 0.88.0 (0.88.1 expected), `react-native-safe-area-context` 5.10.1 (~5.11.1), `react-native-screens` 4.30.0 (~4.30.1), `expo-status-bar` 58.0.3 (~58.0.4), `expo` 58.0.16 (~58.0.23).
  - Bump these at the next dependency round, once they're 14 days old. The web export and the Android and iOS JS bundles build.
  - `tsconfig` extends `expo/tsconfig.base.json`: SDK 58's `exports` no longer map the extensionless path, which vitest's transformer needs.
  - SDK 58's expo-router turns `asyncRoutes` on for web by default. It stays off, as before (D-013): set explicitly in the plugin options. The web entry is now 1.4 MB.
- **A2: native config.** `product.config.ts` gets a `native` block:
  - `androidPackage`, `iosBundleId` (reverse-domain, null = no native build yet);
  - `easProjectId` (public);
  - `version`;
  - iOS `permissions` texts for camera and photos (null = never asked);
  - `stores` URLs.
  - `apps/app/native-config.ts` (`expoConfig`, pure and tested) builds the Expo config from it. `app.config.ts` only passes the product's config in.
  - Fields: `runtimeVersion` = fingerprint; light-only UI when `brand.darkMode` is false; the icon from `pwa.icon`, with the Android adaptive icon from `pwa.maskableIcon` on the light background colour; `ios.config.usesNonExemptEncryption: false`.
  - `apps/app/eas.json`:
    - profiles `development` (dev client, internal), `preview` (internal APK) and `production`;
    - remote build numbers, auto-increment;
    - Node and pnpm pinned as in the repo;
    - `submit.production.android` goes to the **internal** track as a draft. A store release stays a human click (CI uploads, the human releases).
  - Native API base: `EXPO_PUBLIC_API_URL`, else `https://<domain.app>`, so a store build needs no per-build setting.
- **Not yet** (next steps in the plan):
  - `expo-dev-client` and a dev build, which need Erdi's Expo account;
  - native sign-in (`@better-auth/expo`) and the web→app hand-off, which need a device to test on;
  - Sign in with Apple, RevenueCat and CI builds, which need the store accounts.
- **Tests:** `expoConfig` without and with native ids (store ids, permission texts only when set, the EAS project, router options); the schema's reverse-domain check and defaults; all app tests on SDK 58.

## D-120: Native sign-in, the web→app hand-off code, app links, RevenueCat purchases (2026-11-04)

- **Context.** Phase 10 A3, A4 and B2's server side (`docs/PHASE_10_PLAN.md`), built before any store account or device exists. Everything is **off until configured**, so web behaviour and production are unchanged.
- **Native sign-in.**
  - `@better-auth/expo` 1.7.6, the same version as `better-auth` (D-002), on the server and in the app, plus `expo-secure-store` 58.0.2, `expo-network` 58.0.3 and `expo-web-browser` 58.0.6 (SDK 58's versions).
  - Server: the `expo()` plugin. `trustedOrigins` gains the app scheme (`<slug without dashes>://`) only once `native.androidPackage` or `iosBundleId` is set, never `exp://`.
  - Google's `clientId` becomes an array: the web client, then `GOOGLE_NATIVE_CLIENT_IDS` (comma-separated public ids, optional). The array only widens ID-token audiences.
  - App: `auth/client.ts` (native: `expoClient` with SecureStore) and `auth/client.web.ts` (web, unchanged). `sessionHeaders()` lives in `auth/session-headers.ts` / `.web.ts`; the web one imports nothing, so better-auth stays out of the first web bundle (D-059; a first version imported it through `auth/client` and grew the entry from 1.40 to 1.52 MB). On native the RPC client sends the stored cookie as a header with `credentials: "omit"` (Better Auth's Expo guide); on web it is unchanged.
  - The sign-in screen already leads with the email code (D-079), which works natively as is.
  - The native Google button (ID token) and Sign in with Apple come with the dev build (B1). Both need Erdi's client ids and keys.
- **Hand-off code** (`apps/api/src/core/app-handoff.ts`, a Better Auth plugin, so its session cookie is Better Auth's own and the Expo client stores it):
  - `POST /api/auth/app-handoff/create` (signed in): 8 characters from 31 with no look-alikes. Stored hashed (SHA-256) in the verification table for 10 minutes, one open code per account.
  - `POST /api/auth/app-handoff/redeem` (the app): single use, deleted before anything else. Creates a **new** session; the web cookie is never copied.
  - Rate limits per IP: 5 redeems and 10 creates a minute.
  - Web: Akun's "Lanjut di aplikasi" card (store buttons, "Tampilkan kode") shows only once `native.stores` has a URL.
  - Native: "Punya kode dari web?" on sign-in, and the `/app/masuk?c=<code>` route, which fills in the code. On the web that route redirects to Akun.
  - Events: `app_store_clicked {store}`, `app_signed_in {method: "handoff"}`.
- **App Links / universal links.**
  - Config: `native.androidCertSha256` (Play's app-signing and EAS's upload certificate, public) and `native.iosTeamId`.
  - `pnpm theme` writes `public/.well-known/assetlinks.json` and `apple-app-site-association` for `/app/*` only when the ids exist, removes them otherwise, and serves the Apple file as `application/json` via `_headers`.
  - `app.config` gets the matching `intentFilters` (autoVerify) and `associatedDomains` for `domain.app`.
- **RevenueCat → entitlements** (`@factory/core/billing/revenuecat`, route `POST /api/webhooks-store/revenuecat`).
  - It isn't under `/api/webhooks/:provider`: that route belongs to the web payment provider.
  - Off (404) until `REVENUECAT_WEBHOOK_AUTH` and `REVENUECAT_API_KEY` are both set. A wrong `Authorization` header is 401 and pings the owner (throttled), as for payment webhooks.
  - **Never on the webhook alone:** for `NON_RENEWING_PURCHASE` (and `INITIAL_PURCHASE`), the server reads RevenueCat's customer record (`GET /v1/subscribers/{id}`) and grants only if the purchase is in `non_subscriptions[product]`.
    - It matches on `store_transaction_id`, or, when that field is absent, on the same store and a purchase time within 2 minutes.
    - ⚠ RevenueCat's docs don't show whether non-subscription items carry `store_transaction_id`; check with the first sandbox purchase.
    - A failed lookup releases the event key and answers 503, so RevenueCat retries (5 times over ~80 minutes).
  - A purchase becomes a `payments` row (provider `revenuecat`, provider_ref = the store transaction, amount = the IDR price, else 0) settled through `settlePayment`.
    - The entitlement source is `app_store` or `play_store` (`grantFromPayment` gained `source`); months and stacking are the same as for DOKU.
    - It goes through `afterPaymentSettled`: purchase/renewal event, Telegram, CAPI with consent, receipt.
  - Idempotent per RevenueCat event id (`webhook_events`) and per store transaction (payments' unique provider ref).
  - `CANCELLATION` with `cancel_reason: CUSTOMER_SUPPORT` (a store refund) marks the payment refunded and ends access, as /admin's refund does.
  - Users: the app will `Purchases.logIn(<our user id>)`, so `app_user_id` / aliases are our ids; RevenueCat's anonymous ids are ignored.
  - Sandbox purchases are granted in production too, as RevenueCat advises (App Review buys in sandbox).
  - Config `native.iap`: store product id → plan id, checked against `plans`. With any IAP product, the privacy policy names Apple/Google and RevenueCat (`storeProcessorLine`).
- **Dependencies:** pnpm overrides pin `expo-router` 58.0.24, `@expo/ui` 58.0.21 and `react`/`react-dom` 19.3.0. `apps/api` gets Expo as an auto-installed peer of `@better-auth/expo`; without the pins it pulled SDK 57's router and React 19.2.
- **Not tested on a device:** there's no dev build yet (no Expo account, no Xcode or Android SDK on this Mac). The first dev build must check:
  - sign-in by code;
  - the hand-off code;
  - an App Link opening `/app/masuk`;
  - the stored session surviving a restart.
- **Tests:**
  - API (real D1): the hand-off code (new session, same account, single use, replaced by a new code, loose typing, refused without a session); native origins only with native ids;
  - RevenueCat (real D1): grant with source `app_store` for the plan, replays by event and by transaction, refund, not in RevenueCat's record, lookup down then retried, unknown product, store, account and type, the route off without secrets; helpers;
  - app: the Akun card hidden without stores, store buttons and code; code typing;
  - gen-theme: link files only with ids, their exact JSON, the Apple content type; the template ships none;
  - site: the store processor line only with IAP;
  - config: `native.iap` must map to plans.


## D-121: Sign-in offers the real browser inside Instagram, Facebook, Threads and TikTok (2026-11-04)

- **Context.** Myna Fit's funnel leaks at sign-in for paid-social visitors. They take the quiz and the first result inside the app's own browser; the magic link then opens in another browser with an empty localStorage (no quiz progress, no `afterSignIn`) and a different anonId (anonymous scans and consents unclaimed, fbc loses the click time). The 6-digit code (D-079) fixes it, but people miss it. Erdi decided on a popup with "Buka di browser". It must be core: the state is core's (quiz storage, touch), and the `signInHeader` slot is display-only (D-086).
- **What.** On sign-in's email stage, before an email is sent, an in-app browser (user agent: `Barcelona` = Threads, `Instagram`, `FBAN/FBAV/FB_IAB`, `musical_ly`/`BytedanceWebview`/`trill`/`TikTok`) gets a dialog: "Buka di browser", and "Tetap di sini — pakai kode 6 digit" (just "Tetap di sini" without `auth.emailCode`). Config `auth.inAppEscape`, **on by default**: it changes nothing outside those browsers.
- **Opening** happens only on the tap, never automatically on load (in-app browsers block scripted jumps to other apps, and an unasked jump is hostile). The schemes are undocumented community findings (2026), so they live in one function (`escapeHref`) and need a real-device check:
  - Android: `intent://<host><path>?<query>#<fragment>#Intent;scheme=https;end`, no package, so the default browser. Android reads the intent part after the last `#`.
  - iOS Instagram: `instagram://extbrowser/?url=<encoded>`.
  - iOS Facebook, Threads, TikTok: `x-safari-https://…`.
  - Nothing known, or still on the page after 1.5 s: "Ketuk ⋯ … Buka di browser" plus "Salin tautan".
- **What travels.**
  - The query carries `withTouch` (aid, fst, UTM, fbclid), the marketing choice (`mc`, as from the site) and `hx=1`. With `hx=1` the opened browser **adopts** the handed touch even if it has its own, since the quiz, consents and anonymous uses belong to that anonId.
  - The **fragment** `#fx=` carries the device state: `factory.quiz.<id>`, `factory.afterSignIn`, `factory.firstResult` and the first landing path, base64url JSON. Quiz answers can be health data, and a fragment is never sent to the server or its logs. Over 3,000 characters the quiz is dropped; the anonId still goes. Only those keys are read back, each validated.
  - `restoreEscape()` runs in the root layout before the touch is read and writes them, once per link (`factory.escape.done`), so a reload never rewinds progress. `cleanEscapeUrl()` then removes `hx` and the fragment from the address bar, after the router is up (it writes back the URL it started with, so an earlier clean is undone).
- **Events:** `inapp_escape_shown`, `inapp_escape_tapped`, `inapp_escape_stayed` (props `app`, `os`; stayed also `stage`).
- **Native:** no-ops (`auth/in-app.ts`); only the web build can be inside another app's browser.
- **Not done:** no device test here (needs real phones with each app). Threads and Facebook on Android use the same intent link, unverified.

## D-122: signup_completed comes from the server, once per account (2026-11-05)

- **Bug (Myna Fit):** `signup_completed` and Meta's CompleteRegistration were sent only by the browser, from `acceptConsents()` on the `/consent` screen. A visitor who consented before signup (D-043, the scan and quiz flows) never sees `/consent`, so between 3 and 5 Nov Myna Fit recorded 0 signups for about 17 new profiles.
- **Now:** `completeSignup()` (`apps/api/src/core/signup.ts`) runs where an account can first have every required consent:
  - `POST /api/consents`;
  - `GET /api/me`, right after the device's anonymous consent moves to the account.
- **It records once per account**:
  - a `funnel_events` row with a fixed id, `signup_completed:<userId>`, inserted with `ON CONFLICT DO NOTHING`, so concurrent `/me` calls can't double it;
  - OpenPanel's server event with the A/B arm;
  - with Meta CAPI on and the account's marketing consent, a CAPI CompleteRegistration (no value) with that same id as `event_id`, plus fbp/fbc from the cookies or the stored fbclid, IP and user agent.
- **The Pixel:** the response carries `signupEventId` (only on the call that recorded it). The app's Pixel sends CompleteRegistration with it as `eventID`, after `initMarketing()`, so Meta deduplicates with CAPI. The browser's own OpenPanel `signup_completed` is gone, so OpenPanel counts it once.
- **Older accounts:** only accounts created in the last 24 hours count. Without that limit, the first deploy would report every existing user as a new signup on their next `/me`.
- **Cost:** in an account's first day, `/me` does one indexed read by primary key once the row exists.

## D-123: Store developer accounts belong to the holding, PT Musim Panen Harmonis (2026-11-05)

- **Decision (Erdi):** the Apple Developer and Google Play organization accounts are opened under the holding **PT Musim Panen Harmonis** (Musimpanen Intelligence), not under each product's PT. Every factory product's apps live in them. Erdi's personal Apple Account is the Account Holder. This replaces Phase 10 decisions #2 and #3 (PT Myna Bio Teknologi).
- **Why:**
  - Apple's enrollment refuses a second membership for an Apple Account that already holds one ("Your Apple Account is already associated with the Account Holder of a membership", reported on the developer forums; Apple's docs don't state the limit).
  - New Apple Accounts couldn't be created for Erdi ("You cannot create an Apple Account at this time").
  - One membership for the holding costs one D-U-N-S, US$99 a year and one Play fee, for any number of products, which fits the factory's many-products model.
- **Consequences:**
  - Store seller "PT Musim Panen Harmonis" on every app. Store payouts go to the holding, with an intercompany agreement per product.
  - Each product's privacy policy still names its own PT as data controller, plus a line that the holding publishes the app. The lawyer confirms this (UU PDP) before the first store release.
  - Web payments may stay under the product's PT.
- **Risk:** Apple 5.1.1(ix) (regulated fields submitted by the providing entity). Wellness and trackers are expected to pass. Otherwise the app moves to its own PT's membership by app transfer; that PT's D-U-N-S (PT Myna's is already requested) is the fallback.

## D-124: Core screens from Myna Fit's UX audit: a way out everywhere, honest copy (2026-11-07)

- **Context.** Agent Fit audited every Myna Fit screen (7 Nov). Seven findings sit in core, and Erdi asked for them to be fixed in the template.
- **What changed:**
  1. **A way out.** `core/nav/back-link.tsx` shows "‹ Kembali" and goes back in history, else to a fallback. It renders nothing when there is nowhere to go.
     - Sign-in falls back to the product's landing page: `domain.anonymousHome`, else `https://<domain.site>/` (`siteLanding()`, web only).
     - /admin falls back to /account.
  2. **Quiz consent.** Answering the consent step without ticking now shows "Centang persetujuan dulu, ya." under the box (`consent.tickFirst`) instead of doing nothing.
     - The default step dims its options and no longer disables "Lanjut", so a tap always gets an answer.
     - `quizStep` slots get `locked` and `consentMissing`.
  3. **Payment return.** /billing/return without a `paymentId` goes straight to the timeout text with "Ke beranda". When still pending after the wait, it offers "Cek lagi" (another polling round) and "Ke beranda".
     - The `billingReturn` slot gets `showHome`, `onRetry` (null unless it can check again) and `retryLabel`.
  4. **Akun:**
     - new `accountSections` slot for the product's cards (e.g. "Target & goal", "Program saya");
     - the title is the tab's label `nav.account`, so a product that calls the tab "Profil" sees "Profil". The `account.title` key is removed: a product that overrode it overrides `nav.account` instead;
     - a load error has "Coba lagi";
     - "Keluar" asks once more ("Keluar dari akun ini?" / "Ya, keluar").
  5. **Wording.** Core's default copy says "Paket" / "Beli paket" / "Tambah masa aktif" instead of "Langganan" / "Berlangganan" / "Perpanjang", because the factory sells one-time plans without auto-renewal. Products can still reword it in `features/messages.ts`.
  6. **Marketing banner.**
     - Inside the signed-in tabs, the tabs layout draws it above the tab bar (`<MarketingBanner where="tabs" />`), and the root layout's copy steps aside.
     - It has a ✕ that hides it until the app is opened again. That isn't a choice, so no Pixel loads, and the ask comes back next time (D-107 unchanged).
  7. **/billing/pay** redirects to /pricing unless `payments.provider` is "pakasir".
- **Tests:**
  - `apps/app/test/core-ux-audit.test.tsx` (back link order, Akun slot/title/sign-out confirm/retry, payment return without id);
  - the consent nudge in `single-consent.test.tsx`;
  - the banner's ✕ and tabs host in `marketing-banner-render.test.tsx`;
  - the E2E sign-outs confirm.

## D-125: Template fixes and options from the Myna Run build (2026-11-07)

- **Context.** Eleven requests from Myna Run's overnight build. Myna Run had worked around each one. Erdi: all of them, in one PR.
- **Bugs:**
  - **`new-product.mjs --dir`** was ignored. `gh repo create --clone` always clones into `<cwd>/<repo name>`. The script now creates the repo, then runs `gh repo clone <repo> <dir>`, retrying for up to about 30 s while GitHub copies the template.
  - **`brand.tokens.controlHeight`** failed the template's own config test, which didn't unset it. The test now unsets every optional look token.
  - **`requireAdmin` was undefined in product routes.** The cycle was `core/admin.ts → erase-account → features/user-data → product module → core/admin.ts`, so the route 404'd. It now lives in the leaf module `apps/api/src/core/require-admin.ts`, which imports no relative runtime modules (a test checks this). `core/admin.ts` re-exports it first. Product code imports it from `core/require-admin`.
  - **The lander test** matched the first "Mulai dari" anywhere on the page. The line under the CTA now has `data-testid="cta-terms"`.
  - **`pnpm dev`** failed in a fresh checkout until `apps/app/dist` existed (wrangler's assets directory). The API's `dev` script creates it.
- **Options:**
  - **Text quiz step** `{ kind: "text", maxLength?, placeholder? }`, e.g. the first name:
    - trimmed, whitespace collapsed, no control characters, at most 40 characters;
    - recapped as typed;
    - **device only**: `sharedAnswers()` drops text steps before `POST /api/quiz`, and analytics never sees answers.
  - **`funnel.anonymousEntry` without free uses.** A public screen after the quiz that spends nothing, such as a story or demo. The config already allowed it; the app's `anonymousEntry` no longer requires `anonymousFreeUses > 0`.
  - **Link colour.** `brand.tokens.colors.{light,dark}.link` is optional and defaults to primary. It becomes `--link` and the `text-link` class in the app and on the site.
    - Used for consent links, "Ganti email", the hand-off link, the active tab label, and the site's prose links and plan notes.
    - Filled buttons keep primary. A light primary such as coral on cream (~2.5:1) no longer makes text unreadable.
  - **`trial.primary`.** On /pricing the trial becomes the filled main button under the plans, with "Tanpa kartu, tanpa tagihan otomatis." under it. It defaults to the quiet text button.
  - **Neutral trial copy.** Core no longer says "gratis" for the trial: "Coba 7 hari", "Masa coba sampai", "Coba dulu, tanpa daftar". Free *uses* keep "jatah gratis", which is literally true; products reword it in `features/messages.ts`.
  - **Site copy from config.** Plan lengths come from `planLengths()` (e.g. "3 atau 6 bulan"), the trial from `trialPhrase` (no "gratis", and nothing when there's no trial), and payment methods from config. This covers the landing page, /harga, the FAQ, the pricing note and the article CTA.

## D-126: "Pasang di HP" guide per browser, with drawn visuals (2026-11-07)

- **Problem (Myna Fit, Erdi's iPhone).** The iPhone guide only described Safari ("di bilah Safari"). Erdi uses Chrome on his iPhone, so the steps didn't match his screen.
- **What the browsers do (read 2026-11-07).**
  - **Chrome on iPhone/iPad** ([Google Chrome Help](https://support.google.com/chrome/answer/15085120?hl=en&co=GENIE.Platform%3DiOS)): Share, beside the address bar → "Add to Home Screen" → "Add". This needs iOS 16.4 or later, when Apple opened Add to Home Screen to other browsers ([WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)). Google says "to the right of the address bar", but Erdi's screenshot shows it on the left, and the bar can sit at the bottom. So the copy says "di bilah alamat" and doesn't name a side.
  - **Which browser the icon opens in.** WebKit: a site whose manifest has `display: standalone` opens as its own web app, "no matter which browser added" it. Only plain bookmarks open in the default browser. Our manifest is standalone (D-080), so the "it may open in Safari" note isn't true for us and isn't shown.
  - **Safari** ([Apple, iOS 26](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios)): ••• → Share (or Share directly in the Bottom/Top tab layouts) → scroll → "Add to Home Screen" → "Add".
  - **Chrome on Android** ([Google Chrome Help](https://support.google.com/chrome/answer/9658361?hl=en&co=GENIE.Platform%3DAndroid)): ⋮ → "Install app" (older: "Add to home screen") → "Install". Where Chrome's own dialog is available, it's still used (`beforeinstallprompt`, D-080).
- **Decision.**
  - `core/pwa/guide.web.tsx` (`InstallGuide`) has one collapsible row each for Safari (iPhone/iPad), Chrome (iPhone/iPad) and Chrome (Android). Each row has a small drawn mark and the browser's name. Tapping a row opens it and closes the others. The header is a button with `expanded` state and a 44 px target.
  - **Default row** (`guideBrowser` in `rules.ts`, pure and tested):
    - `CriOS` → Chrome iOS;
    - another iOS browser (`FxiOS`, `EdgiOS`, `OPiOS`, …) → none;
    - any other iOS browser (including iPadOS's Mac UA with touch) → Safari;
    - Android `Chrome/` without Edge, Samsung, Opera, Yandex or Firefox tokens → Chrome Android;
    - in-app browsers and everything else → none.
  - **Each step shows what to tap**: a drawn glyph (Share tray, plus-square, ⋮, phone with arrow) or the button's own word ("Tambah", "Instal") in a chip, then one short line. The glyphs are plain DOM `<svg>`, so react-native-svg stays out of the web bundle (D-059). The file is web-only, like the card.
  - **Browser marks are simple drawings** (a compass, three sectors round a dot), not official artwork. They're small (22 px) and only name the browser in instructions (nominative use).
  - **When it shows** is unchanged: the iOS card after "Pasang" and Akun's "Pasang di HP". The in-app browser note is unchanged too. `InstallGuide` takes an optional `onInstall`; with it, the Android row shows "Pasang" (Chrome's dialog) instead of the menu steps.
  - **Copy** (`id` + `en`): `pwa.guide.*` replaces `pwa.ios.title/step1..3/signIn`. The sign-in-again note now shows only in the iOS rows. Home-screen apps on Android share Chrome's cookies.
- **Tests.** `pwa-install-render.test.tsx`:
  - Safari's row opens on an iPhone Safari UA, and Chrome's on a `CriOS` UA;
  - rows open and close one at a time;
  - the UA → row rules (Safari, CriOS, Android Chrome, iPad with touch vs a real Mac, Firefox/Edge iOS, Samsung, Edge Android, in-app, desktop).

## D-127: Link previews of "/" on one domain: crawlers get the landing (2026-11-08)

- **Problem (Myna Fit, production, 2026-11-08).** `curl -A 'facebookexternalhit/1.1' -H 'Accept: */*' https://fit.mynahealth.id/` returned 200 with the app shell (a title, no `og:` tags). With `Accept: text/html,*/*` it 302s to `/mulai/`, which has full OG tags. `anonymousHomeRedirect` (D-068) only redirected requests whose Accept includes `text/html`, and link-preview crawlers (WhatsApp, Facebook, Instagram) send `*/*`. Shares of the bare domain showed a blank card.
- **Decision.**
  - **Redirect known crawlers by User-Agent** as well as `text/html` page loads: `facebookexternalhit`, `facebookcatalog`, `meta-externalagent`, WhatsApp, Twitterbot, Slackbot, TelegramBot, LinkedInBot, Discordbot, Googlebot, `Google-InspectionTool`, bingbot, Applebot, Pinterest, redditbot, SkypeUriPreview, vkShare, Embedly, Iframely, Mastodon, Bluesky, YandexBot, DuckDuckBot (case-insensitive substring). iMessage previews use the facebookexternalhit/Twitterbot UAs. Everything else is unchanged: GET/HEAD of `/` only, the production `domain.app` host only, no session cookie, 302 with `no-store` (never 301), the query string kept.
  - `vary: Cookie, Accept, User-Agent` on the 302 (was `Cookie`): the answer depends on all three. `no-store` already keeps it out of caches.
  - **Not** "any `*/*` without `application/json`": a non-crawler's wildcard fetch of `/` (an uptime check, `fetch()`, a service worker precaching the shell) would be redirected to the landing. A service worker would then cache the landing as the app shell. A named list is precise, and a new crawler that misses it still gets a card from the fallback below.
  - **Fallback in the app shell head** (`scripts/gen-theme.mjs` `renderIndexHtml`, D-080): `<meta name="description">`, `og:type`, `og:site_name`, `og:title` (product `name`) and `og:description` (`tagline`). This covers crawlers outside the list, app URLs other than `/`, and products without `anonymousHome`. No `og:image`: the app has none of its own; the site's OG images live on the site.
- **Tests.** `apps/api/test/anonymous-home.test.ts`: nine real crawler UAs with `*/*` and `text/html,*/*` → 302 with the query kept; HEAD with no Accept; a crawler with a session cookie, or on `/quiz` and `/api/health` → app; `*/*` from curl or a browser UA → app; the new `vary`. `scripts/gen-theme.test.mjs`: the description and OG tags, escaped, and no `og:image`.
- **Products** pick it up with `/sync-template`, then `pnpm theme`. Myna Fit syncs after Erdi approves.

## D-128: DOKU status fallback for a missed webhook, "Saya sudah bayar", /admin payment tools (2026-11-11)

- **Incident (Myna Fit, 2026-11-11 00:31 WIB).** The first real buyer paid QRIS through DOKU Checkout. The QRIS channel's notify URL in DOKU Back Office was still DOKU's default (`my.dokuwallet.com/…`), so our webhook never came. Nothing else asked DOKU: `DokuProvider.getStatus` existed, but the cron never polled DOKU and `/api/billing/status` only asked providers with `statusIntervalMs` (Pakasir). The buyer saw "unpaid", the product's pending card offered a new checkout, and he opened 2 more within 4 minutes. The cron expired all three after 60 minutes. The owner found the payment in DOKU's dashboard 5 hours later and granted access with `POST /api/admin/grant` from the console. The payment stayed `expired`, so revenue, the receipt and the Telegram ping never happened. The notify URL is fixed, and a real test payment proved webhook → access → receipt → Telegram.
- **What DOKU says (read 2026-11-11).**
  - Check Status, non-SNAP (`get-started-with-doku-api/check-status-api/non-snap`): `GET /orders/v1/status/{invoice_number}`, signed without a Digest. "Hit Check status after 60 seconds after payment completion". For `PENDING`/`REDIRECT`/`TIMEOUT`, wait for the notification or call Check Status. No rate limit or polling interval is documented.
  - Retry notification: 3 retries after 30 min, 6 h and 12 h, and only when our URL answered non-2xx. A notification sent to the wrong URL never reaches us, retries or not.
  - Setup notification URL: one URL per channel under Settings → Payment Settings → CONFIGURE. QRIS isn't on that page; the owner found it under **Payment Settings → QR Payment → Edit** (from the incident, not the docs).
- **Decision: status check as a fallback, never as steady polling.**
  - `PaymentProvider.statusFallbackMs` (DOKU: 20 s, `DOKU_STATUS_FALLBACK_MS`). It's separate from `statusIntervalMs` (Pakasir polling). Duitku has neither: it blocks merchants that poll, so only /admin's one-off click asks it.
  - One function for every caller: `checkPaymentStatus` (`@factory/core/billing`, `status-check.ts`). A confirmed answer goes through `settlePayment` exactly like a webhook (idempotent, expired → paid allowed), and the caller runs `afterPaymentSettled` (`afterStatusCheck`): purchase event, analytics, CAPI rules, receipt, Telegram.
  - **Throttle.** New nullable column `payments.status_next_check_at` (expand-only migration `payment_status_checks`). A slot is claimed with one conditional UPDATE, so the return page, the button and the cron share one throttle per payment across workers.
  - **The return page** (`GET /api/billing/status`, owner only). The first poll arms the slot 60 s ahead without asking (DOKU's 60 s rule; the return redirect is the moment of completion). It also gives a working webhook a minute to win, so the alert below means something. After that, at most once per 20 s per payment. The return page polls for 90 s, so a buyer gets 1–2 checks per visit, and "Cek lagi" asks once more.
  - **"Saya sudah bayar, cek status"**: `POST /api/billing/check { paymentId? }`, owner only, `CHECKOUT_LIMITER`, same throttle, no 60 s arming. Without `paymentId` it checks the user's 3 newest unpaid (pending or expired) payments of the last 24 h; that covers the incident's three checkouts. The answer is `{ paymentId, status, checked, accessUntil, retryAfterSec }`. `checked: false` means a webhook-only provider. In the app: `usePaymentCheck` / `PaymentCheckButton` / `paymentCheckMessage` in `core/billing/payment-check.tsx`. The return page's "Cek lagi" calls it before polling again. Products' pending cards call it **before** offering a new checkout (Myna Fit: `features/fit/pending-payment.ts`, after sync).
  - **The cron** (every 30 min) runs before the expiry step. It checks this provider's payments created 5 min–2 h ago that are still pending or expired by us, with a free slot: at most 20 per run, oldest first, so at most ~4 checks per payment in total. Payments younger than 5 min are left to the webhook and the return page. `runScheduled` returns `rescued`.
  - Our expiry stays 60 min. A DOKU `EXPIRED`/`FAILED` answer never overrides our state except pending → expired. DOKU's `FAILED` is still read as pending (Checkout lets the buyer retry).
- **Decision: /admin payment tools.**
  - **"Cek ulang di provider"** (`POST /api/admin/payments/recheck`) on every unpaid payment row. It works for any provider (one human click isn't polling) and any age or status except paid. It settles like a webhook: access, receipt, purchase event, Telegram purchase ping, CAPI with marketing consent only.
  - **Double access.** If the user has an active `admin_grant` **created after the payment was started** (the owner's stand-in for it, as in the incident), nothing is settled yet. The API answers 409 `needs_confirm` with the current expiry, the grant's end and the plan. The UI shows them and offers:
    - **"Ganti akses manual dengan paket"** (`grantMode: "replace"`): those stand-in grants end now, and the paid plan starts from the remaining access. The payment counts once and the user gets exactly what was paid for.
    - **"Tambahkan di atasnya"** (`"stack"`): the plan starts when the grant ends.
    - Older grants (partners, support) never trigger the question and are never shortened.
  - **"Kirim ulang struk"** (`POST /api/admin/payments/receipt`) on paid rows: the same receipt again, expiry from that payment's entitlement.
  - **"Beri akses"** is the existing form (`grantAdminDays`), unchanged.
- **Decision: owner alerts (D-112 style).**
  - `payment_rescued`: a payment confirmed by a status check that a webhook should have announced (DOKU, from the return page, the button or the cron; not /admin's own click). The text names the provider and `/api/webhooks/<provider>` and says to check every channel's notify URL. It pings at most once per 10 min per isolate (one cause, one ping), like `webhook_rejected`; the purchase ping still comes per payment. Workers logs get `payment_rescued` with ids only.
  - `repeat_checkout`: the user's checkout is exactly their 2nd within 10 minutes, so a third doesn't ping again. Masked email or none (`telegram.email`).
  - Both are in the default `telegram.events`. A product that lists its events explicitly adds them.
- **Docs.** `SETUP_HUMAN` 3b: QRIS is configured separately (QR Payment → Edit); every enabled channel points at `https://<domain.app>/api/webhooks/doku`; one real paid transaction per channel family, with a webhook row in /admin, before enabling it. `/launch-check` item 4 FAILs without that per channel family.
- **Tests.**
  - `apps/api/test/payment-status-check.test.ts`: the return page's 60 s arming, then one check per slot, settle, receipt, purchase + rescue pings, and a late webhook that grants nothing more; the throttle; no checks for webhook-only providers; the incident replay (three expired checkouts, the first paid, found by the button; one repeat-checkout ping); owner-only; the cron window (5 min–2 h); /admin recheck (403 for non-admins, any age, no rescue ping), replace vs stack, and the receipt resend.
  - `owner-alerts.test.ts`: the rescue cap. `doku.test.ts`: the fallback interval. `notify/index.test.ts`: the texts. `apps/app/test/payment-check-render.test.tsx`: the button.
- **Products** pick it up with `/sync-template` (with a migration: CI applies it). Myna Fit then makes its pending card show the status check first, and re-checks the incident payment from /admin with "Ganti akses manual dengan paket", so it counts as revenue without doubling the access already granted.

## D-129: Info screens in the core quiz (2026-11-15)

- **Ask (Myna Fit, quiz v2, Erdi OK per Agent Fit).** Several screens without a question inside the quiz: 3 intro screens before the first question (Meta ads go straight to /quiz, so these act as the lander), an "analysis" screen after the blocker question, a "solution" screen, and a proof screen in the middle.
- **Decision: `kind: "info"` screens** (`QuizInfo`: `id`, `title`, `body?`, `cta`, `image?`), anywhere in `QuizDefinition.steps` (now `QuizScreen[]` = `QuizStep | QuizInfo`).
  - They store no answer and send nothing: `isValidAnswer` is false for them, `cleanAnswers` / `recapAnswers` skip them, so POST /api/quiz and analytics never see them.
  - `QUIZ_MIN_STEPS` / `QUIZ_MAX_STEPS` (5–16) count questions only. `QUIZ_MAX_INFO` = 8 per quiz (`quizProblems`).
  - The progress bar and "Langkah N dari M" count every screen, so the bar moves on info screens too.
  - `firstOpenStep`: a returning visitor continues at the info screens right before the first unanswered question (a fresh one sees the intro). `isQuizComplete` = every question answered; `completedAt` is set on the last question, also when an info screen follows it. `questionRange(def)` gives the first and last question's index.
- **Consent (D-043, D-074).** The quiz route passes the pre-signup consent screen to the runner as `gate`, which wraps everything from the first question on. Intro screens before it ask nothing, so they come first; consent is still required before any question. The inline row (`quiz_first` / `quiz_last`) sits under the first or last *question*.
- **Events.** `quiz_start` fires when the first question shows, not on the intro, so the funnel stays comparable with quizzes without intros. `quiz_step` keeps the question's number (1–N), not the screen's. No event for info screens yet; if intro drop-off needs measuring, add one to the event list then.
- **Look.** Core's default: progress, optional image, title, body, a button with `cta` (`quiz-info-next`). A product draws its own with the new `quizInfo` slot (`step`, read-only `answers` incl. a `text` step's name, `next`, `back`, `progress`, `t`). Not through `quizStep`: its `step` stays a question, so products' existing slots keep compiling.
- **Breaking for product code that reads `quiz.steps`**: an element may now be an info screen. Narrow with `isQuestion(s)` or `s.kind !== "info"` before reading `options` / `hint`.
- **Tests.** `packages/core/src/quiz/index.test.ts` (count, cap, no answers, resume), `apps/app/test/quiz-info.test.tsx` (intro outside the gate, questions inside, bar, events, stored answers), `apps/app/test/quiz.test.ts` (product quiz keys incl. body/cta), `e2e/tests/quiz.spec.ts` (clicks through info screens, intro before the consent screen, starts counting where the quiz is).

## D-130: One-time digital purchases without an account, e.g. an ebook PDF (2026-11-21)

- **Ask (Myna Fit, Erdi OK 2026-11-21).** Sell an ebook for Rp149.000 on the product's own site through DOKU (QRIS included). Core's `plans` need `months > 0`, checkout needs a signed-in user, and settling always grants access months: none fits.
- **Erdi's decisions (2026-11-21).** The buyer is recorded by **email only** (no account is created); an account made later with the same email sees the purchase. Download links last **72 hours** and allow **5 downloads**; a new link can always be emailed to the same address.
- **Config.** `digitalProducts: [{ id, label, priceIdr ≥ 10.000, fileKey, fileName?, email?: { subject?, intro? } }]`, separate from `plans`. Ids are unique and never a plan id (a payment's `plan_id` holds either). Not with Pakasir (its own checkout screen needs a session); DOKU or Duitku.
- **Data (expand-only migration `digital_products`).**
  - `payments.buyer_email` and `payments.checkout_origin` (for the emailed link) are new nullable columns.
  - A guest payment's `user_id` is a per-checkout `guest_<uuid>`. Its consents (terms, privacy, optional marketing) and ad attribution hang on it, so CAPI's consent check, attribution and the funnel work unchanged.
  - `downloads` holds one row per paid payment (unique `payment_id`) with the product and email. `download_links` holds one row per link: `expires_at`, `uses`, `max_uses`.
- **Flow.**
  1. `/beli/<id>` (app, web only): the email and "Bayar". No checkboxes (Erdi, 2026-11-21, after Ratio's checkout: "it's just an ebook, keep it simple"). The line under the button says "Dengan klik Bayar, kamu setuju dengan Syarat & Ketentuan dan Kebijakan Privasi", and clicking records terms and privacy. Delivering the file to that email is part of the sale. Marketing (CAPI) is recorded only if this device already chose "Izinkan" on the ads banner; there is no separate ask here.
  2. `POST /api/products/:id/checkout` (per-IP limit) records the consents and the attribution touch, then `startCheckout` with `digital.returnPath`. The price comes from the config, never the browser.
  3. The provider returns the buyer to `/beli/terima-kasih?paymentId&k`, where `k` is an HMAC of the payment id, because the buyer has no session.
  4. That page polls `GET /api/products/status`. DOKU's missed-webhook fallback (D-128) runs there too, and the cron covers these payments like any other.
- **Settle.** `settlePayment` finds no plan and a `buyer_email`, so it calls `grantDownload` (one per payment) and then moves the payment to paid with the same conditional update. Only that winner gets `download`, so `afterDigitalPurchase` runs once per purchase. It sends:
  - the funnel `purchase` with its value, so /admin's revenue, ROAS and the campaign table count it;
  - OpenPanel `product_purchase`;
  - the owner's Telegram ping;
  - Meta CAPI `purchase` with the paid amount, only with marketing consent (D-034);
  - the email with a link.

  Webhook signatures are unchanged; a forged one is 401. A replayed webhook or a racing status check grants nothing more.
- **Links.** The token is `<link id>.<HMAC-SHA256("download:<id>")>`, keyed with a secret derived from BETTER_AUTH_SECRET (no new human step). `GET /api/downloads/:token` behaves as follows:
  - **Accepted:** spends one use with a conditional UPDATE and streams the R2 object (`FILES`, private) as an attachment.
  - **Bad signature:** answers 403.
  - **Expired or used up:** answers 410.
  - **Opened by a person (Accept: text/html):** redirects to `/beli/unduh?link=…` to ask for a new link.

  The thank-you page shows the newest valid link, or creates a first one within 72 h of payment; it never creates more. `POST /api/products/resend` emails a new link per purchase of that email: at most one per 10 minutes, the same answer for any email, and limited per IP. Links a month past expiry are purged by the cron.
- **UU PDP.**
  - **Export:** `exportUserData` lists `purchases` made with the account's email.
  - **Erasure:** removes the links, the guest consents and attribution, and the buyer email. The payment rows stay, de-identified, for financial records, as for accounts.
  - **No account:** a buyer without one asks by email (legal.contactEmail); a support erase can call `forgetPurchases`.
  - **Lawyer:** the privacy policy should mention purchases without an account (email kept for delivery and records). Check it before the first sale.
- **/admin.** The dashboard's revenue and ROAS (funnel `purchase`), revenue per month (paid payments), the live feed and recent payments (buyer email shown) count digital purchases. The per-cohort unit economics (CAC/LTV over accounts) don't, because a guest isn't an account; add it there if ebook-only buyers become a real share.
- **Native.** The screens are `screens.web.tsx`; native redirects home (no web prices or checkout on native).
- **Tests.**
  - `packages/config/src/index.test.ts`: clashing ids, price minimum, file key, Pakasir.
  - `apps/api/test/digital-products.test.ts`:
    - consents, the guest id and the price;
    - a forged webhook is 401, and a replayed one gives one download and one email;
    - the same link on the thank-you page, and the file bytes;
    - 5 uses then 410, a bad signature 403, a person redirected;
    - an expired link, resend only to the buyer;
    - history, export and erasure for an account made later;
    - the key opens only its own payment.
  - `e2e/tests/digital-products.spec.ts`: buy page → fake hosted payment → thank-you → link → resend page. It runs in products that sell one; the template has none, and it was run locally with a temporary product.
- **Human step.** Upload the file to `<slug>-files` (and `-preview`) with `wrangler r2 object put … --remote`. See SETUP_HUMAN §16.

## D-131: Product slots for the digital buy and thank-you pages (2026-11-21)

- **Ask (Myna Fit, Erdi):** the ebook buy page should be as attractive as the lander, because it decides the conversion. `/beli/<id>` was plain and had no slot.
- **Decision.** Two web-only slots that draw the whole page around core's own pieces, passed as ready-made nodes the slot places where it likes:
  - **`digitalBuy`** gets:
    - `product` (`priceText` is the config's price, formatted, so the slot never types a price);
    - `state`;
    - `emailField` (testID `buy-email`);
    - `payButton`, "Bayar <price>" (`buy-pay`);
    - `agree`, "Dengan klik Bayar, kamu setuju…" with both document links (`buy-agree`);
    - `t`.
  - **`digitalThanks`** gets:
    - `status`, `slow`, `product`, `email`, `t`;
    - `download`: the button or "link used up", plus "also sent to <email>" (`download`, `download-emailed`);
    - `resend`: the new-link form.

    The product adds its own blocks ("Mulai Hari 1", the app offer).
- **What core keeps:** the email check, checkout, the consents it records, attribution, the redirect, polling and the links' rules. Pieces passed as nodes, not separate components, so a slot can arrange them but never rebuild them.
- **Guard:** `apps/app/test/digital-slots-contract.test.tsx` renders both pages with the product's real `features/slots` and fails unless the email field, "Bayar <config price>", the consent line with both links, the download and the resend form are all shown. It runs in every product. `digital-slots-render.test.tsx` checks the props with a custom slot.
- **The Bayar button's look** (Erdi: like the lander's raised, shining, pressable CTA): `digitalPayClassName` and `digitalPayTextClassName` are classes merged onto core's button and label, with `active:` for the pressed state. Same pattern as `tabBarClassName`. A product can restyle the button but never replace it.
- **Scrolling (fix, 2026-11-21, found by Myna Fit on iPhone Safari).** The web export locks `body { overflow: hidden }` (expo-reset), and the slots were rendered without core's `Screen`. A long slot page therefore couldn't scroll on iPhone Safari; desktop Chromium scrolls anyway, which is why E2E passed. Core now wraps both slots in its own ScrollView (testID `digital-scroll`, checked by `digital-slots-render.test.tsx`), so slots need no ScrollView of their own.
- Without the slots, the pages look as before (D-130).

## D-132: The marketing ask on chosen site pages, and an "Izinkan"-first button style (2026-11-21)

- **Why (Myna Fit, via Fit CMO).** The ebook's Purchase never reached Meta. Myna Fit asks for the ads consent `after_first_result`, so the site never shows the banner, and the path lander → `/beli` has no other place to ask. `/beli` sends "marketing" only if the device already chose "Izinkan".
- **`marketing.consent.siteAskPaths`** (default `[]`). Site pages whose path starts with an entry (e.g. `/ebook/`, `/l/`) show the banner on a first visit, even when `askAt` isn't `first_visit`. The app keeps its `askAt`.
  - The choice is stored under the same `MARKETING_KEY`, so on one domain `/beli` reads it, and a granted choice records "marketing" with the purchase (CAPI).
  - Never without a Pixel. The helper is `siteAsksConsent` (`apps/site/src/lib/site.ts`), tested in `apps/site/test/consent-ask.test.ts`.
- **Banner on landers.** It is the same bottom sheet. It has no ✕ on the site (it stays until a choice is made; no choice = no). It now sits at `z-[60]`, above a product's sticky bar.
- **`marketing.consent.allowStyle`**: `"equal"` (default, D-107, lawyer-approved) or `"primary"`. With `"primary"`, "Izinkan" is filled in the brand colour and "Tidak" stays outlined and clearly visible. Same size, one tap each, nothing pre-selected, on the site and in the app.
  - **Erdi chose "primary" for Myna Fit, to use now without the lawyer (2026-11-21).** I told him first that visually favouring "Izinkan" can be read as nudging, against UU PDP's freely given consent, and that the risk shows in a complaint or audit. Other products stay `"equal"` unless their owner decides otherwise.

## D-133: Per-page and per-ad funnel data (2026-11-21)

- **Why (Myna Fit, Erdi OK via Fit CMO).** A daily Telegram summary of the ebook funnel (lander → /beli → paid) before day 2 of the Meta campaign. The product builds the summary in `features/scheduled.ts`; core lacked the data.
- **Expand-only migration `funnel_path`.** `funnel_events.path` (the page's pathname, never the query or fragment: `POST /api/events` refuses one) and `funnel_events.utm_content` (the ad, from the device's touch). The site's beacon and the app's `trackFunnel` send both for every first-party event (page views, CTA, consent shown/granted/denied, quiz steps). Server events (purchase…) keep path null. Payments already carry utm_content.
- **`buy_view`** is a client funnel event: `/beli/<id>` sends it once the product shows. It is first-party only (no Meta event) and not a FUNNEL_STEPS step, so /admin's standard funnel is unchanged.
- **Retention** is unchanged (`purgeFunnelEvents`). There is no new personal data: the path is a public page address, and anonId stays random.
- `FUNNEL_ROWS_PER_INSERT` is now 7 (13 columns, D1's 100-variable limit).

## D-134: A consent sheet that must be answered, on chosen site pages (2026-11-22)

- **Why (Myna Fit, Erdi OK via Fit CMO).** On 21 Nov only 5 of 56 ebook-lander visitors chose (3 Izinkan, 2 Tolak). The D-132 bar can be ignored while the page still works, so Meta saw almost nothing and CPM rose from Rp20rb to Rp70–110rb.
- **`marketing.consent.siteAskMode`**: `"bar"` (default, unchanged) or `"sheet"`, on the pages where the site asks (`askAt` first_visit, or `siteAskPaths`). The sheet:
  - is a bottom sheet of about 25% of the screen height over a light dim (`bg-black/30`), so the hook and headline above stay readable;
  - blocks the page until a choice is made: no clicks, no scrolling, no ✕, no tap-outside;
  - is `role="dialog"` with `aria-modal`, and focus goes to the buttons;
  - keeps `allowStyle` as set.
- **After a choice** the sheet and the dim go and the lock is undone at once. The lock is just `overflow: hidden` on `<html>`/`<body>` plus a `touchmove` guard on the dim, all removed on the tap (iOS WebKit and Instagram's browser).
  - The choice uses the same MARKETING_KEY, so `/beli` reads it.
  - "Tolak" means no Pixel.
  - consent_shown, consent_granted and consent_denied are sent as before.
- **UU PDP / D-034.** This is a forced choice, not a consent wall: refusing is one tap, the same size as "Izinkan", and the page then works fully. Nothing is conditional on accepting and nothing is pre-selected. Combined with `allowStyle: "primary"` (Erdi's D-132 call), the nudging risk noted there still applies.
- **Checked** in a phone-sized Chromium on a production build in sheet mode:
  - while open, `html`/`body` overflow is `hidden`, the dim shows, and a click on a page link and a scroll both did nothing;
  - after "Tolak", the lock is removed, the page scrolled (scrollY 600), and the sheet is hidden.

  Real iPhone / Instagram-browser checks are Myna Fit's after release.

## D-135: A sticky consent sheet that never locks the page (2026-11-22)

- **Why (Myna Fit, Erdi OK via Fit CMO).** Under the D-134 sheet the lander couldn't be scrolled before choosing. In the video ad's first hour that meant 10 clicks and 0 ViewContent: cold visitors left at once.
- **`siteAskMode: "sticky"`** (alongside `"bar"` and `"sheet"`). It looks like the sheet: rounded, larger text, same copy, `allowStyle` kept, "Tolak" as easy as "Izinkan". It stays at the bottom until a choice is made (no ✕, it doesn't go on tap-outside or on scroll).
  - It never locks: no html/body overflow, no dim, no touchmove guard. The page scrolls and taps normally behind it.
  - While it's open, `body` gets `padding-bottom` equal to the sheet's measured height (re-measured with ResizeObserver), so the last content and CTAs stay reachable. The padding is restored after the choice.
  - Above the product's sticky bar (`z-[60]`), as before.
- **Checked** in a phone-sized Chromium on a production build in sticky mode:
  - while open: no overflow lock and no dim; `padding-bottom` 259px equals the sheet's height; the page scrolled (scrollY 400) and a link navigated;
  - after "Tolak": the padding is removed and the sheet is hidden.
- `"sheet"` (D-134) stays available. Myna Fit switches to `"sticky"`.

## D-136: A time-limited sale price for digital products (2026-11-22)

- **Ask (Myna Fit, Erdi via Fit CMO).** The ebook at Rp89.000, "Diskon akhir tahun · sampai 31 Des", back to Rp149.000 automatically after 31 Dec 2026 23:59 WIB. Ebook ads are paused until it's live.
- **Config.** `digitalProducts[].sale?: { priceIdr ≥ 10.000 and < priceIdr, until: ISO datetime with offset (e.g. "2026-12-31T23:59:59+07:00"), label?: ≤ 60 }`.
- **One function, server clock.** `currentDigitalPrice(product, now)` (`@factory/core/billing`) returns `{ priceIdr, listPriceIdr | null, saleUntil | null, saleLabel | null }`. The sale runs while now ≤ `until`. Callers:
  - **checkout** charges `priceIdr` at checkout time, never a price from the browser; a payment keeps the amount it started with;
  - **`GET /api/products`** returns the four fields (no-store);
  - **the buy page's default look** shows the normal price struck through plus the label;
  - **the `digitalBuy` slot** gets `listPriceText` and `saleLabel` (null when there's no sale), and "Bayar <priceText>" shows the price now.

  CAPI, Telegram, the receipt and reports already use the payment's `amountIdr`.
- **Honest pricing.** The struck-through price must be the real normal price, and the sale must really end (UU Perlindungan Konsumen, Meta's ad rules). The config forces a lower sale price and a real end time. The product's static lander switches its own display at the same moment.
- **Tests.** `packages/core/src/billing/digital.test.ts`: before and right after the end, WIB midnight. The config test checks a sale not cheaper, a bad `until` and a missing offset. `apps/api/test/digital-products.test.ts`: the catalog and the checkout amount during the sale, then the normal price once it has ended.

## D-137: Microsoft Clarity on the site, loaded only after "Izinkan" (2026-11-23)

- **Ask (Fit CMO, Erdi approved).** Scroll depth and heatmaps for the ebook lander: on 22 Nov, 241 visitors and only 9 reached /beli (4%). OpenPanel's trial has ended, and the site has no scroll data.
- **Config.** `analytics.clarityProjectId` (optional; Myna Fit: `zhvz11sfu9`, set at sync). Only production builds of `apps/site` carry it (`data-clarity`); previews, dev and the app send nothing. The loader is bundled (`@factory/core/analytics/clarity`; CSP `script-src 'self'`). `www.clarity.ms` and `scripts.clarity.ms` join `script-src` only when the id is set; img and connect already allow https.
- **What the docs say vs. what happened.** The Consent API v2 docs (read 2026-11-23) say that with `analytics_Storage: "denied"` Clarity assigns a unique ID per page view and sets "no first-party and third-party cookies". Tested in Chromium on a production build, with consentv2 denied queued before the tag:
  - Clarity's own `_clck`/`_clsk` stayed off;
  - but the tag request set `CLID`, and `c.clarity.ms/c.gif` → `c.bing.com/c.gif` set `MUID` (Microsoft's ad identifier), `SM`, `MR`, `ANONCHK`.

  That is not cookieless, and MUID is an ad cookie.
- **Decision: load Clarity only after "Izinkan"** on the consent banner, like the Pixel (D-034). Once loaded, consentv2 grants `analytics_Storage` and keeps `ad_Storage` denied. Re-tested:
  - before a choice: 0 Clarity/Microsoft requests;
  - after "Tolak": none;
  - after "Izinkan": Clarity records.

  Clarity is product analytics, never an ad tag, and its data isn't used for ads.
- **Consequence.** Clarity sees only the visitors who chose "Izinkan", not the ones who never answer. Recording visitors without consent would need Microsoft to stop those cookies, for example with the project's cookie setting turned off in the Clarity dashboard (Settings → Setup). Re-test with this same check before changing the decision.
- **Legal.**
  - The privacy template gets `{{analyticsProcessor}}`, a Microsoft Clarity line shown only with an id: only with consent, Clarity and Microsoft cookies, not used for ads.
  - With Clarity on, the default banner text says "Izinkan" also turns on Clarity's cookies.
  - A product with its own banner copy must say so itself. Myna Fit has its own copy.
- **Tests.**
  - `packages/core/src/analytics/clarity.test.ts`: denied queued first, one tag load, a bad id refused, "Izinkan" grants analytics only.
  - `apps/site/test/build.test.ts`: no `data-clarity` on a non-production build.
- **Update (2026-11-23): `analytics.clarityCookieless`** (default false). Fit CMO needs the visitors who never answer: consent-only covered about 5%. Erdi turned **cookies OFF in the Clarity project** (`zhvz11sfu9`, Settings → Setup), and the same check was re-run (tag loaded with consentv2 denied queued first):
  - no choice: tag, script and `collect` only; no Set-Cookie, no `c.gif`, no `c.bing.com`, no cookies;
  - after "Tolak": the same;
  - after "Izinkan": only Clarity's first-party `_clck`/`_clsk`; still no MUID and no Bing call.

  With `clarityCookieless: true`, Clarity runs for every visitor, cookieless until "Izinkan", and "Tolak" keeps it denied. The privacy line says so.
  - **Only valid while the project's cookie setting stays OFF.** Turning it back on brings back Microsoft's cookies before consent. Re-test after any change there.
  - Default stays consent-only, for products that haven't done this.

## D-138: Hashed build files are cached for a year only when they exist (2026-11-23)

- **Bug (found by Fit CMO).** Right after a Myna Fit release (fe8a5e1), Erdi's normal Chrome showed `/ebook/pria-kuat/` unstyled; incognito was fine.
  - A missing `/_astro/*.css` on the site answered `404 text/html` with `cache-control: public, max-age=31536000, immutable`.
  - In the app it was worse: a missing `/_expo/static/*.js` got the SPA fallback, `200 text/html`, also immutable.
  - Both came from `_headers` path rules, which can't look at the status.
- **Why files go missing.** Cloudflare calls it version skew (developers.cloudflare.com/workers/versions-and-deployments/version-skew, read 2026-11-23): serving HTML from one version doesn't keep later requests on that version, and a missing file can return a 404. New HTML can ask an edge still on the old version for a new hashed file. One such miss, cached immutable, broke the page for a year.
- **Decision.** `hashedAssetResponse` (`@factory/core/hashed-asset`) gives a year and `immutable` only to a 200 that isn't HTML. A 404, a 5xx or a 304 gets `no-store`. The SPA's `index.html` for a missing file becomes an empty, uncached 404. A miss during a rollout then heals on the next load.
  - **Site:** `apps/site/src/worker.ts`, a tiny script with `run_worker_first: ["/_astro/*"]`, so every other path is served exactly as before.
  - **App:** the API Worker's `run_worker_first` gets `/_expo/static/*`.
  - **`_headers`:** the immutable rules for both paths are gone (the app's file is generated by `gen-theme.mjs`).
  - Checked under `wrangler dev`: a real CSS is immutable, a missing one is 404 + `no-store`, pages unchanged with their security headers.
- **Not done (yet).** Cloudflare's other fix is to keep the previous release's hashed files in the new one, so skew finds them. It's more work and makes each release bigger. Revisit if misses during rollouts still show up. A visitor who already cached a broken 404 needs one hard reload; that stops with this change.
- **Tests:** `packages/core/src/hashed-asset.test.ts`; `apps/api/test/security.test.ts` (a real bundle file is immutable, the SPA fallback is an uncached 404).

## D-139: A one-row "compact" consent mode for phones (2026-11-23)

- **Why (Fit CMO, Erdi: "Gas, kecilin").** Clarity on the ebook lander, 23 Nov 12:58–14:22: 68 Meta visitors on phones, 63% never scrolled past 10%, and only 5% reached the middle. Recordings show visitors sitting on the hero with the sticky sheet (D-135) covering half of it, some dead-clicking its title as if they had to answer first.
- **`siteAskMode: "compact"`.** It behaves exactly like `"sticky"` and adds no new consent logic:
  - it stays until answered, never locks or dims the page, and the body gets bottom padding equal to its measured height;
  - no Pixel without "Izinkan", Clarity cookieless until granted (D-137), and consent_shown, consent_granted and consent_denied unchanged.

  The layout is one row centred in `max-w-5xl`:
  - left: the short line plus a "Kebijakan" link to `/privasi/`;
  - right: "Tolak" and "Izinkan" side by side, each at least 44px tall and one tap, nothing pre-selected, "Izinkan" filled with `allowStyle: "primary"`.
- **Words.** The new optional `copy.<locale>.short` is used only here, falling back to the title. "Tolak" uses the product's `deny` when it fits (≤ 10 characters), else "Tolak". The full explanation stays one tap away on `/privasi/`, a layered notice.
- **Checked** on a production build with Myna Fit's short line ("Izinkan cookie Meta & Clarity buat ukur iklan?"):
  - the row is 61px tall at 390px and 1280px wide, and 75px at 360px (the text wraps to two lines); the sticky sheet was about 259px;
  - both buttons are 44px tall, the padding equals the row's height, there's no lock, and the page scrolls.

## D-140: Piti as a payment provider (2026-12-07)

- **Why.** Erdi chose Piti (piti.id, by Layerbeat, processed by the licensed PJP Manjo) as the main provider for cpns-app, with DOKU as fallback. Piti charges no QRIS fee up to Rp100.000, and cpns-app's plans are Rp29–79rb. The template had only duitku, doku and pakasir.
- **Docs read 2026-12-07:** `https://pay.piti.id/openapi.yaml` and `docs.piti.id/id/` (quickstart, authentication, payment page, webhooks).
- **Shape.** `PitiProvider` (`packages/core/src/billing/piti.ts`), a hosted-page provider like DOKU. `payments.provider: "piti"`.
  - **Checkout:** `POST /v1/payments` with `Authorization: Bearer lbp_…` and `Idempotency-Key` = our payment id (a retried request replays Piti's first answer). `reference` = our payment id, `return_url` = the return page, `expires_in` from our pending window, clamped to Piti's 60 s – 24 h. Redirect to `checkout_url`; `providerRef` = Piti's `pay_…` id.
  - **Methods:** the first of `payments.methods`, validated in config: `qris` (QRIS only) or `any` (buyer picks on Piti's page). VA and card need extra fields and are left out until a product needs them.
  - **Webhook** (`/api/webhooks/piti`): `LayerbeatPay-Signature: t=<unix>,v1=<hex>`; v1 = HMAC-SHA256(`whsec_` secret, `t + "." + raw body`), compared in constant time over the raw bytes. Rejected (401 + owner alert, D-112) when `|now − t| > 300 s` (both directions), when malformed, or when the event's `mode` doesn't match ours (wrong secret configured). Event `id` is the `webhook_events.event_key`, so at-least-once delivery counts once. `webhook.test`, `refund.*` and other events name no payment and are acknowledged and ignored.
  - **Entitlement** only through `handleWebhook`: the verified event, then `GET /v1/payments/{id}` must say `paid` (never the body alone). A `paid` event Piti doesn't confirm yet answers 503 so Piti retries.
  - **Missed webhook:** `statusFallbackMs` = 20 s, the same D-128 fallback as DOKU (return page, "Saya sudah bayar", cron). Piti allows 120 requests a minute per key.
  - **Status map:** paid → paid; expired → expired (a late `paid` can still follow and settles); failed and refunded → failed; else pending. An answer about another `reference` is treated as pending.
- **Sandbox only by default.** `PITI_MODE` var (`"sandbox"` in `wrangler.jsonc`, both envs). The provider is live only when `PITI_MODE` is `"live"` **and** `APP_ENV` is production, and it refuses a key of the other mode (`lbp_live_` in test mode or `lbp_test_` in live mode), so a live key on a preview makes payments answer 503 instead of charging. `simulatePaid()` (`/simulate`) refuses live mode.
- **Secrets:** `PITI_API_KEY`, `PITI_WEBHOOK_SECRET` (`.dev.vars.example`, `check-bundle-secrets.mjs`). Human steps: `docs/SETUP_HUMAN.md` 3d. Locally without them, the hosted-page fake runs as for DOKU.
- **Fake:** `FakePitiApi` (`piti-fake.ts`) answers create (with idempotent replay), get, list by reference and simulate, and builds webhooks signed exactly as Piti signs them.
- **Digital products** (D-130) work with Piti, since it is a hosted page.
- **Tests:** `packages/core/src/billing/piti.test.ts` (signature vs Node's HMAC, header parsing, the 5-minute window both ways, tamper/wrong secret/other mode, request shape, idempotent replay, status by id and by reference, key/mode guard); `apps/api/test/piti.test.ts` (paid flow on D1, dedupe by event id, retry until confirmed, unauthorized grants nothing, missed-webhook fallback, wiring).

## D-141: Founder price safe to switch on, and founder renewal (2026-12-07)

- **Why.** cpns-app wants D-116's founder price (Rp29rb / Rp59rb for the first 300 buyers of each plan, then Rp39rb / Rp79rb) live before 5 Jan 2027, and its spec wants founder buyers to keep their price when they renew. With `pricing.founderPrice` on, 6 template tests failed in a product repo, so the build session left it off.
- **The 6 failing tests were wrong, not the code.** All in `apps/api/test/` (account, attribution, billing-api, economics, marketing, pakasir-routes): they asserted `plan.priceIdr` as the amount charged, which only holds with founder prices off. They now assert what the server charged: `priceNow(plan)` (test helper, the real `currentPrice` for a new buyer) before checkout, or the payment row's `amountIdr` (purchase/renewal event values, CAPI value, ROAS revenue). Template tests now pass with founder prices on or off, at any limit (D-078).
- **Turbo now hashes `product.config.ts`** (`globalDependencies` in `turbo.json`). Before, only the app's build listed it, so after switching a config setting `pnpm test` / `typecheck` in api, core and config could replay cached results from the old config: that hid these failures locally until `--force`.
- **Founder renewal: `pricing.founderRenewal`** (boolean, default false).
  - A buyer who has a **paid** payment for a plan at exactly that plan's `founder.priceIdr` is charged the founder price again for that plan (`paidFounderPrice`, `currentPrice(db, plan, founderPrice, { founderRenewal, userId })`, `startCheckout({ founderRenewal })`). The amount is still decided only on the server at checkout.
  - It holds after the slots are gone and **also with `founderPrice` switched off**, so a product can close new founder sales (and drop "Harga founder" from /harga) while founders keep their price. It needs the plan's `founder` to stay in the config.
  - **Per plan.** A 1-month founder buying the 3-month plan gets that plan's founder price only while its own slots last.
  - **Matched by amount.** Changing a plan's `founder.priceIdr` ends renewal at the old price for everyone (their payments no longer match). Refunded or failed payments don't count (status `paid` only). The payment survives account deletion de-identified, so a deleted-and-recreated account is a new buyer.
  - Alternative rejected: a `founder` flag stored on the user or entitlement. It needs a migration and a second source of truth; the paid payment row already says what was paid.
- **Slots count buyers, not payments.** `founderSlotsLeft` counts distinct `userId`s paid at the founder price (was: payments). Without this, each founder renewal would use another of the 300 slots. This also changes D-116 with renewal off: a buyer who pays the founder price twice while slots are open uses one slot. De-identified payments (account deletion, D-018) keep a unique `deleted:<uuid>` each, so they still count once.
- **What buyers see.** `GET /api/pricing` reads the session when `founderRenewal` is on (still public, `no-store`): for a founder, `founder: { priceIdr, left, kept: true }` and that price. The app fetches it when `founderPrice` **or** `founderRenewal` is on, and shows "Harga founder kamu tetap berlaku" (`pricing.founderKept`, id + en) instead of the slots left. The site's static /harga is unchanged.
- **Tests:** `plan-pricing.test.ts` (renewal on after the limit, no second slot used, others and signed-out pay normal, kept with founderPrice off, off = normal price, per plan, a changed founder price no longer matches); `plan-pricing-api.test.ts` (signed-in founder sees `kept` and is charged the founder price, another buyer isn't); `plan-cards-render.test.tsx` (the kept label); config defaults. Full suite run with `founderPrice` + `founderRenewal` on and with both off.

## D-142: The site's top nav is product-owned (`apps/site/src/features/SiteHeader.astro`) (2026-12-07)

- **Why.** lolostes (cpns-app) wants its own playful, interactive nav instead of the plain "Harga / FAQ / Masuk" links. The header lived in `Base.astro`, which products must not edit.
- **Choice: a product-owned file, like the app's `features/slots.tsx` (D-054).** `Base.astro` always renders `src/features/SiteHeader.astro`; the template ships it with today's header, so every other product's HTML is unchanged (checked by diffing the built pages). The sync's existing `apps/*/src/features/**` → Product rule covers it. Rejected: a named `<slot name="header">` in Base: every page would have to pass it, and the pages (`index.astro`, `harga.astro`, core pages) would all need product edits; and an "if the file exists" glob, which adds magic for no gain over a default file.
- **What core keeps.**
  - The "Langsung ke konten" skip link, rendered by Base before the header (now `focus:z-[100]`, so a sticky product header can't cover it).
  - Ad landers (`minimal`): Base renders its own logo-only header and **never** the product's, so a product nav can't add a second way forward to a lander (D-035).
  - Props from `src/lib/header.ts` (`SiteHeaderProps`, built by `siteHeaderProps(path)`): `homeUrl`, `appUrl`, `path` (current page, for an active link) and `signIn` (`{ href, "data-event": "signup_started" }`, spread onto "Masuk"). Analytics, consent and the app-link decoration stay in Base and work on whatever links the header renders.
  - `src/components/HeaderBrand.astro`: the logo/name home link from `brand.header` (D-096), used by both headers.
- **Guarded by `apps/site/test/build.test.ts`:** on `/`, `/harga/`, `/kontak/` the skip link comes before `<header>` and the header has at least one `/sign-in` link, each with `data-event="signup_started"`; every lander's header has exactly one link (home) and no sign-in.
- **Rules for a product's header** (in the file's comment): a `<header>` element, `{...signIn}` on "Masuk", 44 px tap targets, the page's CTA stays the one filled button (D-077), client code as a bundled `<script>` only (CSP), no trackers (D-034).

## D-143: The smoke test waits about 2 minutes, with a growing delay, before a rollback (2026-12-07)

- **Why.** On cpns-app (2026-12-07), `wrangler deploy` succeeded for 66fb325, but `/api/health` on workers.dev kept answering with the previous commit for the whole smoke-test window (10 attempts × 3 s ≈ 30 s). The check failed, CI rolled back a good release and opened an incident. The next deploy, with the same steps, passed. So the cause was a slow edge rollout, not a broken deploy.
- **Decision.** `scripts/smoke-test.mjs` waits between attempts using `retryDelays` (`scripts/smoke-backoff.mjs`).
  - Defaults: 20 attempts; the first wait is 2 s, growing ×1.25 and capped at 8 s, about 2 minutes in total.
  - A version that is live at once still passes on attempt 1, so a healthy deploy is no slower.
  - New flag `--max-delay-ms`. `deploy.yml` passes `--attempts 20` (the rollback drill keeps 2), and the PR preview and site smoke tests use the same defaults.
- **Not changed.** What is checked (`smoke-checks*.json`), the commit match, the automatic rollback and the incident issue. A version that never goes live still fails, after about 2 minutes instead of 30 s.
- **Alternative rejected:** polling Cloudflare's deployment API for rollout status. It adds a token scope and API coupling, while the commit check is what proves users get the new version.
- **Tests:** `scripts/smoke-backoff.test.mjs` (the total stays between 100 and 150 s, the waits grow and are capped, the drill's 2 attempts wait once, and the flags are honoured).

## D-144: Desktop sidebar for the signed-in app, opt-in with `nav.desktop: "side"` (2026-12-08)

- **Why.** lolostes (cpns-app) wanted a left sidebar on desktop web, like most study dashboards. The layout (`(app)/_layout.tsx`, `core/nav/product-nav.tsx`) is core, and slots could only restyle the bottom tabs, so a product could not do it.
- **Decision.**
  - `product.nav.desktop`: `"top"` (default, today's bar) or `"side"`.
  - `navPlacement(width, hasProductTabs, desktop)` in `core/nav/tabs.ts` is a pure helper. No product tabs: top. Under 768 px: bottom. With `"side"` from 1024 px: side. Otherwise: top. The 768–1023 px tablet range keeps the top bar, because a 240 px sidebar leaves too little room there.
  - `SideNav` (240 px) shows the product name, the same tabs (`nav-*` test ids, D-087), the center action with `placement: "side"`, and a new display-only `sideNavFooter` slot at the bottom.
- **Not changed.** Tabs, their order, Akun/Admin rules, phones, native, and every product that leaves the default.
- **Left out:** hiding the sidebar on focus screens (an exam timer). A per-route rule can come later if a product needs it.
- **Tests:** `nav.test.ts` (placement at each width boundary), `nav-render.test.tsx` (the sidebar finds tabs by target and navigates).

## D-145: Article JSON-LD on SEO pages, and a descriptive /harga title (2026-12-09)

- **Why.** The first product's SEO/AEO audit (lolostes) found that articles carried only `FAQPage` data, so search engines and AI answer engines had no headline, date or publisher to cite. It also found that `/harga` was titled "Harga | <name>", which matches no search.
- **Article.** `articleLd()` in `apps/site/src/lib/jsonld.ts` builds the data from the page's front matter. There is no `datePublished`, because the schema has only `updated`. The author is the product as an Organization, since articles have no named writers, and inventing people is ruled out.
- **Title.** `/harga` reads "Harga <name>: paket <lengths>", matching how people search ("harga lolostes"). Base's rule changed from "equals the name" to "includes the name" so the brand isn't printed twice. A product page whose title already contains the name now loses its suffix, which is the intent.

## D-146: A static first paint inside #root (2026-12-09)

- **Why.** The web app showed a blank page until its ~1.6 MB entry bundle downloaded and ran. lolostes measured first paint at 4.1 s on a throttled phone. That is the first thing an ad visitor sees.
- **Decision.** The generated `index.html` puts a splash in `#root`: the product name and icon on the brand background. React's root render replaces it, so no code removes it and nothing changes on native.
  - Inline styles are allowed by the existing CSP (`style-src 'unsafe-inline'`, which react-native-web needs).
  - The font is the system stack, so nothing waits for a web font.
- **Not done here.** Shrinking the bundle itself (code splitting, lazy screens). It is the bigger, riskier change, so it gets its own decision if the splash isn't enough.

## D-147: The signup row keeps its device and campaign, a signup step in the funnel, and site CTAs to the quiz (2026-12-09)

- **Why (found in lolostes, cpns-app).** Five funnel and attribution gaps:
  1. With consent before signup (D-043, `consentPlacement: "quiz_last"`, D-074), the first signed-in `/api/me` records `signup_completed` (D-122) before the app posts `/api/attribution`, which runs only once the signed-in area renders. The row had `anon_id` and `utm_campaign` null. The same held for `/consent` (default placement): the signed-in area renders after it. So per-campaign signups were wrong, the row fell out of the sequential funnel, and Meta CAPI's `fbc` lost its fbclid fallback.
  2. The funnel went `first_result → paywall_view`, so the drop at sign-up was invisible.
  3. The template home's hero and closing CTAs sent `signup_started` to `/sign-in`, not `cta_tap` to the quiz like a lander.
  4. The SEO article's CTA did the same.
  5. The quiz runner sent `quiz_start` again when a visitor who had finished came back to the summary (e.g. after sign-in), inflating the step.
- **Decision.**
  1. **The server attaches the device's touch before it records the signup** (`attachDeviceTouch` in `apps/api/src/core/signup.ts`, called by `completeSignup`, so both `/me` and `/consents`). It's done on the server, not by reordering the app's requests, because the order isn't the app's to guarantee (a reload, an old bundle, native). Source, in order:
     - the `x-touch` header (URI-encoded JSON of the device's touch), which the web app now sends with `/me` and `/consents` (`touchHeaders()`); ignored unless its anonId is the `x-anon-id`;
     - else the device's earliest first-party funnel event (`touchFromEvents`: UTM source, campaign, content, time);
     - else the bare device id.
     First touch still wins. Only when the stored row came from the **same device** does the app's later `/api/attribution` fill fields it lacked (fbclid, utm_medium, landing path; the earlier first-seen time). The signup row now also keeps `utm_content`.
  2. **`signup_completed` is a funnel step** (`FUNNEL_STEPS`, between `first_result` and `paywall_view`). `funnelSteps()` puts it after `first_result` when the product has a public entry screen where visitors get a result before signing up (`funnel.anonymousEntry`, D-042/D-043; lolostes' Cek Level), else before it (the quiz leads to sign-in). D-038's rule is unchanged: a visitor counts at a step only if they reached the step before. Labels: "Daftar" / "Sign-up" in `/admin` and the bot's `/funnel`. New default benchmark `signup_completed: 0.4` (a starting point, like the others); `/funnel-diagnose` names it the **Sign-up** layer.
  3. **Home CTAs** go to `${appUrl}/quiz` with `data-event="cta_tap"` (`/quiz` itself goes on to sign-in, or the public entry, for a product without a quiz). The header's "Masuk" keeps `signup_started` (D-142).
  4. **The article CTA** does the same, with the same `appUrl` helper.
  5. **`quiz_start` once per run.** The stored progress keeps `startedAt`; a run that has it (or answers from before this change) doesn't start again, after a reload or back on the summary.
- **No migration.** The columns already exist.
- **Tests.** API: the signup row has anonId, source, campaign and content from `x-touch` (and fbclid on the attribution), from the device's events with only `x-anon-id` (the later post fills, never overwrites), and on `/consent`, where another device's touch is ignored. The funnel has the signup step, counted only after the step before; `funnelSteps` orders it per config. Core: the step's place in `FUNNEL_STEPS`. Site build: every link into `/quiz` carries `cta_tap`, and the article CTA leads there. App: one `quiz_start` across a reload and a return to the summary.

## D-148: A product may ship no ad landers (2026-12-09)

- A product can send every ad to its home page and delete `apps/site/src/content/landers/*`. The site still builds (Astro only warns about the empty collection), and the lander build test checks nothing when there are none.
- First user: lolostes, whose founder chose one landing page with one headline for every ad. Attribution per ad still comes from `utm_content` on the ad link (D-033), so /admin keeps its per-ad funnel.
- The scent rule for products that do ship landers is unchanged.

## D-149: Public share pages at /s/*, product-owned (2026-12-09)

- **Why (found in lolostes, cpns-app).** A shared score link lived at `/api/practice/skor/<id>` (P-036), because the Worker ran first only for `/`, `/api/*` and `/_expo/static/*`; every other path got the app's shell, which can't carry per-link og: tags. The link people paste into WhatsApp was long and said "api".
- **Decision.**
  - `wrangler.jsonc` `run_worker_first` gains `"/s/*"`, a prefix reserved for **product-owned public share pages**.
  - Core mounts `sharePages` from `apps/api/src/features/share-pages.ts` (product-owned, like `user-data.ts`) at `/s`. The template's router is empty.
  - What the product's router answers gets the same strict headers as `/api/*` (CSP `default-src 'none'`, `frame-ancestors 'none'`, nosniff, HSTS, CORP same-origin): such a page is tags plus a meta refresh or a link into the app, with no scripts or styles.
  - A path it doesn't answer goes to `ASSETS.fetch` unchanged: the app's shell with its `_headers`, exactly what `/s/...` returned before. So the template (and any product without share pages) behaves as before; only `/s` itself stays assets-first.
  - No session middleware: these pages are public. Anything paid stays behind `requireAccess()` under `/api`.
- **Tests.** `apps/api/test/share-pages.test.ts`, with the product's router mocked so it holds in every product: a mounted page and its image answer with the strict headers; an unanswered path, and every path with the empty default router, is the shell, without the API's CSP.

## D-150: Mayar as a payment provider (2026-12-12)

- **Why.** Erdi chose Mayar (mayar.id) for lolostes (cpns-app) for now. Piti still needs documents he doesn't want to finish yet, and Outlearn and erdiAI already sell through Mayar. Piti stays in the template and in cpns-app's code, so switching back is one config line.
- **Docs read 2026-12-12:** `docs.mayar.id/api-reference-v2/` (introduction, migration-from-v1, reqpayment/create, reqpayment/detail, invoice/create, webhook/history, webhook/new-history, rate-limit) and `docs.mayar.id/integration/webhook`. Headless API **V2** only: V1 stopped on 1 Oct 2026. Cross-checked with the Mayar integration already live in `mp-intelligence/products/ratio-webinar` (`src/mayar.js`).
- **Shape.** `MayarProvider` (`packages/core/src/billing/mayar.ts`), a hosted-page provider like DOKU and Piti. `payments: { provider: "mayar", methods: [...] }`. The channels on Mayar's page are the ones switched on in the Mayar dashboard (the API's `paymentMethod` only changes the code it returns). So `methods` only names what the site and /pricing show, as on Duitku and DOKU (D-017): `QRIS`, `VIRTUAL_ACCOUNT`, `DANA`, `SHOPEEPAY`, `OVO`, `GOPAY`, `LINKAJA`. It is never sent to Mayar. (First version: `["any"]`, which the site printed as "Bayar dengan any". Fixed the same day.)
  - **Checkout:** a *single payment request*, `POST /hl/v2/payments/create` with `Authorization: Bearer <Read & Write key>`. The body is `name` (item or "Langganan <plan>"), `amount`, `email`, `description` (with our payment id), `expiredAt` (our pending window, ISO), `redirectUrl` (the return page) and `extraData {paymentId, planId}`. Redirect to `data.link`; `providerRef` = `data.id`. An invoice (`/invoices/create`) needs the buyer's mobile number, which the template doesn't collect, so it isn't used. Mayar documents that a payment request may refuse `redirectUrl` with a 400. Then we create it again without one: the buyer comes back by hand, and the status fallback settles the payment.
  - **Envelope:** every answer is `{statusCode, messages, data}`. The body `statusCode` is authoritative (Mayar sometimes answers HTTP 200 with another code, e.g. a 429 duplicate).
  - **Webhook** (`/api/webhooks/mayar?token=<MAYAR_WEBHOOK_TOKEN>`): **Mayar signs nothing** (no header, no HMAC, nothing documented), so the URL carries our own random token, at least 32 characters, compared in constant time. A missing or wrong token answers 401 and alerts the owner (D-112). A request with the right token whose body is not a payment event (the dashboard's Test, whose shape isn't documented) is acknowledged with 200 and ignored. The body is `{event, data: {id, transactionId, transactionStatus, productId, …}}`, and `data.productId` is the payment request id. Mayar never echoes our payment id, so `handleWebhook` now finds the payment by `(provider, providerRef)` when `paymentId` is empty. That pair is already unique in `payments`, and no schema change was needed. `eventKey` = `event:transactionId:transactionStatus:productId`, since Mayar sends no event id. Membership and other events name no payment and are acknowledged and ignored, as is another product's sale on the same Mayar account.
  - **Entitlement** only through `handleWebhook`: the token-checked hint, then `GET /hl/v2/payments/{id}` must say `paid` **with our amount**, never on the body alone. A paid answer with another amount is treated as failed, so it never grants. A `paid` hint Mayar doesn't confirm yet answers 503 so Mayar retries.
  - **Missed webhook:** `statusFallbackMs` = 30 s, the D-128 fallback (return page, "Saya sudah bayar", cron), within Mayar's 50 requests a minute per key. A Mayar account has **one** webhook URL. If it points at another product, lolostes still settles through this fallback.
  - **Status map:** paid → paid; closed/expired → expired (a late paid still settles); failed/cancelled → failed; unpaid and anything else → pending.
- **Sandbox only by default.** The `MAYAR_MODE` var is `"sandbox"` in `wrangler.jsonc`, in both environments. The provider uses `api.mayar.id` (live money) only when `MAYAR_MODE` is `"live"` **and** `APP_ENV` is production; otherwise it uses `api.mayar.io` (sandbox, keys from web.mayar.io). Sandbox and live are separate Mayar sites with separate keys, so a live key against the sandbox API is refused by Mayar and payments answer 503 instead of charging. Mayar's `POST /payments/simulate` is sandbox-only, but its body is undocumented, so it isn't wrapped. Test payments are made on Mayar's sandbox page.
- **Secrets:** `MAYAR_API_KEY` and `MAYAR_WEBHOOK_TOKEN` are listed in `.dev.vars.example` and `check-bundle-secrets.mjs`. Human steps: `docs/SETUP_HUMAN.md` 3e. Locally without them, the hosted-page fake runs as for DOKU.
- **Fake:** `FakeMayarApi` (`mayar-fake.ts`) answers create (with an optional `redirectUrl` refusal) and detail in Mayar's envelope, and builds payment.received deliveries shaped like Mayar's webhook history samples.
- **Digital products** (D-130) work with Mayar, since it is a hosted page.
- **Tests:**
  - `packages/core/src/billing/mayar.test.ts`: key and token guard, sandbox vs live base URL, request shape, the `redirectUrl` refusal retry, body statusCode authority, token checks, event mapping, status by id, amount mismatch, closed → expired.
  - `apps/api/test/mayar.test.ts`: paid flow on D1 found by providerRef, dedupe, no token grants nothing, retry until confirmed, another product's sale ignored, missed-webhook fallback, wiring.

## D-151: A product draws its own link-preview card; OG images shrink for WhatsApp (2026-12-12)

- **Why.** The default Open Graph card is the product name and page title on the primary colour. A product with a mascot, photos or a hero style had no way to show them when a link is shared to WhatsApp or social apps without editing a template page (`apps/site/src/pages/og/[slug].png.ts`).
- **Hook.** A product may add `apps/site/src/features/og.ts` exporting `ogCard: OgCard` (type in `apps/site/src/lib/og.ts`). It gets `{ slug, title, kind: home | page | legal | seo, product, publicFile }` and returns a satori element tree plus its fonts. `publicFile` reads from the site's `public/` folder (fonts, photos). The endpoint finds the file with `import.meta.glob`, so a product without it keeps the default card. Per-article cards come for free: `kind: "seo"` with the article title.
- **Size.** resvg's PNG of a card with a photo is ~400 KB, and WhatsApp drops large preview images. The endpoint now re-encodes with sharp as a palette PNG (quality 90): a photo card goes from ~385 KB to ~90 KB with no visible banding; text-only cards are a few KB. `sharp` 0.35.5 becomes a direct dependency of `@factory/site`, the version the workspace already pins (D-021 override).
- **App shell.** The app's `index.html` (D-127) now carries `og:image` = `https://<domain.site>/og/home.png`, plus width/height and `twitter:card`, once the product has a domain. On one domain (D-068) a shared `https://<domain>/` is fetched from the app Worker, and it showed no image before. Without a domain, still no image: the site's workers.dev URL isn't known at theme time.

## D-152: A founder price may end at a set time; savings round down (2026-12-12)

- **Why.** The founder price (D-116) only ended after `limit` buyers. lolostes wanted a "Diskon Tahun Baru" that ends on 31 January 23:59 WIB, with no buyer cap, and the normal price back on its own, with no deploy.
- **Config.** `founder: { priceIdr, limit?, endsAt?, label? }`, which needs a limit, an end or both. `endsAt` is an ISO time with its offset (`"2027-01-31T23:59:59+07:00"`), so the moment is unambiguous; `label` names the offer (default "Harga founder"). The struck-through price is still the plan's `priceIdr`: the real price after the offer, never a made-up one.
- **Server.** `currentPrice(db, plan, founderPrice, renewal, now)` charges the offer only while `pricing.founderPrice` is on, slots are left (when there is a limit) and `now` is before `endsAt` (`founderEnded`). `startCheckout` passes its `now`. A time-only offer has `left: null`. `GET /api/pricing` adds `endsAt` and `label`. founderRenewal (D-141) is unchanged and independent: off, an offer buyer renews at the normal price.
- **Words.** App and site show "<label> · berlaku sampai 31 Januari" (`pricing.founderUntil`, `offerEndDate` in `@factory/core/pricing`: the day in WIB, month names from a table, no Intl, so native and site match), plus "· N slot tersisa" when there is a limit.
- **Static site.** A build after the end leaves the offer out. Pages built before carry `data-offer-until` / `data-offer-after` and a small script swaps to the normal price once the visitor's clock passes it; the server charges the normal price from that moment whatever the page shows.
- **Plan note.** `plan.note` (≤ 40 characters) is a short line under the plan name on /pricing and /harga, e.g. "aktif 4 bulan" for a plan named "Sampai SKD", so a label that doesn't say the length stays honest. Core plan cards show it; a planCard slot gets it as `plan.note`.
- **E2E.** `e2e/tests/plans.ts` gives `firstPlan`/`lastPlan` with `priceIdr` = what checkout charges today (the offer price while it runs), so the purchase specs hold in a product repo with an offer switched on.
- **Savings round down.** `savingVs` floors the percent, so a saving is never shown bigger than it is (Rp57.000 of Rp156.000 is 36.5%: "36%").


## D-153: /harga's saving uses the prices charged now (2026-12-12)
- **Problem.** During an offer, /harga showed "Hemat Rp57.000 (36%)" worked out from the normal prices, next to the offer price. The app's /pricing already used the live prices (Rp47.000, 40%).
- **Rule.** The highlighted plan's saving on /harga compares the prices charged now: each plan at its offer price while the offer runs (a plan without an offer at its normal price). When the offer has an end time, the normal-price saving is rendered hidden and the D-152 script swaps it in after the end.
- **Test.** `apps/site/test/build.test.ts` checks the built line against the configured plans.

## D-154: Plans bought before signing in; the browser that paid is signed in (2026-12-12)
- **Ask (lolostes, Erdi OK 2026-12-12).** "Pay first, sign in after": a multi-step paywall right after the quiz, the buyer gives an email and pays (Mayar, QRIS), and comes back signed in. Extends D-130 (account-less digital purchases) to plans.
- **Config.** `payments.guestPlans: boolean` (default false). Not with Pakasir (its method screen needs a session).
- **Flow.**
  1. `POST /api/plans/:id/guest-checkout` (per-IP limit): email, terms + privacy (marketing only if this device allowed it), touch, `next` (a path in this app only). The payment's `user_id` is a per-checkout `guest_<uuid>` with `buyer_email`, like D-130; consents and attribution hang on it. The price is the server's (founder/offer prices included).
  2. The response sets an **HttpOnly cookie** (`guest_checkout`, 24 h, path `/api/auth/guest-checkout`, Secure when deployed). Its SHA-256 is stored in Better Auth's verification table for that payment before the provider is called.
  3. The provider returns to `/beli/selesai?paymentId&k&next` (`k` = the D-130 HMAC key). The page polls `GET /api/plans/guest-status` (the D-128 missed-webhook fallback runs there too).
  4. Paid: the page calls `POST /api/auth/guest-checkout/claim` (Better Auth endpoint, origin-checked, rate-limited). It needs the cookie: the payment link or the return URL alone never signs anyone in. Single use.
- **Who gets signed in.**
  - **No account has the email:** one is created (email not verified) and signed in. It is marked; the first sign-in that proves the email (magic link, code, Google) ends every other session of that account, so someone who paid with another person's email loses the session once the owner signs in.
  - **An account already has the email:** no session is made here (that would be an account takeover for the price of a plan). The page says "Masuk pakai <email>"; the period is already on that account.
- **The period belongs to the email.** `settlePayment` grants it to the account with that email when one exists, otherwise to the guest id. Every sign-in (any device, any method) runs `claimGuestPlans`, which moves paid guest periods with that email onto the account, keeping each length and never overlapping. Receipts, the owner's ping and CAPI use the buyer's email when there is no account yet.
- **For products.** `startGuestCheckout({ planId, email, next })` (`apps/app/src/core/billing/guest-checkout.ts`) from a product's own paywall, web only.
- **Tests.** `apps/api/test/guest-plans.test.ts`: off by default; validation and `next`; cookie and return URL; paid new email → signed in, link alone refused, single use; owner's real sign-in ends the guest session; existing account → no session, period on the account; unclaimed period moves on sign-in elsewhere.

## D-155: The site serves a product's .woff2 fonts first (2026-12-12)
- **Why (lolostes launch check).** Lighthouse mobile performance 78 on the landing: eight .ttf faces at about 44 KB each, all fetched at once. The same faces as Latin-subset .woff2 are about 15 KB.
- **How.** `pnpm theme` looks for `apps/site/public/fonts/<name>.woff2` next to each `brand.tokens.fonts` file. When present, the site's `@font-face` lists it first (`format("woff2")`) and keeps the .ttf/.otf as the fallback. Config still names .ttf/.otf only: expo-font on native needs them. No new dependency: the product makes the .woff2 itself (for example `pyftsubset <font>.ttf --flavor=woff2 --unicodes=U+0000-00FF,U+2000-206F,...`) and commits it (product-owned files).
- **Tests.** `scripts/gen-theme.test.mjs`: a shipped .woff2 comes first with the .ttf as fallback; a face without one is unchanged.

## D-156: A route's own first paint: its real heading in the HTML (2026-12-12)

- **Why (lolostes launch check).** `/cek-level`, the screen every lolostes ad opens, scored 81–86 on Lighthouse mobile (production, 3 runs). LCP was 4.1–4.6 s: the LCP element is the screen's `<h1>`, and it exists only after the 426 KB (gzip) entry bundle downloads and runs. The D-146 splash paints at 0.8 s but is smaller, so it never was the LCP.
- **Decision.**
  - `apps/app/src/features/first-paint.ts` (product-owned, empty in the template) lists public routes with a message key for the heading, an optional line, and the Tailwind classes the screen already uses (`FirstPaint`, `src/core/first-paint.ts`).
  - The app's `build` runs `scripts/first-paint.mjs` after `expo export`. For each route it writes `dist/<path>.html`: the exported `index.html` (same head, CSS, scripts) with the heading and line inside `#root` instead of the splash. Workers static assets serve `/cek-level` (any query string) from `cek-level.html`; every other path still gets `index.html`. React replaces `#root` on its first render, as with D-146. Native never reads any of it.
  - **The static heading must measure what the real one does.** Chrome takes a later element as the new LCP only if it is larger. Two things made the real heading larger, and each put LCP back at ~4 s locally:
    - react-native-web's `<Text>` has `white-space: pre-wrap`, so a wrapped line keeps its trailing space (+7 px). The first paint sets the same.
    - The heading's web font: painted first in the fallback font, the static heading measured 184 px wide, the real one 217 px once Bricolage loaded (3 runs: 100, 89, 100). So the faces the heading and line use (read from the app's compiled CSS, e.g. `font-heading-800` → `Bricolage Grotesque_800`) get an `@font-face` with `font-display: block` and a `<link rel="preload">` on that page only. Same family name as expo-font's, so React's heading uses the already-loaded face.
  - The face is the product's .woff2 from `apps/site/public/fonts` when it ships one (D-155), copied to `/_expo/static/fonts/<name>.<md5>.woff2` (immutable cache, D-138; under `/_expo` so a one-domain product whose `/fonts` belongs to the site still gets it from the app), with the exported .ttf as fallback.
  - The build fails on a path that isn't lowercase segments, `/`, a duplicate, a missing message key, or a path that is already a file in `dist`.
- **Measured (lolostes build, `wrangler dev`, Lighthouse 13.5.0 mobile):** before 86–87 (LCP 3.9–4.1 s); with the first paint and its font 99–100 over 5 runs (FCP 0.8 s, LCP 1.2–1.4 s, CLS 0). Accessibility unchanged at 100: it's audited after React has rendered.
- **Not taken (measured, not needed for 90).**
  - Splitting more code out of the public routes: with the heading in the HTML, LCP no longer waits for the bundle; TBT stays 70–140 ms. Lighthouse still lists ~228 KB unused JS. The D-059 guard is unchanged.
  - .woff2 for every app font on web: they load after the bundle (expo-font) and are off the LCP path now. Only the first paint's own faces use .woff2.
- **Tests.** `scripts/first-paint.test.mjs`: the heading, line and classes replace the splash with head and scripts unchanged; escaping; defaults without classes; the font face, preload and `pre-wrap`; reading faces from the compiled CSS; every refusal; the repo's own list builds against its messages and `index.html`.

## D-157: The first paint's font is inlined, not preloaded (2026-12-13)

- **Why (lolostes production).** After D-156, /cek-level still scored 74–80 (LCP 4.2–4.4 s) on about half of warm Lighthouse runs, 98–99 on the rest. The heading's face was a preloaded URL with `font-display: block`, so the static heading painted only once the font arrived. When the bundle ran and React replaced `#root` first, the static heading was never painted. React's heading was then the only heading candidate, and Lighthouse's simulation placed it after the bundle. Reproduced on production by delaying the .woff2 1.5 s: the LCP entries were the static line (2,583) and then React's heading (19,096, not in `#first-paint`); without the delay, the static heading (19,096) was the only entry.
- **Decision.** The face is inlined into that page's `<style>` as a `data:` URI (CSP `font-src` already allows `data:`), still `font-display: block`. Nothing can race it: the heading paints in the first frame, in its real font, at the real heading's size. No preload, and no copy under `/_expo/static/fonts`. Source: the product's .woff2 in `apps/site/public/fonts` (D-155), else the bundled .ttf/.otf from `apps/app/assets/fonts`.
- **Cost.** lolostes' `cek-level.html` grows from about 3 KB to 37 KB raw / 27 KB gzip (one 24 KB .woff2). Only on first-paint routes, and only for the faces the heading and line use.
- **Measured.** Local (lolostes build, `wrangler dev`): the static heading paints at 64–104 ms real time in 3/3 runs, and Lighthouse mobile scores 99–100 in 5/5 runs.
- **Tests.** `scripts/first-paint.test.mjs`: the face is a `data:` URI (woff2 or ttf), the head is unchanged (no preload).

## D-158: CAPI honours the consent ticked at a guest checkout (2026-12-13)
- **Bug (lolostes, Erdi's first real purchase).** A plan bought before signing in (D-154) records the consents and the CAPI checkout context on its guest id. When the email already has an account, `settlePayment` moves the payment onto that account, and `sendPaymentConversion` checked marketing consent on the account only. Unless the account had granted marketing on its own, the context was dropped and no Purchase reached Meta.
- **Fix.** A processed outcome that moved a guest payment carries `fromGuest` (the guest id). `sendPaymentConversion({ guestId })` accepts marketing consent on the account **or** on that guest id (ticked at this very checkout, minutes earlier), and falls back to the guest's attribution for `fbc`. Withdrawal still works: the context row only exists when marketing was granted at checkout, and the Pixel/CAPI stay off once the choice is "denied" on the device.
- **Test.** `apps/api/test/guest-plans.test.ts`: existing account without marketing, guest checkout with marketing → no Purchase without the guest id, Purchase with it.

## D-159: Lead from the first result, in the browser and through CAPI (2026-12-18)
- **Why (lolostes ads).** Meta campaigns optimise for Lead; a product whose first result isn't the core quiz (lolostes: Cek Peluang Lolos) never sent one, and the server sent only Purchase and CompleteRegistration.
- **How.** `metaLead(eventId)` (`apps/app/src/core/marketing`, native no-op) for a product's own first result: with a "granted" choice on this device and in production, it loads the Pixel if needed, fires `Lead` with `eventID`, and posts `POST /api/meta/lead` {eventId, sourceUrl, marketing: "granted", fbp, fbc}. The API (rate-limited per IP, 204 always) sends the same `Lead` through CAPI with the same `event_id`, so Meta counts it once: the session's email when signed in, otherwise no email and the device id (`anon:<id>`) as external_id, plus fbp/fbc, IP and user agent. Only for a page on this app's host.
- **Consent.** The device's choice is the basis, exactly as for the browser Pixel (D-034): no "granted", no Lead from either side.
- **`capiEvent`** takes `email` as optional (left out of `user_data` when missing) and `quiz_complete` (Lead).
- **Tests.** `meta.test.ts`: Lead without an account has no `em`; `marketing.test.ts`: the endpoint refuses a body without the granted choice and answers 204 without CAPI.

## D-160: Retired plans, kept for checkouts already started (2026-12-18)
- **Why (lolostes one plan).** A product that stops selling a plan can't delete it from `product.config.ts`: a checkout opened before the deploy and paid after it would then settle with an unknown plan id and grant nothing.
- **How.** `plans[].retired: true` (optional). `forSale(plans)` from `@factory/config` drops retired plans; it's used wherever a plan is offered or a checkout starts: `/api/pricing`, `/api/billing/checkout`, the guest checkout, the app's plan list, the site's pricing table, JSON-LD offers, `planList` and the lander's cheapest price. Settlement, webhooks, renewals, cron and admin keep reading every plan, so a pending payment for a retired plan still grants what was paid, and existing access is untouched.
- **Rules.** At least one plan must be for sale; a retired plan can't be the highlighted one. With a single plan for sale, neither the site nor the app shows the "Paling hemat" badge (there is nothing to compare).
- **Template tests in product repos** read plans for sale only (`helpers.ts` firstPlan/lastPlan, `security`, `guest-plans`, the site's build test), so a product with a retired plan still passes (D-028).
- **Tests.** `packages/config` (schema rules, `forSale`), `plan-pricing-api.test.ts` (hidden from pricing, checkout refused with 400, a checkout started before retiring still grants on payment).

## D-161: Legal pages follow the product: no trial section without a trial, no "template" note once reviewed (2026-12-19)
- **Why (lolostes audit).** /syarat said "Masa coba gratis selama 7 hari" for a product with `trial.enabled: false`, and both legal pages still opened with "Dokumen ini adalah template. Wajib ditinjau…" after `legal.reviewed: true`.
- **How.** `legalBlocks()` (`apps/site/src/lib/legal.ts`) keeps one branch of `<!-- if:trial -->` … `<!-- else -->` … `<!-- endif -->` (markers on their own lines) before placeholders are filled. Syarat section 2: the trial text with a trial, "Tidak ada masa coba gratis. Paket aktif setelah pembayaran berhasil." without. The template note is an `<!-- if:draft -->` block, shown exactly when the TEMPLATE banner is (not reviewed, or not a production build). Everything else in the legal text is unchanged.
- **Tests.** `legal.test.ts` (branches, syarat has both), `build.test.ts` (the built syarat's trial line matches `trial.enabled`).


## D-162: A guest checkout's consents go with the account it creates (2026-12-19)
- **Why (lolostes in Facebook/Instagram).** The guest checkout (D-154) records terms/privacy (and marketing, if ticked) under the `guest_` buyer id. `claimGuestCheckout` created the account and moved the plan, but not the consents: a buyer who had never consented on that device paid, came back signed in, and was sent to `/consent` to tick the same boxes again. lolostes worked around it in the product (P-063, `acceptAnonymousConsents` before paying).
- **How.** `copyConsents(db, fromId, toId)` in `@factory/core/consents` copies the current (not revoked) rows, keeping type, version and original `grantedAt`, and skips any the target already holds. `claimGuestCheckout` calls it from the payment's guest id to the account it just created, before `claimGuestPlans`. A copy, not a move: CAPI still reads the guest's marketing consent (D-158).
- **Only there.** Not in `settlePayment` (a plan landing on an account that already exists) and not in `claimGuestPlans` on a later sign-in elsewhere: anyone can type someone else's email at checkout, and that person's consent is not the payer's. Those accounts consent at `/consent` as usual. The account a checkout creates is the paying browser's own (its HttpOnly cookie), which ticked the boxes.
- **Tests.** `guest-plans.test.ts`: after paying and claiming, `/api/me` has no missing consents, the account holds the checkout's three consents at the same versions and times, the guest keeps its rows, and a later sign-in copies nothing twice.

## D-163: No Google button inside in-app browsers (2026-12-19)
- **Why.** Google refuses OAuth inside Instagram/Facebook/TikTok webviews (`403 disallowed_useragent`). Core `/sign-in` hid nothing: after "Tetap di sini" on the in-app escape (D-121), the Google button was right under the email form, and tapping it was a dead end.
- **How.** `inAppBrowser()` (`apps/app/src/core/auth/in-app.web.ts`; `null` on native) is `detectInApp(navigator.userAgent)` whatever `auth.inAppEscape` says. `/sign-in` reads it once and shows Google only when it is `null`. The email link/code stays.
- **Tests.** `sign-in-google-inapp.test.tsx`: Google shown in Chrome; hidden in Facebook's browser, before and after "Tetap di sini".

## D-164: Clickwrap consent: no checkbox, a line under the main button (`legal.consentStyle: "clickwrap"`) (2026-12-19)
- **Why (lolostes "Lanyard" ad flow, cpns-app P-065; Erdi as product owner).** The first screen of an ad flow has one job: press "Cek peluang lolosku". A tick box above it cost taps and attention. Erdi decided that pressing the button agrees to Syarat & Privasi, through a linked line under it. lolostes built it in product code by calling `acceptAnonymousConsents` on the press. It belongs in core, next to "separate" and "single" (D-074).
- **How.**
  - `legal.consentStyle` takes `"clickwrap"`. `ConsentChecks` then renders only `ClickwrapLine`: "Dengan lanjut, kamu setuju Syarat & Privasi {name}." / "By continuing, you agree to the {name} Terms & Privacy.", both words links to `legalUrls` (`consent.clickwrap*` keys).
  - `consentReady(needed, checked)` replaces `canAccept` in the forms: true with clickwrap, else every box ticked. `ConsentForm` (`/consent` and the pre-signup screen) enables its button at once and puts the line under it. `useInlineConsent` reports `ticked: true`, its `row` is the line (place it under the main action), and `accept()` records without a tick. The quiz's consent step answers and records in one tap.
  - The calls are unchanged (`acceptAnonymousConsents`, `acceptConsents` on `/consent`), so the server writes the same rows at `CONSENT_VERSIONS` as with "single": audit, re-consent on a new version, export and withdrawal all work as before. Never a pre-ticked box: there is no box.
  - Marketing/Pixel consent stays a separate opt-in (D-034). Clickwrap covers only terms and privacy.
- **Health data keeps an explicit tick (UU 27/2022).** `defineProduct` refuses clickwrap with `legal.sensitiveDataConsent: true`. As a second guard, `isClickwrap(needed)` is false whenever `sensitive_data` is asked, and `ConsentChecks` falls back to the single box.
- **Tests.** `clickwrap-consent.test.tsx`: no checkbox, the line names the product and links `/syarat/` and `/privasi/`; health data falls back to one unticked box; `ConsentForm`'s button is on, the line follows it, and pressing it accepts; `useInlineConsent` is ticked and `accept()` records `terms` and `privacy`; the quiz's consent step records, then advances. Config: clickwrap accepted without health data, refused with it. E2E: `sign-in.spec` expects no box, the button on and two links with clickwrap; `support.ts` waits for "Lanjut" instead of a box.
- **Update (2026-12-19, lolostes sync).** Template tests that turn `sensitiveDataConsent` on over the product's own `legal` (`packages/config` ai providers, `apps/site` legal.test) also set `consentStyle: "single"`, so they hold in a clickwrap product, which config would otherwise refuse.

## D-165: A first paint may show its photo and a main button that works before the bundle (2026-12-19)
- **Why (lolostes ads, cpns-app P-068).** On slow 4G (150 ms, 1.6 Mbps, 4× CPU) in the Instagram webview, /cek-level's static first paint (D-156) showed only the heading at ~0.5 s; the button came with React at ~4.2 s, after the 533 KB entry bundle (2.9 s to download). Ad visitors left before there was anything to press: 110 clicks → 68 page views → 31 Mulai renders → 0 taps.
- **How.** `FirstPaint` takes optional `image` (a file under apps/app/assets, served at its exported hashed URL; `area`/`box` classes, `position`) and `cta` (`label`, `clickwrap`, `footer`/`button`/`text`/`note` classes), plus `className.page` on `#first-paint`. The button is a real `<button>`; `first-paint-tap.<hash>.js` (a file, since CSP has no inline scripts; deferred, so it runs before the bundle) records the first tap on `window.__firstPaintTap` and shows core's "Memuat…". When the screen renders it calls `takeFirstPaintTap(path)` (core/first-paint-tap, native always false) and carries the tap out. With `clickwrap` core's consent line (D-164) sits under the button with both links, so the static tap agrees exactly as the real button.
- **Pressed state and early count (lolostes-ads).** After the tap the button stays pressed (one gentle 0.97 press, a small spinner beside the label, out of the flow, still under reduced motion). `busyNote` replaces the line under it, at the same height, instead of core's "Memuat…". `beacon` sends one event at the tap to one of the app's own `/api/` paths, so a tap followed by leaving during the load is still counted. It carries the device's first touch, made exactly as `resolveTouch` makes it (stored touch wins; else the site's `aid`/`fst` or a new anonId, plus this URL's tags) and stored in `factory.touch`, where `currentTouch()` then reads it: one anonId, first-touch attribution unchanged. Sign-in's escape link (`hx`, D-121) sends and writes nothing. The script is `scripts/first-paint-tap.js` (plain ES2015, ~4 KB); a test runs it against `resolveTouch` for the same URLs.
- **Scope.** Only routes whose entry sets `image`/`cta` change; without them the HTML is byte-identical to before (no extra CSS, no script). A missing photo in the export fails the build. The button text uses the class's fallback font until React takes over; only the heading's face is inlined (D-157).

## D-166: A first paint can report what visitors touch before the app loads (2026-12-20)
- **Why (lolostes ads).** Facebook ad visitors reached Mulai (211 seen) and 63 touched the page, but 3 tapped the button and none tapped the static one (D-165). To tell "taps don't work in the Facebook browser" from "nobody wants to tap", the product needs to know what was touched, also before the app runs.
- **How.** `cta.beacon.touch: { body, detailPrefix }`. The first-paint script then reports each kind of touch once to the beacon's url: `body` plus the device's first touch (the same as D-165's, so one anonId with the app), detail `<detailPrefix>-<cta|link|photo|other>-<tap|scroll|key>`. `cta` is the static button, `photo` the first paint's image, `link` any link. It stops (and removes its listeners) once the app has replaced the page. The photo frame gets `id="first-paint-photo"`.
- **Scope.** Off unless the entry sets `touch`. A test runs the script: one event per kind, the same anonId and ad tags, nothing after the app takes over.

## D-167: The first paint's button presses at touchend (2026-12-20)
- **Why (lolostes, cpns-app P-071).** Facebook's in-app browser on Android mostly never sends the `click` after a touch: ad visitors touched the button about 24 times for 2 clicks. The static button (D-165) listened only for `click`, so its taps were lost as well; a simulated visit with the click dropped never pressed it.
- **How.** `first-paint-tap.js`: a touch that starts and ends on `#first-paint-cta` (≤12 px, ≤2 s, lifted over the button) presses it at `touchend` and calls `preventDefault()`, so the click that may follow can't press anything else once the app is up. Drags and long holds press nothing. Mouse and keyboard keep the click. With `beacon.touch` (D-166) the script also reports `up` (finger lifted) and `click`, so a product sees which touches never became clicks.

## D-168: A first paint can offer choices as real links (2026-12-20)
- **Why (lolostes, Erdi).** Ad visitors in Facebook's in-app browser touch the static button and the app's buttons, but the taps often never become clicks or starts. lolostes puts its first question ("Kamu cowok atau cewek?") on page 1, and its two answers must work even if no script runs: real `<a href>` links in the static HTML.
- **How.** `cta.choices: [{ value, label }]` with `cta.param` renders `<div id="first-paint-cta" role="group">` (side by side) with one `<a href="<path>?<param>=<value>" data-choice>` per choice (classes `choices`, `button`, `text`), plus optional `cta.prompt` above and `cta.clickwrapText` (a product message with {terms}/{privacy}) for the consent line. Without script the link opens the screen with the choice in the URL. With the script (D-165/D-167): each link gets this page's query (ad tags) added; a tap (click, or touchend within 20 px / 2 s) stays on the page, marks the link pressed (`:active` and after: scale .96), leaves `{ id, choice }` for the app (`takeFirstPaintPick(path)`, `takeFirstPaintTap` unchanged), sends the beacon with detail "-<value>", and follows the link if the app hasn't taken over within 10 s. Touch reports name the choice ("touch-s-cewek-up").
- **Photos.** A choice may carry `image: { asset, position? }` (a file under apps/app/assets, hashed like the page image). Then the photo and the button under it are one link (classes `choice` for the column, `photo` for the frame, then `button` and `text`), so tapping the photo picks too and the static page needs no other image (lolostes: a cowok photo and a cewek photo side by side).
- **Also.** D-167's touch slop is 20 px (was 12) and its hold limit uses the events' own times.

## D-169: The static page says why a touch pressed nothing; a choice's photo can carry a mark (2026-12-20)
- **Why (lolostes, Erdi).** Real ad visitors touched page 1's choices but none picked. The app logged why (swipes over 80 px, touches the browser took), but the static page only logged "tap"/"up". And big photos read as a feed image, not as something to pick.
- **How.** `first-paint-tap.js` sends, once per reason, with the touch beacon (`cta.beacon.touch`): `<prefix>-<what>-rej-moved-<20|40|80|160>` (a drag over 20 px, bucketed like the app's), `-rej-long-<s>` (held over 2 s), `-rej-off` (lifted off it), and `-cancel` (touchcancel: the browser took the touch). `cta.className.mark`: an empty `<span aria-hidden>` over each choice's photo (a ring, a chip), styled by the product.

## D-170: The static page measures a touch on the screen, and allows 40 px within 1 s (2026-12-20)
- **Why (lolostes).** In Facebook's and Instagram's browsers the page can shift under a still finger (their bar hides or shows). That moves clientX/Y but not screenX/Y, so a tap could read as an 80+ px drag.
- **How.** `first-paint-tap.js` measures movement with `screenX/Y` (client coordinates where those are missing). A press is up to 20 px within 2 s (as before), or up to 40 px within 1 s, still ending on the same button or choice. Rejections keep their D-169 names, bucketed by the screen distance.

## D-171: A search title and description for the app; a first paint can show a flip tag (2026-12-21)
- **Why (lolostes, Erdi).** Every app page's <title> was just the product name ("lolostes"), and its description the tagline, so search results said nothing about what the product does. And lolostes wants a "#2027JadiPNS" split-flap tag under page 1's heading that plays on load, without moving or delaying the buttons (the touch problems of D-167 to D-170).
- **How.**
  - `product.seo: { title, description }` (optional, 10–70 and 50–170 characters): the app's <title>, meta description, og:title and og:description (gen-theme's index.html and the root layout's <Head>). Without it: name and tagline, as before. The manifest keeps the tagline.
  - First paint `tag: { before?, flip?: { from, to }, mark?, className?: { tag, mark } }`: a line under the body. The flip's two words share one grid cell, so the final width is reserved from the first paint; the old word turns away, the new one turns in, then a highlighter (`className.mark`, e.g. "bg-accent"; `className.markText` the word's colour) sweeps in behind `mark`. CSS transforms only, about 1 s, no reflow; reduced motion shows the end state. The old word is aria-hidden. The tap script marks the page as seen (`window.__firstPaintSeen`) and `firstPaintSeen(path)` (core/first-paint-tap) tells the screen, so it shows the tag's end state instead of playing it twice.

## D-173: A static first paint per experiment arm (2026-12-21)
- **Why.** lolostes tests a different first screen for its paid-ad visitors (P-085). The static first paint (D-156) is one file per path, so a visitor in the other arm would see the control first, and then the app's screen would jump to theirs. It also had no taps before the bundle.
- **What.** A path may have one entry per arm: `arm` plus the same `experiment` { name, variants, when } on each. `when` limits the experiment to first touches with the listed `utm_medium` / `utm_source`. The page holds the control arm (the first variant, which everyone outside the experiment gets) in #root and the other arms in `<template>`s. `first-paint-arm.js` runs twice, parser-blocking:
  - before #root, it reads or makes the touch exactly as the tap script does, computes the arm and sets `<html data-fp-arm>`; CSS then hides the control's paint when another arm is due;
  - after the templates, it swaps that arm into #root.

  The tap script comes once, after the swap, and adds `arm` to its beacons. The rule is `armFor` in `@factory/core/experiments` (FNV-1a, as D-094), and a test runs the script against it. The app reads the static page's pick with `firstPaintArm()` and applies `armFor` itself when there was none (native, in-app navigation).
- **Why not product.config `experiments`.** That one tags every visitor's events, including those outside `when`. This first-paint experiment is the product's own, and the product's events carry its arm.
- A `cta.choices[]` entry may carry its own `className` { button, text }, so a static yes/no pair can look like the app's outline "no" beside a filled "yes".
- D-172 is unused (template #200 was closed).

## D-174: Meta InitiateCheckout through CAPI; test visits never reach Meta (2026-12-22)
- **Why (lolostes, Erdi).** A hard-sell ad set optimizes for Lead and sales instead of landing page views. It needs a Lead when the quiz starts and an InitiateCheckout when the plan shows, both through the Pixel and the Conversions API with one event id. Test visits (`utm_content=qa-…`, the factory's convention) must not train the ads.
- **What.**
  - `metaCheckout(eventId, planId)` in core/marketing (web) sends InitiateCheckout like `metaLead` (D-159): only with a "granted" choice on this device, in production. The Pixel gets the plan's price from product.config. The server takes `event: "checkout_start"` and `planId` on `/api/meta/lead` and values the event at its own `currentPrice` (never a number from the browser). An unknown or retired plan sends nothing. The endpoint still refuses any other event: purchases stay server-only.
  - After `metaCheckout`, a plain `metaTrack("checkout_start")` on the same page load is dropped. That is the pay button's `track("checkout_start")`, which would count a second InitiateCheckout without an id.
  - `metaLead` and `metaCheckout` return whether they went, so a product can count "once per visitor".
  - A Purchase/Renewal through CAPI carries `custom_data.order_id` = the payment id (also its event id).
  - Test visits: `isQaContent(utm_content)` in `@factory/core/meta`. When the first touch's `utm_content` starts with "qa-":
    - the site's layout and the app's `initMarketing` load no Pixel (the banner still asks, so the ask can be tested);
    - `metaTrack`, `metaLead` and `metaCheckout` do nothing;
    - the server sends no CompleteRegistration and no Purchase/Renewal when the payment's or the user's attribution says "qa-".
- **Where a product fires them** is its own choice (lolostes: Lead at the first question, InitiateCheckout when its paket screen shows, P-086).

## D-175: A consent "card" ask; each choice says where it was made (2026-12-22)
- **Why (lolostes, Erdi).** /admin showed 360 asked, 4% Izinkan, 90% no choice: the slim bar is easy to ignore. lolostes tries a friendlier card on the site plus an ask inside its own flow, and needs /admin to tell the two apart.
- **What.**
  - `siteAskMode: "card"`: a white card floating 12 px from the sides and 14 px from the bottom, with the product's picture (`consent.image`, a site path), a bold title, the body with the policy link, and two equal 50 px buttons (✓ on Izinkan; `allowStyle: "primary"` fills it with the accent). It never blocks the page and never hides by itself; there is no ✕. It starts below the edge and slides up after 1.5 s or the first scroll, whichever comes first, with a small overshoot. With prefers-reduced-motion it is just shown.
  - The page's main CTA wins: an element marked `data-consent-clear` that would sit under the card pushes the card down by the overlap (recomputed on scroll and resize). The body gets bottom padding so the page's end stays reachable.
  - The app banner (D-107) draws the same card in "card" mode, with the product's picture from the `consentBannerArt` slot.
  - Where: `consent_granted`/`consent_denied` carry `step` = `CONSENT_WHERE` from `@factory/core/analytics` (bar 1 = site ask, flow 2 = a product's own in-flow ask, banner 3 = the app banner). It reuses the `funnel_events.step` column: no migration. `computeConsent` adds `byWhere` (each device's latest choice and where it was made); /admin's "Izin iklan" card shows it in one line. Older events without a step count as "other".
- **Wording.** D-107 still holds: the product's words say what is turned on and why, a policy link, two equal one-tap buttons, nothing pre-chosen.

## D-176: A plan's access can end no earlier than a date (2026-12-23)

- **Why (found in lolostes, cpns-app).** "Sampai SKD" was sold as 3 months from payment. Someone buying late would lose access before the exam the plan is named for, so the copy "Akses sampai SKD" was only true for early buyers.
- **Decision.** The optional plan field `accessUntil` takes an ISO time with its offset, e.g. "2027-02-21T23:59:59+07:00". A payment then grants until the later of its months (+ bonus) and that instant: `nextPeriod`'s `atLeastUntil`, passed by `settlePayment` through `grantFromPayment`.
  - "Extends, never overlaps" still holds: the period starts at the later of now and the current expiry. Only its end can move later.
  - Price and label don't change. Store purchases (RevenueCat) keep the store's own period.
- **Config.** Written once in product.config, next to the plan; never a date in logic.

## D-177: A site visit counts only once the page is seen (2026-12-24)
- **Why (lolostes, 24 Dec).** Ads to the site's home: /admin counted 400 visitors for a campaign with 173 link clicks. The site sent `site_view`/`lp_view` (and the Pixel/OpenPanel page view) as soon as its script ran, and Instagram's and Facebook's in-app browsers load an ad's destination hidden. lolostes had found the same on its app page (cpns-app P-068) and fixed it there only.
- **Decision.** `@factory/core/analytics/visible`'s `whenSeen` runs the page view once the document is visible (at once if it already is, on the first `visibilitychange` to visible otherwise, never for a page never shown). Base.astro sends the visit row, OpenPanel's event, the Pixel's event and `consent_shown` from it. A page that loaded hidden and was then opened sends its visit with `step` = `VISIT_LOADED_HIDDEN` (1), so a preload that became a real visit can still be told apart; no schema change. Clicks (`cta_tap`) are unchanged.
- **Effect.** Visits drop toward the ad's landing page views; old rows stay as they are, so compare days from this release on.

## D-178: A second tap reopens the open checkout; "busy" and the failure reason (2026-12-25)
- **Why.** lolostes, 24 Dec: a buyer tapped pay again within a minute of an earlier checkout. Mayar refused the new payment request ("Duplicate request detected. Please wait 1 minute", HTTP 429), the payment was marked failed with no reason kept, and the buyer saw only "try again". Mayar's dashboard had 2 of the buyer's 4 checkouts.
- **Reuse.** `startCheckout` first looks for the same buyer's open checkout: same guest email (lower-cased) for a checkout without an account, else the same user; same provider, plan and amount; `pending` with a provider ref and a stored hosted page (`payments.checkout_url`, new); made under 60 minutes ago with at least 5 minutes left. It returns that payment (`reused: true`) instead of calling the provider. A guest's return proof is written again for it (the earlier one replaced): the browser tapping now is the one paying. Our own checkout screen (Pakasir's charge, D-092) stores no page, so it never reuses.
- **Busy.** A provider throws `ProviderBusyError` (core billing) when it refuses for now: Mayar's 429 or 409. The checkout routes then answer 429 `{ error: "provider_busy", retryAfterSec: 60 }` instead of 502 `provider_error`. Core's plan cards say so and retry once by themselves (`busyRetryMs`, at most 90 s); `startGuestCheckout` returns the code and wait for a product's own screen.
- **Reason.** A failed checkout keeps `{ "error": "<provider message, 500 chars>" }` in `raw_payload`; /admin's recent payments show it next to the failed payment.

## D-179: Test runs stay out of the dashboard's visitors and sources (2026-12-26)
- **Why.** lolostes's "Sumber pengunjung" listed "meta / qa-leak" with 15 visitors: Playwright runs against the live site, tagged as every test is (`utm_campaign` / `utm_content` starting `qa-`). They inflated visitors and made a fake ad row.
- **Decision.** `loadDashboard` drops funnel events whose utm_campaign or utm_content starts with `qa-` (case-insensitive, `isTestTraffic`) before any count: visitors, conversion, the series and the sources table. Real campaigns never start with `qa-`. Other views (funnel export, economics) are unchanged.

## D-180: A passing fault at the provider is tried again inside the buyer's one tap (2026-12-30)
- **Why.** lolostes, 26 to 29 Dec: Mayar refused 3 of 20 checkouts (HTTP 401 "Unauthorized" twice, 502 once) with a key and data that worked on the buyer's next tap. Each time the buyer saw an error at the moment of paying. Those taps came 20 and 26 s later, which is how long the buyers took to tap again, not how long Mayar needed. How fast it recovers isn't known.
- **Where.** On the server, in `startCheckout`, so every way to pay gets it: one tap is one request, one rate-limiter hit and one payment row. Clients must not retry on top of it. A Worker has no time limit while the client is connected, and waiting uses no CPU time.
- **What is tried again.** A provider throws `ProviderTemporaryError` for a fault that usually passes: for Mayar a 401, a 5xx, a dropped connection or no answer within 8 s. A 400 or any other refusal is asked once. 429 and 409 stay `ProviderBusyError` (D-178), asked once. A missing key is still 503 at once. A key that is really revoked also answers 401, so it costs four tries per tap, then fails.
- **When.** `CHECKOUT_RETRY_AT_MS`: tries start 0, 1, 4 and 11 s after the tap (Erdi, 30 Dec: "ok, ubah ke 11 detik dulu"; a first version also tried at 25 s). These are fixed start times, so slow answers skip a try instead of stretching the wait. Refused every time: about 11 s in total. If the provider hangs: at most `CHECKOUT_MAX_MS`, 20 s, look-ups included (a create gets 8 s, a look-up 2.5 s, and the last create only what is left). The times kept on each payment (below) tell whether 11 s is long enough.
- **Never two checkouts.** One try at a time, always for the same payment. After a 5xx or no answer Mayar may have made the payment request with only the answer lost. So before each next try, and after the last, `findCheckout` lists Mayar's 50 newest unpaid requests and looks for our payment id (it is in the description) with the same amount. Found: that page is used, nothing new is made. Not found: the next try. A "duplicate" refusal after such a fault also looks once more, then answers busy.
  - What is left: if that look-up fails too and Mayar did make the first one, a second request can exist at Mayar. The buyer is only ever sent to one.
- **Limits.** At most 4 creates and 4 look-ups per tap (Mayar allows 50 requests a minute per key).
- **/admin.** The row reads "failed" with the reason while it waits, and opens again when a try works, so a buyer who leaves meanwhile counts as failed. `raw_payload` keeps every refused try with its time (`checkout: { refused: [{ atMs, error }], okAtMs }`), also after the payment is paid or expires. Recent payments show "Berhasil setelah 11 detik, sempat ditolak 3×: <reason>", or the count next to a failed one's reason. No migration.
- **Dev and E2E.** The fake provider refuses "tolakN-…@example.com" N times.
