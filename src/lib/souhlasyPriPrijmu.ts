/**
 * Předvyplněné souhlasy se SMS při příjmu zakázky.
 *
 * Výchozí stav je „nic předem zaškrtnuté“. Servis si může v Nastavení
 * zapnout `config.souhlasyPriPrijmuZaskrtnute` – pak se u nové zakázky
 * s telefonem zaškrtnou všechny druhy souhlasu (servisní, recenze,
 * marketing) a obsluha odškrtne, s čím zákazník nesouhlasí. Zápis do
 * evidence, STOP i odvolání fungují beze změny.
 */
import { DRUHY_SOUHLASU, zneniSouhlasu, type DruhSouhlasu } from "../../supabase/functions/_shared/smsSouhlas";

export const KLIC_PREDVYPLNENI = "souhlasyPriPrijmuZaskrtnute";

export function souhlasyPredvyplnit(config: Record<string, unknown> | null | undefined): boolean {
  return config?.[KLIC_PREDVYPLNENI] === true;
}

export function vsechnySouhlasy(nazevServisu: string): Partial<Record<DruhSouhlasu, string>> {
  const vysledek: Partial<Record<DruhSouhlasu, string>> = {};
  for (const druh of DRUHY_SOUHLASU) vysledek[druh] = zneniSouhlasu(druh, nazevServisu);
  return vysledek;
}
