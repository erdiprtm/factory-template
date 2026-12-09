import { Hono } from "hono";
import type { Bindings } from "../index";

// PRODUCT-OWNED (D-149): the product's public share pages, mounted by core at /s, so a shared link
// is short (`https://<host>/s/<id>`) instead of living under /api. /s/* runs the Worker first
// (wrangler.jsonc run_worker_first); every response from this router gets the same strict headers
// as /api/* (CSP default-src 'none', no framing): an HTML page here has no scripts or styles of its
// own, only tags (og:, twitter:) and, for browsers, a meta refresh or link into the app.
// A path this router doesn't answer is the app's shell, as before /s/* ran worker-first.
// Example: .get("/:id", (c) => c.html(...)) answers /s/<id>; .get("/:id/image.png", ...) its image.
// Public: no session. Never put anything here that needs requireAccess().
export const sharePages = new Hono<{ Bindings: Bindings }>();
