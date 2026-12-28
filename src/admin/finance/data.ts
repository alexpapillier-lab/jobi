/**
 * Načtení podkladů finančního centra (jen čtení, RLS „jen majitel Jobi“).
 * 6 požadavků bez ohledu na počet servisů; v ukázkovém režimu generovaná data.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import type { AdminData } from "../data";
import { jeDemo } from "../demoRezim";
import { mesicZData, posunMesic, type Faktura, type NastaveniPlatby, type Vstup } from "./model";

type R = Record<string, unknown>;
type Dotaz = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Od kterého měsíce načítat: leden zvoleného roku, ale aspoň 12 měsíců zpět (pohledávky). */
export const odMesice = (rok: number, dnes: Date) => {
  const a = `${rok}-01`, b = posunMesic(mesicZData(dnes), -12);
  return a < b ? a : b;
};

function nastaveniZDat(d: AdminData, radky: R[]): NastaveniPlatby[] {
  const navic = new Map(radky.map((r) => [r.service_id as string, r]));
  const rezim = new Map((d.fakturace ?? []).map((f) => [f.serviceId, f.rezim ?? null]));
  return d.platby.map((p) => {
    const x = navic.get(p.serviceId);
    return {
      serviceId: p.serviceId, nazev: p.nazev, aktivniServis: p.aktivniServis, cenaMesicne: p.cenaMesicne, denPlatby: p.denPlatby, aktivni: p.aktivni,
      rezim: (x?.rezim as string | null | undefined) ?? rezim.get(p.serviceId) ?? null,
      objednanoAt: (x?.objednano_at as string | null | undefined) ?? null,
      zrusenoK: (x?.zruseno_k as string | null | undefined) ?? null,
    };
  });
}

export async function nactiFinance(d: AdminData, od: string): Promise<Vstup> {
  if (jeDemo()) return demoFinance(d, od);
  const sb = supabase as unknown as Dotaz | null;
  if (!sb) throw new Error("Supabase není nastavený.");
  const odDatum = `${od}-01`;
  const cti = async (q: PromiseLike<{ data: R[] | null; error: { message: string } | null }>, nazev: string) => {
    const { data, error } = await q;
    if (error) throw new Error(`${nazev}: ${error.message}`);
    return data ?? [];
  };
  const [nast, platby, nahl, fakt, prij, kred, cas] = await Promise.all([
    cti(sb.from("platby_nastaveni").select("service_id, rezim, objednano_at, zruseno_k"), "Nastavení plateb"),
    cti(sb.from("platby").select("service_id, obdobi, castka, zaplaceno_at, poznamka").gte("obdobi", od).limit(20000), "Platby"),
    cti(sb.from("platby_nahlaseni").select("service_id, obdobi, nahlaseno_at, castka").gte("obdobi", od).limit(20000), "Nahlášené platby"),
    cti(sb.from("jobi_faktury").select("id, cislo, service_id, druh, obdobi, mesicu, castka, uhrazeno, splatnost, stav, zaplaceno").or(`obdobi.gte.${od},splatnost.gte.${odDatum}`).limit(20000), "Faktury"),
    cti(sb.from("jobi_platby_prijate").select("id, service_id, prijato, castka, stav, zdroj").gte("prijato", odDatum).limit(20000), "Přijaté platby"),
    cti(sb.from("jobi_kredity").select("service_id, castka").limit(50000), "Kredity"),
    // Části ručních plateb: tabulka existuje až po migraci 20261220110000 – do té doby prázdné, ne chyba.
    (async () => {
      const { data, error } = await sb.from("platby_casti").select("id, service_id, obdobi, castka, prijato, poznamka, uzavreno_platba_id").is("zruseno_at", null).gte("obdobi", od).limit(20000);
      if (error) { if (/PGRST205|42P01|does not exist|schema cache/i.test(`${(error as { code?: string }).code ?? ""} ${error.message}`)) return null; throw new Error(`Části plateb: ${error.message}`); }
      return (data ?? []) as R[];
    })(),
  ]);
  const kredity: Record<string, number> = {};
  for (const k of kred) kredity[k.service_id as string] = (kredity[k.service_id as string] ?? 0) + Number(k.castka);
  return {
    nastaveni: nastaveniZDat(d, nast),
    platby: platby.map((p) => ({ serviceId: p.service_id as string, obdobi: p.obdobi as string, castka: Number(p.castka), zaplacenoAt: p.zaplaceno_at as string, poznamka: (p.poznamka as string | null) ?? null })),
    nahlaseni: nahl.map((p) => ({ serviceId: p.service_id as string, obdobi: p.obdobi as string, nahlasenoAt: p.nahlaseno_at as string, castka: p.castka === null || p.castka === undefined ? null : Number(p.castka) })),
    faktury: fakt.map((f) => ({ id: f.id as string, cislo: f.cislo as string, serviceId: (f.service_id as string | null) ?? null, druh: f.druh as string, obdobi: f.obdobi as string, mesicu: Number(f.mesicu ?? 1), castka: Number(f.castka), uhrazeno: Number(f.uhrazeno ?? 0), splatnost: f.splatnost as string, stav: f.stav as string, zaplaceno: (f.zaplaceno as string | null) ?? null }) satisfies Faktura),
    prijate: prij.map((p) => ({ id: p.id as string, serviceId: (p.service_id as string | null) ?? null, prijato: p.prijato as string, castka: Number(p.castka), stav: p.stav as string, zdroj: p.zdroj as string })),
    kredity,
    ...(cas ? { casti: cas.map((c) => ({ id: c.id as string, serviceId: c.service_id as string, obdobi: c.obdobi as string, castka: Number(c.castka), prijato: c.prijato as string, poznamka: (c.poznamka as string | null) ?? null, uzavreno: c.uzavreno_platba_id != null })) } : {}),
  };
}

/** Ukázková finanční data ze stejných ukázkových servisů jako zbytek Owneru. */
function demoFinance(d: AdminData, od: string): Vstup {
  const dnes = d.nacteno ?? new Date();
  const tento = mesicZData(dnes);
  let seed = 17;
  const r = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const v: Vstup = { nastaveni: nastaveniZDat(d, []), platby: [], nahlaseni: [], faktury: [], prijate: [], kredity: {} };
  v.nastaveni.forEach((n, i) => {
    if (!n.aktivni || n.cenaMesicne <= 0) return;
    n.objednanoAt = `${posunMesic(tento, -(3 + (i % 20)))}-05T10:00:00Z`;
    const fakturou = i % 7 === 3;
    for (let m = od; m < tento; m = posunMesic(m, 1)) {
      if (`${m}-28` < n.objednanoAt.slice(0, 10)) continue;
      const pozde = r() < 0.18;
      const chybi = r() < (i % 23 === 1 ? 0.45 : 0.008);
      if (chybi) continue;
      const [y, mm] = m.split("-").map(Number);
      const kdy = new Date(y, mm - 1, n.denPlatby + (pozde ? 5 + Math.floor(r() * 20) : -Math.floor(r() * 3)), 10).toISOString();
      if (fakturou) {
        const id = `demo-f-${i}-${m}`;
        v.faktury.push({ id, cislo: `${m.replace("-", "")}${String(i).padStart(3, "0")}`, serviceId: n.serviceId, druh: "predplatne", obdobi: m, mesicu: 1, castka: n.cenaMesicne, uhrazeno: n.cenaMesicne, splatnost: `${m}-${String(n.denPlatby).padStart(2, "0")}`, stav: "zaplacena", zaplaceno: kdy.slice(0, 10) });
        v.prijate.push({ id: `demo-p-${i}-${m}`, serviceId: n.serviceId, prijato: kdy.slice(0, 10), castka: n.cenaMesicne, stav: "sparovana", zdroj: "banka" });
        v.platby.push({ serviceId: n.serviceId, obdobi: m, castka: n.cenaMesicne, zaplacenoAt: kdy, poznamka: `Faktura ${m.replace("-", "")}${String(i).padStart(3, "0")}` });
      } else {
        v.platby.push({ serviceId: n.serviceId, obdobi: m, castka: r() < 0.03 ? Math.round(n.cenaMesicne / 2) : n.cenaMesicne, zaplacenoAt: kdy, poznamka: null });
      }
    }
    // Aktuální měsíc podle ukázkového seznamu (jeden zdroj s Přehledem).
    const p = d.platby[i];
    if (p.zaplacenoAt) v.platby.push({ serviceId: n.serviceId, obdobi: tento, castka: p.zaplacenoCastka ?? n.cenaMesicne, zaplacenoAt: p.zaplacenoAt, poznamka: null });
    if (p.nahlasenoAt) v.nahlaseni.push({ serviceId: n.serviceId, obdobi: tento, nahlasenoAt: p.nahlasenoAt });
    if (i % 13 === 5) v.kredity[n.serviceId] = 150 + Math.round(r() * 400);
  });
  return v;
}

export type StavFinanci = { data: Vstup | null; chyba: string | null; nacitam: boolean; obnov: () => void };

export function useFinance(d: AdminData, od: string): StavFinanci {
  const [stav, setStav] = useState<{ data: Vstup | null; chyba: string | null; klic: string | null }>({ data: null, chyba: null, klic: null });
  const [verze, setVerze] = useState(0);
  const klic = `${od}|${verze}|${d.nacteno?.getTime() ?? 0}`;
  useEffect(() => {
    if (!d.nacteno) return;
    let zruseno = false;
    nactiFinance(d, od).then(
      (data) => { if (!zruseno) setStav({ data, chyba: null, klic }); },
      (e: unknown) => { if (!zruseno) setStav({ data: null, chyba: e instanceof Error ? e.message : String(e), klic }); },
    );
    return () => { zruseno = true; };
  }, [klic]); // eslint-disable-line react-hooks/exhaustive-deps
  const obnov = useCallback(() => setVerze((x) => x + 1), []);
  return { data: stav.data, chyba: stav.chyba, nacitam: stav.klic !== klic, obnov };
}
