import { useId, useState } from "react";
import { Button, Select } from "../ui";
import { POPISY_FILTRU, type KlicFiltru, type VybraneFiltry } from "../../pages/Orders/dalsiFiltry";
import { tr, trD } from "../../i18n/preklad";

export type MoznostFiltru = { value: string; label: string };

/**
 * Další filtry nad seznamem zakázek (Nastavení → Filtry a stránkování →
 * Další filtry zakázek). U každého zapnutého filtru výběr jedné hodnoty;
 * „Vše“ filtr zruší. Vybraný filtr je zvýrazněný.
 *
 * Na telefonu jsou pod tlačítkem „Další filtry“, aby nad seznamem nezabíraly
 * půl obrazovky; vybraný filtr je vidět vždycky.
 */
export function DalsiFiltry({
  filtry,
  vybrane,
  onChange,
  onZrusitVse,
}: {
  filtry: { klic: KlicFiltru; moznosti: MoznostFiltru[] }[];
  vybrane: VybraneFiltry;
  onChange: (klic: KlicFiltru, hodnota: string) => void;
  onZrusitVse: () => void;
}) {
  const [otevreno, setOtevreno] = useState(false);
  const id = useId();
  if (filtry.length === 0) return null;
  const nejaky = filtry.some((f) => !!vybrane[f.klic]);
  return (
    <div data-tour="orders-dalsi-filtry" className="zak-dalsi-filtry" data-otevreno={otevreno || nejaky ? "1" : "0"}>
      <style>{STYL}</style>
      {!nejaky && (
        <Button size="sm" className="zak-dalsi-filtry__tl" aria-expanded={otevreno} aria-controls={id} onClick={() => setOtevreno(!otevreno)}>
          {tr("Další filtry")}
        </Button>
      )}
      <div id={id} role="group" aria-label={tr("Další filtry zakázek")} className="zak-dalsi-filtry__obsah">
      {filtry.map(({ klic, moznosti }) => {
        const hodnota = vybrane[klic] ?? "";
        const nazev = trD(POPISY_FILTRU[klic].nazev);
        return (
          <label key={klic} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600, color: "var(--muted)" }}>
            <span>{nazev}</span>
            <Select
              aria-label={tr("Filtr: {nazev}", { nazev })}
              data-filtr={klic}
              value={hodnota}
              onChange={(e) => onChange(klic, e.target.value)}
              style={{
                width: "auto",
                minWidth: 120,
                maxWidth: 220,
                fontSize: 13,
                ...(hodnota ? { borderColor: "var(--accent)", background: "var(--accent-soft)", color: "var(--text)" } : {}),
              }}
            >
              <option value="">{tr("Vše")}</option>
              {moznosti.map((m) => (
                <option key={m.value} value={m.value}>{m.label}</option>
              ))}
            </Select>
          </label>
        );
      })}
      {nejaky && (
        <button
          type="button"
          onClick={onZrusitVse}
          style={{ border: "none", background: "transparent", color: "var(--accent-pismo, var(--accent))", fontSize: 13, fontWeight: 600, cursor: "pointer", padding: "4px 6px", fontFamily: "inherit" }}
        >
          {tr("Zrušit filtry")}
        </button>
      )}
      </div>
    </div>
  );
}

const STYL = `
.zak-dalsi-filtry,.zak-dalsi-filtry__obsah{display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap}
.zak-dalsi-filtry .zak-dalsi-filtry__tl{display:none}
@media (max-width:640px){
.zak-dalsi-filtry .zak-dalsi-filtry__tl{display:inline-flex}
.zak-dalsi-filtry[data-otevreno="0"] .zak-dalsi-filtry__obsah{display:none}
}
`;
