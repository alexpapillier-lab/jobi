/**
 * Provize (Peníze → Provize) – čistá pravidla bez Reactu a sítě (testy v provize.test.ts).
 *
 * Tři oddělené kroky, které se nikdy nesčítají:
 *  1. VÝPOČET    – položky z cen zakázek × sazba (provize_polozky): nevyúčtované, ke kontrole,
 *                  vyřazené, vyloučené opravami, ruční a měsíční položky;
 *  2. VYÚČTOVÁNÍ – uzavřené součty (provize_vyuctovani); značka „vyplaceno“ je jen ruční poznámka;
 *  3. PŘIJATO    – skutečně doložené peníze (provize_prijmy: kdy, kolik, jak).
 *
 * Sazby ani výpočet provize se tady nemění – počítá je databáze (provize_synchronizuj).
 */
import { jePolozkaBezZakazky, jeRucniPolozka } from "../../lib/provizeRucni";
import { rozhodnuti, type RozhodnutiProvize } from "../../lib/provizeKontrola";
import { jeAutomatickyDuvod } from "../../lib/provizeBezOpravy";
import { stavVyuctovani, type ProvizePrijem, type StavVyuctovani } from "../ekonomika/model";

export type NastaveniProvizi = {
  service_id: string; zapnuto: boolean; sazba: number; statusy: string[]; od: string | null; filtr: string | null;
  v_platbe?: boolean; jen_z_objednavek?: boolean; vylouceny_opravy: string[] | null; vyloucena_zarizeni?: string[] | null;
  /** Nepočítat zakázky, na kterých je jen diagnostika / doprava (bez_opravy_slova). Chybí = starší databáze. */
  nepocitat_bez_opravy?: boolean; bez_opravy_slova?: string[] | null; email: string | null; posledni_sync_at: string | null;
  mesicni_castka?: number | null; mesicni_mena?: string;
};
export type PolozkaProvize = {
  id: number; kod: string; poradi: number; zaklad: number; provize: number; status: string | null; stav_ted: string | null;
  zarizeni: string | null; poznamka: string | null; zaklad_plny: number | null; pocitat_vse: boolean; zapsano_at: string;
  vyuctovani_id: number | null; vyrazeno: boolean; importovano: boolean; ke_kontrole: boolean; nejasne_opravy: string[] | null;
  rucni_zaklad: number | null; zkontrolovano_at: string | null; zaklad_auto: number | null;
  opravy: { nazev: string | null; cena: number | string | null; pocita: boolean; nejasna: boolean }[] | null;
};
export type VyuctovaniProvizi = { id: number; oznaceni: string; pocet: number; soucet_zaklad: number; soucet_provize: number; importovano: boolean; created_at: string; vyplaceno_at: string | null };
export type PrehledProvizi = { nastaveni: NastaveniProvizi | null; statusy_servisu: string[]; vyuctovani: VyuctovaniProvizi[]; polozky: PolozkaProvize[] };
export type Cekajici = { pocet: number; s_cenou: number; zaklad: number; provize: number; podle_stavu: { stav: string; pocet: number; provize: number }[] };

/** Druh položky pro zobrazení. */
export type DruhPolozky = "zakazka" | "rucni" | "mesicni";
export const druhPolozky = (p: Pick<PolozkaProvize, "kod">): DruhPolozky => (jeRucniPolozka(p.kod) ? "rucni" : jePolozkaBezZakazky(p.kod) ? "mesicni" : "zakazka");

/**
 * Zakázka, u které vyloučené opravy sebraly celý základ nebo která je bez opravy (jen diagnostika /
 * doprava) – nebo kde majitel vyloučení přebil (stejně jako původní panel).
 */
export const jeVyloucena = (p: PolozkaProvize) => p.poradi === 0 && (jeAutomatickyDuvod(p.poznamka) || p.pocitat_vse || p.rucni_zaklad != null);

/** Vyřazeno automaticky: zbyly jen vyloučené opravy, nebo zakázka bez opravy (provize 0). Ostatní vyřazené vyřadil člověk. */
export const jeVyrazenaAutomaticky = (p: PolozkaProvize) => p.vyrazeno && jeAutomatickyDuvod(p.poznamka);

export type Filtr = "nevyuctovane" | "kontrola" | "vyloucene" | "vyrazene" | "vse" | number;

export function filtrujPolozky(polozky: readonly PolozkaProvize[], filtr: Filtr, dotaz: string): PolozkaProvize[] {
  const q = dotaz.trim().toLowerCase();
  return polozky.filter((p) => {
    if (filtr === "nevyuctovane" && p.vyuctovani_id !== null) return false;
    if (filtr === "kontrola" && !(p.ke_kontrole && p.vyuctovani_id === null)) return false;
    if (filtr === "vyloucene" && !jeVyloucena(p)) return false;
    if (filtr === "vyrazene" && !p.vyrazeno) return false;
    if (typeof filtr === "number" && p.vyuctovani_id !== filtr) return false;
    return !q || p.kod.toLowerCase().includes(q) || (p.zarizeni ?? "").toLowerCase().includes(q) || (p.poznamka ?? "").toLowerCase().includes(q);
  });
}

export type KrokVypocet = {
  /** Půjde do příštího vyúčtování (nevyúčtované, nevyřazené, rozhodnuté). */
  kVyuctovani: { pocet: number; zaklad: number; provize: number };
  /** Čeká na rozhodnutí u nejasných položek – do vyúčtování nejde. */
  keKontrole: number;
  vyrazeno: { pocet: number; provize: number };
  /** Rozpad `vyrazeno`: ručně vyřazené a automaticky vyřazené (jen vyloučené opravy, bez opravy). */
  vyrazenoRucne: { pocet: number; provize: number };
  vyrazenoAutomaticky: number;
  rucnich: number;
  nevyuctovanych: number;
};
export type RadekVyuctovani = VyuctovaniProvizi & { stav: StavVyuctovani; prijato: number; zbyva: number; jenZnacka: boolean };
export type KrokVyuctovani = { radky: RadekVyuctovani[]; vyuctovano: number; cekaNaDoklad: number; jenZnackou: number; nevyplacenych: number };

/** Krok 1: co je spočtené a půjde do vyúčtování. */
export function krokVypocet(polozky: readonly PolozkaProvize[]): KrokVypocet {
  const nev = polozky.filter((p) => p.vyuctovani_id === null);
  const k = nev.filter((p) => !p.vyrazeno && !p.ke_kontrole);
  const vyr = nev.filter((p) => p.vyrazeno);
  const sum = (a: readonly PolozkaProvize[], f: (p: PolozkaProvize) => number) => Math.round(a.reduce((s, p) => s + f(p), 0) * 100) / 100;
  return {
    kVyuctovani: { pocet: k.length, zaklad: sum(k, (p) => Number(p.zaklad)), provize: sum(k, (p) => Number(p.provize)) },
    keKontrole: nev.filter((p) => p.ke_kontrole).length,
    vyrazeno: { pocet: vyr.length, provize: sum(vyr, (p) => Number(p.provize)) },
    vyrazenoRucne: { pocet: vyr.filter((p) => !jeVyrazenaAutomaticky(p)).length, provize: sum(vyr.filter((p) => !jeVyrazenaAutomaticky(p)), (p) => Number(p.provize)) },
    vyrazenoAutomaticky: vyr.filter(jeVyrazenaAutomaticky).length,
    rucnich: nev.filter((p) => druhPolozky(p) !== "zakazka").length,
    nevyuctovanych: nev.length,
  };
}

/**
 * Krok 2: vyúčtování a jejich doložení. `jenZnacka` = označené „vyplaceno“, ale bez zápisu
 * přijetí – v Ekonomice to NENÍ příjem (značka neříká kdy ani kolik).
 */
export function krokVyuctovani(vyuctovani: readonly VyuctovaniProvizi[], prijmy: readonly ProvizePrijem[]): KrokVyuctovani {
  const radky = vyuctovani.map((v) => {
    const s = stavVyuctovani({ id: v.id, serviceId: "", oznaceni: v.oznaceni, soucetProvize: Number(v.soucet_provize), createdAt: v.created_at, vyplacenoAt: v.vyplaceno_at }, prijmy);
    return { ...v, ...s, jenZnacka: !!v.vyplaceno_at && s.stav !== "prijato" };
  }).sort((a, b) => b.created_at.localeCompare(a.created_at));
  return {
    radky,
    vyuctovano: radky.reduce((s, r) => s + Number(r.soucet_provize), 0),
    cekaNaDoklad: radky.reduce((s, r) => s + r.zbyva, 0),
    jenZnackou: radky.filter((r) => r.jenZnacka).reduce((s, r) => s + r.zbyva, 0),
    nevyplacenych: radky.filter((r) => !r.vyplaceno_at).length,
  };
}

/** Stav rozhodnutí u nejasné zakázky (převzato z původního panelu – stejná pravidla). */
export const stavRozhodnuti = (p: PolozkaProvize): RozhodnutiProvize => rozhodnuti(p);

/**
 * Výchozí servis na Provizích: zapnutý s největší nevyúčtovanou provizí (z položek Ekonomiky),
 * při shodě první v seznamu; bez zapnutých první v seznamu. Nic natvrdo, jen z dat.
 */
export function vychoziServisProvizi(
  servisy: readonly { serviceId: string; zapnuto: boolean }[],
  polozky: readonly { serviceId: string; provize: number; vyuctovaniId: number | null; vyrazeno: boolean }[],
): string | null {
  const zapnute = servisy.filter((s) => s.zapnuto);
  if (zapnute.length === 0) return servisy[0]?.serviceId ?? null;
  const nev = new Map<string, number>();
  for (const p of polozky) if (!p.vyrazeno && p.vyuctovaniId === null) nev.set(p.serviceId, (nev.get(p.serviceId) ?? 0) + Number(p.provize));
  let nej = zapnute[0];
  for (const s of zapnute) if ((nev.get(s.serviceId) ?? 0) > (nev.get(nej.serviceId) ?? 0)) nej = s;
  return nej.serviceId;
}
