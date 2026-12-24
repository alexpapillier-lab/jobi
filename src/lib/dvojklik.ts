/**
 * Dvojklik na tlačítko, které otevírá okno.
 *
 * První klik okno otevře, druhý dopadne na stejné místo – jenže tam už je
 * pozadí okna, a to se klikem zavírá. „+ Nová zakázka“ pak vypadala, že
 * nefunguje. Stejně tak mohl druhý klik potvrdit právě otevřený dotaz.
 *
 * Pravidlo: patří-li druhý klik jinému prvku než první, obrazovka se mezi nimi
 * změnila a člověk na ten nový prvek kliknout nechtěl. Takový klik se zahodí.
 * Opakované klikání na jedno tlačítko (šipky, plus a minus) se nemění.
 */
const OVLADACI = "button, a, input, select, textarea, label, summary, [role=button], [role=option], [role=menuitem], [role=tab], [role=switch], [role=checkbox], [role=radio]";

type Cil = { prvek: Element; ovladaci: Element | null };

const cil = (prvek: Element): Cil => {
  const ovladaci = prvek.closest(OVLADACI);
  // Klik na popisek vyvolá i klik na jeho pole: pro člověka je to jedno a totéž.
  return { prvek, ovladaci: ovladaci instanceof HTMLLabelElement ? ovladaci.control ?? ovladaci : ovladaci };
};

/** Míří oba kliky na totéž? Ikona vyměněná uvnitř tlačítka je pořád totéž tlačítko. */
export function stejnyCil(a: Cil, b: Cil): boolean {
  if (a.ovladaci || b.ovladaci) return a.ovladaci === b.ovladaci;
  return a.prvek.contains(b.prvek) || b.prvek.contains(a.prvek);
}

export function hlidejDvojklik(okno: Window = window): () => void {
  const uklid = (["mousedown", "click"] as const).map((typ) => {
    let predchozi: Cil | null = null;
    const na = (e: MouseEvent) => {
      // detail: kolikátý klik za sebou na stejném místě. 0 = klávesnice nebo skript.
      if (e.detail === 0 || !(e.target instanceof Element)) return;
      const ted = cil(e.target);
      const pred = predchozi;
      // Zahozený klik se nepamatuje: třetí klik se pořád měří s tím, na co člověk klikl doopravdy.
      if (e.detail > 1 && pred && !stejnyCil(pred, ted)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      predchozi = ted;
    };
    okno.addEventListener(typ, na, true);
    return () => okno.removeEventListener(typ, na, true);
  });
  return () => uklid.forEach((f) => f());
}
