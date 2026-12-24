// A page view counts only once someone can see the page (D-177). In-app browsers (Instagram,
// Facebook) load an ad's destination hidden, before or without a tap, and the site's script runs
// there too; counting at load made visits outnumber the ad's clicks. Same rule as lolostes's
// /cek-level "land" (cpns-app P-068).

/** The `step` a visit event carries when its page loaded hidden and was shown later. */
export const VISIT_LOADED_HIDDEN = 1;

type Doc = Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;

/**
 * Runs `seen` once, when `doc` is visible: at once if it already is, else on the first
 * visibilitychange to visible; never for a page that is never shown. `seen` gets whether the page
 * loaded hidden.
 */
export function whenSeen(doc: Doc, seen: (loadedHidden: boolean) => void): void {
  if (doc.visibilityState === "visible") {
    seen(false);
    return;
  }
  const onChange = () => {
    if (doc.visibilityState !== "visible") return;
    doc.removeEventListener("visibilitychange", onChange);
    seen(true);
  };
  doc.addEventListener("visibilitychange", onChange);
}
