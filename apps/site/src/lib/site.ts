import { methodChips } from "@factory/core/pricing";
import registry from "../../../../factory.json";
import product from "../../../../product.config";
import {
  aiProcessorLine,
  clarityProcessorLine,
  fillTemplate,
  legalBlocks,
  paymentProcessorLine,
  paymentProcessorName,
  storeProcessorLine,
} from "./legal";
import { appUrlFor } from "./urls.mjs";

export { product };

/**
 * Whether this site page asks for the marketing consent on a first visit (D-107, D-132): every page
 * when the product asks at first visit, else only pages under consent.siteAskPaths (e.g. a lander
 * that leads straight to a purchase). Never without a Pixel.
 */
export function siteAsksConsent(
  pathname: string,
  marketing: { metaPixelId: string | null | undefined; consent: { askAt: string; siteAskPaths: string[] } },
): boolean {
  if (!marketing.metaPixelId) return false;
  if (marketing.consent.askAt === "first_visit") return true;
  return marketing.consent.siteAskPaths.some((p) => pathname.startsWith(p));
}

const idr = (n: number) => `Rp${n.toLocaleString("id-ID")}`;
export const formatIdr = idr;

/** "production" only on the production build; previews and local show the legal TEMPLATE banner. */
export const isProduction = import.meta.env.PUBLIC_APP_ENV === "production";

/**
 * Where "Masuk" / "Mulai" buttons go: the app's own domain on production builds once it has one
 * (D-069), else CI's PUBLIC_APP_URL (workers.dev, previews), else the domain, else this product's
 * URL in factory.json (D-073).
 */
export const appUrl: string = appUrlFor({
  production: isProduction,
  env: import.meta.env.PUBLIC_APP_URL,
  domain: product.domain,
  slug: product.slug,
  registry,
});

/** App and site on one host (D-068, D-069): "/" there is the app's, the landing lives at anonymousHome. */
export const oneDomain = product.domain.app !== null && product.domain.site === product.domain.app;

/** The site's home link: the landing's own path on a one-domain production build, else "/". */
export const homeUrl: string =
  isProduction && oneDomain && product.domain.anonymousHome ? product.domain.anonymousHome : "/";

/** OpenPanel client ID, only on production builds: previews and dev send nothing. */
export const analyticsClientId = (isProduction && product.analytics.openpanelClientId) || undefined;

/** Microsoft Clarity project id, only on production builds: previews and dev send nothing (D-137). */
export const clarityProjectId = (isProduction && product.analytics.clarityProjectId) || undefined;

/** Meta Pixel ID, only on production builds; the consent banner and Pixel exist only with it (D-034). */
export const metaPixelId = (isProduction && product.marketing.metaPixelId) || undefined;

/** Legal pages show the TEMPLATE banner until a lawyer reviewed them AND it's a production build. */
export const showLegalBanner = !(isProduction && product.legal.reviewed);

/** Fills {{placeholders}} in legal/SEO content from product.config.ts. */
export function fillPlaceholders(text: string): string {
  const values: Record<string, string> = {
    name: product.name,
    companyName: product.legal.companyName,
    contactEmail: product.legal.contactEmail,
    trialDays: String(product.trial.days),
    planList: product.plans
      .filter((p) => !p.retired)
      .map((p) => `${p.label} (${idr(p.priceIdr)})`)
      .join(", "),
    refundPolicy: product.legal.refundPolicy,
    productDataDescription: product.legal.productDataDescription,
    aiProcessor: aiProcessorLine(product.ai),
    analyticsProcessor: clarityProcessorLine(product.analytics.clarityProjectId, product.analytics.clarityCookieless),
    paymentProcessor: paymentProcessorLine(product.payments),
    storeProcessor: storeProcessorLine(product.native),
    paymentProcessorName: paymentProcessorName(product.payments),
  };
  return fillTemplate(legalBlocks(text, { trial: product.trial.enabled, draft: showLegalBanner }), values);
}

/**
 * The plan lengths from config (D-125), e.g. "3 atau 6 bulan": site copy never names lengths a
 * product doesn't sell.
 */
export function planLengths(plans: readonly { months: number }[] = product.plans.filter((p) => !p.retired)): string {
  const months = [...new Set(plans.map((p) => p.months))].sort((a, b) => a - b);
  const list = months.length > 1 ? `${months.slice(0, -1).join(", ")} atau ${months.at(-1)}` : `${months[0]}`;
  return `${list} bulan`;
}

/** "Coba 7 hari" when the product has a trial (no "gratis": D-125), else null. */
export const trialPhrase: string | null = product.trial.enabled ? `Coba ${product.trial.days} hari` : null;

/** The payment methods in a sentence, from config (D-098). */
export const methodsSentence = methodChips(product.payments.methods).join(", ");

export const faqs = [
  {
    q: "Apakah paket diperpanjang otomatis?",
    a: `Tidak. Kamu membayar sekali di muka untuk ${planLengths()}. Perpanjangan adalah pembelian baru, dan kami mengingatkan sebelum masa aktif habis.`,
  },
  {
    q: "Kalau saya memperpanjang lebih awal, sisa hari hangus?",
    a: "Tidak. Masa baru dimulai setelah masa aktif sekarang berakhir, jadi tidak ada hari yang hilang.",
  },
  {
    q: "Bisa bayar pakai apa?",
    // From config (D-098), so a product on another provider never lists methods it doesn't take.
    a: `${methodChips(product.payments.methods).join(", ")}.`,
  },
  ...(product.trial.enabled
    ? [
        {
          q: "Ada masa coba?",
          a: `Ada, ${product.trial.days} hari, satu kali per akun. Tidak perlu kartu kredit.`,
        },
      ]
    : []),
  {
    q: "Bagaimana dengan data saya?",
    a: "Data kamu dilindungi sesuai UU Pelindungan Data Pribadi. Kamu bisa mengunduh atau menghapus data kapan saja dari menu Akun.",
  },
];
