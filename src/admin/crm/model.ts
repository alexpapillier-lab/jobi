/**
 * Customer CRM Owneru – čistá logika (bez Reactu a sítě, testovaná).
 *
 * Zásady:
 *  - CRM je jen evidence majitele Jobi: fáze zájemce, stav vztahu ani výhra
 *    příležitosti nemění tarif, nároky, platby ani oprávnění.
 *  - Očekávaná hodnota zájemce a navýšení MRR u příležitosti jsou potenciál,
 *    nikdy se nesčítají se skutečným MRR.
 *  - Signál obchodní příležitosti vzniká jen z existujících dat (nároky, členové,
 *    pobočky, spotřeba SMS, zakázky, analytika funkcí, poznámky „požadavek“).
 *    Kde zdroj dat chybí, signál se nevytvoří.
 */
import type { Ton, Ukol } from "../prehled";
import type { Cesta } from "../smerovani";

// ── Číselníky ──────────────────────────────────────────────────────────────

export const FAZE = [
  { id: "novy", nazev: "Nový zájemce", otevrena: true },
  { id: "kontaktovano", nazev: "Kontaktováno", otevrena: true },
  { id: "prezentace", nazev: "Domluvená prezentace", otevrena: true },
  { id: "rozhodovani", nazev: "Rozhodování", otevrena: true },
  { id: "zkusebni", nazev: "Zkušební období", otevrena: true },
  { id: "platici", nazev: "Platící zákazník", otevrena: false },
  { id: "neuspesna", nazev: "Neúspěšná příležitost", otevrena: false },
  { id: "ukoncena", nazev: "Ukončená spolupráce", otevrena: false },
] as const;
export type Faze = (typeof FAZE)[number]["id"];
export const NAZEV_FAZE = Object.fromEntries(FAZE.map((f) => [f.id, f.nazev])) as Record<Faze, string>;
export const TON_FAZE: Record<Faze, Ton> = { novy: "klid", kontaktovano: "klid", prezentace: "klid", rozhodovani: "pozor", zkusebni: "pozor", platici: "ok", neuspesna: "klid", ukoncena: "klid" };
export const jeOtevrenaFaze = (f: Faze): boolean => FAZE.find((x) => x.id === f)?.otevrena ?? false;

export const VZTAHY = [
  { id: "novy", nazev: "Nový zákazník" },
  { id: "onboarding", nazev: "Zavádění" },
  { id: "aktivni", nazev: "Aktivní spolupráce" },
  { id: "rozvoj", nazev: "Obchodní rozvoj" },
  { id: "riziko", nazev: "Riziko odchodu" },
  { id: "pozastaveny", nazev: "Pozastaveno" },
  { id: "ukonceny", nazev: "Ukončená spolupráce" },
] as const;
export type Vztah = (typeof VZTAHY)[number]["id"];
export const NAZEV_VZTAHU = Object.fromEntries(VZTAHY.map((f) => [f.id, f.nazev])) as Record<Vztah, string>;
export const TON_VZTAHU: Record<Vztah, Ton> = { novy: "klid", onboarding: "pozor", aktivni: "ok", rozvoj: "ok", riziko: "problem", pozastaveny: "pozor", ukonceny: "klid" };

export const ZDROJE = [
  { id: "doporuceni", nazev: "Doporučení" },
  { id: "web", nazev: "Web Jobi" },
  { id: "vyhledavani", nazev: "Vyhledávání" },
  { id: "socialni_site", nazev: "Sociální sítě" },
  { id: "reklama", nazev: "Reklama" },
  { id: "primy_kontakt", nazev: "Přímý kontakt" },
  { id: "akce", nazev: "Akce / veletrh" },
  { id: "partner", nazev: "Partner" },
  { id: "jine", nazev: "Jiný" },
] as const;
export type Zdroj = (typeof ZDROJE)[number]["id"];
export const NAZEV_ZDROJE = Object.fromEntries(ZDROJE.map((f) => [f.id, f.nazev])) as Record<Zdroj, string>;

export const TYPY_POZNAMEK = [
  { id: "poznamka", nazev: "Poznámka" },
  { id: "telefonat", nazev: "Telefonát" },
  { id: "schuzka", nazev: "Schůzka" },
  { id: "pozadavek", nazev: "Požadavek" },
  { id: "technicky_problem", nazev: "Technický problém" },
  { id: "nabidka", nazev: "Nabídka" },
] as const;
export type TypPoznamky = (typeof TYPY_POZNAMEK)[number]["id"];
export const NAZEV_TYPU_POZNAMKY = Object.fromEntries(TYPY_POZNAMEK.map((f) => [f.id, f.nazev])) as Record<TypPoznamky, string>;

export const PRIORITY = [{ id: "vysoka", nazev: "Vysoká" }, { id: "normalni", nazev: "Normální" }, { id: "nizka", nazev: "Nízká" }] as const;
export type Priorita = (typeof PRIORITY)[number]["id"];
export const NAZEV_PRIORITY = Object.fromEntries(PRIORITY.map((f) => [f.id, f.nazev])) as Record<Priorita, string>;

export const STAVY_UKOLU = [{ id: "otevreny", nazev: "Otevřený" }, { id: "rozpracovany", nazev: "Rozpracovaný" }, { id: "hotovo", nazev: "Hotovo" }, { id: "zruseno", nazev: "Zrušeno" }] as const;
export type StavUkolu = (typeof STAVY_UKOLU)[number]["id"];
export const NAZEV_STAVU_UKOLU = Object.fromEntries(STAVY_UKOLU.map((f) => [f.id, f.nazev])) as Record<StavUkolu, string>;

export const STAVY_PRILEZITOSTI = [
  { id: "otevrena", nazev: "Otevřená" }, { id: "nabidnuto", nazev: "Nabídnuto" }, { id: "vyhrana", nazev: "Vyhraná" },
  { id: "prohrana", nazev: "Prohraná" }, { id: "odlozena", nazev: "Odložená" },
] as const;
export type StavPrilezitosti = (typeof STAVY_PRILEZITOSTI)[number]["id"];
export const NAZEV_STAVU_PRILEZITOSTI = Object.fromEntries(STAVY_PRILEZITOSTI.map((f) => [f.id, f.nazev])) as Record<StavPrilezitosti, string>;
export const TON_PRILEZITOSTI: Record<StavPrilezitosti, Ton> = { otevrena: "pozor", nabidnuto: "pozor", vyhrana: "ok", prohrana: "klid", odlozena: "klid" };
export const jeOtevrenaPrilezitost = (s: StavPrilezitosti): boolean => s === "otevrena" || s === "nabidnuto";

export const TYPY_PRILEZITOSTI = [
  { id: "tarif", nazev: "Vyšší tarif" }, { id: "modul", nazev: "Modul / doplněk" }, { id: "pobocky", nazev: "Další pobočky" },
  { id: "sms", nazev: "SMS balíčky" }, { id: "clenove", nazev: "Další členové" }, { id: "integrace", nazev: "Integrace" },
  { id: "individualni", nazev: "Individuální funkce" }, { id: "jine", nazev: "Jiné" },
] as const;
export type TypPrilezitosti = (typeof TYPY_PRILEZITOSTI)[number]["id"];
export const NAZEV_TYPU_PRILEZITOSTI = Object.fromEntries(TYPY_PRILEZITOSTI.map((f) => [f.id, f.nazev])) as Record<TypPrilezitosti, string>;

// ── Záznamy ────────────────────────────────────────────────────────────────

export type Zakaznik = {
  serviceId: string; vztah: Vztah; zdroj: Zdroj | null; zdrojDetail: string | null;
  prvniKontakt: string | null; zacatekSpoluprace: string | null; posledniKontakt: string | null; dalsiKontakt: string | null;
  stitky: string[]; podminky: string | null; duvodUkonceni: string | null; verze: number; updatedAt: string | null;
};
export type Zajemce = {
  id: string; nazev: string; ico: string | null; mesto: string | null; web: string | null; faze: Faze; zdroj: Zdroj | null;
  poznamka: string | null; dalsiKrok: string | null; termin: string | null; hodnotaMesicne: number | null; duvodNeuspechu: string | null;
  serviceId: string | null; archivovano: boolean; verze: number; createdAt: string; updatedAt: string;
};
export type Kontakt = { id: string; serviceId: string | null; zajemceId: string | null; jmeno: string; role: string | null; email: string | null; telefon: string | null; poznamka: string | null; hlavni: boolean };
export type Poznamka = { id: string; serviceId: string | null; zajemceId: string | null; prilezitostId: string | null; typ: TypPoznamky; text: string; pripnuto: boolean; autorEmail: string | null; createdAt: string; upravenoAt: string | null };
export type UkolCrm = { id: string; nazev: string; popis: string | null; termin: string | null; priorita: Priorita; stav: StavUkolu; serviceId: string | null; zajemceId: string | null; prilezitostId: string | null; dokoncenoAt: string | null; createdAt: string };
export type Prilezitost = {
  id: string; serviceId: string | null; zajemceId: string | null; nazev: string; typ: TypPrilezitosti; signal: string | null; mrrNavyseni: number | null;
  stav: StavPrilezitosti; termin: string | null; poznamka: string | null; duvod: string | null; uzavrenoAt: string | null; verze: number; createdAt: string;
};
export type AuditZaznam = {
  id: number; at: string; kdoEmail: string | null; serviceId: string | null; zajemceId: string | null; entita: string; entitaId: string | null;
  akce: string; puvodni: Record<string, unknown> | null; nove: Record<string, unknown> | null; duvod: string | null; vratitelne: boolean; vraciId: number | null;
};

// ── Datum ──────────────────────────────────────────────────────────────────

/** Dnešní den v Praze jako YYYY-MM-DD (úkoly a termíny jsou kalendářní dny). */
export function denPraha(ted: Date): string {
  return ted.toLocaleDateString("sv-SE", { timeZone: "Europe/Prague" });
}
export function posunDen(den: string, dni: number): string {
  const d = new Date(`${den}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dni);
  return d.toISOString().slice(0, 10);
}
export function rozdilDni(od: string, do_: string): number {
  return Math.round((new Date(`${do_}T12:00:00Z`).getTime() - new Date(`${od}T12:00:00Z`).getTime()) / 86_400_000);
}

// ── Úkoly ──────────────────────────────────────────────────────────────────

export const SKUPINY_UKOLU_CRM = [
  { id: "po_splatnosti", nazev: "Po splatnosti" },
  { id: "dnes", nazev: "Dnes" },
  { id: "nadchazejici", nazev: "Nadcházející" },
  { id: "dokoncene", nazev: "Dokončené" },
] as const;
export type SkupinaUkoluCrm = (typeof SKUPINY_UKOLU_CRM)[number]["id"];

const PORADI_PRIORITY: Record<Priorita, number> = { vysoka: 0, normalni: 1, nizka: 2 };
export const jeHotovy = (u: Pick<UkolCrm, "stav">): boolean => u.stav === "hotovo" || u.stav === "zruseno";

export function skupinaUkolu(u: Pick<UkolCrm, "stav" | "termin">, dnes: string): SkupinaUkoluCrm {
  if (jeHotovy(u)) return "dokoncene";
  if (u.termin && u.termin < dnes) return "po_splatnosti";
  if (u.termin === dnes) return "dnes";
  return "nadchazejici";
}

/** Úkoly po skupinách. Otevřené: termín vzestupně (bez termínu na konec), pak priorita; dokončené od nejnovějších. */
export function rozdelUkoly(ukoly: readonly UkolCrm[], dnes: string): Record<SkupinaUkoluCrm, UkolCrm[]> {
  const out: Record<SkupinaUkoluCrm, UkolCrm[]> = { po_splatnosti: [], dnes: [], nadchazejici: [], dokoncene: [] };
  for (const u of ukoly) out[skupinaUkolu(u, dnes)].push(u);
  const otevrene = (a: UkolCrm, b: UkolCrm) =>
    (a.termin ?? "9999").localeCompare(b.termin ?? "9999") || PORADI_PRIORITY[a.priorita] - PORADI_PRIORITY[b.priorita] || a.createdAt.localeCompare(b.createdAt);
  out.po_splatnosti.sort(otevrene); out.dnes.sort(otevrene); out.nadchazejici.sort(otevrene);
  out.dokoncene.sort((a, b) => (b.dokoncenoAt ?? b.createdAt).localeCompare(a.dokoncenoAt ?? a.createdAt));
  return out;
}

/**
 * Úkoly CRM pro centrum „K vyřízení“: otevřené úkoly po splatnosti a na dnešek
 * a naplánované kontakty zákazníků (další kontakt dnes nebo dřív). Jen připomínky –
 * nic se nikomu neposílá.
 */
export function ukolyKVyrizeni(
  ukoly: readonly UkolCrm[], zakaznici: readonly Zakaznik[], ted: Date,
  nazevServisu: (id: string) => string | null, nazevZajemce: (id: string) => string | null,
): Ukol[] {
  const dnes = denPraha(ted);
  const out: Ukol[] = [];
  const kVazbe = (u: UkolCrm) => (u.serviceId ? nazevServisu(u.serviceId) : u.zajemceId ? nazevZajemce(u.zajemceId) : null);
  for (const u of ukoly) {
    const sk = skupinaUkolu(u, dnes);
    if (sk !== "po_splatnosti" && sk !== "dnes") continue;
    const zpozdeni = sk === "po_splatnosti" ? rozdilDni(u.termin!, dnes) : 0;
    const vazba = kVazbe(u);
    out.push({
      klic: `crm-ukol:${u.id}`, ton: sk === "po_splatnosti" && u.priorita === "vysoka" ? "problem" : "pozor", druh: "Úkol", skupina: "crm", castka: null,
      text: u.nazev, detail: [sk === "dnes" ? "termín dnes" : "po termínu", u.priorita === "vysoka" ? "vysoká priorita" : null, vazba].filter(Boolean).join(" · "),
      stari: sk === "dnes" ? "dnes" : `${zpozdeni} ${zpozdeni === 1 ? "den" : zpozdeni < 5 ? "dny" : "dní"}`, servis: u.serviceId,
      akce: "Otevřít úkol", cil: { sekce: "obchod", cast: "ukoly", parametry: { ukol: u.id } },
    });
  }
  for (const z of zakaznici) {
    if (!z.dalsiKontakt || z.dalsiKontakt > dnes || z.vztah === "ukonceny") continue;
    const nazev = nazevServisu(z.serviceId);
    if (!nazev) continue;
    const dni = rozdilDni(z.dalsiKontakt, dnes);
    out.push({
      klic: `crm-kontakt:${z.serviceId}`, ton: "klid", druh: "Úkol", skupina: "crm", castka: null,
      text: `${nazev}: naplánovaný kontakt`, detail: dni === 0 ? "Další kontakt naplánovaný na dnešek" : `Další kontakt měl být ${dni === 1 ? "včera" : `před ${dni} dny`}`,
      stari: dni === 0 ? "dnes" : `${dni} ${dni === 1 ? "den" : dni < 5 ? "dny" : "dní"}`, servis: z.serviceId,
      akce: "CRM zákazníka", cil: { sekce: "servisy", servis: z.serviceId, zalozka: "crm" },
    });
  }
  return out;
}

// ── Zájemci a pipeline ─────────────────────────────────────────────────────

/** Normalizace názvu pro upozornění na duplicitu – stejné pravidlo jako _crm_norm v databázi. */
export function normalizujNazev(t: string | null | undefined): string {
  const s = (t ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ");
  return ` ${s} `.replace(/ (s r o|sro|spol|a s|v o s|k s|z s|o p s|z u)(?= )/g, " ").replace(/[^a-z0-9]/g, "");
}

export type MoznaDuplicita = { druh: "zajemce" | "servis"; id: string; nazev: string; shoda: "ico" | "nazev" | "podobny" };

/** Možné duplicity pro okamžité upozornění ve formuláři. Rozhoduje databáze; nic se neslučuje. */
export function mozneDuplicity(nazev: string, ico: string | null, zajemci: readonly Pick<Zajemce, "id" | "nazev" | "ico" | "archivovano">[], servisy: readonly { id: string; nazev: string }[], vlastniId?: string): MoznaDuplicita[] {
  const n = normalizujNazev(nazev);
  const icoN = (ico ?? "").replace(/\s/g, "") || null;
  const podobne = (jine: string) => {
    const m = normalizujNazev(jine);
    if (n.length >= 3 && m === n) return "nazev" as const;
    if (n.length >= 5 && m.length >= 5 && (m.includes(n) || n.includes(m))) return "podobny" as const;
    return null;
  };
  const out: MoznaDuplicita[] = [];
  for (const z of zajemci) {
    if (z.archivovano || z.id === vlastniId) continue;
    const shoda = icoN && z.ico === icoN ? "ico" as const : podobne(z.nazev);
    if (shoda) out.push({ druh: "zajemce", id: z.id, nazev: z.nazev, shoda });
  }
  for (const s of servisy) { const shoda = podobne(s.nazev); if (shoda) out.push({ druh: "servis", id: s.id, nazev: s.nazev, shoda }); }
  const poradi = { ico: 0, nazev: 1, podobny: 2 };
  return out.sort((a, b) => poradi[a.shoda] - poradi[b.shoda]).slice(0, 8);
}

export type SouhrnFaze = { faze: Faze; pocet: number; hodnota: number; bezHodnoty: number };
/** Počty a očekávaná hodnota po fázích (jen aktivní zájemci). Hodnota je potenciál, ne MRR. */
export function souhrnPipeline(zajemci: readonly Zajemce[], dnes: string): { faze: SouhrnFaze[]; otevrenych: number; potencial: number; poTerminu: number } {
  const faze = FAZE.map((f) => ({ faze: f.id as Faze, pocet: 0, hodnota: 0, bezHodnoty: 0 }));
  const idx = new Map(faze.map((f, i) => [f.faze, i]));
  let otevrenych = 0, potencial = 0, poTerminu = 0;
  for (const z of zajemci) {
    if (z.archivovano) continue;
    if (jeOtevrenaFaze(z.faze) && z.termin && z.termin < dnes) poTerminu += 1;
    const f = faze[idx.get(z.faze)!];
    f.pocet += 1;
    if (z.hodnotaMesicne === null) f.bezHodnoty += 1; else f.hodnota += z.hodnotaMesicne;
    if (jeOtevrenaFaze(z.faze)) { otevrenych += 1; potencial += z.hodnotaMesicne ?? 0; }
  }
  return { faze, otevrenych, potencial, poTerminu };
}

export type FiltrZajemcu = { q?: string; faze?: Faze | "otevrene" | "vse"; zdroj?: Zdroj | null; poTerminu?: boolean };
export function filtrujZajemce(zajemci: readonly Zajemce[], f: FiltrZajemcu, dnes: string): Zajemce[] {
  const q = normalizujNazev(f.q ?? "");
  const qText = (f.q ?? "").trim().toLowerCase();
  return zajemci.filter((z) => {
    if (z.archivovano) return false;
    if (f.faze === "otevrene" || f.faze === undefined) { if (!jeOtevrenaFaze(z.faze)) return false; }
    else if (f.faze !== "vse" && z.faze !== f.faze) return false;
    if (f.zdroj && z.zdroj !== f.zdroj) return false;
    if (f.poTerminu && !(z.termin && z.termin < dnes)) return false;
    if (qText) return normalizujNazev(z.nazev).includes(q) || (z.ico ?? "").includes(qText) || (z.mesto ?? "").toLowerCase().includes(qText);
    return true;
  });
}

export const RAZENI_ZAJEMCU = ["termin", "nazev", "hodnota", "faze", "zmena"] as const;
export type RazeniZajemcu = (typeof RAZENI_ZAJEMCU)[number];
export function seradZajemce(zajemci: readonly Zajemce[], r: RazeniZajemcu, sestupne = false): Zajemce[] {
  const fIdx = new Map(FAZE.map((f, i) => [f.id as string, i]));
  const klic = (z: Zajemce): string | number => {
    switch (r) {
      case "termin": return z.termin ?? "9999-99-99";
      case "nazev": return normalizujNazev(z.nazev);
      case "hodnota": return z.hodnotaMesicne ?? -1;
      case "faze": return fIdx.get(z.faze) ?? 99;
      case "zmena": return z.updatedAt;
    }
  };
  const smer = sestupne ? -1 : 1;
  return [...zajemci].sort((a, b) => {
    const ka = klic(a), kb = klic(b);
    const v = typeof ka === "string" ? ka.localeCompare(kb as string, "cs") : ka - (kb as number);
    return v !== 0 ? v * smer : a.nazev.localeCompare(b.nazev, "cs");
  });
}

// ── Obchodní příležitosti: objektivní signály ──────────────────────────────

export type VstupSignalu = {
  serviceId: string;
  nazev: string;
  /** Počítá se do obchodních čísel (ne interní, testovací ani vypnutý). */
  obchodni: boolean;
  clenu: number | null;
  /** Kvóta nároku „members“; null = bez omezení / neznámo. */
  limitClenu: number | null;
  pobocek: number | null;
  limitPobocek: number | null;
  sms: { segmenty: number; limit: number | null } | null;
  zakazky30: number | null;
  zakazkyPred30: number | null;
  /** Zakázky za poslední 3 celé třicetidenní úseky (nejstarší první) – jen v detailu z analytiky. */
  zakazky3x30?: [number, number, number] | null;
  /** Názvy funkcí, které má servis zapnuté nebo zaplacené, ale nedokončené nastavení (analytika). */
  nedokonceneFunkce?: string[] | null;
  /** Neuzavřené požadavky zákazníka (poznámky typu „požadavek“). */
  pozadavky: readonly Pick<Poznamka, "id" | "text" | "createdAt" | "serviceId" | "typ">[];
  prilezitosti: readonly Pick<Prilezitost, "serviceId" | "signal" | "stav">[];
};

export type SignalPrilezitosti = {
  kod: string;
  serviceId: string;
  servis: string;
  typ: TypPrilezitosti;
  nazev: string;
  duvod: string;
  pravidlo: string;
  /** Už existuje otevřená příležitost ze stejného signálu. */
  zalozena: boolean;
};

const tvar = (n: number, a: string, b: string, c: string) => `${n} ${n === 1 ? a : n >= 2 && n <= 4 ? b : c}`;

/**
 * Objektivní signály obchodní příležitosti jednoho servisu. Jen z dat, která
 * Owner skutečně má; když zdroj chybí (null), signál se nevytvoří. Neodhaduje
 * částky – navýšení MRR zadává majitel ručně u příležitosti.
 */
export function signalyPrilezitosti(v: VstupSignalu): SignalPrilezitosti[] {
  if (!v.obchodni) return [];
  const out: Omit<SignalPrilezitosti, "zalozena" | "serviceId" | "servis">[] = [];

  if (v.clenu !== null && v.limitClenu !== null && v.limitClenu > 0 && (v.clenu > v.limitClenu || (v.limitClenu >= 3 && v.clenu >= Math.ceil(v.limitClenu * 0.8)))) {
    out.push({ kod: "clenove-limit", typ: "clenove", nazev: v.clenu >= v.limitClenu ? "Plný limit členů" : "Blíží se limit členů", duvod: `${v.clenu} z ${v.limitClenu} členů týmu.`, pravidlo: "Počet členů aspoň 80 % limitu tarifu (u limitu pod 3 jen při překročení)." });
  }
  if (v.pobocek !== null && v.limitPobocek !== null && v.limitPobocek > 0 && (v.pobocek > v.limitPobocek || (v.limitPobocek >= 2 && v.pobocek >= v.limitPobocek))) {
    out.push({ kod: "pobocky-limit", typ: "pobocky", nazev: "Využité všechny pobočky", duvod: `${v.pobocek} z ${v.limitPobocek} poboček v ceně.`, pravidlo: "Využité všechny pobočky tarifu (aspoň 2) nebo překročený limit." });
  }
  if (v.sms && v.sms.limit && v.sms.limit > 0 && v.sms.segmenty >= v.sms.limit * 0.8) {
    const p = Math.round((v.sms.segmenty / v.sms.limit) * 100);
    out.push({ kod: "sms-limit", typ: "sms", nazev: p >= 100 ? "Vyčerpaný limit SMS" : "Blíží se limit SMS", duvod: `${v.sms.segmenty} z ${v.sms.limit} SMS segmentů tento měsíc (${p} %).`, pravidlo: "Spotřeba SMS v měsíci aspoň 80 % limitu." });
  }
  const m = v.zakazky3x30;
  if (m && m[0] >= 5 && m[1] >= m[0] && m[2] > m[1] && m[2] >= m[0] * 1.3) {
    out.push({ kod: "rust-90", typ: "tarif", nazev: "Dlouhodobý růst", duvod: `Zakázky po 30 dnech: ${m.join(" → ")}.`, pravidlo: "Tři po sobě jdoucí třicetidenní úseky bez poklesu, poslední aspoň o 30 % nad prvním (aspoň 5 zakázek)." });
  } else if (v.zakazky30 !== null && v.zakazkyPred30 !== null && v.zakazkyPred30 >= 5 && v.zakazky30 >= 10 && v.zakazky30 >= v.zakazkyPred30 * 1.3) {
    out.push({ kod: "rust-30", typ: "tarif", nazev: "Růst aktivity", duvod: `${tvar(v.zakazky30, "zakázka", "zakázky", "zakázek")} za 30 dní, předtím ${v.zakazkyPred30}.`, pravidlo: "Za 30 dní aspoň o 30 % víc zakázek než v předchozích 30 dnech (aspoň 10 a předtím aspoň 5)." });
  }
  for (const f of v.nedokonceneFunkce ?? []) {
    out.push({ kod: `nedokonceno:${normalizujNazev(f).slice(0, 40)}`, typ: "modul", nazev: `${f}: aktivované, nedokončené`, duvod: "Funkce je zapnutá nebo zaplacená, ale chybí její nastavení – příležitost pomoct s dokončením.", pravidlo: "Analytika funkcí: nárok nebo aktivace bez dokončené konfigurace." });
  }
  if (v.pozadavky.length) {
    const posledni = [...v.pozadavky].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    out.push({ kod: "pozadavek", typ: "individualni", nazev: v.pozadavky.length === 1 ? "Požadavek zákazníka" : `${v.pozadavky.length} požadavky zákazníka`, duvod: `Poslední: „${posledni.text.length > 90 ? `${posledni.text.slice(0, 90)}…` : posledni.text}“`, pravidlo: "Poznámka typu „Požadavek“ za posledních 90 dní." });
  }
  const zalozene = new Set(v.prilezitosti.filter((p) => p.serviceId === v.serviceId && p.signal && jeOtevrenaPrilezitost(p.stav)).map((p) => p.signal!));
  return out.map((s) => ({ ...s, serviceId: v.serviceId, servis: v.nazev, zalozena: zalozene.has(s.kod) }));
}

/** Součet očekávaného navýšení otevřených příležitostí – potenciál, nikdy MRR. */
export function potencialPrilezitosti(p: readonly Prilezitost[]): { pocet: number; mrr: number; bezCastky: number } {
  let pocet = 0, mrr = 0, bezCastky = 0;
  for (const x of p) {
    if (!jeOtevrenaPrilezitost(x.stav)) continue;
    pocet += 1;
    if (x.mrrNavyseni === null) bezCastky += 1; else mrr += x.mrrNavyseni;
  }
  return { pocet, mrr, bezCastky };
}

// ── Časová osa zákazníka ───────────────────────────────────────────────────

export type DruhUdalosti = "platba" | "faktura" | "cena" | "modul" | "clenstvi" | "obchod" | "poznamka" | "ukol" | "prilezitost" | "technika" | "sprava";
export const NAZEV_DRUHU_UDALOSTI: Record<DruhUdalosti, string> = {
  platba: "Platby", faktura: "Faktury", cena: "Změny cen", modul: "Moduly", clenstvi: "Tým", obchod: "Obchodní stav",
  poznamka: "Poznámky", ukol: "Úkoly", prilezitost: "Příležitosti", technika: "Technika", sprava: "Administrativa",
};
export type Udalost = { id: string; at: string; druh: DruhUdalosti; nazev: string; detail?: string | null; castka?: number | null; ton?: Ton; odkaz?: Cesta | null };

/** Jedna chronologická osa ze všech zdrojů (nejnovější první, bez duplicit, volitelný filtr druhů). */
export function slozCasovouOsu(zdroje: readonly (readonly Udalost[])[], druhy?: readonly DruhUdalosti[] | null, limit = 500): Udalost[] {
  const videno = new Set<string>();
  const vse: Udalost[] = [];
  for (const z of zdroje) for (const u of z) {
    if (videno.has(u.id) || !u.at || Number.isNaN(new Date(u.at).getTime())) continue;
    if (druhy && druhy.length && !druhy.includes(u.druh)) continue;
    videno.add(u.id); vse.push(u);
  }
  return vse.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime() || a.id.localeCompare(b.id)).slice(0, limit);
}

/** Události po dnech (Praha) pro vykreslení s nadpisy dnů. */
export function poDnech(udalosti: readonly Udalost[]): { den: string; udalosti: Udalost[] }[] {
  const out: { den: string; udalosti: Udalost[] }[] = [];
  for (const u of udalosti) {
    const den = u.at.length === 10 ? u.at : denPraha(new Date(u.at));
    const posl = out[out.length - 1];
    if (posl && posl.den === den) posl.udalosti.push(u); else out.push({ den, udalosti: [u] });
  }
  return out;
}

type R = Record<string, unknown>;
const kc = (n: number) => `${Math.round(n).toLocaleString("cs-CZ")}\u00a0Kč`;

export function udalostiPlateb(radky: readonly R[]): Udalost[] {
  return radky.filter((r) => r.zaplaceno_at).map((r) => {
    const zrcadlo = typeof r.poznamka === "string" && /^Faktura /.test(r.poznamka);
    return { id: `platba:${r.id}`, at: r.zaplaceno_at as string, druh: "platba" as const, nazev: zrcadlo ? `Měsíc ${r.obdobi} uhrazen fakturou` : `Platba za ${r.obdobi}`, detail: zrcadlo ? (r.poznamka as string) : ((r.poznamka as string | null) ?? null), castka: zrcadlo ? null : Number(r.castka) || null, ton: "ok" as Ton };
  });
}
export function udalostiAudituPlateb(radky: readonly R[]): Udalost[] {
  return radky.filter((r) => r.akce !== "vytvoren").map((r) => ({ id: `platby_audit:${r.id}`, at: r.at as string, druh: "platba" as const, nazev: `Platba za ${r.obdobi}: ${r.akce === "smazan" ? "smazána" : "opravena"}`, detail: (r.duvod as string | null) ?? null, ton: "pozor" as Ton }));
}
export function udalostiFaktur(radky: readonly R[]): Udalost[] {
  const out: Udalost[] = [];
  for (const r of radky) {
    out.push({ id: `faktura:${r.id}`, at: (r.vystaveno as string) ?? (r.created_at as string), druh: "faktura", nazev: `Faktura ${r.cislo ?? ""} vystavena`.replace(/\s+/g, " "), detail: r.stav === "stornovana" ? "stornovaná" : ((r.popis as string | null) ?? null), castka: Number(r.castka) || null, ton: r.stav === "stornovana" ? "klid" : undefined });
    if (r.zaplaceno) out.push({ id: `faktura-uhrada:${r.id}`, at: r.zaplaceno as string, druh: "faktura", nazev: `Faktura ${r.cislo ?? ""} uhrazena`.replace(/\s+/g, " "), castka: Number(r.uhrazeno ?? r.castka) || null, ton: "ok" });
  }
  return out;
}
/** Změny ceny ze snímků historie cen (platby_ceny): první snímek = zavedení, další = změna proti předchozímu. */
export function udalostiCen(snimky: readonly R[]): Udalost[] {
  const serazene = [...snimky].sort((a, b) => String(a.platne_od).localeCompare(String(b.platne_od)));
  return serazene.map((r, i) => {
    const pred = i > 0 ? serazene[i - 1] : null;
    const cena = Number(r.cena_mesicne);
    const zdroj = r.zdroj as string;
    const nazev = zdroj === "zavedeni" ? `Evidence cen zahájena: ${kc(cena)}/měs.` : pred && Number(pred.cena_mesicne) !== cena ? `Cena ${kc(Number(pred.cena_mesicne))} → ${kc(cena)}/měs.` : `Předplatné upraveno (${kc(cena)}/měs.)`;
    const detail = [r.tarif ? `tarif ${r.tarif}` : null, r.zruseno_k ? `zrušeno k ${r.zruseno_k}` : null, r.aktivni === false ? "neaktivní" : null].filter(Boolean).join(" · ") || null;
    return { id: `cena:${r.id ?? r.platne_od}`, at: r.platne_od as string, druh: "cena" as const, nazev, detail };
  });
}
export function udalostiNaroku(radky: readonly R[], nazevModulu: (m: string) => string): Udalost[] {
  return radky.map((r) => {
    const zmena = r.updated_at && r.created_at && String(r.updated_at).slice(0, 16) !== String(r.created_at).slice(0, 16);
    const nazev = `${nazevModulu(r.module as string)}: ${zmena ? "nárok upraven" : r.active ? "nárok přidán" : "nárok vypnutý"}`;
    const detail = [r.active ? "aktivní" : "vypnutý", r.valid_until ? `do ${String(r.valid_until).slice(0, 10)}` : null, r.zdroj ? `zdroj ${r.zdroj}` : null].filter(Boolean).join(" · ");
    return { id: `narok:${r.id}`, at: ((zmena ? r.updated_at : r.created_at) as string), druh: "modul" as const, nazev, detail };
  });
}
export function udalostiClenstvi(radky: readonly R[], pozvanky: readonly R[]): Udalost[] {
  const role: Record<string, string> = { owner: "vlastník", admin: "správce", member: "člen" };
  return [
    ...radky.filter((r) => !r.skryty).map((r) => ({ id: `clen:${r.user_id}`, at: r.created_at as string, druh: "clenstvi" as const, nazev: `Nový člen týmu (${role[r.role as string] ?? r.role})`, detail: r.pozastaveno ? "nyní pozastavený" : null })),
    ...pozvanky.map((r) => ({ id: `pozvanka:${r.id}`, at: r.created_at as string, druh: "clenstvi" as const, nazev: `Pozvánka do týmu (${role[r.role as string] ?? r.role})`, detail: r.accepted_at ? "přijatá" : "nepřijatá" })),
  ];
}

const POLE_CRM: Record<string, string> = {
  vztah: "Obchodní vztah", zdroj: "Zdroj", zdroj_detail: "Zdroj – upřesnění", prvni_kontakt: "První kontakt", zacatek_spoluprace: "Začátek spolupráce",
  posledni_kontakt: "Poslední kontakt", dalsi_kontakt: "Další kontakt", stitky: "Štítky", podminky: "Individuální podmínky", duvod_ukonceni: "Důvod ukončení",
  nazev: "Název", ico: "IČO", mesto: "Město", web: "Web", faze: "Fáze", poznamka: "Poznámka", dalsi_krok: "Další krok", termin: "Termín",
  hodnota_mesicne: "Očekávaná hodnota", duvod_neuspechu: "Důvod neúspěchu", stav: "Stav", priorita: "Priorita", typ: "Typ", mrr_navyseni: "Navýšení MRR",
  signal: "Signál", service_id: "Servis", zajemce_id: "Zájemce", prilezitost_id: "Příležitost", pripnuto: "Připnuto", duvod: "Důvod",
};
const ENTITY: Record<string, string> = { crm_zakaznik: "CRM profil", crm_zajemce: "Zájemce", crm_kontakt: "Kontakt", crm_poznamka: "Poznámka", crm_ukol: "Úkol", crm_prilezitost: "Příležitost" };
const AKCE: Record<string, string> = { vytvoren: "vytvořen", zmenen: "změněn", vztah: "změna vztahu", faze: "změna fáze", propojen: "propojen se servisem", odpojen: "odpojen od servisu", archivovan: "archivován", pripnuta: "připnuta", odepnuta: "odepnuta", stav: "změna stavu", vraceni: "vrácení změny" };

export function nazevPole(p: string): string { return POLE_CRM[p] ?? p; }

/** Hodnota pole pro zobrazení (číselníky přeložené). */
export function hodnotaPole(pole: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "–";
  if (Array.isArray(v)) return v.length ? v.join(", ") : "–";
  if (typeof v === "boolean") return v ? "ano" : "ne";
  const s = String(v);
  if (pole === "vztah") return NAZEV_VZTAHU[s as Vztah] ?? s;
  if (pole === "faze") return NAZEV_FAZE[s as Faze] ?? s;
  if (pole === "zdroj") return NAZEV_ZDROJE[s as Zdroj] ?? s;
  if (pole === "priorita") return NAZEV_PRIORITY[s as Priorita] ?? s;
  if (pole === "typ") return NAZEV_TYPU_POZNAMKY[s as TypPoznamky] ?? NAZEV_TYPU_PRILEZITOSTI[s as TypPrilezitosti] ?? s;
  if (pole === "hodnota_mesicne" || pole === "mrr_navyseni") return kc(Number(s));
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) { const [r, m, d] = s.split("-"); return `${Number(d)}. ${Number(m)}. ${r}`; }
  return s;
}

/** Lidský popis auditního záznamu a seznam změněných polí. */
export function popisAuditu(a: Pick<AuditZaznam, "entita" | "akce" | "puvodni" | "nove">): { nazev: string; zmeny: { pole: string; puvodni: string; nove: string }[] } {
  const nazev = `${ENTITY[a.entita] ?? a.entita}: ${AKCE[a.akce] ?? a.akce}`;
  // Kontakty: v auditu jsou jen názvy polí (osobní údaje se neukládají).
  if (a.nove && Array.isArray((a.nove as R).pole)) return { nazev, zmeny: ((a.nove as R).pole as string[]).map((p) => ({ pole: nazevPole(p), puvodni: "", nove: "změněno" })) };
  const klice = new Set([...Object.keys(a.puvodni ?? {}), ...Object.keys(a.nove ?? {})]);
  klice.delete("text_zmenen");
  const zmeny = [...klice].map((k) => ({ pole: nazevPole(k), puvodni: a.puvodni ? hodnotaPole(k, (a.puvodni as R)[k]) : "", nove: a.nove ? hodnotaPole(k, (a.nove as R)[k]) : "" }));
  if (a.nove && (a.nove as R).text_zmenen === true) zmeny.push({ pole: "Text", puvodni: "", nove: "upraven" });
  return { nazev, zmeny };
}

export function udalostiAuditu(radky: readonly AuditZaznam[]): Udalost[] {
  return radky.map((a) => {
    const p = popisAuditu(a);
    const druh: DruhUdalosti = a.entita === "crm_poznamka" ? "poznamka" : a.entita === "crm_ukol" ? "ukol" : a.entita === "crm_prilezitost" ? "prilezitost" : a.entita.startsWith("crm_") ? "obchod" : "sprava";
    return { id: `audit:${a.id}`, at: a.at, druh, nazev: p.nazev, detail: [p.zmeny.slice(0, 3).map((z) => (z.puvodni ? `${z.pole}: ${z.puvodni} → ${z.nove}` : `${z.pole}: ${z.nove}`)).join(" · "), a.duvod ? `důvod: ${a.duvod}` : null].filter(Boolean).join(" · ") || null };
  });
}

export function udalostiPoznamek(p: readonly Poznamka[]): Udalost[] {
  return p.map((x) => ({ id: `poznamka:${x.id}`, at: x.createdAt, druh: "poznamka" as const, nazev: `${NAZEV_TYPU_POZNAMKY[x.typ]}${x.pripnuto ? " (připnuto)" : ""}`, detail: x.text.length > 160 ? `${x.text.slice(0, 160)}…` : x.text, ton: x.typ === "technicky_problem" ? ("pozor" as Ton) : undefined }));
}
export function udalostiUkolu(u: readonly UkolCrm[]): Udalost[] {
  return u.flatMap((x) => [
    { id: `ukol:${x.id}`, at: x.createdAt, druh: "ukol" as const, nazev: `Úkol: ${x.nazev}`, detail: x.termin ? `termín ${hodnotaPole("termin", x.termin)}` : null },
    ...(x.dokoncenoAt ? [{ id: `ukol-hotovo:${x.id}`, at: x.dokoncenoAt, druh: "ukol" as const, nazev: `Úkol dokončen: ${x.nazev}`, ton: "ok" as Ton }] : []),
  ]);
}
export function udalostiPrilezitosti(p: readonly Prilezitost[]): Udalost[] {
  return p.flatMap((x) => [
    { id: `prilezitost:${x.id}`, at: x.createdAt, druh: "prilezitost" as const, nazev: `Příležitost: ${x.nazev}`, detail: x.mrrNavyseni !== null ? `očekávané navýšení ${kc(x.mrrNavyseni)}/měs. (mimo MRR)` : null },
    ...(x.uzavrenoAt ? [{ id: `prilezitost-uzavreni:${x.id}`, at: x.uzavrenoAt, druh: "prilezitost" as const, nazev: `Příležitost ${x.stav === "vyhrana" ? "vyhrána" : "prohrána"}: ${x.nazev}`, detail: x.duvod, ton: (x.stav === "vyhrana" ? "ok" : "klid") as Ton }] : []),
  ]);
}
/** Chyby aplikace seskupené po dni a kódu (zdroj je jen posledních 24 h). */
export function udalostiChyb(chyby: readonly { code: string; created_at: string }[]): Udalost[] {
  const m = new Map<string, { kod: string; pocet: number; posledni: string }>();
  for (const ch of chyby) {
    const klic = `${denPraha(new Date(ch.created_at))}:${ch.code}`;
    const x = m.get(klic) ?? { kod: ch.code, pocet: 0, posledni: ch.created_at };
    x.pocet += 1; if (ch.created_at > x.posledni) x.posledni = ch.created_at;
    m.set(klic, x);
  }
  return [...m.entries()].map(([k, x]) => ({ id: `chyba:${k}`, at: x.posledni, druh: "technika" as const, nazev: `Chyba ${x.kod}`, detail: `${x.pocet}× v ten den`, ton: "pozor" as Ton }));
}

// ── Uložené pohledy a oblíbené servisy (localStorage) ──────────────────────

export type OblastPohledu = "servisy" | "zajemci";
export type UlozenyPohled = { id: string; nazev: string; parametry: Record<string, string>; skryteSloupce?: string[] };

/** Parametry, které pohled ukládá (filtry, řazení, hledání) – ne otevřený náhled ani stránku. */
export const PARAMETRY_POHLEDU: Record<OblastPohledu, readonly string[]> = {
  servisy: ["pohled", "razeni", "smer", "q"],
  zajemci: ["faze", "zdroj", "razeni", "smer", "q", "zobrazeni", "termin"],
};

export function parsujPohledy(text: string | null): UlozenyPohled[] {
  try {
    const d = JSON.parse(text ?? "[]");
    if (!Array.isArray(d)) return [];
    return d.filter((p): p is UlozenyPohled => !!p && typeof p.id === "string" && typeof p.nazev === "string" && !!p.parametry && typeof p.parametry === "object")
      .map((p) => ({ id: p.id, nazev: p.nazev.slice(0, 60), parametry: Object.fromEntries(Object.entries(p.parametry).filter(([, v]) => typeof v === "string")) as Record<string, string>, ...(Array.isArray(p.skryteSloupce) ? { skryteSloupce: p.skryteSloupce.filter((x) => typeof x === "string") } : {}) }));
  } catch { return []; }
}

export function vyberParametry(oblast: OblastPohledu, parametry: Record<string, string> | undefined): Record<string, string> {
  return Object.fromEntries(Object.entries(parametry ?? {}).filter(([k, v]) => PARAMETRY_POHLEDU[oblast].includes(k) && v !== ""));
}

/** Přidá pohled; stejný název přepíše (nejvýš 20 pohledů na oblast). */
export function pridejPohled(seznam: readonly UlozenyPohled[], p: UlozenyPohled): UlozenyPohled[] {
  const nazev = p.nazev.trim().slice(0, 60);
  if (!nazev) return [...seznam];
  const bez = seznam.filter((x) => x.nazev.toLowerCase() !== nazev.toLowerCase());
  return [...bez, { ...p, nazev }].slice(-20);
}

/** Odpovídá aktuální stav obrazovky uloženému pohledu? */
export function jeAktivniPohled(p: UlozenyPohled, oblast: OblastPohledu, parametry: Record<string, string> | undefined, skryte?: readonly string[]): boolean {
  const a = vyberParametry(oblast, parametry), b = p.parametry;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k) => a[k] !== b[k])) return false;
  if (p.skryteSloupce && skryte) return [...p.skryteSloupce].sort().join(",") === [...skryte].sort().join(",");
  return true;
}

export function prepniOblibeny(seznam: readonly string[], id: string): string[] {
  return seznam.includes(id) ? seznam.filter((x) => x !== id) : [...seznam, id].slice(-30);
}
export function parsujOblibene(text: string | null): string[] {
  try { const d = JSON.parse(text ?? "[]"); return Array.isArray(d) ? d.filter((x): x is string => typeof x === "string").slice(0, 30) : []; } catch { return []; }
}
