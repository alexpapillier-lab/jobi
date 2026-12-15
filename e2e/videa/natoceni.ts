import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { mkdirSync, renameSync } from "node:fs";
import { heslo, SERVIS as E2E } from "../pomocnici";

/** Ukázkový servis s vymyšlenými daty (viz scripts/snimky-pro-web.mjs). */
export const DEMO_SERVIS_ID = process.env.DEMO_SERVICE_ID ?? "72de5c11-6c2d-486a-9a44-dd0a9060cf97";
const KLIC_SERVISU = "jobsheet_active_service_id_v1";
const VELIKOST = { width: 1280, height: 800 };
export const CIL = "test-results/videa-hotova";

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
  const page = await ctx.newPage();
  if (stav) await page.addInitScript(([k, id]) => localStorage.setItem(k, id), [KLIC_SERVISU, DEMO_SERVIS_ID]);
  return {
    page,
    async dokonci(nazev: string) {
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
  } finally {
    await ctx.close();
  }
}

/** Píše po znacích, ať je ve videu vidět, co se vyplňuje. */
export async function napis(page: Page, pole: ReturnType<Page["locator"]>, text: string) {
  await pole.click();
  await pole.pressSequentially(text, { delay: 45 });
}

/** Náhodné, zjevně vymyšlené číslo (řada 777 000 xxx). */
export function vymyslenyTelefon(): string {
  return `+420 777 000 ${String(Math.floor(Math.random() * 1000)).padStart(3, "0")}`;
}
