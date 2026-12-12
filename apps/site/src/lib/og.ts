import type { ProductConfig } from "@factory/config";

/** Which page an Open Graph card is for: home, harga/kontak, a legal page, or an SEO article. */
export type OgKind = "home" | "page" | "legal" | "seo";

export type OgFont = {
  name: string;
  data: ArrayBuffer | Buffer;
  weight: 400 | 500 | 600 | 700 | 800;
  style?: "normal";
};

/**
 * A product's own link-preview card (D-151): `export const ogCard: OgCard` in
 * apps/site/src/features/og.ts. Return a satori element tree (1200×630) and the fonts it uses;
 * read fonts and images from the site's public/ folder with `publicFile`.
 */
export type OgCard = (input: {
  slug: string;
  title: string;
  kind: OgKind;
  product: ProductConfig;
  publicFile: (path: string) => Promise<Buffer>;
}) => Promise<{ node: unknown; fonts: OgFont[] }>;
