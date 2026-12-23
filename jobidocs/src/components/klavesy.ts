import type { KeyboardEvent } from "react";

/** `role="button"` na `div`: Enter a mezerník udělají totéž co klik. */
export function klavesaJakoKlik(e: KeyboardEvent<HTMLElement>) {
  if (e.target !== e.currentTarget) return;
  if (e.key !== "Enter" && e.key !== " ") return;
  e.preventDefault();
  e.currentTarget.click();
}
