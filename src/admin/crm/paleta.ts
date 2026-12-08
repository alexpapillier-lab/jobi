/**
 * Rozšíření ⌘K palety o CRM: zájemci, otevřené úkoly, faktury podle čísla,
 * oblíbené servisy a časté akce. Bez dotazu jen oblíbené a akce (paleta zůstane krátká).
 */
import { useEffect, useMemo, useState } from "react";
import { bezDiakritiky } from "../prehled";
import type { Cesta } from "../smerovani";
import { NAZEV_FAZE, jeHotovy } from "./model";
import { hledejFaktury, useCrm } from "./data";
import { useOblibene } from "../servis/oblibene";

export type PolozkaPalety = { klic: string; nazev: string; druh: string; cil: Cesta };

const AKCE: PolozkaPalety[] = [
  { klic: "akce:zajemce", nazev: "Nový zájemce", druh: "Akce", cil: { sekce: "obchod", cast: "zajemci", parametry: { novy: "1" } } },
  { klic: "akce:ukol", nazev: "Nový úkol", druh: "Akce", cil: { sekce: "obchod", cast: "ukoly", parametry: { novy: "1" } } },
  { klic: "akce:po-terminu", nazev: "Zájemci po termínu dalšího kroku", druh: "Akce", cil: { sekce: "obchod", cast: "zajemci", parametry: { termin: "po", zobrazeni: "tabulka" } } },
  { klic: "akce:audit", nazev: "Audit změn CRM", druh: "Akce", cil: { sekce: "obchod", cast: "audit" } },
];

export function usePolozkyCrm(dotaz: string, servisy: readonly { id: string; nazev: string }[]): { pred: PolozkaPalety[]; po: PolozkaPalety[] } {
  const crm = useCrm();
  const { oblibene } = useOblibene();
  const d = bezDiakritiky(dotaz);
  const [faktury, setFaktury] = useState<{ dotaz: string; seznam: Awaited<ReturnType<typeof hledejFaktury>> }>({ dotaz: "", seznam: [] });

  useEffect(() => {
    if (!/\d{3,}/.test(dotaz)) return;
    let zije = true;
    const t = window.setTimeout(() => { void hledejFaktury(dotaz).then((seznam) => { if (zije) setFaktury({ dotaz, seznam }); }); }, 180);
    return () => { zije = false; window.clearTimeout(t); };
  }, [dotaz]);

  return useMemo(() => {
    const nazvy = new Map(servisy.map((s) => [s.id, s.nazev]));
    const pred: PolozkaPalety[] = [];
    if (!d) {
      for (const id of [...oblibene].reverse().slice(0, 5)) {
        const nazev = nazvy.get(id);
        if (nazev) pred.push({ klic: `oblibeny:${id}`, nazev, druh: "Oblíbený", cil: { sekce: "servisy", servis: id } });
      }
      return { pred, po: AKCE };
    }
    for (const z of crm.zajemci) {
      if (pred.length >= 6) break;
      if (bezDiakritiky(`${z.nazev} ${z.ico ?? ""} ${z.mesto ?? ""}`).includes(d)) pred.push({ klic: `zajemce:${z.id}`, nazev: z.nazev, druh: `Zájemce · ${NAZEV_FAZE[z.faze]}`, cil: { sekce: "obchod", cast: "zajemci", parametry: { z: z.id, faze: "vse" } } });
    }
    let ukolu = 0;
    for (const u of crm.ukoly) {
      if (ukolu >= 5 || jeHotovy(u)) continue;
      if (bezDiakritiky(u.nazev).includes(d)) { ukolu += 1; pred.push({ klic: `ukol:${u.id}`, nazev: u.nazev, druh: "Úkol", cil: { sekce: "obchod", cast: "ukoly", parametry: { ukol: u.id } } }); }
    }
    if (faktury.dotaz === dotaz) {
      for (const f of faktury.seznam) pred.push({ klic: `faktura:${f.id}`, nazev: `Faktura ${f.cislo}${f.serviceId && nazvy.get(f.serviceId) ? ` – ${nazvy.get(f.serviceId)}` : ""}`, druh: "Faktura", cil: { sekce: "penize", cast: "faktury", parametry: { q: f.cislo, ...(f.vystaveno ? { rok: f.vystaveno.slice(0, 4) } : {}) } } });
    }
    return { pred, po: AKCE.filter((a) => bezDiakritiky(a.nazev).includes(d)) };
  }, [d, dotaz, crm.zajemci, crm.ukoly, faktury, oblibene, servisy]);
}
