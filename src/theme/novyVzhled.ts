/**
 * Nový vzhled („Kalibr“) – výchozí pro všechny, starý jde vrátit.
 *
 * Volba je v Nastavení → Rozhraní a ukládá se do osobních voleb
 * (UI_SETTINGS, část `app`), takže se přenáší mezi zařízeními:
 *
 *   - `app.vzhled: "stary"` – člověk si výslovně vrátil starý vzhled;
 *   - `app.vzhled: "novy"` nebo nic – nový vzhled.
 *
 * Starší klíč `app.novyVzhled` (true/false) sloužil v době, kdy byl nový
 * vzhled jen na zapnutí. Jeho `false` neumí rozlišit „nikdy nezapnul“ od
 * „zkusil a vypnul“, proto se z něj už NEČTE – obojí dostane nový vzhled
 * a jednorázové oznámení, kde se vrací starý (oznameniNovehoVzhledu.ts).
 * Dál se ale ZAPISUJE spolu s `vzhled`, aby se starší verze desktopové
 * aplikace, která nový klíč nezná, řídila stejnou volbou.
 *
 * V novém vzhledu:
 *   - <html data-ui="kalibr"> – na tenhle atribut jsou navázané všechny
 *     styly v `styles/kalibr*.css`;
 *   - `data-theme` nese jen režim (light / dark). Pojmenované motivy mají
 *     v theme.css vlastní pravidla pro lištu a karty, která by se s novým
 *     vzhledem tloukla;
 *   - `data-ui-accent` nese akcent odvozený z vybraného motivu.
 *
 * Uložený motiv se NEPŘEPISUJE. Po návratu ke starému vzhledu se vrátí
 * přesně ten, který měl uživatel předtím.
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
 * Stránka, která nový vzhled nenabízí jako volbu, ale má ho napořád (Jobi admin) –
 * i když si uživatel v aplikaci vrátil starý. Volá se před vykreslením; uložené volby se nemění.
 */
export function vzdyNovyVzhled(): void {
  vzdy = true;
  if (typeof document !== "undefined") document.documentElement.setAttribute("data-ui", "kalibr");
}

export type VolbaVzhledu = "novy" | "stary";

/**
 * Výslovná volba vzhledu ve vlastním klíči, mimo UI_SETTINGS.
 *
 * Osobní volby se na server posílají po celých klíčích a UI_SETTINGS se tam
 * přepisuje vcelku. Starší verze aplikace (desktop, který si ještě nestáhl
 * aktualizaci) klíč `app.vzhled` nezná a při uložení čehokoli v Nastavení
 * ho zahodí – člověku, který si vrátil původní vzhled, by pak web zase
 * naskočil v novém. Vlastní klíč starší verze neposílá, takže ho nepřepíše.
 * Synchronizuje se stejně jako ostatní (lib/personalPreferencesSync.ts).
 */
export const KLIC_VOLBY_VZHLEDU = "jobsheet_vzhled_v1";

function jeVolba(v: unknown): v is VolbaVzhledu {
  return v === "novy" || v === "stary";
}

/** Volba z vlastního klíče; nic = člověk ji tam ještě nemá. */
export function samostatnaVolbaVzhledu(): VolbaVzhledu | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = localStorage.getItem(KLIC_VOLBY_VZHLEDU);
    if (raw === null) return undefined;
    // Sync ukládá řetězce holé, starší zápis mohl být v uvozovkách.
    const v = raw.startsWith('"') ? JSON.parse(raw) : raw;
    return jeVolba(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Výslovná volba vzhledu; nic = nerozhodl se. Přednost má vlastní klíč,
 * `app.vzhled` z uložených voleb je záloha (a volba z doby před ním).
 */
export function volbaVzhledu(app: unknown): VolbaVzhledu | undefined {
  const samostatna = samostatnaVolbaVzhledu();
  if (samostatna) return samostatna;
  const v = app && typeof app === "object" ? (app as { vzhled?: unknown }).vzhled : undefined;
  return jeVolba(v) ? v : undefined;
}

/** Nový vzhled platí pro každého, kdo si výslovně nevrátil původní. */
export function novyVzhledZVoleb(app: unknown): boolean {
  return volbaVzhledu(app) !== "stary";
}

/** Co uložit do `app` po přepnutí v Nastavení (včetně klíče pro starší verze aplikace). */
export function zapisVolbyVzhledu(novy: boolean): { vzhled: VolbaVzhledu; novyVzhled: boolean } {
  return { vzhled: novy ? "novy" : "stary", novyVzhled: novy };
}

/** Uloží volbu do vlastního klíče. Volá se PŘED uložením UI_SETTINGS, které sync odešle. */
export function ulozVolbuVzhledu(novy: boolean): void {
  try {
    localStorage.setItem(KLIC_VOLBY_VZHLEDU, novy ? "novy" : "stary");
  } catch {
    /* bez úložiště zůstane volba aspoň v UI_SETTINGS */
  }
}

/**
 * Kdo si vzhled zvolil dřív, než vlastní klíč vznikl, má volbu jen
 * v `app.vzhled`. Jednou se přepíše i do vlastního klíče a odešle.
 * Vrací true, když něco zapsala. Nikomu vzhled nemění.
 */
export function zajistiSamostatnouVolbuVzhledu(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (samostatnaVolbaVzhledu()) return false;
    const raw = localStorage.getItem(STORAGE_KEYS.UI_SETTINGS);
    const v = raw ? JSON.parse(raw)?.app?.vzhled : undefined;
    if (!jeVolba(v)) return false;
    localStorage.setItem(KLIC_VOLBY_VZHLEDU, v);
    window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
    return true;
  } catch {
    return false;
  }
}

/** Platný vzhled z uložených voleb – synchronně, ať se při startu neproblikne ten druhý. */
export function prectiNovyVzhled(): boolean {
  if (vzdy) return true;
  if (typeof window === "undefined") return true;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.UI_SETTINGS);
    return novyVzhledZVoleb(raw ? JSON.parse(raw)?.app : undefined);
  } catch {
    return samostatnaVolbaVzhledu() !== "stary";
  }
}

export function pouzijAtributyVzhledu(a: AtributyVzhledu, el: HTMLElement = document.documentElement) {
  for (const [nazev, hodnota] of Object.entries(a)) {
    if (hodnota === null) el.removeAttribute(nazev);
    else el.setAttribute(nazev, hodnota);
  }
}
