/** Poslední zobrazený (filtrovaný a seřazený) seznam servisů – pro „předchozí / další“ v detailu. */
const KLIC = "ow:seznam-servisu";

export function ulozSeznam(ids: string[], popis: string): void {
  try { sessionStorage.setItem(KLIC, JSON.stringify({ ids, popis })); } catch { /* bez úložiště jen bez navigace */ }
}

export function sousede(id: string): { predchozi: string | null; dalsi: string | null; poradi: number; celkem: number; popis: string } | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(KLIC) ?? "null") as { ids: string[]; popis: string } | null;
    if (!s) return null;
    const i = s.ids.indexOf(id);
    if (i < 0) return null;
    return { predchozi: s.ids[i - 1] ?? null, dalsi: s.ids[i + 1] ?? null, poradi: i + 1, celkem: s.ids.length, popis: s.popis };
  } catch { return null; }
}
