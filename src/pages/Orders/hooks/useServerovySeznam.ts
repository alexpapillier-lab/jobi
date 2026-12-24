/**
 * Stránka a počty seznamu zakázek ze serveru (režim „zapnuto“ nebo „stín“).
 * Ve vypnutém režimu nedělá nic a nic nevrací.
 */
import { useEffect, useRef, useState } from "react";
import { supabase } from "../../../lib/supabaseClient";
import { reportSilent } from "../../../lib/reportError";
import { nactiPocty, nactiStranku, nactiVse, type DotazSeznamu, type PoctySeznamu, type RadekStranky, type StrankaSeznamu } from "../serverovySeznam";
import { tr } from "../../../i18n/preklad";

/** Úhozy při hledání se slévají do jednoho dotazu. */
const PRODLEVA_MS = 200;

export type VysledekServeru = {
  stranka: StrankaSeznamu | null;
  pocty: PoctySeznamu | null;
  nacita: boolean;
  chyba: string | null;
  /** Klíč dotazu, ke kterému výsledek patří (stín porovnává jen shodný stav). */
  klic: string | null;
};

export function useServerovySeznam(o: {
  aktivni: boolean;
  dotaz: DotazSeznamu | null;
  offset: number;
  limit: number;
  /** Načíst všechno (režimy bez stránkování). */
  vse: boolean;
  /** Zvýší se při změně dat (realtime) – stránka se načte znovu. */
  verze: number;
  /** Načtené řádky zakázek – Orders je doplní do paměti (detail, akce). */
  onRadky: (polozky: RadekStranky[]) => void;
}): VysledekServeru {
  const [vysledek, setVysledek] = useState<VysledekServeru>({ stranka: null, pocty: null, nacita: false, chyba: null, klic: null });
  const pozadavek = useRef(0);
  const onRadkyRef = useRef(o.onRadky);
  onRadkyRef.current = o.onRadky;

  const klic = o.aktivni && o.dotaz ? JSON.stringify([o.dotaz, o.offset, o.limit, o.vse]) : null;

  useEffect(() => {
    if (!klic || !o.dotaz || !supabase) {
      pozadavek.current++;
      setVysledek({ stranka: null, pocty: null, nacita: false, chyba: null, klic: null });
      return;
    }
    const klient = supabase;
    const dotaz = o.dotaz;
    const muj = ++pozadavek.current;
    const jeAktualni = () => muj === pozadavek.current;
    setVysledek((p) => ({ ...p, nacita: true }));
    const casovac = window.setTimeout(async () => {
      try {
        const [stranka, pocty] = await Promise.all([
          o.vse ? nactiVse(klient, dotaz, jeAktualni) : nactiStranku(klient, dotaz, o.offset, o.limit),
          nactiPocty(klient, dotaz),
        ]);
        if (!jeAktualni()) return;
        onRadkyRef.current(stranka.polozky);
        setVysledek({ stranka, pocty, nacita: false, chyba: null, klic });
      } catch (e) {
        if (!jeAktualni()) return;
        reportSilent({ code: "orders.strankovani_chyba", error: e, source: "useServerovySeznam", serviceId: dotaz.serviceId });
        // Předchozí stránka zůstává vidět, jen se ukáže chyba.
        setVysledek((p) => ({ ...p, nacita: false, chyba: tr("Seznam zakázek se nepodařilo načíst.") }));
      }
    }, PRODLEVA_MS);
    return () => window.clearTimeout(casovac);
    // klic obsahuje dotaz, offset, limit i vse
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [klic, o.verze]);

  return vysledek;
}
