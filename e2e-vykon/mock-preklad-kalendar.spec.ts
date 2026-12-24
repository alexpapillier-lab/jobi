import { mkdirSync, writeFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import en from "../src/i18n/en.json" with { type: "json" };
import { pripojBackend, vytvorData, SERVIS, UZIVATEL, type Statistika, type Tabulky } from "./mock/backend";

/**
 * Překlad Kalendáře (docs/PREKLAD.md): projde obrazovku ve všech stavech,
 * v obou vzhledech, na počítači i telefonu, a zapíše všechny texty, které
 * člověk vidí nebo mu je přečte čtečka.
 *
 * Bez nastavení ověří češtinu i angličtinu: žádná chyba stránky, anglicky
 * žádné zbylé české slovo a nic uříznutého víc než česky.
 *
 * Porovnání před a po převodu (české texty i snímky musí být stejné):
 *   PREKLAD_OTISK=/cesta/pred npx playwright test -c playwright.vykon-mock.config.ts mock-preklad --workers=4 --fully-parallel
 *   …převod…
 *   PREKLAD_OTISK=/cesta/po   npx playwright test -c playwright.vykon-mock.config.ts mock-preklad
 *   node scripts/preklad/porovnej-otisky.ts /cesta/pred /cesta/po
 */
const OTISK = process.env.PREKLAD_OTISK ?? "";
const JAZYKY = (process.env.PREKLAD_JAZYKY ?? "cs,en").split(",");
const TED = new Date("2026-12-09T10:20:00+01:00");
const TECHNIK2 = "22222222-2222-4222-8222-222222222222";

/** Data servisu (jména, zařízení, stavy) zůstávají česky i v angličtině – seberou se z falešného serveru. */
function priprav(): Tabulky {
  const data = vytvorData(60);
  const den = (n: number, h: number, m = 0) => new Date(Date.UTC(2026, 11, 9 + n, h - 1, m)).toISOString();
  const terminy = [den(-4, 15), den(-1, 9, 30), den(0, 9), den(0, 11), den(0, 16), den(1, 10), den(2, 9), den(2, 13), den(2, 14), den(2, 15), den(2, 16), den(3, 11), den(7, 10), den(20, 12)];
  const otevrene = data.tickets.filter((t) => t.status !== "issued");
  terminy.forEach((t, i) => { if (otevrene[i]) otevrene[i].expected_completion_at = t; });
  otevrene.forEach((t, i) => { t.assigned_to = i % 3 === 0 ? UZIVATEL : i % 3 === 1 ? TECHNIK2 : null; });
  data.warranty_claims.filter((c) => c.status !== "issued").slice(0, 2).forEach((c, i) => { c.expected_completion_at = den(i, 12); });
  const rez = (i: number, status: string, kdy: string | null, dalsi: Record<string, unknown> = {}) => ({
    id: `99999999-0000-4000-8000-00000000000${i}`, service_id: SERVIS, status, customer_name: `Rezervující ${i}`, customer_phone: "+420 777 000 00" + i,
    customer_email: `r${i}@example.test`, device_label: "iPhone 13", repair_name: "Výměna baterie", repair_id: null, repair_ids: null, model_name: null,
    price_estimate: 1490, duration_min: 90, note: null, preferred_at: kdy, ticket_id: null, created_at: den(-2, 8 + i), oznameni: [], historie: [], ...dalsi,
  });
  data.bookings = [
    rez(1, "new", den(0, 14)), rez(2, "new", den(0, 14, 30), { duration_min: 45, customer_email: null }), rez(3, "confirmed", den(1, 9)),
    rez(4, "new", den(-1, 9)), rez(5, "new", null), rez(6, "converted", den(-3, 9), { ticket_id: data.tickets[0].id }), rez(7, "cancelled", den(-3, 10)),
  ];
  data.service_settings = [{ service_id: SERVIS, config: { prirazovaniTechniku: true, assignTechnicians: true } }];
  return data;
}

/** Všechny viditelné texty a popisky v pořadí na stránce. */
const texty = (page: Page, koreny = "body") => page.evaluate((koreny) => {
  const out: string[] = [];
  const ATR = ["title", "aria-label", "placeholder", "alt", "aria-roledescription"];
  const projdi = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) return;
    if (!(n instanceof Element) || ["SCRIPT", "STYLE", "NOSCRIPT"].includes(n.tagName)) return;
    if (n instanceof HTMLElement && getComputedStyle(n).display === "none") return;
    for (const a of ATR) if (n.hasAttribute(a)) out.push(`@${a}: ${n.getAttribute(a)}`);
    // Sousední kusy textu dohromady: „Po “ + „5“ je pro člověka totéž co „Po 5“.
    let s = "";
    for (const c of n.childNodes) {
      if (c.nodeType === Node.TEXT_NODE) s += c.textContent ?? "";
      else { if (s.trim()) out.push(s); s = ""; projdi(c); }
    }
    if (s.trim()) out.push(s);
  };
  for (const k of document.querySelectorAll(koreny)) projdi(k);
  return out;
}, koreny);

/** Jména, zařízení a stavy, které si píše servis sám – ty se nepřekládají. */
function dataServisu(data: Tabulky): string[] {
  const out = new Set<string>(["Karel Horák", "Eva Malá", "Karel", "Eva"]);
  const projdi = (v: unknown) => {
    if (typeof v === "string") { if (v.trim().length > 1) out.add(v.trim()); }
    else if (v && typeof v === "object") Object.values(v).forEach(projdi);
  };
  projdi(data);
  return [...out].sort((a, b) => b.length - a.length);
}
const CESKY = /[ěščřžýáíéúůťďňĚŠČŘŽÝÁÍÉÚŮŤĎŇ]/;
/** Kde v převedené části zůstala čeština: háčky a čárky, nebo celý text, který slovník překládá jinak. */
function zbylaCestina(seznam: string[], dat: string[]): string[] {
  const slovnik = en as Record<string, string>;
  return seznam.filter((t) => {
    const cisty = t.replace(/^@[\w-]+: /, "").trim();
    if (slovnik[cisty] && slovnik[cisty] !== cisty && !Object.values(slovnik).includes(cisty) && !dat.includes(cisty)) return true;
    // Měna patří k zemi servisu, ne k jazyku: „1 490 Kč“ zůstává.
    let zbytek = cisty.replace(/Kč/g, "");
    for (const d of dat) if (CESKY.test(d)) zbytek = zbytek.split(d).join("");
    return CESKY.test(zbytek);
  });
}

/** Kde se text nevejde do svého prvku (oříznutý nebo přetékající přes okraj okna). */
const uriznute = (page: Page) => page.evaluate(() => {
  const out: string[] = [];
  for (const el of document.querySelectorAll<HTMLElement>('[data-testid="kalendar"] *, [role="dialog"] *')) {
    if (![...el.childNodes].some((c) => c.nodeType === Node.TEXT_NODE && c.textContent!.trim())) continue;
    const s = getComputedStyle(el), r = el.getBoundingClientRect();
    if (!r.width || s.visibility === "hidden" || el.matches(".kl-text, .kl-text *, .osa-karta *, .kl-osa-radek *, .kl-hlava__sub")) continue;
    if (r.width > 2 && s.overflowX !== "visible" && el.scrollWidth > el.clientWidth + 1) out.push(`uříznuto: ${el.textContent!.trim().slice(0, 60)}`);
    const tl = el.closest("button");
    if (tl) { const t = tl.getBoundingClientRect(); if (r.right > t.right + 1 || r.left < t.left - 1) out.push(`přečnívá z tlačítka: ${el.textContent!.trim().slice(0, 60)}`); }
  }
  return out;
});

for (const jazyk of JAZYKY)
for (const vzhled of ["novy", "stary"] as const)
for (const zarizeni of ["pocitac", "telefon"] as const) {
  test.describe(`${jazyk} ${vzhled} ${zarizeni}`, () => {
    test.use({ viewport: zarizeni === "pocitac" ? { width: 1440, height: 1000 } : { width: 390, height: 844 }, timezoneId: "Europe/Prague", locale: "cs-CZ" });
    test("Kalendář ve všech stavech", async ({ page }) => {
      const chyby: string[] = [];
      page.on("pageerror", (e) => chyby.push(String(e)));
      await page.clock.setFixedTime(TED);
      const data = priprav();
      const stat: Statistika = { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] };
      await pripojBackend(page, data, stat);
      await page.route("**/rest/v1/rpc/clenove_servisu", (r) => r.fulfill({
        status: 200, headers: { "content-type": "application/json", "access-control-allow-origin": "*" },
        body: JSON.stringify([{ user_id: UZIVATEL, nickname: "Karel Horák", role: "owner" }, { user_id: TECHNIK2, nickname: "Eva Malá", role: "member" }]),
      }));
      await page.addInitScript(([v, j]) => {
        localStorage.setItem("jobsheet_vzhled_v1", v);
        localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { vzhled: v, novyVzhled: v === "novy" } }));
        if (j !== "cs") localStorage.setItem("jobi_jazyk_v1", j);
      }, [vzhled, jazyk]);
      await page.goto("/");
      await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
      await page.locator('input[type="password"]').first().fill("x");
      await page.locator('input[type="password"]').first().press("Enter");
      await page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").first().waitFor({ timeout: 60_000 });
      await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "calendar" } })));
      const kal = page.getByTestId("kalendar");
      await kal.locator("[data-agenda-row]").first().waitFor({ timeout: 30_000 });
      await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}" });
      await page.waitForTimeout(600);

      const vysledek: Record<string, { texty: string[]; uriznute: string[] }> = {};
      const cesky: string[] = [], uzke: string[] = [];
      const dat = dataServisu(data);
      const krok = async (nazev: string) => {
        await page.waitForTimeout(250);
        vysledek[nazev] = { texty: await texty(page), uriznute: await uriznute(page) };
        // Uříznout se smí jen jméno nebo zařízení, které si servis napsal sám.
        for (const u of vysledek[nazev].uriznute) if (!dat.some((d) => u.includes(d.slice(0, 40)))) uzke.push(`${nazev} – ${u}`);
        if (jazyk !== "cs") for (const t of zbylaCestina(await texty(page, '[data-testid="kalendar"], [role="dialog"]'), dat)) cesky.push(`${nazev} – ${t}`);
        if (OTISK) {
          mkdirSync(OTISK, { recursive: true });
          await page.screenshot({ path: `${OTISK}/${jazyk}-${vzhled}-${zarizeni}-${nazev}.png` });
        }
      };
      /** Prvky se hledají podle struktury, ne podle textu – ten je v každém jazyce jiný. */
      const zkus = async (sel: string, i = 0) => {
        const l = page.locator(sel).nth(i);
        if (!(await l.count())) return false;
        await l.click();
        return true;
      };

      await krok("agenda");
      if (await zkus("[data-agenda-group-toggle]")) { await page.locator('[data-skupina="none"]').scrollIntoViewIfNeeded(); await krok("agenda-bez-terminu"); await zkus("[data-agenda-group-toggle]"); }
      expect(await zkus('[data-tour="calendar-filtr"]')).toBe(true);
      await krok("filtr");
      await page.keyboard.press("Escape");
      expect(await zkus('[data-tour="calendar-zmenit-termin"]')).toBe(true);
      await krok("zmena-terminu");
      await page.keyboard.press("Escape");
      const pruh = page.locator(".kl-pruh__hlava");
      if (await pruh.count() && (await pruh.getAttribute("aria-expanded")) === "false") await pruh.click();
      await krok("rezervace");
      const vyrizene = page.locator(".kl-box__hlava .kl-vpravo button, .kl-rez__paticka button").first();
      if (await vyrizene.count()) { await vyrizene.click(); await krok("rezervace-vyrizene"); }
      const akce = page.locator('[data-rezervace="99999999-0000-4000-8000-000000000001"] .kl-rez__akce button');
      expect(await akce.count()).toBe(4);
      for (const [i, n] of [[1, "potvrdit"], [2, "presunout"], [3, "zrusit"]] as const) {
        await akce.nth(i).click();
        await krok(`rezervace-${n}`);
        if (n !== "zrusit") await page.keyboard.press("Escape");
      }
      // Zrušení bez zprávy zákazníkovi → hláška v rohu.
      await page.locator('[role="dialog"] input[type="checkbox"]').first().uncheck();
      await page.locator('[role="dialog"] button').last().click();
      await expect(page.locator('[role="dialog"]')).toHaveCount(0);
      await krok("rezervace-hlaska");
      await page.locator('[data-tour="calendar-pohled-osa"]').click();
      const meritka = page.locator('[data-tour="calendar-meritko"] button');
      for (const [i, n] of ["den", "tyden", "mesic"].entries()) { if (await meritka.count()) await meritka.nth(i).click(); await krok(`osa-${n}`); }
      if (await meritka.count()) await meritka.nth(1).click();
      if (await zkus("[data-osa-po-dnech]")) {
        for (const [i, n] of ["den", "tyden", "mesic"].entries()) { await meritka.nth(i).click(); await krok(`dny-${n}`); }
        await meritka.nth(1).click();
        await zkus("[data-osa-po-dnech]");
      }
      const seskupit = page.locator(".kl-hlava__r2 button[aria-pressed]").last();
      if (zarizeni === "pocitac") { await seskupit.click(); await krok("osa-druha-volba"); await seskupit.click(); }
      if (vzhled === "stary" && zarizeni === "pocitac") {
        const pruhy = kal.locator("button[aria-label*='ZK1']");
        if (await pruhy.count()) { await pruhy.first().hover(); await krok("osa-bublina"); await page.mouse.move(5, 5); }
      }
      await page.locator('[data-tour="calendar-pohled-agenda"]').click();
      const hledat = kal.locator('input[type="search"]');
      if (!(await hledat.count())) await kal.locator(".kl-hlava__akce button.kl-ikona").first().click();
      await kal.locator('input[type="search"]').fill("qqqqq");
      await krok("nic-nenalezeno");

      if (OTISK) writeFileSync(`${OTISK}/${jazyk}-${vzhled}-${zarizeni}.json`, JSON.stringify(vysledek, null, 1));
      expect(chyby).toEqual([]);
      expect([...new Set(cesky)], "zbylá čeština").toEqual([]);
      expect([...new Set(uzke)], "uříznuté texty").toEqual([]);
      expect(await page.locator("html").getAttribute("lang")).toBe(jazyk);
      expect(Object.keys(vysledek).length).toBeGreaterThan(12);
    });
  });
}
