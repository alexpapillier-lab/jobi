import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "../ui";
import type { ZapujckaData } from "../../lib/zapujcka";

/**
 * Upozornění při vydání zakázky, ke které má zákazník půjčené náhradní
 * zařízení. Bez něj se zařízení snadno zapomene převzít zpět: obsluha vydá
 * opravené zařízení a zákazník odejde i s tím půjčeným.
 *
 * „Převzato zpět“ zapíše vrácení (datum a kdo převzal) a zakázku vydá.
 * „Vydat bez vrácení“ zakázku jen vydá – jen když servis nemá zapnuté
 * automatické vrácení při vydání; s ním by se zařízení stejně označilo jako
 * vrácené, takže tu volbu nenabízíme.
 */
export function VraceniZapujckyDialog({
  open,
  zapujcka,
  nazevStavu,
  automatickeVraceni,
  onPrevzato,
  onBezVraceni,
  onZrusit,
}: {
  open: boolean;
  zapujcka: ZapujckaData | null;
  nazevStavu: string;
  /** Servis má zapnuté „při vydání označit jako vrácené“. */
  automatickeVraceni: boolean;
  onPrevzato: () => Promise<void> | void;
  onBezVraceni: () => Promise<void> | void;
  onZrusit: () => void;
}) {
  const [ceka, setCeka] = useState(false);

  useEffect(() => {
    if (!open) setCeka(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    // Capture fáze: Escape jinak zavře celý detail zakázky.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!ceka) onZrusit();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, onZrusit, ceka]);

  if (!open || !zapujcka) return null;

  const proved = async (akce: () => Promise<void> | void) => {
    setCeka(true);
    try {
      await akce();
    } finally {
      setCeka(false);
    }
  };

  const kauce = typeof zapujcka.kauce === "number" && zapujcka.kauce > 0 ? zapujcka.kauce : 0;
  const radek = (k: string, v: string | null | undefined) =>
    v ? (
      <div style={{ display: "contents" }}>
        <dt style={{ color: "var(--muted)" }}>{k}</dt>
        <dd style={{ margin: 0, fontWeight: 650 }}>{v}</dd>
      </div>
    ) : null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="vraceni-zapujcky-nadpis"
      data-escape-vlastni
      onMouseDown={(e) => e.stopPropagation()}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 10_000, padding: 16 }}
    >
      <div style={{ background: "var(--panel)", color: "var(--text)", borderRadius: 14, border: "1px solid var(--border)", padding: 20, width: "min(100%, 460px)", display: "grid", gap: 14, boxShadow: "0 20px 60px rgba(0,0,0,0.35)" }}>
        <div>
          <h2 id="vraceni-zapujcky-nadpis" style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>Zákazník má půjčené náhradní zařízení</h2>
          <div style={{ color: "var(--muted)", fontSize: 13, marginTop: 4 }}>
            Než zakázku vydáte (stav „{nazevStavu}“), převezměte si ho zpět{kauce ? " a vraťte kauci" : ""}.
          </div>
        </div>

        <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "6px 14px", margin: 0, fontSize: 14, padding: "10px 12px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--panel-2)" }}>
          {radek("Zařízení", zapujcka.nazev)}
          {radek("Sériové číslo", zapujcka.seriove)}
          {radek("Příslušenství", zapujcka.prislusenstvi)}
          {radek("Kauce", kauce ? `${kauce.toLocaleString("cs-CZ")} Kč` : null)}
          {radek("Půjčeno", zapujcka.pujceno ? new Date(`${zapujcka.pujceno}T12:00:00`).toLocaleDateString("cs-CZ") : null)}
        </dl>

        {automatickeVraceni && (
          <div style={{ fontSize: 13, color: "var(--muted)" }}>
            Máte zapnuté automatické vrácení při vydání, takže se zařízení po vydání označí jako vrácené.
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
          <Button variant="ghost" onClick={onZrusit} disabled={ceka}>Zpět</Button>
          {!automatickeVraceni && (
            <Button variant="ghost" onClick={() => void proved(onBezVraceni)} disabled={ceka}>Vydat bez vrácení</Button>
          )}
          <Button variant="primary" onClick={() => void proved(onPrevzato)} disabled={ceka}>{ceka ? "Ukládám…" : "Převzato zpět, vydat"}</Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
