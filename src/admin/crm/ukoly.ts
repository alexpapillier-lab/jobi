/**
 * Napojení CRM na Owner (jediný hook volaný z AdminApp):
 * - vrací úkoly CRM pro centrum „K vyřízení“ (skupina „crm“ v prehled.ts): úkoly
 *   po termínu a na dnešek a naplánované kontakty zákazníků. Jen připomínky –
 *   nic se nikomu neposílá;
 * - zpřístupní data Owneru (seznam servisů, nároky, pobočky, chyby) CRM slotům
 *   profilu servisu, které dostávají jen { serviceId, nazev, ted, obnov }.
 */
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { AdminData } from "../data";
import type { SouhrnServisu, Ukol } from "../prehled";
import { useCrm } from "./data";
import { ukolyKVyrizeni } from "./model";

type ZdrojeOwneru = { data: AdminData | null; souhrny: readonly SouhrnServisu[] };
let zdroje: ZdrojeOwneru = { data: null, souhrny: [] };
const posluchaci = new Set<() => void>();

/** Data Owneru pro CRM sloty (null, dokud AdminApp nic nenačetl). */
export function useZdrojeOwneru(): ZdrojeOwneru {
  return useSyncExternalStore((f) => { posluchaci.add(f); return () => posluchaci.delete(f); }, () => zdroje);
}

export function usePropojeniCrm(data: AdminData, souhrny: readonly SouhrnServisu[]): Ukol[] {
  useEffect(() => {
    zdroje = { data, souhrny };
    for (const f of posluchaci) f();
  }, [data, souhrny]);
  const crm = useCrm();
  return useMemo(() => {
    if (!crm.nacteno || crm.nenasazeno) return [];
    const servisy = new Map(souhrny.map((s) => [s.id, s.nazev]));
    const zajemci = new Map(crm.zajemci.map((z) => [z.id, z.nazev]));
    return ukolyKVyrizeni(crm.ukoly, crm.zakaznici, new Date(), (id) => servisy.get(id) ?? null, (id) => zajemci.get(id) ?? null);
  }, [crm.nacteno, crm.nenasazeno, crm.ukoly, crm.zakaznici, crm.zajemci, souhrny]);
}
