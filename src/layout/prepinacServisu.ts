/**
 * Má se nabízet přepínač servisu (rozbalovací prvek v postranním panelu
 * a řádek „Servis“ v menu „Více“ na telefonu)?
 *
 * Jen tomu, kdo má z čeho vybírat – člen více servisů nebo majitel
 * aplikace. S jediným servisem je přepínač zbytečný; název servisu je
 * vidět u účtu a „Nový servis“ zůstává v nabídce účtu a v Nastavení →
 * Můj účet.
 *
 * Platí stejně v původním i novém vzhledu (funkce se mezi vzhledy neliší).
 */
export function maPrepinacServisu(v: { pocetServisu: number; majitelAplikace: boolean }): boolean {
  if (v.majitelAplikace) return true;
  return v.pocetServisu > 1;
}
