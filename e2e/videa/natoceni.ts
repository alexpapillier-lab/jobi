import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { heslo, SERVIS as E2E } from "../pomocnici";

/** Ukázkový servis s vymyšlenými daty (viz scripts/snimky-pro-web.mjs). */
export const DEMO_SERVIS_ID = process.env.DEMO_SERVICE_ID ?? "72de5c11-6c2d-486a-9a44-dd0a9060cf97";
const KLIC_SERVISU = "jobsheet_active_service_id_v1";
const VELIKOST = { width: 1280, height: 800 };
export const CIL = "test-results/videa-hotova";

const DEMO_NAZEV = "Servis Novák";

/**
 * Ověří, že je otevřený ukázkový servis (testovací účet má i jiné), jinak
 * ho přepne. Natáčení ani úklid nesmí běžet v jiném servisu.
 */
export async function zajistiDemoServis(page: Page) {
  const prepinac = page.getByRole("button", { name: /^Servis: / }).first();
  await expect(prepinac).toBeVisible({ timeout: 60_000 });
  if ((await prepinac.getAttribute("aria-label")) !== `Servis: ${DEMO_NAZEV}`) {
    await prepinac.click();
    await page.getByRole("listbox").getByText(DEMO_NAZEV, { exact: true }).first().click();
  }
  await expect(page.getByRole("button", { name: `Servis: ${DEMO_NAZEV}` }).first()).toBeVisible({ timeout: 30_000 });
}

export const pauza = (page: Page, ms = 900) => page.waitForTimeout(ms);

/**
 * Přihlásí se mimo záznam a vrátí stav přihlášení. Přihlašovací obrazovka
 * s heslem tak ve videu nikdy není.
 */
export async function prihlaseni(browser: Browser): Promise<Awaited<ReturnType<BrowserContext["storageState"]>>> {
  const ctx = await browser.newContext({ viewport: VELIKOST, locale: "cs-CZ" });
  const page = await ctx.newPage();
  await page.addInitScript(([k, id]) => localStorage.setItem(k, id), [KLIC_SERVISU, DEMO_SERVIS_ID]);
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill(E2E.email);
  await page.locator('input[type="password"]').first().fill(heslo());
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 60_000 });
  const stav = await ctx.storageState();
  await ctx.close();
  return stav;
}

/**
 * Kurzor a titulky do videa. Nahrávání myš nekreslí, tak ji kreslíme sami
 * (šipka + kroužek při kliknutí). Titulek je pruh dole: window.__titulek(text).
 */
function prekryv() {
  const pripoj = () => {
    if (document.getElementById("__kurzor")) return;
    const k = document.createElement("div");
    k.id = "__kurzor";
    k.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M4 2l16 9-7 2-3 7z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    Object.assign(k.style, { position: "fixed", left: "-40px", top: "-40px", zIndex: "2147483647", pointerEvents: "none", filter: "drop-shadow(0 1px 2px rgba(0,0,0,.35))" });
    document.body.appendChild(k);
    const t = document.createElement("div");
    t.id = "__titulek";
    Object.assign(t.style, {
      position: "fixed", left: "50%", bottom: "28px", transform: "translateX(-50%)", zIndex: "2147483646", pointerEvents: "none",
      background: "rgba(17,24,39,.88)", color: "#fff", font: "600 19px/1.35 -apple-system, system-ui, sans-serif",
      padding: "12px 22px", borderRadius: "14px", maxWidth: "80%", textAlign: "center", opacity: "0", transition: "opacity .35s",
      boxShadow: "0 8px 24px rgba(0,0,0,.25)",
    });
    document.body.appendChild(t);
  };
  document.addEventListener("DOMContentLoaded", pripoj);
  window.addEventListener("mousemove", (e) => {
    pripoj();
    const k = document.getElementById("__kurzor");
    if (k) { k.style.left = `${e.clientX - 3}px`; k.style.top = `${e.clientY - 2}px`; }
  }, true);
  window.addEventListener("mousedown", (e) => {
    const r = document.createElement("div");
    Object.assign(r.style, {
      position: "fixed", left: `${e.clientX - 18}px`, top: `${e.clientY - 18}px`, width: "36px", height: "36px", borderRadius: "50%",
      border: "3px solid rgba(37,99,235,.85)", zIndex: "2147483646", pointerEvents: "none", transition: "transform .45s, opacity .45s", transform: "scale(.4)",
    });
    document.body.appendChild(r);
    requestAnimationFrame(() => { r.style.transform = "scale(1.3)"; r.style.opacity = "0"; });
    setTimeout(() => r.remove(), 600);
  }, true);
  (window as unknown as { __titulek: (text: string) => void }).__titulek = (text: string) => {
    pripoj();
    const t = document.getElementById("__titulek");
    if (!t) return;
    t.textContent = text;
    t.style.opacity = text ? "1" : "0";
  };
}

/** Ukáže (nebo s prázdným textem skryje) titulek ve videu. */
export async function titulek(page: Page, text: string, ms = 2200) {
  await page.evaluate((t) => (window as unknown as { __titulek?: (x: string) => void }).__titulek?.(t), text);
  if (text) await pauza(page, ms);
}

/** Kurzor dojede k prvku a klikne – ve videu je vidět, kam se kliklo. */
export async function klik(page: Page, prvek: ReturnType<Page["locator"]>) {
  await prvek.scrollIntoViewIfNeeded();
  const box = await prvek.boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 18 });
    await pauza(page, 250);
  }
  await prvek.click();
}

/** Kontext, který se nahrává; po `dokonci` je video v CIL/<nazev>.webm. */
export async function natacej(
  browser: Browser,
  stav: Awaited<ReturnType<typeof prihlaseni>> | undefined,
  moznosti: { viewport?: { width: number; height: number }; mobil?: boolean } = {},
) {
  const viewport = moznosti.viewport ?? VELIKOST;
  const ctx = await browser.newContext({
    viewport,
    locale: "cs-CZ",
    timezoneId: "Europe/Prague",
    storageState: stav,
    recordVideo: { dir: "test-results/videa-surova", size: viewport },
    ...(moznosti.mobil ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
  });
  const zacatekNahravani = Date.now();
  let zacatek = 0;
  const page = await ctx.newPage();
  if (stav) await page.addInitScript(([k, id]) => localStorage.setItem(k, id), [KLIC_SERVISU, DEMO_SERVIS_ID]);
  await page.addInitScript(prekryv);
  return {
    page,
    /** Od teď je video zajímavé – úvodní načítání se ve workflow ořízne. */
    oznacZacatek() { zacatek = (Date.now() - zacatekNahravani) / 1000; },
    async dokonci(nazev: string) {
      mkdirSync(CIL, { recursive: true });
      if (zacatek > 0) writeFileSync(`${CIL}/${nazev}.start`, zacatek.toFixed(2));
      await pauza(page, 1500);
      // Plakát pro <video preload="none"> – poslední záběr.
      mkdirSync(CIL, { recursive: true });
      await page.screenshot({ path: `${CIL}/${nazev}.png` });
      const video = page.video();
      await ctx.close();
      if (video) renameSync(await video.path(), `${CIL}/${nazev}.webm`);
    },
  };
}

/** Přepne stránku aplikace událostí – postranní lišta se při najetí rozbaluje. */
export async function naStranku(page: Page, stranka: string) {
  await page.evaluate((s) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: s } })), stranka);
  await pauza(page, 1500);
}

/** Smaže zakázku (do koše) mimo záznam, ať ukázkový servis zůstane, jak byl. */
export async function uklidZakazku(browser: Browser, stav: Awaited<ReturnType<typeof prihlaseni>>, kod: string) {
  const ctx = await browser.newContext({ viewport: VELIKOST, locale: "cs-CZ", storageState: stav });
  const page = await ctx.newPage();
  try {
    await page.addInitScript(([k, id]) => localStorage.setItem(k, id), [KLIC_SERVISU, DEMO_SERVIS_ID]);
    await page.goto("/");
    await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 60_000 });
    await page.locator(`:text-is("${kod}"):visible`).first().click();
    await page.getByRole("button", { name: "Další akce" }).first().click();
    await page.getByText("Smazat zakázku").first().click();
    await page.getByRole("button", { name: "Smazat", exact: true }).click();
    await expect(page.locator(`:text-is("${kod}"):visible`)).toHaveCount(0, { timeout: 30_000 });
  } finally {
    await ctx.close();
  }
}

/**
 * Smaže všechny zakázky daného (vymyšleného) zákazníka mimo záznam – i ty, které
 * zůstaly po přerušeném natáčení.
 */
export async function uklidZakaznika(browser: Browser, stav: Awaited<ReturnType<typeof prihlaseni>>, jmeno: string) {
  const ctx = await browser.newContext({ viewport: VELIKOST, locale: "cs-CZ", storageState: stav });
  const page = await ctx.newPage();
  try {
    await page.addInitScript(([k, id]) => localStorage.setItem(k, id), [KLIC_SERVISU, DEMO_SERVIS_ID]);
    await page.goto("/");
    await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 60_000 });
    await zajistiDemoServis(page);
    await page.getByRole("button", { name: /^Vše/ }).first().click();
    await page.getByPlaceholder("Vyhledávání…").fill(jmeno);
    await page.waitForTimeout(1500);
    for (let i = 0; i < 10; i++) {
      const karta = page.locator(`:text-is("${jmeno}"):visible`).first();
      if (!(await karta.isVisible().catch(() => false))) break;
      await karta.click();
      await page.getByRole("button", { name: "Další akce" }).first().click();
      await page.getByText("Smazat zakázku").first().click();
      await page.getByRole("button", { name: "Smazat", exact: true }).click();
      await page.waitForTimeout(2500);
      await page.keyboard.press("Escape").catch(() => {});
    }
    // I karta zákazníka, jinak ho příští natáčení nabízí a při psaní problikne
    // „Chcete zákazníka přiřadit k této zakázce?“.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "customers" } })));
    const hledani = page.getByPlaceholder("Jméno, telefon, IČO, zařízení…");
    await expect(hledani).toBeVisible({ timeout: 30_000 });
    for (let i = 0; i < 10; i++) {
      if (await hledani.isHidden().catch(() => true)) await page.getByRole("button", { name: "‹ Zákazníci" }).click();
      await hledani.fill(jmeno);
      await page.waitForTimeout(1500);
      const radek = page.locator(`.zk-radek:visible:has-text("${jmeno}")`).first();
      if (!(await radek.isVisible().catch(() => false))) break;
      await radek.click();
      const karta = page.locator("[data-karta-zakaznika]:visible").first();
      await karta.getByRole("button", { name: "Další akce" }).click();
      await page.getByRole("menuitem", { name: "Smazat zákazníka…" }).click();
      await page.getByRole("button", { name: "Smazat", exact: true }).click();
      await expect(page.getByText("Zákazník smazán", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
      await page.waitForTimeout(1000);
    }
  } finally {
    await ctx.close();
  }
}

/** Píše po znacích, ať je ve videu vidět, co se vyplňuje. */
export async function napis(page: Page, pole: ReturnType<Page["locator"]>, text: string) {
  await klik(page, pole);
  await pole.pressSequentially(text, { delay: 45 });
}

/** Náhodné, zjevně vymyšlené číslo (řada 777 000 xxx). */
export function vymyslenyTelefon(): string {
  return `+420 777 000 ${String(Math.floor(Math.random() * 1000)).padStart(3, "0")}`;
}
