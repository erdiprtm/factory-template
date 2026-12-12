// PRODUCT-OWNED: static first paints for public routes (D-156), e.g. the screen ads open
// (funnel.anonymousEntry). Each one becomes dist/<path>.html at `pnpm build`: the route's heading and
// intro in plain HTML, shown before the app's bundle runs. Use the keys and Tailwind classes the
// screen itself renders, so the swap to the real screen is quiet. Keep it to text: no buttons (they
// would do nothing until the bundle runs). Example:
//   { path: "/scan", title: "scan.title", body: "scan.body",
//     className: { block: "gap-3 rounded-3xl bg-primary p-6", title: "text-4xl font-heading-800 text-primary-foreground" } }
import type { FirstPaint } from "../core/first-paint";

export const firstPaints: FirstPaint[] = [];
