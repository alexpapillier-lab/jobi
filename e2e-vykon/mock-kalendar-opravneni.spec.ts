import { test, expect, type Page } from "@playwright/test";
import { nastavRls, odpojRealtime, pripojBackend, posliSmazani, posliZmenu, vytvorData, POBOCKA, type Statistika } from "./mock/backend";

/**
 * Kalendář – cílené ověření realtime (PR #66):
 *   A) přesun zakázky mezi pobočkami s rozdílným oprávněním,
 *   B) ztráta oprávnění (pobočka odebrána),
 *   C) výpadek spojení a změny během něj + změna během obnovy,
 *   D) souběh realtime změny a načítání nového období.
 * Falešný backend napodobuje RLS: řádek mimo povolené pobočky dotaz nevrátí
 * a realtime změnu, po které není vidět, nepošle (jako Supabase).
 *
 *   npx playwright test -c playwright.vykon-mock.config.ts mock-kalendar-opravneni
 */
const B2 = "bbbbbbbb-0000-4000-8000-000000000002";
const B3 = "bbbbbbbb-0000-4000-8000-000000000003";
const vidim = (page: Page, kod: string) => page.locator('[data-testid="kalendar"]').locator(`:text("${kod}"):visible`);

test("kalendář – oprávnění, výpadek a souběh", async ({ page }) => {
  test.setTimeout(300_000);
  const chyby: string[] = [];
  page.on("pageerror", (e) => chyby.push(String(e)));
  const stat: Statistika = { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] };
  const data = vytvorData(1000);
  // Data jsou ukotvená k pevnému dni, test se ale ptá na týdny kolem dneška –
  // bez posunu by z testovaného období časem vypadla (stalo se po 14. 12. 2026).
  const posun = Date.now() - Math.max(...data.tickets.map((t) => Date.parse(String(t.created_at))));
  const posunDat = (r: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(r)) {
      if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v)) r[k] = new Date(Date.parse(v) + posun).toISOString();
    }
  };
  data.tickets.forEach(posunDat);
  data.warranty_claims?.forEach(posunDat);
  const pobocka = (id: string, name: string) => ({ ...data.branches[0], id, name, is_default: false });
  data.branches.push(pobocka(B2, "Druhá pobočka"), pobocka(B3, "Cizí pobočka"));
  // Technik omezený na dvě pobočky (branch_ids); třetí nevidí.
  const clen = data.service_memberships[0];
  data.service_memberships[0] = { ...clen, role: "member", branch_ids: [POBOCKA, B2], home_branch_id: POBOCKA };
  let povolene = new Set([POBOCKA, B2]);
  await pripojBackend(page, data, stat);
  nastavRls((tabulka, r) => !["tickets", "warranty_claims", "branches"].includes(tabulka) || povolene.has(String(tabulka === "branches" ? r.id : r.branch_id)));

  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").first().waitFor({ timeout: 120_000 });
  await page.locator('[data-tour="sidebar-nav-calendar"]').first().click();
  await page.getByText("Načítání kalendáře").waitFor({ state: "detached", timeout: 60_000 }).catch(() => {});

  const vzor = data.tickets.find((t) => t.status === "received")!;
  const zitra = new Date(Date.now() + 86_400_000).toISOString();
  const nova = (n: number) => ({ ...vzor, id: `99999999-0000-4000-8000-00000000000${n}`, code: `ZK99999${n}`, customer_name: `Kolega ${n}`, expected_completion_at: zitra, created_at: new Date().toISOString(), branch_id: POBOCKA, version: 1 });

  // A) Přesun mezi pobočkami
  const a = nova(1);
  posliZmenu(data, "tickets", a);
  await expect(vidim(page, a.code).first()).toBeVisible({ timeout: 20_000 });
  // Do jiné povolené pobočky: změna přijde, filtr aktivní (domovské) pobočky ji schová; zpět se ukáže.
  posliZmenu(data, "tickets", { ...a, branch_id: B2, version: 2 });
  await expect(vidim(page, a.code)).toHaveCount(0, { timeout: 5_000 });
  posliZmenu(data, "tickets", { ...a, branch_id: POBOCKA, version: 3 });
  await expect(vidim(page, a.code).first()).toBeVisible({ timeout: 5_000 });

  const dotazuPred = stat.dotazu;
  const t0 = Date.now();
  posliZmenu(data, "tickets", { ...a, branch_id: B3, version: 4 }); // do cizí: realtime mlčí
  await page.waitForTimeout(5000);
  const visiPoPresunu = (await vidim(page, a.code).count()) > 0;

  await expect(vidim(page, a.code)).toHaveCount(0, { timeout: 80_000 });
  const zmizeloZa = Date.now() - t0;
  const dotazuPo = stat.dotazu - dotazuPred;
  // Pojistka = jedno načtení aktivních položek (+ případně pár drobných); ne smyčka.
  expect(dotazuPo, "dotazů mezi přesunem a zmizením").toBeLessThan(30);
  expect(zmizeloZa, "zmizí až pojistkou (realtime nic neposlal)").toBeGreaterThan(20_000);
  console.log(`  A: přesun do cizí pobočky – realtime nic nepošle (visí: ${visiPoPresunu}), zmizí po ${Math.round(zmizeloZa / 1000)} s (pojistka omezeného člena), ${dotazuPo} dotazů`);
  posliZmenu(data, "tickets", { ...a, branch_id: POBOCKA, version: 5 }); // zpět: přijde jako nová
  await expect(vidim(page, a.code).first()).toBeVisible({ timeout: 10_000 });

  // B) Ztráta oprávnění: správce odebere pobočku POBOCKA.
  const b = nova(2);
  posliZmenu(data, "tickets", b);
  await expect(vidim(page, b.code).first()).toBeVisible({ timeout: 20_000 });
  povolene = new Set([B2]);
  data.service_memberships[0] = { ...data.service_memberships[0], branch_ids: [B2] };
  // Odchod a návrat do kalendáře (data starší než 5 s se načtou znovu).
  await page.locator('[data-tour="sidebar-nav-orders"]').first().click();
  await page.waitForTimeout(6000);
  await page.locator('[data-tour="sidebar-nav-calendar"]').first().click();
  await expect(vidim(page, b.code)).toHaveCount(0, { timeout: 20_000 });
  await expect(vidim(page, a.code)).toHaveCount(0);
  console.log("  B: po ztrátě oprávnění položky pobočky zmizí (návrat do kalendáře; jinak nejpozději pojistka)");
  povolene = new Set([POBOCKA, B2]);
  data.service_memberships[0] = { ...data.service_memberships[0], branch_ids: [POBOCKA, B2] };

  // C) Výpadek: změna během výpadku se dočte; změna během obnovy se neztratí.
  const c1 = nova(3);
  const c2 = nova(4);
  let poslano = false;
  stat.zdrzeni = async (cesta) => {
    if (poslano || !cesta.startsWith("/rest/v1/tickets") || !cesta.includes("status=not.in")) return;
    poslano = true; // data obnovy jsou už vybraná (bez c2) – c2 přijde realtime mezitím
    posliZmenu(data, "tickets", c2);
    await new Promise((r) => setTimeout(r, 500));
  };
  odpojRealtime();
  data.tickets.unshift(c1); // kolega uloží během výpadku – žádná zpráva
  await expect(vidim(page, c1.code).first()).toBeVisible({ timeout: 40_000 });
  await expect(vidim(page, c2.code).first()).toBeVisible({ timeout: 5_000 });
  stat.zdrzeni = undefined;
  console.log(`  C: po obnovení spojení dočteno (${c1.code}); změna během načítání zachována (${c2.code}), zdrženo: ${poslano}`);

  // D) Souběh: smazání dokončené zakázky, zatímco se načítá nové období.
  await page.locator('[data-tour="calendar-pohled-osa"]').first().click();
  await page.getByRole("button", { name: "Týden", exact: true }).first().click();
  await page.locator('[data-tour="calendar-filtr"]').first().click();
  await page.getByRole("button", { name: "Všechny", exact: true }).first().click();
  await page.keyboard.press("Escape");
  const prekryv = page.locator('div[role="presentation"]').last();
  if (await prekryv.isVisible().catch(() => false)) await prekryv.click({ position: { x: 5, y: 5 } });
  // Týden o dva zpět leží mimo načtené okno (zobrazený týden ±7 dní) → nové načítání.
  const ted = new Date();
  const pondeli = new Date(ted.getFullYear(), ted.getMonth(), ted.getDate() - ((ted.getDay() + 6) % 7));
  const od = pondeli.getTime() - 13 * 86_400_000;
  const doo = pondeli.getTime() - 9 * 86_400_000;
  const vMesici = data.tickets.filter((t) => t.status === "issued" && t.branch_id === POBOCKA && Date.parse(t.created_at) > od && t.completed_at && Date.parse(t.completed_at) < doo && Date.parse(t.created_at) < doo);
  expect(vMesici.length, "dokončené zakázky v testovaném týdnu").toBeGreaterThan(1);
  const [smazana, zustava] = vMesici;
  // Časová osa ukazuje zařízení a zákazníka; číslo zakázky nese popisek tlačítka.
  const naOse = (kod: string) => page.locator(`[data-testid="kalendar"] button[aria-label^="${kod}"]:visible`);
  let zdrzeno = false;
  stat.zdrzeni = async (cesta) => {
    if (zdrzeno || !cesta.startsWith("/rest/v1/tickets") || !cesta.includes("completed_at=gte")) return;
    zdrzeno = true; // snímek nového období ještě obsahuje `smazana`
    posliSmazani(data, "tickets", smazana.id);
    await new Promise((r) => setTimeout(r, 500));
  };
  await page.getByRole("button", { name: "Předchozí období" }).first().click();
  await page.getByRole("button", { name: "Předchozí období" }).first().click();
  await expect(naOse(zustava.code).first()).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1000);
  await expect(naOse(smazana.code)).toHaveCount(0);
  stat.zdrzeni = undefined;
  console.log(`  D: smazání během načítání období zachováno (zdrženo: ${zdrzeno}; ${smazana.code} pryč, ${zustava.code} vidět)`);

  expect(chyby, "chyby stránky").toEqual([]);
});
