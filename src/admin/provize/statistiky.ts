/**
 * Statistiky provizí (Peníze → Provize → Statistiky) – čistá pravidla bez Reactu a sítě.
 * Testy: statistiky.test.ts.
 *
 * Nic se tu nepřepočítává z cen zakázek: všechny částky jsou uložené provize
 * řádků (provize_polozky), vyúčtování a doložené příjmy. Statistiky je jen
 * sčítají po obdobích a skupinách. Počítá se v haléřích (celá čísla), aby
 * součty seděly na haléř.
 *
 * „Spočtená provize“ = Σ provize nevyřazených řádků se dnem zápisu v období –
 * přesně stejná definice jako „vypočteno“ v Ekonomice (souhrnProvizi), včetně
 * přiřazení k měsíci podle prvních sedmi znaků zapsano_at.
 */
import { jePolozkaBezZakazky, jeRucniPolozka } from "../../lib/provizeRucni";
import { posunMesic, mesicZData, type Mesic } from "../finance/model";
import { prijmyPodleVyuctovani, stavVyuctovani, type ProvizePrijem, type Vyuctovani } from "../ekonomika/model";

// ── Vstup ──────────────────────────────────────────────────────────────────

export type StatServis = { id: string; nazev: string; sazba: number | null };
export type StatOprava = { nazev: string; cena: number; pocita: boolean };
export type StatRadek = {
  id: number; servis: string; kod: string; poradi: number;
  zaklad: number; zakladPlny: number | null; sazba: number | null; provize: number;
  zapsanoAt: string; vyuctovaniId: number | null; vyrazeno: boolean;
  /** Vyřazeno automaticky – zbyly jen vyloučené opravy, nebo zakázka bez opravy (nula, plná cena vedle). */
  jenVyloucene: boolean;
  keKontrole: boolean;
  /** Řádek má zakázku (pobočka, značka, opravy dávají smysl). */
  zakazka: boolean;
  pobocka: string | null; znacka: string | null; opravy: StatOprava[] | null;
};
export type StatData = { servisy: StatServis[]; radky: StatRadek[]; vyuctovani: Vyuctovani[]; prijmy: ProvizePrijem[] };

type R = Record<string, unknown>;
const cislo = (v: unknown): number => { const n = typeof v === "number" ? v : Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
const neboNull = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : cislo(v));

/** Odpověď RPC provize_statistiky → typovaná data. */
export function zRpc(x: unknown): StatData {
  const o = (x ?? {}) as R;
  const pole = (k: string) => (Array.isArray(o[k]) ? (o[k] as R[]) : []);
  return {
    servisy: pole("servisy").map((s) => ({ id: String(s.id), nazev: String(s.nazev ?? "Servis"), sazba: neboNull(s.sazba) })),
    radky: pole("polozky").map((p) => ({
      id: Number(p.id), servis: String(p.servis), kod: String(p.kod ?? ""), poradi: Number(p.poradi ?? 0),
      zaklad: cislo(p.zaklad), zakladPlny: neboNull(p.zaklad_plny), sazba: neboNull(p.sazba), provize: cislo(p.provize),
      zapsanoAt: String(p.zapsano_at), vyuctovaniId: p.vyuctovani_id === null || p.vyuctovani_id === undefined ? null : Number(p.vyuctovani_id),
      vyrazeno: !!p.vyrazeno, jenVyloucene: !!p.jen_vyloucene, keKontrole: !!p.ke_kontrole, zakazka: !!p.zakazka,
      pobocka: typeof p.pobocka === "string" ? p.pobocka : null, znacka: typeof p.znacka === "string" ? p.znacka : null,
      opravy: Array.isArray(p.opravy) ? (p.opravy as R[]).map((r) => ({ nazev: String(r.nazev ?? "").trim(), cena: cislo(r.cena), pocita: r.pocita !== false })) : null,
    })),
    vyuctovani: pole("vyuctovani").map((v) => ({ id: Number(v.id), serviceId: String(v.servis), oznaceni: String(v.oznaceni ?? ""), soucetProvize: cislo(v.soucet_provize), createdAt: String(v.created_at), vyplacenoAt: typeof v.vyplaceno_at === "string" ? v.vyplaceno_at : null })),
    prijmy: pole("prijmy").map((p) => ({ id: String(p.id), vyuctovaniId: Number(p.vyuctovani_id), prijato: String(p.prijato), castka: cislo(p.castka), zdroj: (p.zdroj as ProvizePrijem["zdroj"]) ?? "ucet", fakturaId: null, zruseno: !!p.zruseno, poznamka: null })),
  };
}

/** Jen vybrané servisy (prázdný výběr = všechny). */
export function filtrujServisy(d: StatData, vyber: readonly string[]): StatData {
  if (vyber.length === 0) return d;
  const s = new Set(vyber);
  const vyu = new Set(d.vyuctovani.filter((v) => s.has(v.serviceId)).map((v) => v.id));
  return { servisy: d.servisy.filter((x) => s.has(x.id)), radky: d.radky.filter((r) => s.has(r.servis)), vyuctovani: d.vyuctovani.filter((v) => s.has(v.serviceId)), prijmy: d.prijmy.filter((p) => vyu.has(p.vyuctovaniId)) };
}

// ── Období ─────────────────────────────────────────────────────────────────

export type DruhObdobi = "mesic" | "ctvrtleti" | "rok" | "12m";
export type ObdobiStat = { druh: DruhObdobi; od: Mesic; do: Mesic };
export type Porovnani = "minule" | "loni";
export const DRUHY_OBDOBI: { id: DruhObdobi; nazev: string }[] = [
  { id: "mesic", nazev: "Měsíc" }, { id: "ctvrtleti", nazev: "Čtvrtletí" }, { id: "rok", nazev: "Rok" }, { id: "12m", nazev: "12 měsíců" },
];
const JE_MESIC = /^\d{4}-(0[1-9]|1[0-2])$/;
const MESICE = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];
const MESICE_2 = ["lednem", "únorem", "březnem", "dubnem", "květnem", "červnem", "červencem", "srpnem", "zářím", "říjnem", "listopadem", "prosincem"];

/** Období, které obsahuje měsíc `m` (u 12 měsíců končí měsícem m). */
export function obdobiPro(druh: DruhObdobi, m: Mesic): ObdobiStat {
  const [r, mm] = m.split("-").map(Number);
  if (druh === "ctvrtleti") { const od = `${r}-${String(Math.floor((mm - 1) / 3) * 3 + 1).padStart(2, "0")}`; return { druh, od, do: posunMesic(od, 2) }; }
  if (druh === "rok") return { druh, od: `${r}-01`, do: `${r}-12` };
  if (druh === "12m") return { druh, od: posunMesic(m, -11), do: m };
  return { druh, od: m, do: m };
}

const delka = (o: ObdobiStat) => (o.druh === "mesic" ? 1 : o.druh === "ctvrtleti" ? 3 : 12);
export const krokObdobi = (o: ObdobiStat) => (o.druh === "12m" ? 1 : delka(o));

/** Výchozí: poslední celý měsíc. */
export const vychoziObdobi = (dnes: Date): ObdobiStat => obdobiPro("mesic", posunMesic(mesicZData(dnes), -1));

/** Období z parametrů adresy (neplatné → výchozí). */
export function obdobiZParametru(druh: string | undefined, konec: string | undefined, dnes: Date): ObdobiStat {
  const d = DRUHY_OBDOBI.some((x) => x.id === druh) ? (druh as DruhObdobi) : "mesic";
  const m = konec && JE_MESIC.test(konec) && konec <= mesicZData(dnes) ? konec : vychoziObdobi(dnes).do;
  return obdobiPro(d, m);
}

export const posunObdobi = (o: ObdobiStat, smer: 1 | -1): ObdobiStat => obdobiPro(o.druh, posunMesic(o.do, smer * krokObdobi(o)));

/** Srovnávací období: bezprostředně předchozí stejně dlouhé, nebo stejné o rok dřív. */
export function srovnavaci(o: ObdobiStat, p: Porovnani): ObdobiStat {
  const o2 = p === "loni" || o.druh === "rok" || o.druh === "12m" ? 12 : delka(o);
  return { druh: o.druh, od: posunMesic(o.od, -o2), do: posunMesic(o.do, -o2) };
}

export function nazevObdobi(o: ObdobiStat): string {
  const [r, m] = o.do.split("-").map(Number);
  const [r0, m0] = o.od.split("-").map(Number);
  if (o.druh === "mesic") return `${MESICE[m - 1][0].toUpperCase()}${MESICE[m - 1].slice(1)} ${r}`;
  if (o.druh === "ctvrtleti") return `${Math.floor((m - 1) / 3) + 1}. čtvrtletí ${r}`;
  if (o.druh === "rok") return `Rok ${r}`;
  return `${m0}/${r0} – ${m}/${r}`;
}

/** „s říjnem 2026“, „s 3. čtvrtletím 2026“, „s rokem 2025“. */
export function nazevSrovnani(o: ObdobiStat): string {
  const [r, m] = o.do.split("-").map(Number);
  if (o.druh === "mesic") return `s ${MESICE_2[m - 1]} ${r}`;
  if (o.druh === "ctvrtleti") return `s ${Math.floor((m - 1) / 3) + 1}. čtvrtletím ${r}`;
  if (o.druh === "rok") return `s rokem ${r}`;
  return `s ${nazevObdobi(o)}`;
}

export const mesicRadku = (iso: string): Mesic => iso.slice(0, 7);
const vObdobi = (iso: string, o: { od: Mesic; do: Mesic }) => { const m = mesicRadku(iso); return m >= o.od && m <= o.do; };

/** Měsíce od–do včetně. */
export function mesiceOd(od: Mesic, doM: Mesic): Mesic[] {
  const out: Mesic[] = [];
  for (let m = od; m <= doM && out.length < 400; m = posunMesic(m, 1)) out.push(m);
  return out;
}

// ── Souhrn období ──────────────────────────────────────────────────────────

const h = (kc: number) => Math.round(kc * 100);
export const kcZ = (hal: number) => hal / 100;

export type DruhRadku = "zakazka" | "doplatek" | "rucni" | "mesicni";
export function druhRadku(r: Pick<StatRadek, "kod" | "poradi">): DruhRadku {
  if (jeRucniPolozka(r.kod)) return "rucni";
  if (jePolozkaBezZakazky(r.kod)) return "mesicni";
  return r.poradi > 0 ? "doplatek" : "zakazka";
}

/** Všechny částky v haléřích. */
export type Souhrn = {
  spocteno: number;
  zakazky: number; doplatky: number; mesicni: number; rucni: number;
  pocetZakazek: number;
  /** Průměr na zakázku (zakázky + doplatky) / počet; null bez zakázek. */
  prumer: number | null;
  /** Plná cena zakázek (vč. vyloučených oprav, bez ručně vyřazených). */
  plnaCena: number;
  /** Provize zakázek a doplatků / plná cena; null bez plné ceny. */
  efektivniSazba: number | null;
  /** Smluvní sazba vážená plnou cenou. */
  smluvniSazba: number | null;
  /** Rozklad: plná cena × sazba − vyloučené − ručně vyřazené + doplatky + měsíční + ruční = spočteno. */
  zaklad: number; vylouceno: number; vyrazenoRucne: number;
  zakazekSVyloucenim: number;
  keKontrole: { pocet: number; provize: number };
};

export function souhrn(radky: readonly StatRadek[], o: { od: Mesic; do: Mesic }): Souhrn {
  const s: Souhrn = { spocteno: 0, zakazky: 0, doplatky: 0, mesicni: 0, rucni: 0, pocetZakazek: 0, prumer: null, plnaCena: 0, efektivniSazba: null, smluvniSazba: null, zaklad: 0, vylouceno: 0, vyrazenoRucne: 0, zakazekSVyloucenim: 0, keKontrole: { pocet: 0, provize: 0 } };
  let smluvni = 0, plnaSeSazbou = 0;
  for (const r of radky) {
    if (!vObdobi(r.zapsanoAt, o)) continue;
    const d = druhRadku(r);
    const p = h(r.provize);
    if (!r.vyrazeno) {
      s.spocteno += p;
      if (d === "zakazka") s.zakazky += p; else if (d === "doplatek") s.doplatky += p; else if (d === "mesicni") s.mesicni += p; else s.rucni += p;
      if (r.keKontrole) { s.keKontrole.pocet++; s.keKontrole.provize += p; }
    }
    if (d !== "zakazka") continue;
    const plna = r.zakladPlny ?? r.zaklad;
    // Plná cena × sazba; řádek bez sazby (starý import) nese jen uloženou provizi.
    const a = r.sazba === null ? (r.vyrazeno ? (r.jenVyloucene ? 0 : p) : p) : Math.round(plna * r.sazba * 100);
    s.zaklad += a;
    if (r.jenVyloucene) {
      s.vylouceno += a; if (a > 0) s.zakazekSVyloucenim++;
    } else if (r.vyrazeno) {
      const vyl = r.sazba === null ? 0 : Math.round((plna - r.zaklad) * r.sazba * 100);
      s.vylouceno += vyl; s.vyrazenoRucne += a - vyl;
      continue;
    } else {
      s.vylouceno += a - p;
      if (a - p > 0 && r.zakladPlny !== null && r.zakladPlny > r.zaklad) s.zakazekSVyloucenim++;
      if (p > 0) s.pocetZakazek++;
    }
    s.plnaCena += h(plna);
    if (r.sazba !== null) { smluvni += a; plnaSeSazbou += h(plna); }
  }
  s.prumer = s.pocetZakazek ? Math.round((s.zakazky + s.doplatky) / s.pocetZakazek) : null;
  s.efektivniSazba = s.plnaCena > 0 ? (s.zakazky + s.doplatky) / s.plnaCena : null;
  s.smluvniSazba = plnaSeSazbou > 0 ? smluvni / plnaSeSazbou : null;
  return s;
}

/** Kroky rozkladu „od plné ceny ke spočtené provizi“ (haléře). Součet kroků 1–6 = poslední. */
export function rozklad(s: Souhrn): { nazev: string; castka: number; druh: "zaklad" | "minus" | "plus" | "vysledek" }[] {
  return [
    { nazev: "Plná cena zakázek × sazba", castka: s.zaklad, druh: "zaklad" },
    { nazev: "Vyloučené opravy a úpravy základu", castka: -s.vylouceno, druh: s.vylouceno >= 0 ? "minus" : "plus" },
    { nazev: "Ručně vyřazené", castka: -s.vyrazenoRucne, druh: "minus" },
    { nazev: "Doplatky", castka: s.doplatky, druh: "plus" },
    { nazev: "Měsíční částky", castka: s.mesicni, druh: "plus" },
    { nazev: "Ruční položky", castka: s.rucni, druh: s.rucni >= 0 ? "plus" : "minus" },
    { nazev: "Spočtená provize", castka: s.spocteno, druh: "vysledek" },
  ];
}

/** Sedí rozklad na spočtenou provizi? (Nesoulad se ukáže, nic se nedopočítává.) */
export const rozkladSedi = (s: Souhrn) => s.zaklad - s.vylouceno - s.vyrazenoRucne + s.doplatky + s.mesicni + s.rucni === s.spocteno;

/**
 * Kontrola proti Ekonomice: „vypočteno“ z položek, které načítá Ekonomika
 * (stejné servisy, stejné období). Vrací rozdíl v haléřích (0 = sedí).
 */
export function rozdilProtiEkonomice(s: Souhrn, ekPolozky: readonly { serviceId: string; provize: number; vyrazeno: boolean; zapsanoAt: string }[], servisy: readonly string[], o: { od: Mesic; do: Mesic }): number {
  const sv = new Set(servisy);
  let ek = 0;
  for (const p of ekPolozky) if (!p.vyrazeno && sv.has(p.serviceId) && vObdobi(p.zapsanoAt, o)) ek += h(p.provize);
  return s.spocteno - ek;
}

/** Spočtená provize po měsících (haléře). */
export function poMesicich(radky: readonly StatRadek[], mesice: readonly Mesic[]): number[] {
  const idx = new Map(mesice.map((m, i) => [m, i]));
  const out = mesice.map(() => 0);
  for (const r of radky) { if (r.vyrazeno) continue; const i = idx.get(mesicRadku(r.zapsanoAt)); if (i !== undefined) out[i] += h(r.provize); }
  return out;
}

// ── Tempo běžícího měsíce ──────────────────────────────────────────────────

export type Tempo = {
  mesic: Mesic; den: number; dniVMesici: number;
  zatim: number;
  /** Odhad celého měsíce prostým tempem dní; null prvních 4 dny (málo dat). */
  odhad: number | null;
  minuly: { mesic: Mesic; stejneDny: number; cely: number };
  loni: { mesic: Mesic; stejneDny: number; cely: number; maData: boolean };
};
export const MIN_DNI_PRO_ODHAD = 5;

export function tempo(radky: readonly StatRadek[], dnes: Date): Tempo {
  const m = mesicZData(dnes);
  const den = dnes.getDate();
  const dniVMesici = new Date(dnes.getFullYear(), dnes.getMonth() + 1, 0).getDate();
  const mm = posunMesic(m, -1), ml = posunMesic(m, -12);
  let zatim = 0, minS = 0, minC = 0, lonS = 0, lonC = 0, lonData = false;
  for (const r of radky) {
    if (r.vyrazeno) continue;
    const rm = mesicRadku(r.zapsanoAt);
    const p = h(r.provize);
    const d = Number(r.zapsanoAt.slice(8, 10));
    if (rm === m) zatim += p;
    else if (rm === mm) { minC += p; if (d <= den) minS += p; }
    else if (rm === ml) { lonData = true; lonC += p; if (d <= den) lonS += p; }
  }
  return {
    mesic: m, den, dniVMesici, zatim,
    odhad: den >= MIN_DNI_PRO_ODHAD ? Math.round((zatim * dniVMesici) / den) : null,
    minuly: { mesic: mm, stejneDny: minS, cely: minC },
    loni: { mesic: ml, stejneDny: lonS, cely: lonC, maData: lonData },
  };
}

// ── Rozpad ─────────────────────────────────────────────────────────────────

export type Dimenze = "servis" | "pobocka" | "znacka" | "oprava";
export const DIMENZE: { id: Dimenze; nazev: string }[] = [
  { id: "servis", nazev: "Servisy" }, { id: "pobocka", nazev: "Pobočky" }, { id: "znacka", nazev: "Zařízení" }, { id: "oprava", nazev: "Opravy" },
];
export const SKUPINA_RUCNI = "Ruční a měsíční položky";
export const SKUPINA_BEZ_ZAKAZKY = "Bez zakázky (import)";
export type Skupina = { klic: string; nazev: string; servis: string | null; castka: number; pocet: number };

/**
 * Rozdělí haléře podle vah tak, aby součet seděl přesně (největší zbytky).
 * Váhy ≤ 0 se ignorují; bez kladné váhy vrací null.
 */
export function rozdel(castka: number, vahy: readonly number[]): number[] | null {
  const suma = vahy.reduce((a, v) => a + (v > 0 ? v : 0), 0);
  if (suma <= 0) return null;
  const presne = vahy.map((v) => (v > 0 ? (castka * v) / suma : 0));
  const out = presne.map((x) => Math.trunc(x));
  let zbyva = castka - out.reduce((a, b) => a + b, 0);
  const krok = zbyva >= 0 ? 1 : -1;
  const poradi = presne.map((x, i) => ({ i, z: Math.abs(x - out[i]) })).filter((x) => vahy[x.i] > 0).sort((a, b) => b.z - a.z || a.i - b.i);
  for (let k = 0; zbyva !== 0 && poradi.length > 0; k = (k + 1) % poradi.length) { out[poradi[k].i] += krok; zbyva -= krok; }
  return out;
}

const normalizuj = (s: string) => s.replace(/\s+/g, " ").trim();

export function rozpad(radky: readonly StatRadek[], o: { od: Mesic; do: Mesic }, dim: Dimenze, servisy: readonly StatServis[]): Skupina[] {
  const nazvy = new Map(servisy.map((s) => [s.id, s.nazev]));
  const vice = servisy.length > 1;
  const sk = new Map<string, Skupina>();
  const pridej = (klic: string, nazev: string, servis: string | null, castka: number, pocet: number) => {
    const x = sk.get(klic);
    if (x) { x.castka += castka; x.pocet += pocet; } else sk.set(klic, { klic, nazev, servis, castka, pocet });
  };
  for (const r of radky) {
    if (r.vyrazeno || !vObdobi(r.zapsanoAt, o)) continue;
    const d = druhRadku(r);
    const p = h(r.provize);
    const pocet = d === "zakazka" && p > 0 ? 1 : 0;
    const bez = d === "rucni" || d === "mesicni" ? SKUPINA_RUCNI : !r.zakazka ? SKUPINA_BEZ_ZAKAZKY : null;
    if (dim === "servis") { pridej(r.servis, nazvy.get(r.servis) ?? "Servis", r.servis, p, pocet); continue; }
    if (bez) { pridej(`~${bez}`, bez, null, p, pocet); continue; }
    if (dim === "pobocka") {
      const pob = r.pobocka ?? "Bez pobočky";
      pridej(`${r.servis}|${pob}`, vice ? `${nazvy.get(r.servis) ?? "Servis"} · ${pob}` : pob, r.servis, p, pocet);
    } else if (dim === "znacka") {
      const z = r.znacka ? normalizuj(r.znacka) : "Neuvedená značka";
      pridej(z.toLocaleLowerCase("cs"), z, null, p, pocet);
    } else {
      const opr = (r.opravy ?? []).filter((x) => x.nazev && x.cena > 0);
      const pocitane = opr.filter((x) => x.pocita);
      const zaklad = pocitane.length ? pocitane : opr;
      const dily = rozdel(p, zaklad.map((x) => x.cena));
      if (!dily) { pridej("~bez", "Bez oprav s cenou", null, p, pocet); continue; }
      const videno = new Set<string>();
      zaklad.forEach((x, i) => {
        const n = normalizuj(x.nazev); const k = n.toLocaleLowerCase("cs");
        pridej(k, n, null, dily[i], pocet && !videno.has(k) ? 1 : 0); videno.add(k);
      });
    }
  }
  return [...sk.values()].sort((a, b) => b.castka - a.castka || a.nazev.localeCompare(b.nazev, "cs"));
}

/** Nejvýš `n` skupin; zbytek (bez speciálních) do „Ostatní“. Součet se zachová. */
export function zkratRozpad(sk: readonly Skupina[], n: number): Skupina[] {
  if (sk.length <= n) return [...sk];
  const hlavni = sk.slice(0, n - 1);
  const zbytek = sk.slice(n - 1);
  return [...hlavni, { klic: "~ostatni", nazev: `Ostatní (${zbytek.length})`, servis: null, castka: zbytek.reduce((a, x) => a + x.castka, 0), pocet: zbytek.reduce((a, x) => a + x.pocet, 0) }];
}

// ── Peníze: spočteno → vyúčtováno → doloženo ───────────────────────────────

export type MesicPenez = { mesic: Mesic; spocteno: number; vyuctovano: number; dolozeno: number };
export type Penize = {
  mesice: MesicPenez[];
  /** Nedoloženo podle stáří vyúčtování (haléře). */
  stari: { do30: number; do60: number; nad60: number };
  /** Průměr dní od zápisu řádku do vyúčtování (řádky vyúčtované v posledních 12 měsících). */
  dniDoVyuctovani: number | null;
  /** Průměr dní od vyúčtování do posledního přijetí (plně přijatá vyúčtování za 12 měsíců). */
  dniDoPrijeti: number | null;
  /** Vyúčtování se značkou „vyplaceno“, ale bez dokladu – zbývá (haléře). */
  jenZnacka: number;
};

const DEN = 86_400_000;
const dniMezi = (od: string, doIso: string) => (Date.parse(doIso.length === 10 ? `${doIso}T12:00:00Z` : doIso) - Date.parse(od)) / DEN;

export function penize(d: StatData, mesice: readonly Mesic[], dnes: Date): Penize {
  const idx = new Map(mesice.map((m, i) => [m, i]));
  const out: MesicPenez[] = mesice.map((m) => ({ mesic: m, spocteno: 0, vyuctovano: 0, dolozeno: 0 }));
  poMesicich(d.radky, mesice).forEach((v, i) => { out[i].spocteno = v; });
  for (const v of d.vyuctovani) { const i = idx.get(mesicRadku(v.createdAt)); if (i !== undefined) out[i].vyuctovano += h(v.soucetProvize); }
  for (const p of d.prijmy) { if (p.zruseno) continue; const i = idx.get(mesicRadku(p.prijato)); if (i !== undefined) out[i].dolozeno += h(p.castka); }

  const podle = prijmyPodleVyuctovani(d.prijmy);
  const stari = { do30: 0, do60: 0, nad60: 0 };
  let jenZnacka = 0;
  const rokZpet = dnes.getTime() - 365 * DEN;
  const dobaPrijeti: number[] = [];
  const vyuDatum = new Map<number, string>();
  for (const v of d.vyuctovani) {
    vyuDatum.set(v.id, v.createdAt);
    const pr = podle.get(v.id) ?? [];
    const st = stavVyuctovani(v, pr);
    const zb = h(st.zbyva);
    if (zb > 0) {
      const dni = (dnes.getTime() - Date.parse(v.createdAt)) / DEN;
      if (dni <= 30) stari.do30 += zb; else if (dni <= 60) stari.do60 += zb; else stari.nad60 += zb;
      if (v.vyplacenoAt) jenZnacka += zb;
    }
    if (st.stav === "prijato" && Date.parse(v.createdAt) >= rokZpet) {
      const posledni = pr.filter((p) => !p.zruseno).map((p) => p.prijato).sort().pop();
      if (posledni) dobaPrijeti.push(Math.max(0, dniMezi(v.createdAt, posledni)));
    }
  }
  const dobaVyuct: number[] = [];
  for (const r of d.radky) {
    if (r.vyuctovaniId === null) continue;
    const c = vyuDatum.get(r.vyuctovaniId);
    if (c && Date.parse(c) >= rokZpet) dobaVyuct.push(Math.max(0, dniMezi(r.zapsanoAt, c)));
  }
  const prumer = (a: number[]) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);
  return { mesice: out, stari, dniDoVyuctovani: prumer(dobaVyuct), dniDoPrijeti: prumer(dobaPrijeti), jenZnacka };
}

// ── Co se změnilo ──────────────────────────────────────────────────────────

export type Postreh = { typ: "up" | "down" | "warn"; nadpis: string; text: string; akce?: "dolozit" | "kontrola" };
/** Nejmenší změna skupiny, o které má smysl psát: 300 Kč nebo 5 % provize období. */
const MIN_ZMENA_HAL = 30_000;
const MIN_PODIL_ZMENY = 0.1;

const kcText = (hal: number) => `${new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 0 }).format(Math.round(Math.abs(hal) / 100))}\u00a0Kč`;
const pct = (x: number) => `${new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: Math.abs(x) < 0.1 ? 1 : 0 }).format(Math.abs(x) * 100)} %`;

export type VstupPostrehu = {
  ted: Souhrn; pred: Souhrn | null; srovnani: string | null;
  /** Rozpady za období a srovnávací období podle dimenzí. */
  rozpady: { dim: Dimenze; ted: Skupina[]; pred: Skupina[] }[];
  penize: Penize;
};

export function postrehy(v: VstupPostrehu, limit = 4): Postreh[] {
  const out: Postreh[] = [];
  if (v.pred && v.srovnani) {
    const prah = Math.max(MIN_ZMENA_HAL, Math.round(Math.abs(v.ted.spocteno) * 0.05));
    const kandidati: { typ: "up" | "down"; delta: number; nadpis: string; text: string }[] = [];
    for (const r of v.rozpady) {
      const pred = new Map(r.pred.map((x) => [x.klic, x]));
      const klice = new Set([...r.ted.map((x) => x.klic), ...r.pred.map((x) => x.klic)]);
      for (const k of klice) {
        if (k.startsWith("~")) continue;
        const a = r.ted.find((x) => x.klic === k); const b = pred.get(k);
        const ta = a?.castka ?? 0, tb = b?.castka ?? 0, delta = ta - tb;
        if (Math.abs(delta) < prah) continue;
        if (tb > 0 && Math.abs(delta) / tb < MIN_PODIL_ZMENY) continue;
        const nazev = a?.nazev ?? b?.nazev ?? "";
        const kusy = (a?.pocet ?? 0) - (b?.pocet ?? 0);
        kandidati.push({
          typ: delta > 0 ? "up" : "down", delta,
          nadpis: `${nazev} ${delta > 0 ? "+" : "−"}${kcText(delta)}${tb > 0 ? ` (${delta > 0 ? "+" : "−"}${pct(delta / tb)})` : ""}`,
          text: `${r.dim === "servis" ? "Servis" : r.dim === "pobocka" ? "Pobočka" : r.dim === "znacka" ? "Značka" : "Oprava"} ${v.srovnani}${kusy ? ` · ${kusy > 0 ? "o " + kusy : "o " + Math.abs(kusy)} ${kusy > 0 ? "víc" : "méně"} zakázek` : ""}.`,
        });
      }
    }
    kandidati.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    for (const k of kandidati.slice(0, 2)) out.push({ typ: k.typ, nadpis: k.nadpis, text: k.text });
  }
  if (v.ted.vylouceno > 0) {
    const pred = v.pred && v.srovnani ? ` (${v.srovnani}: ${kcText(v.pred.vylouceno)})` : "";
    out.push({ typ: "warn", nadpis: `Vyloučené opravy sebraly ≈ ${kcText(v.ted.vylouceno)}`, text: `${v.ted.zakazekSVyloucenim} zakázek${pred}. Rozhoduje seznam vyloučených oprav a volba „Nepočítat zakázky bez opravy“ v nastavení provizí.` });
  }
  const stare = v.penize.stari.do60 + v.penize.stari.nad60;
  if (stare > 0) out.push({ typ: "warn", nadpis: `${kcText(stare)} čeká na doložení přes 30 dní`, text: "Vyúčtováno, ale přijetí peněz není zapsané.", akce: "dolozit" });
  if (v.ted.keKontrole.pocet > 0) out.push({ typ: "warn", nadpis: `${v.ted.keKontrole.pocet} ${v.ted.keKontrole.pocet === 1 ? "zakázka čeká" : v.ted.keKontrole.pocet < 5 ? "zakázky čekají" : "zakázek čeká"} na kontrolu`, text: "Do vyúčtování nepůjdou, dokud nerozhodnete.", akce: "kontrola" });
  return out.slice(0, limit);
}

// ── Export ─────────────────────────────────────────────────────────────────

/** Měsíce × servisy: spočteno, zakázek, vyúčtováno, doloženo (Kč s haléři). */
export function radkyExportu(d: StatData, mesice: readonly Mesic[]): (string | number)[][] {
  const hlavicka = ["Měsíc", "Servis", "Spočtená provize (Kč)", "Zakázek s provizí", "Vyúčtováno (Kč)", "Doloženo (Kč)"];
  const out: (string | number)[][] = [hlavicka];
  const vyuServis = new Map(d.vyuctovani.map((v) => [v.id, v.serviceId]));
  for (const s of d.servisy) {
    const radky = d.radky.filter((r) => r.servis === s.id);
    for (const m of mesice) {
      const su = souhrn(radky, { od: m, do: m });
      const vyu = d.vyuctovani.filter((v) => v.serviceId === s.id && mesicRadku(v.createdAt) === m).reduce((a, v) => a + h(v.soucetProvize), 0);
      const dol = d.prijmy.filter((p) => !p.zruseno && vyuServis.get(p.vyuctovaniId) === s.id && mesicRadku(p.prijato) === m).reduce((a, p) => a + h(p.castka), 0);
      const kcCsv = (hal: number) => (hal / 100).toFixed(2).replace(".", ",");
      out.push([m, s.nazev, kcCsv(su.spocteno), su.pocetZakazek, kcCsv(vyu), kcCsv(dol)]);
    }
  }
  return out;
}

/**
 * Od kdy načítat: graf 12 měsíců končící obdobím + stejné měsíce loni (24 měsíců)
 * a srovnávací období o rok dřív. Novější řádky funkce vrací vždy (tempo běžícího měsíce).
 */
export function nacistOd(o: ObdobiStat): string {
  const a = posunMesic(o.od, -12), b = posunMesic(o.do, -23);
  return `${a < b ? a : b}-01`;
}
