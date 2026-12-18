import { faqs, product } from "./site";

export function organizationLd(site: URL) {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: product.legal.companyName,
    url: site.href,
    email: product.legal.contactEmail,
  };
}

export function productLd(site: URL) {
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description: product.tagline,
    brand: { "@type": "Brand", name: product.name },
    offers: product.plans
      .filter((p) => !p.retired)
      .map((p) => ({
        "@type": "Offer",
        name: p.label,
        price: String(p.priceIdr),
        priceCurrency: "IDR",
        availability: "https://schema.org/InStock",
        url: new URL("/harga/", site).href,
      })),
  };
}

export function faqLd(items: { q: string; a: string }[] = faqs) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };
}

/** An SEO page (/artikel/<slug>/) as a schema.org Article, so search and AI answers can cite it. */
export function articleLd(site: URL, page: { slug: string; title: string; description: string; updated: string }) {
  const url = new URL(`/artikel/${page.slug}/`, site).href;
  const org = { "@type": "Organization", name: product.name, url: site.href };
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: page.title,
    description: page.description,
    dateModified: page.updated,
    inLanguage: product.locale.default,
    mainEntityOfPage: url,
    url,
    image: new URL(`/og/${page.slug}.png`, site).href,
    author: org,
    publisher: org,
  };
}
