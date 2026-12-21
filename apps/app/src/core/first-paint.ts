// TEMPLATE-OWNED (D-156): the shape of a static first paint for a public route. The product lists
// its own in src/features/first-paint.ts. `pnpm build` (scripts/first-paint.mjs) writes each one as
// dist/<path>.html: the app's index.html with the route's real heading and intro inside #root, so a
// phone sees them (and Lighthouse counts them as the largest paint) before the bundle runs. React
// replaces #root's children on its first render, as with the D-146 splash. A route may also show its
// photo and a main button that works before the bundle (D-165). Web only: native never reads this
// file, and no app code imports it.
import type { FeatureMessages } from "../features/messages";

/** A product message key (src/features/messages.ts), shown in the default locale. */
export type FirstPaintKey = keyof FeatureMessages;

export type FirstPaint = {
  /** The public route, e.g. "/cek-level". Not "/", which the Worker answers (D-068). */
  path: `/${string}`;
  /**
   * An A/B arm (D-173): list one entry per arm of `experiment` with the same path. Visitors outside
   * the experiment (no touch, or `when` doesn't match their first touch) get the first variant's.
   * The page picks the arm before it paints (scripts/first-paint-arm.js, the rule of `armFor` in
   * @factory/core/experiments), so the control never flashes for another arm; the app reads the
   * same arm with `firstPaintArm` (core/first-paint-tap) and must use the same rule.
   */
  arm?: string;
  experiment?: {
    name: string;
    variants: Record<string, number>;
    when?: { utm_medium?: string[]; utm_source?: string[] };
  };
  /** The screen's heading (an <h1>): usually the same key the screen renders as its title. */
  title: FirstPaintKey;
  /** The line under it, if the screen has one. */
  body?: FirstPaintKey;
  /**
   * A short tag under the line (D-171), e.g. "#2027JadiPNS": `before`, then `flip` (a split-flap
   * that turns `from` into `to` once on load), then `mark` with a highlighter that sweeps in behind
   * it. About 1 s, CSS only, the final size reserved from the start (the two flip words share one
   * cell), nothing else on the page moves; reduced motion shows the end state. `className.tag` the
   * line, `className.mark` the highlighter (e.g. "bg-accent"), `markText` the marked word's colour. The app shows the end state once this
   * page was seen, so the animation plays once.
   */
  tag?: {
    before?: FirstPaintKey;
    flip?: { from: FirstPaintKey; to: FirstPaintKey };
    mark?: FirstPaintKey;
    className?: { tag?: string; mark?: string; markText?: string };
  };
  /**
   * Tailwind classes the screen already uses (so they are in the app's CSS), to make the first paint
   * look like the screen: `screen` the column inside the page (default: like core's <Screen>),
   * `block` the box around the heading, `title`, `body`. Without them: the heading and line on the
   * brand background in the system font. A bundled font the title or line uses (font-heading-800)
   * is inlined into this page (D-157), so the heading paints once at the size the real one will have.
   */
  className?: { page?: string; screen?: string; block?: string; title?: string; body?: string };
  /**
   * A photo under the heading (D-165), from apps/app/assets ("lanyard/hero.webp"), served at the
   * exported asset's URL. `area` is the box that takes the space (e.g. "min-h-0 flex-1"), `box` the
   * photo's frame inside it (rounded, absolute…); the image covers the frame at `position`.
   */
  image?: { asset: string; position?: string; className?: { area?: string; box?: string } };
  /**
   * The screen's main button (D-165), at the bottom like the real one, tappable before the bundle
   * runs: a tiny script (first-paint-tap.<hash>.js, CSP 'self') marks the tap and shows it pressed
   * with a spinner, and the screen calls `takeFirstPaintTap(path)` (core/first-paint-tap) when it
   * renders to carry it out. `clickwrap` puts core's consent line (D-164) under it, so the tap agrees
   * as the real button would. `busyNote` replaces that line after the tap (else the button reads
   * core's "Memuat…"). `beacon` sends one event at the tap, before the app loads, to one of this
   * app's own /api/ paths: `body` plus the device's first touch (anonId, utm_source, utm_campaign,
   * utm_content), which the script creates as core/attribution does when the device has none, so the
   * app keeps it. Classes: `footer` the bar around it, `button`, `text`, `note`.
   *
   * Choices (D-168): with `choices` the button becomes one real link per choice, side by side in
   * `className.choices`, each styled `button`/`text`: `<a href="<path>?<param>=<value>">`. It works
   * with no script at all; the script adds this page's query (ad tags) to it and keeps a tap on the
   * page for the app (`takeFirstPaintPick(path).choice`, core/first-paint-tap), and follows the link
   * if the app hasn't taken over 10 s later. The beacon's detail gets "-<value>" (or is the value).
   * `prompt` is a line above (class `prompt`); `clickwrapText` a product message with {terms} and
   * {privacy} for the consent line instead of core's.
   */
  cta?: {
    /** The button's text; unused with `choices`. */
    label?: FirstPaintKey;
    /**
     * With `image` (a file under apps/app/assets, like `image.asset`) the photo and a button under it
     * are one link: classes `choice` (the column), `photo` (the photo's frame), `button`, `text`.
     */
    choices?: {
      value: string;
      label: FirstPaintKey;
      image?: { asset: string; position?: string };
      /** This choice's own `button` / `text` classes instead of the shared ones (D-173). */
      className?: { button?: string; text?: string };
    }[];
    param?: string;
    prompt?: FirstPaintKey;
    clickwrapText?: FirstPaintKey;
    clickwrap?: boolean;
    busyNote?: FirstPaintKey;
    beacon?: {
      url: `/api/${string}`;
      body?: Record<string, string>;
      /**
       * Also report each kind of touch on the static page once (D-166), to the same url: `body` plus
       * the first touch and detail "<detailPrefix>-<cta|link|photo|other>-<tap|scroll|key>".
       */
      touch?: { body?: Record<string, string>; detailPrefix: string };
    };
    className?: {
      footer?: string;
      button?: string;
      text?: string;
      note?: string;
      prompt?: string;
      choices?: string;
      choice?: string;
      photo?: string;
      /** An empty mark drawn over each choice's photo (D-169), e.g. a ring, so it reads as a pick. */
      mark?: string;
    };
  };
};
