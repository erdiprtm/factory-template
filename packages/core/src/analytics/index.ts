// Standard analytics events, identical names in every product (FACTORY_BLUEPRINT.md Section 9).
// Product features add their own, prefixed with `feature_`. Never send PII in properties.

/**
 * The paid-ads funnel (sell engine, D-033), the same names in every product:
 * ad → lander → quiz → first result → paywall → checkout → purchase → renewal.
 * purchase, renewal and refund come from the server only (webhook / admin), never the browser.
 */
export const FUNNEL_EVENTS = [
  // A visit (D-117): any site page that isn't an ad lander (home, /harga, articles). Organic visitors
  // (a bio link) count as visitors next to lp_view, first-party only; it maps to no Meta event.
  "site_view",
  "lp_view",
  "cta_tap",
  "quiz_start",
  "quiz_step",
  "quiz_complete",
  "first_result",
  "paywall_view",
  "checkout_start",
  // A one-time digital purchase's buy page was shown (D-133, /beli/<id>). First-party only.
  "buy_view",
  "purchase",
  "renewal",
  "refund",
  // The "iklan/marketing" consent ask (D-107): shown once per device, then the choice. First-party
  // only, so /admin can measure the consent rate per campaign and A/B arm.
  "consent_shown",
  "consent_granted",
  "consent_denied",
] as const;
export type FunnelEvent = (typeof FUNNEL_EVENTS)[number];

/**
 * Where a consent choice was made (D-175), sent as the consent event's `step`: the site's ask,
 * a product's own ask inside its flow, or the app's banner. /admin splits the choices by it.
 */
export const CONSENT_WHERE = { bar: 1, flow: 2, banner: 3 } as const;
export type ConsentWhere = keyof typeof CONSENT_WHERE;
export const consentWhereOf = (step: number | null | undefined): ConsentWhere | "other" =>
  (Object.keys(CONSENT_WHERE) as ConsentWhere[]).find((k) => CONSENT_WHERE[k] === step) ?? "other";

/** Funnel events a browser may report (first-party POST /api/events). */
export const CLIENT_FUNNEL_EVENTS = [
  "site_view",
  "lp_view",
  "cta_tap",
  "quiz_start",
  "quiz_step",
  "quiz_complete",
  "first_result",
  "paywall_view",
  "checkout_start",
  "buy_view",
  "consent_shown",
  "consent_granted",
  "consent_denied",
] as const satisfies readonly FunnelEvent[];
export type ClientFunnelEvent = (typeof CLIENT_FUNNEL_EVENTS)[number];

/**
 * The ordered steps /admin's funnel view converts between (quiz_step repeats, so it's left out).
 * signup_completed (D-147) is the server's once-per-account signup row (D-122): here it follows the
 * first result, as in "pay for proof" (D-042/D-043); the API moves it before first_result for a
 * product whose visitors sign up right after the quiz (`funnelSteps`).
 */
export const FUNNEL_STEPS = [
  "lp_view",
  "cta_tap",
  "quiz_start",
  "quiz_complete",
  "first_result",
  "signup_completed",
  "paywall_view",
  "checkout_start",
  "purchase",
] as const satisfies readonly (FunnelEvent | "signup_completed")[];
export type FunnelStep = (typeof FUNNEL_STEPS)[number];

export const isClientFunnelEvent = (event: string): event is ClientFunnelEvent =>
  (CLIENT_FUNNEL_EVENTS as readonly string[]).includes(event);

export const STANDARD_EVENTS = [
  ...FUNNEL_EVENTS,
  "pricing_view",
  "signup_started",
  "signup_completed",
  "trial_started",
  "payment_failed",
  "renewal_reminder_sent",
  "renewal_clicked",
  "entitlement_expired",
  "account_deleted",
  // Web-to-app funnel (Section 6b)
  "app_cta_shown",
  "app_store_clicked",
  "app_signed_in",
  // Installable web app (D-080): the "Pasang" card, the browser's install, opens from the home screen
  "pwa_prompt_shown",
  "pwa_prompt_accepted",
  "pwa_prompt_dismissed",
  "pwa_installed",
  "pwa_open",
  // In-app browser escape at sign-in (D-121): offered, "Buka di browser" tapped, stayed in the app
  "inapp_escape_shown",
  "inapp_escape_tapped",
  "inapp_escape_stayed",
  // One-time digital purchases (D-130): the purchase (server), and the download link used
  "product_purchase",
  "product_download",
] as const;

export type StandardEvent = (typeof STANDARD_EVENTS)[number];
export type FeatureEvent = `feature_${string}`;
export type AnalyticsEvent = StandardEvent | FeatureEvent;
export type EventProps = Record<string, string | number | boolean | null>;

export interface AnalyticsProvider {
  track(event: AnalyticsEvent, props?: EventProps): void | Promise<void>;
}

const PII_KEYS = /^(e-?mail|name|full_?name|first_?name|last_?name|phone|address|nik|ktp|npwp|token|password|ip)$/i;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const PHONE = /(\+62|\b0)8\d{7,11}\b/;

export function isValidEvent(event: string): event is AnalyticsEvent {
  return (STANDARD_EVENTS as readonly string[]).includes(event) || /^feature_[a-z0-9_]+$/.test(event);
}

/** Drops properties that look like personal data, so a careless call can't leak PII. */
export function scrubProps(props: EventProps = {}): EventProps {
  const clean: EventProps = {};
  for (const [k, v] of Object.entries(props)) {
    if (PII_KEYS.test(k)) continue;
    if (typeof v === "string" && (EMAIL.test(v) || PHONE.test(v))) continue;
    clean[k] = v;
  }
  return clean;
}

/** Wraps a provider with validation + PII scrubbing. Unknown event names are dropped (and warned in dev). */
export function createAnalytics(provider: AnalyticsProvider, opts: { dev?: boolean } = {}) {
  return {
    track(event: AnalyticsEvent, props?: EventProps) {
      if (!isValidEvent(event)) {
        if (opts.dev) console.warn(`[analytics] unknown event "${event}" (use a standard name or feature_*)`);
        return;
      }
      return provider.track(event, scrubProps(props));
    },
  };
}

/** Used when no analytics is configured (local dev, tests, products before Phase 7 setup). */
export const noopAnalytics: AnalyticsProvider = { track() {} };

/** The part of an OpenPanel client (`@openpanel/web` `OpenPanel`) this adapter uses. */
export type OpenPanelLike = { track(name: string, properties?: Record<string, unknown>): unknown };

/** AnalyticsProvider over OpenPanel. Wrap it with createAnalytics so names are checked and PII scrubbed. */
export function openPanelProvider(op: OpenPanelLike): AnalyticsProvider {
  return {
    track(event, props) {
      void op.track(event, props);
    },
  };
}

/**
 * Server-side events (webhook, cron) to OpenPanel's HTTP API: things the browser can't see
 * reliably, like a payment confirmed after the user closed the tab. Same name check and PII
 * scrubbing as the browser; the user is identified by the opaque profileId only. Never throws:
 * analytics must not break a webhook or the cron.
 */
export function openPanelServer(opts: {
  clientId: string;
  clientSecret: string;
  apiUrl?: string;
  fetchImpl?: typeof fetch;
}) {
  const send = opts.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  return {
    async track(event: AnalyticsEvent, props?: EventProps, profileId?: string): Promise<void> {
      if (!isValidEvent(event)) return;
      try {
        await send(`${opts.apiUrl ?? "https://api.openpanel.dev"}/track`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "openpanel-client-id": opts.clientId,
            "openpanel-client-secret": opts.clientSecret,
          },
          body: JSON.stringify({ type: "track", payload: { name: event, profileId, properties: scrubProps(props) } }),
        });
      } catch {
        // Dropped on purpose: analytics is best effort.
      }
    },
  };
}

export type ServerAnalytics = ReturnType<typeof openPanelServer>;

/** Used when no OpenPanel secret is configured (local dev, tests, previews). */
export const noopServerAnalytics: ServerAnalytics = { track: async () => {} };
