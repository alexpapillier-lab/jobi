/**
 * Ekonomika → zdroje příjmů za posledních 12 měsíců, každý zdroj zvlášť
 * a se svým základem (nic se nesčítá dohromady):
 *  - faktury Jobi po položkách (předplatné/doplatek, jednorázové, opravy) – akruálně podle data vystavení;
 *  - měsíční platby zapsané bez faktury (evidence) – podle data zápisu, bez zrcadlových řádků faktur;
 *  - jednorázové služby čekající na fakturu – ještě ne příjem;
 *  - provize ze zakázek servisů – peníze servis → majitel aplikace, vedené mimo tržby Jobi.
 * Interní a testovací servisy se do tržeb Jobi nepočítají; provize se ukazují vždy (směr je jiný).
 */
import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { jeDemo } from "../demoRezim";
import type { AdminData } from "../data";

export type ZdrojePrijmu = {
  od: string;
  faktury: { predplatne: number; jednorazove: number; opravy: number; pocetFaktur: number };
  evidence: { castka: number; pocet: number };
  cekaNaFakturu: { castka: number; pocet: number };
  provize: { vzniklo: number; vyplaceno: number; vyuctovani: number; zInternich: number; servisu: number };
};

type R = Record<string, unknown>;
type Dotaz = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

export function spocitejZdroje(od: string, interni: ReadonlySet<string>, polozky: R[], platby: R[], jednorazove: R[], provize: R[]): ZdrojePrijmu {
  const z: ZdrojePrijmu = { od, faktury: { predplatne: 0, jednorazove: 0, opravy: 0, pocetFaktur: 0 }, evidence: { castka: 0, pocet: 0 }, cekaNaFakturu: { castka: 0, pocet: 0 }, provize: { vzniklo: 0, vyplaceno: 0, vyuctovani: 0, zInternich: 0, servisu: 0 } };
  const faktury = new Set<string>();
  for (const p of polozky) {
    const f = p.jobi_faktury as R | null;
    if (!f || f.stav === "stornovana" || interni.has(f.service_id as string)) continue;
    faktury.add(p.faktura_id as string);
    const c = Number(p.castka);
    if (p.druh === "jednorazova") z.faktury.jednorazove += c;
    else if (p.druh === "oprava") z.faktury.opravy += c;
    else z.faktury.predplatne += c;
  }
  z.faktury.pocetFaktur = faktury.size;
  for (const p of platby) {
    if (interni.has(p.service_id as string) || String(p.poznamka ?? "").startsWith("Faktura ")) continue;
    z.evidence.castka += Number(p.castka); z.evidence.pocet++;
  }
  for (const j of jednorazove) {
    if (interni.has(j.service_id as string)) continue;
    z.cekaNaFakturu.castka += Number(j.mnozstvi) * Number(j.cena_jednotkova); z.cekaNaFakturu.pocet++;
  }
  const servisy = new Set<string>();
  for (const v of provize) {
    const c = Number(v.soucet_provize);
    z.provize.vzniklo += c; z.provize.vyuctovani++;
    if (v.vyplaceno_at) z.provize.vyplaceno += c;
    if (interni.has(v.service_id as string)) z.provize.zInternich += c;
    servisy.add(v.service_id as string);
  }
  z.provize.servisu = servisy.size;
  return z;
}

export async function nactiZdroje(d: AdminData, ted: Date): Promise<ZdrojePrijmu> {
  const odD = new Date(ted.getFullYear(), ted.getMonth() - 11, 1);
  const od = `${odD.getFullYear()}-${String(odD.getMonth() + 1).padStart(2, "0")}-01`;
  const interni = new Set((d.fakturace ?? []).filter((f) => f.rezim === "interni" || f.rezim === "testovaci").map((f) => f.serviceId));
  if (jeDemo()) {
    const platici = d.platby.filter((p) => p.aktivni && !interni.has(p.serviceId));
    return spocitejZdroje(od, interni, platici.map((p) => ({ druh: "predplatne", castka: p.cenaMesicne * 12, faktura_id: p.serviceId, jobi_faktury: { stav: "zaplacena", service_id: p.serviceId } })), [], [], []);
  }
  const sb = supabase as unknown as Dotaz | null;
  if (!sb) throw new Error("Supabase není nastavený.");
  const cti = async (q: PromiseLike<{ data: R[] | null; error: { message: string } | null }>, nazev: string) => {
    const { data, error } = await q;
    if (error) throw new Error(`${nazev}: ${error.message}`);
    return data ?? [];
  };
  const [polozky, platby, jednorazove, provize] = await Promise.all([
    cti(sb.from("jobi_faktury_polozky").select("faktura_id, druh, castka, jobi_faktury!inner(vystaveno, stav, service_id)").gte("jobi_faktury.vystaveno", od).limit(50000), "Položky faktur"),
    cti(sb.from("platby").select("service_id, castka, poznamka, zaplaceno_at").gte("zaplaceno_at", od).limit(50000), "Platby"),
    cti(sb.from("jobi_jednorazove").select("service_id, mnozstvi, cena_jednotkova").eq("stav", "ceka").limit(5000), "Jednorázové služby"),
    cti(sb.from("provize_vyuctovani").select("service_id, soucet_provize, created_at, vyplaceno_at").gte("created_at", od).limit(5000), "Provize"),
  ]);
  return spocitejZdroje(od, interni, polozky, platby, jednorazove, provize);
}

export function useZdrojePrijmu(d: AdminData) {
  const [stav, setStav] = useState<{ klic: number; data: ZdrojePrijmu | null; chyba: string | null }>({ klic: 0, data: null, chyba: null });
  const klic = d.nacteno?.getTime() ?? 0;
  useEffect(() => {
    if (!d.nacteno) return;
    let zruseno = false;
    nactiZdroje(d, d.nacteno).then(
      (data) => { if (!zruseno) setStav({ klic, data, chyba: null }); },
      (e: unknown) => { if (!zruseno) setStav({ klic, data: null, chyba: e instanceof Error ? e.message : String(e) }); },
    );
    return () => { zruseno = true; };
  }, [d, klic]);
  return stav.klic === klic ? stav : { klic, data: null, chyba: null };
}
