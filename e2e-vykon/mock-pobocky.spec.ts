import { test, expect } from "@playwright/test";
import { pripojBackend, SERVIS, vytvorData, type Statistika } from "./mock/backend";

/**
 * Člen omezený na pobočky (branch_ids) nad falešným backendem.
 *
 * 1) Načtení poboček a členství proběhne jednou, ne dokola: dřív `reload`
 *    závisel na stavu povolených poboček (nové pole po každém načtení), efekt
 *    se spouštěl znovu a omezený člen posílal stovky dotazů za sekundu (#73).
 * 2) Filtr seznamu startuje na domovské pobočce a drží se (dřív ho smyčka
 *    pořád shazovala na „všechny“); po volbě „Všechny pobočky“ jsou vidět
 *    zakázky všech povolených poboček a žádná z nepovolené.
 *
 *   npx playwright test -c playwright.vykon-mock.config.ts mock-pobocky
 */
const HLAVNI = "bbbbbbbb-0000-4000-8000-000000000001";
const BRNO = "bbbbbbbb-0000-4000-8000-000000000002";
const OSTRAVA = "bbbbbbbb-0000-4000-8000-000000000003";

test("omezený člen: pobočky jednou, filtr na domovské, „všechny“ jen povolené", async ({ page }) => {
  const chyby: string[] = [];
  page.on("pageerror", (e) => chyby.push(String(e)));
  await page.addInitScript(() => {
    localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ orders: { displayMode: "list", pageSize: 50, customerPhoneRequired: true } }));
  });
  const stat: Statistika = { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] };
  const data = vytvorData(30);
  const zaklad = { service_id: SERVIS, active: true, created_at: "2025-01-01T00:00:00Z" };
  data.branches = [
    { ...zaklad, id: HLAVNI, name: "Hlavní pobočka", is_default: true, order_index: 0 },
    { ...zaklad, id: BRNO, name: "Brno", is_default: false, order_index: 1 },
    { ...zaklad, id: OSTRAVA, name: "Ostrava", is_default: false, order_index: 2 },
  ];
  data.service_memberships = data.service_memberships.map((m) => ({ ...m, role: "member", capabilities: {}, branch_ids: [BRNO, OSTRAVA], home_branch_id: OSTRAVA }));
  // Po deseti zakázkách na každou pobočku.
  data.tickets.forEach((t, i) => { t.branch_id = [HLAVNI, BRNO, OSTRAVA][i % 3]; });
  const kod = (pobocka: string) => String(data.tickets.find((t) => t.branch_id === pobocka)!.code);

  await pripojBackend(page, data, stat);
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").first().waitFor({ timeout: 60_000 });

  // 1) Žádná smyčka: za 5 s klidu nanejvýš pár načtení poboček a členství.
  const pocet = () =>
    [...stat.podleCesty].filter(([k]) => k.startsWith("GET /rest/v1/branches") || k.startsWith("GET /rest/v1/service_memberships")).reduce((s, [, v]) => s + v.n, 0);
  const pred = pocet();
  await page.waitForTimeout(5_000);
  expect(pocet() - pred, "pobočky a členství se nenačítají dokola").toBeLessThanOrEqual(2);
  expect(pocet(), "pobočky a členství celkem").toBeLessThan(20);

  // 2) Filtr drží domovskou pobočku: Ostrava ano, Brno a hlavní ne.
  const seznam = page.locator('[data-tour="orders-list"]');
  const vidim = (k: string) => seznam.locator(`:text-is("${k}")`);
  await expect(vidim(kod(OSTRAVA)).first()).toBeVisible();
  await expect(vidim(kod(BRNO))).toHaveCount(0);
  await expect(vidim(kod(HLAVNI))).toHaveCount(0);

  // „Všechny pobočky“ = všechny povolené.
  await page.getByRole("button", { name: "Všechny pobočky", exact: true }).first().click();
  await expect(vidim(kod(BRNO)).first()).toBeVisible({ timeout: 10_000 });
  await expect(vidim(kod(OSTRAVA)).first()).toBeVisible();
  // Nepovolená pobočka se v přepínači nenabízí (data hlavní pobočky v mocku
  // RLS neodfiltruje – to hlídá databáze, sondy v rls-probe).
  await expect(page.getByRole("button", { name: "Hlavní pobočka", exact: true })).toHaveCount(0);

  expect(chyby, "chyby stránky").toEqual([]);
});
