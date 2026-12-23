/**
 * Má se nabízet přepínač servisu (rozbalovací prvek v postranním panelu
 * a řádek „Servis“ v menu „Více“ na telefonu)?
 *
 * Nový vzhled: jen tomu, kdo má z čeho vybírat – člen více servisů nebo
 * majitel aplikace. S jediným servisem je přepínač zbytečný; název servisu
 * je vidět u účtu a „Nový servis“ zůstává v nabídce účtu a v Nastavení →
 * Můj účet.
 *
 * Starý vzhled se nemění: přepínač má každý, kdo je aspoň v jednom servisu.
 */
export function maPrepinacServisu(v: { pocetServisu: number; majitelAplikace: boolean; novyVzhled: boolean }): boolean {
  if (v.majitelAplikace) return true;
  return v.novyVzhled ? v.pocetServisu > 1 : v.pocetServisu > 0;
}
