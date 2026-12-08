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
import { demoEkonomika, demoSpotreba } from "./demo";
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
    cti(sb.from("jobi_faktury_polozky").select("castka, druh, jobi_faktury!inner(id, vystaveno, stav, service_id, druh, obdobi, splatnost)").in("druh", ["jednorazova", "oprava"]).gte("jobi_faktury.vystaveno", od).limit(20000), "Jednorázové položky faktur", n),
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
      // Měsíc povinnosti faktury (stejně jako finance/model: předplatné → období, jednorázová → splatnost).
      const druhF = f.druh as string | null;
      const mesic = druhF === "predplatne" || druhF === "doplatek" ? String(f.obdobi ?? "").slice(0, 7) || null : druhF === "jednorazova" ? String(f.splatnost ?? "").slice(0, 7) || null : null;
      return [{ serviceId: f.service_id as string, castka: Number(r.castka), vystaveno: f.vystaveno as string, druh: r.druh as JednorazovaPolozka["druh"], fakturaId: (f.id as string | null) ?? null, mesic }];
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

export { MESICU_PERIODY };
