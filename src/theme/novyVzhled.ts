/**
 * Nový vzhled („Kalibr“) – volitelný, výchozí vypnuto.
 *
 * Zapíná se v Nastavení → Rozhraní a ukládá se do osobních voleb
 * (`app.novyVzhled` v UI_SETTINGS), takže se přenáší mezi zařízeními.
 * Dokud ho uživatel nezapne, na <html> se nic nemění a aplikace vypadá
 * přesně jako dřív, včetně všech motivů.
 *
 * Po zapnutí:
 *   - <html data-ui="kalibr"> – na tenhle atribut jsou navázané všechny
 *     styly v `styles/kalibr.css`;
 *   - `data-theme` nese jen režim (light / dark). Pojmenované motivy mají
 *     v theme.css vlastní pravidla pro lištu a karty, která by se s novým
 *     vzhledem tloukla;
 *   - `data-ui-accent` nese akcent odvozený z vybraného motivu.
 *
 * Uložený motiv se NEPŘEPISUJE. Po vypnutí se vrátí přesně ten, který měl
 * uživatel předtím.
 */
import { STORAGE_KEYS } from "../constants/storageKeys";

export type RezimVzhledu = "light" | "dark";
export type AkcentVzhledu = "default" | "blue" | "green" | "orange" | "purple" | "pink";

export type AtributyVzhledu = {
  "data-theme": string;
  "data-ui": "kalibr" | null;
  "data-ui-accent": AkcentVzhledu | null;
};

/** Co má být na <html> pro daný motiv a stav přepínače. Čistá funkce kvůli testům. */
export function atributyVzhledu(
  motiv: string,
  rozklad: { mode: RezimVzhledu; accent: AkcentVzhledu | null },
  novyVzhled: boolean,
): AtributyVzhledu {
  if (!novyVzhled) return { "data-theme": motiv, "data-ui": null, "data-ui-accent": null };
  return { "data-theme": rozklad.mode, "data-ui": "kalibr", "data-ui-accent": rozklad.accent ?? "default" };
}

let vzdy = false;
/**
 * Stránka, která nový vzhled nenabízí jako volbu, ale má ho napořád (Jobi admin).
 * Volá se před vykreslením; uložené volby uživatele se nemění.
 */
export function vzdyNovyVzhled(): void {
  vzdy = true;
  if (typeof document !== "undefined") document.documentElement.setAttribute("data-ui", "kalibr");
}

/** Stav přepínače z uložených voleb – synchronně, ať se při startu neproblikne starý vzhled. */
export function prectiNovyVzhled(): boolean {
  if (vzdy) return true;
  if (typeof window === "undefined") return false;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.UI_SETTINGS);
    if (!raw) return false;
    return JSON.parse(raw)?.app?.novyVzhled === true;
  } catch {
    return false;
  }
}

export function pouzijAtributyVzhledu(a: AtributyVzhledu, el: HTMLElement = document.documentElement) {
  for (const [nazev, hodnota] of Object.entries(a)) {
    if (hodnota === null) el.removeAttribute(nazev);
    else el.setAttribute(nazev, hodnota);
  }
}
