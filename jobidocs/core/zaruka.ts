/**
 * Délka záruky na opravu: výpočet společný pro tisk v Jobi i náhled v editoru
 * šablon. Zrcadlo triggeru tickets_zaruka_opravy_pri_vydani (migrace
 * 20260927150000).
 */
export const VYCHOZI_ZARUKA_SPOTREBITEL = 24;
export const VYCHOZI_ZARUKA_FIRMA = 12;
/** Strop jako v kontrole sloupce repairs.warranty_months. */
export const MAX_ZARUKA_MESICU = 120;

export type NastaveniZarukyOpravy = { spotrebitel: number; firma: number };

/** Počet měsíců 0–120 (celé číslo), jinak null. Prázdný text = null. */
export function normalizujMesice(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string" && !v.trim()) return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  if (!Number.isFinite(n)) return null;
  return Math.min(MAX_ZARUKA_MESICU, Math.max(0, Math.round(n)));
}

/** Výchozí záruky ze service_settings.config (klíče jako v triggeru). */
export function nastaveniZarukyZConfigu(config: Record<string, unknown> | null | undefined): NastaveniZarukyOpravy {
  const c = config ?? {};
  const s = typeof c.zaruka_opravy_mesice === "number" ? normalizujMesice(c.zaruka_opravy_mesice) : null;
  const f = typeof c.zaruka_opravy_mesice_firma === "number" ? normalizujMesice(c.zaruka_opravy_mesice_firma) : null;
  return { spotrebitel: s ?? VYCHOZI_ZARUKA_SPOTREBITEL, firma: f ?? VYCHOZI_ZARUKA_FIRMA };
}

/** Zákazník zakázky je firma = na zakázce je IČO. */
export function jeZakazkaFirmy(ico: string | null | undefined): boolean {
  return !!(ico ?? "").replace(/\s+/g, "");
}

/**
 * Délka záruky zakázky v měsících – nejdelší z provedených oprav. Oprava bez
 * vazby na ceník nebo bez vlastní délky má výchozí; bez oprav výchozí.
 * 0 = bez záruky.
 */
export function delkaZarukyOpravy(
  opravy: ReadonlyArray<{ name?: string | null; repairId?: string | null }> | null | undefined,
  zarukaZCeniku: (repairId: string) => number | null | undefined,
  firma: boolean,
  nastaveni: NastaveniZarukyOpravy,
): number {
  const vychozi = firma ? nastaveni.firma : nastaveni.spotrebitel;
  const delky = (opravy ?? [])
    .filter((o) => (o.name ?? "").trim())
    .map((o) => {
      const vlastni = o.repairId ? zarukaZCeniku(o.repairId) : null;
      return vlastni ?? vychozi;
    });
  return delky.length > 0 ? Math.max(...delky) : vychozi;
}

/** ISO datum „RRRR-MM-DD“ z místního data. */
function isoDatum(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const den = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${den}`;
}

/**
 * Konec záruky: den vydání + měsíce, bez přetečení (31. 1. + 1 = 28./29. 2.),
 * stejně jako `date + interval 'n months'` v Postgresu. 0 měsíců = null.
 */
export function zarukaDo(vydano: Date, mesicu: number): string | null {
  if (!(mesicu > 0)) return null;
  const den = vydano.getDate();
  const x = new Date(vydano.getFullYear(), vydano.getMonth(), 1);
  x.setMonth(x.getMonth() + mesicu);
  const posledni = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate();
  x.setDate(Math.min(den, posledni));
  return isoDatum(x);
}

/** Záruka zapsaná u zakázky jako délka: celé měsíce, když sedí na den, jinak dny. */
export function zarukaZeZakazky(until: string | null | undefined, vydano: string | undefined): { months?: number; days?: number; until: string } | undefined {
  if (!until) return undefined;
  const od = vydano ? new Date(vydano) : null;
  if (!od || Number.isNaN(od.getTime())) return { until };
  const den = until.slice(0, 10);
  const [rok, mesic, d] = den.split("-").map(Number);
  const mesicu = (rok - od.getFullYear()) * 12 + (mesic - 1 - od.getMonth());
  if (zarukaDo(od, mesicu) === den) return { months: mesicu, until };
  const dnu = Math.round((Date.UTC(rok, mesic - 1, d) - Date.UTC(od.getFullYear(), od.getMonth(), od.getDate())) / 86_400_000);
  return dnu > 0 ? { days: dnu, until } : { until };
}

/** Záruka na doklad z délky v měsících; bez dne vydání jen délka, 0 = nic. */
export function zarukaZMesicu(mesicu: number | null | undefined, vydano: string | undefined): { months: number; until?: string } | undefined {
  if (!mesicu || mesicu <= 0) return undefined;
  return { months: mesicu, until: vydano ? zarukaDo(new Date(vydano), mesicu) ?? undefined : undefined };
}
