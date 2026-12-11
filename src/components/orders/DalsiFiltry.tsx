import { Select } from "../ui";
import { POPISY_FILTRU, type KlicFiltru, type VybraneFiltry } from "../../pages/Orders/dalsiFiltry";

export type MoznostFiltru = { value: string; label: string };

/**
 * Další filtry nad seznamem zakázek (Nastavení → Filtry a stránkování →
 * Další filtry zakázek). U každého zapnutého filtru výběr jedné hodnoty;
 * „Vše“ filtr zruší. Vybraný filtr je zvýrazněný.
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
  if (filtry.length === 0) return null;
  const nejaky = filtry.some((f) => !!vybrane[f.klic]);
  return (
    <div data-tour="orders-dalsi-filtry" role="group" aria-label="Další filtry zakázek" style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      {filtry.map(({ klic, moznosti }) => {
        const hodnota = vybrane[klic] ?? "";
        const nazev = POPISY_FILTRU[klic].nazev;
        return (
          <label key={klic} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600, color: "var(--muted)" }}>
            <span>{nazev}</span>
            <Select
              aria-label={`Filtr: ${nazev}`}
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
              <option value="">Vše</option>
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
          style={{ border: "none", background: "transparent", color: "var(--accent)", fontSize: 13, fontWeight: 600, cursor: "pointer", padding: "4px 6px", fontFamily: "inherit" }}
        >
          Zrušit filtry
        </button>
      )}
    </div>
  );
}
