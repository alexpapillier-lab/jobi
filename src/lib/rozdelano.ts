import { useEffect, useRef } from "react";

/**
 * Rozepsané formuláře, které ještě nejsou uložené.
 *
 * Ptá se tichá aktualizace webu (nesmí záložku obnovit nad rozdělanou prací)
 * a zavření nebo obnovení karty (prohlížeč se zeptá). Dotaz jde přes funkce,
 * ne přes stav, aby každé písmeno ve formuláři nepřekreslovalo aplikaci.
 */
const zdroje = new Set<() => boolean>();

export function jeRozdelano(): boolean {
  for (const f of zdroje) if (f()) return true;
  return false;
}

export function prihlasRozdelano(zdroj: () => boolean): () => void {
  zdroje.add(zdroj);
  return () => { zdroje.delete(zdroj); };
}

/** Přihlásí formulář; `jeZmeneno` se volá, až když se někdo ptá. */
export function useRozdelano(jeZmeneno: () => boolean): void {
  const ref = useRef(jeZmeneno);
  useEffect(() => { ref.current = jeZmeneno; });
  useEffect(() => prihlasRozdelano(() => ref.current()), []);
}

/** Formulář, který se otevírá předvyplněný: rozdělaný je, až když se liší od stavu při otevření. */
export function useRozdelanyFormular(otevreny: boolean, hodnota: unknown): void {
  const pocatek = useRef<string | null>(null);
  useEffect(() => {
    if (!otevreny) pocatek.current = null;
    else if (pocatek.current === null) pocatek.current = JSON.stringify(hodnota);
  }, [otevreny, hodnota]);
  useRozdelano(() => otevreny && pocatek.current !== null && JSON.stringify(hodnota) !== pocatek.current);
}

let bezDotazu = false;

/**
 * Obnovení, které se nesmí dát odmítnout: v prohlížeči je přihlášený někdo
 * jiný. „Zůstat na stránce“ by nechalo na obrazovce data předchozího člověka.
 */
export function obnovBezDotazu(): void {
  bezDotazu = true;
  window.location.reload();
}

/** Zavření nebo obnovení karty s rozdělaným formulářem: prohlížeč se zeptá. */
export function hlidejZavreniKarty(okno: Window = window): () => void {
  const na = (e: BeforeUnloadEvent) => {
    if (bezDotazu || !jeRozdelano()) return;
    e.preventDefault();
    e.returnValue = "";
  };
  okno.addEventListener("beforeunload", na);
  return () => okno.removeEventListener("beforeunload", na);
}

/** Pole, do kterého uživatel psal: hodnota před psaním a čas posledního písmene. */
type PsanePole = { puvodni: string; naposled: number };
type Pole = { value: string; isConnected: boolean; tagName: string; type?: string };

/** Pole, které se po uložení nevyprázdní (samoukládací nastavení), nesmí novou verzi zdržet napořád. */
export const PLATNOST_PSANI_MS = 4 * 60 * 60_000;
/** Hledání a přepínače nejsou rozepsaná práce. */
const NEHLIDANE_TYPY = new Set(["search", "checkbox", "radio", "range", "color", "file", "submit", "button", "password", "hidden"]);

const pred = new WeakMap<object, string>();
const psana = new Map<Pole, PsanePole>();

function jePole(cil: unknown): cil is Pole {
  const p = cil as Partial<Pole> | null;
  if (!p || typeof p.value !== "string") return false;
  return p.tagName === "TEXTAREA" || (p.tagName === "INPUT" && !NEHLIDANE_TYPY.has(p.type ?? "text"));
}

export function poleZiskaloFokus(cil: unknown): void {
  if (jePole(cil) && !psana.has(cil)) pred.set(cil, cil.value);
}

export function doPoleSePsalo(cil: unknown, ted = Date.now()): void {
  if (!jePole(cil)) return;
  // Zavřené formuláře se pouštějí z paměti.
  if (!psana.has(cil)) for (const p of psana.keys()) if (!p.isConnected) psana.delete(p);
  psana.set(cil, { puvodni: psana.get(cil)?.puvodni ?? pred.get(cil) ?? "", naposled: ted });
}

/**
 * Je na obrazovce pole s rozepsaným textem? Obecná pojistka pro formuláře,
 * které se samy nehlásí (ceník, inventura, zpráva zákazníkovi). Brání jen
 * tichému obnovení záložky – na zavření karty se kvůli ní prohlížeč neptá.
 */
export function jeRozepsanePole(ted = Date.now()): boolean {
  let je = false;
  for (const [pole, p] of psana) {
    if (!pole.isConnected || ted - p.naposled > PLATNOST_PSANI_MS) psana.delete(pole);
    else if (pole.value.trim() !== "" && pole.value !== p.puvodni) je = true;
  }
  return je;
}

export function hlidejPsani(dokument: Document = document): () => void {
  const fokus = (e: Event) => poleZiskaloFokus(e.target);
  const psani = (e: Event) => doPoleSePsalo(e.target);
  dokument.addEventListener("focusin", fokus, true);
  dokument.addEventListener("input", psani, true);
  return () => {
    dokument.removeEventListener("focusin", fokus, true);
    dokument.removeEventListener("input", psani, true);
  };
}
