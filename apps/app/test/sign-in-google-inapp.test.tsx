import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// D-163: Google refuses sign-in inside Instagram/Facebook & co. (disallowed_useragent), so core
// /sign-in shows no Google button there, also after "Tetap di sini". Mocked config and slots
// (D-078, D-103), core keys only.
vi.mock("../../../product.config", async (orig) => {
  const real = ((await orig()) as { default: { auth: Record<string, unknown> } }).default;
  return { default: { ...real, auth: { ...real.auth, inAppEscape: true } } };
});
vi.mock("../src/features/slots", () => ({ slots: {} }));
vi.mock("../src/core/auth/use-me", () => ({
  useMe: () => ({ isPending: false, data: { user: null, providers: { google: true } } }),
  useRefreshMe: () => async () => {},
}));
vi.mock("../src/core/auth/client", () => ({
  authClient: { signIn: { magicLink: async () => ({ error: null }), social: vi.fn() } },
}));
vi.mock("../src/core/analytics", () => ({ track: vi.fn() }));
vi.mock("expo-router", () => ({ Redirect: () => null, useRouter: () => ({ canGoBack: () => false }) }));

const { SignIn } = await import("../src/core/signed-in/sign-in");
const { I18nProvider, t } = await import("../src/core/i18n");

const UA = {
  facebookIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/480.0.0.40.108;FBBV/1]",
  chrome:
    "Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36",
};
const realUa = navigator.userAgent;
const setUa = (ua: string) => Object.defineProperty(navigator, "userAgent", { value: ua, configurable: true });

function renderSignIn() {
  render(
    <I18nProvider>
      <SignIn />
    </I18nProvider>,
  );
}

describe("Google sign-in in in-app browsers (D-163)", () => {
  afterEach(() => setUa(realUa));

  it("is offered in a real browser", () => {
    setUa(UA.chrome);
    renderSignIn();
    expect(screen.getByText(t("auth.signIn.google"))).toBeTruthy();
  });

  it("is hidden inside Facebook's browser, also after staying in it", () => {
    setUa(UA.facebookIos);
    renderSignIn();
    expect(screen.getByTestId("inapp-stay")).toBeTruthy();
    expect(screen.queryByText(t("auth.signIn.google"))).toBeNull();
    fireEvent.click(screen.getByTestId("inapp-stay"));
    expect(screen.queryByTestId("inapp-stay")).toBeNull();
    // The email form is there; Google still is not.
    expect(screen.getByText(t("auth.signIn.sendLink"))).toBeTruthy();
    expect(screen.queryByText(t("auth.signIn.google"))).toBeNull();
  });
});
