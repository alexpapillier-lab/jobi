/**
 * Společný základ průchodů překladem (docs/PREKLAD.md): stejná data, zastavený
 * čas, sběr textů, snímky a kontrola angličtiny. Jednotlivé části aplikace
 * mají vlastní scénář v `mock-preklad-*.spec.ts`.
 *
 * Porovnání před a po převodu:
 *   PREKLAD_OTISK=/cesta/pred npx playwright test -c playwright.vykon-mock.config.ts mock-preklad --workers=4 --fully-parallel
 *   …převod…
 *   PREKLAD_OTISK=/cesta/po   (stejně)
 *   node scripts/preklad/porovnej-otisky.ts /cesta/pred /cesta/po
 *
 * Tytéž průchody změří i kontrast textů v libovolném motivu (výpis do složky):
 *   KONTRAST=/cesta PREKLAD_MOTIV=dark PREKLAD_JAZYKY=cs npx playwright test -c playwright.vykon-mock.config.ts mock-preklad
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { test, expect, type Locator, type Page } from "@playwright/test";
import en from "../../src/i18n/en.json" with { type: "json" };
import { pripojBackend, vytvorData, UZIVATEL, type Statistika, type Tabulky } from "./backend";
import { zmerKontrast, type MaloCitelny } from "./kontrast";

const OTISK = process.env.PREKLAD_OTISK ?? "";
const KONTRAST = process.env.KONTRAST ?? "";
const MOTIV = process.env.PREKLAD_MOTIV ?? "";
const JAZYKY = (process.env.PREKLAD_JAZYKY ?? "cs,en").split(",");
const TED = new Date("2026-12-09T10:20:00+01:00");
export const TECHNIK2 = "22222222-2222-4222-8222-222222222222";

/** ISO čas `n` dní od dneška testu (9. 12. 2026) v pražském čase. */
export const den = (n: number, h: number, m = 0) => new Date(Date.UTC(2026, 11, 9 + n, h - 1, m)).toISOString();

/** Zakázky s termíny a techniky, dvě reklamace s termínem. */
export function zakladniData(): Tabulky {
  const data = vytvorData(60);
  const terminy = [den(-4, 15), den(-1, 9, 30), den(0, 9), den(0, 11), den(0, 16), den(1, 10), den(2, 9), den(2, 13), den(2, 14), den(2, 15), den(2, 16), den(3, 11), den(7, 10), den(20, 12)];
  const otevrene = data.tickets.filter((t) => t.status !== "issued");
  terminy.forEach((t, i) => { if (otevrene[i]) otevrene[i].expected_completion_at = t; });
  otevrene.forEach((t, i) => { t.assigned_to = i % 3 === 0 ? UZIVATEL : i % 3 === 1 ? TECHNIK2 : null; });
  data.warranty_claims.filter((c) => c.status !== "issued").slice(0, 2).forEach((c, i) => { c.expected_completion_at = den(i, 12); });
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
    if (dat.includes(cisty)) return false;
    if (slovnik[cisty] && slovnik[cisty] !== cisty && !Object.values(slovnik).includes(cisty)) return true;
    // Iniciály v kolečku.
    if (/^\p{Lu}{1,2}$/u.test(cisty)) return false;
    // Měna patří k zemi servisu, ne k jazyku: „1 490 Kč“ zůstává.
    // Klávesa zkratky (⌘+ř) je místo na klávesnici, ne text.
    let zbytek = cisty.replace(/Kč/g, "").replace(/(⌘|Ctrl)\+\S$/, "");
    for (const d of dat) if (CESKY.test(d)) zbytek = zbytek.split(d).join("");
    // Krátká slova bez háčků („do 11:00“, „vy“).
    return CESKY.test(zbytek) || /(^|[·(,] ?|\d )(do|od|bez|dnes|vy|ne|ano|na|za|pro|po|z|ks)( |$)/.test(zbytek);
  });
}

/** Kde se text nevejde do svého prvku (oříznutý nebo přetékající přes okraj okna). */
const uriznute = (page: Page, koreny: string) => page.evaluate((koreny) => {
  const out: string[] = [];
  for (const el of document.querySelectorAll<HTMLElement>(koreny.split(",").map((k) => `${k} *`).join(","))) {
    if (![...el.childNodes].some((c) => c.nodeType === Node.TEXT_NODE && c.textContent!.trim())) continue;
    const s = getComputedStyle(el), r = el.getBoundingClientRect();
    if (!r.width || s.visibility === "hidden" || el.matches(".kl-text, .kl-text *, .osa-karta *, .kl-osa-radek *, .kl-hlava__sub, [data-chat-bublina] *, td[title], button > [aria-hidden=true]")) continue;
    if (r.width > 2 && s.overflowX !== "visible" && el.scrollWidth > el.clientWidth + 1) out.push(`uříznuto: ${el.textContent!.trim().slice(0, 60)}`);
    const tl = el.closest("button");
    if (tl) { const t = tl.getBoundingClientRect(); if (r.right > t.right + 1 || r.left < t.left - 1) out.push(`přečnívá z tlačítka: ${el.textContent!.trim().slice(0, 60)}`); }
  }
  return out;
}, koreny);

export type Scena = {
  page: Page;
  data: Tabulky;
  vzhled: "novy" | "stary";
  zarizeni: "pocitac" | "telefon";
  /** Zapíše texty (a snímek) současného stavu obrazovky. */
  krok: (nazev: string) => Promise<void>;
  /** Klikne na i-tý viditelný prvek; false = není tu (jiný vzhled nebo zařízení). */
  zkus: (co: string | Locator, i?: number) => Promise<boolean>;
  prejdi: (stranka: string, detail?: Record<string, unknown>) => Promise<void>;
};
export type Nastaveni = {
  data: () => Tabulky;
  /** Odpovědi serveru navíc; volá se před načtením aplikace, ať průchod nezávodí s prvním dotazem. */
  server?: (page: Page, data: Tabulky) => Promise<void>;
  /** Části obrazovky, které už mají být anglicky celé. */
  prevedeno: string;
  /** Další předvolby aplikace (`jobsheet_ui_settings_v1`). */
  app?: Record<string, unknown>;
  /** Co si do obrazovky přinesl člověk sám (třeba názvy sloupců v souboru). */
  vlastni?: string[];
  /** Průchod začíná na přihlašovací obrazovce; přihlásí se (když chce) sám. */
  bezPrihlaseni?: boolean;
  /** Kolik různých stavů má průchod nejméně zapsat. */
  nejmene: number;
};

/** Vyplní přihlašovací formulář a odešle ho. */
export async function prihlas(page: Page) {
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.locator('input[type="password"]').first().press("Enter");
}
export const cekejNaZakazky = (page: Page) => page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").first().waitFor({ timeout: 60_000 });
/** Bez animací; po každém načtení stránky znovu. */
export const bezPohybu = (page: Page) => page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}" });

/** Spustí scénář ve všech jazycích, vzhledech a velikostech. */
export function prohlidka(nazev: string, n: Nastaveni, scenar: (s: Scena) => Promise<void>) {
  for (const jazyk of JAZYKY)
  for (const vzhled of ["novy", "stary"] as const)
  for (const zarizeni of ["pocitac", "telefon"] as const) {
    test.describe(`${jazyk} ${vzhled} ${zarizeni}`, () => {
      test.use({ viewport: zarizeni === "pocitac" ? { width: 1440, height: 1000 } : { width: 390, height: 844 }, timezoneId: "Europe/Prague", locale: "cs-CZ", actionTimeout: 6_000 });
      test(nazev, async ({ page }) => {
        // Chybějící prvek má průchod shodit hned, ne po čtvrthodině (limit měření výkonu).
        test.setTimeout(90_000);
        const chyby: string[] = [];
        page.on("pageerror", (e) => chyby.push(String(e)));
        await page.clock.setFixedTime(TED);
        const data = n.data();
        const stat: Statistika = { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] };
        await pripojBackend(page, data, stat);
        await page.route("**/rest/v1/rpc/clenove_servisu", (r) => r.fulfill({
          status: 200, headers: { "content-type": "application/json", "access-control-allow-origin": "*" },
          body: JSON.stringify([{ user_id: UZIVATEL, nickname: "Karel Horák", role: "owner" }, { user_id: TECHNIK2, nickname: "Eva Malá", role: "member" }]),
        }));
        await n.server?.(page, data);
        await page.addInitScript(([v, j, app, motiv]) => {
          // Rám s náhledem webu servisu je uzavřený a úložiště nemá.
          if (window !== window.top) return;
          localStorage.setItem("jobsheet_vzhled_v1", v as string);
          localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { vzhled: v, novyVzhled: v === "novy", ...(app as object) } }));
          if (motiv) localStorage.setItem("jobsheet_theme", motiv as string);
          if (j !== "cs") localStorage.setItem("jobi_jazyk_v1", j as string);
        }, [vzhled, jazyk, n.app ?? {}, MOTIV] as const);
        await page.goto("/");
        if (!n.bezPrihlaseni) {
          await prihlas(page);
          await cekejNaZakazky(page);
        }
        await bezPohybu(page);

        const vysledek: Record<string, { texty: string[]; uriznute: string[] }> = {};
        const cesky: string[] = [], uzke: string[] = [];
        const dat = [...dataServisu(data), ...(n.vlastni ?? [])].sort((a, b) => b.length - a.length);
        const kontrast: Record<string, MaloCitelny[]> = {};
        const krok = async (nazevKroku: string) => {
          await page.waitForTimeout(250);
          if (KONTRAST) {
            kontrast[nazevKroku] = await zmerKontrast(page);
            mkdirSync(KONTRAST, { recursive: true });
            writeFileSync(`${KONTRAST}/${nazev}-${MOTIV}-${vzhled}-${zarizeni}.json`, JSON.stringify(kontrast, null, 1));
          }
          vysledek[nazevKroku] = { texty: await texty(page), uriznute: await uriznute(page, n.prevedeno) };
          // Uříznout se smí jen jméno nebo zařízení, které si servis napsal sám.
          for (const u of vysledek[nazevKroku].uriznute) if (!dat.some((d) => u.includes(d.slice(0, 40)))) uzke.push(`${nazevKroku} – ${u}`);
          if (jazyk !== "cs") for (const t of zbylaCestina(await texty(page, n.prevedeno), dat)) cesky.push(`${nazevKroku} – ${t}`);
          if (OTISK) {
            mkdirSync(OTISK, { recursive: true });
            await page.screenshot({ path: `${OTISK}/${nazev}-${jazyk}-${vzhled}-${zarizeni}-${nazevKroku}.png` });
          }
        };
        /** Prvky se hledají podle struktury, ne podle textu – ten je v každém jazyce jiný. */
        const zkus = async (co: string | Locator, i = 0) => {
          const l = (typeof co === "string" ? page.locator(co) : co).filter({ visible: true }).nth(i);
          if (!(await l.count())) return false;
          await l.click();
          return true;
        };
        const prejdi = async (stranka: string, detail: Record<string, unknown> = {}) => {
          await page.evaluate((d) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: d })), { page: stranka, ...detail });
          await page.waitForTimeout(600);
        };
        await scenar({ page, data, vzhled, zarizeni, krok, zkus, prejdi });

        if (OTISK) writeFileSync(`${OTISK}/${nazev}-${jazyk}-${vzhled}-${zarizeni}.json`, JSON.stringify(vysledek, null, 1));
        expect(chyby).toEqual([]);
        expect.soft([...new Set(cesky.map((c) => c.replace(/^[^–]* – /, "")))], "zbylá čeština").toEqual([]);
        // Co je úzké i česky, není chyba překladu; pozná se to porovnáním s českým průchodem.
        // V CI (Linux) se písmo vykreslí jinak široké, tam by výsledek o skutečných počítačích nic neříkal.
        if (jazyk !== "cs" && !process.env.CI) expect.soft([...new Set(uzke)], "uříznuté texty").toEqual([]);
        expect(await page.locator("html").getAttribute("lang")).toBe(jazyk);
        expect(Object.keys(vysledek).length).toBeGreaterThanOrEqual(n.nejmene);
      });
    });
  }
}

/** Klik i tam, kde na telefonu leží hláška z předchozího kroku nebo je tlačítko zašedlé. */
export const klik = (co: Locator) => co.evaluate((e: HTMLElement) => e.click());
/** Hlášky mizí po čase, další snímky by se proto lišily běh od běhu. Po každém kroku se zavřou. */
export const krokBezHlasek = (s: Scena) => async (jmeno: string) => {
  await s.krok(jmeno);
  for (let i = 0; i < 8; i++) {
    const zavrit = s.page.locator("[data-hlasky] .hl__x, [data-hlasky]:not(.hl-sloupec) div[title], [data-hlasky]:not(.hl-sloupec) button[aria-label]");
    if (!(await zavrit.count())) break;
    await klik(zavrit.first()).catch(() => {});
    await s.page.waitForTimeout(350);
  }
};
export const potvrd = (s: Scena) => s.page.locator("[role=dialog] button, [role=alertdialog] button").filter({ visible: true }).last().click();
export const posun = async (s: Scena, koren: string) => {
  await s.page.locator(koren).last().evaluate((e) => { let p: HTMLElement | null = e as HTMLElement; while (p && p.scrollHeight <= p.clientHeight + 1) p = p.parentElement; p?.scrollBy(0, 700); });
};
