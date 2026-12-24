import { useState, type InputHTMLAttributes } from "react";
import { castkaDoPole, castkaZTextu } from "../../lib/castkaZPole";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange" | "min" | "max" | "step"> & {
  value: string | number | null | undefined;
  /** Dostane už přečtené číslo jako text s tečkou („1250.5“), nebo "". */
  onChange: (e: { target: { value: string } }) => void;
  /** Cena, hodiny… – minus se do pole nenapíše. */
  nezaporna?: boolean;
};

/**
 * Pole pro částku. `<input type="number">` čte desetinnou čárku podle jazyka
 * prohlížeče, ne aplikace: z „199,50“ vracel v anglickém prohlížeči prázdno
 * a cena se bez varování uložila jako nula. Haléře navíc bez `step` neprošly
 * formulářem. Tady se čte text, takže to vyjde všude stejně.
 */
export function PoleCastky({ value, onChange, onBlur, nezaporna = false, ...zbytek }: Props) {
  // Rozepsaný text zůstává, jak ho člověk píše („199,“); jinak platí hodnota zvenku.
  const [psane, setPsane] = useState<string | null>(null);
  const zvenku = castkaDoPole(value);
  const sedi = psane !== null && Number(castkaZTextu(psane)) === Number(castkaZTextu(zvenku));
  return (
    <input
      inputMode="decimal"
      autoComplete="off"
      {...zbytek}
      type="text"
      value={sedi ? psane : zvenku}
      onChange={(e) => {
        const text = e.target.value.replace(nezaporna ? /[^\d.,\s]/g : /[^\d.,\s-]/g, "");
        setPsane(text);
        onChange({ target: { value: castkaZTextu(text) } });
      }}
      onBlur={(e) => {
        setPsane(null);
        onBlur?.(e);
      }}
    />
  );
}
