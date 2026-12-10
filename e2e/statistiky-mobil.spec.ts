import { test, expect, type Page } from "@playwright/test";
import { prihlasSe, SERVIS, testovaciJmeno, zalozZakazku } from "./pomocnici";

/**
 * Nové Statistiky na počítači i na telefonu (390 px):
 *  - výchozí období je tento měsíc a šipkami se dá listovat zpět a dopředu,
 *  - nic nepřetéká do strany (dřív tabulky 800 px v 268 px širokém pruhu),
 *  - záložka „Zakázky v období“ a export CSV z menu,
 *  - DPH: testovací servis je plátce s cenami včetně DPH, takže tržby jsou
 *    ve výchozím stavu bez DPH, přepínač je ukáže s DPH a zisk se nehne –
 *    DPH není peníz servisu (dřív byl zisk nadsazený o celou daň).
 */

const VELIKOSTI = [
  { nazev: "počítač", width: 1440, height: 900 },
  { nazev: "telefon 390 px", width: 390, height: 844 },
] as const;

async function naStatistiky(page: Page) {
  const nadpis = page.getByText("Přijato zakázek", { exact: true }).first();
  await expect
    .poll(async () => {
      await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "statistics" } })));
      return nadpis.isVisible().catch(() => false);
    }, { timeout: 60_000, message: "Statistiky se neotevřely." })
    .toBe(true);
  await pockejNaDopocitani(page);
}

async function pockejNaDopocitani(page: Page) {
  await expect(page.locator(".stats-skeleton")).toHaveCount(0, { timeout: 60_000 });
}

/** Stránka ani hlavní oblast se nesmí posouvat do strany. */
async function nicNepretika(page: Page, kde: string) {
  const sirky = await page.evaluate(() => ({
    okno: window.innerWidth,
    dokument: document.documentElement.scrollWidth,
    stranka: (document.querySelector(".st-stranka") as HTMLElement | null)?.scrollWidth ?? 0,
  }));
  expect(sirky.dokument, `${kde}: dokument je širší než okno`).toBeLessThanOrEqual(sirky.okno + 1);
  expect(sirky.stranka, `${kde}: stránka Statistik je širší než okno`).toBeLessThanOrEqual(sirky.okno + 1);
}

/** Částka z hlavní dlaždice („39 868 Kč“ → 39868). */
async function castka(page: Page, nazev: string): Promise<number> {
  const text = await page.locator(`[data-dlazdice="${nazev}"] .st-dlazdice__v`).innerText();
  return Number(text.replace(/[^\d-]/gu, ""));
}

for (const v of VELIKOSTI) {
  test(`období, šipky, záložky a export – ${v.nazev}`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: v.width, height: v.height });
    await prihlasSe(page);
    await naStatistiky(page);

    const obdobi = page.getByRole("group", { name: "Časové období" });
    await expect(obdobi.getByRole("button", { name: "Měsíc", exact: true })).toHaveAttribute("aria-pressed", "true");

    // Šipky: dopředu z aktuálního období nejde, zpět ano.
    const zpet = page.getByRole("button", { name: "Předchozí období" });
    const dal = page.getByRole("button", { name: "Další období" });
    const popis = page.locator(".st-sipky__popis b");
    await expect(dal).toBeDisabled();
    const tento = (await popis.innerText()).trim();
    await zpet.click();
    await expect(popis).not.toHaveText(tento);
    await expect(dal).toBeEnabled();
    await pockejNaDopocitani(page);
    await expect(page.locator('[data-dlazdice="Tržby"]')).toBeVisible();
    await dal.click();
    await expect(popis).toHaveText(tento);
    await expect(dal).toBeDisabled();
    await pockejNaDopocitani(page);

    // Porovnání se dá přepnout na loňský rok i vypnout.
    const porovnat = page.getByRole("combobox", { name: "Porovnat s" });
    await porovnat.selectOption("loni");
    await expect(page.locator(".st-sipky__popis small")).toHaveText("oproti stejnému období loni");
    await porovnat.selectOption("vypnuto");
    await expect(page.locator(".st-sipky__popis small")).toHaveCount(0);
    await porovnat.selectOption("predchozi");

    // Celá historie, ať jsou v grafech i tabulce data.
    await obdobi.getByRole("button", { name: "Vše", exact: true }).click();
    await pockejNaDopocitani(page);
    await expect(page.getByText(/podle data vydání/).first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Tržby a zisk po měsících" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Rozpracované zakázky" })).toBeVisible();
    await nicNepretika(page, "přehled");

    await page.getByRole("tab", { name: "Zakázky v období" }).click();
    await pockejNaDopocitani(page);
    await expect(page.getByRole("button", { name: "Export CSV" })).toBeVisible({ timeout: 60_000 });
    await nicNepretika(page, "zakázky v období");

    // Export CSV z menu v liště – soubor se opravdu stáhne a má hlavičku.
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const [stazeni] = await Promise.all([
      page.waitForEvent("download", { timeout: 60_000 }),
      page.getByRole("menuitem", { name: /Zakázky období \(CSV/ }).click(),
    ]);
    expect(stazeni.suggestedFilename()).toMatch(/^statistiky-\d{4}-\d{2}-\d{2}\.csv$/);
    const cesta = await stazeni.path();
    const obsah = cesta ? (await import("node:fs")).readFileSync(cesta, "utf8") : "";
    expect(obsah.split("\r\n")[0]).toContain("Kód;Přijato;Vydáno");

    await page.getByRole("tab", { name: "Přehled" }).click();
    await pockejNaDopocitani(page);
    await expect(page.locator('[data-dlazdice="Přijato zakázek"]')).toBeVisible();
  });
}

/**
 * Odchytí z požadavků aplikace klíč projektu a token přihlášeného – zakázku
 * s cenou pak test dopíše přes REST (formulář nabízí cenu jen u oprav
 * z ceníku a test má být o číslech, ne o klikání).
 */
async function relace(page: Page): Promise<{ url: string; hlavicky: Record<string, string> }> {
  const z: { url?: string; apikey?: string; token?: string } = {};
  page.on("request", (r) => {
    if (!r.url().includes("/rest/v1/")) return;
    const h = r.headers();
    if (h["apikey"]) z.apikey = h["apikey"];
    if (h["authorization"]?.startsWith("Bearer ")) z.token = h["authorization"].slice(7);
    z.url = new URL(r.url()).origin;
  });
  await prihlasSe(page);
  await expect
    .poll(() => {
      if (!z.token) return null;
      return String(JSON.parse(Buffer.from(z.token.split(".")[1], "base64url").toString("utf8")).role ?? "");
    }, { timeout: 30_000, message: "Z aplikace nepřišel požadavek s tokenem přihlášeného." })
    .toBe("authenticated");
  return {
    url: z.url!,
    hlavicky: { apikey: z.apikey!, Authorization: `Bearer ${z.token!}`, "Content-Type": "application/json", Prefer: "return=representation" },
  };
}

test("plátce DPH: zisk bez DPH, přepínač ukáže tržby s DPH – na telefonu", async ({ page, request }) => {
  test.setTimeout(240_000);
  const r = await relace(page);

  // Testovací servis je plátce s cenami včetně 21 % DPH.
  const zarizeni = testovaciJmeno("DPH statistiky");
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders" } })));
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 30_000 });
  await zalozZakazku(page, { zakaznik: testovaciJmeno("DPH"), zarizeni });
  const najdi = await request.get(
    `${r.url}/rest/v1/tickets?service_id=eq.${SERVIS.id}&title=eq.${encodeURIComponent(zarizeni)}&select=id`,
    { headers: r.hlavicky },
  );
  const [zakazka] = (await najdi.json()) as Array<{ id: string }>;
  expect(zakazka?.id, "Založená zakázka se nenašla.").toBeTruthy();

  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await naStatistiky(page);
    const dph = page.getByRole("combobox", { name: "Částky" });
    await expect(dph, "Plátce DPH musí mít přepínač.").toBeVisible();
    await expect(dph).toHaveValue("bez");
    await expect(page.locator('[data-dlazdice="Tržby"] small')).toHaveText("bez DPH");
    await expect(page.locator('[data-dlazdice="Zisk"] small')).toHaveText("bez DPH");
    const trzbyPred = await castka(page, "Tržby");
    const ziskPred = await castka(page, "Zisk");

    // Oprava za 1 210 Kč s DPH, náklady 400 Kč, zakázka vydaná dnes.
    for (const telo of [
      { performed_repairs: [{ name: "Oprava DPH (E2E)", price: 1210, costs: 400 }] },
      { status: "completed" },
    ]) {
      const o = await request.patch(`${r.url}/rest/v1/tickets?id=eq.${zakazka.id}`, { headers: r.hlavicky, data: telo });
      expect(o.status(), await o.text()).toBeLessThan(300);
    }

    await page.reload();
    await naStatistiky(page);
    // Bez DPH: tržba 1 000 Kč, zisk 600 Kč. Dřív se počítalo 1 210 − 400 = 810.
    await expect.poll(() => castka(page, "Tržby"), { timeout: 30_000 }).toBe(trzbyPred + 1000);
    expect(await castka(page, "Zisk"), "Zisk musí být ze základu bez DPH.").toBe(ziskPred + 600);
    const trzbyBez = await castka(page, "Tržby");
    const ziskBez = await castka(page, "Zisk");

    await page.getByRole("combobox", { name: "Částky" }).selectOption("s");
    await expect(page.locator('[data-dlazdice="Tržby"] small')).toHaveText("vč. DPH");
    expect(Math.abs((await castka(page, "Tržby")) - trzbyBez * 1.21)).toBeLessThanOrEqual(2);
    expect(await castka(page, "Zisk"), "Zisk zůstává bez DPH i v režimu s DPH.").toBe(ziskBez);
    await nicNepretika(page, "po přepnutí DPH");

    // Volba se pamatuje.
    await page.reload();
    await naStatistiky(page);
    await expect(page.getByRole("combobox", { name: "Částky" })).toHaveValue("s");
  } finally {
    // Měkké smazání jako z Koše – zakázka nesmí zkreslit čísla dalším testům.
    await request.patch(`${r.url}/rest/v1/tickets?id=eq.${zakazka.id}`, {
      headers: r.hlavicky,
      data: { deleted_at: new Date().toISOString() },
    });
  }
});
