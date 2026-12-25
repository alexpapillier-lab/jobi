import { VOLBY_OBORU, normalizujVyberOboru, type OborKlic } from "../../supabase/functions/_shared/obory";
import { B, PISMO } from "./vstupniVzhled";
import { tr, trD, type TextKPrekladu } from "../i18n/preklad";

/**
 * Výběr oborů servisu při založení (E1). Povinný, jde vybrat víc oborů
 * najednou. „Něco jiného“ a „Vlastní nastavení“ jsou rovnocenné volby;
 * „Vlastní nastavení“ se s ostatními nekombinuje (vybere se samo).
 *
 * `vzhled`: „vstup“ = světlá obrazovka po registraci, „aplikace“ = barvy
 * motivu v Nastavení.
 */
export function VyberOboru({ hodnota, onZmena, vzhled = "vstup", disabled = false, bezVlastniho = false }: {
  hodnota: OborKlic[];
  onZmena: (obory: OborKlic[]) => void;
  vzhled?: "vstup" | "aplikace";
  disabled?: boolean;
  /** Bez volby „Vlastní nastavení“ (přidání oboru k existujícímu servisu). */
  bezVlastniho?: boolean;
}) {
  const barvy = vzhled === "vstup"
    ? { text: B.ink, popis: B.text3, okraj: B.line, vybranyOkraj: B.accentText, vybranePozadi: B.soft, pozadi: "#ffffff" }
    : { text: "var(--text)", popis: "var(--muted)", okraj: "var(--border)", vybranyOkraj: "var(--accent)", vybranePozadi: "var(--accent-soft)", pozadi: "var(--panel)" };

  const prepni = (o: OborKlic) => {
    if (disabled) return;
    if (o === "vlastni") return onZmena(hodnota.includes("vlastni") ? [] : ["vlastni"]);
    const bez = hodnota.filter((x) => x !== "vlastni");
    onZmena(normalizujVyberOboru(bez.includes(o) ? bez.filter((x) => x !== o) : [...bez, o]));
  };

  return (
    <div role="group" aria-label={tr("Obor servisu")} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", gap: 8, fontFamily: vzhled === "vstup" ? PISMO : undefined }}>
      {VOLBY_OBORU.filter((v) => !bezVlastniho || v.obor !== "vlastni").map((v) => {
        const vybrano = hodnota.includes(v.obor);
        return (
          <button
            key={v.obor}
            type="button"
            role="checkbox"
            aria-checked={vybrano}
            disabled={disabled}
            onClick={() => prepni(v.obor)}
            style={{
              textAlign: "left",
              padding: "10px 12px",
              borderRadius: 12,
              border: `${vybrano ? 2 : 1}px solid ${vybrano ? barvy.vybranyOkraj : barvy.okraj}`,
              margin: vybrano ? 0 : 1,
              background: vybrano ? barvy.vybranePozadi : barvy.pozadi,
              cursor: disabled ? "not-allowed" : "pointer",
              fontFamily: "inherit",
            }}
          >
            <div style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14, fontWeight: 700, color: barvy.text }}>
              <span aria-hidden="true" style={{
                flex: "none", width: 16, height: 16, borderRadius: 4,
                border: `1.5px solid ${vybrano ? barvy.vybranyOkraj : barvy.okraj}`,
                background: vybrano ? barvy.vybranyOkraj : "transparent",
                display: "inline-flex", alignItems: "center", justifyContent: "center",
              }}>
                {vybrano && (
                  <svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 5.2l2 2 4-4.4" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                )}
              </span>
              {trD(v.nazev as TextKPrekladu)}
            </div>
            <div style={{ marginTop: 4, marginLeft: 24, fontSize: 12, lineHeight: 1.4, color: barvy.popis }}>{trD(v.popis as TextKPrekladu)}</div>
          </button>
        );
      })}
    </div>
  );
}
