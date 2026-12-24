import { test, expect, type Browser, type Page } from "@playwright/test";
import { ROZPOCET, VELKY_SERVIS } from "./rozpocty";
// Měřit se smí jen testovací servisy (stejný seznam jako zátěžové skripty).
import { overServis } from "../scripts/zatez/spolecne.mjs";

/**
 * Výkon seznamu zakázek nad velkým servisem.
 *
 * Měří tři čisté průchody (vlastní kontext prohlížeče, bez cache) a porovná
 * medián s rozpočtem. Čas se bere z `performance.now()` ve stránce, ne
 * z Playwrightu, a čeká se na konkrétní prvek, ne na `networkidle` – stejná
 * metodika jako `scripts/zatez/appka.mjs` (docs/ZATEZ.md, oddíl 5).
 *
 * Nic nezapisuje: přihlásí se, počká na seznam, píše do hledání a otevře
 * detail. Proto smí jet i proti ostrému E2E servisu.
 */

const UCET = process.env.VYKON_UCET ?? "e2e@jobi.test";
const HESLO = process.env.E2E_PASSWORD ?? "";
const SERVIS: string = overServis(process.env.VYKON_SERVIS || "882beee7-4564-4d10-8ac6-16dc19240b57");
const PRUCHODU = Number(process.env.VYKON_PRUCHODU ?? 3);

const SLEDOVAC = () => {
  const w = ((window as any).__vykon = { rozdelano: 0, posledni: performance.now(), pocet: 0, bajtu: 0 });
  const puvodni = window.fetch;
  window.fetch = async (...a: Parameters<typeof fetch>) => {
    const url = String(typeof a[0] === "string" ? a[0] : (a[0] as Request)?.url ?? "");
    const nas = url.includes("/rest/v1/") || url.includes("/functions/v1/");
    if (nas) { w.rozdelano += 1; w.pocet += 1; }
    try {
      const o = await puvodni(...a);
      if (nas) o.clone().arrayBuffer().then((b) => { w.bajtu += b.byteLength; }).catch(() => {});
      return o;
    } finally {
      if (nas) { w.rozdelano -= 1; w.posledni = performance.now(); }
    }
  };
};

const odZnacky = (page: Page) => page.evaluate(() => performance.now() - (window as any).__t0);
const znacka = (page: Page) => page.evaluate(() => { (window as any).__t0 = performance.now(); });
const klidSite = (page: Page) =>
  page.evaluate(async () => {
    const w = (window as any).__vykon;
    const start = performance.now();
    for (;;) {
      if (w.rozdelano === 0 && performance.now() - w.posledni > 700) return true;
      if (performance.now() - start > 120_000) return false;
      await new Promise((r) => setTimeout(r, 40));
    }
  });
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

type Pruchod = { prvniRadek: number; celySeznam: number; uhoz: number; detail: number; dotazu: number; kB: number; zakazek: number };

async function jedenPruchod(browser: Browser): Promise<Pruchod> {
  const ctx = await browser.newContext({ locale: "cs-CZ", viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  try {
    await page.addInitScript(SLEDOVAC);
    await page.addInitScript(([k, id]) => localStorage.setItem(k, id), ["jobsheet_active_service_id_v1", SERVIS]);
    await page.goto("/");
    await page.locator('input[type="email"]').first().fill(UCET);
    await page.locator('input[type="password"]').first().fill(HESLO);

    await znacka(page);
    await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
    const prvniRadek = page.locator('[data-tour="orders-list"]').locator("text=/^[A-Z0-9]{2,8}\\d{4,}$/").first();
    await prvniRadek.waitFor({ state: "visible", timeout: 120_000 });
    const tPrvni = await odZnacky(page);
    await klidSite(page);
    const tCely = await odZnacky(page);
    const sit = await page.evaluate(() => ({ pocet: (window as any).__vykon.pocet, kB: Math.round((window as any).__vykon.bajtu / 1024) }));
    // Záložka „Vše 11823“ (štítek + počet ve vnořeném spanu); samotné „Vše“
    // ve výběru filtru počet nemá, proto přesná shoda celého textu.
    const vse = await page.evaluate(() => {
      for (const el of document.querySelectorAll("button, [role=tab], [role=radio], label")) {
        const m = (el.textContent ?? "").trim().match(/^Vše\s*(\d+)$/);
        if (m) return m[1];
      }
      return "";
    });

    // Nejdelší úhoz do hledání.
    const hledani = page.getByPlaceholder(/^(Vyhledávání…|Hledat číslo, zákazníka, zařízení…)$/).first();
    await hledani.click();
    let uhoz = 0;
    for (const zn of "Novák") {
      const t0 = await page.evaluate(() => performance.now());
      await page.keyboard.type(zn);
      uhoz = Math.max(uhoz, await page.evaluate(async (t) => {
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return performance.now() - t;
      }, t0));
    }
    await hledani.fill("");
    await page.waitForTimeout(400);

    // Otevření detailu první zakázky.
    await znacka(page);
    await prvniRadek.click();
    await page.locator('[data-tour="detail-upravit"]').first().waitFor({ state: "visible", timeout: 60_000 });
    const tDetail = await odZnacky(page);

    return { prvniRadek: tPrvni, celySeznam: tCely, uhoz, detail: tDetail, dotazu: sit.pocet, kB: sit.kB, zakazek: Number(vse) || 0 };
  } finally {
    await ctx.close();
  }
}

test("seznam zakázek se nad velkým servisem načte v rozpočtu", async ({ browser }, info) => {
  test.skip(!HESLO, "Chybí E2E_PASSWORD – výkonnostní test se přeskakuje.");
  const pruchody: Pruchod[] = [];
  for (let i = 0; i < PRUCHODU; i++) pruchody.push(await jedenPruchod(browser));

  const vysledek = {
    servis: SERVIS,
    zakazek: pruchody[0].zakazek,
    velkyServis: pruchody[0].zakazek >= VELKY_SERVIS,
    median: {
      prvniRadekMs: Math.round(median(pruchody.map((p) => p.prvniRadek))),
      celySeznamMs: Math.round(median(pruchody.map((p) => p.celySeznam))),
      uhozHledaniMs: Math.round(median(pruchody.map((p) => p.uhoz))),
      detailMs: Math.round(median(pruchody.map((p) => p.detail))),
      dotazu: median(pruchody.map((p) => p.dotazu)),
      kB: median(pruchody.map((p) => p.kB)),
    },
    rozpocet: ROZPOCET,
    pruchody,
  };
  console.log(JSON.stringify(vysledek, null, 2));
  await info.attach("vykon-seznam-zakazek.json", { body: JSON.stringify(vysledek, null, 2), contentType: "application/json" });
  if (!vysledek.velkyServis) {
    info.annotations.push({ type: "upozorneni", description: `Servis má ${vysledek.zakazek} zakázek – o velkém servisu (${VELKY_SERVIS}+) měření nic neříká.` });
  }

  expect.soft(vysledek.median.prvniRadekMs, "první řádek seznamu").toBeLessThanOrEqual(ROZPOCET.prvniRadekMs);
  expect.soft(vysledek.median.celySeznamMs, "celý seznam").toBeLessThanOrEqual(ROZPOCET.celySeznamMs);
  expect.soft(vysledek.median.uhozHledaniMs, "úhoz do hledání").toBeLessThanOrEqual(ROZPOCET.uhozHledaniMs);
  expect.soft(vysledek.median.detailMs, "otevření detailu").toBeLessThanOrEqual(ROZPOCET.detailMs);
});
