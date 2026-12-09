/**
 * Spotřeba Supabase vůči kvótám tarifu Pro – čistá logika (bez Reactu a sítě).
 *
 * Data: owner_supabase_kvoty() (migrace 20270102090000) = kvóty, fakturační cyklus 18.–18.,
 * živé hodnoty z DB (velikost DB, úložiště, odhad MAU) a denní měření z workflow
 * supabase-kvoty.yml (Management API). Projekce do konce cyklu je stejná jako v SQL
 * (jobi_supabase_kvoty_zapis), aby admin a e-mail hlídače ukazovaly totéž:
 *   - kumulativní metriky (egress, MAU, volání…): hodnota / uplynulý podíl cyklu,
 *     první den cyklu se neextrapoluje (příliš krátký vzorek) – projekce = hodnota;
 *   - stavové metriky (úložiště, DB, špička spojení): projekce = současná hodnota.
 * Hranice upozornění 80 % projekce, nad 100 % „problém“ (spend cap).
 */
import type { Ton } from "../prehled";

export const HRANICE_UPOZORNENI = 0.8;
/** Měření starší než tohle (denní workflow + rezerva) se označí jako staré. */
export const STARE_MERENI_H = 36;

export type KvotaDef = { klic: string; nazev: string; kvota: number; jednotka: "bajty" | "pocet"; druh: "kumulativni" | "stav"; uctujeOd?: string };
export type Sluzba = { klic: string; nazev: string; hodnota: string; stav: "ok" | "pozor" | "problem" | "nezname"; detail: string | null };
export type MereniKvot = { mereno: string; cyklusOd: string; zdroj: "management_api" | "databaze"; metriky: Record<string, number | null>; chyba: string | null; sluzby?: Sluzba[] };
export type KvotyData = { ted: string; cyklusOd: string; cyklusDo: string; kvoty: KvotaDef[]; ziva: Record<string, number | null>; mereni: MereniKvot[] };

export type RadekKvoty = KvotaDef & {
  hodnota: number | null;
  /** Kdy byla hodnota změřena (u živých metrik z DB = teď). */
  mereno: string | null;
  zdroj: "api" | "databaze" | null;
  projekce: number | null;
  podil: number | null;
  podilProjekce: number | null;
  ton: Ton | "nezname";
  poznamka: string | null;
};

/** Metriky, které umí změřit i databáze; bere se vyšší z měření a živé hodnoty (konzervativně). */
const ZIVE = new Set(["db", "storage", "mau"]);
/** Metriky, které scoped token (dokumentované /v1 API) nezměří – jen dashboard → Usage. */
export const NEZJISTITELNE = new Set(["egress", "cached_egress", "realtime_zpravy", "realtime_spojeni", "logy"]);

/** Podíl uplynulého cyklu v okamžiku t (0–1). */
export function podilCyklu(od: string, doo: string, t: string): number {
  const a = new Date(od).getTime(), b = new Date(doo).getTime(), x = new Date(t).getTime();
  return Math.min(1, Math.max(0, (x - a) / (b - a)));
}

/** Projekce do konce cyklu – stejný vzorec jako v SQL. */
export function projekce(def: Pick<KvotaDef, "druh">, hodnota: number, podil: number): number {
  if (def.druh !== "kumulativni" || podil < 1 / 30) return hodnota;
  return Math.max(hodnota, hodnota / podil);
}

export function vyhodnotKvoty(d: KvotyData): RadekKvoty[] {
  const ted = d.ted;
  const vCyklu = d.mereni.filter((m) => new Date(m.cyklusOd).getTime() === new Date(d.cyklusOd).getTime());
  const posledni = vCyklu.at(-1) ?? null;
  // Poslední měření, kde metriky dodalo API (/v1 logy).
  const posledniApi = [...vCyklu].reverse().find((m) => m.zdroj === "management_api") ?? null;

  return d.kvoty.map((def): RadekKvoty => {
    const zMereni = posledniApi?.metriky[def.klic] ?? (ZIVE.has(def.klic) ? posledni?.metriky[def.klic] ?? null : null);
    const casMereni = posledniApi?.metriky[def.klic] != null ? posledniApi.mereno : posledni?.mereno ?? null;
    const ziva = ZIVE.has(def.klic) ? d.ziva[def.klic] ?? null : null;

    let hodnota: number | null = null, mereno: string | null = null, zdroj: RadekKvoty["zdroj"] = null;
    if (ziva !== null && (zMereni === null || ziva >= zMereni)) { hodnota = ziva; mereno = ted; zdroj = "databaze"; }
    else if (zMereni !== null) { hodnota = zMereni; mereno = casMereni; zdroj = posledniApi?.metriky[def.klic] != null ? "api" : "databaze"; }

    const neuctuje = def.uctujeOd ? new Date(d.cyklusDo).getTime() <= new Date(def.uctujeOd).getTime() : false;
    if (hodnota === null || mereno === null) {
      return { ...def, hodnota: null, mereno: null, zdroj: null, projekce: null, podil: null, podilProjekce: null, ton: "nezname", poznamka: NEZJISTITELNE.has(def.klic) ? "nezjištěno – /v1 API se scoped tokenem tuhle metriku nevrací; ověř v dashboardu → Usage" : "nezjištěno – zatím bez měření" };
    }
    const p = projekce(def, hodnota, podilCyklu(d.cyklusOd, d.cyklusDo, mereno));
    const podil = hodnota / def.kvota, podilProjekce = p / def.kvota;
    const poznamky: string[] = [];
    let ton: RadekKvoty["ton"] = podilProjekce >= 1 ? "problem" : podilProjekce >= HRANICE_UPOZORNENI ? "pozor" : "ok";
    if (neuctuje) { ton = "klid"; poznamky.push(`účtuje se od ${new Date(def.uctujeOd!).toLocaleDateString("cs-CZ")}`); }
    if (zdroj === "api" && (new Date(ted).getTime() - new Date(mereno).getTime()) / 3_600_000 > STARE_MERENI_H) poznamky.push("měření je starší než 36 h");
    if (def.klic === "mau" && zdroj === "databaze") poznamky.push("odhad z přihlášení");
    if (def.klic === "edge" && zdroj === "api") poznamky.push("odhad z logů: průměr celých dní × dny cyklu");
    return { ...def, hodnota, mereno, zdroj, projekce: p, podil, podilProjekce, ton, poznamka: poznamky.join(" · ") || null };
  });
}

/** Stav posledního běhu workflow (pro hlášku nad tabulkou). */
export function stavMereni(d: KvotyData): { posledni: MereniKvot | null; posledniApi: MereniKvot | null; stare: boolean } {
  const posledni = d.mereni.at(-1) ?? null;
  const posledniApi = [...d.mereni].reverse().find((m) => m.zdroj === "management_api") ?? null;
  const stare = !posledniApi || (new Date(d.ted).getTime() - new Date(posledniApi.mereno).getTime()) / 3_600_000 > STARE_MERENI_H;
  return { posledni, posledniApi, stare };
}

/** Lidský zápis hodnoty: bajty v GB (10^9, jako fakturace Supabase), počty s mezerami. */
export function hodnotaKvoty(jednotka: KvotaDef["jednotka"], v: number | null): string {
  if (v === null) return "–";
  if (jednotka === "pocet") return Math.round(v).toLocaleString("cs-CZ");
  const gb = v / 1e9;
  if (gb < 1) return `${Math.round(v / 1e6).toLocaleString("cs-CZ")} MB`;
  return `${gb.toLocaleString("cs-CZ", { maximumFractionDigits: gb < 10 ? 2 : 1 })} GB`;
}

/** Ostatní služby z posledního měření, nejhorší nahoře. */
export function sluzbyZMereni(d: KvotyData): { sluzby: Sluzba[]; mereno: string | null } {
  const m = d.mereni.at(-1);
  const poradi = { problem: 0, pozor: 1, nezname: 2, ok: 3 } as const;
  const sluzby = [...(m?.sluzby ?? [])].sort((a, b) => (poradi[a.stav] ?? 2) - (poradi[b.stav] ?? 2));
  return { sluzby, mereno: m?.mereno ?? null };
}
