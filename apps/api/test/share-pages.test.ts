import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";

// /s/* (D-149): the product's share pages (features/share-pages.ts), mounted by core at /s. Each
// case mocks the product's router, so these hold in every product repo whatever its own pages are.
// resetModules + doMock: a hoisted vi.mock didn't reach the API's own imports in the workers pool.
async function appWith(router: Hono) {
  vi.resetModules();
  vi.doMock("../src/features/share-pages", () => ({ sharePages: router }));
  return (await import("../src/index")).app;
}

const shell = {
  ...env,
  ASSETS: {
    fetch: async (req: Request) =>
      new Response(`shell ${new URL(req.url).pathname}`, { headers: { "content-type": "text/html" } }),
  },
};

describe("/s/* share pages", () => {
  it("a product's page answers at /s with the API's strict headers", async () => {
    const app = await appWith(
      new Hono()
        .get("/:id", (c) => c.html(`<title>${c.req.param("id")}</title>`))
        .get("/:id/image.png", (c) => c.body("png", 200, { "content-type": "image/png" })),
    );
    const page = await app.request("http://localhost/s/abc123", undefined, shell);
    expect([page.status, await page.text()]).toEqual([200, "<title>abc123</title>"]);
    expect(page.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    const image = await app.request("http://localhost/s/abc123/image.png", undefined, shell);
    expect([image.status, image.headers.get("content-type")]).toEqual([200, "image/png"]);
    expect(image.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("a path the product's router doesn't answer is the app's shell, unchanged", async () => {
    const app = await appWith(new Hono().get("/:id", (c) => c.text("page")));
    const res = await app.request("http://localhost/s/a/b/c", undefined, shell);
    expect([res.status, await res.text()]).toEqual([200, "shell /s/a/b/c"]);
    expect(res.headers.get("content-security-policy")).toBeNull();
  });

  it("without product pages (the template's default), every /s path is the app's shell", async () => {
    const app = await appWith(new Hono());
    for (const path of ["/s/abc", "/s/abc/image.png"]) {
      const res = await app.request(`http://localhost${path}`, undefined, shell);
      expect([res.status, await res.text()]).toEqual([200, `shell ${path}`]);
      expect(res.headers.get("content-security-policy")).toBeNull();
    }
  });
});
