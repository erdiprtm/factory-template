import { config } from "@factory/config/product";
import {
  attributionFor,
  isAnonId,
  recordSignupCompleted,
  saveAttribution,
  signupEventId,
  type Touch,
  touchFromEvents,
} from "@factory/core/attribution";
import { missingConsents, requiredConsents } from "@factory/core/consents";
import type { Db } from "@factory/core/entitlements";
import { capiEvent, cleanFbId, fbcFromClick, isQaContent, readFbCookies, sendCapi } from "@factory/core/meta";
import { z } from "zod";
import { type AnalyticsEnv, experiment, serverAnalytics } from "./analytics";
import { capiOptions, hasMarketingConsent, type MarketingEnv } from "./marketing";

/**
 * Accounts created before D-122 got signup_completed from the browser's /consent screen, so only
 * newer accounts are counted here: the first deploy doesn't report old users as new signups.
 */
export const SIGNUP_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The device's touch as the app sends it (POST /api/attribution, and the x-touch header, D-147). */
export const touchBody = z.object({
  anonId: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  firstSeenAt: z.int().positive(),
  landingPath: z.string().max(300).optional(),
  utm_source: z.string().max(100).optional(),
  utm_medium: z.string().max(100).optional(),
  utm_campaign: z.string().max(200).optional(),
  utm_content: z.string().max(200).optional(),
  fbclid: z.string().max(500).optional(),
});

/** The touch in a request's `x-touch` header (URI-encoded JSON), only when it's this device's. */
function headerTouch(request: Request, anonId: string): Touch | null {
  const raw = request.headers.get("x-touch");
  if (!raw || raw.length > 4000) return null;
  try {
    const parsed = touchBody.safeParse(JSON.parse(decodeURIComponent(raw)));
    return parsed.success && parsed.data.anonId === anonId ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Attaches this device's touch to the account before its signup is recorded (D-147). The app posts
 * /api/attribution only once the signed-in area renders, which is after the first /me (consent given
 * before signup, D-043/D-074) and after /consent. Without this, signup_completed had no device and
 * no campaign. The touch comes from the x-touch header the app sends with /me and /consents, else
 * from the device's own funnel events (x-anon-id), else the bare device id; the app's later post
 * fills what's missing.
 */
export async function attachDeviceTouch(db: Db, userId: string, request: Request): Promise<void> {
  const anonId = request.headers.get("x-anon-id");
  if (!isAnonId(anonId) || (await attributionFor(db, userId))) return;
  const touch = headerTouch(request, anonId) ??
    (await touchFromEvents(db, anonId)) ?? { anonId, firstSeenAt: Date.now() };
  await saveAttribution(db, userId, touch);
}

/**
 * signup_completed (Meta CompleteRegistration), from the server, once per account (D-122): when the
 * account first has every required consent, given on /consent or before signup on this device
 * (D-043, moved over at /me). Recorded first-party, sent to OpenPanel, and to Meta's CAPI with
 * marketing consent. Returns the event id, so the browser's Pixel sends the same one and Meta
 * counts it once; null when nothing was recorded now.
 */
export async function completeSignup(
  env: AnalyticsEnv & MarketingEnv,
  db: Db,
  user: { id: string; email: string; createdAt: Date | string },
  request: Request,
  background: (work: Promise<unknown>) => Promise<void>,
  now = new Date(),
): Promise<string | null> {
  if (now.getTime() - new Date(user.createdAt).getTime() > SIGNUP_WINDOW_MS) return null;
  if ((await missingConsents(db, user.id, requiredConsents(config.legal))).length > 0) return null;
  await attachDeviceTouch(db, user.id, request);
  const { recorded, tag, attribution } = await recordSignupCompleted(db, { userId: user.id, experiment }, now);
  if (!recorded) return null;
  const eventId = signupEventId(user.id);
  await background(serverAnalytics(env).track("signup_completed", { ...tag }, user.id));
  const capi = capiOptions(env);
  const userAgent = request.headers.get("user-agent");
  // A test visit (first-touch utm_content "qa-…", D-174) never reaches Meta.
  if (capi && userAgent && !isQaContent(attribution?.utmContent) && (await hasMarketingConsent(db, user.id))) {
    const cookies = readFbCookies(request.headers.get("cookie") ?? "");
    const fbc =
      cleanFbId(cookies.fbc) ??
      (attribution?.fbclid ? fbcFromClick(attribution.fbclid, attribution.firstSeenAt.getTime()) : null);
    const event = await capiEvent({
      event: "signup_completed",
      eventId,
      eventTime: now,
      eventSourceUrl: new URL("/", request.url).toString(),
      email: user.email,
      userId: user.id,
      fbp: cleanFbId(cookies.fbp),
      fbc,
      clientIp: request.headers.get("cf-connecting-ip"),
      userAgent,
    });
    await background(sendCapi(capi, [event]));
  }
  return eventId;
}
