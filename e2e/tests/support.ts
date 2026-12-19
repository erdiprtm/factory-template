import { type APIRequestContext, expect, type Page } from "@playwright/test";
import product from "../../product.config";
import { idr } from "./plans";

// Template E2E helpers that hold in every product repo (D-032): they never depend on the home
// screen's content or on the example feature, which products replace. Signed-in state and paid
// access are read from /api/me with the page's own cookies.

type Me = { user: { email: string } | null; access: boolean; missingConsents: string[] };

export async function me(page: Page): Promise<Me> {
  return (await page.request.get("/api/me")).json();
}

/** Magic-link sign-in through the dev mail capture; accepts the consents on first sign-in. */
export async function signIn(page: Page, request: APIRequestContext, email: string): Promise<void> {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Kirim tautan masuk" }).click();
  await expect(page.getByText("Cek email kamu")).toBeVisible();
  const mail = await (await request.get(`/api/dev/last-email?to=${encodeURIComponent(email)}`)).json();
  await page.goto((mail.text as string).match(/https?:\/\/\S+/)?.[0] as string);
  // The session exists as soon as the link is opened; whether consent is still needed comes
  // from the API, not from the URL (the app may pass through "/" before redirecting to /consent).
  await expect.poll(async () => (await me(page)).user?.email).toBe(email);
  if ((await me(page)).missingConsents.length > 0) {
    await expect(page).toHaveURL(/\/consent$/);
    // Only the documents still missing are asked (a reused account may have accepted some), and
    // products with legal.sensitiveDataConsent (health data) ask a third one. Clickwrap (D-164): none.
    await expect(page.getByRole("button", { name: "Lanjut" })).toBeVisible();
    for (const box of await page.getByRole("checkbox").all()) await box.click();
    await page.getByRole("button", { name: "Lanjut" }).click();
  }
  await expect(page).toHaveURL(/\/$/);
  await expect.poll(async () => (await me(page)).user?.email).toBe(email);
}

/** Paid access as the API sees it (requireAccess uses the same entitlement check). */
export async function expectAccess(page: Page, access: boolean): Promise<void> {
  await expect.poll(async () => (await me(page)).access).toBe(access);
}

/** A nav entry: a link in the top bar, or a tab in the bottom bar products get on phones (D-048). */
/**
 * A tab (bottom bar or top bar) by its target, never its label (D-087): products relabel tabs,
 * /account included ("Profil", "Akun"…). "/" → nav-home, "/account" → nav-account.
 */
export function navItem(page: Page, href: string) {
  const slug = href.replace(/^\/+|\/+$/g, "").replaceAll("/", "-");
  return page.getByTestId(`nav-${slug || "home"}`);
}

/**
 * Buys a plan from /pricing with the dev payment provider, whichever this product uses: the fake
 * hosted page (Duitku, DOKU), or Pakasir's own checkout (D-092): the first method, then the fake
 * Pakasir API "pays" and delivers its webhook. Ends on /billing/return.
 */
export async function buyPlan(page: Page, priceIdr: number): Promise<void> {
  await page.getByRole("button", { name: `Bayar ${idr(priceIdr)}` }).click();
  if (product.payments.provider !== "pakasir") return;
  await page.locator('[data-testid^="pay-method-"]').first().click();
  await expect(page).toHaveURL(/\/billing\/pay\?paymentId=/);
  const paymentId = new URL(page.url()).searchParams.get("paymentId") ?? "";
  const paid = await page.request.post(`/api/dev/pakasir-pay?paymentId=${paymentId}&webhook=1`);
  expect(await paid.json()).toEqual({ ok: true, webhook: 200 });
}

/**
 * After opening /quiz: whether the product has a quiz. Without one, app/quiz.tsx redirects on the
 * client after hydration (to sign-in, or anonymousEntry), so the URL right after goto still says
 * /quiz. Waits until the page shows a quiz step or the consent screen before it, or has left /quiz.
 */
export async function hasQuiz(page: Page): Promise<boolean> {
  await page.waitForFunction(
    () =>
      !location.pathname.startsWith("/quiz") ||
      /Langkah \d+ dari \d+/.test(document.body.innerText) ||
      document.querySelector('[data-testid="anon-consent-continue"]') !== null,
    undefined,
    { timeout: 15_000 },
  );
  return new URL(page.url()).pathname.startsWith("/quiz");
}
