/**
 * Předchozí a další záznam v pořadí, v jakém je ukazuje seznam.
 *
 * Panel a okno se záznamem (zákazník, díl, faktura, zakázka) mají v novém
 * vzhledu šipky na předchozí a další záznam. Pořadí je vždy to, které člověk
 * právě vidí – po hledání, filtru i řazení.
 */
export type Sousede = {
  /** Pořadí otevřeného záznamu od 1; 0, když v seznamu není (odfiltrovaný). */
  pozice: number;
  predchozi: string | null;
  dalsi: string | null;
};

export function sousedniZaznam(poradi: readonly string[], otevreny: string | null): Sousede {
  const i = otevreny ? poradi.indexOf(otevreny) : -1;
  if (i < 0) return { pozice: 0, predchozi: null, dalsi: null };
  return { pozice: i + 1, predchozi: i > 0 ? poradi[i - 1] : null, dalsi: i < poradi.length - 1 ? poradi[i + 1] : null };
}
