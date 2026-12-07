/**
 * Ekonomika – načtení podkladů (jen majitel Jobi, RLS) a zápisy.
 *
 * Čtení: číselníky a náklady (naklady_*), provize (vyúčtování, položky, doložené příjmy),
 * historie cen (platby_ceny), složení předplatného (platby_nastaveni), jednorázové
 * položky faktur a spotřeba servisů za období (RPC owner_spotreba_servisu).
 * Když migrace na serveru ještě není, zdroj je „nenasazený“ a obrazovka to řekne –
 * nic se nedopočítává z náhradních dat.
 *
 * Ukázkový režim: generovaná data, žádný požadavek na backend, zápisy nic neukládají.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase, supabaseAnonKey, supabaseFetch, supabaseUrl } from "../../lib/supabaseClient";
import { jeDemo } from "../demoRezim";
import type { AdminData } from "../data";
import { rozpisCeny, narokyTarifu, type TarifKod } from "../../lib/cenik";
import { posunMesic } from "../finance/model";
import {
  rozdelCenu, MESICU_PERIODY,
  type CenaSnimek, type Dodavatel, type JednorazovaPolozka, type Kategorie, type KurzZdroj, type Naklad, type Obdobi, type PolozkaProvize,
  type Pravidelny, type ProvizePrijem, type Sazba, type ServisEkonomiky, type Spotreba, type Vyuctovani, type DphRezim, type StavNakladu,
} from "./model";

type R = Record<string, unknown>;
type Dotaz = { from: (t: string) => any; rpc: (f: string, a?: R) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

export type SlozeniPredplatneho = { serviceId: string; cenaMesicne: number; tarif: string | null; rocne: boolean; pobocky: number; sms: number; doplnky: string[]; zdarma: string[]; rezim: string | null; aktivni: boolean };

export type EkonomikaData = {
  kategorie: Kategorie[];
  dodavatele: Dodavatel[];
  pravidelne: Pravidelny[];
  naklady: Naklad[];
  sazby: Sazba[];
  vyuctovani: Vyuctovani[];
  prijmyProvizi: ProvizePrijem[];
  polozkyProvizi: PolozkaProvize[];
  ceny: CenaSnimek[];
  slozeni: SlozeniPredplatneho[];
  jednorazove: JednorazovaPolozka[];
  /** Zdroje, jejichž migrace na serveru ještě není (název → popis). */
  nenasazeno: string[];
};

const CHYBI_TABULKA = (e: { code?: string; message?: string }) => e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202" || /does not exist|Could not find the table/i.test(e.message ?? "");

async function cti(q: PromiseLike<{ data: R[] | null; error: { code?: string; message: string } | null }>, nazev: string, nenasazeno: string[]): Promise<R[]> {
  const { data, error } = await q;
  if (error) {
    if (CHYBI_TABULKA(error)) { nenasazeno.push(nazev); return []; }
    throw new Error(`${nazev}: ${error.message}`);
  }
  return data ?? [];
}

const cislo = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));

export const nakladZRadku = (r: R): Naklad => ({
  id: r.id as string, pravidelnyId: (r.pravidelny_id as string | null) ?? null, dodavatelId: (r.dodavatel_id as string | null) ?? null, kategorieId: r.kategorie_id as string,
  nazev: r.nazev as string, popis: (r.popis as string | null) ?? null, druh: r.druh as Naklad["druh"], stav: r.stav as StavNakladu,
  castka: cislo(r.castka), mena: r.mena as string, castkaCzk: cislo(r.castka_czk), kurz: cislo(r.kurz), kurzZdroj: (r.kurz_zdroj as KurzZdroj | null) ?? null, kurzDatum: (r.kurz_datum as string | null) ?? null,
  dokladPrijat: (r.doklad_prijat as string | null) ?? null, uhrazeno: (r.uhrazeno as string | null) ?? null, obdobiOd: r.obdobi_od as string, obdobiDo: r.obdobi_do as string, rozpocitat: !!r.rozpocitat,
  serviceId: (r.service_id as string | null) ?? null, dphRezim: (r.dph_rezim as DphRezim) ?? "bez_dph", dphSazba: cislo(r.dph_sazba), poznamka: (r.poznamka as string | null) ?? null,
  dokladCesta: (r.doklad_cesta as string | null) ?? null, opravaDuvod: (r.oprava_duvod as string | null) ?? null, createdAt: r.created_at as string,
});
const pravidelnyZRadku = (r: R): Pravidelny => ({
  id: r.id as string, nazev: r.nazev as string, dodavatelId: (r.dodavatel_id as string | null) ?? null, kategorieId: r.kategorie_id as string, perioda: r.perioda as Pravidelny["perioda"],
  druhCastky: r.druh_castky as Pravidelny["druhCastky"], castka: cislo(r.castka), mena: r.mena as string, dalsiPlatba: r.dalsi_platba as string, rozpocitat: !!r.rozpocitat,
  serviceId: (r.service_id as string | null) ?? null, aktivni: !!r.aktivni, dphRezim: (r.dph_rezim as DphRezim) ?? "bez_dph", dphSazba: cislo(r.dph_sazba), poznamka: (r.poznamka as string | null) ?? null,
});

export async function nactiEkonomiku(d: AdminData, od: string): Promise<EkonomikaData> {
  if (jeDemo()) return demoEkonomika(d);
  const sb = supabase as unknown as Dotaz | null;
  if (!sb) throw new Error("Supabase není nastavený.");
  const n: string[] = [];
  const [kat, dod, prav, nakl, saz, vyu, pri, pol, cen, nas, jed] = await Promise.all([
    cti(sb.from("naklady_kategorie").select("*").order("poradi"), "Kategorie nákladů", n),
    cti(sb.from("naklady_dodavatele").select("id, nazev, aktivni").order("nazev"), "Dodavatelé", n),
    cti(sb.from("naklady_pravidelne").select("*").order("nazev"), "Pravidelné náklady", n),
    cti(sb.from("naklady").select("*").or(`obdobi_do.gte.${od},uhrazeno.gte.${od},stav.eq.k_uhrade,stav.eq.ocekavany`).order("obdobi_od", { ascending: false }).limit(20000), "Náklady", n),
    cti(sb.from("naklady_sazby").select("*").order("platnost_od"), "Sazby spotřeby", n),
    cti(sb.from("provize_vyuctovani").select("id, service_id, oznaceni, soucet_provize, created_at, vyplaceno_at").limit(20000), "Vyúčtování provizí", n),
    cti(sb.from("provize_prijmy").select("id, vyuctovani_id, prijato, castka, zdroj, faktura_id, zruseno_at, poznamka").limit(20000), "Přijaté provize", n),
    cti(sb.from("provize_polozky").select("service_id, provize, vyuctovani_id, vyrazeno, zapsano_at").gte("zapsano_at", od).limit(50000), "Položky provizí", n),
    cti(sb.from("platby_ceny").select("service_id, platne_od, zdroj, cena_mesicne, aktivni, rezim, zruseno_k").order("platne_od").limit(50000), "Historie cen", n),
    cti(sb.from("platby_nastaveni").select("service_id, cena_mesicne, tarif, rocne, pobocky_navic, sms_balicky, doplnky, doplnky_zdarma, rezim, aktivni"), "Složení předplatného", n),
    cti(sb.from("jobi_faktury_polozky").select("castka, druh, jobi_faktury!inner(vystaveno, stav, service_id)").in("druh", ["jednorazova", "oprava"]).gte("jobi_faktury.vystaveno", od).limit(20000), "Jednorázové položky faktur", n),
  ]);
  return {
    kategorie: kat.map((r) => ({ id: r.id as string, kod: (r.kod as string | null) ?? null, nazev: r.nazev as string, poradi: Number(r.poradi), rozpocet: cislo(r.rozpocet_mesicne_czk), aktivni: !!r.aktivni })),
    dodavatele: dod.map((r) => ({ id: r.id as string, nazev: r.nazev as string, aktivni: !!r.aktivni })),
    pravidelne: prav.map(pravidelnyZRadku),
    naklady: nakl.map(nakladZRadku),
    sazby: saz.map((r) => ({ klic: r.klic as Sazba["klic"], platnostOd: r.platnost_od as string, cena: Number(r.cena), mena: r.mena as string, kurzCzk: Number(r.kurz_czk), zdroj: (r.zdroj as string | null) ?? null })),
    vyuctovani: vyu.map((r) => ({ id: Number(r.id), serviceId: r.service_id as string, oznaceni: r.oznaceni as string, soucetProvize: Number(r.soucet_provize), createdAt: r.created_at as string, vyplacenoAt: (r.vyplaceno_at as string | null) ?? null })),
    prijmyProvizi: pri.map((r) => ({ id: r.id as string, vyuctovaniId: Number(r.vyuctovani_id), prijato: r.prijato as string, castka: Number(r.castka), zdroj: r.zdroj as ProvizePrijem["zdroj"], fakturaId: (r.faktura_id as string | null) ?? null, zruseno: !!r.zruseno_at, poznamka: (r.poznamka as string | null) ?? null })),
    polozkyProvizi: pol.map((r) => ({ serviceId: r.service_id as string, provize: Number(r.provize), vyuctovaniId: r.vyuctovani_id === null ? null : Number(r.vyuctovani_id), vyrazeno: !!r.vyrazeno, zapsanoAt: r.zapsano_at as string })),
    ceny: cen.map((r) => ({ serviceId: r.service_id as string, platneOd: r.platne_od as string, zdroj: r.zdroj as CenaSnimek["zdroj"], cenaMesicne: Number(r.cena_mesicne), aktivni: (r.aktivni as boolean | null) ?? null, rezim: (r.rezim as string | null) ?? null, zrusenoK: (r.zruseno_k as string | null) ?? null })),
    slozeni: nas.map((r) => ({ serviceId: r.service_id as string, cenaMesicne: Number(r.cena_mesicne ?? 0), tarif: (r.tarif as string | null) ?? null, rocne: !!r.rocne, pobocky: Number(r.pobocky_navic ?? 0), sms: Number(r.sms_balicky ?? 0), doplnky: (r.doplnky as string[] | null) ?? [], zdarma: (r.doplnky_zdarma as string[] | null) ?? [], rezim: (r.rezim as string | null) ?? null, aktivni: !!r.aktivni })),
    jednorazove: jed.flatMap((r) => {
      const f = r.jobi_faktury as R | null;
      if (!f || f.stav === "stornovana" || !f.service_id) return [];
      return [{ serviceId: f.service_id as string, castka: Number(r.castka), vystaveno: f.vystaveno as string, druh: r.druh as JednorazovaPolozka["druh"] }];
    }),
    nenasazeno: n,
  };
}

/** Spotřeba servisů za období (serverová agregace). null = funkce na serveru není. */
export async function nactiSpotrebu(o: Obdobi, dnes: Date, d: AdminData): Promise<Spotreba[] | null> {
  if (jeDemo()) return demoSpotreba(d, o);
  const sb = supabase as unknown as Dotaz | null;
  if (!sb) throw new Error("Supabase není nastavený.");
  const od = new Date(`${o.od}-01T00:00:00`);
  const konec = new Date(`${posunMesic(o.do, 1)}-01T00:00:00`);
  const { data, error } = await sb.rpc("owner_spotreba_servisu", { p_od: od.toISOString(), p_do: (konec < dnes ? konec : dnes).toISOString() });
  if (error) {
    if (CHYBI_TABULKA(error)) return null;
    throw new Error(`Spotřeba: ${error.message}`);
  }
  return ((data ?? []) as R[]).map((r) => ({ serviceId: r.service_id as string, smsOdchoziSegmenty: Number(r.sms_odchozi_segmenty), smsOdchoziBezRezervace: Number(r.sms_odchozi_bez_rezervace), smsPrichoziZprav: Number(r.sms_prichozi_zprav), smsPrichoziSegmenty: Number(r.sms_prichozi_segmenty), telefonnichCisel: Number(r.telefonnich_cisel), ulozisteBajtu: Number(r.uloziste_bajtu), zakazek: Number(r.zakazek) }));
}

/** Servisy pro ziskovost: složení ceny podle dnešního předplatného (příznak, pokud období začíná před historií cen). */
export function servisyEkonomiky(d: AdminData, e: EkonomikaData, o: Obdobi): ServisEkonomiky[] {
  const sl = new Map(e.slozeni.map((s) => [s.serviceId, s]));
  const rez = new Map((d.fakturace ?? []).map((f) => [f.serviceId, f.rezim ?? null]));
  const zacatek = e.ceny.reduce<string | null>((m, c) => (m === null || c.platneOd < m ? c.platneOd : m), null);
  const zmenyVObdobi = new Set(e.ceny.filter((c) => c.zdroj !== "zavedeni" && c.platneOd.slice(0, 7) >= o.od && c.platneOd.slice(0, 7) <= o.do).map((c) => c.serviceId));
  return d.platby.map((p) => {
    const s = sl.get(p.serviceId);
    const rezim = s?.rezim ?? rez.get(p.serviceId) ?? null;
    const predplatne = s?.tarif ? { tarif: s.tarif as TarifKod, pobocky: s.pobocky, sms: s.sms, doplnky: s.doplnky, zdarma: s.zdarma } : null;
    const rozpis = predplatne ? rozpisCeny(predplatne) : { polozky: [], mesicne: 0 };
    const kvota = predplatne ? narokyTarifu(predplatne).sms ?? null : null;
    return {
      serviceId: p.serviceId, nazev: p.nazev, interni: rezim === "interni" || rezim === "testovaci",
      slozeni: s ? rozdelCenu(p.cenaMesicne, rozpis, s.tarif) : null, cenaMesicne: p.cenaMesicne, smsKvotaMesicne: kvota ?? null,
      // Rozdělení tarif/moduly je podle DNEŠNÍHO složení: odhad, když období začíná před historií cen nebo se v něm cena měnila.
      slozeniOdhadem: !zacatek || zacatek.slice(0, 7) > o.od || zmenyVObdobi.has(p.serviceId),
    };
  });
}

export type StavEkonomiky = { data: EkonomikaData | null; chyba: string | null; nacitam: boolean; obnov: () => void };
export function useEkonomika(d: AdminData, od: string): StavEkonomiky {
  const [stav, setStav] = useState<{ data: EkonomikaData | null; chyba: string | null; klic: string | null }>({ data: null, chyba: null, klic: null });
  const [verze, setVerze] = useState(0);
  const klic = `${od}|${verze}|${d.nacteno?.getTime() ?? 0}`;
  useEffect(() => {
    if (!d.nacteno) return;
    let zruseno = false;
    nactiEkonomiku(d, od).then(
      (data) => { if (!zruseno) setStav({ data, chyba: null, klic }); },
      (e: unknown) => { if (!zruseno) setStav((s) => ({ data: s.data, chyba: e instanceof Error ? e.message : String(e), klic })); },
    );
    return () => { zruseno = true; };
  }, [klic]); // eslint-disable-line react-hooks/exhaustive-deps
  const obnov = useCallback(() => setVerze((x) => x + 1), []);
  return { data: stav.data, chyba: stav.klic === klic ? stav.chyba : null, nacitam: stav.klic !== klic, obnov };
}

export function useSpotreba(d: AdminData, o: Obdobi): { data: Spotreba[] | null; nenasazeno: boolean; chyba: string | null; nacitam: boolean } {
  const [stav, setStav] = useState<{ klic: string; data: Spotreba[] | null; nenasazeno: boolean; chyba: string | null } | null>(null);
  const klic = `${o.od}|${o.do}|${d.nacteno?.getTime() ?? 0}`;
  useEffect(() => {
    if (!d.nacteno) return;
    let zruseno = false;
    nactiSpotrebu(o, d.nacteno, d).then(
      (data) => { if (!zruseno) setStav({ klic, data: data ?? [], nenasazeno: data === null, chyba: null }); },
      (e: unknown) => { if (!zruseno) setStav({ klic, data: null, nenasazeno: false, chyba: e instanceof Error ? e.message : String(e) }); },
    );
    return () => { zruseno = true; };
  }, [klic]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!stav || stav.klic !== klic) return { data: null, nenasazeno: false, chyba: null, nacitam: true };
  return { ...stav, nacitam: false };
}

// ── Zápisy ─────────────────────────────────────────────────────────────────

export type Vysledek = { ok: true; zprava: string; id?: string } | { ok: false; zprava: string };
const demoOk = async (zprava: string): Promise<Vysledek> => { await new Promise((r) => setTimeout(r, 300)); return { ok: true, zprava: `Ukázka: ${zprava} Nic se neuložilo.` }; };
const klient = () => { const sb = supabase as unknown as Dotaz | null; if (!sb) throw new Error("Supabase není nastavený."); return sb; };
const prelozChybu = (m: string) =>
  /row-level security|permission denied/i.test(m) ? "Nemáte oprávnění (jen majitel aplikace)."
  : /duplicate key.*klic/i.test(m) ? "Už uloženo (opakované odeslání se nezapsalo dvakrát)."
  : /naklady_pravidelny_obdobi/i.test(m) ? "Pro toto období už položka z pravidelného nákladu existuje."
  : m;

export type ZapisNakladu = {
  nazev: string; popis: string | null; dodavatelId: string | null; kategorieId: string; stav: Exclude<StavNakladu, "storno">;
  castka: number | null; mena: string; castkaCzk: number | null; kurz: number | null; kurzZdroj: KurzZdroj | null; kurzDatum: string | null;
  dokladPrijat: string | null; uhrazeno: string | null; obdobiOd: string; obdobiDo: string; rozpocitat: boolean; serviceId: string | null;
  dphRezim: DphRezim; dphSazba: number | null; poznamka: string | null;
};
const radekNakladu = (z: ZapisNakladu): R => ({
  nazev: z.nazev.trim(), popis: z.popis, dodavatel_id: z.dodavatelId, kategorie_id: z.kategorieId, stav: z.stav, castka: z.castka, mena: z.mena,
  castka_czk: z.mena === "CZK" ? z.castka : z.castkaCzk, kurz: z.mena === "CZK" ? null : z.kurz, kurz_zdroj: z.mena === "CZK" ? (z.castka === null ? null : "czk") : z.kurzZdroj,
  kurz_datum: z.kurzDatum, doklad_prijat: z.dokladPrijat, uhrazeno: z.stav === "uhrazeny" ? z.uhrazeno : null, obdobi_od: z.obdobiOd, obdobi_do: z.obdobiDo,
  rozpocitat: z.rozpocitat, service_id: z.serviceId, dph_rezim: z.dphRezim, dph_sazba: z.dphSazba, poznamka: z.poznamka,
});

/** Nový náklad (idempotentní klíč) nebo úprava existujícího; u uhrazeného je důvod opravy povinný (hlídá i databáze). */
export async function ulozNaklad(z: ZapisNakladu, a: { id?: string; klic: string; duvod?: string | null }): Promise<Vysledek> {
  if (jeDemo()) return demoOk(a.id ? `náklad „${z.nazev}“ by se upravil.` : `náklad „${z.nazev}“ by se zapsal.`);
  const sb = klient();
  const radek = { ...radekNakladu(z), ...(a.id ? { oprava_duvod: a.duvod ?? null } : { klic: a.klic, druh: "jednorazovy" }) };
  const q = a.id ? sb.from("naklady").update(radek).eq("id", a.id).select("id") : sb.from("naklady").insert(radek).select("id");
  const { data, error } = await q;
  if (error) {
    if (!a.id && /duplicate key.*klic/i.test(error.message)) return { ok: true, zprava: "Náklad už byl uložen (opakované odeslání)." };
    return { ok: false, zprava: prelozChybu(error.message) };
  }
  if (a.id && (!data || !data.length)) return { ok: false, zprava: "Náklad se nenašel nebo nemáte oprávnění." };
  return { ok: true, zprava: a.id ? "Změny uloženy." : "Náklad zapsán.", id: data?.[0]?.id };
}

export async function stornovatNaklad(id: string, duvod: string, uhrazeny: boolean): Promise<Vysledek> {
  if (jeDemo()) return demoOk("náklad by se stornoval.");
  const { data, error } = await klient().from("naklady").update({ stav: "storno", ...(uhrazeny ? { oprava_duvod: duvod } : { poznamka: duvod }) }).eq("id", id).select("id");
  if (error) return { ok: false, zprava: prelozChybu(error.message) };
  return data?.length ? { ok: true, zprava: "Náklad stornován (zůstává v auditu)." } : { ok: false, zprava: "Náklad se nenašel." };
}

export type ZapisPravidelneho = Omit<Pravidelny, "id">;
export async function ulozPravidelny(z: ZapisPravidelneho, id?: string): Promise<Vysledek> {
  if (jeDemo()) return demoOk(`pravidelný náklad „${z.nazev}“ by se uložil.`);
  const r: R = { nazev: z.nazev.trim(), dodavatel_id: z.dodavatelId, kategorie_id: z.kategorieId, perioda: z.perioda, druh_castky: z.druhCastky, castka: z.castka, mena: z.mena, dalsi_platba: z.dalsiPlatba, rozpocitat: z.rozpocitat, service_id: z.serviceId, aktivni: z.aktivni, dph_rezim: z.dphRezim, dph_sazba: z.dphSazba, poznamka: z.poznamka };
  const sb = klient();
  const { error } = id ? await sb.from("naklady_pravidelne").update(r).eq("id", id) : await sb.from("naklady_pravidelne").insert(r);
  return error ? { ok: false, zprava: prelozChybu(error.message) } : { ok: true, zprava: id ? "Pravidelný náklad upraven." : "Pravidelný náklad založen." };
}

/** Z aktivních šablon vytvoří OČEKÁVANÉ položky do data (idempotentně). Nic neplatí. */
export async function pripravitOcekavane(doData: string): Promise<Vysledek> {
  if (jeDemo()) return demoOk("očekávané platby by se připravily.");
  const { data, error } = await klient().rpc("naklady_pripravit_ocekavane", { p_do: doData });
  if (error) return { ok: false, zprava: prelozChybu(error.message) };
  const n = Number(data ?? 0);
  return { ok: true, zprava: n ? `Připraveno ${n} očekávaných plateb.` : "Nic nového – očekávané platby už existují." };
}

export async function novyDodavatel(nazev: string): Promise<Vysledek> {
  if (jeDemo()) return { ok: true, zprava: "Ukázka: dodavatel by se založil.", id: `demo-dod-${nazev}` };
  const { data, error } = await klient().from("naklady_dodavatele").insert({ nazev: nazev.trim() }).select("id");
  if (error) return { ok: false, zprava: /duplicate/i.test(error.message) ? "Dodavatel s tímto názvem už existuje." : prelozChybu(error.message) };
  return { ok: true, zprava: "Dodavatel založen.", id: data?.[0]?.id };
}
export async function novaKategorie(nazev: string): Promise<Vysledek> {
  if (jeDemo()) return { ok: true, zprava: "Ukázka: kategorie by se založila.", id: `demo-kat-${nazev}` };
  const { data, error } = await klient().from("naklady_kategorie").insert({ nazev: nazev.trim(), poradi: 500 }).select("id");
  if (error) return { ok: false, zprava: /duplicate/i.test(error.message) ? "Kategorie s tímto názvem už existuje." : prelozChybu(error.message) };
  return { ok: true, zprava: "Kategorie založena.", id: data?.[0]?.id };
}
export async function nastavRozpocet(kategorieId: string, limit: number | null): Promise<Vysledek> {
  if (jeDemo()) return demoOk("limit by se uložil.");
  const { error } = await klient().from("naklady_kategorie").update({ rozpocet_mesicne_czk: limit }).eq("id", kategorieId);
  return error ? { ok: false, zprava: prelozChybu(error.message) } : { ok: true, zprava: limit === null ? "Limit zrušen." : "Limit uložen." };
}
export async function ulozSazbu(s: Sazba): Promise<Vysledek> {
  if (jeDemo()) return demoOk("sazba by se uložila.");
  const { error } = await klient().from("naklady_sazby").upsert({ klic: s.klic, platnost_od: s.platnostOd, cena: s.cena, mena: s.mena, kurz_czk: s.kurzCzk, zdroj: s.zdroj, updated_at: new Date().toISOString() });
  return error ? { ok: false, zprava: prelozChybu(error.message) } : { ok: true, zprava: "Sazba uložena (platí od zvoleného data, historie zůstává)." };
}

export async function prijmoutProvizi(z: { vyuctovaniId: number; prijato: string; castka: number; zdroj: ProvizePrijem["zdroj"]; fakturaId: string | null; poznamka: string | null; klic: string }): Promise<Vysledek> {
  if (jeDemo()) return demoOk("přijetí provize by se zapsalo.");
  const { error } = await klient().from("provize_prijmy").insert({ vyuctovani_id: z.vyuctovaniId, prijato: z.prijato, castka: z.castka, zdroj: z.zdroj, faktura_id: z.fakturaId, poznamka: z.poznamka, klic: z.klic });
  if (error) return /duplicate key.*klic/i.test(error.message) ? { ok: true, zprava: "Už zapsáno (opakované odeslání)." } : { ok: false, zprava: prelozChybu(error.message) };
  return { ok: true, zprava: "Přijetí provize zapsáno." };
}
export async function zrusitPrijemProvize(id: string, duvod: string): Promise<Vysledek> {
  if (jeDemo()) return demoOk("záznam by se zrušil.");
  const { error } = await klient().from("provize_prijmy").update({ zruseno_at: new Date().toISOString(), zruseno_duvod: duvod }).eq("id", id).is("zruseno_at", null);
  return error ? { ok: false, zprava: prelozChybu(error.message) } : { ok: true, zprava: "Záznam zrušen (zůstává v historii)." };
}

export type AuditNakladu = { at: string; akce: string; duvod: string | null; zmeny: { pole: string; puvodni: unknown; nove: unknown }[] };
const SLEDOVANA = ["nazev", "stav", "castka", "mena", "castka_czk", "kurz", "kurz_zdroj", "uhrazeno", "obdobi_od", "obdobi_do", "kategorie_id", "dodavatel_id", "service_id", "rozpocitat", "poznamka"];
export async function nactiAudit(nakladId: string): Promise<AuditNakladu[]> {
  if (jeDemo()) return [{ at: new Date().toISOString(), akce: "vytvoren", duvod: null, zmeny: [] }];
  const { data, error } = await klient().from("naklady_audit").select("at, akce, puvodni, nove, duvod").eq("naklad_id", nakladId).order("at", { ascending: false }).limit(100);
  if (error) throw new Error(error.message);
  return ((data ?? []) as R[]).map((r) => {
    const p = (r.puvodni as R | null) ?? {}, n = (r.nove as R | null) ?? {};
    return { at: r.at as string, akce: r.akce as string, duvod: (r.duvod as string | null) ?? null, zmeny: r.puvodni ? SLEDOVANA.filter((k) => JSON.stringify(p[k]) !== JSON.stringify(n[k])).map((k) => ({ pole: k, puvodni: p[k], nove: n[k] })) : [] };
  });
}

export type KurzKDatu = { kurz: number; platnost: string | null };
/** Historický kurz ČNB k datu (edge funkce kurz-cnb). Víkend/svátek → poslední vyhlášený; `platnost` = den lístku. */
export async function kurzCnb(mena: string, datum: string): Promise<KurzKDatu> {
  if (jeDemo()) { await new Promise((r) => setTimeout(r, 200)); return { kurz: mena === "EUR" ? 25.08 : mena === "USD" ? 23.42 : 1, platnost: datum }; }
  if (!supabase || !supabaseUrl) throw new Error("Není připojení k databázi.");
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Nejste přihlášeni.");
  const r = await supabaseFetch(`${supabaseUrl}/functions/v1/kurz-cnb`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: supabaseAnonKey }, body: JSON.stringify({ mena, datum }) });
  const d = (await r.json().catch(() => ({}))) as { kurz?: number; platnost?: string | null; error?: string };
  if (!r.ok || typeof d.kurz !== "number") throw new Error(d.error ?? `Kurz se nepodařilo načíst (${r.status}).`);
  return { kurz: d.kurz, platnost: d.platnost ?? null };
}

// ── Ukázková data ──────────────────────────────────────────────────────────

const DEMO_KAT: [string, string][] = [["infrastruktura", "Infrastruktura"], ["databaze", "Databáze a úložiště"], ["sms", "SMS a komunikace"], ["software", "Software a licence"], ["domeny", "Domény a hosting"], ["marketing", "Marketing"], ["vyvoj", "Vývoj"], ["administrativa", "Administrativa a účetnictví"], ["platebni_poplatky", "Platební poplatky"], ["ostatni", "Ostatní"]];

/**
 * Ukázka obsahuje scénáře ze zadání: ztrátový servis (individuální integrace přiřazená
 * jako přímý náklad), servis s vysokou spotřebou SMS a roční licenci v USD.
 */
export function demoEkonomika(d: AdminData): EkonomikaData {
  const dnes = d.nacteno ?? new Date();
  const tento = `${dnes.getFullYear()}-${String(dnes.getMonth() + 1).padStart(2, "0")}`;
  const kat = DEMO_KAT.map(([kod, nazev], i) => ({ id: `kat-${kod}`, kod, nazev, poradi: (i + 1) * 10, rozpocet: kod === "sms" ? 2500 : kod === "marketing" ? 3000 : null, aktivni: true }));
  const dod = ["Supabase", "Twilio", "Cloudflare", "Apple", "Google Workspace", "Účetní Nováková", "Wedos", "Meta Ads"].map((nazev, i) => ({ id: `dod-${i}`, nazev, aktivni: true }));
  const platici = d.platby.filter((p) => p.aktivni && p.cenaMesicne > 0);
  const interni = new Set((d.fakturace ?? []).filter((f) => f.rezim === "interni" || f.rezim === "testovaci").map((f) => f.serviceId));
  const ztratovy = platici.find((p) => !interni.has(p.serviceId) && p.cenaMesicne <= 990) ?? platici[0];
  const vysokeSms = platici.find((p) => !interni.has(p.serviceId) && p !== ztratovy && p.cenaMesicne >= 1490) ?? platici[1];
  const sab = (id: string, nazev: string, k: string, dodI: number, perioda: Pravidelny["perioda"], druh: Pravidelny["druhCastky"], castka: number | null, mena: string, den: string, extra: Partial<Pravidelny> = {}): Pravidelny =>
    ({ id, nazev, dodavatelId: `dod-${dodI}`, kategorieId: `kat-${k}`, perioda, druhCastky: druh, castka, mena, dalsiPlatba: den, rozpocitat: perioda !== "mesic", serviceId: null, aktivni: true, dphRezim: mena === "CZK" ? "vcetne_dph" : "reverse_charge", dphSazba: mena === "CZK" ? 21 : null, poznamka: null, ...extra });
  const prav: Pravidelny[] = [
    sab("p-supabase", "Supabase Pro", "databaze", 0, "mesic", "pevna", 25, "USD", `${posunMesic(tento, 1)}-03`),
    sab("p-twilio", "Twilio – SMS a čísla", "sms", 1, "mesic", "variabilni", null, "USD", `${posunMesic(tento, 1)}-02`),
    sab("p-cloudflare", "Cloudflare Pages + Access", "infrastruktura", 2, "mesic", "pevna", 20, "USD", `${posunMesic(tento, 1)}-12`),
    sab("p-apple", "Apple Developer Program", "software", 3, "rok", "pevna", 99, "USD", `${posunMesic(tento, 4)}-18`),
    sab("p-google", "Google Workspace", "software", 4, "mesic", "pevna", 290, "CZK", `${posunMesic(tento, 1)}-01`),
    sab("p-ucetni", "Vedení účetnictví", "administrativa", 5, "ctvrtleti", "pevna", 4500, "CZK", `${posunMesic(tento, 1)}-15`, { rozpocitat: true }),
    sab("p-domena", "Domény appjobi.com/.cz", "domeny", 6, "rok", "pevna", 890, "CZK", `${posunMesic(tento, 7)}-09`),
  ];
  const nakl: Naklad[] = [];
  let i = 0;
  const kurz = (m: string) => (m === "USD" ? 22.9 + ((i * 37) % 17) / 20 : m === "EUR" ? 24.9 + ((i * 13) % 7) / 20 : 1);
  const pridej = (p: Partial<Naklad> & { nazev: string; kategorieId: string; castka: number | null; mena: string; mesic: string }) => {
    i++;
    const { mesic, ...z } = p;
    const stav: StavNakladu = z.stav ?? "uhrazeny";
    const k = kurz(z.mena);
    const castkaCzk = z.castkaCzk !== undefined ? z.castkaCzk : stav === "ocekavany" || z.castka === null ? null : Math.round(z.castka * k * 100) / 100;
    nakl.push({
      id: `demo-n-${i}`, pravidelnyId: null, dodavatelId: null, popis: null, druh: "jednorazovy", stav, castkaCzk,
      kurz: z.mena === "CZK" || castkaCzk === null ? null : Math.round(k * 1000) / 1000, kurzZdroj: z.mena === "CZK" ? "czk" : castkaCzk === null ? null : i % 3 ? "cnb" : "banka", kurzDatum: z.mena === "CZK" ? null : `${mesic}-05`,
      dokladPrijat: stav === "ocekavany" ? null : `${mesic}-04`, uhrazeno: stav === "uhrazeny" ? `${mesic}-05` : null, obdobiOd: `${mesic}-01`, obdobiDo: lastDay(mesic),
      rozpocitat: false, serviceId: null, dphRezim: "bez_dph", dphSazba: null, poznamka: null, dokladCesta: null, opravaDuvod: null, createdAt: `${mesic}-05T10:00:00Z`, ...z,
    });
  };
  for (let o = -12; o <= 0; o++) {
    const mesic = posunMesic(tento, o);
    const ted = o === 0;
    const stav = ted ? "ocekavany" as const : "uhrazeny" as const;
    pridej({ nazev: "Supabase Pro", kategorieId: "kat-databaze", dodavatelId: "dod-0", castka: o > -5 ? 25 : 25, mena: "USD", mesic, stav, druh: "pravidelny", pravidelnyId: "p-supabase" });
    pridej({ nazev: "Twilio – SMS a čísla", kategorieId: "kat-sms", dodavatelId: "dod-1", castka: ted ? null : Math.round(150 + (o + 12) * 5 + (o === -1 ? 38 : 0)), mena: "USD", mesic, stav, druh: "pravidelny", pravidelnyId: "p-twilio", poznamka: ted ? "Variabilní částka – doplňte skutečnost." : null });
    pridej({ nazev: "Cloudflare Pages + Access", kategorieId: "kat-infrastruktura", dodavatelId: "dod-2", castka: 20, mena: "USD", mesic, stav, druh: "pravidelny", pravidelnyId: "p-cloudflare" });
    pridej({ nazev: "Google Workspace", kategorieId: "kat-software", dodavatelId: "dod-4", castka: 290, mena: "CZK", mesic, stav, druh: "pravidelny", pravidelnyId: "p-google", dphRezim: "vcetne_dph", dphSazba: 21 });
    if (ztratovy) pridej({ nazev: "Individuální integrace – provoz", popis: "Napojení na skladový systém zákazníka", kategorieId: "kat-vyvoj", castka: 2400, mena: "CZK", mesic, stav: ted ? "k_uhrade" : "uhrazeny", serviceId: ztratovy.serviceId });
    if ((o + 12) % 3 === 0 && !ted) pridej({ nazev: "Vedení účetnictví (čtvrtletí)", kategorieId: "kat-administrativa", dodavatelId: "dod-5", castka: 4500, mena: "CZK", mesic, druh: "pravidelny", pravidelnyId: "p-ucetni", rozpocitat: true, obdobiDo: lastDay(posunMesic(mesic, 2)) });
    if (o === -6 || o === -2) pridej({ nazev: "Kampaň Meta – servisy", kategorieId: "kat-marketing", dodavatelId: "dod-7", castka: o === -2 ? 3800 : 2200, mena: "CZK", mesic });
    if (o === -4) pridej({ nazev: "Licence nástroje pro tisk PDF", kategorieId: "kat-software", castka: 180, mena: "EUR", mesic });
    pridej({ nazev: "Poplatky za platby", kategorieId: "kat-platebni_poplatky", castka: 60 + ((o + 12) % 4) * 15, mena: "CZK", mesic, stav });
  }
  // Roční licence placená v USD: peněžně celá v měsíci úhrady, manažersky rozpočítaná po 1/12.
  const mLic = posunMesic(tento, -8);
  pridej({ nazev: "Apple Developer Program (rok)", kategorieId: "kat-software", dodavatelId: "dod-3", castka: 99, mena: "USD", mesic: mLic, druh: "pravidelny", pravidelnyId: "p-apple", rozpocitat: true, obdobiDo: lastDay(posunMesic(mLic, 11)) });
  const mDom = posunMesic(tento, -5);
  pridej({ nazev: "Domény appjobi.com/.cz (rok)", kategorieId: "kat-domeny", dodavatelId: "dod-6", castka: 890, mena: "CZK", mesic: mDom, druh: "pravidelny", pravidelnyId: "p-domena", rozpocitat: true, obdobiDo: lastDay(posunMesic(mDom, 11)) });

  // Provize: externí servis s částečně doloženým příjmem, interní servis zvlášť.
  const ext = platici.find((p) => !interni.has(p.serviceId) && p !== ztratovy && p !== vysokeSms);
  const intS = d.platby.find((p) => interni.has(p.serviceId));
  const vyu: Vyuctovani[] = [], pri: ProvizePrijem[] = [], pol: PolozkaProvize[] = [];
  let vid = 1;
  for (let o = -6; o <= -1; o++) {
    const m = posunMesic(tento, o);
    if (ext) { const c = 380 + (o + 6) * 55; vyu.push({ id: vid, serviceId: ext.serviceId, oznaceni: nazevM(m), soucetProvize: c, createdAt: `${lastDay(m)}T18:00:00Z`, vyplacenoAt: o < -1 ? `${posunMesic(m, 1)}-08T10:00:00Z` : null }); pol.push({ serviceId: ext.serviceId, provize: c, vyuctovaniId: vid, vyrazeno: false, zapsanoAt: `${m}-15T10:00:00Z` }); if (o < -2) pri.push({ id: `pp-${vid}`, vyuctovaniId: vid, prijato: `${posunMesic(m, 1)}-08`, castka: c, zdroj: o === -4 ? "faktura" : "ucet", fakturaId: o === -4 ? "demo-f" : null, zruseno: false, poznamka: null }); else if (o === -2) pri.push({ id: `pp-${vid}`, vyuctovaniId: vid, prijato: `${posunMesic(m, 1)}-08`, castka: Math.round(c / 2), zdroj: "ucet", fakturaId: null, zruseno: false, poznamka: "Část" }); vid++; }
    if (intS) { const c = 5200 + (o + 6) * 310; vyu.push({ id: vid, serviceId: intS.serviceId, oznaceni: nazevM(m), soucetProvize: c, createdAt: `${lastDay(m)}T18:00:00Z`, vyplacenoAt: `${posunMesic(m, 1)}-02T10:00:00Z` }); pol.push({ serviceId: intS.serviceId, provize: c, vyuctovaniId: vid, vyrazeno: false, zapsanoAt: `${m}-15T10:00:00Z` }); vid++; }
  }
  if (ext) pol.push({ serviceId: ext.serviceId, provize: 210, vyuctovaniId: null, vyrazeno: false, zapsanoAt: dnes.toISOString() });

  // Historie cen: začátek před 10 měsíci, mezitím noví zákazníci, upgrade, snížení a odchody.
  const zac = `${posunMesic(tento, -10)}-01T09:00:00Z`;
  const ceny: CenaSnimek[] = [];
  platici.forEach((p, k) => {
    const rez = interni.has(p.serviceId) ? "interni" : "standard";
    const novy = k % 5 === 2 ? posunMesic(tento, -(1 + (k % 9))) : null;
    const zmena = k % 7 === 1 ? posunMesic(tento, -(1 + (k % 6))) : null;
    if (!novy) ceny.push({ serviceId: p.serviceId, platneOd: zac, zdroj: "zavedeni", cenaMesicne: zmena ? Math.max(590, p.cenaMesicne - 900) : p.cenaMesicne, aktivni: true, rezim: rez, zrusenoK: null });
    else ceny.push({ serviceId: p.serviceId, platneOd: `${novy}-11T10:00:00Z`, zdroj: "novy", cenaMesicne: p.cenaMesicne, aktivni: true, rezim: rez, zrusenoK: null });
    if (zmena && !novy) ceny.push({ serviceId: p.serviceId, platneOd: `${zmena}-14T10:00:00Z`, zdroj: "zmena", cenaMesicne: p.cenaMesicne, aktivni: true, rezim: rez, zrusenoK: null });
  });
  for (let k = 0; k < 4; k++) {
    const m = posunMesic(tento, -(2 + k * 2));
    const sid = `demo-odesly-${k}`;
    ceny.push({ serviceId: sid, platneOd: zac, zdroj: "zavedeni", cenaMesicne: [590, 1490, 990, 590][k], aktivni: true, rezim: "standard", zrusenoK: null });
    ceny.push({ serviceId: sid, platneOd: `${m}-20T10:00:00Z`, zdroj: "zmena", cenaMesicne: [590, 1490, 990, 590][k], aktivni: true, rezim: "standard", zrusenoK: lastDay(m) });
  }
  const slozeni: SlozeniPredplatneho[] = d.platby.map((p, k) => {
    // Tarif podle ceny (ukázkové ceny 490/990 = Starter se slevou / s doplňkem, 1490 Business, 2490 Enterprise).
    const tarif = p.cenaMesicne >= 2490 ? "enterprise" : p.cenaMesicne >= 1490 ? "business" : "starter";
    return { serviceId: p.serviceId, cenaMesicne: p.cenaMesicne, tarif, rocne: k % 6 === 0, pobocky: tarif !== "starter" && k % 4 === 0 ? 1 : 0, sms: 0, doplnky: [], zdarma: [], rezim: interni.has(p.serviceId) ? "interni" : "standard", aktivni: p.aktivni };
  });
  const jed: JednorazovaPolozka[] = platici.filter((_, k) => k % 9 === 4).map((p, k) => ({ serviceId: p.serviceId, castka: [1500, 2900, 800][k % 3], vystaveno: `${posunMesic(tento, -(k % 5))}-10`, druh: "jednorazova" }));
  const sazby: Sazba[] = [
    { klic: "sms_odchozi_segment", platnostOd: "2026-01-01", cena: 0.0712, mena: "USD", kurzCzk: 23.4, zdroj: "Twilio ceník CZ (ukázka)" },
    { klic: "sms_prichozi_segment", platnostOd: "2026-01-01", cena: 0.0079, mena: "USD", kurzCzk: 23.4, zdroj: "Twilio ceník (ukázka)" },
    { klic: "telefonni_cislo_mesic", platnostOd: "2026-01-01", cena: 1.15, mena: "USD", kurzCzk: 23.4, zdroj: "Twilio (ukázka)" },
    { klic: "uloziste_gb_mesic", platnostOd: "2026-01-01", cena: 0.021, mena: "USD", kurzCzk: 23.4, zdroj: "Supabase Storage (ukázka)" },
  ];
  return { kategorie: kat, dodavatele: dod, pravidelne: prav, naklady: nakl, sazby, vyuctovani: vyu, prijmyProvizi: pri, polozkyProvizi: pol, ceny, slozeni, jednorazove: jed, nenasazeno: [] };
}

function demoSpotreba(d: AdminData, o: Obdobi): Spotreba[] {
  const mesicu = Math.max(1, (Number(o.do.slice(0, 4)) - Number(o.od.slice(0, 4))) * 12 + Number(o.do.slice(5)) - Number(o.od.slice(5)) + 1);
  const platici = d.platby.filter((p) => p.aktivni && p.cenaMesicne > 0);
  const interni = new Set((d.fakturace ?? []).filter((f) => f.rezim === "interni" || f.rezim === "testovaci").map((f) => f.serviceId));
  const ztratovy = platici.find((p) => !interni.has(p.serviceId) && p.cenaMesicne <= 990) ?? platici[0];
  const vysoke = platici.find((p) => !interni.has(p.serviceId) && p !== ztratovy && p.cenaMesicne >= 1490) ?? platici[1];
  return d.platby.map((p, k) => {
    const zaklad = p === vysoke ? 1150 : p.aktivni ? 8 + ((k * 53) % 60) : (k * 7) % 6;
    return { serviceId: p.serviceId, smsOdchoziSegmenty: zaklad * mesicu, smsOdchoziBezRezervace: p === vysoke ? 40 * mesicu : 0, smsPrichoziZprav: Math.round(zaklad * 0.3) * mesicu, smsPrichoziSegmenty: Math.round(zaklad * 0.32) * mesicu, telefonnichCisel: p.aktivni && k % 3 === 0 ? 1 : 0, ulozisteBajtu: (0.2 + ((k * 31) % 40) / 10) * 1024 ** 3, zakazek: (p.aktivni ? 30 + ((k * 17) % 140) : 3) * mesicu };
  });
}

function lastDay(m: string): string { const [r, mm] = m.split("-").map(Number); return `${m}-${String(new Date(r, mm, 0).getDate()).padStart(2, "0")}`; }
function nazevM(m: string): string { const [r, mm] = m.split("-"); return `${Number(mm)}/${r}`; }
export { MESICU_PERIODY };
