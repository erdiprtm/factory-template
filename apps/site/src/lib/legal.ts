import type { ProductConfig } from "@factory/config";

// The privacy policy's AI processor line (D-083, D-084), from product.config.ts `ai`, so the
// policy names whoever actually receives users' text and photos. Empty when the product has no AI.
// Reviewed by a lawyer with the rest of the template before launch.
/**
 * Microsoft Clarity in the privacy policy (D-137), only for products that set a project id.
 * Reviewed by a lawyer with the rest of the template before launch.
 */
export function clarityProcessorLine(clarityProjectId: string | null, cookieless = false): string {
  if (!clarityProjectId) return "";
  if (cookieless)
    return '- **Microsoft Clarity:** cara halaman situs dipakai (klik, gulir, bagian yang dilihat) untuk memperbaiki halaman kami. Tanpa izin, Clarity tidak memakai cookie dan setiap kunjungan halaman dicatat terpisah. Dengan izinmu (pilihan "iklan"), Clarity memakai cookie miliknya untuk menyambungkan kunjunganmu. Data ini tidak dipakai untuk iklan.';
  return '- **Microsoft Clarity, hanya jika kamu mengizinkan (pilihan "iklan"):** cara halaman situs dipakai (klik, gulir, bagian yang dilihat) untuk memperbaiki halaman kami, dengan cookie Clarity dan Microsoft. Kami tidak memakai data ini untuk iklan. Tanpa izin, Clarity tidak dimuat.';
}

export function aiProcessorLine(ai: ProductConfig["ai"]): string {
  if (!ai) return "";
  // With a fallback provider (D-091), both receive data, so both are named.
  if (ai.fallback) {
    const backup = processorLine(ai.fallback).replace(
      /^- \*\*(.+?):\*\*/,
      "- **$1 (cadangan, hanya saat penyedia utama tidak bisa dihubungi):**",
    );
    return `${processorLine(ai)}\n${backup}`;
  }
  return processorLine(ai);
}

type Processor = {
  provider: "openai" | "openrouter" | "gemini";
  routing?: { dataCollection: "deny" | "allow"; zdr?: boolean };
};

function processorLine(ai: Processor): string {
  const what = "memproses teks atau foto yang kamu kirim ke fitur AI, untuk menghasilkan jawaban";
  if (ai.provider === "gemini")
    return `- **Google (Gemini API, layanan berbayar):** ${what}. Pada layanan berbayar, Google tidak memakai data ini untuk meningkatkan produknya dan hanya menyimpan log terbatas untuk mendeteksi penyalahgunaan. Kami tidak menyimpan percakapan di Google.`;
  if (ai.provider === "openrouter") {
    const rules = [
      ai.routing?.dataCollection === "deny" ? "tidak menyimpan atau memakai data untuk melatih model" : null,
      ai.routing?.zdr ? "menerapkan tanpa penyimpanan data (zero data retention)" : null,
    ].filter(Boolean);
    const only = rules.length ? ` Kami hanya mengizinkan penyedia yang ${rules.join(" dan ")}.` : "";
    return `- **OpenRouter (perute model) dan penyedia yang menjalankan modelnya:** ${what}. OpenRouter meneruskan permintaan ke penyedia model dan tidak menyimpan isinya.${only}`;
  }
  return `- **OpenAI:** ${what}. OpenAI tidak memakai data API untuk melatih modelnya dan hanya menyimpannya untuk waktu terbatas guna mendeteksi penyalahgunaan.`;
}

// The payment processor (D-092), from product.config.ts `payments.provider`, so switching
// provider never needs a hand edit of the privacy policy or terms.
const PAYMENT_PROCESSORS: Record<ProductConfig["payments"]["provider"], string> = {
  duitku: "Duitku",
  doku: "DOKU",
  pakasir: "Pakasir",
  piti: "Piti",
  mayar: "Mayar",
};

export const paymentProcessorName = (payments: ProductConfig["payments"]): string =>
  PAYMENT_PROCESSORS[payments.provider];

export function paymentProcessorLine(payments: ProductConfig["payments"]): string {
  return `- **${paymentProcessorName(payments)} (penyedia pembayaran):** pemrosesan pembayaran. Kami tidak menerima atau menyimpan data kartu atau rekening bankmu.`;
}

/**
 * In-app purchases (D-120): when the product sells through the App Store or Google Play
 * (`native.iap` set), Apple/Google take the payment and RevenueCat records it for us. Empty otherwise.
 */
export function storeProcessorLine(native: Pick<ProductConfig["native"], "iap">): string {
  if (Object.keys(native.iap).length === 0) return "";
  return "- **Apple App Store / Google Play dan RevenueCat (pembelian di aplikasi):** Apple atau Google memproses pembayaran di aplikasi; RevenueCat mencatat pembelian (ID akun, produk, waktu) supaya akses kamu aktif. Kami tidak menerima data kartu atau rekeningmu.";
}

/**
 * Fills {{placeholders}} from `values`; unknown ones stay as they are. A placeholder alone on its
 * line that fills in empty (e.g. no AI) removes the whole line, so a list keeps no blank bullet.
 */
/**
 * Conditional blocks in legal content (D-161), each marker on its own line:
 * `<!-- if:trial -->` … `<!-- else -->` … `<!-- endif -->` keeps the part that matches the product,
 * and `<!-- if:draft -->` … `<!-- endif -->` (the "this is a template" note) disappears once the
 * pages are reviewed and built for production, like the banner.
 */
export function legalBlocks(text: string, on: Record<string, boolean>): string {
  return text.replace(
    /^<!-- if:(\w+) -->\r?\n([\s\S]*?)(?:^<!-- else -->\r?\n([\s\S]*?))?^<!-- endif -->\r?\n?/gm,
    (_m, key: string, yes: string, no?: string) => (on[key] ? yes : (no ?? "")),
  );
}

export function fillTemplate(text: string, values: Record<string, string>): string {
  return text
    .replace(/^\{\{(\w+)\}\}\r?\n/gm, (match, key: string) => (values[key] === "" ? "" : match))
    .replace(/\{\{(\w+)\}\}/g, (match, key: string) => values[key] ?? match);
}
