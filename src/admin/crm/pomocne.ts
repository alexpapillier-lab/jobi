/** Drobné pomocníky CRM formulářů (mimo komponenty kvůli Fast Refresh). */
import { useCallback, useState } from "react";
import { novyKlic } from "./data";

/** Klíč operace: stejný pro opakované odeslání téhož formuláře, nový po úspěchu. */
export function useKlic(): [string, () => void] {
  const [klic, setKlic] = useState(novyKlic);
  return [klic, useCallback(() => setKlic(novyKlic()), [])];
}

/** Text → null, když je prázdný. */
export const nebo = (t: string): string | null => (t.trim() ? t.trim() : null);
export const datumCz = (iso: string | null): string => {
  if (!iso) return "–";
  const [r, m, d] = iso.slice(0, 10).split("-");
  return `${Number(d)}. ${Number(m)}. ${r}`;
};
