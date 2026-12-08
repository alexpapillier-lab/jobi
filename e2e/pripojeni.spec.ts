import { test, expect, type Page, type Route } from "@playwright/test";
import { prihlasSe } from "./pomocnici";

/**
 * Úvodní kontrola připojení (OnlineGate) nesmí čekat donekonečna.
 *
 * Dřív při startu bez odpovědi cloudu visela obrazovka „Kontrola připojení
 * k cloudu…“ bez jakékoli možnosti něco udělat. Teď se po chvíli ukáže
 * vysvětlení s tlačítkem „Zkusit znovu“, po vypršení pokusů srozumitelná
 * hláška a aplikace to sama zkouší dál s odstupem.
 *
 * Síť se shazuje jen v tomhle okně prohlížeče (page.route), databáze se
 * nedotkne. Přihlášení zůstává v localStorage, takže po obnovení stránky
 * se aplikace rovnou snaží připojit.
 */
test.describe.configure({ mode: "serial" });

const SUPABASE = new URL(process.env.VITE_SUPABASE_URL ?? "http://127.0.0.1:54321").origin;
const NA_SUPABASE = (u: URL) => u.origin === SUPABASE;

/** Supabase přestane odpovídat: HTTP dotazy visí, realtime se hned zavře. */
async function odpojCloud(page: Page, jak: "visi" | "selhava"): Promise<Route[]> {
  const visici: Route[] = [];
  await page.route(NA_SUPABASE, (route) => {
    if (jak === "selhava") return route.abort("failed");
    visici.push(route);
  });
  // Živé realtime spojení OnlineGate bere jako důkaz, že cloud běží.
  await page.routeWebSocket(/\/realtime\/v1\//, (ws) => ws.close());
  return visici;
}

async function pripojCloud(page: Page, visici: Route[]): Promise<void> {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  for (const r of visici) await r.abort("failed").catch(() => {});
}

const brana = (page: Page) => page.getByRole("heading", { name: "Cloud není dostupný" });

test("když cloud neodpovídá, kontrola připojení skončí hláškou a zkouší to sama dál", async ({ page }) => {
  test.setTimeout(120_000);
  await prihlasSe(page);
  const visici = await odpojCloud(page, "visi");
  await page.reload();

  await expect(page.getByText("Kontrola připojení k cloudu")).toBeVisible({ timeout: 15_000 });
  // Po pár vteřinách čekání vysvětlení a tlačítko – ne jen nekonečný nápis.
  await expect(page.getByText("Trvá to déle než obvykle")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Zkusit znovu" })).toBeVisible();

  // Po vypršení pokusů (2× 10 s) srozumitelná hláška a odpočet dalšího pokusu.
  await expect(brana(page)).toBeVisible({ timeout: 35_000 });
  await expect(page.getByText(/Kontrola připojení trvá příliš dlouho|Nelze se připojit k cloudu/)).toBeVisible();
  await expect(page.locator("[data-dalsi-pokus]")).toContainText(/Další pokus za \d+ s/);

  // Cloud se vrátí – bez klikání se aplikace připojí sama.
  await pripojCloud(page, visici);
  await expect(brana(page)).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText("Kontrola připojení k cloudu")).toHaveCount(0);
});

test("„Zkusit znovu“ po výpadku připojí aplikaci hned", async ({ page }) => {
  await prihlasSe(page);
  const visici = await odpojCloud(page, "selhava");
  await page.reload();

  await expect(brana(page)).toBeVisible({ timeout: 30_000 });
  await pripojCloud(page, visici);
  await page.getByRole("button", { name: "Zkusit znovu" }).click();
  // Automatický pokus je až za 5 s; tlačítko musí zabrat dřív.
  await expect(brana(page)).toHaveCount(0, { timeout: 4_000 });
});
