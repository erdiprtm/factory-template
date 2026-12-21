// Meta events from the browser through the server (D-159, D-174): a product's Lead and its
// InitiateCheckout also reach Meta through the Conversions API, deduplicated with the Pixel's
// event by the same event id. Only when the device's marketing choice is "granted" (the same basis
// the Pixel fires on, D-034) and CAPI is configured. A test visit ("qa-…") never calls this (the
// app skips it). Never blocks the visitor: 204 either way.
import { config } from "@factory/config/product";
import { currentPrice } from "@factory/core/billing";
import {
  BROWSER_CAPI_EVENTS,
  type BrowserCapiEvent,
  capiEvent,
  cleanFbId,
  readFbCookies,
  sendCapi,
} from "@factory/core/meta";
import { anonKey } from "@factory/core/quota";
import { schema } from "@factory/db";
import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import { z } from "zod";
import type { Bindings } from "../index";
import { anonIdOf } from "./access";
import { capiOptions } from "./marketing";
import { clientIp, rateLimit } from "./rate-limit";
import { readSessionUser } from "./session";

const leadBody = z.object({
  eventId: z.string().regex(/^[\w-]{6,100}$/),
  sourceUrl: z.string().url().max(2000),
  marketing: z.literal("granted"),
  /** Lead (quiz_complete) unless said otherwise; checkout_start needs the plan (D-174). */
  event: z.enum(BROWSER_CAPI_EVENTS).default("quiz_complete"),
  planId: z.string().max(100).optional(),
  fbp: z.string().max(600).optional(),
  fbc: z.string().max(600).optional(),
});

/**
 * The event as Meta gets it. A checkout's value is the plan's price as the server charges it
 * (never a number from the browser); an unknown or retired plan sends nothing (null).
 */
export async function browserCapiEvent(input: {
  event: BrowserCapiEvent;
  eventId: string;
  sourceUrl: string;
  planPriceIdr?: number;
  email?: string;
  userId: string;
  fbp?: string | null;
  fbc?: string | null;
  clientIp?: string | null;
  userAgent: string;
  now?: Date;
}) {
  if (input.event === "checkout_start" && input.planPriceIdr === undefined) return null;
  return capiEvent({
    event: input.event,
    eventId: input.eventId,
    eventTime: input.now ?? new Date(),
    eventSourceUrl: input.sourceUrl,
    email: input.email,
    userId: input.userId,
    ...(input.event === "checkout_start" ? { valueIdr: input.planPriceIdr } : {}),
    fbp: input.fbp ?? null,
    fbc: input.fbc ?? null,
    clientIp: input.clientIp ?? null,
    userAgent: input.userAgent,
  });
}

export const metaLeadRoutes = new Hono<{ Bindings: Bindings }>()
  .use("/meta/lead", rateLimit("EVENTS_LIMITER", clientIp))
  .post("/meta/lead", async (c) => {
    const parsed = leadBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_body" as const }, 400);
    const opts = capiOptions(c.env);
    const userAgent = c.req.header("user-agent");
    if (!opts || !userAgent) return c.body(null, 204);
    // The event's page must be this app (no Lead for someone else's URL).
    if (new URL(parsed.data.sourceUrl).host !== new URL(c.req.url).host) return c.body(null, 204);
    const plan =
      parsed.data.event === "checkout_start"
        ? config.plans.find((p) => p.id === parsed.data.planId && !p.retired)
        : undefined;
    const planPriceIdr = plan
      ? (await currentPrice(drizzle(c.env.DB, { schema }), plan, config.pricing.founderPrice)).priceIdr
      : undefined;
    const user = await readSessionUser(c.env, c.req.raw).catch(() => null);
    const anonId = anonIdOf(c);
    const userId = user?.id ?? (anonId ? anonKey(anonId) : `lead:${parsed.data.eventId}`);
    const cookies = readFbCookies(c.req.header("cookie") ?? "");
    const event = await browserCapiEvent({
      event: parsed.data.event,
      eventId: parsed.data.eventId,
      sourceUrl: parsed.data.sourceUrl,
      planPriceIdr,
      email: user?.email,
      userId,
      fbp: cleanFbId(parsed.data.fbp) ?? cookies.fbp ?? null,
      fbc: cleanFbId(parsed.data.fbc) ?? cookies.fbc ?? null,
      clientIp: c.req.header("cf-connecting-ip") ?? null,
      userAgent,
    });
    if (!event) return c.body(null, 204);
    const work = sendCapi(opts, [event]);
    try {
      c.executionCtx.waitUntil(work);
    } catch {
      await work;
    }
    return c.body(null, 204);
  });
