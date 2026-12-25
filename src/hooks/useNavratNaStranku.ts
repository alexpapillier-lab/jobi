import { useEffect, useRef } from "react";

/**
 * Zavolá `obnov`, když se uživatel vrátí na stránku.
 *
 * Navštívené stránky zůstávají v App.tsx namontované na pozadí. Stránka bez
 * realtime by jinak po celou dobu, co je aplikace otevřená, ukazovala čísla
 * z první návštěvy. `odstupMs` = nejkratší doba od posledního obnovení
 * (pro větší dotazy).
 */
export function useNavratNaStranku(aktivni: boolean, obnov: () => void, odstupMs = 0): void {
  const bylaAktivni = useRef(aktivni);
  const naposledy = useRef(0);
  const obnovRef = useRef(obnov);
  useEffect(() => { obnovRef.current = obnov; });
  useEffect(() => { naposledy.current = Date.now(); }, []);
  useEffect(() => {
    const navrat = aktivni && !bylaAktivni.current;
    bylaAktivni.current = aktivni;
    if (!navrat || Date.now() - naposledy.current < odstupMs) return;
    naposledy.current = Date.now();
    obnovRef.current();
  }, [aktivni, odstupMs]);
}
