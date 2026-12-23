/**
 * Kdo zrovna čeká na kód stahovaný zvlášť (stránka, vykreslení dokladů).
 *
 * Kód se stahuje i dopředu – po přihlášení v klidu a při najetí na položku
 * menu. Když se takové stažení nepovede, nikdo na nic nečeká a záložka se
 * kvůli tomu nesmí sama obnovit (aktualizaceWebu.zapniObnovuPoChybeModulu):
 * na vratkém připojení by se obnovovala, aniž člověk cokoli udělal. Obnovit
 * se smí, jen když na ten kód opravdu někdo čeká – otevřel stránku, tiskne.
 */
let naPozadi = 0;
let cekajicich = 0;

/** Stažení dopředu: po dobu běhu `f` se chyba modulu nepovažuje za důvod k obnovení. */
export function stahniNaPozadi<T>(f: () => Promise<T>): Promise<T> {
  naPozadi++;
  let slib: Promise<T>;
  try {
    slib = f();
  } catch (e) {
    naPozadi--;
    throw e;
  }
  return slib.finally(() => { naPozadi--; });
}

/** Někdo na kód čeká (otevřená stránka bez kódu); vrácená funkce čekání ukončí. */
export function zacniCekatNaKod(): () => void {
  cekajicich++;
  let ukonceno = false;
  return () => {
    if (ukonceno) return;
    ukonceno = true;
    cekajicich--;
  };
}

/** Běží jen stahování dopředu a nikdo na kód nečeká – chyba modulu se má přejít mlčky. */
export function jenStahovaniNaPozadi(): boolean {
  return naPozadi > 0 && cekajicich === 0;
}
