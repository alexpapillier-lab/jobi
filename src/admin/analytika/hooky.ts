/**
 * Načítání analytiky pro obrazovky: řízené (jen když je obrazovka otevřená),
 * s krátkou cache v paměti, aby přepínání servisů a období tam a zpět
 * nečetlo databázi znovu. Obnovení tlačítkem cache obchází.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "../../auth/AuthProvider";
import type { AdminData } from "../data";
import type { Obdobi } from "./rady";
import { zdrojAnalytiky, type AdopceVsech, type AnalytikaServisu, type Kontext, type LiveVysledek, type OnboardingVsech } from "./zdroj";

const PLATNOST_MS = 5 * 60_000;
const cache = new Map<string, { kdy: number; data: unknown }>();
/** Rozběhnutá načtení: stejný klíč se nečte dvakrát souběžně (dvojí připojení, rychlé přepínání tam a zpět). */
const bezi = new Map<string, Promise<unknown>>();

function jednou<T>(klic: string, nacti: () => Promise<T>): Promise<T> {
  const p = bezi.get(klic);
  if (p) return p as Promise<T>;
  const novy = nacti().finally(() => bezi.delete(klic));
  bezi.set(klic, novy);
  return novy;
}

export function useKontext(data: AdminData): Kontext {
  const { session } = useAuth();
  const majitelId = session?.user?.id ?? null;
  return useMemo(() => {
    const naroky = new Map<string, Set<string>>();
    // Platnost nároků k okamžiku načtení dat (ne „teď“ při každém vykreslení).
    const ted = data.nacteno?.getTime() ?? 0;
    for (const n of data.naroky) {
      if (!n.active || (n.valid_until && new Date(n.valid_until).getTime() < ted)) continue;
      const s = naroky.get(n.service_id) ?? new Set<string>();
      s.add(n.module);
      naroky.set(n.service_id, s);
    }
    return { naroky, pobocek: new Map(Object.entries(data.pobocek ?? {})), majitelId };
  }, [data.naroky, data.pobocek, data.nacteno, majitelId]);
}

type Stav<T> = { klic: string; data: T | null; chyba: string | null; nacitam: boolean };

function useNacteni<T>(klic: string | null, nacti: () => Promise<T>): Stav<T> & { obnov: () => void } {
  const [stav, setStav] = useState<Stav<T>>({ klic: "", data: null, chyba: null, nacitam: false });
  const [verze, setVerze] = useState(0);
  useEffect(() => {
    if (!klic) return;
    let zije = true;
    const c = cache.get(klic);
    if (c && Date.now() - c.kdy < PLATNOST_MS && verze === 0) {
      queueMicrotask(() => { if (zije) setStav({ klic, data: c.data as T, chyba: null, nacitam: false }); });
      return () => { zije = false; };
    }
    queueMicrotask(() => { if (zije) setStav((s) => ({ klic, data: s.klic === klic ? s.data : null, chyba: null, nacitam: true })); });
    jednou(klic, nacti).then(
      (d) => { cache.set(klic, { kdy: Date.now(), data: d }); if (zije) setStav({ klic, data: d, chyba: null, nacitam: false }); },
      (e: unknown) => { if (zije) setStav({ klic, data: null, chyba: e instanceof Error ? e.message : "Načtení selhalo", nacitam: false }); },
    );
    return () => { zije = false; };
    // nacti se mění s každým renderem; klíč nese vše podstatné.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [klic, verze]);
  const obnov = useCallback(() => { if (klic) { cache.delete(klic); bezi.delete(klic); } setVerze((v) => v + 1); }, [klic]);
  const aktualni = stav.klic === klic ? stav : { klic: klic ?? "", data: null, chyba: null, nacitam: !!klic };
  return { ...aktualni, obnov };
}

export function useAnalytikaServisu(id: string, obdobi: Obdobi, k: Kontext, pripraveno: boolean) {
  return useNacteni<AnalytikaServisu>(pripraveno ? `servis:${id}:${obdobi}` : null, async () => (await zdrojAnalytiky()).servis(id, obdobi, k));
}

export function useAdopce(obdobi: Obdobi, servisIds: string[], k: Kontext, pripraveno: boolean) {
  return useNacteni<AdopceVsech>(pripraveno ? `adopce:${obdobi}:${servisIds.join(",")}` : null, async () => (await zdrojAnalytiky()).adopce(obdobi, servisIds, k));
}

export function useOnboardingVsech(pripraveno: boolean) {
  return useNacteni<OnboardingVsech>(pripraveno ? "onboarding" : null, async () => (await zdrojAnalytiky()).onboarding());
}

/**
 * Jobi Live: načte se při otevření a pak každou minutu – jen když je
 * obrazovka otevřená a karta prohlížeče viditelná. Žádné realtime kanály.
 */
export function useLive(hodin: number) {
  const [stav, setStav] = useState<{ hodin: number; data: LiveVysledek | null; chyba: string | null; nacitam: boolean }>({ hodin, data: null, chyba: null, nacitam: true });
  const [tik, setTik] = useState(0);
  useEffect(() => {
    let zije = true;
    queueMicrotask(() => { if (zije) setStav((s) => ({ ...s, hodin, nacitam: true, data: s.hodin === hodin ? s.data : null })); });
    zdrojAnalytiky().then((z) => z.live(hodin)).then(
      (d) => { if (zije) setStav({ hodin, data: d, chyba: null, nacitam: false }); },
      (e: unknown) => { if (zije) setStav({ hodin, data: null, chyba: e instanceof Error ? e.message : "Načtení selhalo", nacitam: false }); },
    );
    return () => { zije = false; };
  }, [hodin, tik]);
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === "visible") setTik((x) => x + 1); }, 60_000);
    return () => window.clearInterval(t);
  }, []);
  return { ...stav, obnov: () => setTik((x) => x + 1) };
}
