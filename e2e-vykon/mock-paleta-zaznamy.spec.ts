import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** ⌘K nabídne konkrétní zakázku a otevře ji; Enter po napsání jména dál hledá v seznamu. */
test("hledání ⌘K otevře nalezenou zakázku a Enter nemění význam", async ({ page }) => {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  const kod = String(data.tickets[2].code);
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });

  const paleta = page.getByRole("dialog", { name: "Hledat nebo skočit" });
  await page.keyboard.press("ControlOrMeta+k");
  await paleta.getByRole("combobox").fill(kod);
  const zakazka = paleta.getByRole("option").filter({ hasText: `${kod} · ` });
  await expect(zakazka).toBeVisible();
  await expect(paleta.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  await expect(paleta.getByRole("option").first()).toContainText("v zakázkách");
  await zakazka.click();
  await expect(paleta).toBeHidden();
  await expect(page.getByRole("button", { name: /Přidat opravu/ }).first()).toBeVisible();
});
