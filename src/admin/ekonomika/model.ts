/**
 * Ekonomika Jobi – čistá pravidla bez Reactu a sítě (testy v ekonomika.test.ts).
 *
 * Tři pohledy, které se nikdy nesčítají dohromady:
 *  - PENĚŽNÍ (cash): kdy peníze skutečně přišly / odešly – přijaté platby, uhrazené náklady;
 *  - MANAŽERSKÝ: k jakému období se příjem / náklad vztahuje – předepsané předplatné,
 *    náklady podle období (roční licence volitelně rozpočítaná do měsíců);
 *  - STAV K DNEŠKU: pohledávky, náklady k úhradě, očekávané a nepotvrzené položky.
 *
 * Nejde o účetní ani daňový výsledek. Odhad se nikdy neukazuje jako přesná částka.
 */
import { jePoSplatnosti, posunMesic, type Mesic, type Povinnost } from "../finance/model";

export type { Mesic };

// ── Období ─────────────────────────────────────────────────────────────────

export type DruhObdobi = "mesic" | "ctvrtleti" | "rok" | "vlastni";
export type Obdobi = { druh: DruhObdobi; od: Mesic; do: Mesic; nazev: string };

const MESICE = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];
const JE_MESIC = /^\d{4}-(0[1-9]|1[0-2])$/;
export const mesicZIso = (iso: string): Mesic => iso.slice(0, 7);
export const nazevMesice = (m: Mesic, kratce = false) => {
  const [r, mm] = m.split("-").map(Number);
  return kratce ? `${mm}/${String(r).slice(2)}` : `${MESICE[mm - 1]} ${r}`;
};
export function mesiceMezi(od: Mesic, doM: Mesic): Mesic[] {
  const out: Mesic[] = [];
  for (let m = od; m <= doM && out.length < 600; m = posunMesic(m, 1)) out.push(m);
  return out;
}
export const mesiceObdobi = (o: Obdobi) => mesiceMezi(o.od, o.do);
const mesicDnes = (d: Date): Mesic => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

/** Období z parametrů adresy (o = druh, k = kotevní měsíc, od/do = vlastní). Neplatné → aktuální měsíc. */
export function obdobiZParametru(par: Record<string, string | undefined>, dnes: Date): Obdobi {
  const druh: DruhObdobi = par.o === "ctvrtleti" || par.o === "rok" || par.o === "vlastni" ? par.o : "mesic";
  const k = par.k && JE_MESIC.test(par.k) ? par.k : mesicDnes(dnes);
  if (druh === "vlastni") {
    const od = par.od && JE_MESIC.test(par.od) ? par.od : posunMesic(k, -2);
    const doM = par.do && JE_MESIC.test(par.do) ? par.do : k;
    const [a, b] = od <= doM ? [od, doM] : [doM, od];
    const b2 = mesiceMezi(a, b).length > 36 ? posunMesic(a, 35) : b;
    return { druh, od: a, do: b2, nazev: `${nazevMesice(a, true)} – ${nazevMesice(b2, true)}` };
  }
  return obdobiKolem(druh, k);
}

export function obdobiKolem(druh: Exclude<DruhObdobi, "vlastni">, k: Mesic): Obdobi {
  const [r, m] = k.split("-").map(Number);
  if (druh === "rok") return { druh, od: `${r}-01`, do: `${r}-12`, nazev: `rok ${r}` };
  if (druh === "ctvrtleti") {
    const q = Math.floor((m - 1) / 3);
    const od = `${r}-${String(q * 3 + 1).padStart(2, "0")}`;
    return { druh, od, do: posunMesic(od, 2), nazev: `${q + 1}. čtvrtletí ${r}` };
  }
  return { druh: "mesic", od: k, do: k, nazev: nazevMesice(k) };
}

/** Stejně dlouhé období bezprostředně před zadaným (srovnání). */
export function predchoziObdobi(o: Obdobi): Obdobi {
  const n = mesiceObdobi(o).length;
  if (o.druh !== "vlastni") return obdobiKolem(o.druh, posunMesic(o.od, -n));
  const od = posunMesic(o.od, -n), doM = posunMesic(o.od, -1);
  return { druh: "vlastni", od, do: doM, nazev: `${nazevMesice(od, true)} – ${nazevMesice(doM, true)}` };
}
export const posunObdobi = (o: Obdobi, smer: 1 | -1): Obdobi => {
  const n = mesiceObdobi(o).length;
  if (o.druh === "vlastni") { const od = posunMesic(o.od, smer * n), doM = posunMesic(o.do, smer * n); return { druh: "vlastni", od, do: doM, nazev: `${nazevMesice(od, true)} – ${nazevMesice(doM, true)}` }; }
  return obdobiKolem(o.druh, posunMesic(o.od, smer * n));
};
/** Hranice období jako ISO data [od, doExkluzivne). */
export const hraniceObdobi = (o: Obdobi) => ({ od: `${o.od}-01`, doEx: `${posunMesic(o.do, 1)}-01` });
const vObdobi = (iso: string | null, o: Obdobi) => !!iso && iso.slice(0, 7) >= o.od && iso.slice(0, 7) <= o.do;

// ── Náklady ────────────────────────────────────────────────────────────────

export type StavNakladu = "ocekavany" | "k_uhrade" | "uhrazeny" | "storno";
export const POPIS_STAVU_NAKLADU: Record<StavNakladu, string> = { ocekavany: "Očekávaný", k_uhrade: "K úhradě", uhrazeny: "Uhrazený", storno: "Stornovaný" };
export type KurzZdroj = "czk" | "banka" | "cnb" | "rucne";
export const POPIS_KURZU: Record<KurzZdroj, string> = { czk: "v Kč", banka: "částka z výpisu", cnb: "kurz ČNB", rucne: "ruční kurz" };
export type DphRezim = "bez_dph" | "vcetne_dph" | "reverse_charge" | "osvobozeno";
export const POPIS_DPH: Record<DphRezim, string> = { bez_dph: "Neplátce / bez DPH", vcetne_dph: "Včetně DPH", reverse_charge: "Přenesená daňová povinnost", osvobozeno: "Osvobozeno" };

export type Kategorie = { id: string; kod: string | null; nazev: string; poradi: number; rozpocet: number | null; aktivni: boolean };
export type Dodavatel = { id: string; nazev: string; aktivni: boolean };
export type Perioda = "mesic" | "ctvrtleti" | "rok";
export const POPIS_PERIODY: Record<Perioda, string> = { mesic: "měsíčně", ctvrtleti: "čtvrtletně", rok: "ročně" };
export const MESICU_PERIODY: Record<Perioda, number> = { mesic: 1, ctvrtleti: 3, rok: 12 };

export type Pravidelny = {
  id: string; nazev: string; dodavatelId: string | null; kategorieId: string; perioda: Perioda;
  druhCastky: "pevna" | "variabilni"; castka: number | null; mena: string; dalsiPlatba: string;
  rozpocitat: boolean; serviceId: string | null; aktivni: boolean; dphRezim: DphRezim; dphSazba: number | null; poznamka: string | null;
};

export type Naklad = {
  id: string; pravidelnyId: string | null; dodavatelId: string | null; kategorieId: string;
  nazev: string; popis: string | null; druh: "jednorazovy" | "pravidelny"; stav: StavNakladu;
  castka: number | null; mena: string; castkaCzk: number | null; kurz: number | null; kurzZdroj: KurzZdroj | null; kurzDatum: string | null;
  dokladPrijat: string | null; uhrazeno: string | null; obdobiOd: string; obdobiDo: string; rozpocitat: boolean;
  serviceId: string | null; dphRezim: DphRezim; dphSazba: number | null; poznamka: string | null; dokladCesta: string | null;
  opravaDuvod: string | null; createdAt: string;
};

/** Částka v Kč: uložená (zaplacená / přepočtená), u Kč přímo částka; jinak neznámá (null). */
export function czk(n: Pick<Naklad, "castkaCzk" | "castka" | "mena">): number | null {
  if (n.castkaCzk !== null) return n.castkaCzk;
  if (n.mena === "CZK" && n.castka !== null) return n.castka;
  return null;
}

/**
 * Manažerské rozložení nákladu do měsíců: s „rozpočítat“ rovnoměrně přes období
 * (roční licence = 1/12 měsíčně), jinak celé do prvního měsíce období.
 */
export function rozlozeni(n: Pick<Naklad, "obdobiOd" | "obdobiDo" | "rozpocitat">, castka: number): Map<Mesic, number> {
  const mesice = n.rozpocitat ? mesiceMezi(mesicZIso(n.obdobiOd), mesicZIso(n.obdobiDo)) : [mesicZIso(n.obdobiOd)];
  const podil = castka / mesice.length;
  return new Map(mesice.map((m) => [m, podil]));
}

/** Manažerská částka nákladu připadající na období (bez stornovaných). */
export function vObdobiManazersky(n: Naklad, o: Obdobi): number | null {
  if (n.stav === "storno") return 0;
  const c = czk(n);
  if (c === null) return null;
  let s = 0;
  for (const [m, v] of rozlozeni(n, c)) if (m >= o.od && m <= o.do) s += v;
  return s;
}
const zasahuje = (n: Naklad, o: Obdobi) => {
  const od = mesicZIso(n.obdobiOd), doM = n.rozpocitat ? mesicZIso(n.obdobiDo) : od;
  return od <= o.do && doM >= o.od;
};

export type Fixnost = "fixni" | "variabilni" | "jednorazovy";
export const POPIS_FIXNOSTI: Record<Fixnost, string> = { fixni: "Fixní (pravidelné, pevná částka)", variabilni: "Variabilní (pravidelné, mění se)", jednorazovy: "Jednorázové" };
export function fixnost(n: Pick<Naklad, "pravidelnyId" | "druh">, pravidelne: ReadonlyMap<string, Pravidelny>): Fixnost {
  if (n.druh !== "pravidelny") return "jednorazovy";
  const p = n.pravidelnyId ? pravidelne.get(n.pravidelnyId) : undefined;
  return p?.druhCastky === "variabilni" ? "variabilni" : "fixni";
}

export type SouhrnNakladu = {
  /** Peněžní pohled: uhrazené náklady podle data úhrady. */
  zaplaceno: number;
  /** Manažerský pohled: doložené náklady (k úhradě + uhrazené) připadající na období. */
  evidovano: number;
  /** Očekávané (nepotvrzené) položky období se známou částkou – NEjsou v `evidovano`. */
  ocekavano: number;
  ocekavanychBezCastky: number;
  /** K úhradě (doklad je, peníze neodešly) – k dnešku, bez ohledu na období. */
  kUhrade: { castka: number; pocet: number };
  /** Položky období v cizí měně bez přepočtu na Kč. */
  neprepoctenych: number;
  poKategoriich: Map<string, number>;
  poDodavatelich: Map<string | null, number>;
  podleFixnosti: Record<Fixnost, number>;
  /** Přímo přiřazené servisům (doložené). */
  servisum: number;
  /** Ukončené měsíce období bez jediného evidovaného nákladu. */
  mesiceBezNakladu: Mesic[];
  /** Upozornění na neúplnost (prázdné = evidence vypadá úplná). */
  neuplnost: string[];
};

export function souhrnNakladu(naklady: readonly Naklad[], pravidelne: ReadonlyMap<string, Pravidelny>, o: Obdobi, dnes: Date): SouhrnNakladu {
  const s: SouhrnNakladu = { zaplaceno: 0, evidovano: 0, ocekavano: 0, ocekavanychBezCastky: 0, kUhrade: { castka: 0, pocet: 0 }, neprepoctenych: 0, poKategoriich: new Map(), poDodavatelich: new Map(), podleFixnosti: { fixni: 0, variabilni: 0, jednorazovy: 0 }, servisum: 0, mesiceBezNakladu: [], neuplnost: [] };
  const mesiceSNakladem = new Set<Mesic>();
  const tento = mesicDnes(dnes);
  let nepotvrzenychPo = 0;
  for (const n of naklady) {
    if (n.stav === "storno") continue;
    if (n.stav === "uhrazeny" && vObdobi(n.uhrazeno, o)) s.zaplaceno += n.castkaCzk ?? 0;
    if (n.stav === "k_uhrade") { s.kUhrade.pocet++; s.kUhrade.castka += czk(n) ?? 0; }
    if (!zasahuje(n, o)) continue;
    const c = vObdobiManazersky(n, o);
    if (n.stav === "ocekavany") {
      if (c === null) s.ocekavanychBezCastky++; else s.ocekavano += c;
      if (mesicZIso(n.obdobiOd) < tento) nepotvrzenychPo++;
      continue;
    }
    if (c === null) { s.neprepoctenych++; continue; }
    s.evidovano += c;
    s.poKategoriich.set(n.kategorieId, (s.poKategoriich.get(n.kategorieId) ?? 0) + c);
    s.poDodavatelich.set(n.dodavatelId, (s.poDodavatelich.get(n.dodavatelId) ?? 0) + c);
    s.podleFixnosti[fixnost(n, pravidelne)] += c;
    if (n.serviceId) s.servisum += c;
    for (const [m] of rozlozeni(n, 1)) mesiceSNakladem.add(m);
  }
  s.mesiceBezNakladu = mesiceObdobi(o).filter((m) => m < tento && !mesiceSNakladem.has(m));
  if (!naklady.some((n) => n.stav !== "storno")) s.neuplnost.push("Evidence nákladů je prázdná – výsledek a marže by byly nadsazené, proto se nepočítají.");
  else {
    if (s.mesiceBezNakladu.length) s.neuplnost.push(`Bez evidovaného nákladu: ${s.mesiceBezNakladu.map((m) => nazevMesice(m)).join(", ")}.`);
    if (nepotvrzenychPo) s.neuplnost.push(`${nepotvrzenychPo} ${nepotvrzenychPo === 1 ? "očekávaná platba z minulých měsíců čeká" : "očekávaných plateb z minulých měsíců čeká"} na potvrzení.`);
    if (s.neprepoctenych) s.neuplnost.push(`${s.neprepoctenych} ${s.neprepoctenych === 1 ? "náklad v cizí měně nemá" : "nákladů v cizí měně nemá"} přepočet na Kč.`);
    if (s.ocekavanychBezCastky) s.neuplnost.push(`${s.ocekavanychBezCastky} ${s.ocekavanychBezCastky === 1 ? "variabilní platba nemá" : "variabilních plateb nemá"} částku.`);
  }
  return s;
}

/**
 * Je výsledek období jen předběžný? Ano, když je evidence nákladů neúplná, období ještě
 * neskončilo, nebo v něm čekají očekávané (nepotvrzené) náklady. Předběžný výsledek se
 * ukazuje jako „předběžný“ a marže v procentech se nezobrazuje – jinak by chybějící
 * náklady vypadaly jako potvrzená vysoká marže.
 */
export function uplnostVysledku(n: SouhrnNakladu, o: Obdobi, dnes: Date): { predbezny: boolean; duvody: string[] } {
  const duvody = [...n.neuplnost];
  if (o.do >= mesicDnes(dnes)) duvody.push("Období ještě probíhá – část nákladů přijde až na konci měsíce.");
  if (n.ocekavano > 0 || n.ocekavanychBezCastky > 0) duvody.push(`Očekávané nepotvrzené náklady${n.ocekavano > 0 ? ` (≈ ${Math.round(n.ocekavano).toLocaleString("cs-CZ")} Kč)` : ""} ve výsledku nejsou.`);
  return { predbezny: duvody.length > 0, duvody: [...new Set(duvody)] };
}

/** Manažerské náklady po měsících (doložené / očekávané) – trend. */
export function nakladyPoMesicich(naklady: readonly Naklad[], mesice: readonly Mesic[]): { mesic: Mesic; evidovano: number; ocekavano: number; poKategoriich: Map<string, number> }[] {
  const idx = new Map(mesice.map((m, i) => [m, i]));
  const out = mesice.map((mesic) => ({ mesic, evidovano: 0, ocekavano: 0, poKategoriich: new Map<string, number>() }));
  for (const n of naklady) {
    if (n.stav === "storno") continue;
    const c = czk(n);
    if (c === null) continue;
    for (const [m, v] of rozlozeni(n, c)) {
      const i = idx.get(m);
      if (i === undefined) continue;
      if (n.stav === "ocekavany") out[i].ocekavano += v;
      else { out[i].evidovano += v; out[i].poKategoriich.set(n.kategorieId, (out[i].poKategoriich.get(n.kategorieId) ?? 0) + v); }
    }
  }
  return out;
}

/** Výhled pravidelných nákladů: existující očekávané položky + projekce šablon (bez duplicit). */
/** Poslední skutečně použitý kurz každé měny (z uložených přepočtů) – jen pro ODHAD výhledu. */
export function posledniKurzy(naklady: readonly Naklad[]): Map<string, number> {
  const m = new Map<string, { kurz: number; kdy: string }>();
  for (const n of naklady) {
    if (n.mena === "CZK" || n.stav === "storno" || n.castkaCzk === null || !n.castka) continue;
    const kdy = n.kurzDatum ?? n.uhrazeno ?? n.obdobiOd;
    const p = m.get(n.mena);
    if (!p || p.kdy < kdy) m.set(n.mena, { kurz: n.castkaCzk / n.castka, kdy });
  }
  return new Map([...m].map(([k, v]) => [k, v.kurz]));
}

export type VyhledMesice = { mesic: Mesic; castka: number; odhadem: number; neznamych: number; polozky: { nazev: string; castka: number | null; mena: string; zdroj: "polozka" | "sablona" }[] };
/**
 * Výhled pravidelných nákladů: existující očekávané položky + projekce šablon (bez duplicit).
 * `castka` = známé Kč; `odhadem` = cizí měna přepočtená posledním použitým kurzem (≈, v `castka` je zahrnutá).
 */
export function vyhledPravidelnych(pravidelne: readonly Pravidelny[], naklady: readonly Naklad[], mesice: readonly Mesic[], kurzy: ReadonlyMap<string, number> = new Map()): VyhledMesice[] {
  const out: VyhledMesice[] = mesice.map((mesic) => ({ mesic, castka: 0, odhadem: 0, neznamych: 0, polozky: [] }));
  const pridej = (o: VyhledMesice, castka: number | null, mena: string, czkZnama: number | null) => {
    if (czkZnama !== null) { o.castka += czkZnama; return; }
    const k = kurzy.get(mena);
    if (castka !== null && k) { o.castka += castka * k; o.odhadem += castka * k; } else o.neznamych++;
  };
  const idx = new Map(mesice.map((m, i) => [m, i]));
  const kryto = new Set<string>();
  for (const n of naklady) {
    if (!n.pravidelnyId || n.stav === "storno") continue;
    kryto.add(`${n.pravidelnyId}|${mesicZIso(n.obdobiOd)}`);
    const i = idx.get(mesicZIso(n.obdobiOd));
    if (i === undefined || n.stav === "uhrazeny") continue;
    out[i].polozky.push({ nazev: n.nazev, castka: n.castka, mena: n.mena, zdroj: "polozka" });
    pridej(out[i], n.castka, n.mena, czk(n));
  }
  const posledni = mesice[mesice.length - 1];
  for (const p of pravidelne) {
    if (!p.aktivni) continue;
    for (let m = mesicZIso(p.dalsiPlatba), k = 0; m <= posledni && k < 60; m = posunMesic(m, MESICU_PERIODY[p.perioda]), k++) {
      const i = idx.get(m);
      if (i === undefined || kryto.has(`${p.id}|${m}`)) continue;
      out[i].polozky.push({ nazev: p.nazev, castka: p.castka, mena: p.mena, zdroj: "sablona" });
      pridej(out[i], p.castka, p.mena, p.mena === "CZK" ? p.castka : null);
    }
  }
  return out;
}

/** Významné změny kategorie: poslední ukončený měsíc proti průměru 3 předchozích (≥ 30 % a ≥ 500 Kč). */
export function vyznamneZmeny(rada: ReturnType<typeof nakladyPoMesicich>, kategorie: readonly Kategorie[]): { kategorieId: string; nazev: string; ted: number; obvykle: number; zmena: number }[] {
  if (rada.length < 4) return [];
  const ted = rada[rada.length - 1], pred = rada.slice(-4, -1);
  const out: { kategorieId: string; nazev: string; ted: number; obvykle: number; zmena: number }[] = [];
  for (const k of kategorie) {
    const t = ted.poKategoriich.get(k.id) ?? 0;
    const obvykle = pred.reduce((a, r) => a + (r.poKategoriich.get(k.id) ?? 0), 0) / pred.length;
    const rozdil = t - obvykle;
    if (Math.abs(rozdil) >= 500 && (obvykle === 0 || Math.abs(rozdil) / obvykle >= 0.3)) out.push({ kategorieId: k.id, nazev: k.nazev, ted: t, obvykle, zmena: rozdil });
  }
  return out.sort((a, b) => Math.abs(b.zmena) - Math.abs(a.zmena));
}

/** Kategorie, které v měsíci překročily měsíční limit (doložené + očekávané se známou částkou). */
export function prekroceniRozpoctu(kategorie: readonly Kategorie[], naklady: readonly Naklad[], mesic: Mesic): { kategorie: Kategorie; skutecnost: number; limit: number }[] {
  const o: Obdobi = { druh: "mesic", od: mesic, do: mesic, nazev: "" };
  const soucty = new Map<string, number>();
  for (const n of naklady) {
    if (n.stav === "storno" || !zasahuje(n, o)) continue;
    const c = vObdobiManazersky(n, o);
    if (c) soucty.set(n.kategorieId, (soucty.get(n.kategorieId) ?? 0) + c);
  }
  return kategorie.filter((k) => k.rozpocet !== null && k.rozpocet > 0 && (soucty.get(k.id) ?? 0) > k.rozpocet)
    .map((k) => ({ kategorie: k, skutecnost: soucty.get(k.id)!, limit: k.rozpocet! }));
}

// ── Kontroly formuláře nákladu ─────────────────────────────────────────────

export type NavrhNakladu = {
  nazev: string; kategorieId: string; castka: number | null; mena: string; stav: Exclude<StavNakladu, "storno">;
  uhrazeno: string | null; obdobiOd: string; obdobiDo: string;
  kurzZdroj: KurzZdroj | null; castkaCzk: number | null; kurz: number | null;
};

export function zkontrolujNaklad(n: NavrhNakladu, dnes: Date): string | null {
  if (!n.nazev.trim()) return "Vyplňte název nákladu.";
  if (!n.kategorieId) return "Vyberte kategorii.";
  if (!/^[A-Z]{3}$/.test(n.mena)) return "Neplatná měna.";
  if (n.castka !== null && (!Number.isFinite(n.castka) || n.castka < 0)) return "Částka musí být kladná.";
  if (n.castka !== null && n.castka > 10_000_000) return "Částka je nepravděpodobně vysoká – zkontrolujte ji.";
  if (n.obdobiDo < n.obdobiOd) return "Konec období je před začátkem.";
  if (n.stav === "uhrazeny") {
    if (n.castka === null || n.castka <= 0) return "Uhrazený náklad potřebuje částku.";
    if (!n.uhrazeno) return "Vyplňte datum úhrady.";
    const zitra = new Date(dnes.getFullYear(), dnes.getMonth(), dnes.getDate() + 1);
    if (new Date(`${n.uhrazeno}T00:00:00`) >= zitra) return "Datum úhrady nemůže být v budoucnosti.";
    if (n.mena !== "CZK" && (n.castkaCzk === null || !n.kurzZdroj || n.kurzZdroj === "czk")) return "U cizí měny doplňte částku v Kč z výpisu, kurz ČNB, nebo ruční kurz.";
  }
  if (n.mena !== "CZK" && n.kurzZdroj === "rucne" && (n.kurz === null || n.kurz <= 0)) return "Zadejte kladný ruční kurz.";
  return null;
}

/** Přepočet cizí měny: z výpisu (skutečná částka v Kč), kurzem ČNB, nebo ručním kurzem. Kurz ČNB je za `mnozstvi` jednotek. */
export function prepocet(castka: number | null, zdroj: KurzZdroj, vstup: { czkZVypisu?: number | null; kurz?: number | null }): { castkaCzk: number | null; kurz: number | null } {
  if (castka === null) return { castkaCzk: null, kurz: null };
  if (zdroj === "czk") return { castkaCzk: castka, kurz: null };
  if (zdroj === "banka") {
    const c = vstup.czkZVypisu ?? null;
    return { castkaCzk: c, kurz: c !== null && castka > 0 ? Math.round((c / castka) * 1e6) / 1e6 : null };
  }
  const k = vstup.kurz ?? null;
  return { castkaCzk: k !== null ? Math.round(castka * k * 100) / 100 : null, kurz: k };
}

// ── Provize ────────────────────────────────────────────────────────────────

export type Vyuctovani = { id: number; serviceId: string; oznaceni: string; soucetProvize: number; createdAt: string; vyplacenoAt: string | null };
export type ProvizePrijem = { id: string; vyuctovaniId: number; prijato: string; castka: number; zdroj: "ucet" | "hotove" | "faktura"; fakturaId: string | null; zruseno: boolean; poznamka: string | null };
export type PolozkaProvize = { serviceId: string; provize: number; vyuctovaniId: number | null; vyrazeno: boolean; zapsanoAt: string };

export type StavVyuctovani = "ceka_na_zaplaceni" | "castecne" | "prijato";
export const POPIS_STAVU_PROVIZE: Record<StavVyuctovani, string> = { ceka_na_zaplaceni: "Čeká na zaplacení", castecne: "Částečně přijato", prijato: "Přijato" };

/** Příjmy seskupené podle vyúčtování – pro stavVyuctovani ve smyčce (jinak O(vyúčtování × příjmů)). */
export function prijmyPodleVyuctovani(prijmy: readonly ProvizePrijem[]): Map<number, ProvizePrijem[]> {
  const m = new Map<number, ProvizePrijem[]>();
  for (const p of prijmy) { const a = m.get(p.vyuctovaniId); if (a) a.push(p); else m.set(p.vyuctovaniId, [p]); }
  return m;
}

export function stavVyuctovani(v: Vyuctovani, prijmy: readonly ProvizePrijem[]): { stav: StavVyuctovani; prijato: number; zbyva: number } {
  const prijato = prijmy.filter((p) => p.vyuctovaniId === v.id && !p.zruseno).reduce((a, p) => a + p.castka, 0);
  const zbyva = Math.max(0, Math.round((v.soucetProvize - prijato) * 100) / 100);
  return { stav: prijato <= 0 ? "ceka_na_zaplaceni" : zbyva > 0 ? "castecne" : "prijato", prijato, zbyva };
}

export type CastiProvizi = {
  /** Spočtené z položek zapsaných v období (vč. dosud nevyúčtovaných, bez vyřazených). */
  vypocteno: number;
  /** Spočtené položky bez vyúčtování (k dnešku). */
  nevyuctovano: number;
  /** Vyúčtování vytvořená v období. */
  vyuctovano: number;
  /** Vyúčtované a dosud nedoložené (k dnešku, všechna vyúčtování). */
  cekaNaZaplaceni: number;
  /** Doložený příjem v období (účet, hotově) – jen tohle je příjem v peněžním pohledu. */
  prijato: number;
  /** Doloženo fakturou – peníze jsou už v přijatých platbách faktur, znovu se nepočítají. */
  prijatoFakturou: number;
  /** Jen značka „vyplaceno“ ve vyúčtování (není doklad o přijetí). */
  oznacenoVyplaceno: number;
};
const nulaProvizi = (): CastiProvizi => ({ vypocteno: 0, nevyuctovano: 0, vyuctovano: 0, cekaNaZaplaceni: 0, prijato: 0, prijatoFakturou: 0, oznacenoVyplaceno: 0 });

/** Provize zvlášť za externí a interní vztahy (interní se do růstových KPI nepočítají). */
export function souhrnProvizi(v: readonly Vyuctovani[], prijmy: readonly ProvizePrijem[], polozky: readonly PolozkaProvize[], interni: ReadonlySet<string>, o: Obdobi): { externi: CastiProvizi; interni: CastiProvizi } {
  const out = { externi: nulaProvizi(), interni: nulaProvizi() };
  const kam = (sid: string) => (interni.has(sid) ? out.interni : out.externi);
  const servisVyuct = new Map(v.map((x) => [x.id, x.serviceId]));
  const prijmyPodle = prijmyPodleVyuctovani(prijmy);
  for (const p of polozky) {
    if (p.vyrazeno) continue;
    const c = kam(p.serviceId);
    if (vObdobi(p.zapsanoAt, o)) c.vypocteno += p.provize;
    if (p.vyuctovaniId === null) c.nevyuctovano += p.provize;
  }
  for (const x of v) {
    const c = kam(x.serviceId);
    if (vObdobi(x.createdAt, o)) c.vyuctovano += x.soucetProvize;
    c.cekaNaZaplaceni += stavVyuctovani(x, prijmyPodle.get(x.id) ?? []).zbyva;
    if (x.vyplacenoAt && vObdobi(x.vyplacenoAt, o)) c.oznacenoVyplaceno += x.soucetProvize;
  }
  for (const p of prijmy) {
    if (p.zruseno || !vObdobi(p.prijato, o)) continue;
    const sid = servisVyuct.get(p.vyuctovaniId);
    const c = sid ? kam(sid) : out.externi;
    if (p.zdroj === "faktura") c.prijatoFakturou += p.castka; else c.prijato += p.castka;
  }
  return out;
}

// ── Příjmy a výsledek ──────────────────────────────────────────────────────

/**
 * Jednorázová položka / oprava na faktuře. `fakturaId` a `mesic` (měsíc povinnosti faktury: období u předplatného,
 * měsíc splatnosti u jednorázové faktury) dovolí nezapočítat ji dvakrát – částka faktury je už v povinnosti.
 */
export type JednorazovaPolozka = { serviceId: string; castka: number; vystaveno: string; druh: "jednorazova" | "oprava"; fakturaId?: string | null; mesic?: Mesic | null };

/** Měsíc, do kterého položka manažersky patří: měsíc povinnosti faktury, jinak měsíc vystavení. */
export const mesicPolozky = (j: JednorazovaPolozka): Mesic => j.mesic ?? mesicZIso(j.vystaveno);

/**
 * Manažerský příjem z povinností a jednorázových položek BEZ dvojího započtení.
 * Povinnost podle faktury nese celou částku faktury (předplatné + jednorázové položky + opravy na ní);
 * proto se položky faktury, která už je povinností v období, z „předepsáno“ jen přesunou do „jednorázové“.
 * Ostatní položky se počítají podle měsíce povinnosti své faktury (ne podle data vystavení),
 * aby tatáž faktura nespadla do dvou různých měsíců.
 */
export function predpisAJednorazove(povinnosti: readonly Povinnost[], jednorazove: readonly JednorazovaPolozka[], o: Obdobi): { predepsano: number; jednorazove: number } {
  const platne = povinnosti.filter((p) => p.stav !== "bez_povinnosti" && p.stav !== "nedostupne");
  const vPovinnosti = new Set(platne.flatMap((p) => (p.faktura ? [p.faktura.id] : [])));
  let predepsano = platne.reduce((s, p) => s + (p.ocekavano ?? 0), 0);
  let jed = 0;
  for (const j of jednorazove) {
    if (j.fakturaId && vPovinnosti.has(j.fakturaId)) { predepsano -= j.castka; jed += j.castka; continue; }
    const m = mesicPolozky(j);
    if (m >= o.od && m <= o.do) jed += j.castka;
  }
  return { predepsano: Math.round(predepsano * 100) / 100, jednorazove: Math.round(jed * 100) / 100 };
}

export type Prehled = {
  penezni: { prijmy: number; predplatne: number; provize: number; naklady: number; vysledek: number | null; marze: number | null };
  manazersky: { prijmy: number; predepsano: number; jednorazove: number; provize: number; naklady: number; ocekavaneNaklady: number; vysledek: number | null; marze: number | null };
  pohledavky: { castka: number; pocet: number };
  neuplne: boolean;
};

/**
 * Přehled za období. `prijatoPredplatne` = peníze přijaté v období (bez interních servisů);
 * povinnosti = předepsané předplatné měsíců období. Bez evidovaných nákladů se výsledek ani marže nepočítají.
 */
export function sestavPrehled(a: {
  prijatoPredplatne: number; povinnosti: readonly Povinnost[]; jednorazove: readonly JednorazovaPolozka[];
  provize: { externi: CastiProvizi; interni: CastiProvizi }; vcetneInternich: boolean; naklady: SouhrnNakladu; o: Obdobi; dnes: Date;
}): Prehled {
  const prov = (k: keyof CastiProvizi) => a.provize.externi[k] + (a.vcetneInternich ? a.provize.interni[k] : 0);
  const { predepsano, jednorazove } = predpisAJednorazove(a.povinnosti, a.jednorazove, a.o);
  // Stejná definice „po splatnosti“ jako Platby (3denní tolerance ruční evidence, bez „k ověření“).
  const otevrene = a.povinnosti.filter(jePoSplatnosti);
  const bezNakladu = a.naklady.neuplnost.length > 0 && a.naklady.evidovano === 0 && a.naklady.zaplaceno === 0;
  const pen = a.prijatoPredplatne + prov("prijato");
  const man = predepsano + jednorazove + prov("vyuctovano");
  const vys = (p: number, n: number) => (bezNakladu ? null : p - n);
  const marze = (p: number, n: number) => (bezNakladu || p <= 0 ? null : (p - n) / p);
  return {
    penezni: { prijmy: pen, predplatne: a.prijatoPredplatne, provize: prov("prijato"), naklady: a.naklady.zaplaceno, vysledek: vys(pen, a.naklady.zaplaceno), marze: marze(pen, a.naklady.zaplaceno) },
    manazersky: { prijmy: man, predepsano, jednorazove, provize: prov("vyuctovano"), naklady: a.naklady.evidovano, ocekavaneNaklady: a.naklady.ocekavano, vysledek: vys(man, a.naklady.evidovano), marze: marze(man, a.naklady.evidovano) },
    pohledavky: { castka: otevrene.reduce((s, p) => s + p.zbyva, 0), pocet: otevrene.length },
    neuplne: a.naklady.neuplnost.length > 0,
  };
}

// ── Ziskovost servisů ──────────────────────────────────────────────────────

export type SazbaKlic = "sms_odchozi_segment" | "sms_prichozi_segment" | "telefonni_cislo_mesic" | "uloziste_gb_mesic";
export const POPIS_SAZBY: Record<SazbaKlic, string> = { sms_odchozi_segment: "Odchozí SMS segment", sms_prichozi_segment: "Příchozí SMS segment", telefonni_cislo_mesic: "Telefonní číslo / měsíc", uloziste_gb_mesic: "Úložiště 1 GB / měsíc" };
export type Sazba = { klic: SazbaKlic; platnostOd: string; cena: number; mena: string; kurzCzk: number; zdroj: string | null };
export type Spotreba = { serviceId: string; smsOdchoziSegmenty: number; smsOdchoziBezRezervace: number; smsPrichoziZprav: number; smsPrichoziSegmenty: number; telefonnichCisel: number; ulozisteBajtu: number; zakazek: number };

/** Platná sazba v Kč k datu (nejnovější s platností ≤ datum); null = nenastavená. */
export function sazbaKc(sazby: readonly Sazba[], klic: SazbaKlic, datum: string): number | null {
  const s = sazby.filter((x) => x.klic === klic && x.platnostOd <= datum).sort((a, b) => (a.platnostOd < b.platnostOd ? 1 : -1))[0];
  return s ? s.cena * s.kurzCzk : null;
}

export type OdhadNakladu = { sms: number | null; prichozi: number | null; cisla: number | null; uloziste: number | null; celkem: number; chybiSazby: SazbaKlic[] };
export function odhadPrimych(sp: Spotreba | undefined, sazby: readonly Sazba[], o: Obdobi): OdhadNakladu {
  const datum = `${o.do}-28`;
  const mesicu = mesiceObdobi(o).length;
  const chybi: SazbaKlic[] = [];
  const s = (k: SazbaKlic, mnozstvi: number) => {
    if (!mnozstvi) return 0;
    const c = sazbaKc(sazby, k, datum);
    if (c === null) { chybi.push(k); return null; }
    return mnozstvi * c;
  };
  const sms = s("sms_odchozi_segment", (sp?.smsOdchoziSegmenty ?? 0) + (sp?.smsOdchoziBezRezervace ?? 0));
  const prichozi = s("sms_prichozi_segment", sp?.smsPrichoziSegmenty ?? 0);
  const cisla = s("telefonni_cislo_mesic", (sp?.telefonnichCisel ?? 0) * mesicu);
  const uloziste = s("uloziste_gb_mesic", ((sp?.ulozisteBajtu ?? 0) / 1024 ** 3) * mesicu);
  return { sms, prichozi, cisla, uloziste, celkem: (sms ?? 0) + (prichozi ?? 0) + (cisla ?? 0) + (uloziste ?? 0), chybiSazby: chybi };
}

export type Slozeni = { tarif: number; moduly: number; individualni: number };
/** Rozdělení měsíční ceny na tarif a moduly (pobočky, SMS balíčky, doplňky); rozdíl proti ceníku = individuální úprava. */
export function rozdelCenu(cenaMesicne: number, rozpis: { polozky: { kod: string; cena: number }[]; mesicne: number }, tarifKod: string | null): Slozeni {
  if (!rozpis.polozky.length || !tarifKod) return { tarif: 0, moduly: 0, individualni: cenaMesicne };
  const tarif = rozpis.polozky.find((p) => p.kod === tarifKod)?.cena ?? 0;
  return { tarif, moduly: rozpis.mesicne - tarif, individualni: cenaMesicne - rozpis.mesicne };
}

/** Popis rozdělení příjmu servisu; bez známého tarifu se nerozděluje (není to „úprava ceny“). */
export function popisSlozeni(r: { tarif: number; moduly: number; individualni: number }, kc: (n: number) => string): string {
  if (r.tarif === 0 && r.moduly === 0) return r.individualni ? "předplatné bez rozpisu tarifu" : "bez předplatného";
  return `tarif ${kc(r.tarif)} · moduly ${kc(r.moduly)}${Math.abs(r.individualni) >= 1 ? ` · úprava ${kc(r.individualni)}` : ""}`;
}

export type ServisEkonomiky = { serviceId: string; nazev: string; interni: boolean; slozeni: Slozeni | null; cenaMesicne: number; smsKvotaMesicne: number | null; slozeniOdhadem: boolean };

export type Ziskovost = {
  serviceId: string; nazev: string; interni: boolean;
  tarif: number; moduly: number; individualni: number; jednorazove: number; provize: number;
  prijmy: number; prijato: number;
  primeDolozene: number; primeOdhad: OdhadNakladu;
  prispevek: number; marze: number | null;
  sdilene: number; vysledek: number;
  spotreba: Spotreba | null; smsVyuziti: number | null; slozeniOdhadem: boolean;
};

/** Servis s vysokou spotřebou: přes SMS kvótu, nebo odhad přímých nákladů nad 30 % příjmů. */
export const vysokaSpotreba = (r: Ziskovost) => (r.smsVyuziti !== null && r.smsVyuziti > 1) || (r.prijmy > 0 && r.primeOdhad.celkem / r.prijmy > 0.3);

export function sestavZiskovost(a: {
  servisy: readonly ServisEkonomiky[]; povinnosti: readonly Povinnost[]; jednorazove: readonly JednorazovaPolozka[];
  vyuctovani: readonly Vyuctovani[]; naklady: readonly Naklad[]; spotreba: readonly Spotreba[]; sazby: readonly Sazba[]; o: Obdobi;
}): { radky: Ziskovost[]; sdileny: { celkem: number; odhadyCelkem: number; alokovano: number; nepriirazeno: number; klic: string; odhadyNadSdilenymi: boolean } } {
  const mesicu = mesiceObdobi(a.o).length;
  const spot = new Map(a.spotreba.map((s) => [s.serviceId, s]));
  const radky: Ziskovost[] = a.servisy.map((s) => {
    const pov = a.povinnosti.filter((p) => p.serviceId === s.serviceId && p.stav !== "bez_povinnosti" && p.stav !== "nedostupne");
    const { predepsano, jednorazove } = predpisAJednorazove(pov, a.jednorazove.filter((j) => j.serviceId === s.serviceId), a.o);
    const prijato = pov.reduce((x, p) => x + p.uhrazeno, 0);
    const sl = s.slozeni;
    const zaklad = sl ? sl.tarif + sl.moduly + sl.individualni : 0;
    const podil = (c: number) => (zaklad > 0 ? (predepsano * c) / zaklad : 0);
    const tarif = sl ? podil(sl.tarif) : 0, moduly = sl ? podil(sl.moduly) : 0;
    const individualni = predepsano - tarif - moduly;
    const provize = s.interni ? 0 : a.vyuctovani.filter((v) => v.serviceId === s.serviceId && vObdobi(v.createdAt, a.o)).reduce((x, v) => x + v.soucetProvize, 0);
    const primeDolozene = a.naklady.filter((n) => n.serviceId === s.serviceId && n.stav !== "ocekavany").reduce((x, n) => x + (vObdobiManazersky(n, a.o) ?? 0), 0);
    const sp = spot.get(s.serviceId) ?? null;
    const primeOdhad = odhadPrimych(sp ?? undefined, a.sazby, a.o);
    const prijmy = predepsano + jednorazove + provize;
    const prispevek = prijmy - primeDolozene - primeOdhad.celkem;
    const segMesicne = sp ? (sp.smsOdchoziSegmenty + sp.smsOdchoziBezRezervace) / mesicu : 0;
    return {
      serviceId: s.serviceId, nazev: s.nazev, interni: s.interni, tarif, moduly, individualni, jednorazove, provize, prijmy, prijato,
      primeDolozene, primeOdhad, prispevek, marze: prijmy > 0 ? prispevek / prijmy : null, sdilene: 0, vysledek: prispevek,
      spotreba: sp, smsVyuziti: s.smsKvotaMesicne ? segMesicne / s.smsKvotaMesicne : null, slozeniOdhadem: s.slozeniOdhadem,
    };
  });
  // Sdílené = doložené náklady období bez servisu. Odhady přímých nákladů jsou z velké části uvnitř sdílených faktur
  // (např. Twilio), proto se od sdíleného fondu odečtou – jinak by se tytéž peníze počítaly dvakrát.
  const sdileneCelkem = a.naklady.filter((n) => !n.serviceId && n.stav !== "ocekavany").reduce((x, n) => x + (vObdobiManazersky(n, a.o) ?? 0), 0);
  const odhadyCelkem = radky.reduce((x, r) => x + r.primeOdhad.celkem, 0);
  const fond = Math.max(0, sdileneCelkem - odhadyCelkem);
  const platici = radky.filter((r) => !r.interni && r.prijmy > 0);
  const naServis = platici.length ? fond / platici.length : 0;
  for (const r of platici) { r.sdilene = naServis; r.vysledek = r.prispevek - naServis; }
  return { radky, sdileny: { celkem: sdileneCelkem, odhadyCelkem, alokovano: platici.length ? fond : 0, nepriirazeno: platici.length ? 0 : fond, klic: "rovným dílem mezi platící servisy", odhadyNadSdilenymi: odhadyCelkem > sdileneCelkem && odhadyCelkem > 0 } };
}

// ── SaaS metriky ───────────────────────────────────────────────────────────

export type CenaSnimek = { serviceId: string; platneOd: string; zdroj: "zavedeni" | "zmena" | "novy"; cenaMesicne: number; aktivni: boolean | null; rezim: string | null; zrusenoK: string | null };

/** Od kdy existuje historie cen (nejstarší snímek); null = žádná. */
export const zacatekHistorie = (s: readonly CenaSnimek[]): string | null => s.reduce<string | null>((m, x) => (m === null || x.platneOd < m ? x.platneOd : m), null);
const konecMesice = (m: Mesic) => `${posunMesic(m, 1)}-01T00:00:00Z`;

/** MRR po servisech ke konci měsíce ze snímků; null = měsíc je před začátkem historie (nelze). */
export function mrrKMesici(snimky: readonly CenaSnimek[], m: Mesic): Map<string, number> | null {
  const zac = zacatekHistorie(snimky);
  const konec = konecMesice(m);
  if (!zac || zac >= konec) return null;
  const posledni = new Map<string, CenaSnimek>();
  for (const s of snimky) if (s.platneOd < konec) { const p = posledni.get(s.serviceId); if (!p || p.platneOd < s.platneOd) posledni.set(s.serviceId, s); }
  const out = new Map<string, number>();
  for (const [sid, s] of posledni) {
    const plati = s.aktivni !== false && s.rezim !== "interni" && s.rezim !== "testovaci" && s.cenaMesicne > 0 && !(s.zrusenoK && s.zrusenoK < konec.slice(0, 10));
    if (plati) out.set(sid, s.cenaMesicne);
  }
  return out;
}

export type PohybMrr = { mesic: Mesic; mrr: number; platicich: number; nove: number; rozsireni: number; snizeni: number; odchod: number; cisty: number; novychServisu: number; ukoncenych: number };
export function pohybyMrr(snimky: readonly CenaSnimek[], mesice: readonly Mesic[]): (PohybMrr | { mesic: Mesic; nedostupne: true })[] {
  return mesice.map((m) => {
    const ted = mrrKMesici(snimky, m), pred = mrrKMesici(snimky, posunMesic(m, -1));
    if (!ted || !pred) return { mesic: m, nedostupne: true as const };
    const p: PohybMrr = { mesic: m, mrr: 0, platicich: ted.size, nove: 0, rozsireni: 0, snizeni: 0, odchod: 0, cisty: 0, novychServisu: 0, ukoncenych: 0 };
    for (const [sid, c] of ted) {
      p.mrr += c;
      const b = pred.get(sid);
      if (b === undefined) { p.nove += c; p.novychServisu++; } else if (c > b) p.rozsireni += c - b; else if (c < b) p.snizeni += b - c;
    }
    for (const [sid, b] of pred) if (!ted.has(sid)) { p.odchod += b; p.ukoncenych++; }
    p.cisty = p.nove + p.rozsireni - p.snizeni - p.odchod;
    return p;
  });
}

export function bodZvratu(a: { fixniMesicne: number; arpa: number; variabilniNaServis: number }): { prispevekNaServis: number; servisu: number | null } {
  const prispevek = a.arpa - a.variabilniNaServis;
  return { prispevekNaServis: prispevek, servisu: prispevek > 0 ? Math.ceil(a.fixniMesicne / prispevek) : null };
}

/** Minimální historie pro jednotkovou ekonomiku – pod ní se číslo nezobrazí (bylo by spíš náhodou než měřením). */
export const MIN_HISTORIE = { mesicuCac: 6, novychCac: 3, odchoduLtv: 2, mesicuNakladu: 3 } as const;

export type MesicNakladu = { mesic: Mesic; evidovano: number; fixni: number; variabilni: number; marketing: number; neuplnost: string[] };
export type JednotkovaEkonomika = {
  zvrat: { servisu: number | null; prispevekNaServis: number; fixni: number; variabilniNaServis: number } | null;
  zvratDuvod: string | null;
  cac: number | null; cacDuvod: string | null;
  ltv: number | null; ltvDuvod: string | null;
  novych: number; odchodu: number; marketing: number; churn: number | null; marze: number | null;
};

/**
 * CAC, LTV a bod zvratu s kontrolou dostatečnosti dat. Číslo se vrací jen tehdy, když stojí na
 * úplné evidenci: bod zvratu = 3 ukončené měsíce s doloženými náklady bez nepotvrzených a
 * nepřepočtených položek; CAC = 6 měsíců historie cen, marketingové náklady a aspoň 3 noví
 * platící; LTV = 6 měsíců a aspoň 2 odchody (jinak by míra odchodu byla 0 a LTV „nekonečné“).
 * `naklady` = ukončené měsíce od nejstaršího; `pohyby` = měsíce s dostupnou historií MRR.
 */
export function jednotkovaEkonomika(a: { naklady: readonly MesicNakladu[]; pohyby: readonly PohybMrr[]; arpa: number | null; platicich: number; maMarketing: boolean }): JednotkovaEkonomika {
  const out: JednotkovaEkonomika = { zvrat: null, zvratDuvod: null, cac: null, cacDuvod: null, ltv: null, ltvDuvod: null, novych: 0, odchodu: 0, marketing: 0, churn: null, marze: null };
  const m3 = a.naklady.slice(-MIN_HISTORIE.mesicuNakladu);
  const neuplne3 = m3.filter((m) => m.evidovano <= 0 || m.neuplnost.length > 0);
  const variabilniNaServis = m3.length && a.platicich ? m3.reduce((s, m) => s + m.variabilni, 0) / m3.length / a.platicich : 0;
  if (a.arpa === null || a.platicich <= 0) out.zvratDuvod = "Žádný platící servis – není z čeho počítat příspěvek.";
  else if (m3.length < MIN_HISTORIE.mesicuNakladu) out.zvratDuvod = `Potřeba ${MIN_HISTORIE.mesicuNakladu} ukončené měsíce nákladů.`;
  else if (neuplne3.length) out.zvratDuvod = `Náklady nejsou úplné (${neuplne3.map((m) => nazevMesice(m.mesic, true)).join(", ")}) – bod zvratu by vyšel příliš nízko.`;
  else {
    const fixni = m3.reduce((s, m) => s + m.fixni, 0) / m3.length;
    const b = bodZvratu({ fixniMesicne: fixni, arpa: a.arpa, variabilniNaServis });
    out.zvrat = { ...b, fixni, variabilniNaServis };
  }
  out.marze = a.arpa && a.platicich ? (a.arpa - variabilniNaServis) / a.arpa : null;
  const p6 = a.pohyby.slice(-MIN_HISTORIE.mesicuCac);
  const n6 = a.naklady.filter((m) => p6.some((p) => p.mesic === m.mesic));
  out.novych = p6.reduce((s, p) => s + p.novychServisu, 0);
  out.odchodu = p6.reduce((s, p) => s + p.ukoncenych, 0);
  out.marketing = n6.reduce((s, m) => s + m.marketing, 0);
  const zaklad = p6.reduce((s, p) => s + Math.max(1, p.platicich), 0);
  out.churn = p6.length ? out.odchodu / zaklad : null;
  if (p6.length < MIN_HISTORIE.mesicuCac) { out.cacDuvod = out.ltvDuvod = `Potřeba aspoň ${MIN_HISTORIE.mesicuCac} měsíců historie cen (teď ${p6.length}).`; return out; }
  if (!a.maMarketing) out.cacDuvod = "Chybí kategorie nákladů Marketing.";
  else if (n6.length < MIN_HISTORIE.mesicuCac || n6.some((m) => m.evidovano <= 0)) out.cacDuvod = "Náklady za posledních 6 měsíců nejsou úplné.";
  else if (out.marketing <= 0) out.cacDuvod = "Za 6 měsíců žádný marketingový náklad – CAC by byl zavádějící nula.";
  else if (out.novych < MIN_HISTORIE.novychCac) out.cacDuvod = `Jen ${out.novych} ${out.novych === 1 ? "nový platící servis" : "nových platících servisů"} za 6 měsíců (potřeba ${MIN_HISTORIE.novychCac}).`;
  else out.cac = out.marketing / out.novych;
  if (out.odchodu < MIN_HISTORIE.odchoduLtv) out.ltvDuvod = `Jen ${out.odchodu} ${out.odchodu === 1 ? "odchod" : "odchodů"} za 6 měsíců (potřeba ${MIN_HISTORIE.odchoduLtv}) – míra odchodu nejde spolehlivě odhadnout.`;
  else if (out.marze === null || out.marze <= 0) out.ltvDuvod = "Příspěvková marže není kladná.";
  else out.ltv = (a.arpa! * out.marze) / out.churn!;
  return out;
}

export function scenar(a: { servisu: number; prumernaCena: number; variabilniNaServis: number; fixniMesicne: number }): { mrr: number; naklady: number; vysledek: number; marze: number | null; arr: number } {
  const mrr = a.servisu * a.prumernaCena;
  const naklady = a.fixniMesicne + a.servisu * a.variabilniNaServis;
  return { mrr, naklady, vysledek: mrr - naklady, marze: mrr > 0 ? (mrr - naklady) / mrr : null, arr: mrr * 12 };
}

/** CSV nákladů (středník, UTF-8 s BOM pro Excel). */
export function csvNakladu(naklady: readonly Naklad[], kat: ReadonlyMap<string, string>, dod: ReadonlyMap<string, string>, servisy: ReadonlyMap<string, string>): string {
  const h = ["Název", "Dodavatel", "Kategorie", "Stav", "Druh", "Částka", "Měna", "Částka Kč", "Kurz", "Zdroj kurzu", "Datum kurzu", "Doklad přijat", "Uhrazeno", "Období od", "Období do", "Rozpočítat", "Servis", "DPH režim", "Sazba DPH", "Poznámka"];
  const e = (v: unknown) => { const s = v === null || v === undefined ? "" : String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const num = (v: number | null) => (v === null ? "" : String(v).replace(".", ","));
  const r = naklady.map((n) => [n.nazev, n.dodavatelId ? dod.get(n.dodavatelId) : "", kat.get(n.kategorieId), POPIS_STAVU_NAKLADU[n.stav], n.druh === "pravidelny" ? "pravidelný" : "jednorázový", num(n.castka), n.mena, num(n.castkaCzk), num(n.kurz), n.kurzZdroj ? POPIS_KURZU[n.kurzZdroj] : "", n.kurzDatum, n.dokladPrijat, n.uhrazeno, n.obdobiOd, n.obdobiDo, n.rozpocitat ? "ano" : "ne", n.serviceId ? servisy.get(n.serviceId) ?? n.serviceId : "", POPIS_DPH[n.dphRezim], num(n.dphSazba), n.poznamka].map(e).join(";"));
  return `\uFEFF${[h.join(";"), ...r].join("\r\n")}`;
}
