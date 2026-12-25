import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "../../components/ui";
import { nazevMesice } from "../../lib/odmeny";
import { tr } from "../../i18n/preklad";
import type { RadekVyplaty } from "../../lib/odmenyVyplaty";
import type { Pokladna } from "../../lib/pokladna";
import { border, pole, popisek, upozorneni } from "./styly";
import { kc } from "./typy";

/**
 * Potvrzení vyplacení jednoho nebo víc lidí. Výdej do pokladny je jen na
 * zaškrtnutí (předem nezaškrtnutý – odměny se často posílají se mzdou).
 */
export function VyplatitDialog({ mesic, radky, mesicBezi, pokladny, vychoziPokladnaId, ukladam, onZavrit, onPotvrdit }: {
  mesic: string;
  radky: RadekVyplaty[];
  mesicBezi: boolean;
  /** Prázdné = pokladna se nenabízí. */
  pokladny: Pokladna[];
  vychoziPokladnaId: string | null;
  ukladam: boolean;
  onZavrit: () => void;
  onPotvrdit: (pokladnaId: string | null) => void;
}) {
  const [doPokladny, setDoPokladny] = useState(false);
  const [pokladnaId, setPokladnaId] = useState(vychoziPokladnaId ?? pokladny[0]?.id ?? "");
  const celkem = radky.reduce((s, r) => s + r.kVyplaceni, 0);
  const vybrana = pokladny.find((p) => p.id === pokladnaId) ?? pokladny[0] ?? null;

  useEffect(() => {
    const klavesa = (e: KeyboardEvent) => { if (e.key === "Escape" && !ukladam) onZavrit(); };
    window.addEventListener("keydown", klavesa);
    return () => window.removeEventListener("keydown", klavesa);
  }, [onZavrit, ukladam]);

  return createPortal(
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 10000, padding: 16 }} onClick={() => { if (!ukladam) onZavrit(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="vyplatit-titulek" onClick={(e) => e.stopPropagation()} style={{ background: "var(--panel)", borderRadius: 16, padding: 20, maxWidth: 420, width: "100%", maxHeight: "90vh", overflowY: "auto", boxShadow: "0 25px 60px rgba(0,0,0,0.3)", border, display: "grid", gap: 12, color: "var(--text)" }}>
        <div>
          <div id="vyplatit-titulek" style={{ fontWeight: 900, fontSize: 18 }}>Označit jako vyplacené</div>
          <div style={{ ...popisek, marginTop: 4 }}>Odměny za {nazevMesice(mesic).toLowerCase()}</div>
        </div>
        <div style={{ display: "grid", gap: 6, fontSize: 14 }}>
          {radky.map((r) => (
            <div key={r.userId} style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
              <span>{r.jmeno}{r.prevod !== 0 && <span style={popisek}> (včetně převodu {r.prevod > 0 ? "+" : ""}{kc(r.prevod)})</span>}</span>
              <b style={{ whiteSpace: "nowrap" }}>{kc(r.kVyplaceni)}</b>
            </div>
          ))}
          {radky.length > 1 && (
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, borderTop: border, paddingTop: 6, fontWeight: 900 }}>
              <span>Celkem</span><span>{kc(celkem)}</span>
            </div>
          )}
        </div>
        <div style={{ ...popisek, lineHeight: 1.45 }}>{tr("Vyplacené odměny se uzavřou. Pozdější změna pravidel jejich částky nezmění.")}</div>
        {mesicBezi && <div style={{ ...upozorneni, fontSize: 12 }}>Měsíc ještě neskončil. Co do něj po vyplacení přibude, převede se do další výplaty.</div>}
        {pokladny.length > 0 && celkem > 0 && (
          <div style={{ display: "grid", gap: 8, padding: 10, borderRadius: 10, border }}>
            <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
              <input type="checkbox" checked={doPokladny} onChange={(e) => setDoPokladny(e.target.checked)} />
              <span>Zapsat výdej hotovosti z pokladny{pokladny.length === 1 && vybrana ? ` „${vybrana.nazev}“` : ""}</span>
            </label>
            {doPokladny && pokladny.length > 1 && (
              <select value={vybrana?.id ?? ""} onChange={(e) => setPokladnaId(e.target.value)} aria-label="Pokladna" style={pole}>
                {pokladny.map((p) => <option key={p.id} value={p.id}>{p.nazev}</option>)}
              </select>
            )}
          </div>
        )}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
          <Button variant="soft" onClick={onZavrit} disabled={ukladam}>Zrušit</Button>
          <Button variant="primary" disabled={ukladam} onClick={() => onPotvrdit(doPokladny && celkem > 0 ? (vybrana?.id ?? null) : null)}>
            {ukladam ? "Ukládám…" : celkem > 0 ? `Vyplaceno ${kc(celkem)}` : "Označit vyrovnáno"}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
