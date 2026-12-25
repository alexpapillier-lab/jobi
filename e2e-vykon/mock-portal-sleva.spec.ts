import { readFileSync, existsSync } from "node:fs";
import { expect, test } from "@playwright/test";

/** Schválená nabídka se slevou: položky musí sedět s cenou „Celkem“, i než servis zapíše provedené opravy. */
test("portál ukáže slevu i v ceně podle schválené nabídky", async ({ page }) => {
  const typy: Record<string, string> = { html: "text/html", js: "text/javascript", css: "text/css", svg: "image/svg+xml" };
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname.endsWith("/portal-ticket")) {
      return route.fulfill({
        status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" },
        body: JSON.stringify({
          ok: true, payment: null, service: { name: "Zkušební servis" },
          ticket: {
            code: "ZK1", deviceLabel: "iPhone 13", createdAt: "2026-12-20T10:00:00Z", status: { isFinal: false }, performedRepairs: [], totalPrice: 0, discount: null,
            quote: { status: "approved", amount: 1350, decidedAt: "2026-12-21T10:00:00Z", items: [{ name: "Displej", price: 1000 }, { name: "Baterie", price: 500 }] },
          },
        }),
      });
    }
    const cesta = `web${u.pathname.endsWith("/") ? `${u.pathname}index.html` : u.pathname}`;
    if (u.hostname !== "portal.test" || !existsSync(cesta)) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ status: 200, contentType: typy[cesta.split(".").pop()!] ?? "application/octet-stream", body: readFileSync(cesta) });
  });
  await page.goto("http://portal.test/z/?t=11111111-1111-4111-8111-111111111111");
  const cena = page.locator("#cardPrice");
  await expect(cena).toContainText("Podle schválené cenové nabídky.");
  expect((await cena.innerText()).replace(/\s+/g, " ")).toMatch(/Sleva −150 Kč.*Celkem 1 350 Kč/);
});
