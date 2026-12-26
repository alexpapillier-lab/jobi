import { tr } from "../i18n/preklad";
/**
 * Plán opakování kontroly připojení na úvodní obrazovce (OnlineGate).
 *
 * Když se cloud při startu neozve, aplikace nesmí čekat donekonečna:
 * ukáže hlášku s tlačítkem „Zkusit znovu“ a sama to zkouší dál s rostoucím
 * odstupem – rychle po krátkém výpadku, ale bez bušení do serveru, když
 * je dole déle.
 */
export const ODSTUPY_OPAKOVANI_MS = [5_000, 10_000, 20_000, 30_000, 60_000] as const;

/** Za jak dlouho zkusit další kontrolu po `pocetNeuspechu` neúspěšných kontrolách (1 = první neúspěch). */
export function dalsiPokusZaMs(pocetNeuspechu: number): number {
  const i = Math.min(Math.max(pocetNeuspechu, 1), ODSTUPY_OPAKOVANI_MS.length) - 1;
  return ODSTUPY_OPAKOVANI_MS[i];
}

/** „za 5 s“ / „za 1 min“ – pro větu „Další pokus …“. */
export function textOdpoctu(zbyvaMs: number): string {
  const s = Math.max(0, Math.ceil(zbyvaMs / 1000));
  if (s >= 60 && s % 60 === 0) return tr("za {n} min", { n: s / 60 });
  return tr("za {n} s", { n: s });
}
