/**
 * „Dlouho ve stavu“: štítek „V tomto stavu N dní“ v seznamu zakázek.
 *
 * Servis si v Nastavení → Průběh zakázky → Dlouho ve stavu vybere stavy a u každého
 * počet dní (service_settings.config.dni_ve_stavu). Zakázka, která je ve
 * vybraném stavu tolik dní nebo déle, dostane v seznamu i v detailu
 * výrazný štítek. Typicky „Dokončeno“, které nikdo nepřepnul na
 * „Připraveno k vyzvednutí“.
 *
 * Kdy zakázka do stavu přešla, drží databáze v tickets.status_changed_at
 * (migrace 20261230100000_zakazka_ve_stavu_od.sql, plní ho trigger).
 * Výchozí = vypnuto (žádný stav).
 */
import { tr, trN } from "../i18n/preklad";

export const KLIC_DNI_VE_STAVU = "dni_ve_stavu";
export const MAX_DNI_VE_STAVU = 365;
/** Počet dní pro první hlídaný stav, když servis ještě žádný nemá. */
export const VYCHOZI_DNI_VE_STAVU = 3;
const MAX_STAVU = 100;
const DEN_MS = 86_400_000;

/**
 * Hlídané stavy (service_statuses.key) → od kolika celých dní ve stavu se
 * ukáže štítek (1–365). Stav, který tu není, se nehlídá. Prázdné = vypnuto.
 */
export type NastaveniDniVeStavu = {
  dniPodleStavu: Record<string, number>;
};

export const VYPNUTO_DNI_VE_STAVU: NastaveniDniVeStavu = { dniPodleStavu: {} };

/**
 * Tvar v service_settings.config.dni_ve_stavu:
 *   { stavy: string[], dni: number, dni_podle_stavu?: { [stav]: number } }
 *
 * Do 12/2026 byl jen `stavy` + jedno společné `dni` pro všechny stavy. Ten tvar
 * se načte tak, že každý stav dostane společné číslo, takže stará nastavení
 * není třeba migrovat. Nový zápis `stavy` a `dni` dál drží (dni = nejmenší
 * z čísel), aby otevřená stará verze aplikace během nasazení fungovala.
 */
type UlozeneDniVeStavu = { stavy: string[]; dni: number; dni_podle_stavu: Record<string, number> };

function platnyPocet(v: unknown): number | null {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  const n = Math.floor(v);
  return n >= 1 ? Math.min(MAX_DNI_VE_STAVU, n) : null;
}

/** Hodnota z configu servisu (cokoli, starý i nový tvar) → platné nastavení; nesmysl = vypnuto. */
export function normalizujDniVeStavu(raw: unknown): NastaveniDniVeStavu {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { dniPodleStavu: {} };
  const r = raw as { stavy?: unknown; dni?: unknown; dni_podle_stavu?: unknown };
  const stavy = Array.isArray(r.stavy)
    ? [...new Set(r.stavy.filter((s): s is string => typeof s === "string" && s.trim() !== "").map((s) => s.trim()))].slice(0, MAX_STAVU)
    : [];
  const spolecne = platnyPocet(r.dni);
  const podle = r.dni_podle_stavu && typeof r.dni_podle_stavu === "object" && !Array.isArray(r.dni_podle_stavu)
    ? (r.dni_podle_stavu as Record<string, unknown>)
    : {};
  const dniPodleStavu: Record<string, number> = {};
  for (const stav of stavy) {
    const dni = platnyPocet(Object.prototype.hasOwnProperty.call(podle, stav) ? podle[stav] : undefined) ?? spolecne;
    if (dni !== null) dniPodleStavu[stav] = dni;
  }
  return { dniPodleStavu };
}

/** Nastavení → tvar k uložení do configu (viz UlozeneDniVeStavu). */
export function serializujDniVeStavu(n: NastaveniDniVeStavu): UlozeneDniVeStavu {
  const stavy = Object.keys(n.dniPodleStavu);
  const cisla = stavy.map((s) => n.dniPodleStavu[s]);
  return { stavy, dni: cisla.length ? Math.min(...cisla) : 0, dni_podle_stavu: { ...n.dniPodleStavu } };
}

export function jeHlidaniZapnute(n: NastaveniDniVeStavu): boolean {
  return Object.keys(n.dniPodleStavu).length > 0;
}

/**
 * Počet dní pro nově zaškrtnutý stav: dosavadní společné číslo (u nastavení
 * ze starého tvaru mají všechny stavy stejné), jinak nejmenší z nastavených,
 * a když ještě žádný stav není, výchozí 3.
 */
export function vychoziDniProNovyStav(n: NastaveniDniVeStavu): number {
  const cisla = Object.values(n.dniPodleStavu);
  return cisla.length ? Math.min(...cisla) : VYCHOZI_DNI_VE_STAVU;
}

/**
 * Kolik celých dní (po 24 h) je zakázka ve svém stavu, když je to aspoň
 * počet nastavený pro ten stav. Jinak null = žádný štítek.
 */
export function dniVeStavu(
  t: { status?: string | null; statusChangedAt?: string | null },
  nastaveni: NastaveniDniVeStavu,
  ted: Date = new Date(),
): number | null {
  if (!t.status || !t.statusChangedAt) return null;
  if (!Object.prototype.hasOwnProperty.call(nastaveni.dniPodleStavu, t.status)) return null;
  const prah = nastaveni.dniPodleStavu[t.status];
  if (!(prah >= 1)) return null;
  const od = new Date(t.statusChangedAt).getTime();
  if (Number.isNaN(od)) return null;
  const dni = Math.floor((ted.getTime() - od) / DEN_MS);
  return dni >= prah ? dni : null;
}

/** „1 den“, „2 dny“, „5 dní“. */
export function pocetDni(n: number): string {
  return trN(n, "{n} den", "{n} dny", "{n} dní");
}

/** Text štítku: „V tomto stavu 5 dní“. */
export function textDniVeStavu(n: number): string {
  return tr("V tomto stavu {dni}", { dni: pocetDni(n) });
}

/**
 * Zakázka překročila limit svého stavu (filtr „Dlouho ve stavu“, karta
 * Zapomenuté zakázky na Dnes). Stejné pravidlo jako štítek i jako
 * public.zakazka_dlouho_ve_stavu na serveru (migrace 20261231160000).
 */
export function jeDlouhoVeStavu(
  t: { status?: string | null; statusChangedAt?: string | null },
  nastaveni: NastaveniDniVeStavu,
  ted: Date = new Date(),
): boolean {
  return dniVeStavu(t, nastaveni, ted) !== null;
}

/** Parametr p_dlouho pro zakazky_seznam / zakazky_pocty: {stav: dni}, vypnuté hlídání = null. */
export function dlouhoProServer(n: NastaveniDniVeStavu): Record<string, number> | null {
  return jeHlidaniZapnute(n) ? { ...n.dniPodleStavu } : null;
}

export type ZapomenuteVeStavu = { stav: string; pocet: number; nejdeleDni: number };

/**
 * Karta „Zapomenuté zakázky“ na Dnes: kolik zakázek překročilo limit,
 * po stavech v pořadí `poradiStavu` (stavy servisu), u každého nejdelší
 * doba ve stavu. Prázdné pole = karta se neukáže.
 */
export function spoctiZapomenute(
  zakazky: readonly { status?: string | null; statusChangedAt?: string | null }[],
  nastaveni: NastaveniDniVeStavu,
  poradiStavu: readonly string[],
  ted: Date = new Date(),
): ZapomenuteVeStavu[] {
  if (!jeHlidaniZapnute(nastaveni)) return [];
  const podle = new Map<string, ZapomenuteVeStavu>();
  for (const z of zakazky) {
    const dni = dniVeStavu(z, nastaveni, ted);
    if (dni === null || !z.status) continue;
    const p = podle.get(z.status);
    if (p) {
      p.pocet += 1;
      p.nejdeleDni = Math.max(p.nejdeleDni, dni);
    } else podle.set(z.status, { stav: z.status, pocet: 1, nejdeleDni: dni });
  }
  const poradi = new Map(poradiStavu.map((k, i) => [k, i] as const));
  return [...podle.values()].sort((a, b) => (poradi.get(a.stav) ?? 1e9) - (poradi.get(b.stav) ?? 1e9) || a.stav.localeCompare(b.stav));
}

/** Od kolika dní beze změny stavu se zakázka ukáže servisu, který hlídání nemá zapnuté. */
export const MESIC_BEZ_ZMENY = 30;

/**
 * Karta „Měsíc beze změny“ na Dnes pro servis, který si hlídání po stavech
 * nenastavil: zakázky, které 30 dní nikdo nepřepnul, nejstarší první.
 * Se zapnutým hlídáním prázdné – o tom, co je dlouho, rozhodl servis sám.
 */
export function mesicBezeZmeny<T extends { status?: string | null; statusChangedAt?: string | null }>(
  zakazky: readonly T[],
  nastaveni: NastaveniDniVeStavu,
  ted: Date = new Date(),
): { zakazka: T; dni: number }[] {
  if (jeHlidaniZapnute(nastaveni)) return [];
  return zakazky
    .flatMap((zakazka) => {
      const od = zakazka.status && zakazka.statusChangedAt ? new Date(zakazka.statusChangedAt).getTime() : NaN;
      const dni = Math.floor((ted.getTime() - od) / DEN_MS);
      return dni >= MESIC_BEZ_ZMENY ? [{ zakazka, dni }] : [];
    })
    .sort((a, b) => b.dni - a.dni);
}

/**
 * Proklik z karty na Dnes do seznamu zakázek s filtrem „Dlouho ve stavu“.
 *
 * Zakázky se nemusí být ještě připojené (App je mountuje až při první
 * návštěvě), proto se požadavek nejdřív odloží a seznam si ho vyzvedne při
 * připojení; když už běží, dostane ho hned událostí.
 */
export const UDALOST_FILTRU_DLOUHO = "jobsheet:filtr-dlouho-ve-stavu";
export type PozadavekFiltruDlouho = { stav: string | null };
let odlozenyPozadavek: PozadavekFiltruDlouho | null = null;

export function pozadejFiltrDlouho(stav: string | null): void {
  odlozenyPozadavek = { stav };
  window.dispatchEvent(new CustomEvent(UDALOST_FILTRU_DLOUHO));
  window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders" } }));
}

/** Vyzvedne odložený požadavek (jen jednou). */
export function vezmiPozadavekFiltruDlouho(): PozadavekFiltruDlouho | null {
  const p = odlozenyPozadavek;
  odlozenyPozadavek = null;
  return p;
}
