/**
 * Úkoly CRM pro centrum „K vyřízení“ (skupina „crm“ v prehled.ts): úkoly po termínu
 * a na dnešek a naplánované kontakty zákazníků. Jen připomínky – nic se neposílá.
 */
import { useMemo } from "react";
import type { SouhrnServisu, Ukol } from "../prehled";
import { useCrm } from "./data";
import { ukolyKVyrizeni } from "./model";

export function useUkolyCrm(souhrny: readonly SouhrnServisu[]): Ukol[] {
  const crm = useCrm();
  return useMemo(() => {
    if (!crm.nacteno || crm.nenasazeno) return [];
    const servisy = new Map(souhrny.map((s) => [s.id, s.nazev]));
    const zajemci = new Map(crm.zajemci.map((z) => [z.id, z.nazev]));
    return ukolyKVyrizeni(crm.ukoly, crm.zakaznici, new Date(), (id) => servisy.get(id) ?? null, (id) => zajemci.get(id) ?? null);
  }, [crm.nacteno, crm.nenasazeno, crm.ukoly, crm.zakaznici, crm.zajemci, souhrny]);
}
