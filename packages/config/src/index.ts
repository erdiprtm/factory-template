import { z } from "zod";

// Worker names are `<slug>` and `<slug>-preview`, and preview aliases add `pr-<n>-`,
// so keep the slug short and DNS-safe.
const slug = z.string().regex(/^[a-z][a-z0-9-]{1,38}[a-z0-9]$/, "lowercase letters, digits and dashes; 3-40 chars");

const hostname = z
  .string()
  .regex(/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/, "a hostname like app.example.com");

const locale = z.enum(["id", "en"]);

const tierId = z.string().regex(/^[a-z][a-z0-9-]{0,30}$/, 'a tier id like "juragan"');

const planSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    label: z.string().min(1),
    months: z.int().positive(),
    priceIdr: z.int().positive(),
    highlight: z.boolean().optional(),
    /**
     * No longer sold (D-160): kept only so checkouts started before the change still grant what
     * was paid, and so old payments keep their label. Never on /pricing, /harga, the paywall or
     * the API's /pricing; new checkouts for it are refused.
     */
    retired: z.boolean().optional(),
    /**
     * A short line under the plan's name on /pricing and /harga (D-152), e.g. "aktif 4 bulan" when
     * the label doesn't say the length ("Sampai SKD").
     */
    note: z.string().min(1).max(40).optional(),
    /** Groups plans under a heading on /pricing and /harga (D-116); its label is in pricing.tiers. */
    tier: tierId.optional(),
    /** Free months on top of `months` (D-116): access lasts months + bonusMonths. */
    bonusMonths: z.int().min(0).max(24).default(0),
    /**
     * Access never ends before this instant (D-176): a payment grants until the later of its months
     * and this, e.g. the last day of the exam a "until the exam" plan is for. An ISO time with its
     * offset, e.g. "2027-02-21T23:59:59+07:00". Only the length changes: the price and the label don't.
     */
    accessUntil: z
      .string()
      .regex(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?[+-]\d{2}:\d{2}$/,
        'an ISO time with offset, e.g. "2027-02-21T23:59:59+07:00"',
      )
      .refine((s) => !Number.isNaN(Date.parse(s)), "not a real date")
      .optional(),
    /**
     * A lower price for this plan (D-116), charged only while pricing.founderPrice is true and
     * (D-152) fewer than `limit` buyers paid it and/or it is before `endsAt`. `endsAt`: an ISO time
     * with its offset, e.g. "2027-01-31T23:59:59+07:00" (WIB); the server compares it, so the
     * normal price returns on its own, with no deploy. `label`: the offer's name, e.g. "Diskon
     * Tahun Baru" (default "Harga founder"). The struck-through normal price is the real price
     * after the offer ends.
     */
    founder: z
      .object({
        priceIdr: z.int().positive(),
        limit: z.int().min(1).max(100000).optional(),
        endsAt: z
          .string()
          .regex(
            /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?[+-]\d{2}:\d{2}$/,
            'an ISO time with offset, e.g. "2027-01-31T23:59:59+07:00"',
          )
          .refine((s) => !Number.isNaN(Date.parse(s)), "not a real date")
          .optional(),
        label: z.string().min(1).max(40).optional(),
      })
      .refine((f) => f.limit !== undefined || f.endsAt !== undefined, {
        message: "founder needs a limit, an endsAt, or both",
      })
      .optional(),
  })
  .refine((p) => !p.founder || p.founder.priceIdr < p.priceIdr, {
    message: "founder.priceIdr must be lower than priceIdr",
    path: ["founder", "priceIdr"],
  });

/**
 * A one-time digital purchase (D-130), e.g. an ebook PDF: bought without an account (an email is
 * enough), delivered as a time-limited download link. `fileKey` is the object's key in the
 * product's R2 bucket (FILES), uploaded by a human, never in the repo. `fileName`: the download's name.
 */
const digitalProductSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    label: z.string().min(1).max(80),
    // Payment providers refuse tiny amounts (Duitku: Rp10.000 minimum).
    priceIdr: z.int().min(10_000),
    fileKey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9/._-]{0,199}$/),
    fileName: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,99}$/)
      .optional(),
    /** The product's own words for the download email (Bahasa Indonesia); the link and limits stay core's. */
    email: z
      .object({ subject: z.string().min(3).max(120).optional(), intro: z.string().min(3).max(400).optional() })
      .optional(),
    /**
     * A time-limited sale (D-136): `priceIdr` is charged until `until` (ISO with offset, e.g.
     * "2026-12-31T23:59:59+07:00"), then the normal price again, decided on the server. `label`
     * is shown next to the struck-through normal price ("Diskon akhir tahun · sampai 31 Des").
     */
    sale: z
      .object({
        priceIdr: z.int().min(10_000),
        until: z.iso.datetime({ offset: true }),
        label: z.string().min(1).max(60).optional(),
      })
      .optional(),
  })
  .refine((p) => !p.sale || p.sale.priceIdr < p.priceIdr, {
    message: "sale.priceIdr must be lower than priceIdr",
    path: ["sale", "priceIdr"],
  });

// A CSS length for radii: "12px", "0.75rem", "0", or "9999px" for a pill.
const cssLength = z.string().regex(/^(0|\d+(\.\d+)?(px|rem))$/, "a CSS length like 12px or 0.75rem");

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "a 6-digit hex color like #2563eb");
// Token names follow React Native Reusables / shadcn so components work unchanged.
// scripts/gen-theme.mjs turns them into CSS variables for the app (and the site).
export const colorTokens = [
  "background",
  "foreground",
  "card",
  "cardForeground",
  "popover",
  "popoverForeground",
  "primary",
  "primaryForeground",
  "secondary",
  "secondaryForeground",
  "muted",
  "mutedForeground",
  "accent",
  "accentForeground",
  "destructive",
  "destructiveForeground",
  "border",
  "input",
  "ring",
] as const;
const colorScale = z.object({
  ...(Object.fromEntries(colorTokens.map((k) => [k, hex])) as Record<(typeof colorTokens)[number], typeof hex>),
  /**
   * Text links and active labels (D-125), when the filled-button colour is too light to read as
   * text (coral on cream is ~2.5:1). Defaults to primary. Aim for 4.5:1 on the background.
   */
  link: hex.optional(),
});

const aiCaps = {
  perUserPerDay: z.int().min(1).max(1000).default(20),
  anonymousPerDay: z.int().min(0).max(100000).default(300),
};
// "vendor/model" with an optional ":variant". ":free" endpoints are refused: free models may log
// or train on prompts, and products send personal (often health) data.
const openRouterSlug = z
  .string()
  .regex(
    /^~?[a-z0-9][a-z0-9._-]{0,40}\/[a-z0-9][a-z0-9._-]{0,80}(:[a-z0-9-]{1,20})?$/,
    'an OpenRouter model slug like "google/gemini-3.8-flash"',
  )
  .refine((s) => !s.endsWith(":free"), { message: "free OpenRouter models may train on prompts: use a paid one" });
/** A store id like id.mynahealth.fit: lowercase segments (letters, digits, _), three or more. */
const reverseDomain = z
  .string()
  .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){2,}$/, "a reverse-domain id like id.mynahealth.fit");
const providerSlug = z.string().regex(/^[a-z0-9][a-z0-9._/-]{0,60}$/, "an OpenRouter provider slug");
const geminiModel = z.string().regex(/^gemini-[a-z0-9][a-z0-9.-]{0,60}$/, 'a Gemini model id like "gemini-3.8-flash"');
/** USD per 1M tokens. */
const aiPrice = z.object({ input: z.number().min(0), cachedInput: z.number().min(0), output: z.number().min(0) });

// The three providers' own settings (D-045, D-083, D-084), without caps: also the shape of a fallback.
const openAiShape = {
  provider: z.literal("openai"),
  model: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,60}$/),
  tier: z.enum(["default", "fast"]).default("default"),
};

const openRouterShape = {
  provider: z.literal("openrouter"),
  model: openRouterSlug,
  fallbackModels: z.array(openRouterSlug).max(3).default([]),
  routing: z
    .object({
      /** Only providers that support every parameter sent (response_format above all). */
      requireParameters: z.boolean().default(true),
      /** "deny": only providers that don't collect (store or train on) the data. */
      dataCollection: z.enum(["deny", "allow"]).default("deny"),
      /** Zero Data Retention endpoints only. Unset = legal.sensitiveDataConsent (resolved by defineProduct). */
      zdr: z.boolean().optional(),
      /** Provider slugs allowed (only) or tried first (order). */
      only: z.array(providerSlug).min(1).optional(),
      order: z.array(providerSlug).min(1).optional(),
      /** Whether other providers may serve when the preferred ones can't (OpenRouter default: true). */
      allowFallbacks: z.boolean().optional(),
    })
    .default({ requireParameters: true, dataCollection: "deny" }),
  prices: z.record(openRouterSlug, aiPrice).default({}),
  tier: z.literal("default").default("default"),
};

const geminiShape = {
  provider: z.literal("gemini"),
  model: geminiModel,
  thinking: z.enum(["minimal", "low", "medium", "high"]).optional(),
  mediaResolution: z.enum(["low", "medium", "high", "ultra_high"]).optional(),
  /** USD per 1M tokens per model id, over the template's list (a new model needs no release, D-091). */
  prices: z.record(geminiModel, aiPrice).default({}),
  tier: z.literal("default").default("default"),
};

/**
 * Another provider to try when the primary can't answer at all (D-091): unavailable, quota, rate
 * limited, 5xx or a timeout. Never on bad output or a refusal: another model mustn't silently retry
 * those. Its own key comes from the environment as usual; without it there's no fallback.
 */
export const aiFallbackSchema = z.discriminatedUnion("provider", [
  z.object(openAiShape),
  z.object(openRouterShape),
  z.object(geminiShape),
]);

/** product.config.ts `ai` without null (D-045, D-083, D-084, D-091); see the comment at `ai` below. */
export const aiSchema = z.discriminatedUnion("provider", [
  z.object({ ...openAiShape, fallback: aiFallbackSchema.optional(), ...aiCaps }),
  z.object({ ...openRouterShape, fallback: aiFallbackSchema.optional(), ...aiCaps }),
  z.object({ ...geminiShape, fallback: aiFallbackSchema.optional(), ...aiCaps }),
]);

/** aiSchema refusing unknown keys (a typo fails): `pnpm ai:eval`'s model configs (D-085). */
export const strictAiSchema = z.discriminatedUnion(
  "provider",
  aiSchema.options.map((o) => o.strict()) as unknown as typeof aiSchema.options,
);

/** An `ai` config as parsed (routing.zdr possibly unset). */
export type AiConfigParsed = z.output<typeof aiSchema>;
/** An `ai` config with OpenRouter's zdr resolved: what defineProduct returns. */
export type AiConfig = AiConfigParsed extends infer A
  ? A extends { provider: "openrouter"; routing: infer R }
    ? Omit<A, "routing"> & { routing: Omit<R, "zdr"> & { zdr: boolean } }
    : A
  : never;

/** Zero Data Retention by default whenever the product handles sensitive (health) data (D-083). */
export function resolveAi(ai: AiConfigParsed, legal: { sensitiveDataConsent: boolean }): AiConfig {
  // An OpenRouter fallback (D-091) follows the same rule as an OpenRouter primary.
  type WithRouting = { provider: string; routing?: { zdr?: boolean } };
  const zdr = <T extends WithRouting>(p: T): T =>
    p.provider === "openrouter" && p.routing
      ? { ...p, routing: { ...p.routing, zdr: p.routing.zdr ?? legal.sensitiveDataConsent } }
      : p;
  return { ...zdr(ai), ...(ai.fallback ? { fallback: zdr(ai.fallback) } : {}) } as AiConfig;
}

/** Pakasir API v2 method codes (D-092; @factory/core/billing PAKASIR_METHODS has labels and limits). */
export const PAKASIR_METHOD_CODES = [
  "qris",
  "bri_va",
  "bni_va",
  "cimb_niaga_va",
  "maybank_va",
  "danamon_va",
  "bnc_va",
  "bsi_va",
  "muamalat_va",
  "ocbc_va",
] as const;

/**
 * Piti methods (D-140; @factory/core/billing PITI_METHOD_CODES). The first in payments.methods is
 * sent: "qris" (QRIS only) or "any" (the buyer picks on Piti's hosted page).
 */
export const PITI_METHOD_CODES = ["qris", "any"] as const;

/**
 * Mayar methods (D-150; @factory/core/billing MAYAR_METHOD_CODES): display names only, for the site
 * and /pricing. Mayar's hosted page shows the channels switched on in the Mayar dashboard, so list
 * exactly those there.
 */
export const MAYAR_METHOD_CODES = ["QRIS", "VIRTUAL_ACCOUNT", "DANA", "SHOPEEPAY", "OVO", "GOPAY", "LINKAJA"] as const;

export const productSchema = z.object({
  slug,
  name: z.string().min(1),
  tagline: z.string().min(1),
  /**
   * D-171: what search engines show for the app's pages: its <title> and meta description (and
   * og:title/og:description). Without it: the name and the tagline.
   */
  seo: z.object({ title: z.string().min(10).max(70), description: z.string().min(50).max(170) }).optional(),
  locale: z
    .object({ default: locale, supported: z.array(locale).nonempty() })
    .refine((l) => l.supported.includes(l.default), {
      message: "default locale must be in supported",
      path: ["default"],
    }),
  // null until the product has its own domain (it runs on workers.dev until then)
  domain: z
    .object({
      app: hostname.nullable(),
      site: hostname.nullable(),
      /**
       * One domain only (D-068): the site path a visitor without a session sees at "/" instead of
       * sign-in, e.g. "/mulai/" (routed to the site Worker). null = sign-in, as before.
       */
      anonymousHome: z
        .string()
        .regex(/^\/(?!api\/|_expo\/|assets\/)[a-z0-9-]+(\/[a-z0-9-]+)*\/$/, "a site path like /mulai/")
        .nullable()
        .default(null),
    })
    .refine((d) => d.anonymousHome === null || (d.app !== null && d.site === d.app), {
      message: "anonymousHome needs one domain: domain.app set and domain.site equal to it",
      path: ["anonymousHome"],
    }),
  brand: z
    .object({
      tokens: z
        .object({
          // dark: required unless brand.darkMode is false (D-076).
          colors: z.object({ light: colorScale, dark: colorScale.optional() }),
          radius: z.string(),
          fontFamily: z.object({ sans: z.string(), heading: z.string().optional() }),
          // Everything below is optional; unset = the template's look (D-052).
          /** Corner radius per element (CSS length). Unset: card/button/input/sheet = radius, chip = pill. */
          radii: z
            .object({ card: cssLength, button: cssLength, chip: cssLength, input: cssLength, sheet: cssLength })
            .partial()
            .default({}),
          /** Height of buttons and inputs in px (44 is the minimum touch target). Unset = 48. */
          controlHeight: z.int().min(44).max(72).optional(),
          /** Card elevation. */
          shadow: z.enum(["none", "soft", "lift"]).default("none"),
          /** Spacing inside cards and screens. */
          density: z.enum(["compact", "regular"]).default("regular"),
          /** Font weights. Unset heading = h1 bold, h2/h3 semibold; unset body = normal. */
          weights: z
            .object({
              heading: z.enum(["medium", "semibold", "bold", "extrabold"]).optional(),
              body: z.enum(["normal", "medium"]).optional(),
            })
            .default({}),
          /**
           * Bundled font files, no calls to Google: app web + native load them with expo-font from
           * apps/app/assets/fonts/<file>; the site self-hosts apps/site/public/fonts/<file>. Once any is
           * listed, fontFamily.sans (body) and fontFamily.heading (headings) must name listed families.
           */
          fonts: z
            .array(
              z.object({
                family: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 ]{0,39}$/, "a font family name"),
                file: z
                  .string()
                  .regex(
                    /^[\w-]+\.(ttf|otf)$/,
                    "a .ttf or .otf font file name like Inter-Regular.ttf (Metro and expo-font on native need these)",
                  ),
                weight: z.int().min(100).max(900).multipleOf(100).default(400),
              }),
            )
            .max(12)
            .default([]),
        })
        .superRefine((t, ctx) => {
          if (t.fonts.length === 0) return;
          // Several weights per family are fine (D-057); the same family + weight twice is not.
          const seen = new Set<string>();
          for (const f of t.fonts) {
            const key = `${f.family}@${f.weight}`;
            if (seen.has(key))
              ctx.addIssue({
                code: "custom",
                message: `font "${f.family}" weight ${f.weight} is listed twice`,
                path: ["fonts"],
              });
            seen.add(key);
          }
          const families = new Set(t.fonts.map((f) => f.family));
          for (const [key, name] of Object.entries(t.fontFamily)) {
            if (name && !families.has(name))
              ctx.addIssue({
                code: "custom",
                message: `fontFamily.${key} "${name}" is not in fonts`,
                path: ["fontFamily", key],
              });
          }
        }),
      logo: z.string().startsWith("/"),
      favicon: z.string().startsWith("/"),
      /**
       * The site header (D-096): the product name as text (today's look), the logo (`logo`, served
       * by the site) or both. logoHeight in px; the link keeps its 44 px tap target.
       */
      header: z
        .object({
          show: z.enum(["name", "logo", "logo_name"]).default("name"),
          logoHeight: z.int().min(20).max(64).default(32),
        })
        .default({ show: "name", logoHeight: 32 }),
      /**
       * Hand-made PNG favicons, relative to apps/app (D-096), exactly 16 and 32 px. Unset: `pnpm theme`
       * scales pwa.icon down. Either way it writes /favicon-16.png, /favicon-32.png and /favicon.ico
       * to the app and the site, linked next to the SVG favicon.
       */
      faviconPng: z
        .object({
          "16": z.string().regex(/^[\w-]+(\/[\w-]+)*\.png$/, "a PNG path relative to apps/app"),
          "32": z.string().regex(/^[\w-]+(\/[\w-]+)*\.png$/, "a PNG path relative to apps/app"),
        })
        .nullable()
        .default(null),
      /**
       * Whether the product has a dark mode (D-076). false = light only: no colors.dark needed, no
       * .dark CSS, the app never switches to dark (no Tampilan row in Akun), the site loads no
       * /theme.js, and both say color-scheme "light". Default true: today's behaviour.
       */
      darkMode: z.boolean().default(true),
    })
    .superRefine((b, ctx) => {
      if (b.darkMode && !b.tokens.colors.dark)
        ctx.addIssue({
          code: "custom",
          message: "colors.dark is required unless brand.darkMode is false",
          path: ["tokens", "colors", "dark"],
        });
    })
    // Light only: dark mirrors light, so code that picks a palette by scheme always gets one.
    .transform((b) => ({
      ...b,
      tokens: {
        ...b.tokens,
        colors: { light: b.tokens.colors.light, dark: b.tokens.colors.dark ?? b.tokens.colors.light },
      },
    })),
  // primary (D-125): on /pricing the trial is the filled main button under the plans, with "Tanpa
  // kartu" under it; off, it is a quiet text button (the default).
  trial: z.object({ enabled: z.boolean(), days: z.int().min(1).max(90), primary: z.boolean().default(false) }),
  plans: z
    .array(planSchema)
    .nonempty()
    .superRefine((plans, ctx) => {
      const ids = plans.map((p) => p.id);
      if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", message: "plan ids must be unique" });
      if (plans.filter((p) => p.highlight).length > 1)
        ctx.addIssue({ code: "custom", message: "at most one plan can be highlighted" });
      if (plans.every((p) => p.retired))
        ctx.addIssue({ code: "custom", message: "at least one plan must be for sale" });
      if (plans.some((p) => p.retired && p.highlight))
        ctx.addIssue({ code: "custom", message: "a retired plan can't be highlighted" });
    }),
  // One-time digital purchases (D-130), separate from plans: no access period, a download instead.
  digitalProducts: z.array(digitalProductSchema).default([]),
  // Pricing extras (D-116). founderPrice: plans with `founder` charge the founder price until its
  // limit of paid buyers is reached (off by default: every plan charges priceIdr). tiers: the
  // heading shown above each group of plans with that `tier`, in this order; every tier a plan
  // names needs a label here. No tiers = one flat list, as before.
  // founderRenewal (D-141): a buyer who paid a plan's founder price pays it again for that plan,
  // even after the slots are gone or founderPrice is switched off (off by default).
  pricing: z
    .object({
      founderPrice: z.boolean().default(false),
      founderRenewal: z.boolean().default(false),
      tiers: z.record(tierId, z.string().min(1).max(40)).default({}),
    })
    .default({ founderPrice: false, founderRenewal: false, tiers: {} }),
  // Duitku and DOKU show their hosted page; methods there only document intent (D-017). Pakasir
  // (D-092) uses the app's own checkout: methods are Pakasir codes, QRIS shown first. Piti (D-140)
  // shows its hosted page for the first method: "qris" or "any". Mayar (D-150) shows its hosted page
  // with the channels switched on in its dashboard: methods name those, e.g. ["QRIS"].
  // showTerms (D-109): the "Bayar sekali · tanpa perpanjangan otomatis" line under the site's plans
  // and as the app's /pricing subtitle. false = neither shows (the FAQ and terms still say it).
  payments: z
    .object({
      provider: z.enum(["duitku", "doku", "pakasir", "piti", "mayar"]),
      methods: z.array(z.string().min(1)).nonempty(),
      showTerms: z.boolean().default(true),
      // guestPlans (D-154): plans can be bought with an email before signing in; the browser that
      // paid is signed in on return, and the period belongs to the email on every device.
      guestPlans: z.boolean().default(false),
    })
    .superRefine((p, ctx) => {
      if (p.provider === "piti") {
        const unknown = p.methods.filter((m) => !(PITI_METHOD_CODES as readonly string[]).includes(m));
        if (unknown.length > 0)
          ctx.addIssue({
            code: "custom",
            message: `Piti methods are ${PITI_METHOD_CODES.join(", ")}; unknown: ${unknown.join(", ")}`,
          });
        return;
      }
      if (p.provider === "mayar") {
        const unknown = p.methods.filter((m) => !(MAYAR_METHOD_CODES as readonly string[]).includes(m));
        if (unknown.length > 0)
          ctx.addIssue({
            code: "custom",
            message: `Mayar methods are ${MAYAR_METHOD_CODES.join(", ")} (name the channels switched on in the Mayar dashboard); unknown: ${unknown.join(", ")}`,
          });
        return;
      }
      if (p.provider !== "pakasir") return;
      const unknown = p.methods.filter((m) => !(PAKASIR_METHOD_CODES as readonly string[]).includes(m));
      if (unknown.length > 0)
        ctx.addIssue({
          code: "custom",
          message: `Pakasir method codes are ${PAKASIR_METHOD_CODES.join(", ")}; unknown: ${unknown.join(", ")}`,
        });
    }),
  legal: z
    .object({
      companyName: z.string().min(1),
      contactEmail: z.email(),
      sensitiveDataConsent: z.boolean(),
      // Filled into the privacy policy and terms templates (apps/site). Reviewed by a lawyer before launch.
      // Set true only after a lawyer reviewed the privacy policy and terms; removes the TEMPLATE banner.
      reviewed: z.boolean().default(false),
      productDataDescription: z.string().default("Tidak ada data tambahan selain data akun dan langganan."),
      /**
       * How the required consents are asked (D-074). "separate": one checkbox per document, as before.
       * "single": one checkbox whose sentence names the documents (and, with sensitiveDataConsent, the
       * health data and its purpose: word it in features/messages.ts); one tick records every type.
       * "clickwrap" (D-164): no checkbox; a line under the main button ("Dengan lanjut, kamu setuju
       * Syarat & Privasi …") and pressing it records every type. Not with sensitiveDataConsent:
       * health data needs an explicit tick (UU 27/2022).
       */
      consentStyle: z.enum(["separate", "single", "clickwrap"]).default("separate"),
      /**
       * Where a visitor consents before signup, in "pay for proof" products (D-043, D-074). "screen":
       * a screen before the quiz, as before. "quiz_first" / "quiz_last": a row under the quiz's first
       * or last question; nothing leaves the device before it's ticked.
       */
      consentPlacement: z.enum(["screen", "quiz_first", "quiz_last"]).default("screen"),
      refundPolicy: z
        .string()
        .default(
          "Karena akses diberikan segera setelah pembayaran, pembayaran tidak dapat dikembalikan, kecuali terjadi kesalahan tagihan atau layanan tidak dapat dipakai karena kesalahan kami. Hubungi kami untuk pengajuan.",
        ),
    })
    .superRefine((l, ctx) => {
      if (l.consentStyle === "clickwrap" && l.sensitiveDataConsent)
        ctx.addIssue({
          code: "custom",
          path: ["consentStyle"],
          message:
            'consentStyle "clickwrap" can\'t be used with sensitiveDataConsent: health data needs an explicit tick (use "single", D-164)',
        });
    }),
  admin: z.object({ emails: z.array(z.email()) }),
  // OpenPanel (FACTORY_BLUEPRINT.md Section 9). The client ID is public (it ships to browsers);
  // its secret never goes here. Unset = analytics off. Events are sent from production only.
  // clarityProjectId (D-137): Microsoft Clarity on the site's production builds (scroll depth,
  // heatmaps). Cookieless until "Izinkan" on the consent banner; never an ad tag.
  analytics: z
    .object({
      openpanelClientId: z.uuid().nullable().default(null),
      clarityProjectId: z
        .string()
        .regex(/^[a-z0-9]{6,20}$/, "a Clarity project id like zhvz11sfu9")
        .nullable()
        .default(null),
      // clarityCookieless (D-137 update): run Clarity for every visitor, consent denied (no cookies)
      // until "Izinkan". ONLY with cookies turned OFF in the Clarity project (Settings → Setup):
      // with them on, the tag set Microsoft cookies (incl. the ad ID MUID) before consent. Re-test
      // after any change there. false (default): Clarity loads only after "Izinkan".
      clarityCookieless: z.boolean().default(false),
    })
    .default({ openpanelClientId: null, clarityProjectId: null, clarityCookieless: false }),
  // Sentry DSN (public: browsers carry it; it can only submit events). Unset = monitoring off.
  // Errors are reported from production and preview only, with PII scrubbed (@factory/core/monitoring).
  monitoring: z.object({ sentryDsn: z.url().nullable().default(null) }).default({ sentryDsn: null }),
  // Sign-in (D-079). emailCode: the sign-in email carries a 6-digit code next to the magic link,
  // typed where the visitor started (an email app's browser keeps its own cookies). On by default.
  // inAppEscape: inside Instagram, Facebook, Threads or TikTok, sign-in first offers "Buka di browser",
  // carrying the anonId, attribution and quiz progress along (D-121). On by default.
  auth: z
    .object({ emailCode: z.boolean().default(true), inAppEscape: z.boolean().default(true) })
    .default({ emailCode: true, inAppEscape: true }),
  // The paid funnel (sell engine Module 5, D-037): the first real result comes before the paywall.
  // freeUses: free uses of the core action per user, enforced by the API (requireAccessOrFreeUse).
  // paywallPlacement: when the paywall is offered: right after the quiz and sign-in, under the first
  // result, or only once the free uses run out.
  // anonymousFreeUses: uses a visitor gets BEFORE signing up ("pay for proof", D-042), counted toward
  // freeUses once they sign up; 0 = sign-in required. anonymousPerIpPerDay caps them per IP per day
  // (generous: mobile carriers put many people behind one IP).
  // anonymousEntry: the product's PUBLIC screen for that first use (e.g. "/scan"), outside the signed-in
  // area. The quiz leads there instead of to sign-in, after the visitor's consent (D-043). Required
  // when anonymousFreeUses > 0; allowed without free uses too, for a public screen that spends
  // nothing (a story or demo, D-125).
  funnel: z
    .object({
      coreAction: z
        .string()
        .regex(/^[a-z][a-z0-9_]{1,30}$/)
        .default("core"),
      freeUses: z.int().min(0).max(100).default(1),
      anonymousFreeUses: z.int().min(0).max(10).default(0),
      anonymousPerIpPerDay: z.int().min(1).max(1000).default(20),
      anonymousEntry: z
        .string()
        .regex(/^\/[a-z0-9][a-z0-9/-]{0,60}$/, 'an app path like "/scan"')
        .nullable()
        .default(null),
      paywallPlacement: z.enum(["after_quiz", "after_first_result", "after_quota"]).default("after_first_result"),
    })
    .refine((f) => f.anonymousFreeUses <= f.freeUses, {
      message: "anonymousFreeUses can't exceed freeUses (they count toward them after signup)",
      path: ["anonymousFreeUses"],
    })
    .refine((f) => f.anonymousFreeUses === 0 || f.anonymousEntry !== null, {
      message: "anonymousFreeUses needs anonymousEntry: the public screen where the visitor gets the first result",
      path: ["anonymousEntry"],
    })
    .default({
      coreAction: "core",
      freeUses: 1,
      anonymousFreeUses: 0,
      anonymousPerIpPerDay: 20,
      anonymousEntry: null,
      paywallPlacement: "after_first_result",
    }),
  // /admin unit economics (sell engine Module 6, D-038). paymentFeePercent: the provider's fee on a
  // typical method; adTaxPercent: tax on top of ad spend (Meta charges 11% in Indonesia);
  // targetCacFactor: target CAC = breakeven CAC × this; benchmarks: the minimum conversion from the
  // previous funnel step (0–1), below which /admin flags the step red.
  economics: z
    .object({
      paymentFeePercent: z.number().min(0).max(20).default(2),
      adTaxPercent: z.number().min(0).max(50).default(11),
      targetCacFactor: z.number().min(0.1).max(1).default(0.9),
      benchmarks: z
        .partialRecord(
          z.enum([
            "cta_tap",
            "quiz_start",
            "quiz_complete",
            "first_result",
            "signup_completed",
            "paywall_view",
            "checkout_start",
            "purchase",
          ]),
          z.number().min(0).max(1),
        )
        .default({
          cta_tap: 0.25,
          quiz_start: 0.7,
          quiz_complete: 0.6,
          first_result: 0.5,
          signup_completed: 0.4,
          paywall_view: 0.6,
          checkout_start: 0.15,
          purchase: 0.5,
        }),
    })
    .default({
      paymentFeePercent: 2,
      adTaxPercent: 11,
      targetCacFactor: 0.9,
      benchmarks: {
        cta_tap: 0.25,
        quiz_start: 0.7,
        quiz_complete: 0.6,
        first_result: 0.5,
        signup_completed: 0.4,
        paywall_view: 0.6,
        checkout_start: 0.15,
        purchase: 0.5,
      },
    }),
  // Owner alerts on Telegram (D-112). null = off. The bot token and chat id are Worker secrets
  // (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID); without them nothing is sent. events: what pings the
  // owner; email: the buyer's email masked ("er***@gmail.com") or left out; dailySummaryHourWib:
  // yesterday's numbers at that Jakarta hour (null = none).
  notifications: z
    .object({
      telegram: z
        .object({
          events: z
            // payment_rescued: a payment found by asking the provider, so its webhook was missed (check
            // the notify URLs); repeat_checkout: one user opened ≥2 checkouts in 10 minutes (D-128).
            .array(z.enum(["purchase", "renewal", "refund", "webhook_rejected", "payment_rescued", "repeat_checkout"]))
            .default(["purchase", "renewal", "refund", "payment_rescued", "repeat_checkout"]),
          email: z.enum(["masked", "omit"]).default("masked"),
          dailySummaryHourWib: z.int().min(0).max(23).nullable().default(null),
          // Two-way bot (D-114): read-only commands (/hari_ini, /minggu, /bulan, /funnel, /sumber,
          // /terakhir, /bantuan) answered for TELEGRAM_CHAT_ID only. Needs TELEGRAM_WEBHOOK_SECRET.
          commands: z.boolean().default(false),
        })
        .nullable()
        .default(null),
    })
    .default({ telegram: null }),
  // Navigation (D-111). adminTab: admins get an "Admin" tab (today's default); false puts an "Admin"
  // row in Akun instead, for a bar that's full (4 product tabs, or a center action).
  // desktop (D-144): "side" puts the signed-in tabs in a left sidebar on web screens >= 1024 px
  // (phones and native keep the bottom bar, 768-1023 px keeps the top bar); "top" is today's bar.
  nav: z
    .object({ adminTab: z.boolean().default(true), desktop: z.enum(["top", "side"]).default("top") })
    .default({ adminTab: true, desktop: "top" }),
  // What the app's web export may use (D-115): `pnpm theme` writes apps/app/public/_headers from it.
  // permissions.camera / .microphone: Permissions-Policy `camera=(self)` / `microphone=(self)` so
  // getUserMedia works on the app's own origin (false = `camera=()`, blocked). wasm: WebAssembly
  // (e.g. onnxruntime-web) and workers: `'wasm-unsafe-eval'` in script-src and
  // `worker-src 'self' blob:` (Web Workers and a service worker from the app's origin). All off by
  // default: today's headers exactly. Geolocation and payment stay blocked.
  app: z
    .object({
      permissions: z
        .object({ camera: z.boolean().default(false), microphone: z.boolean().default(false) })
        .default({ camera: false, microphone: false }),
      wasm: z.boolean().default(false),
    })
    .default({ permissions: { camera: false, microphone: false }, wasm: false }),
  // A/B experiment (D-094): { <name>: { variants: { <arm>: <weight %> } } }, weights summing to 100.
  // At most one at a time (one test per funnel stays readable at Rp100K/day). A device's arm comes
  // from its anonId, so changing the weights or their order mid-test moves devices between arms:
  // start a new experiment name instead. An experiment named in features/quiz.ts `quizzes` picks the
  // quiz per arm; /admin's funnel splits by arm.
  experiments: z
    .record(
      z.string().regex(/^[a-z][a-z0-9_]{1,30}$/, 'a name like "quiz_length"'),
      z.object({
        variants: z
          .record(z.string().regex(/^[a-z][a-z0-9_]{0,19}$/, 'an arm like "short"'), z.int().min(1).max(99))
          .refine((v) => Object.keys(v).length >= 2, { message: "an experiment needs at least 2 variants" })
          .refine((v) => Object.values(v).reduce((a, b) => a + b, 0) === 100, {
            message: "variant weights must sum to 100",
          }),
      }),
    )
    .refine((e) => Object.keys(e).length <= 1, { message: "run at most one experiment at a time" })
    .default({}),
  // AI provider for the product's model calls (D-045, D-083, D-084). null = the product makes none.
  // Keys are Worker secrets (OPENAI_API_KEY, OPENROUTER_API_KEY, GEMINI_API_KEY), never here. The
  // caps bound cost: perUserPerDay per account or device per 24 h (all features together),
  // anonymousPerDay for all visitors without an account together. One feature's own cap goes on its
  // route: requireAiBudgetFor (D-050). Re-check the provider's models and prices before changing one.
  // - "openai": model = an OpenAI model id with a price in @factory/core/ai; tier "fast" = Fast mode
  //   (twice the price, roughly half the latency).
  // - "openrouter" (D-083): model = an OpenRouter slug ("google/gemini-3.8-flash"); fallbackModels
  //   are tried in order when it fails; routing = OpenRouter provider preferences (zdr unset = on
  //   when legal.sensitiveDataConsent). Cost comes from OpenRouter's response; `prices` (USD per 1M
  //   tokens per slug) is only used when a response carries none.
  // - "gemini" (D-084): model = a Gemini API model id ("gemini-3.8-flash"); thinking = the
  //   documented thinking_level (unset = the model's default); mediaResolution = image detail.
  ai: aiSchema.nullable().default(null),
  // Installable web app (D-080): `pnpm theme` writes the manifest, the head tags and every icon
  // size from one source icon. promptAfter: when the app offers "Pasang di HP": on the payment
  // success screen, under the first result (UpgradePrompt), or never (Akun still has the link).
  pwa: z
    .object({
      enabled: z.boolean().default(true),
      /** Source icon, relative to apps/app: a square PNG of at least 512 px (1024 is best). */
      icon: z
        .string()
        .regex(/^[\w-]+(\/[\w-]+)*\.png$/, "a PNG path relative to apps/app, like assets/icon.png")
        .default("assets/icon.png"),
      /**
       * Optional full-bleed source for Android's maskable icon (logo inside the centre 80%). Unset:
       * made from `icon`, scaled to 80% on its own corner colour (or the background colour).
       */
      maskableIcon: z
        .string()
        .regex(/^[\w-]+(\/[\w-]+)*\.png$/, "a PNG path relative to apps/app")
        .nullable()
        .default(null),
      /** The name under the home-screen icon (about 12 characters show). Unset = product name. */
      shortName: z.string().min(1).max(30).nullable().default(null),
      promptAfter: z.enum(["payment", "first_result", "never"]).default("never"),
    })
    .default({ enabled: true, icon: "assets/icon.png", maskableIcon: null, shortName: null, promptAfter: "never" }),
  // Native apps (Phase 10, D-119). apps/app/app.config.ts reads these; nothing here is secret.
  // androidPackage / iosBundleId: the store ids, reverse-domain, never changed after the first store
  // upload (null = no native build yet). easProjectId: from `eas init` (public). version: the store
  // version users see; build numbers come from EAS (remote, auto-increment). permissions: the texts
  // iOS shows before the camera or photo library opens (null = the app never asks), in the
  // product's own words; Android needs no text. stores: the listing URLs once they exist.
  native: z
    .object({
      androidPackage: reverseDomain.nullable().default(null),
      iosBundleId: reverseDomain.nullable().default(null),
      easProjectId: z.uuid().nullable().default(null),
      version: z
        .string()
        .regex(/^\d+\.\d+\.\d+$/, "a version like 1.0.0")
        .default("1.0.0"),
      permissions: z
        .object({
          camera: z.string().min(20).max(200).nullable().default(null),
          photos: z.string().min(20).max(200).nullable().default(null),
        })
        .default({ camera: null, photos: null }),
      stores: z
        .object({ play: z.url().nullable().default(null), appStore: z.url().nullable().default(null) })
        .default({ play: null, appStore: null }),
      // App Links / universal links (D-120): https://<domain.app>/app/* opens the installed app.
      // androidCertSha256: the Play app-signing certificate's SHA-256 (Play Console → App integrity)
      // and EAS's upload key (`eas credentials`); iosTeamId: the Apple Developer team id. Public.
      // Empty / null = no link file, so the links open the web instead.
      androidCertSha256: z
        .array(z.string().regex(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/, "a SHA-256 fingerprint like AB:CD:…"))
        .default([]),
      iosTeamId: z
        .string()
        .regex(/^[A-Z0-9]{10}$/, "a 10-character Apple team id")
        .nullable()
        .default(null),
      // In-app purchases via RevenueCat (D-120): store product id → plan id, e.g.
      // { "fit_3m": "3m" }. The plan's months (and bonus) are granted, as for a web payment.
      // iOS sells non-renewing products; App Store Connect holds their prices. Empty = no IAP.
      iap: z.record(z.string().regex(/^[A-Za-z0-9._:-]{1,100}$/, "a store product id"), z.string()).default({}),
    })
    .default({
      androidPackage: null,
      iosBundleId: null,
      easProjectId: null,
      version: "1.0.0",
      permissions: { camera: null, photos: null },
      stores: { play: null, appStore: null },
      androidCertSha256: [],
      iosTeamId: null,
      iap: {},
    }),
  // Meta Pixel ID (public: browsers carry it). Unset = no Pixel, no Conversions API, no marketing
  // consent banner. The CAPI access token is a Worker secret (META_CAPI_TOKEN), never here. D-034.
  marketing: z
    .object({
      metaPixelId: z
        .string()
        .regex(/^\d{10,20}$/, "a Meta Pixel ID (digits)")
        .nullable()
        .default(null),
      // The "iklan/marketing" consent ask (D-107). Core keeps the rules: nothing reaches Meta before
      // "Izinkan", no choice = no, Akun changes it later.
      // askAt: when to ask. "first_visit" (today: the site and the app's first screen),
      // "after_first_result" (the app, right after the product's first real result; the site and
      // landers don't ask), "after_signup" (the app, once signed in; the site doesn't ask).
      // copy: the product's own words per language, else core's.
      // siteAskPaths (D-132): site pages whose path starts with one of these ("/ebook/", "/l/") show
      // the banner on a first visit even when askAt isn't "first_visit" (a lander leading straight
      // to a purchase, e.g. /beli, has no other place to ask). The app keeps its askAt.
      // allowStyle (D-132): "equal" (D-107, lawyer-approved: two identical buttons) or "primary"
      // ("Izinkan" in the brand colour, "Tidak" outlined; same size, one tap each, nothing
      // pre-selected). "primary" is Erdi's call for Myna Fit (2026-11-21), knowing it may be read as
      // nudging under UU PDP's freely-given consent.
      consent: z
        .object({
          askAt: z.enum(["first_visit", "after_first_result", "after_signup"]).default("first_visit"),
          copy: z
            .partialRecord(
              z.enum(["id", "en"]),
              z.object({
                title: z.string().min(3).max(80),
                body: z.string().min(20).max(400),
                allow: z.string().min(2).max(30),
                deny: z.string().min(2).max(30),
                // D-139: the one line of siteAskMode "compact" (else the title).
                short: z.string().min(3).max(70).optional(),
              }),
            )
            .default({}),
          siteAskPaths: z
            .array(z.string().regex(/^\/[a-z0-9/_-]*$/, "a site path like /ebook/"))
            .max(20)
            .default([]),
          allowStyle: z.enum(["equal", "primary"]).default("equal"),
          // siteAskMode (D-134): "bar" (default) can be ignored while reading; "sheet" is a bottom
          // sheet over a dimmed page that must be answered first (no ✕, no tap-outside). "Tolak"
          // stays one tap and the page works fully after it, so the choice stays free.
          // "sticky" (D-135): the same sheet, but the page stays scrollable and tappable (no lock, no
          // dim); it stays until a choice is made, and the page gets bottom padding its height.
          // "compact" (D-139): sticky's behaviour in one short row (a line, a Kebijakan link, Tolak and
          // Izinkan side by side), so it covers little of the hero on a phone.
          // "card" (D-175): a floating card (side margins, above the bottom edge) with the product's
          // picture, the title in bold, the body under it with the Kebijakan link, and two equal
          // buttons. It slides up ~1.5 s after load or on the first scroll, stays until answered,
          // never locks the page, and moves down out of the way of a `data-consent-clear` element
          // (the page's main CTA). The app's banner takes the same look (slot consentBannerArt).
          siteAskMode: z.enum(["bar", "sheet", "sticky", "compact", "card"]).default("bar"),
          // D-175: the card's picture, a site path ("/img/mascot.svg"), shown at 46 px.
          image: z
            .string()
            .regex(/^\/[\w./-]+\.(svg|png|webp)$/, "a site path like /img/mascot.svg")
            .optional(),
        })
        .default({ askAt: "first_visit", copy: {}, siteAskPaths: [], allowStyle: "equal", siteAskMode: "bar" }),
    })
    .default({
      metaPixelId: null,
      consent: { askAt: "first_visit", copy: {}, siteAskPaths: [], allowStyle: "equal", siteAskMode: "bar" },
    }),
});

export type ProductConfigInput = z.input<typeof productSchema>;
export type ProductConfig = Omit<z.output<typeof productSchema>, "ai"> & { ai: AiConfig | null };
export type Plan = ProductConfig["plans"][number];
/** The plans still on sale (D-160): everything that shows or starts a checkout uses these. */
export const forSale = <P extends { retired?: boolean }>(plans: readonly P[]): P[] => plans.filter((p) => !p.retired);
export type DigitalProduct = ProductConfig["digitalProducts"][number];

/** Validates product.config.ts at load time, so a bad config fails the build. */
export function defineProduct(config: ProductConfigInput): ProductConfig {
  const result = productSchema.safeParse(config);
  if (!result.success) {
    throw new Error(`Invalid product.config.ts:\n${z.prettifyError(result.error)}`);
  }
  const c = result.data;
  const unlabelled = [...new Set(c.plans.flatMap((p) => (p.tier && !(p.tier in c.pricing.tiers) ? [p.tier] : [])))];
  const unknownIap = Object.entries(c.native.iap).filter(([, plan]) => !c.plans.some((p) => p.id === plan));
  if (unknownIap.length > 0)
    throw new Error(
      `Invalid product.config.ts:\nnative.iap maps ${unknownIap.map(([id, plan]) => `${id} → ${plan}`).join(", ")} to no plan`,
    );
  if (unlabelled.length > 0)
    throw new Error(`Invalid product.config.ts:\nplan tier ${unlabelled.join(", ")} has no label in pricing.tiers`);
  // D-130: a payment's plan_id holds either a plan or a digital product, so their ids never meet.
  const productIds = c.digitalProducts.map((d) => d.id);
  const clash = productIds.filter((id, i) => productIds.indexOf(id) !== i || c.plans.some((p) => p.id === id));
  if (clash.length > 0)
    throw new Error(
      `Invalid product.config.ts:\ndigitalProducts ids must be unique and differ from plan ids: ${[...new Set(clash)].join(", ")}`,
    );
  if (c.digitalProducts.length > 0 && c.payments.provider === "pakasir")
    throw new Error(
      "Invalid product.config.ts:\ndigitalProducts need a hosted-page provider (duitku, doku, piti or mayar), not pakasir",
    );
  return { ...c, ai: c.ai ? resolveAi(c.ai, c.legal) : null };
}
