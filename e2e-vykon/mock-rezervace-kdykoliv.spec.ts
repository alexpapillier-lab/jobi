import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** „Kdykoliv během otevírací doby“: servis vidí den a „kdykoliv“, ne čas otevření. */
test("rezervace na den bez hodiny ukazuje „kdykoliv“ v Kalendáři i na Dnes", async ({ page }) => {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  const dnes9 = new Date();
  dnes9.setHours(9, 0, 0, 0);
  const rez = (n: number, jmeno: string, kdykoliv: boolean) => ({
    id: `eeeeeeee-0000-4000-8000-00000000000${n}`, service_id: data.services[0].id, status: "new", customer_name: jmeno,
    customer_phone: "+420700000000", customer_email: `r${n}@example.test`, device_label: "iPhone 13", repair_name: "Výměna baterie",
    repair_id: null, repair_ids: null, model_name: null, price_estimate: 1490, duration_min: 90, note: null,
    preferred_at: dnes9.toISOString(), preferred_kdykoliv: kdykoliv, ticket_id: null, created_at: new Date(Date.now() - 864e5).toISOString(), oznameni: [], historie: [],
  });
  data.bookings = [rez(1, "Kdykoliv Testová", true), rez(2, "Přesná Testová", false)];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  const jdi = (stranka: string) => page.evaluate((s) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: s } })), stranka);

  await jdi("calendar");
  const panel = page.locator("[data-rezervace-panel]");
  await panel.waitFor();
  const hlava = panel.locator(".kl-pruh__hlava");
  if (await hlava.count() && (await hlava.getAttribute("aria-expanded")) === "false") await hlava.click();
  const radek = panel.locator('[data-rezervace$="1"]');
  await expect(radek).toContainText("kdykoliv");
  await expect(radek).not.toContainText("09:00");
  await expect(radek).not.toContainText("Termín minul");
  await expect(radek).not.toContainText("Kolize");
  await expect(panel.locator('[data-rezervace$="2"]')).toContainText("09:00");

  const polozka = page.locator('[data-rezervace-polozka$="1"]');
  await expect(polozka).toContainText("kdykoliv");
  await expect(polozka).not.toContainText(/\d:\d\d/);

  // Přesun: hodina se nepředvyplní, bez výběru nejde uložit.
  await radek.getByRole("button", { name: "Přesunout" }).click();
  const okno = page.getByRole("dialog", { name: "Přesunout rezervaci" });
  await expect(okno).toContainText("kdykoliv");
  await expect(okno.getByRole("button", { name: "Přesunout", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");

  // Časová osa: den i starší pruhy.
  await page.locator('[data-tour="calendar-pohled-osa"]').click();
  await expect(page.getByTestId("kalendar").getByRole("button", { name: /Rezervace Kdykoliv Testová.*kdykoliv/ }).first()).toBeVisible();

  await jdi("dnes");
  const karta = page.locator('[data-tour="dnes-rezervace"]');
  await expect(karta).toContainText("Kdykoliv Testová");
  await expect(karta).toContainText("kdykoliv");
  await expect(karta.getByText("09:00")).toHaveCount(1);
});
