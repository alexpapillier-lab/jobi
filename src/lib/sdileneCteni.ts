/**
 * Sdílené čtení při startu.
 *
 * Po otevření aplikace se na totéž nastavení servisu ptá víc míst naráz
 * (měřeno 9 stejných dotazů během jedné vteřiny). Kdo se zeptá v krátkém okně
 * po prvním dotazu, dostane jeho výsledek; dál se čte jako dřív, vždy čerstvě.
 *
 * Zápis (`zapomenSdilene`) okno hned zavře: čtení po uložení nikdy nedostane
 * hodnotu z doby před ním. Přihlášení (`vycistiSdilene`) začíná znovu.
 *
 * Sdílí se jen platný výsledek. Na přihlašovací obrazovce se aplikace ptá ještě
 * bez uživatele a dostane prázdno; kdo se přihlásil hned, dostal by ho taky
 * a nová faktura by byla bez dodavatele.
 */
const OKNO_MS = 4000;

type Zaznam = { od: number; slib: Promise<unknown> | null };
const zaznamy = new Map<string, Zaznam>();

export function sdilenePriStartu<T>(klic: string, nacti: () => Promise<T>, platne: (v: T) => boolean, ted: () => number = Date.now): Promise<T> {
  const z = zaznamy.get(klic);
  if (z && (!z.slib || ted() - z.od >= OKNO_MS)) return nacti();
  if (z?.slib) return (z.slib as Promise<T>).then((v) => (platne(v) ? v : nacti()), () => nacti());
  const novy: Zaznam = { od: ted(), slib: null };
  const slib = nacti();
  novy.slib = slib;
  zaznamy.set(klic, novy);
  // Neúspěch se nesdílí dál: další v pořadí zkusí štěstí sám a otevře nové okno.
  const zrus = () => { if (zaznamy.get(klic) === novy) zaznamy.delete(klic); };
  slib.then((v) => { if (!platne(v)) zrus(); }, zrus);
  return slib;
}

/** Zavře okno: od teď se čte čerstvě. Volá se před zápisem i po něm. */
export function zapomenSdilene(predpona: string): void {
  for (const [k, z] of zaznamy) if (k.startsWith(predpona)) z.slib = null;
}

/** Zapomene všechno a dovolí nové okno – po přihlášení (a v testech). */
export function vycistiSdilene(): void {
  zaznamy.clear();
}
