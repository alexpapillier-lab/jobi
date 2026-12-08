/**
 * Faktury Jobi → servisům (předplatné, doplatky, jednorázové, opravné doklady)
 * s navázanými přijatými platbami. Jen čtení; vystavení, odeslání, storno
 * a dobropis zůstávají v panelu Správa faktur (FakturyJobiPanel).
 *
 * Stav pro přehled odvozuje z uložených částek: uhrazeno ≥ částka = zaplacená,
 * po splatnosti dřív než částečně (dluh je důležitější než to, že něco přišlo).
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { jeDemo } from "../demoRezim";
import type { AdminData } from "../data";
import type { Mesic } from "./model";

const dnesIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export type PlatbaFaktury = { id: string; prijato: string; castka: number; zdroj: string };
export type FakturaPrehled = {
  id: string; cislo: string; serviceId: string | null; druh: string; obdobi: Mesic; mesicu: number;
  castka: number; uhrazeno: number; vystaveno: string; splatnost: string; stav: string; zaplaceno: string | null;
  odeslano: string | null; opravuje: string | null; platby: PlatbaFaktury[];
};
export type StavFakturyPrehled = "zaplacena" | "castecne" | "po_splatnosti" | "ceka" | "stornovana" | "opravna";
export const POPIS_STAVU: Record<StavFakturyPrehled, string> = {
  zaplacena: "Zaplacená", castecne: "Částečně uhrazená", po_splatnosti: "Po splatnosti", ceka: "Čeká na splatnost", stornovana: "Stornovaná", opravna: "Opravný doklad",
};
export const POHLEDY_FAKTUR = [
  { id: "vse", nazev: "Všechny" }, { id: "neuhrazene", nazev: "Neuhrazené" }, { id: "po_splatnosti", nazev: "Po splatnosti" },
  { id: "castecne", nazev: "Částečně" }, { id: "zaplacena", nazev: "Zaplacené" }, { id: "stornovana", nazev: "Stornované" },
] as const;
export type PohledFaktur = (typeof POHLEDY_FAKTUR)[number]["id"];

export function stavFakturyPrehled(f: Pick<FakturaPrehled, "stav" | "druh" | "castka" | "uhrazeno" | "splatnost">, dnes: Date): StavFakturyPrehled {
  if (f.stav === "stornovana") return "stornovana";
  if (f.druh === "opravna" || f.castka <= 0) return "opravna";
  if (f.uhrazeno >= f.castka || f.stav === "zaplacena") return "zaplacena";
  if (f.splatnost < dnesIso(dnes)) return "po_splatnosti";
  return f.uhrazeno > 0 ? "castecne" : "ceka";
}

export function odpovidaPohleduFaktur(s: StavFakturyPrehled, p: PohledFaktur): boolean {
  if (p === "vse") return true;
  if (p === "neuhrazene") return s === "po_splatnosti" || s === "castecne" || s === "ceka";
  return s === p;
}

/** Souhrn za seznam: vystaveno (bez storen a opravných), uhrazeno, zbývá, po splatnosti. */
export function souhrnFaktur(f: readonly FakturaPrehled[], dnes: Date) {
  let vystaveno = 0, uhrazeno = 0, zbyva = 0, poSplatnosti = 0, poSplatnostiPocet = 0, opravy = 0;
  for (const x of f) {
    const s = stavFakturyPrehled(x, dnes);
    if (s === "stornovana") continue;
    if (s === "opravna") { opravy += x.castka; continue; }
    vystaveno += x.castka; uhrazeno += Math.min(x.uhrazeno, x.castka);
    const z = Math.max(0, x.castka - x.uhrazeno);
    zbyva += z;
    if (s === "po_splatnosti") { poSplatnosti += z; poSplatnostiPocet++; }
  }
  return { vystaveno, uhrazeno, zbyva, poSplatnosti, poSplatnostiPocet, opravy };
}

type R = Record<string, unknown>;
type Dotaz = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Faktury vystavené v roce `rok` + jejich platby (3 dotazy). */
export async function nactiFaktury(d: AdminData, rok: number): Promise<FakturaPrehled[]> {
  if (jeDemo()) return demoFaktury(d, rok);
  const sb = supabase as unknown as Dotaz | null;
  if (!sb) throw new Error("Supabase není nastavený.");
  const cti = async (q: PromiseLike<{ data: R[] | null; error: { message: string } | null }>, nazev: string) => {
    const { data, error } = await q;
    if (error) throw new Error(`${nazev}: ${error.message}`);
    return data ?? [];
  };
  const fakt = await cti(sb.from("jobi_faktury").select("id, cislo, service_id, druh, obdobi, mesicu, castka, uhrazeno, vystaveno, splatnost, stav, zaplaceno, odeslano_at, opravuje_id")
    .gte("vystaveno", `${rok}-01-01`).lte("vystaveno", `${rok}-12-31`).order("vystaveno", { ascending: false }).limit(20000), "Faktury");
  const ids = fakt.map((f) => f.id as string);
  const alok = ids.length ? await cti(sb.from("jobi_platby_alokace").select("platba_id, faktura_id, castka, zruseno_at").in("faktura_id", ids).is("zruseno_at", null).limit(50000), "Alokace plateb") : [];
  const platbaIds = [...new Set(alok.map((a) => a.platba_id as string))];
  const prij = platbaIds.length ? await cti(sb.from("jobi_platby_prijate").select("id, prijato, zdroj, stav").in("id", platbaIds).limit(50000), "Přijaté platby") : [];
  const platbaPodleId = new Map(prij.filter((p) => p.stav !== "zrusena" && p.stav !== "vracena").map((p) => [p.id as string, p]));
  const platbyFaktury = new Map<string, PlatbaFaktury[]>();
  for (const a of alok) {
    const p = platbaPodleId.get(a.platba_id as string);
    if (!p) continue;
    const k = a.faktura_id as string;
    platbyFaktury.set(k, [...(platbyFaktury.get(k) ?? []), { id: p.id as string, prijato: p.prijato as string, castka: Number(a.castka), zdroj: p.zdroj as string }]);
  }
  return fakt.map((f) => ({
    id: f.id as string, cislo: f.cislo as string, serviceId: (f.service_id as string | null) ?? null, druh: f.druh as string, obdobi: String(f.obdobi ?? "").slice(0, 7),
    mesicu: Number(f.mesicu ?? 1), castka: Number(f.castka), uhrazeno: Number(f.uhrazeno ?? 0), vystaveno: f.vystaveno as string, splatnost: f.splatnost as string,
    stav: f.stav as string, zaplaceno: (f.zaplaceno as string | null) ?? null, odeslano: (f.odeslano_at as string | null) ?? null, opravuje: (f.opravuje_id as string | null) ?? null,
    platby: (platbyFaktury.get(f.id as string) ?? []).sort((x, y) => (x.prijato < y.prijato ? -1 : 1)),
  }));
}

/** Ukázková data: deterministická podle id servisu, jen pro ukázkový režim. */
function demoFaktury(d: AdminData, rok: number): FakturaPrehled[] {
  const out: FakturaPrehled[] = [];
  const dnes = d.nacteno ?? new Date();
  const posledni = rok === dnes.getFullYear() ? dnes.getMonth() + 1 : 12;
  let i = 0;
  for (const n of d.platby.filter((p) => p.aktivni && p.cenaMesicne > 0).slice(0, 60)) {
    const h = parseInt(n.serviceId.slice(-3), 16);
    for (let m = 1; m <= posledni; m++) {
      i++;
      const obdobi = `${rok}-${String(m).padStart(2, "0")}`;
      const splatnost = `${obdobi}-${String(Math.min(28, n.denPlatby || 15)).padStart(2, "0")}`;
      const cerstva = m >= posledni - 1;
      const druh = (h + m) % 97 === 0 ? "jednorazova" : "predplatne";
      const castka = druh === "jednorazova" ? 2500 : n.cenaMesicne;
      const chybi = cerstva && (h + m) % 5 === 0 ? castka : (h + m) % 31 === 0 ? castka / 2 : 0;
      const uhrazeno = castka - chybi;
      out.push({
        id: `demo-f-${i}`, cislo: `${rok}${String(i).padStart(4, "0")}`, serviceId: n.serviceId, druh, obdobi, mesicu: 1, castka, uhrazeno,
        vystaveno: `${obdobi}-01`, splatnost, stav: (h + m) % 89 === 0 ? "stornovana" : uhrazeno >= castka ? "zaplacena" : "odeslana", zaplaceno: uhrazeno >= castka ? splatnost : null,
        odeslano: `${obdobi}-01T08:00:00Z`, opravuje: null,
        platby: uhrazeno > 0 ? [{ id: `demo-p-${i}`, prijato: splatnost, castka: uhrazeno, zdroj: "rucne" }] : [],
      });
    }
  }
  return out.sort((a, b) => (a.vystaveno < b.vystaveno ? 1 : -1));
}

export function useFaktury(d: AdminData, rok: number) {
  const [stav, setStav] = useState<{ klic: string; data: FakturaPrehled[] | null; chyba: string | null }>({ klic: "", data: null, chyba: null });
  const [verze, setVerze] = useState(0);
  const klic = `${rok}:${verze}:${d.nacteno?.getTime() ?? 0}`;
  useEffect(() => {
    if (!d.nacteno) return;
    let zruseno = false;
    nactiFaktury(d, rok).then(
      (data) => { if (!zruseno) setStav({ klic, data, chyba: null }); },
      (e: unknown) => { if (!zruseno) setStav({ klic, data: null, chyba: e instanceof Error ? e.message : String(e) }); },
    );
    return () => { zruseno = true; };
  }, [d, rok, klic]);
  const obnov = useCallback(() => setVerze((v) => v + 1), []);
  const aktualni = stav.klic === klic;
  return { data: aktualni ? stav.data : null, chyba: aktualni ? stav.chyba : null, nacitam: !aktualni, obnov };
}
