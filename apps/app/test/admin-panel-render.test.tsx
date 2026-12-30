import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// D-100: a product's own /admin section (e.g. scan feedback) shows to admins only, under the unit
// economics. Its data comes from the product's own requireAdmin-guarded route, not tested here.
const mock = vi.hoisted(() => ({ isAdmin: true, deleted: [] as unknown[], payments: [] as unknown[] }));
vi.mock("../src/features/slots", () => ({
  slots: { adminPanel: ({ locale }: { locale: string }) => <p data-testid="panel">{`panel:${locale}`}</p> },
}));
vi.mock("expo-router", () => ({ useRouter: () => ({ canGoBack: () => false, replace: () => {} }) }));
vi.mock("../src/core/admin/economics", () => ({ EconomicsSection: () => <p>economics</p> }));
vi.mock("../src/core/auth/use-me", () => ({
  useMe: () => ({ isPending: false, data: { user: { email: "a@example.com" }, isAdmin: mock.isAdmin } }),
}));
const ok = (body: unknown) => async () => ({ ok: true, json: async () => body });
vi.mock("../src/core/api", () => ({
  api: {
    api: {
      admin: {
        stats: {
          $get: ok({
            users: 1,
            activeUsers: 1,
            activeBySource: { trial: 0, paid: 1, admin_grant: 0 },
            revenueByMonth: [],
          }),
        },
        payments: { $get: async () => ({ ok: true, json: async () => ({ payments: mock.payments }) }) },
        webhooks: { $get: ok({ events: [] }) },
        grant: { $post: ok({ ok: true }) },
        "delete-user": {
          $post: async (args: unknown) => {
            mock.deleted.push(args);
            return { ok: true, status: 200, json: async () => ({ ok: true }) };
          },
        },
      },
    },
  },
}));

const { Admin } = await import("../src/core/signed-in/admin");
const { I18nProvider, t } = await import("../src/core/i18n");
const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider>
        <Admin />
      </I18nProvider>
    </QueryClientProvider>,
  );

describe("/admin product panel slot", () => {
  it("admins see it under the unit economics, with the locale", async () => {
    show();
    const panel = await screen.findByTestId("panel");
    expect(panel.textContent).toMatch(/^panel:(id|en)$/);
    const economics = screen.getByText("economics");
    expect(economics.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("everyone else sees neither the panel nor anything else of /admin", async () => {
    mock.isAdmin = false;
    show();
    await waitFor(() => expect(screen.getByText(t("admin.forbidden"))).toBeTruthy());
    expect(screen.queryByTestId("panel")).toBeNull();
    mock.isAdmin = true;
  });
});

describe("/admin delete a user (D-110)", () => {
  it("stays disabled until the email is typed twice the same, then sends both", async () => {
    show();
    const button = await screen.findByTestId("admin-delete-user");
    const email = screen.getByLabelText(/Email akun yang dihapus|Email of the account to delete/);
    const confirm = screen.getByLabelText(/Ketik ulang email|Type the email again/);
    fireEvent.change(email as HTMLElement, { target: { value: "budi@example.com" } });
    fireEvent.change(confirm as HTMLElement, { target: { value: "budi@exampel.com" } });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fireEvent.change(confirm as HTMLElement, { target: { value: "Budi@example.com" } });
    expect(button.getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(button);
    await waitFor(() =>
      expect(mock.deleted).toEqual([{ json: { email: "budi@example.com", confirm: "Budi@example.com" } }]),
    );
  });
});

describe("/admin payments: what the provider refused (D-180)", () => {
  const row = {
    id: "pay_1",
    email: "rina@example.com",
    planId: "3m",
    amountIdr: 49_000,
    status: "pending",
    createdAt: "2026-12-30T03:00:00.000Z",
    paidAt: null,
    failReason: null,
    refused: null,
  };
  const reason = "Mayar checkout failed (HTTP 401, 401: Unauthorized)";

  it("a try that worked later says when and after how many; a failed one keeps its reason and count", async () => {
    mock.isAdmin = true;
    mock.payments = [
      { ...row, refused: { count: 2, okAfterSec: 4, reason } },
      { ...row, id: "pay_2", status: "failed", failReason: reason, refused: { count: 4, okAfterSec: null, reason } },
      { ...row, id: "pay_3" },
    ];
    show();
    const worked = await screen.findAllByTestId("admin-payment-refused");
    expect(worked).toHaveLength(1);
    const said = t("admin.refused").replace("{n}", "2").replace("{s}", "4");
    expect(worked[0]?.textContent).toBe(`${said} ${reason}`);
    expect(screen.getByTestId("admin-payment-fail-reason").textContent).toBe(`${t("admin.failReason")} ${reason} (4×)`);
    mock.payments = [];
  });
});
