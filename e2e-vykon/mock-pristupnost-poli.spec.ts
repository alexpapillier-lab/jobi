import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";
import { PODSEKCE } from "../src/pages/Settings/strukturaNastaveni";

/**
 * Každé pole a tlačítko má název pro čtečku obrazovky. Placeholder nestačí:
 * po napsání prvního znaku zmizí a pole je pak bezejmenné.
 */
const SONDA = () => {
  const vid = (e: Element) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && s.display !== "none" && +s.opacity > 0.05; };
  const cesta = (e: Element) => { const o: string[] = []; let x: Element | null = e; for (let i = 0; i < 4 && x; i++) { o.unshift(x.tagName.toLowerCase() + (x.getAttribute("data-tour") ? `[${x.getAttribute("data-tour")}]` : "")); x = x.parentElement; } return o.join(">") + " «" + (e.textContent ?? "").trim().slice(0, 40) + "»" + ((e as HTMLElement).title ? " t=" + (e as HTMLElement).title : ""); };
  const jm = (e: Element): string => { const l = e.getAttribute("aria-label") || e.getAttribute("title"); if (l) return l; const lb = e.getAttribute("aria-labelledby"); if (lb) return lb.split(" ").map((i) => document.getElementById(i)?.textContent ?? "").join(" ").trim(); if ((e as HTMLInputElement).labels?.length) return [...(e as HTMLInputElement).labels!].map((x) => x.textContent).join(" ").trim(); if (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement || e instanceof HTMLSelectElement) return ""; return (e.textContent ?? "").trim() || [...e.querySelectorAll("img[alt],svg title,[aria-label]")].map((x) => x.getAttribute("alt") || x.getAttribute("aria-label") || x.textContent).join(""); };
  const v: string[] = [];
  for (const e of document.querySelectorAll("button,a[href],[role=button],[role=tab],[role=switch],[role=checkbox]")) if (vid(e) && !jm(e)) v.push("BEZ-NAZVU " + cesta(e));
  for (const e of document.querySelectorAll("input:not([type=hidden]),select,textarea")) if (vid(e) && !jm(e)) v.push("POLE-BEZ-POPISKU " + cesta(e) + " ph=" + (e.getAttribute("placeholder") ?? ""));
  return v;
};

const SEKCE = PODSEKCE;

async function prihlas(page: Page) {
  await pripojBackend(page, vytvorData(20), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
}
const jdi = async (page: Page, detail: Record<string, string>) => {
  await page.evaluate((d) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: d })), detail);
  await page.waitForTimeout(400);
};

test("zakázky: seznam, nová zakázka, detail a úprava mají pojmenovaná pole", async ({ page }) => {
  await prihlas(page);
  const nalez: string[] = [];
  const zapis = async (kde: string) => { for (const x of await page.evaluate(SONDA)) nalez.push(`${kde}: ${x}`); };
  await zapis("seznam");
  await page.locator("text=/^ZK\\d{6}$/").first().click();
  await page.waitForTimeout(800);
  await zapis("detail");
  const upravit = page.getByRole("button", { name: /^Upravit/ }).first();
  if (await upravit.isVisible()) { await upravit.click(); await page.waitForTimeout(400); await zapis("úprava"); }
  await page.reload();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: /Nová zakázka/ }).first().click();
  await expect(page.locator('[data-tour="nova-zakaznik"]')).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Jméno" })).toBeVisible();
  await zapis("nová zakázka");
  expect([...new Set(nalez)]).toEqual([]);
});

test("ostatní stránky a Nastavení mají pojmenovaná pole", async ({ page }) => {
  test.setTimeout(90_000);
  await prihlas(page);
  const nalez: string[] = [];
  for (const p of ["dnes", "customers", "calendar", "statistics", "inventory", "devices", "sms"]) {
    await jdi(page, { page: p });
    for (const x of await page.evaluate(SONDA)) nalez.push(`${p}: ${x}`);
  }
  for (const s of SEKCE) {
    await jdi(page, { page: "settings", subsection: s });
    for (const x of await page.evaluate(SONDA)) nalez.push(`${s}: ${x}`);
  }
  expect([...new Set(nalez)]).toEqual([]);
});
