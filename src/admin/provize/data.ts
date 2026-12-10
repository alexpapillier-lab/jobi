/**
 * Provize – načtení a zápisy. Jen EXISTUJÍCÍ cesty původního panelu (ProvizePanel):
 * RPC provize_synchronizuj / provize_prehled / provize_cekajici / provize_vyuctuj /
 * provize_zrus_vyuctovani / provize_pocitat_vse / provize_rozhodni, tabulky provize_polozky
 * (ruční a měsíční položka, vyřazení, smazání nevyúčtované ruční) a provize_vyuctovani
 * (značka vyplaceno), edge funkce provize-mail (souhrn majiteli). Žádné nové zápisové cesty,
 * žádná změna sazeb – nastavení a import zůstávají v původním panelu.
 *
 * Ukázkový režim: generovaná data, žádný požadavek na backend, zápisy nic neukládají.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { kodMesicni } from "../../lib/provizeMesicni";
import { kodRucni } from "../../lib/provizeRucni";
import type { RozhodnutiProvize } from "../../lib/provizeKontrola";
import { jeDemo } from "../demoRezim";
import type { AdminData } from "../data";
import type { Cekajici, PolozkaProvize, PrehledProvizi } from "./model";

/** Jen pro ukázku: vyúčtování z ukázkové Ekonomiky, aby doložené příjmy seděly na stejná id. */
export type DemoVyuctovani = { id: number; serviceId: string; oznaceni: string; soucetProvize: number; createdAt: string; vyplacenoAt: string | null };

type R = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = (): any => supabase;
export type Vysledek = { ok: boolean; zprava: string };
const chyba = (e: unknown) => (e instanceof Error ? e.message : (e as { message?: string })?.message ?? String(e));
const demoOk = async (zprava: string): Promise<Vysledek> => { await new Promise((r) => setTimeout(r, 250)); return { ok: true, zprava: `Ukázka: ${zprava} Nic se neuložilo.` }; };

/**
 * Testovací servisy (režim „Testovací“ v Předplatné a moduly → platby_nastaveni.rezim).
 * Nepočítají se do provizí v Přehledu; v Provizích jsou dál vidět se štítkem „test“.
 */
export function testovaciServisy(d: Pick<AdminData, "fakturace">): Set<string> {
  return new Set((d.fakturace ?? []).filter((f) => f.rezim === "testovaci").map((f) => f.serviceId));
}

/** Servisy, které mají provize nastavené (zapnuté i vypnuté). */
export async function servisySProvizemi(demoServisy: readonly string[]): Promise<{ serviceId: string; zapnuto: boolean }[]> {
  if (jeDemo()) return demoServisy.map((s, i) => ({ serviceId: s, zapnuto: i === 0 || i === 1 }));
  const { data, error } = await db().from("provize_nastaveni").select("service_id, zapnuto");
  if (error) throw new Error(error.message);
  return ((data ?? []) as R[]).map((x) => ({ serviceId: String(x.service_id), zapnuto: !!x.zapnuto }));
}

export type StavProvizi = { prehled: PrehledProvizi | null; cekajici: Cekajici | null; chyba: string | null; nacitam: boolean; obnov: (sync?: boolean) => void };

/** Přehled provizí jednoho servisu; první načtení synchronizuje nové zakázky (jako původní panel). */
export function useProvize(serviceId: string | null, demoVyuctovani: readonly DemoVyuctovani[] = []): StavProvizi {
  const [s, setS] = useState<{ prehled: PrehledProvizi | null; cekajici: Cekajici | null; chyba: string | null; klic: string | null }>({ prehled: null, cekajici: null, chyba: null, klic: null });
  const [verze, setVerze] = useState<{ n: number; sync: boolean }>({ n: 0, sync: true });
  const klic = serviceId ? `${serviceId}|${verze.n}` : null;
  useEffect(() => {
    if (!serviceId) return;
    let zruseno = false;
    nactiProvize(serviceId, verze.sync, demoVyuctovani).then(
      (r) => { if (!zruseno) setS({ ...r, chyba: null, klic }); },
      (e: unknown) => { if (!zruseno) setS((x) => ({ ...x, chyba: chyba(e), klic })); },
    );
    return () => { zruseno = true; };
  }, [klic]); // eslint-disable-line react-hooks/exhaustive-deps
  const obnov = useCallback((sync = false) => setVerze((v) => ({ n: v.n + 1, sync })), []);
  const aktualni = s.klic === klic;
  return { prehled: s.klic?.split("|")[0] === serviceId ? s.prehled : null, cekajici: aktualni ? s.cekajici : null, chyba: aktualni ? s.chyba : null, nacitam: !aktualni, obnov };
}

/**
 * Jen čtení přehledu jednoho servisu (provize_prehled + odhad čekajících) BEZ synchronizace
 * nových zakázek – pro kartu v Přehledu Owneru, která nemá nic zapisovat. Stejná data a stejné
 * výpočty jako obrazovka Provize; nové zakázky se načtou až jejím otevřením.
 */
export function nactiPrehledProvizi(sid: string, demoVyuctovani: readonly DemoVyuctovani[] = []): Promise<{ prehled: PrehledProvizi; cekajici: Cekajici | null }> {
  return nactiProvize(sid, false, demoVyuctovani);
}

async function nactiProvize(sid: string, sync: boolean, demoVyu: readonly DemoVyuctovani[]): Promise<{ prehled: PrehledProvizi; cekajici: Cekajici | null }> {
  if (jeDemo()) { await new Promise((r) => setTimeout(r, 150)); return demoProvize(sid, demoVyu.filter((v) => v.serviceId === sid)); }
  if (!db()) throw new Error("Supabase není nastavený.");
  if (sync) {
    const { error } = await db().rpc("provize_synchronizuj", { p_service_id: sid, p_nanecisto: false });
    if (error) throw new Error(error.message);
  }
  const { data, error } = await db().rpc("provize_prehled", { p_service_id: sid });
  if (error) throw new Error(error.message);
  // Odhad čekajících je doplněk (starší databáze ho nemusí mít) – chyba nevadí.
  const { data: ce, error: eCe } = await db().rpc("provize_cekajici", { p_service_id: sid });
  return { prehled: data as PrehledProvizi, cekajici: !eCe && ce && typeof ce === "object" ? (ce as Cekajici) : null };
}

const zapis = async (q: PromiseLike<{ error: { message: string } | null }>, ok: string): Promise<Vysledek> => {
  try { const { error } = await q; return error ? { ok: false, zprava: error.message } : { ok: true, zprava: ok }; } catch (e) { return { ok: false, zprava: chyba(e) }; }
};

export async function vyuctovat(sid: string, oznaceni: string | null): Promise<Vysledek & { id?: number; ceka?: number }> {
  if (jeDemo()) return { ...(await demoOk("vyúčtování by se vytvořilo.")) };
  const { data: r, error } = await db().rpc("provize_vyuctuj", { p_service_id: sid, p_oznaceni: oznaceni });
  if (error) return { ok: false, zprava: `Vyúčtování selhalo: ${error.message}` };
  const ceka = Number(r?.ceka_na_kontrolu ?? 0);
  if (!r?.pocet) return { ok: false, zprava: ceka ? `Není co vyúčtovat – ${ceka} zakázek čeká na kontrolu.` : "Není co vyúčtovat.", ceka };
  return { ok: true, zprava: `Vyúčtování ${r.oznaceni}: ${r.pocet} řádků, provize ${Number(r.soucet_provize).toLocaleString("cs-CZ")} Kč.${ceka ? ` ${ceka} zakázek čeká na kontrolu (nevyúčtováno).` : ""}`, id: r.id, ceka };
}

/** Souhrn vyúčtování e-mailem MAJITELI (příjemce z nastavení provizí, jinak přihlašovací e-mail) – jako původní panel. */
export async function poslatSouhrn(vyuctovaniId: number): Promise<Vysledek> {
  if (jeDemo()) return demoOk("souhrn by se odeslal majiteli.");
  try {
    const { data: r, error } = await db().functions.invoke("provize-mail", { body: { vyuctovaniId } });
    if (error || r?.error) throw new Error(r?.error ?? error?.message ?? "neznámá chyba");
    return { ok: true, zprava: `Souhrn vyúčtování odeslán na ${r.prijemce}.` };
  } catch (e) { return { ok: false, zprava: `E-mail se nepodařilo odeslat: ${chyba(e)}` }; }
}

export async function zrusitVyuctovani(id: number): Promise<Vysledek> {
  if (jeDemo()) return demoOk("vyúčtování by se zrušilo a řádky vrátily mezi nevyúčtované.");
  return zapis(db().rpc("provize_zrus_vyuctovani", { p_id: id }), "Vyúčtování zrušeno, řádky jsou zpět mezi nevyúčtovanými.");
}

/** Značka „vyplaceno“ (jen poznámka majitele, ne doklad příjmu). id = null → všechna dosud neoznačená vyúčtování servisu. */
export async function nastavitVyplaceno(sid: string, id: number | null, vyplaceno: boolean): Promise<Vysledek> {
  if (jeDemo()) return demoOk(vyplaceno ? "značka by se nastavila." : "značka by se zrušila.");
  let q = db().from("provize_vyuctovani").update({ vyplaceno_at: vyplaceno ? new Date().toISOString() : null }).eq("service_id", sid);
  q = id === null ? q.is("vyplaceno_at", null) : q.eq("id", id);
  return zapis(q, vyplaceno ? "Označeno jako vyplacené (jen značka)." : "Značka vyplaceno zrušena.");
}

export async function pocitatVse(p: PolozkaProvize, zapnout: boolean): Promise<Vysledek> {
  if (jeDemo()) return demoOk("změna základu by se uložila.");
  return zapis(db().rpc("provize_pocitat_vse", { p_id: p.id, p_zapnout: zapnout }), zapnout ? `${p.kod}: počítá se plná cena.` : `${p.kod}: vyloučené opravy se zase nepočítají.`);
}

export async function rozhodnout(p: PolozkaProvize, volba: Exclude<RozhodnutiProvize, "ceka">, zaklad: number | null): Promise<Vysledek> {
  if (jeDemo()) return demoOk("rozhodnutí by se uložilo.");
  return zapis(db().rpc("provize_rozhodni", { p_id: p.id, p_volba: volba, p_zaklad: zaklad }), `${p.kod}: rozhodnuto.`);
}

/** Ruční položka: + k vyplacení, − dluh; jde do dalšího vyúčtování. */
export async function pridatRucni(sid: string, castka: number, popis: string): Promise<Vysledek> {
  if (jeDemo()) return demoOk(`ruční položka ${castka.toLocaleString("cs-CZ")} Kč by se přidala.`);
  return zapis(db().from("provize_polozky").insert({ service_id: sid, zakazka_kod: kodRucni(), poradi: 0, zaklad: 0, sazba: null, provize: castka, status: "Ruční položka", poznamka: popis }),
    `${castka > 0 ? "Připsáno" : "Odečteno"} ${Math.abs(castka).toLocaleString("cs-CZ")} Kč – půjde do dalšího vyúčtování.`);
}

/** Měsíční částka (MESICNI-RRRR-MM) přepočtená kurzem ČNB. */
export async function pripsatMesicni(sid: string, czk: number, poznamka: string, ted: Date): Promise<Vysledek> {
  if (jeDemo()) return demoOk("měsíční částka by se připsala.");
  return zapis(db().from("provize_polozky").insert({ service_id: sid, zakazka_kod: kodMesicni(ted), poradi: 0, zaklad: 0, sazba: null, provize: czk, status: "Měsíční částka", poznamka }),
    `Připsáno ${czk.toLocaleString("cs-CZ")} Kč – půjde do dalšího vyúčtování.`);
}

export async function smazatRucni(p: PolozkaProvize): Promise<Vysledek> {
  if (jeDemo()) return demoOk("položka by se smazala.");
  return zapis(db().from("provize_polozky").delete().eq("id", p.id).is("vyuctovani_id", null), "Položka smazána.");
}

export async function prepnoutVyrazeni(p: PolozkaProvize): Promise<Vysledek> {
  if (jeDemo()) return demoOk(p.vyrazeno ? "položka by se vrátila do výpočtu." : "položka by se vyřadila.");
  return zapis(db().from("provize_polozky").update({ vyrazeno: !p.vyrazeno }).eq("id", p.id), p.vyrazeno ? `${p.kod} vrácena do výpočtu.` : `${p.kod} vyřazena.`);
}

// ── Ukázková data ──────────────────────────────────────────────────────────

function demoProvize(sid: string, demoVyu: readonly DemoVyuctovani[]): { prehled: PrehledProvizi; cekajici: Cekajici } {
  const seed = [...sid].reduce((a, c) => a + c.charCodeAt(0), 0);
  const ted = new Date();
  const polozky: PolozkaProvize[] = [];
  const vyuctovani: PrehledProvizi["vyuctovani"] = [];
  const zarizeni = ["iPhone 13 – displej", "Samsung A52 – baterie", "MacBook Air – klávesnice", "iPad 9 – sklo", "Pixel 7 – konektor", "iPhone 12 – baterie + čištění"];
  let id = 1;
  for (const v of demoVyu) {
    const d = new Date(v.createdAt);
    let zbyva = v.soucetProvize;
    for (let k = 0; k < 3; k++) {
      const p = k === 2 ? Math.round(zbyva * 100) / 100 : Math.round((v.soucetProvize / 3) * 100) / 100;
      zbyva -= p;
      polozky.push(polozka({ id: id++, kod: `Z2026${String(400 + id)}`, zaklad: Math.round(p / 0.075), provize: p, zarizeni: zarizeni[(k + v.id) % zarizeni.length], zapsano_at: new Date(d.getTime() - k * 4 * 86_400_000).toISOString(), vyuctovani_id: v.id }));
    }
    vyuctovani.push({ id: v.id, oznaceni: v.oznaceni, pocet: 3, soucet_zaklad: Math.round(v.soucetProvize / 0.075), soucet_provize: v.soucetProvize, importovano: false, created_at: v.createdAt, vyplaceno_at: v.vyplacenoAt });
  }
  for (let k = 0; k < 7; k++) {
    const z = 900 + ((seed + k * 17) % 11) * 280;
    polozky.push(polozka({ id: id++, kod: `Z2026${String(600 + k)}`, zaklad: z, provize: Math.round(z * 0.075 * 100) / 100, zarizeni: zarizeni[k % zarizeni.length], zapsano_at: new Date(ted.getTime() - k * 2 * 86_400_000).toISOString(), vyrazeno: k === 4 }));
  }
  polozky.push(polozka({ id: id++, kod: "Z2026620", zaklad: 0, provize: 0, zaklad_plny: 2000, zaklad_auto: 0, ke_kontrole: true, nejasne_opravy: ["Výměna baterie + servisní čištění"], poznamka: "jen vyloučené opravy", zarizeni: "iPhone 11 – baterie + čištění",
    opravy: [{ nazev: "Výměna baterie + servisní čištění", cena: 2000, pocita: false, nejasna: true }], zapsano_at: ted.toISOString() }));
  polozky.push(polozka({ id: id++, kod: "Z2026621", zaklad: 0, provize: 0, zaklad_plny: 1690, poznamka: "jen vyloučené opravy", zarizeni: "Samsung S21 – tělo", zapsano_at: ted.toISOString() }));
  polozky.push(polozka({ id: id++, kod: "Z2026622", zaklad: 0, provize: 0, zaklad_plny: 679, vyrazeno: true, poznamka: "bez opravy (jen diagnostika / doprava)", zarizeni: "iPad Air – diagnostika + Zásilkovna", zapsano_at: ted.toISOString() }));
  polozky.push(polozka({ id: id++, kod: kodRucni(new Date(ted.getTime() - 86_400_000)), zaklad: 0, provize: -600, status: "Ruční položka", poznamka: "Ukázka: díl odebraný ze servisu", zapsano_at: ted.toISOString() }));
  return {
    prehled: {
      nastaveni: { service_id: sid, zapnuto: true, sazba: 0.075, statusy: ["Připraveno k převzetí", "Vydáno"], od: null, filtr: null, jen_z_objednavek: false, vylouceny_opravy: ["bater", "těl"], nepocitat_bez_opravy: true, bez_opravy_slova: ["Diagnostik", "Zásilkovn", "Poštovn", "Doprav", "DPD", "PPL"], email: null, posledni_sync_at: ted.toISOString(), mesicni_castka: 15, mesicni_mena: "USD" },
      statusy_servisu: ["Přijato", "V opravě", "Připraveno k převzetí", "Vydáno"], vyuctovani, polozky,
    },
    cekajici: { pocet: 5, s_cenou: 4, zaklad: 7400, provize: 555, podle_stavu: [{ stav: "V opravě", pocet: 3, provize: 330 }, { stav: "Přijato", pocet: 2, provize: 225 }] },
  };
}
function polozka(z: Partial<PolozkaProvize> & { id: number; kod: string }): PolozkaProvize {
  return { poradi: 0, zaklad: 0, provize: 0, status: "Vydáno", stav_ted: "Vydáno", zarizeni: null, poznamka: null, zaklad_plny: null, pocitat_vse: false, zapsano_at: new Date().toISOString(), vyuctovani_id: null, vyrazeno: false, importovano: false, ke_kontrole: false, nejasne_opravy: null, rucni_zaklad: null, zkontrolovano_at: null, zaklad_auto: null, opravy: null, ...z };
}
