// Meta Lead from the server (D-159): the browser's first result (a finished quiz or a product's
// own first result) also reaches Meta through the Conversions API, deduplicated with the Pixel's
// Lead by the same event id. Only when the device's marketing choice is "granted" (the same basis
// the Pixel fires on, D-034) and CAPI is configured. Never blocks the visitor: 204 either way.
import { capiEvent, cleanFbId, readFbCookies, sendCapi } from "@factory/core/meta";
import { anonKey } from "@factory/core/quota";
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
  fbp: z.string().max(600).optional(),
  fbc: z.string().max(600).optional(),
});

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
    const user = await readSessionUser(c.env, c.req.raw).catch(() => null);
    const anonId = anonIdOf(c);
    const userId = user?.id ?? (anonId ? anonKey(anonId) : `lead:${parsed.data.eventId}`);
    const cookies = readFbCookies(c.req.header("cookie") ?? "");
    const event = await capiEvent({
      event: "quiz_complete",
      eventId: parsed.data.eventId,
      eventTime: new Date(),
      eventSourceUrl: parsed.data.sourceUrl,
      email: user?.email,
      userId,
      fbp: cleanFbId(parsed.data.fbp) ?? cookies.fbp ?? null,
      fbc: cleanFbId(parsed.data.fbc) ?? cookies.fbc ?? null,
      clientIp: c.req.header("cf-connecting-ip") ?? null,
      userAgent,
    });
    const work = sendCapi(opts, [event]);
    try {
      c.executionCtx.waitUntil(work);
    } catch {
      await work;
    }
    return c.body(null, 204);
  });
