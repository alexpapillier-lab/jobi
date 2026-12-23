import { test, expect } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/**
 * Stránky mimo Zakázky mají vlastní soubor JS (src/lib/linaStranka.tsx).
 * Když se nepodaří stáhnout (výpadek signálu), nesmí spadnout celá aplikace:
 * chyba se ukáže jen místo té stránky, ostatní fungují dál a po obnovení
 * spojení se stránka načte.
 */
test("stránka, jejíž kód se nestáhl: chyba jen místo ní, pak se načte", async ({ page }) => {
  let blok = true;
  await page.route(/\/static\/Customers-.*\.js/, (r) => (blok ? r.abort() : r.continue()));
  await pripojBackend(page, vytvorData(300), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const prihlaseno = () => page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").first().waitFor();
  const zakaznici = page.locator('[data-tour="sidebar-nav-customers"]').first();
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await prihlaseno();

  // První neúspěch: záložka se smí jednou sama obnovit (chybějící soubor po
  // vydání nové verze, src/lib/aktualizaceWebu.ts). Druhý už ukáže chybu.
  let nacteni = 0;
  page.on("load", () => nacteni++);
  await zakaznici.click();
  await page.waitForTimeout(2_500);
  if (nacteni > 0) {
    await prihlaseno();
    await zakaznici.click();
  }
  await expect(page.getByText("Stránku se nepodařilo načíst")).toBeVisible();

  // Zbytek aplikace běží dál.
  await page.locator('[data-tour="sidebar-nav-orders"]').first().click();
  await expect(page.locator('[data-tour="orders-list"]')).toBeVisible();

  // Spojení je zpět. Chrome si nepovedený modul pamatuje do obnovení záložky,
  // proto po „Zkusit znovu“ může zbýt jen „Obnovit aplikaci“.
  blok = false;
  await zakaznici.click();
  await page.getByRole("button", { name: "Zkusit znovu" }).click();
  await page.waitForTimeout(1_500);
  const obnovit = page.getByRole("button", { name: "Obnovit aplikaci" });
  if (await obnovit.count()) {
    await obnovit.click();
    await prihlaseno();
    await zakaznici.click();
  }
  await expect(page.locator('[data-tour="page-customers"] [data-stranka-nacita]')).toHaveCount(0);
  await expect(page.locator('[data-tour="page-customers"]')).toContainText("Zákazníci");
});

/**
 * Kód stránek se stahuje i dopředu (v klidu po přihlášení, při najetí na
 * položku menu). Když se takové stažení nepovede, nikdo na stránku nečeká –
 * záložka se kvůli tomu sama obnovit nesmí (src/lib/zajemOKod.ts).
 */
test("nepovedené přednačtení stránky záložku neobnoví", async ({ page }) => {
  let pokusu = 0;
  await page.route(/\/static\/Customers-.*\.js/, (r) => { pokusu++; return r.abort(); });
  await pripojBackend(page, vytvorData(300), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").first().waitFor();
  let nacteni = 0;
  page.on("load", () => nacteni++);
  // Přednačtení v klidu (začíná 1,5 s po přihlášení) a pak dvakrát najetí na položku menu.
  await expect.poll(() => pokusu, { timeout: 20_000 }).toBeGreaterThan(0);
  const zakaznici = page.locator('[data-tour="sidebar-nav-customers"]').first();
  for (let i = 0; i < 2; i++) {
    await zakaznici.hover();
    await page.waitForTimeout(800);
    await page.locator('[data-tour="orders-list"]').first().hover();
  }
  await page.waitForTimeout(1_500);
  expect(nacteni, "záložka se sama neobnovila").toBe(0);
  await expect(page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").first()).toBeVisible();
});
