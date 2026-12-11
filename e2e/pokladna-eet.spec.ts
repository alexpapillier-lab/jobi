import { test, expect, type Page } from "@playwright/test";
import { SERVIS, prihlasSe, testovaciJmeno, zalozZakazku } from "./pomocnici";

/**
 * Okno platby v detailu zakázky se zapnutou EET (Playground, bez certifikátu –
 * nic se nikam neodesílá).
 *
 * 1) Souběh: okno je otevřené, mezitím zakázku zaplatí jiné zařízení. Potvrzení
 *    okna platbu nezapíše (server porovná „zaplaceno dosud“), obsluha dostane
 *    hlášku a okno se zavře.
 * 2) Skutečný čas platby: platba zapsaná později (výpadek internetu) nese čas,
 *    kdy zákazník platil – v pohybu i v tržbě EET. Čas v budoucnosti okno
 *    odmítne.
 *
 * Stav se ověřuje v databázi přes REST s tokenem přihlášeného majitele, ne
 * z obrazovky. Na konci se EET i pokladna v nastavení servisu zase vypnou.
 */
test.describe.configure({ mode: "serial" });

type Pripojeni = { origin?: string; apikey?: string; authorization?: string };

function odposlechniSupabase(page: Page): Pripojeni {
  const stav: Pripojeni = {};
  page.on("request", (r) => {
    const url = r.url();
    if (!url.includes("/rest/v1/")) return;
    const h = r.headers();
    if (!h["apikey"]) return;
    stav.origin = new URL(url).origin;
    stav.apikey = h["apikey"];
    const auth = h["authorization"];
    if (auth && auth.replace(/^Bearer\s+/i, "") !== h["apikey"]) stav.authorization = auth;
  });
  return stav;
}

async function rpc<T>(page: Page, p: Pripojeni, nazev: string, args: Record<string, unknown>): Promise<T> {
  const r = await page.request.post(`${p.origin}/rest/v1/rpc/${nazev}`, {
    headers: { "Content-Type": "application/json", apikey: p.apikey!, Authorization: p.authorization! },
    data: args,
    failOnStatusCode: false,
  });
  const text = await r.text();
  if (r.status() >= 400) throw new Error(`${nazev}: ${r.status()} ${text}`);
  return (text ? JSON.parse(text) : null) as T;
}

async function radky<T>(page: Page, p: Pripojeni, dotaz: string): Promise<T[]> {
  const r = await page.request.get(`${p.origin}/rest/v1/${dotaz}`, {
    headers: { apikey: p.apikey!, Authorization: p.authorization! },
  });
  expect(r.status(), dotaz).toBeLessThan(400);
  return (await r.json()) as T[];
}

const zakaznik = testovaciJmeno("PokladnaEET");

test("okno platby: souběh dvou zařízení a skutečný čas platby po výpadku", async ({ page }) => {
  test.setTimeout(180_000);
  const p = odposlechniSupabase(page);
  await prihlasSe(page);
  await expect.poll(() => !!p.authorization, { timeout: 15_000 }).toBe(true);

  // Pokladna a EET (Playground) pro hlavní firmu servisu.
  await rpc(page, p, "update_service_settings", { p_service_id: SERVIS.id, p_patch: { config: { pokladna: true, pokladna_zaokrouhlovat: false } } });
  const pokladny = await radky<{ id: string }>(page, p, `pokladny?service_id=eq.${SERVIS.id}&archivovana_at=is.null&select=id`);
  if (!pokladny.length) {
    await rpc(page, p, "pokladna_uloz", { p_id: null, p_service_id: SERVIS.id, p_nazev: "E2E pokladna", p_branch_id: null, p_pocatecni_stav: 0, p_poradi: null, p_archivovat: false });
  }
  await rpc(page, p, "eet_nastaveni_uloz", { p_service_id: SERVIS.id, p_firma_id: null, p_rezim: "jobi", p_prostredi: "playground", p_eic: "CZ00000019", p_externi_nazev: null, p_dysko_evidovat: false });

  try {
    // Načíst aplikaci znovu, ať vidí zapnutou pokladnu i EET.
    // Zakázku nejde založit, dokud se nenačtou statusy servisu („Statusy se
    // ještě načítají“) – po reloadu na ně počkat, stejně jako prihlasSe.
    const statusy = page.waitForResponse((r) => r.url().includes("/rest/v1/service_statuses") && r.ok(), { timeout: 45_000 });
    await page.reload();
    await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
    await statusy;
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    const kod = await zalozZakazku(page, { zakaznik, zarizeni: "iPhone 13", nechatOtevrene: true });
    const [zakazka] = await radky<{ id: string }>(page, p, `tickets?service_id=eq.${SERVIS.id}&code=eq.${kod}&select=id`);
    expect(zakazka?.id, "zakázka v databázi").toBeTruthy();
    const platby = () => radky<{ id: string; castka: number; cas_platby: string | null; created_at: string }>(
      page, p, `pokladna_pohyby?ticket_id=eq.${zakazka.id}&druh=eq.zakazka&select=id,castka,cas_platby,created_at&order=created_at`);

    // ── 1) Souběh ──────────────────────────────────────────────────────────
    await page.getByRole("button", { name: /^Zaplatit/ }).click();
    const okno = page.getByRole("dialog").filter({ hasText: "Platba" });
    await expect(okno).toBeVisible();
    // Mezitím zaplatí jiné zařízení (okno pořád ukazuje „zaplaceno 0“).
    const pokladnaId = (await radky<{ id: string }>(page, p, `pokladny?service_id=eq.${SERVIS.id}&archivovana_at=is.null&select=id&order=poradi,created_at`))[0].id;
    await rpc(page, p, "pokladna_zaplatit", {
      p_pokladna_id: pokladnaId, p_druh: "zakazka", p_castka: 50, p_zpusob: "cash", p_ticket_id: zakazka.id, p_invoice_id: null,
      p_zaokrouhleni: 0, p_popis: null, p_klic: crypto.randomUUID(), p_eet_evidovat: null, p_zaplaceno_dosud: 0,
    });
    await okno.getByLabel("Částka (zakázka nemá cenu)").fill("100");
    await okno.getByRole("button", { name: /^Zaplaceno/ }).click();
    await expect(page.getByText(/Zakázku mezitím zaplatil někdo jiný \(zaplaceno je teď 50,00 Kč\)/)).toBeVisible({ timeout: 15_000 });
    await expect(okno).toBeHidden();
    expect((await platby()).map((x) => Number(x.castka)), "druhá platba se nezapsala").toEqual([50]);

    // ── 2) Skutečný čas platby ─────────────────────────────────────────────
    // Zakázka bez ceny má i po platbě tlačítko „Zaplatit“. Okno musí znát
    // aktuální stav (zaplaceno 50), jinak by doplatek server zase odmítl.
    await page.getByRole("button", { name: /^Zaplatit/ }).click();
    await expect(okno).toBeVisible();
    await expect(okno.getByText(/Na zakázce je už zaplaceno 50/)).toBeVisible({ timeout: 15_000 });
    await okno.getByLabel("Částka (zakázka nemá cenu)").fill("30");
    await okno.getByRole("button", { name: /Zadat skutečný čas platby/ }).click();
    const pole = okno.getByLabel("Skutečný čas platby");
    // Hodnoty pole počítá prohlížeč ve svém časovém pásmu (stejně jako aplikace).
    const [budoucnost, predDvemaHodinami, ocekavanyIso] = await page.evaluate(() => {
      const f = (d: Date) => {
        const z = (n: number) => String(n).padStart(2, "0");
        return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;
      };
      const pred = new Date(Date.now() - 2 * 3_600_000);
      pred.setSeconds(0, 0);
      return [f(new Date(Date.now() + 3 * 3_600_000)), f(pred), pred.toISOString()];
    });
    await pole.fill(budoucnost);
    await okno.getByRole("button", { name: /^Zaplaceno/ }).click();
    await expect(okno.getByRole("alert")).toHaveText("Čas platby nemůže být v budoucnosti.");
    await pole.fill(predDvemaHodinami);
    await okno.getByRole("button", { name: /^Zaplaceno/ }).click();
    await expect(okno).toBeHidden({ timeout: 15_000 });

    const posledni = (await platby()).at(-1)!;
    expect(Number(posledni.castka)).toBe(30);
    expect(new Date(posledni.cas_platby!).toISOString(), "pohyb nese skutečný čas platby").toBe(ocekavanyIso);
    expect(new Date(posledni.created_at).getTime(), "a vedle něj čas zápisu").toBeGreaterThan(Date.now() - 10 * 60_000);
    const [trzba] = await radky<{ dat_trzby_at: string }>(page, p, `eet_trzby?pohyb_id=eq.${posledni.id}&select=dat_trzby_at`);
    expect(new Date(trzba.dat_trzby_at).toISOString(), "EET: datum tržby = skutečný čas platby").toBe(ocekavanyIso);
  } finally {
    await rpc(page, p, "eet_nastaveni_uloz", { p_service_id: SERVIS.id, p_firma_id: null, p_rezim: "vypnuto", p_prostredi: "playground", p_eic: "CZ00000019", p_externi_nazev: null, p_dysko_evidovat: false }).catch(() => {});
    await rpc(page, p, "update_service_settings", { p_service_id: SERVIS.id, p_patch: { config: { pokladna: false } } }).catch(() => {});
  }
});
