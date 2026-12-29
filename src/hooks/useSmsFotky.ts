import { useCallback, useEffect, useRef, useState } from "react";
import { nactiSmsFotky, PLATNOST_S, type SmsFotka } from "../lib/smsFotky";

const ZADNE = new Map<string, SmsFotka[]>();

/**
 * Fotky otevřené SMS konverzace. `obnovFotky` volá chat po změně zprávy a po
 * výpadku; shluk změn (označení přečtených) je jeden dotaz.
 */
export function useSmsFotky(conversationId: string | null) {
  const [stav, setStav] = useState<{ konverzace: string; fotky: Map<string, SmsFotka[]> } | null>(null);
  const casovac = useRef<ReturnType<typeof setTimeout> | null>(null);
  const konverzaceRef = useRef(conversationId);

  const nacti = useCallback(async (id: string) => {
    const fotky = await nactiSmsFotky(id);
    if (fotky && konverzaceRef.current === id) setStav({ konverzace: id, fotky });
  }, []);

  const obnovFotky = useCallback(() => {
    if (casovac.current) clearTimeout(casovac.current);
    casovac.current = setTimeout(() => { if (konverzaceRef.current) void nacti(konverzaceRef.current); }, 400);
  }, [nacti]);

  useEffect(() => {
    konverzaceRef.current = conversationId;
    if (!conversationId) return;
    void nacti(conversationId);
    // Podepsaný odkaz platí hodinu, chat bývá otevřený déle.
    const obnova = setInterval(() => void nacti(conversationId), (PLATNOST_S * 1000) / 4);
    return () => {
      clearInterval(obnova);
      if (casovac.current) clearTimeout(casovac.current);
    };
  }, [conversationId, nacti]);

  return { fotky: stav && stav.konverzace === conversationId ? stav.fotky : ZADNE, obnovFotky };
}
