// The site header's contract (D-142). Core builds these values; the product's
// src/features/SiteHeader.astro renders them, so a product's own nav keeps the funnel event,
// the app link and the home link right. Ad landers (minimal) never render the product header.
import { appUrl, homeUrl } from "./site";

export interface SiteHeaderProps {
  /** The site's home link (the landing's own path on a one-domain production build, D-069). */
  homeUrl: string;
  /** The app's origin, for any other app link the product adds (the site decorates them, D-033). */
  appUrl: string;
  /** The current page's path, e.g. "/harga/", to mark the active link. */
  path: string;
  /** Spread onto the "Masuk" link: `<a {...signIn}>`. Keeps `signup_started` in the funnel (Section 9). */
  signIn: { href: string; "data-event": "signup_started" };
}

export function siteHeaderProps(path: string): SiteHeaderProps {
  return { homeUrl, appUrl, path, signIn: { href: `${appUrl}/sign-in`, "data-event": "signup_started" } };
}
