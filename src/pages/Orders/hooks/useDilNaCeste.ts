import { useEffect, useState } from "react";
import { supabase } from "../../../lib/supabaseClient";
import { nactiZakazkySDilemNaCeste } from "../../../lib/dilyNaCeste";
import { reportSilent } from "../../../lib/reportError";

const PRAZDNA: ReadonlySet<string> = new Set();
/** Objednávky se mění zřídka – stačí obnovit po pár minutách. */
const OBNOVA_MS = 3 * 60_000;

/**
 * Zakázky s dílem na cestě pro filtr „Čeká na díl“ (stejné pravidlo jako
 * Dnes, lib/dilyNaCeste.ts). Načítá se jen se zapnutým filtrem; když
 * objednávky člen číst nesmí, zůstane prázdná a filtr stojí jen na stavech.
 */
export function useDilNaCeste(serviceId: string | null, zapnuto: boolean): ReadonlySet<string> {
  const [ids, setIds] = useState<ReadonlySet<string>>(PRAZDNA);
  useEffect(() => {
    if (!serviceId || !zapnuto || !supabase) {
      setIds(PRAZDNA);
      return;
    }
    const klient = supabase;
    let zruseno = false;
    const nacti = () =>
      nactiZakazkySDilemNaCeste(klient as never, serviceId)
        .then((s) => { if (!zruseno) setIds(s); })
        .catch((error) => {
          if (zruseno) return;
          reportSilent({ code: "orders.parts_filter_failed", error, source: "useDilNaCeste", serviceId });
          setIds(PRAZDNA);
        });
    void nacti();
    const id = window.setInterval(() => void nacti(), OBNOVA_MS);
    return () => {
      zruseno = true;
      window.clearInterval(id);
    };
  }, [serviceId, zapnuto]);
  return ids;
}
