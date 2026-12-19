import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// D-164: legal.consentStyle "clickwrap". No checkbox: one line under the main button links both
// documents, and pressing the button records every needed type through the same calls as "single"
// (the server writes one row per document at CONSENT_VERSIONS, anonymous-consent.test.ts). Health
// data keeps an explicit tick. Core message keys only, so the test holds in every product repo.
vi.mock("../../../product.config", async (orig) => {
  const real = ((await orig()) as { default: { legal: object } }).default;
  return {
    default: {
      ...real,
      legal: { ...real.legal, sensitiveDataConsent: false, consentStyle: "clickwrap", consentPlacement: "quiz_first" },
    },
  };
});
vi.mock("../src/features/slots", () => ({ slots: {} }));
const state = vi.hoisted(() => ({ needed: ["terms", "privacy"] as string[] }));
const accept = vi.fn(async (_types: string[]) => {});
const refresh = vi.fn(async () => {});
vi.mock("../src/core/api", () => ({ acceptAnonymousConsents: (types: string[]) => accept(types) }));
vi.mock("../src/core/auth/use-me", () => ({
  useMe: () => ({ isPending: false, data: { user: null, missingConsents: state.needed, access: false } }),
  useRefreshMe: () => refresh,
}));
vi.mock("../src/core/analytics", () => ({ track: vi.fn() }));

const product = (await import("../../../product.config")).default;
const { ConsentChecks, isClickwrap } = await import("../src/core/auth/consent-checks");
const { ConsentForm } = await import("../src/core/auth/consent-form");
const { useInlineConsent } = await import("../src/core/auth/inline-consent");
const { QuizRunner } = await import("../src/core/quiz/runner");
const { I18nProvider, t } = await import("../src/core/i18n");

const quiz = {
  id: "clickwrap-consent-test",
  steps: [
    {
      id: "a",
      kind: "single" as const,
      title: "quiz.summary.answers" as const,
      options: [{ value: "x", label: "quiz.summary.cta" as const }],
    },
    {
      id: "b",
      kind: "single" as const,
      title: "quiz.summary.title" as const,
      options: [{ value: "y", label: "quiz.next" as const }],
    },
  ],
};

function hrefs() {
  return screen.getAllByRole("link").map((a) => a.getAttribute("href"));
}

describe("clickwrap consent (D-164)", () => {
  beforeEach(() => {
    accept.mockClear();
    state.needed = ["terms", "privacy"];
    localStorage.clear();
  });

  it("no checkbox: one line naming the product, with links to both documents", () => {
    render(
      <I18nProvider>
        <ConsentChecks needed={["terms", "privacy"]} checked={{}} onChange={() => {}} />
      </I18nProvider>,
    );
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    const line = screen.getByTestId("consent-clickwrap");
    expect(line.textContent).toContain(product.name);
    expect(line.textContent).toContain(t("consent.clickwrapTerms"));
    expect(line.textContent).toContain(t("consent.clickwrapPrivacy"));
    expect(line.textContent).not.toMatch(/\{(terms|privacy|name)\}/);
    expect(hrefs().some((h) => h?.endsWith("/syarat/"))).toBe(true);
    expect(hrefs().some((h) => h?.endsWith("/privasi/"))).toBe(true);
  });

  it("health data keeps an explicit, unticked box (falls back to single)", () => {
    expect(isClickwrap(["terms", "privacy", "sensitive_data"])).toBe(false);
    const onChange = vi.fn();
    render(
      <I18nProvider>
        <ConsentChecks needed={["terms", "privacy", "sensitive_data"]} checked={{}} onChange={onChange} />
      </I18nProvider>,
    );
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes).toHaveLength(1);
    expect(boxes[0]?.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByTestId("consent-clickwrap")).toBeNull();
  });

  it("consent screen: the button is on, the line sits under it, pressing it accepts", async () => {
    const onAccept = vi.fn(async () => {});
    render(
      <I18nProvider>
        <ConsentForm needed={["terms", "privacy"]} where="account" onAccept={onAccept} testID="go" />
      </I18nProvider>,
    );
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    const button = screen.getByTestId("go");
    const line = screen.getByTestId("consent-clickwrap");
    expect(button.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(button);
    await vi.waitFor(() => expect(onAccept).toHaveBeenCalledTimes(1));
  });

  it("useInlineConsent: ticked without a tick; accept() records every needed type", async () => {
    let hook: ReturnType<typeof useInlineConsent> | undefined;
    function Probe() {
      hook = useInlineConsent();
      return <>{hook.row}</>;
    }
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.getByTestId("consent-clickwrap")).toBeTruthy();
    expect(hook?.ticked).toBe(true);
    expect(await hook?.accept()).toBe(true);
    expect(accept).toHaveBeenCalledWith(["terms", "privacy"]);
    expect(refresh).toHaveBeenCalled();
  });

  it("quiz: answering the consent step records the consents, then advances", async () => {
    render(
      <I18nProvider>
        <QuizRunner quiz={quiz} onDone={() => {}} consentAt={0} />
      </I18nProvider>,
    );
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.getByTestId("consent-clickwrap")).toBeTruthy();
    fireEvent.click(screen.getByTestId("quiz-option"));
    await vi.waitFor(() => expect(accept).toHaveBeenCalledWith(["terms", "privacy"]));
    await vi.waitFor(() => expect(screen.getByText(t("quiz.summary.title"))).toBeTruthy());
    expect(screen.queryByTestId("consent-nudge")).toBeNull();
  });
});
