import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/**
 * V počítačové aplikaci vrací `window.confirm` příslib a `window.prompt` nic.
 * Tady se to napodobí: „Zrušit“ musí akci zastavit a typ zařízení musí jít přidat.
 */
async function prihlas(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { confirm: unknown }).confirm = async () => { document.documentElement.dataset.ptalSe = "ano"; return false; };
    window.prompt = () => null;
  });
  await pripojBackend(page, vytvorData(30), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').first().waitFor({ timeout: 20_000 });
}

test("odmítnuté zahození nechá rozepsanou reklamaci být", async ({ page }) => {
  await prihlas(page);
  await page.getByRole("button", { name: /Nová zakázka/ }).first().waitFor();
  await page.getByRole("button", { name: /Reklamace/ }).first().click();
  await page.getByRole("button", { name: /Nová reklamace/ }).first().click();
  const okno = page.getByRole("dialog", { name: /reklamace/i });
  const jmeno = okno.getByRole("combobox", { name: /jméno|zákazník/i }).first();
  await jmeno.fill("Rozepsaný Zákazník");
  await okno.getByTitle("Zahodit rozpracovanou reklamaci").click();
  await expect(page.locator("html")).toHaveAttribute("data-ptal-se", "ano");
  await expect(jmeno).toHaveValue("Rozepsaný Zákazník");
});

test("typ zařízení jde přidat bez systémového okna", async ({ page }) => {
  await prihlas(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "orders_typy_zarizeni" } })));
  await page.getByRole("button", { name: "+ Typ zařízení" }).click();
  await page.getByRole("textbox", { name: /Název typu zařízení/ }).fill("Koloběžka");
  await page.keyboard.press("Enter");
  await expect(page.locator(".ui-card button[aria-expanded]").filter({ hasText: "Koloběžka" })).toBeVisible();
});
