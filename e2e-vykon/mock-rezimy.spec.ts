import { test, expect, type Page } from "@playwright/test";
import { pripojBackend, SERVIS, vytvorData, type Statistika } from "./mock/backend";

/**
 * Všech sedm režimů zobrazení zakázek nad falešným backendem (2 000 zakázek,
 * 400 reklamací): seznam se načte celý, hledání filtruje, stránkování listuje,
 * záložky Aktivní / Reklamace fungují a blok aktivních reklamací se dá
 * rozbalit. Žádná chyba stránky.
 *
 * Každý režim se projde dvakrát: se seznamem v prohlížeči (dnes) a se
 * serverovým stránkováním zapnutým pro servis (serverovySeznam.ts) –
 * chování musí být stejné a celý seznam se pak nesmí stahovat.
 *
 *   npx playwright test -c playwright.vykon-mock.config.ts mock-rezimy
 */
const REZIMY = ["list", "grid", "compact", "compact-extra", "timeline", "stripe", "status-grouped"] as const;
const N = 2000;

const pocetVZalozce = (page: Page, nazev: string) =>
  page.evaluate((n) => {
    for (const el of document.querySelectorAll("button")) {
      const m = (el.textContent ?? "").trim().match(new RegExp(`^${n}\\s*(\\d+)$`));
      if (m) return Number(m[1]);
    }
    return -1;
  }, nazev);

const kodyNaStrance = (page: Page) =>
  page.locator('[data-tour="orders-list"]').locator("text=/^(ZK|RK)\\d{6}$/").allTextContents();

for (const server of [false, true])
for (const rezim of REZIMY) {
  test(`režim ${rezim}${server ? " – serverové stránkování" : ""}`, async ({ page }) => {
    const chyby: string[] = [];
    page.on("pageerror", (e) => chyby.push(String(e)));
    await page.addInitScript((r) => {
      localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ orders: { displayMode: r, pageSize: 50, customerPhoneRequired: true } }));
    }, rezim);
    const stat: Statistika = { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] };
    const data = vytvorData(N);
    if (server) data.serverove_strankovani = [{ id: SERVIS, service_id: SERVIS, rezim: "zapnuto" }];
    await pripojBackend(page, data, stat);
    await page.goto("/");
    await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
    await page.locator('input[type="password"]').first().fill("x");
    await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
    await page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").first().waitFor({ timeout: 60_000 });

    // Celý seznam načtený.
    await page.getByRole("button", { name: /^Vše\s*\d+$/ }).click();
    await expect.poll(() => pocetVZalozce(page, "Vše"), { timeout: 60_000 }).toBe(N);
    const prvniStrana = await kodyNaStrance(page);
    expect(prvniStrana.length, "něco je vidět").toBeGreaterThan(0);

    // Stránkování po 50; seskupení podle stavu místo stránek ukáže všechny
    // skupiny a v každé nejvýš 50 karet s „Zobrazit další“.
    const dalsi = page.locator('[aria-label="Další stránka"]');
    if (rezim === "status-grouped") {
      expect(await dalsi.count(), "seskupení podle stavu nemá stránky").toBe(0);
      const skupiny = await page.getByTestId("skupina-dalsi").count();
      expect(skupiny, "velké skupiny mají Zobrazit další").toBeGreaterThan(0);
      expect(prvniStrana.length, "na skupinu nejvýš 50 karet").toBeLessThanOrEqual(50 * 10);
      const pred = prvniStrana.length;
      await page.getByTestId("skupina-dalsi").first().click();
      await expect.poll(async () => (await kodyNaStrance(page)).length).toBeGreaterThan(pred);
    } else {
      expect(prvniStrana.length, "stránka má nejvýš 50 zakázek").toBeLessThanOrEqual(50);
      await dalsi.first().click();
      await expect.poll(async () => (await kodyNaStrance(page))[0]).not.toBe(prvniStrana[0]);
      const druha = await kodyNaStrance(page);
      expect(druha.filter((k) => prvniStrana.includes(k)), "druhá stránka neopakuje první").toEqual([]);
    }

    // Hledání: vidět jsou jen odpovídající zakázky a je jich přesně tolik
    // jako v datech (počty v záložkách hledání záměrně nezohledňují).
    const hledani = page.getByPlaceholder(/^(Vyhledávání…|Hledat číslo, zákazníka, zařízení…)$/).first();
    await hledani.fill("Novák");
    const shoda = new Set(data.tickets.filter((t) => Object.values(t).some((v) => typeof v === "string" && v.includes("Novák"))).map((t) => String(t.code)));
    await expect.poll(async () => (await kodyNaStrance(page)).every((k) => shoda.has(k)), { timeout: 10_000 }).toBe(true);
    let nalezeno: number;
    if (rezim === "status-grouped") {
      // Všechny skupiny rozbalit a spočítat karty.
      while ((await page.getByTestId("skupina-dalsi").count()) > 0) await page.getByTestId("skupina-dalsi").first().click();
      nalezeno = (await kodyNaStrance(page)).length;
      expect(nalezeno, "počet nalezených").toBe(shoda.size);
    } else {
      nalezeno = await page.evaluate(() => {
        let max = 1;
        for (const el of document.querySelectorAll('[aria-label^="Stránka "]')) max = Math.max(max, Number(el.getAttribute("aria-label")!.slice(8)) || 1);
        return max;
      });
      expect(nalezeno, "počet stránek výsledku").toBe(Math.ceil(shoda.size / 50));
    }
    await hledani.fill("");
    await expect.poll(async () => (await kodyNaStrance(page)).some((k) => !shoda.has(k))).toBe(true);

    // Záložka Aktivní: blok aktivních reklamací po 20, rozbalitelný.
    await page.getByRole("button", { name: /^Aktivní\s*\d+$/ }).first().click();
    // Jednorázové oznámení o novém vzhledu leží dole přes tlačítko.
    const oznameni = page.getByRole("button", { name: "Zavřít hlášku" });
    if (await oznameni.first().isVisible()) await oznameni.first().click();
    const vice = page.getByTestId("aktivni-reklamace-dalsi");
    await expect(vice).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Zobrazeno 20 z \d+/)).toBeVisible();
    await vice.click();
    await expect(page.getByText(/Zobrazeno 70 z \d+/)).toBeVisible();

    // Záložka Reklamace: všechny reklamace v počtu.
    await page.getByRole("button", { name: /^Reklamace\s*\d+$/ }).first().click();
    expect(await pocetVZalozce(page, "Reklamace")).toBe(data.warranty_claims.length);

    if (server) {
      // Celý seznam se nestahuje: dotazy na tabulku tickets jen do 200 řádků
      // (první dávka před načtením režimu), stránky a počty přes RPC.
      const rpc = stat.podleCesty.get("POST /rest/v1/rpc/zakazky_seznam")?.n ?? 0;
      expect(rpc, "seznam ze serveru").toBeGreaterThan(0);
      const tickets = stat.podleCesty.get("GET /rest/v1/tickets");
      expect(tickets?.b ?? 0, "celý seznam se nestahuje").toBeLessThan(data.tickets.length * 150);
    }
    expect(chyby, "chyby stránky").toEqual([]);
    console.log(`REZIM ${rezim}: OK (strana 1: ${prvniStrana.length}, hledání: ${shoda.size} zakázek, ${nalezeno} ${rezim === "status-grouped" ? "karet" : "stran"})`);
  });
}
