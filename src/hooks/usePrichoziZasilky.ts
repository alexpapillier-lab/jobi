import { useEffect, useState } from "react";
import { pocetPrichozichZasilek, subscribeZasilky } from "../lib/zasilky";

/**
 * Kolik zásilek je právě na cestě k dané pobočce (odznak u položky Zásilky
 * v navigaci). Bez vybrané pobočky („Všechny pobočky“) počítá všechny
 * zásilky na cestě. Vypnutý modul = 0 a nic se nenačítá.
 *
 * Jen počet (head dotaz) a jen změny hlaviček zásilek – dřív se kvůli
 * číslu tahalo 500 zásilek i s položkami při každé změně položky.
 */
export function usePrichoziZasilky(serviceId: string | null, branchId: string | null, zapnuto: boolean): number {
  const [pocet, setPocet] = useState(0);
  useEffect(() => {
    if (!serviceId || !zapnuto) { setPocet(0); return; }
    let zruseno = false;
    let casovac: ReturnType<typeof setTimeout> | null = null;
    const nacti = () => {
      pocetPrichozichZasilek(serviceId, branchId)
        .then((n) => { if (!zruseno) setPocet(n); })
        .catch(() => { /* odznak není důvod k chybové hlášce; stránka Zásilky ji ukáže sama */ });
    };
    nacti();
    const odhlasit = subscribeZasilky(serviceId, () => {
      if (casovac) clearTimeout(casovac);
      casovac = setTimeout(nacti, 400);
    }, { jenHlavicky: true });
    return () => { zruseno = true; if (casovac) clearTimeout(casovac); odhlasit(); };
  }, [serviceId, branchId, zapnuto]);
  return pocet;
}
