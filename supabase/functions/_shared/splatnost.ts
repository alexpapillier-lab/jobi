/**
 * Výchozí splatnost faktur servisu ve dnech.
 *
 * Ukládá se do service_settings.config.fakturaSplatnostDni. Čte ji editor
 * faktur v aplikaci, automatická faktura i API – všude stejným pravidlem,
 * aby faktura z automatu neměla jinou splatnost než ta ruční.
 */
export const KLIC_SPLATNOSTI = "fakturaSplatnostDni";
export const VYCHOZI_SPLATNOST_DNI = 14;
export const MAX_SPLATNOST_DNI = 365;

/** Hodnota z nastavení; cokoli mimo celé číslo 0–365 znamená výchozích 14 dní. */
export function splatnostDni(config: Record<string, unknown> | null | undefined): number {
  const v = config?.[KLIC_SPLATNOSTI];
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= MAX_SPLATNOST_DNI ? n : VYCHOZI_SPLATNOST_DNI;
}

/** Text z pole v nastavení → počet dní, nebo null, když to není celé číslo 0–365. */
export function splatnostZTextu(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,3}$/.test(t)) return null;
  const n = Number(t);
  return n <= MAX_SPLATNOST_DNI ? n : null;
}
