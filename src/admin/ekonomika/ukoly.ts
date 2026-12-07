/**
 * Úkoly Ekonomiky pro centrum K vyřízení: překročené měsíční limity kategorií
 * a očekávané platby z pravidelných nákladů čekající na potvrzení. Jen upozornění –
 * nic se neplatí ani nemění. Lehké čtení (náklady aktuálního měsíce + otevřené).
 */
import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { jeDemo } from "../demoRezim";
import type { AdminData } from "../data";
import type { Ukol } from "../prehled";
import { kc } from "../format";
import { czk, mesicZIso, prekroceniRozpoctu, type Kategorie, type Naklad } from "./model";
import { nakladZRadku } from "./data";
import { demoEkonomika } from "./demo";

type R = Record<string, unknown>;
type Dotaz = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

export function ukolyNakladu(kategorie: readonly Kategorie[], naklady: readonly Naklad[], ted: Date): Ukol[] {
  const tento = `${ted.getFullYear()}-${String(ted.getMonth() + 1).padStart(2, "0")}`;
  const out: Ukol[] = [];
  for (const p of prekroceniRozpoctu(kategorie, naklady, tento)) {
    out.push({ klic: `limit:${p.kategorie.id}`, ton: "pozor", druh: "Náklad", skupina: "naklady", castka: p.skutecnost - p.limit, text: `${p.kategorie.nazev}: překročen měsíční limit`, detail: `${kc(p.skutecnost)} z ${kc(p.limit)} (doložené + očekávané)`, stari: null, servis: null, akce: "Náklady", cil: { sekce: "penize", cast: "ekonomika", parametry: { z: "naklady", kat: p.kategorie.id } } });
  }
  const ceka = naklady.filter((n) => n.stav === "ocekavany" && mesicZIso(n.obdobiOd) <= tento);
  if (ceka.length) {
    const castka = ceka.reduce((s, n) => s + (czk(n) ?? 0), 0);
    const starsi = ceka.some((n) => mesicZIso(n.obdobiOd) < tento);
    out.push({ klic: "naklady:potvrdit", ton: starsi ? "pozor" : "klid", druh: "Náklad", skupina: "naklady", castka: castka || null, text: `${ceka.length} ${ceka.length === 1 ? "očekávaná platba čeká" : ceka.length < 5 ? "očekávané platby čekají" : "očekávaných plateb čeká"} na potvrzení`, detail: ceka.slice(0, 3).map((n) => n.nazev).join(", ") + (ceka.length > 3 ? "…" : ""), stari: null, servis: null, akce: "Potvrdit", cil: { sekce: "penize", cast: "ekonomika", parametry: { z: "naklady", f: "potvrdit" } } });
  }
  return out;
}

export function useUkolyEkonomiky(d: AdminData): Ukol[] {
  const [ukoly, setUkoly] = useState<Ukol[]>([]);
  const klic = d.nacteno?.getTime() ?? 0;
  useEffect(() => {
    if (!d.nacteno) return;
    let zruseno = false;
    const ted = d.nacteno;
    (async () => {
      if (jeDemo()) { const e = demoEkonomika(d); return ukolyNakladu(e.kategorie, e.naklady, ted); }
      const sb = supabase as unknown as Dotaz | null;
      if (!sb) return [];
      const od = `${ted.getFullYear()}-${String(ted.getMonth() + 1).padStart(2, "0")}-01`;
      const [k, n] = await Promise.all([
        sb.from("naklady_kategorie").select("id, kod, nazev, poradi, rozpocet_mesicne_czk, aktivni"),
        sb.from("naklady").select("*").or(`obdobi_do.gte.${od},stav.eq.ocekavany`).neq("stav", "storno").limit(5000),
      ]);
      if (k.error || n.error) return []; // nenasazená migrace nebo chyba: centrum úkolů nesmí spadnout
      const kat = ((k.data ?? []) as R[]).map((r) => ({ id: r.id as string, kod: (r.kod as string | null) ?? null, nazev: r.nazev as string, poradi: Number(r.poradi), rozpocet: r.rozpocet_mesicne_czk === null ? null : Number(r.rozpocet_mesicne_czk), aktivni: !!r.aktivni }));
      return ukolyNakladu(kat, ((n.data ?? []) as R[]).map(nakladZRadku), ted);
    })().then((u) => { if (!zruseno) setUkoly(u); }, () => { if (!zruseno) setUkoly([]); });
    return () => { zruseno = true; };
  }, [klic]); // eslint-disable-line react-hooks/exhaustive-deps
  return ukoly;
}
