// TEMPLATE-OWNED (D-156): the shape of a static first paint for a public route. The product lists
// its own in src/features/first-paint.ts. `pnpm build` (scripts/first-paint.mjs) writes each one as
// dist/<path>.html: the app's index.html with the route's real heading and intro inside #root, so a
// phone sees them (and Lighthouse counts them as the largest paint) before the bundle runs. React
// replaces #root's children on its first render, as with the D-146 splash. Web only: native never
// reads this file, and no app code imports it.
import type { FeatureMessages } from "../features/messages";

/** A product message key (src/features/messages.ts), shown in the default locale. */
export type FirstPaintKey = keyof FeatureMessages;

export type FirstPaint = {
  /** The public route, e.g. "/cek-level". Not "/", which the Worker answers (D-068). */
  path: `/${string}`;
  /** The screen's heading (an <h1>): usually the same key the screen renders as its title. */
  title: FirstPaintKey;
  /** The line under it, if the screen has one. */
  body?: FirstPaintKey;
  /**
   * Tailwind classes the screen already uses (so they are in the app's CSS), to make the first paint
   * look like the screen: `screen` the column inside the page (default: like core's <Screen>),
   * `block` the box around the heading, `title`, `body`. Without them: the heading and line on the
   * brand background in the system font. A bundled font the title or line uses (font-heading-800)
   * is inlined into this page (D-157), so the heading paints once at the size the real one will have.
   */
  className?: { screen?: string; block?: string; title?: string; body?: string };
};
