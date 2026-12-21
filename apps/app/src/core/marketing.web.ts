// Web: Meta Pixel behind the "iklan/marketing" consent (UU PDP, D-034). Production only, like
// OpenPanel. No choice yet → no Pixel; the banner asks. The choice can come from the site's CTA
// link (?mc=1|0) so a visitor isn't asked twice, and is recorded in the consents table at sign-in.
// A test visit (first-touch utm_content "qa-…", D-174) never loads the Pixel or sends an event.
import {
  type BrowserCapiEvent,
  choiceFromParam,
  isQaContent,
  loadPixel,
  MARKETING_KEY,
  MARKETING_PARAM,
  type MarketingChoice,
  parseChoice,
  pixelTrack,
  readFbCookies,
} from "@factory/core/meta/events";
import product from "../../../../product.config";
import { apiBaseUrl } from "./api-base";
import { currentTouch } from "./attribution";
import { deployInfo } from "./deploy-env";

type Stored = { choice: MarketingChoice; synced: boolean };
const listeners = new Set<() => void>();
let active: Promise<boolean> | null = null;

function read(): Stored | null {
  try {
    const raw = JSON.parse(window.localStorage.getItem(MARKETING_KEY) ?? "null") as Partial<Stored> | null;
    const choice = parseChoice(raw?.choice);
    return choice ? { choice, synced: raw?.synced === true } : null;
  } catch {
    return null;
  }
}
function write(s: Stored): void {
  try {
    window.localStorage.setItem(MARKETING_KEY, JSON.stringify(s));
  } catch {}
  for (const l of listeners) l();
}

/** Whether this build tracks for ads at all: a Pixel ID and a production deploy. */
export function marketingActive(): Promise<boolean> {
  active ??= (async () => Boolean(product.marketing.metaPixelId) && (await deployInfo()).env === "production")();
  return active;
}

/** This device's choice; the first call adopts one handed over by the site's link. */
export function marketingChoice(): MarketingChoice | null {
  const stored = read();
  if (stored) return stored.choice;
  const handed = choiceFromParam(new URL(window.location.href).searchParams.get(MARKETING_PARAM));
  if (handed) write({ choice: handed, synced: false });
  return handed;
}

/** Tells the banner to look again (e.g. the first result just appeared, D-107). */
export function notifyMarketingChange(): void {
  for (const l of listeners) l();
}

export function onMarketingChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A test visit: its first touch's utm_content starts with "qa-" (D-174). Nothing reaches Meta. */
export function qaVisit(): boolean {
  return isQaContent(currentTouch()?.utm_content);
}

/** Starts the Pixel if the user said yes (root layout). */
export async function initMarketing(): Promise<void> {
  const pixelId = product.marketing.metaPixelId;
  if (pixelId && !qaVisit() && marketingChoice() === "granted" && (await marketingActive())) loadPixel(pixelId);
}

/** Records a choice on this device; `synced` once the API has it too. Withdrawing stops the Pixel on next load. */
export function setMarketingChoice(choice: MarketingChoice, synced = false): void {
  write({ choice, synced });
  void initMarketing();
}

/** After sign-in: a choice made before signup goes to the API once; after that the account's wins. */
export async function syncMarketingConsent(serverGranted: boolean): Promise<void> {
  const stored = read();
  if (stored && !stored.synced) {
    const res = await fetch(`${apiBaseUrl()}/api/consents/marketing`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ granted: stored.choice === "granted" }),
    }).catch(() => null);
    if (res?.ok) write({ ...stored, synced: true });
    return;
  }
  const server: MarketingChoice = serverGranted ? "granted" : "denied";
  if (!stored ? serverGranted : stored.choice !== server) setMarketingChoice(server, true);
}

// Events already sent with an id through metaServerEvent on this page load: a later plain
// metaTrack of the same event (core's track("checkout_start") on the pay button) would count twice.
const sentWithId = new Set<string>();

/** Mapped funnel events to the Pixel (a no-op without consent: the Pixel isn't loaded). */
export function metaTrack(event: string, params?: { value?: number; currency?: "IDR" }, eventId?: string): void {
  if (qaVisit() || (!eventId && sentWithId.has(event))) return;
  pixelTrack(event, params, eventId);
}

/** The Pixel's cookies, sent with checkout so the server's CAPI event matches this browser. */
export function fbIds(): { fbp?: string; fbc?: string } {
  return readFbCookies(document.cookie);
}

/**
 * One event through both the Pixel and the server's CAPI, sharing `eventId` so Meta counts it once
 * (D-159, D-174). Only with a "granted" choice on this device, in production, never on a test visit.
 * A checkout's value: the plan's price here, the server's own price there. Returns whether it went.
 */
async function metaServerEvent(event: BrowserCapiEvent, eventId: string, planId?: string): Promise<boolean> {
  if (qaVisit() || marketingChoice() !== "granted" || !(await marketingActive())) return false;
  await initMarketing();
  const plan = planId ? product.plans.find((p) => p.id === planId) : undefined;
  if (event === "checkout_start" && !plan) return false;
  sentWithId.add(event);
  pixelTrack(event, plan ? { value: plan.priceIdr, currency: "IDR" } : {}, eventId);
  await fetch(`${apiBaseUrl()}/api/meta/lead`, {
    method: "POST",
    credentials: "include",
    keepalive: true,
    headers: {
      "content-type": "application/json",
      ...(currentTouch()?.anonId ? { "x-anon-id": currentTouch()?.anonId as string } : {}),
    },
    body: JSON.stringify({
      eventId,
      event,
      ...(plan ? { planId: plan.id } : {}),
      sourceUrl: window.location.href,
      marketing: "granted",
      ...fbIds(),
    }),
  }).catch(() => null);
  return true;
}

/** A Lead (D-159): a product's own moment (its first result, or the quiz's first answer, D-174). */
export async function metaLead(eventId: string): Promise<boolean> {
  return metaServerEvent("quiz_complete", eventId);
}

/** InitiateCheckout (D-174) when a product shows its plan, valued at the plan's price. */
export async function metaCheckout(eventId: string, planId: string): Promise<boolean> {
  return metaServerEvent("checkout_start", eventId, planId);
}
