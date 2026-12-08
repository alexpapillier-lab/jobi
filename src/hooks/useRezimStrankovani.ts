import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { odebirejZmeny } from "../lib/zivyOdber";
import { rezimZRadku, type RezimStrankovani } from "../pages/Orders/serverovySeznam";

/**
 * Režim seznamu zakázek servisu (tabulka serverove_strankovani).
 *
 * Nastavuje ho jen majitel aplikace v Owner panelu – databáze zápis nikomu
 * jinému nepustí. Výchozí (žádný řádek, chyba čtení) = „vypnuto“, seznam jako
 * dřív. Změna se projeví hned (realtime, po výpadku spojení se dočte znovu).
 */
export function useRezimStrankovani(serviceId: string | null): RezimStrankovani | null {
  /* null = ještě nevím: seznam načte první dávku, ale celý až podle režimu,
     jinak by se v zapnutém režimu na pomalém spojení stáhl celý zbytečně. */
  const [rezim, setRezim] = useState<RezimStrankovani | null>(null);
  useEffect(() => {
    setRezim(serviceId && supabase ? null : "vypnuto");
    if (!serviceId || !supabase) return;
    const klient = supabase;
    let zruseno = false;
    const nacti = async () => {
      try {
        const { data, error } = await (klient.from("serverove_strankovani") as any)
          .select("rezim")
          .eq("service_id", serviceId)
          .maybeSingle();
        // Chyba (např. starší databáze bez tabulky) = bezpečná cesta: vypnuto.
        if (!zruseno) setRezim(error ? "vypnuto" : rezimZRadku(data));
      } catch {
        if (!zruseno) setRezim("vypnuto");
      }
    };
    void nacti();
    const odhlasit = odebirejZmeny(
      `serverove_strankovani:${serviceId}`,
      (kanal) =>
        kanal.on(
          "postgres_changes",
          { event: "*", schema: "public", table: "serverove_strankovani", filter: `service_id=eq.${serviceId}` },
          () => void nacti(),
        ),
      () => void nacti(),
    );
    return () => {
      zruseno = true;
      odhlasit();
    };
  }, [serviceId]);
  return rezim;
}
