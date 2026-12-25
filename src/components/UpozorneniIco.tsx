import { normalizujIco } from "../lib/ares";
import { tr } from "../i18n/preklad";

/** Osm číslic, ale nesedí kontrolní číslice – v IČO je nejspíš překlep. */
export function icoSPreklepem(ico: string | null | undefined): boolean {
  const cislice = (ico ?? "").replace(/\s/g, "");
  return /^\d{8}$/.test(cislice) && normalizujIco(cislice) === null;
}

/** Jen upozorní, uložení nebrání (starší záznam se musí dát dál upravit). */
export function UpozorneniIco({ ico }: { ico: string | null | undefined }) {
  if (!icoSPreklepem(ico)) return null;
  return (
    <div role="status" style={{ marginTop: 4, fontSize: 12, fontWeight: 600, color: "var(--warning-text, #b45309)" }}>
      {tr("Zkontrolujte IČO, nejspíš je v něm překlep.")}
    </div>
  );
}
