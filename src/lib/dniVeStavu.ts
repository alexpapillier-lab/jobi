/**
 * „Dlouho ve stavu“: štítek „V tomto stavu N dní“ v seznamu zakázek.
 *
 * Servis si v Nastavení → Zakázky → Dlouho ve stavu vybere stavy a počet
 * dní (service_settings.config.dni_ve_stavu). Zakázka, která je v některém
 * z vybraných stavů tolik dní nebo déle, dostane v seznamu i v detailu
 * výrazný štítek. Typicky „Dokončeno“, které nikdo nepřepnul na
 * „Připraveno k vyzvednutí“.
 *
 * Kdy zakázka do stavu přešla, drží databáze v tickets.status_changed_at
 * (migrace 20261230100000_zakazka_ve_stavu_od.sql, plní ho trigger).
 * Výchozí = vypnuto (žádný stav nebo 0 dní).
 */

export const KLIC_DNI_VE_STAVU = "dni_ve_stavu";
export const MAX_DNI_VE_STAVU = 365;
const MAX_STAVU = 100;
const DEN_MS = 86_400_000;

export type NastaveniDniVeStavu = {
  /** Klíče stavů (service_statuses.key), u kterých se hlídá doba ve stavu. */
  stavy: string[];
  /** Od kolika celých dní ve stavu se štítek ukáže; 0 = vypnuto. */
  dni: number;
};

export const VYPNUTO_DNI_VE_STAVU: NastaveniDniVeStavu = { stavy: [], dni: 0 };

/** Hodnota z configu servisu (cokoli) → platné nastavení; nesmysl = vypnuto. */
export function normalizujDniVeStavu(raw: unknown): NastaveniDniVeStavu {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { stavy: [], dni: 0 };
  const r = raw as { stavy?: unknown; dni?: unknown };
  const stavy = Array.isArray(r.stavy)
    ? [...new Set(r.stavy.filter((s): s is string => typeof s === "string" && s.trim() !== "").map((s) => s.trim()))].slice(0, MAX_STAVU)
    : [];
  const dni = typeof r.dni === "number" && Number.isFinite(r.dni) ? Math.max(0, Math.min(MAX_DNI_VE_STAVU, Math.floor(r.dni))) : 0;
  return { stavy, dni };
}

export function jeHlidaniZapnute(n: NastaveniDniVeStavu): boolean {
  return n.dni > 0 && n.stavy.length > 0;
}

/**
 * Kolik celých dní (po 24 h) je zakázka ve svém stavu, když je to aspoň
 * nastavený počet a stav je mezi hlídanými. Jinak null = žádný štítek.
 */
export function dniVeStavu(
  t: { status?: string | null; statusChangedAt?: string | null },
  nastaveni: NastaveniDniVeStavu,
  ted: Date = new Date(),
): number | null {
  if (!jeHlidaniZapnute(nastaveni) || !t.status || !t.statusChangedAt) return null;
  if (!nastaveni.stavy.includes(t.status)) return null;
  const od = new Date(t.statusChangedAt).getTime();
  if (Number.isNaN(od)) return null;
  const dni = Math.floor((ted.getTime() - od) / DEN_MS);
  return dni >= nastaveni.dni ? dni : null;
}

/** „1 den“, „2 dny“, „5 dní“. */
export function pocetDni(n: number): string {
  if (n === 1) return "1 den";
  if (n >= 2 && n <= 4) return `${n} dny`;
  return `${n} dní`;
}

/** Text štítku: „V tomto stavu 5 dní“. */
export function textDniVeStavu(n: number): string {
  return `V tomto stavu ${pocetDni(n)}`;
}
