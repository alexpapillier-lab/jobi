import { useId, useLayoutEffect, useRef, type InputHTMLAttributes, type Ref } from "react";

/**
 * Textové pole.
 *
 * Přesunuto ze src/lib/settingsUi.tsx, kde bylo jako TextInput a používalo
 * ho 76 míst. Vzhled se nemění; přibyl jen viditelný fokus – původní styl
 * měl `outline: none` bez náhrady, takže při ovládání klávesnicí nebylo
 * poznat, ve kterém poli uživatel stojí.
 */
export function Input({
  className = "",
  invalid = false,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean; ref?: Ref<HTMLInputElement> }) {
  return (
    <input
      className={["ui-input", invalid ? "ui-input--invalid" : "", className].filter(Boolean).join(" ")}
      aria-invalid={invalid || undefined}
      {...rest}
    />
  );
}

/** Pole, které dostane fokus kliknutím na popisek. Zaškrtávátko ne – klik na nadpis by ho přepnul. */
const POLE = 'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), select, textarea';

/**
 * Najde pole hned za popiskem: samotné, nebo zabalené v jednom obalu (jednotka,
 * ikona). Když jich je v obalu víc, popisek patří skupině a s ničím se nespojí.
 */
export function poleZaPopiskem(popisek: Element): HTMLElement | null {
  const dalsi = popisek.nextElementSibling;
  if (!dalsi) return null;
  if (dalsi.matches(POLE)) return dalsi as HTMLElement;
  const uvnitr = dalsi.querySelectorAll<HTMLElement>(POLE);
  return uvnitr.length === 1 ? uvnitr[0] : null;
}

/**
 * Popisek nad polem. S polem pod sebou se spojí sám: klik na něj dá do pole
 * fokus a odečítač obrazovky pole pojmenuje. Dřív to byl obyčejný text a pole
 * v Nastavení i ve faktuře byla beze jména.
 *
 * `spaced` přidá horní odsazení – kvůli zpětné kompatibilitě s FieldLabel
 * ze settingsUi, který ho měl napevno.
 */
export function Label({
  className = "",
  spaced = false,
  children,
}: {
  className?: string;
  spaced?: boolean;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLLabelElement | null>(null);
  const nahradniId = useId();
  // Bez závislostí: pole se pod popiskem může vyměnit (podmíněné vykreslení).
  useLayoutEffect(() => {
    const popisek = ref.current;
    if (!popisek) return;
    const pole = poleZaPopiskem(popisek);
    if (!pole) {
      popisek.removeAttribute("for");
      return;
    }
    if (!pole.id) pole.id = `pole-${nahradniId}`;
    popisek.htmlFor = pole.id;
  });
  return (
    <label ref={ref} className={["ui-label", spaced ? "ui-label--spaced" : "", className].filter(Boolean).join(" ")}>
      {children}
    </label>
  );
}
