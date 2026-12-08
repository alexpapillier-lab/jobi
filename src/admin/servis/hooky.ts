/** Načítání dat profilu jednoho servisu (jen na jeho detailu). */
import { useCallback, useEffect, useState } from "react";
import { jeDemo } from "../demoRezim";
import { supabase } from "../../lib/supabaseClient";
import { textChyby } from "../../utils/errorNormalizer";
import { nactiNaroky, nactiPredplatne, nactiProfil, nactiTym, type NarokyServisu, type TymOdpoved } from "./api";
import type { Predplatne, ProfilServisu } from "./model";

type Zdroj<T> = { data: T | null; chyba: string | null };
const PRAZDNY = { data: null, chyba: null };

export type SpravaServisu = {
  /** null v datech = RPC owner_servis_profil na serveru chybí (migrace nenasazená). */
  profil: Zdroj<ProfilServisu | null> & { chybiFunkce: boolean };
  naroky: Zdroj<NarokyServisu>;
  predplatne: Zdroj<{ predplatne: Predplatne | null; slevaRocniPct: number }>;
  nacitam: boolean;
  demo: boolean;
  obnov: () => Promise<void>;
};

async function zkus<T>(f: () => Promise<T>): Promise<Zdroj<T>> {
  try { return { data: await f(), chyba: null }; } catch (e) { return { data: null, chyba: textChyby(e) }; }
}

export function useSpravaServisu(id: string): SpravaServisu {
  const demo = jeDemo();
  const [stav, setStav] = useState<Omit<SpravaServisu, "obnov" | "demo"> & { id: string }>({ id, profil: { ...PRAZDNY, chybiFunkce: false }, naroky: PRAZDNY, predplatne: PRAZDNY, nacitam: true });

  const nacti = useCallback(async () => {
    if (demo) return { id, profil: { ...PRAZDNY, chybiFunkce: false }, naroky: PRAZDNY, predplatne: PRAZDNY, nacitam: false };
    const [profil, naroky, predplatne] = await Promise.all([zkus(() => nactiProfil(id)), zkus(() => nactiNaroky(id)), zkus(() => nactiPredplatne(id))]);
    return { id, profil: { ...profil, chybiFunkce: profil.data === null && !profil.chyba }, naroky, predplatne, nacitam: false };
  }, [id, demo]);
  const obnov = useCallback(async () => {
    setStav((s) => ({ ...s, nacitam: true }));
    setStav(await nacti());
  }, [nacti]);

  useEffect(() => {
    let zije = true;
    void nacti().then((v) => { if (zije) setStav(v); });
    return () => { zije = false; };
  }, [nacti]);
  const aktualni = stav.id === id ? stav : { id, profil: { ...PRAZDNY, chybiFunkce: false }, naroky: PRAZDNY, predplatne: PRAZDNY, nacitam: true };
  return { ...aktualni, demo, obnov };
}

export function useTym(id: string, zapnuto: boolean): Zdroj<TymOdpoved> & { nacitam: boolean; obnov: () => Promise<void> } {
  const [s, setS] = useState<Zdroj<TymOdpoved> & { nacitam: boolean; id: string }>({ ...PRAZDNY, nacitam: true, id });
  const nacti = useCallback(async () => {
    if (!zapnuto || jeDemo()) return { ...PRAZDNY, nacitam: false, id };
    return { ...(await zkus(() => nactiTym(id))), nacitam: false, id };
  }, [id, zapnuto]);
  const obnov = useCallback(async () => {
    setS((x) => ({ ...x, nacitam: true }));
    setS(await nacti());
  }, [nacti]);
  useEffect(() => {
    let zije = true;
    void nacti().then((v) => { if (zije) setS(v); });
    return () => { zije = false; };
  }, [nacti]);
  return { ...(s.id === id ? s : { ...PRAZDNY, nacitam: true }), obnov };
}

/** Historie cen předplatného (platby_ceny, RLS jen root). */
export type CenaHistorie = { platne_od: string; zdroj: string; cena_mesicne: number; tarif: string | null; rocne: boolean | null; aktivni: boolean | null };
export function useHistorieCen(id: string, zmena: number): Zdroj<CenaHistorie[]> {
  const [s, setS] = useState<Zdroj<CenaHistorie[]> & { id: string }>({ ...PRAZDNY, id });
  useEffect(() => {
    let zije = true;
    if (jeDemo()) return;
    if (!supabase) return;
    void (async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tabulka mimo generované typy
      const { data, error } = await (supabase as any).from("platby_ceny").select("platne_od, zdroj, cena_mesicne, tarif, rocne, aktivni").eq("service_id", id).order("platne_od", { ascending: false }).limit(12);
      if (zije) setS({ id, data: error ? null : ((data ?? []) as CenaHistorie[]), chyba: error ? error.message : null });
    })();
    return () => { zije = false; };
  }, [id, zmena]);
  return s.id === id ? s : PRAZDNY;
}

/** Hláška po akci (úspěch / chyba) – zůstává vidět, dokud se nezmění. */
export function useHlaska(): [{ ok: boolean; text: string } | null, (ok: boolean, text: string) => void, () => void] {
  const [h, setH] = useState<{ ok: boolean; text: string } | null>(null);
  return [h, (ok, text) => setH({ ok, text }), () => setH(null)];
}
