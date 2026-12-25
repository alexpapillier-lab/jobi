/**
 * Návrh termínu dokončení při příjmu zakázky.
 *
 * V okně Nová zakázka se pod „Předpokládaný termín dokončení“ ukáže
 * „Obvykle hotovo do čt 11. 12. (medián 2 dny, 37 podobných zakázek)“
 * s tlačítkem Použít. Nic se nevyplňuje samo.
 *
 * Vzorky (doba přijetí → dokončení dokončených, nestornovaných zakázek servisu
 * za 6 měsíců) vydává RPC `navrh_terminu_vzorky` (migrace
 * 20261231210000_navrh_terminu.sql). Tady se vybírají podobné zakázky,
 * ořezávají extrémy a počítá medián:
 *
 *   1. stejný model a stejná oprava,
 *   2. stejný typ zařízení (bez typu stejná značka) a stejná oprava,
 *   3. stejný typ zařízení a podobná oprava (společné klíčové slovo).
 *
 * Použije se první úroveň, která má po ořezu extrémů aspoň MIN_VZORKU zakázek.
 * Když servis má v nastavení otevírací dny (config.rezervace.dny), počítá se
 * v otevřených dnech bez státních svátků; jinak v kalendářních dnech.
 *
 * Vypnout jde v Nastavení → Průběh zakázky → Návrh termínu (config.navrh_terminu = false).
 */
import { duvodZavreni, zavrenoZConfigu, type ZavrenoOdDo } from "../../supabase/functions/_shared/rezervaceTermin";
import { tr, trN } from "../i18n/preklad";
import { datumText } from "../i18n/format";

export const KLIC_NAVRH_TERMINU = "navrh_terminu";
export const MIN_VZORKU = 5;
const VYCHOZI_KONEC_DNE = "17:00";

export type VzorekTerminu = {
  prijato: string;
  hotovo: string;
  typ: string | null;
  model: string | null;
  opravaNazvy: string[];
  opravaId: string[];
  pozadavek: string | null;
};

/** Nová zakázka (jedno zařízení), pro kterou se hledá návrh. */
export type PozadavekTerminu = {
  typ?: string | null;
  model?: string | null;
  opravaNazvy?: string[];
  opravaId?: string[];
  pozadavek?: string | null;
};

/** Otevírací dny servisu: 1 = pondělí … 7 = neděle; null = počítá se v kalendářních dnech. */
export type KalendarServisu = {
  dny: number[] | null;
  /** Kdy servis zavírá („HH:MM“) – čas navrženého termínu. */
  konecDne: string;
  /** Zavřeno navíc (dovolená…) a volba „zavřeno o svátcích“ z nastavení rezervací. */
  zavreno?: ZavrenoOdDo[];
  svatky?: boolean;
};

export type NastaveniNavrhuTerminu = {
  zapnuto: boolean;
  kalendar: KalendarServisu;
};

export type UrovenPodobnosti = "model" | "typ" | "podobna";

export type NavrhTerminu = {
  /** Navržený termín (ISO). */
  termin: string;
  /** Medián doby v (otevřených / kalendářních) dnech. */
  medianDni: number;
  /** Počet podobných zakázek po ořezu extrémů. */
  pocet: number;
  uroven: UrovenPodobnosti;
  pracovniDny: boolean;
};

// ─── nastavení ──────────────────────────────────────────────────────────────

/** config servisu → nastavení návrhu. Výchozí = zapnuto; otevírací dny jen když je servis má uložené. */
export function nastaveniNavrhuZConfigu(config: unknown): NastaveniNavrhuTerminu {
  const c = (config && typeof config === "object" ? config : {}) as Record<string, unknown>;
  const rez = c.rezervace && typeof c.rezervace === "object" ? (c.rezervace as Record<string, unknown>) : null;
  let dny: number[] | null = null;
  if (rez && Array.isArray(rez.dny)) {
    const platne = [...new Set(rez.dny.filter((x): x is number => typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= 7))];
    // Prázdný seznam = servis nemá otevřeno nikdy – to je nesmysl, počítej kalendářně.
    if (platne.length > 0) dny = platne.sort();
  }
  const konec = rez && typeof rez.do === "string" && /^([01]?\d|2[0-3]):[0-5]\d$/.test(rez.do) ? rez.do.padStart(5, "0") : VYCHOZI_KONEC_DNE;
  return { zapnuto: c[KLIC_NAVRH_TERMINU] !== false, kalendar: { dny, konecDne: konec, ...(dny ? { zavreno: zavrenoZConfigu(rez?.zavreno), svatky: rez?.svatky !== false } : {}) } };
}

// ─── podobnost ──────────────────────────────────────────────────────────────

export function normalizuj(s: string | null | undefined): string {
  return (s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Slova, která o druhu opravy nic neříkají. */
const NEVYZNAMNA = new Set([
  "oprava", "opravy", "opravit", "vymena", "vymenit", "servis", "nefunguje", "nejde", "nefunkcni", "rozbity", "rozbita", "rozbite",
  "poskozeny", "poskozena", "poskozene", "kontrola", "zakaznik", "prosim", "pres", "jako", "nebo", "neni", "jeste", "taky", "take",
  "original", "originalni", "novy", "nova", "nove", "repair", "replacement", "replace", "with", "the", "and",
]);

/** Klíčová slova opravy: kmeny (prvních 5 písmen) významných slov z názvů oprav a požadavku. */
export function klicovaSlova(texty: ReadonlyArray<string | null | undefined>): Set<string> {
  const out = new Set<string>();
  for (const t of texty) {
    for (const slovo of normalizuj(t).split(" ")) {
      if (slovo.length < 4 || /^\d+$/.test(slovo) || NEVYZNAMNA.has(slovo)) continue;
      out.add(slovo.slice(0, 5));
    }
  }
  return out;
}

function znacka(model: string | null | undefined): string {
  return normalizuj(model).split(" ")[0] ?? "";
}

function stejnyTyp(a: { typ?: string | null; model?: string | null }, b: { typ?: string | null; model?: string | null }): boolean {
  if (a.typ && b.typ) return a.typ === b.typ;
  const za = znacka(a.model);
  return za !== "" && za === znacka(b.model);
}

function stejnyModel(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normalizuj(a);
  return na !== "" && na === normalizuj(b);
}

function stejnaOprava(p: PozadavekTerminu, v: VzorekTerminu): boolean {
  const ids = new Set(p.opravaId ?? []);
  if (v.opravaId.some((id) => ids.has(id))) return true;
  const nazvy = new Set((p.opravaNazvy ?? []).map(normalizuj).filter(Boolean));
  if (v.opravaNazvy.some((n) => nazvy.has(normalizuj(n)))) return true;
  // Bez oprav z ceníku: stejný text požadavku (např. „Výměna displeje“).
  const poz = normalizuj(p.pozadavek);
  return nazvy.size === 0 && poz !== "" && (poz === normalizuj(v.pozadavek) || v.opravaNazvy.some((n) => normalizuj(n) === poz));
}

function podobnaOprava(klice: Set<string>, v: VzorekTerminu): boolean {
  if (klice.size === 0) return false;
  for (const k of klicovaSlova([...v.opravaNazvy, v.pozadavek])) if (klice.has(k)) return true;
  return false;
}

// ─── dny ────────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, "0");
const isoDen = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Den v týdnu 1 = pondělí … 7 = neděle. */
const denTydne = (d: Date) => ((d.getDay() + 6) % 7) + 1;
const zacatekDne = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const dalsiDen = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);

export function jeOtevreno(d: Date, kalendar: KalendarServisu): boolean {
  if (!kalendar.dny) return true;
  return kalendar.dny.includes(denTydne(d)) && duvodZavreni(isoDen(d), kalendar) === null;
}

/**
 * Doba zakázky ve dnech: kolik (otevřených) dní uplynulo po dni přijetí až do
 * dne dokončení včetně. Hotovo týž den = 0.
 */
export function dobaVeDnech(prijato: Date, hotovo: Date, kalendar: KalendarServisu): number {
  let den = zacatekDne(prijato);
  const konec = zacatekDne(hotovo);
  if (konec <= den) return 0;
  if (!kalendar.dny) return Math.round((konec.getTime() - den.getTime()) / 86_400_000);
  let n = 0;
  // Pojistka proti nekonečné smyčce: nejvýš ~2 roky.
  for (let i = 0; i < 800 && den < konec; i++) {
    den = dalsiDen(den);
    if (jeOtevreno(den, kalendar)) n++;
  }
  return n;
}

/** Termín: od dneška `dni` (otevřených) dní, čas zavírání. Výsledek je vždy v budoucnu a v otevřený den. */
export function terminZaDni(ted: Date, dni: number, kalendar: KalendarServisu): Date {
  const [h, m] = kalendar.konecDne.split(":").map(Number);
  let den = zacatekDne(ted);
  let zbyva = Math.max(0, Math.round(dni));
  for (let i = 0; i < 800 && zbyva > 0; i++) {
    den = dalsiDen(den);
    if (jeOtevreno(den, kalendar)) zbyva--;
  }
  for (let i = 0; i < 30 && !jeOtevreno(den, kalendar); i++) den = dalsiDen(den);
  let termin = new Date(den.getFullYear(), den.getMonth(), den.getDate(), h, m);
  // Dnes už je po zavírací době: nejbližší další otevřený den.
  for (let i = 0; i < 800 && termin <= ted; i++) {
    den = dalsiDen(den);
    if (jeOtevreno(den, kalendar)) termin = new Date(den.getFullYear(), den.getMonth(), den.getDate(), h, m);
  }
  return termin;
}

// ─── statistika ─────────────────────────────────────────────────────────────

function kvantil(serazene: number[], q: number): number {
  const pos = (serazene.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return serazene[lo] + (serazene[hi] - serazene[lo]) * (pos - lo);
}

/** Bez extrémů (Tukey: mimo Q1 − 1,5·IQR až Q3 + 1,5·IQR). Vrací seřazené. */
export function bezExtremu(hodnoty: number[]): number[] {
  const s = [...hodnoty].sort((a, b) => a - b);
  if (s.length < 4) return s;
  const q1 = kvantil(s, 0.25);
  const q3 = kvantil(s, 0.75);
  const iqr = q3 - q1;
  return s.filter((x) => x >= q1 - 1.5 * iqr && x <= q3 + 1.5 * iqr);
}

/** Medián celých dní; u sudého počtu horní z prostředních (raději o den později než slíbit nemožné). */
export function median(serazene: number[]): number {
  return serazene[Math.floor(serazene.length / 2)];
}

// ─── návrh ──────────────────────────────────────────────────────────────────

export function spocitejNavrh(
  pozadavek: PozadavekTerminu,
  vzorky: ReadonlyArray<VzorekTerminu>,
  kalendar: KalendarServisu,
  ted: Date = new Date(),
): NavrhTerminu | null {
  const maOpravu = (pozadavek.opravaId?.length ?? 0) > 0 || (pozadavek.opravaNazvy?.length ?? 0) > 0 || normalizuj(pozadavek.pozadavek) !== "";
  if (!maOpravu || (!pozadavek.typ && !normalizuj(pozadavek.model))) return null;
  const klice = klicovaSlova([...(pozadavek.opravaNazvy ?? []), pozadavek.pozadavek]);

  const urovne: Array<[UrovenPodobnosti, (v: VzorekTerminu) => boolean]> = [
    ["model", (v) => stejnyModel(pozadavek.model, v.model) && (!pozadavek.typ || !v.typ || pozadavek.typ === v.typ) && stejnaOprava(pozadavek, v)],
    ["typ", (v) => stejnyTyp(pozadavek, v) && stejnaOprava(pozadavek, v)],
    ["podobna", (v) => stejnyTyp(pozadavek, v) && (stejnaOprava(pozadavek, v) || podobnaOprava(klice, v))],
  ];

  for (const [uroven, sedi] of urovne) {
    const doby: number[] = [];
    for (const v of vzorky) {
      if (!sedi(v)) continue;
      const p = new Date(v.prijato);
      const h = new Date(v.hotovo);
      if (Number.isNaN(p.getTime()) || Number.isNaN(h.getTime()) || h < p) continue;
      doby.push(dobaVeDnech(p, h, kalendar));
    }
    if (doby.length < MIN_VZORKU) continue;
    const ciste = bezExtremu(doby);
    if (ciste.length < MIN_VZORKU) continue;
    const medianDni = median(ciste);
    return {
      termin: terminZaDni(ted, medianDni, kalendar).toISOString(),
      medianDni,
      pocet: ciste.length,
      uroven,
      pracovniDny: kalendar.dny !== null,
    };
  }
  return null;
}

// ─── text ───────────────────────────────────────────────────────────────────

/** „Obvykle hotovo do čt 11. 12. (medián 2 dny, 37 podobných zakázek)“ */
export function textNavrhu(n: NavrhTerminu): string {
  const datum = datumText(new Date(n.termin), { weekday: "short", day: "numeric", month: "numeric" });
  const doba = n.medianDni === 0
    ? tr("týž den")
    : n.pracovniDny ? trN(n.medianDni, "{n} pracovní den", "{n} pracovní dny", "{n} pracovních dní") : trN(n.medianDni, "{n} den", "{n} dny", "{n} dní");
  return trN(n.pocet, "Obvykle hotovo do {datum} (medián {doba}, {n} podobná zakázka)", "Obvykle hotovo do {datum} (medián {doba}, {n} podobné zakázky)", "Obvykle hotovo do {datum} (medián {doba}, {n} podobných zakázek)", { datum, doba });
}

/** Řádek z RPC navrh_terminu_vzorky → vzorek. */
export function vzorekZRadku(r: Record<string, unknown>): VzorekTerminu | null {
  if (typeof r.prijato !== "string" || typeof r.hotovo !== "string") return null;
  const pole = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
  return {
    prijato: r.prijato,
    hotovo: r.hotovo,
    typ: typeof r.typ === "string" ? r.typ : null,
    model: typeof r.model === "string" ? r.model : null,
    opravaNazvy: pole(r.oprava_nazvy),
    opravaId: pole(r.oprava_id),
    pozadavek: typeof r.pozadavek === "string" ? r.pozadavek : null,
  };
}
