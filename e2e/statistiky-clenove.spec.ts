import { test, expect, type Page } from "@playwright/test";
import { prihlasSe, SERVIS, testovaciJmeno, zalozZakazku } from "./pomocnici";

/**
 * Statistiky P2 na počítači i na telefonu (390 px):
 *  - záložka Členové: zakázka přidělená členovi a vydaná dnes mu přidá
 *    „Opravil“ a tržbu bez DPH (plátce s cenami s DPH: 1 210 → 1 000 Kč),
 *  - karta Díly: díl z té zakázky se objeví s 1 ks a marží ze základu
 *    (ceník 900 Kč s DPH = 744 Kč bez DPH, nákup 250 Kč → 494 Kč),
 *  - Doba opravy a „Kdy lidé chodí“ (agregace na serveru) se vykreslí,
 *  - nic nepřetéká do strany.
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
  await expect(page.locator(".stats-skeleton")).toHaveCount(0, { timeout: 60_000 });
}

async function nicNepretika(page: Page, kde: string) {
  const sirky = await page.evaluate(() => ({
    okno: window.innerWidth,
    dokument: document.documentElement.scrollWidth,
    stranka: (document.querySelector(".st-stranka") as HTMLElement | null)?.scrollWidth ?? 0,
  }));
  expect(sirky.dokument, `${kde}: dokument je širší než okno`).toBeLessThanOrEqual(sirky.okno + 1);
  expect(sirky.stranka, `${kde}: stránka Statistik je širší než okno`).toBeLessThanOrEqual(sirky.okno + 1);
}

/** Klíč projektu, token a id přihlášeného z požadavků aplikace. */
async function relace(page: Page): Promise<{ url: string; hlavicky: Record<string, string>; userId: string }> {
  const z: { url?: string; apikey?: string; token?: string } = {};
  page.on("request", (r) => {
    if (!r.url().includes("/rest/v1/")) return;
    const h = r.headers();
    if (h["apikey"]) z.apikey = h["apikey"];
    if (h["authorization"]?.startsWith("Bearer ")) z.token = h["authorization"].slice(7);
    z.url = new URL(r.url()).origin;
  });
  await prihlasSe(page);
  const claims = () => (z.token ? JSON.parse(Buffer.from(z.token.split(".")[1], "base64url").toString("utf8")) : null);
  await expect
    .poll(() => String(claims()?.role ?? ""), { timeout: 30_000, message: "Z aplikace nepřišel požadavek s tokenem přihlášeného." })
    .toBe("authenticated");
  return {
    url: z.url!,
    userId: String(claims().sub),
    hlavicky: { apikey: z.apikey!, Authorization: `Bearer ${z.token!}`, "Content-Type": "application/json", Prefer: "return=representation" },
  };
}

async function cisloAtributu(page: Page, selektor: string, atribut: string): Promise<number> {
  const el = page.locator(selektor).first();
  if ((await el.count()) === 0) return 0;
  return Number((await el.getAttribute(atribut)) ?? 0);
}

for (const v of VELIKOSTI) {
  test(`členové, díly a doba opravy – ${v.nazev}`, async ({ page, request }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: v.width, height: v.height });
    const r = await relace(page);

    // Díl ve skladu: ceník 900 Kč (s DPH), nákup 250 Kč.
    const nazevDilu = testovaciJmeno("Díl statistiky");
    const dilOdp = await request.post(`${r.url}/rest/v1/inventory_products`, {
      headers: r.hlavicky,
      data: { service_id: SERVIS.id, name: nazevDilu, price: 900, purchase_price: 250 },
    });
    expect(dilOdp.status(), await dilOdp.text()).toBeLessThan(300);
    const [dil] = (await dilOdp.json()) as Array<{ id: string }>;

    const zarizeni = testovaciJmeno("Členové statistiky");
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders" } })));
    await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 30_000 });
    await zalozZakazku(page, { zakaznik: testovaciJmeno("Člen"), zarizeni });
    const najdi = await request.get(
      `${r.url}/rest/v1/tickets?service_id=eq.${SERVIS.id}&title=eq.${encodeURIComponent(zarizeni)}&select=id`,
      { headers: r.hlavicky },
    );
    const [zakazka] = (await najdi.json()) as Array<{ id: string }>;
    expect(zakazka?.id, "Založená zakázka se nenašla.").toBeTruthy();

    try {
      await naStatistiky(page);
      await page.getByRole("tab", { name: "Členové" }).click();
      await expect(page.locator('[data-tour="statistics-clenove"][data-nacteno="ano"]')).toBeVisible({ timeout: 30_000 });
      const clen = `[data-tour="statistics-clenove"] [data-clen="${r.userId}"]`;
      const trzbaPred = await cisloAtributu(page, clen, "data-trzba");
      const opravenoPred = await cisloAtributu(page, clen, "data-opraveno");

      // Oprava za 1 210 Kč s DPH, náklady práce 400 Kč, díl; přidělená přihlášenému, vydaná dnes.
      for (const telo of [
        {
          performed_repairs: [{ name: "Oprava členové (E2E)", price: 1210, costs: 400, productIds: [dil.id] }],
          assigned_to: r.userId,
        },
        { status: "completed" },
      ]) {
        const o = await request.patch(`${r.url}/rest/v1/tickets?id=eq.${zakazka.id}`, { headers: r.hlavicky, data: telo });
        expect(o.status(), await o.text()).toBeLessThan(300);
      }

      await page.reload();
      await naStatistiky(page);
      await page.getByRole("tab", { name: "Členové" }).click();
      await expect(page.locator('[data-tour="statistics-clenove"][data-nacteno="ano"]')).toBeVisible({ timeout: 30_000 });
      await expect(page.locator(clen)).toBeVisible({ timeout: 30_000 });
      // Bez DPH: 1 210 / 1,21 = 1 000 Kč.
      await expect.poll(() => cisloAtributu(page, clen, "data-trzba"), { timeout: 30_000 }).toBe(trzbaPred + 1000);
      expect(await cisloAtributu(page, clen, "data-opraveno")).toBe(opravenoPred + 1);
      await nicNepretika(page, "Členové");

      // Přehled: díl s marží ze základu, doba opravy, heatmapa ze serveru.
      await page.getByRole("tab", { name: "Přehled" }).click();
      const dily = page.locator('[data-tour="statistics-dily"]');
      await expect(dily.getByRole("heading", { name: "Díly" })).toBeVisible({ timeout: 30_000 });
      const vsech = dily.getByRole("button", { name: /Zobrazit všech/ });
      if (await vsech.isVisible().catch(() => false)) await vsech.click();
      const radekDilu = dily.locator(`[data-dil="${dil.id}"]`).first();
      await expect(radekDilu).toBeVisible();
      await expect(radekDilu).toHaveAttribute("data-kusu", "1");
      // 900 / 1,21 − 250 = 493,8 → 494 Kč
      await expect(radekDilu).toHaveAttribute("data-marze", "494");
      await expect(page.locator('[data-tour="statistics-doba"]').getByRole("heading", { name: "Doba opravy" })).toBeVisible();
      await expect(page.getByRole("img", { name: /Rozložení příjmů podle dne v týdnu a hodiny/ })).toBeVisible();
      await nicNepretika(page, "Přehled s díly");
    } finally {
      await request.patch(`${r.url}/rest/v1/tickets?id=eq.${zakazka.id}`, {
        headers: r.hlavicky,
        data: { deleted_at: new Date().toISOString() },
      });
      await request.delete(`${r.url}/rest/v1/inventory_products?id=eq.${dil.id}`, { headers: r.hlavicky });
    }
  });
}
