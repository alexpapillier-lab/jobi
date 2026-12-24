/**
 * Nahrání více fotek po jedné: co se povede, zůstane; co ne, zkusí se ještě
 * jednou a pak se jen spočítá. Dřív jedna neúspěšná fotka zahodila všechny,
 * i ty už nahrané.
 */
export type VysledekFotek = { urls: string[]; chyb: number; chyba: unknown };

export async function nahratFotky<T>(zdroje: readonly T[], nahraj: (zdroj: T) => Promise<string>, pauzaMs = 800): Promise<VysledekFotek> {
  const urls: string[] = [];
  let chyb = 0;
  let chyba: unknown = null;
  for (const zdroj of zdroje) {
    try {
      urls.push(await nahraj(zdroj).catch(async () => {
        await new Promise((r) => setTimeout(r, pauzaMs));
        return nahraj(zdroj);
      }));
    } catch (e) {
      chyb++;
      chyba = e;
    }
  }
  return { urls, chyb, chyba };
}
