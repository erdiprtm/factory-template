import { getCollection } from "astro:content";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import type { APIRoute, GetStaticPaths } from "astro";
import satori from "satori";
import sharp from "sharp";
import type { OgCard, OgKind } from "../../lib/og";
import { fillPlaceholders, product } from "../../lib/site";

// Open Graph images (1200×630 PNG) rendered at build time: satori → SVG → resvg (wasm) → sharp
// (palette PNG, ~5× smaller: WhatsApp skips large images, D-151).
// A product may draw its own card in src/features/og.ts (`export const ogCard: OgCard`); this
// default card is used otherwise.
const productCard = Object.values(import.meta.glob<{ ogCard?: OgCard }>("../../features/og.ts", { eager: true }))[0]
  ?.ogCard;
const require = createRequire(import.meta.url);
let wasmReady: Promise<void> | undefined;
const initResvg = () => {
  wasmReady ??= readFile(require.resolve("@resvg/resvg-wasm/index_bg.wasm")).then((buf) => initWasm(buf));
  return wasmReady;
};
// @fontsource/inter only exports CSS; its .woff files sit next to index.css (satori can't read woff2).
const fontDir = join(dirname(require.resolve("@fontsource/inter")), "files");
const fonts = Promise.all([
  readFile(join(fontDir, "inter-latin-700-normal.woff")),
  readFile(join(fontDir, "inter-latin-400-normal.woff")),
]);

export const getStaticPaths = (async () => {
  const fixed: { slug: string; title: string; kind: OgKind }[] = [
    { slug: "home", title: product.tagline, kind: "home" },
    { slug: "harga", title: "Harga", kind: "page" },
    { slug: "kontak", title: "Kontak", kind: "page" },
  ];
  const legal = (await getCollection("legal")).map((e) => ({
    slug: e.id,
    title: fillPlaceholders(e.data.title),
    kind: "legal" as const,
  }));
  const seo = (await getCollection("seo")).map((e) => ({ slug: e.id, title: e.data.title, kind: "seo" as const }));
  return [...fixed, ...legal, ...seo].map(({ slug, title, kind }) => ({ params: { slug }, props: { title, kind } }));
}) satisfies GetStaticPaths;

/** The site's public/ folder at build time (Astro builds from apps/site). */
const publicFile = (path: string) => readFile(join(process.cwd(), "public", path.replace(/^\/+/, "")));

export const GET: APIRoute = async ({ params, props }) => {
  await initResvg();
  const input = {
    slug: String(params.slug),
    title: String(props.title),
    kind: props.kind as OgKind,
    product,
    publicFile,
  };
  const custom = productCard ? await productCard(input) : null;
  const node = (custom?.node ?? (await defaultCard(input.title))) as Parameters<typeof satori>[0];
  const svg = await satori(node, {
    width: 1200,
    height: 630,
    fonts: custom?.fonts ?? (await defaultFonts()),
  });
  const raw = new Resvg(svg, { fitTo: { mode: "width", value: 1200 } }).render().asPng();
  const png = await sharp(raw).png({ palette: true, quality: 90, compressionLevel: 9 }).toBuffer();
  return new Response(new Uint8Array(png), { headers: { "content-type": "image/png" } });
};

const defaultFonts = async () => {
  const [bold, regular] = await fonts;
  return [
    { name: "Inter", data: bold, weight: 700 as const, style: "normal" as const },
    { name: "Inter", data: regular, weight: 400 as const, style: "normal" as const },
  ];
};

const defaultCard = async (title: string) => {
  const { primary, primaryForeground } = product.brand.tokens.colors.light;
  return {
    type: "div",
    key: "root",
    props: {
      style: {
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width: "100%",
        height: "100%",
        padding: 80,
        background: primary,
        color: primaryForeground,
        fontFamily: "Inter",
      },
      children: [
        {
          type: "div",
          key: "name",
          props: { style: { fontSize: 36, fontWeight: 400, opacity: 0.85 }, children: product.name },
        },
        {
          type: "div",
          key: "title",
          props: { style: { fontSize: 68, fontWeight: 700, lineHeight: 1.15, maxWidth: 1000 }, children: title },
        },
      ],
    },
  };
};
