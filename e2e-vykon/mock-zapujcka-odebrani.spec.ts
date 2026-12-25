import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Odebrání smaže celý záznam o půjčení – jedno kliknutí nesmí stačit. Překlep v IČO se ukáže. */
test("odebrání půjčky se zeptá a překlep v IČO upozorní", async ({ page }) => {
  const data = vytvorData(3) as Record<string, Record<string, unknown>[]>;
  const [a] = data.tickets;
  Object.assign(a, { status: "in_progress", code: "ZKA0001", customer_ico: "12345678", loaner: { nazev: "iPhone SE", pujceno: "2026-12-20" } });
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const zapisy: Record<string, unknown>[] = [];
  page.on("request", (r) => { if (r.method() === "PATCH" && r.url().includes("/rest/v1/tickets")) zapisy.push(r.postDataJSON()); });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate((i) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders", openTicketId: i } })), a.id);
  const karta = page.locator("#detail-zapujcka");
  const okno = page.getByRole("dialog", { name: "Odebrat záznam o půjčení" });
  await karta.getByRole("button", { name: "Odebrat" }).click();
  await okno.getByRole("button", { name: "Zrušit" }).click();
  await expect(karta.getByText("iPhone SE")).toBeVisible();
  expect(zapisy.filter((z) => "loaner" in z)).toEqual([]);
  await karta.getByRole("button", { name: "Odebrat" }).click();
  await okno.getByRole("button", { name: "Odebrat" }).click();
  await expect(karta.getByRole("button", { name: "Půjčit náhradní zařízení" })).toBeVisible();
  await expect.poll(() => zapisy.filter((z) => "loaner" in z).map((z) => z.loaner)).toEqual([null]);

  await page.locator('[data-tour="detail-upravit"]').click();
  const hlaska = page.getByText("Zkontrolujte IČO, nejspíš je v něm překlep.");
  await expect(hlaska).toBeVisible();
  await page.locator(".zk-detail").getByRole("textbox", { name: "IČO" }).fill("12345679");
  await expect(hlaska).toHaveCount(0);
});
