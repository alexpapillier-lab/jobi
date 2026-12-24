import { useEffect, useState } from "react";
import { upozorneniNaUcet } from "../lib/banka";

/** Upozornění na překlep v čísle účtu. Čeká, až člověk dopíše, ať neskáče při každé číslici. */
export function UpozorneniNaUcet({ ucet, iban }: { ucet: string | null | undefined; iban: string | null | undefined }) {
  const text = upozorneniNaUcet(ucet, iban);
  const [zobrazeny, setZobrazeny] = useState(text);
  useEffect(() => {
    const t = setTimeout(() => setZobrazeny(text), text ? 900 : 0);
    return () => clearTimeout(t);
  }, [text]);
  if (!text || !zobrazeny) return null;
  return <div role="status" style={{ color: "var(--warning-text)", fontSize: 13, lineHeight: 1.45 }}>{zobrazeny}</div>;
}
