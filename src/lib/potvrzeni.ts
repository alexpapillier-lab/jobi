/**
 * Potvrzovací otázka, která funguje na webu i v počítačové aplikaci.
 *
 * V aplikaci (Tauri) `window.confirm` nevrací ano/ne, ale příslib. Podmínka
 * `if (!window.confirm(…)) return;` tam proto nikdy nezastavila a akce
 * proběhla i po kliknutí na Zrušit. Na odpověď se musí počkat.
 */
export async function zeptejSe(otazka: string): Promise<boolean> {
  return (await (window.confirm(otazka) as boolean | Promise<boolean>)) === true;
}
