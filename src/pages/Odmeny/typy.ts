import { formatCurrency } from "../../lib/invoiceMath";
import { jmenoZeServeru, normalizujCekajiciNaZapocteni, normalizujKdyOdpovedi, normalizujPravidlaRucni, normalizujRucni, type CekajiciOdmena, type ClovekOdmeny, type PravidloRucni, type RezimOdmen, type RucniOdmena } from "../../lib/odmeny";
import type { MesicniSoucet } from "../../lib/odmenyVyplaty";
import { datumText } from "../../i18n/format";
import { trN } from "../../i18n/preklad";

export type Radek = {
  ticketId: string;
  kod: string | null;
  zakaznik: string | null;
  zarizeni: string | null;
  polozkaId: string;
  oprava: string;
  cena: number;
  pravidloId: string;
  pravidlo: string;
  komu: "pridal" | "technik";
  userId: string | null;
  jmeno: string | null;
  castka: number;
  /** Skutečné datum vydání; prázdné u nevydané zakázky (režim přidání / stav). */
  vydanoAt: string;
  /** Datum, podle kterého se odměna počítá do měsíce (podle režimu). */
  zapocteno: string;
  vyrazeno: boolean;
  prepsano: boolean;
  poznamka: string | null;
  /** Nabídnuto zákazníkovi navíc – jen s tím se odměna počítá. */
  nabidnuto: boolean;
  nabidnutoPrepsano: boolean;
  /** Vyplacená: částka je ze snímku a nejde měnit, dokud se výplata nezruší. */
  uzavreno: boolean;
  /** Přibyla až po vyplacení svého měsíce – převádí se do další výplaty. */
  doplatek: boolean;
};

export type Vyplata = { userId: string; obdobi: string; castka: number; vyplacenoAt: string };

/** Člověk v žebříčku; `pocet` = opravy + schválené ruční odměny. */
export type Clovek = ClovekOdmeny & { pocetRucnich: number };

export type Prehled = {
  zapnuto: boolean;
  /** Kdy se odměna připočítá – platný režim podle serveru (neplatný stav = vydání). */
  kdy: { rezim: RezimOdmen; stav: string | null; stavNazev: string | null };
  verejny: boolean;
  admin: boolean;
  ja: string | null;
  radky: Radek[];
  lide: Clovek[];
  mesice: MesicniSoucet[];
  vyplaty: Vyplata[];
  /** Ruční odměny vybraného měsíce (čekající a zamítnuté jen správci a vlastní). */
  rucni: RucniOdmena[];
  /** Vše, co čeká na schválení – správce celý servis, ostatní svoje. */
  cekajici: RucniOdmena[];
  /** Aktivní pravidla pro dialog Přidat odměnu. */
  pravidla: PravidloRucni[];
  /** Komu se ruční odměny schvalují automaticky (správce všichni, člen jen on sám). */
  autoSchvaleni: string[];
  /** Označené opravy, které se připíšou po vydání / dosažení stavu (správce vše, člen svoje). */
  cekajiciNaZapocteni: CekajiciOdmena[];
  /** Za kterou pobočku čísla opravdu jsou; null = všechny (i když databáze filtr ještě neumí). */
  pobocka: string | null;
  /** Pobočka byla vybraná, ale databáze ji nezná (bez migrace 20261023190000) – čísla jsou za všechny. */
  pobockaNeumi: boolean;
  /** Čekající ruční odměny, které ve vybrané pobočce nejsou vidět. */
  cekajiciJinde: number;
};

export const kc = (n: number) => formatCurrency(Number(n) || 0, "CZK");
export const datum = (iso: string) => datumText(new Date(iso), { day: "numeric", month: "numeric", year: "numeric" });
const cislo = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
/** Server posílá `castka` i s doplatkem (starší aplikace z ní počítá převod); vyplacený měsíc ukazuje částku z chvíle výplaty. */
const bezDoplatku = (r: Record<string, unknown>) => Math.round((cislo(r.castka) - cislo(r.doplatek)) * 100) / 100;
/** 1 odměna, 2 odměny, 5 odměn */
export const odmen = (n: number) => trN(n, "odměna", "odměny", "odměn");

export function prevedPrehled(raw: unknown, pobockaNeumi = false): Prehled {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const pole = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
  return {
    zapnuto: o.zapnuto === true,
    kdy: normalizujKdyOdpovedi(o.kdy),
    verejny: o.verejny !== false,
    admin: o.admin === true,
    ja: typeof o.ja === "string" ? o.ja : null,
    radky: pole(o.radky).map((r) => ({
      ticketId: String(r.ticketId ?? ""),
      kod: typeof r.kod === "string" ? r.kod : null,
      zakaznik: typeof r.zakaznik === "string" ? r.zakaznik : null,
      zarizeni: typeof r.zarizeni === "string" ? r.zarizeni : null,
      polozkaId: String(r.polozkaId ?? ""),
      oprava: String(r.oprava ?? ""),
      cena: cislo(r.cena),
      pravidloId: String(r.pravidloId ?? ""),
      pravidlo: String(r.pravidlo ?? ""),
      komu: r.komu === "technik" ? "technik" : "pridal",
      userId: typeof r.userId === "string" ? r.userId : null,
      jmeno: typeof r.jmeno === "string" ? r.jmeno : null,
      castka: cislo(r.castka),
      vydanoAt: String(r.vydanoAt ?? ""),
      // Starší server bez „zapocteno“ počítal podle vydání.
      zapocteno: String(r.zapocteno ?? r.vydanoAt ?? ""),
      vyrazeno: r.vyrazeno === true,
      prepsano: r.prepsano === true,
      poznamka: typeof r.poznamka === "string" ? r.poznamka : null,
      nabidnuto: r.nabidnuto === true,
      nabidnutoPrepsano: r.nabidnutoPrepsano === true,
      uzavreno: r.uzavreno === true,
      doplatek: r.doplatek === true,
    })),
    lide: pole(o.lide).map((l) => ({ userId: typeof l.userId === "string" ? l.userId : null, jmeno: jmenoZeServeru(typeof l.jmeno === "string" ? l.jmeno : null), pocet: cislo(l.pocet) - cislo(l.doplatekPocet), castka: bezDoplatku(l), pocetRucnich: cislo(l.pocetRucnich) - cislo(l.doplatekRucnich) })),
    mesice: pole(o.mesice).map((m) => ({ mesic: String(m.mesic ?? ""), userId: typeof m.userId === "string" ? m.userId : null, jmeno: jmenoZeServeru(typeof m.jmeno === "string" ? m.jmeno : null), pocet: cislo(m.pocet) - cislo(m.doplatekPocet), castka: bezDoplatku(m), doplatek: cislo(m.doplatek) })),
    vyplaty: pole(o.vyplaty).map((v) => ({ userId: String(v.userId ?? ""), obdobi: String(v.obdobi ?? ""), castka: cislo(v.castka), vyplacenoAt: String(v.vyplacenoAt ?? "") })),
    rucni: normalizujRucni(o.rucni),
    cekajici: normalizujRucni(o.cekajici),
    pravidla: normalizujPravidlaRucni(o.pravidla),
    autoSchvaleni: (Array.isArray(o.autoSchvaleni) ? o.autoSchvaleni : []).filter((x): x is string => typeof x === "string"),
    cekajiciNaZapocteni: normalizujCekajiciNaZapocteni(o.cekajiciNaZapocteni),
    pobocka: typeof o.pobocka === "string" ? o.pobocka : null,
    pobockaNeumi,
    cekajiciJinde: cislo(o.cekajiciJinde),
  };
}
