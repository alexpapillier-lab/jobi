/**
 * Kdo se do adminu dívá a co smí. Vlastníka pozná klient podle VITE_ROOT_OWNER_ID
 * (jako dřív – admin tak funguje i před nasazením migrace); pozvaného podle RPC admin_ja().
 * Je to jen pohodlí rozhraní: každé čtení i zápis ověřuje server znovu.
 */
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { jeDemo } from "../demoRezim";
import { SABLONY, VLASTNIK, jaZOdpovedi, potreba2fa, smi, type Ja, type Pravomoc } from "./pravomoci";

/** Ukázkový režim: `?demo=1` je vlastník, `?demo=obchodnik` / `?demo=podpora` pozvaný podle šablony, `?demo=vse` pozvaný se vším. */
export function demoJa(): Ja | null {
  if (!jeDemo()) return null;
  const d = new URLSearchParams(window.location.search).get("demo") ?? "";
  if (d === "obchodnik" || d === "podpora") return { vlastnik: false, pravomoci: SABLONY[d].pravomoci, jmeno: d === "obchodnik" ? "Ukázkový obchodník" : "Ukázková podpora" };
  if (d === "vse") return { vlastnik: false, pravomoci: VLASTNIK.pravomoci, jmeno: "Ukázkový kolega" };
  return VLASTNIK;
}

/** `potreba2fa`: účet do adminu patří, ale server ho nepustí bez dvoufázového ověření. */
export type StavJa = { nacitam: boolean; ja: Ja | null; chyba: string | null; potreba2fa: boolean; obnov: () => void };

export function useAdminJa(userId: string | null, jeVlastnik: boolean): StavJa {
  const [stav, setStav] = useState<{ klic: string; ja: Ja | null; chyba: string | null; potreba2fa: boolean } | null>(null);
  const [verze, setVerze] = useState(0);
  const klic = `${userId ?? ""}:${verze}`;
  const potrebaDotazu = !jeDemo() && !!userId && !jeVlastnik;

  useEffect(() => {
    if (!potrebaDotazu || !supabase) return;
    let zije = true;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- RPC mimo generované typy
    void (supabase as any).rpc("admin_ja").then(
      (r: { data: unknown; error: { message?: string; code?: string } | null }) => {
        if (!zije) return;
        // Funkce na serveru ještě není (migrace nenasazená) = nikdo pozvaný neexistuje.
        const chybi = r.error && (r.error.code === "PGRST202" || /could not find the function/i.test(r.error.message ?? ""));
        setStav({ klic, ja: r.error ? null : jaZOdpovedi(r.data), potreba2fa: !r.error && potreba2fa(r.data), chyba: r.error && !chybi ? (r.error.message ?? "Ověření se nepodařilo.") : null });
      },
      () => { if (zije) setStav({ klic, ja: null, potreba2fa: false, chyba: "Ověření se nepodařilo. Zkontrolujte připojení." }); },
    );
    return () => { zije = false; };
  }, [klic, potrebaDotazu]);

  // Odebrání nebo změna pravomocí platí na serveru hned; rozhraní se srovná při návratu na kartu.
  useEffect(() => {
    if (!potrebaDotazu) return;
    const videt = () => { if (document.visibilityState === "visible") setVerze((v) => v + 1); };
    document.addEventListener("visibilitychange", videt);
    return () => document.removeEventListener("visibilitychange", videt);
  }, [potrebaDotazu]);

  const obnov = useCallback(() => setVerze((v) => v + 1), []);
  const demo = demoJa();
  if (demo) return { nacitam: false, ja: demo, chyba: null, potreba2fa: false, obnov };
  if (!userId) return { nacitam: false, ja: null, chyba: null, potreba2fa: false, obnov };
  if (jeVlastnik) return { nacitam: false, ja: VLASTNIK, chyba: null, potreba2fa: false, obnov };
  // Při obnově (nová verze) se drží poslední známý stav, ať obrazovka neproblikne.
  if (!stav || !stav.klic.startsWith(`${userId}:`)) return { nacitam: true, ja: null, chyba: null, potreba2fa: false, obnov };
  return { nacitam: false, ja: stav.ja, chyba: stav.chyba, potreba2fa: stav.potreba2fa, obnov };
}

const Kontext = createContext<Ja>(VLASTNIK);
export const JaProvider = Kontext.Provider;
export const useJa = (): Ja => useContext(Kontext);
export const useSmi = (p: Pravomoc): boolean => smi(useJa(), p);
