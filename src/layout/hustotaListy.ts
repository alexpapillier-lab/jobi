/**
 * Výška položek postranní lišty v původním vzhledu.
 *
 * Dokud se vejdou všechny, má lišta stejné rozměry jako dřív. Na nižší
 * obrazovce (notebook) by poslední položky zmizely pod okrajem bez náznaku,
 * že tam jsou – tam se řádky stáhnou právě tak, aby byly vidět všechny.
 */
export type HustotaListy = { radek: number; ikona: number; mezera: number };

/** Dosavadní rozměry: ikona 40 px + 2 × 10 px odsazení, mezera 6 px. */
export const VOLNA: HustotaListy = { radek: 60, ikona: 40, mezera: 6 };
const NEJMENSI_RADEK = 34;
const NEJVETSI_IKONA = 40;
const NEJMENSI_IKONA = 26;
/** Oddělovač skupin: linka 1 px + 2 × 4 px okraj. */
const ODDELOVAC = 9;
/** Svislé odsazení posuvné oblasti (2 × 6 px + 1 px na zaokrouhlení). */
const ODSAZENI = 13;

export function vyskaListy(h: HustotaListy, polozek: number, oddelovacu: number): number {
  const prvku = polozek + oddelovacu;
  return ODSAZENI + polozek * h.radek + oddelovacu * ODDELOVAC + Math.max(0, prvku - 1) * h.mezera;
}

/** `misto` = výška, kterou má navigace k dispozici; 0 = ještě nezměřeno. */
export function hustotaListy(misto: number, polozek: number, oddelovacu: number): HustotaListy {
  if (misto <= 0 || polozek <= 0 || vyskaListy(VOLNA, polozek, oddelovacu) <= misto) return VOLNA;
  const mezera = 2;
  const volne = misto - vyskaListy({ radek: 0, ikona: 0, mezera }, polozek, oddelovacu);
  const radek = Math.max(NEJMENSI_RADEK, Math.min(VOLNA.radek, Math.floor(volne / polozek)));
  return { radek, ikona: Math.max(NEJMENSI_IKONA, Math.min(NEJVETSI_IKONA, radek - 8)), mezera };
}

/** Nový vzhled: řádky mají pevných 36 px, na nižší obrazovce se stáhnou jen mezery. */
export function mezeraNovehoVzhledu(misto: number, polozek: number, oddelovacu: number): number {
  return misto <= 0 || vyskaListy({ radek: 36, ikona: 0, mezera: VOLNA.mezera }, polozek, oddelovacu) <= misto ? VOLNA.mezera : 1;
}
