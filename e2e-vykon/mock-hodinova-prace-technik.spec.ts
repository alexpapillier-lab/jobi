import { expect, test } from "@playwright/test";
import { UZIVATEL, pripojBackend, vytvorData } from "./mock/backend";

/** Přepsaný technik hodinové práce nesmí zůstat propojený s účtem toho původního. */
test("změna technika u hodinové práce odpojí původní účet", async ({ page }) => {
  const data = vytvorData(3) as Record<string, Record<string, unknown>[]>;
  const t = data.tickets[0];
  Object.assign(t, {
    status: "in_progress",
    performed_repairs: [{ id: "h1", name: "Diagnostika", type: "hourly", hodiny: 1, sazba: 800, price: 800, estimatedTime: 60, technik: "Eva", technikUserId: UZIVATEL }],
  });
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const zapisy: { performed_repairs: Record<string, unknown>[] }[] = [];
  page.on("request", (r) => {
    if (r.method() === "PATCH" && r.url().includes("/rest/v1/tickets") && r.postDataJSON()?.performed_repairs) zapisy.push(r.postDataJSON());
  });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate((id) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders", openTicketId: id } })), t.id);
  const oprava = page.locator('[data-tour="detail-opravy"]');
  await oprava.getByRole("button", { name: "Upravit", exact: true }).first().click();
  await oprava.getByLabel("Technik").first().fill("Petr");
  await oprava.getByRole("button", { name: "Uložit", exact: true }).first().click();
  await expect.poll(() => zapisy.length, { timeout: 10_000 }).toBeGreaterThan(0);
  const prace = zapisy.at(-1)!.performed_repairs[0];
  expect(prace).toMatchObject({ technik: "Petr", hodiny: 1, sazba: 800 });
  expect(prace.technikUserId).toBeUndefined();
});
