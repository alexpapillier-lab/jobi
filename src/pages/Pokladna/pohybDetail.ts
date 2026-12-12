import { DRUH_TEXT, stornovane, zbyvaVratit, type PohybPokladny } from "../../lib/pokladna";
import { trzbaKReseni, type EetTrzba } from "../../lib/eet";

/** Druh pohybu pro člověka; u storna a vratky i co se ruší / vrací. */
export function textDruhu(p: Pick<PohybPokladny, "druh" | "puvodniDruh">): string {
  return (p.druh === "storno" || p.druh === "vratka") && p.puvodniDruh ? `${DRUH_TEXT[p.druh]} · ${DRUH_TEXT[p.puvodniDruh]}` : DRUH_TEXT[p.druh];
}

/** Lze pohyb stornovat? (už stornovaný, storno samo a rozdíl z uzávěrky ne) */
export function lzeStornovat(p: PohybPokladny, pohyby: readonly PohybPokladny[]): boolean {
  return !stornovane(pohyby).has(p.id) && p.druh !== "storno" && p.druh !== "rozdil";
}

/** Kolik z platby jde ještě vrátit (0 = vratka se nenabízí). */
export function lzeVratit(p: PohybPokladny, pohyby: readonly PohybPokladny[]): number {
  if (stornovane(pohyby).has(p.id) || p.smer !== "prijem" || !["zakazka", "zaloha", "faktura", "prijem"].includes(p.druh)) return 0;
  return zbyvaVratit(p, pohyby);
}

/** Barva stavu tržby EET: zelená evidováno, červená k řešení, šedá neodesílá se, jinak oranžová (čeká). */
export function barvaEet(t: EetTrzba): string {
  if (t.stav === "potvrzeno") return "var(--success-text, #15803d)";
  if (trzbaKReseni(t)) return "var(--danger-text, var(--danger))";
  if (t.stav === "zruseno") return "var(--muted)";
  return "var(--warning-text, #b45309)";
}
