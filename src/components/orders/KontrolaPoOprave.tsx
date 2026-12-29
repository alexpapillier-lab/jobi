import { useState } from "react";
import { Button } from "../ui";
import {
  type KontrolaPoOpraveData,
  type SablonaKontroly,
  type StavPolozky,
  shrnutiKontroly,
  vyberSablonu,
  zalozKontrolu,
} from "../../lib/kontrolniSeznamy";
import { tr } from "../../i18n/preklad";

/**
 * Karta „Kontrola po opravě“ v detailu zakázky.
 *
 * Dokud kontrola není založená, nabídne šablonu podle zařízení. Pak seznam
 * položek, každá OK / Chyba / Neověřeno, u chyby poznámka. Každá změna se
 * ukládá hned (rodič), stejně jako provedené opravy – kontrola se dělá u
 * stolu s otevřeným detailem a nesmí se ztratit při změně stavu kolegou.
 */
export function KontrolaPoOprave({
  kontrola,
  sablony,
  nazevZarizeni,
  preferovanaId,
  onChange,
}: {
  kontrola: KontrolaPoOpraveData | undefined;
  sablony: SablonaKontroly[];
  nazevZarizeni?: string | null;
  /** Kontrola podle typu zařízení (kontrolaId), má přednost před názvem. */
  preferovanaId?: string | null;
  onChange: (kontrola: KontrolaPoOpraveData | null) => void;
}) {
  const navrzena = vyberSablonu(sablony, nazevZarizeni, preferovanaId);
  const [vybranaId, setVybranaId] = useState<string>(navrzena?.id ?? "");

  if (!kontrola) {
    const vybrana = sablony.find((s) => s.id === vybranaId) ?? navrzena;
    return (
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <select
          aria-label={tr("Šablona kontroly")}
          value={vybrana?.id ?? ""}
          onChange={(e) => setVybranaId(e.target.value)}
          style={{ padding: "8px 10px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--panel)", color: "var(--text)", fontSize: 13, fontFamily: "inherit" }}
        >
          {sablony.map((s) => (
            <option key={s.id} value={s.id}>{s.nazev} ({s.polozky.length})</option>
          ))}
        </select>
        <Button size="sm" variant="soft" disabled={!vybrana} onClick={() => vybrana && onChange(zalozKontrolu(vybrana))}>
          {tr("Načíst kontrolní seznam")}
        </Button>
        <span style={{ fontSize: 12, color: "var(--muted)" }}>{tr("Šablony upravíte v Nastavení → Průběh zakázky → Kontrola po opravě.")}</span>
      </div>
    );
  }

  const shrnuti = shrnutiKontroly(kontrola);
  const nastav = (i: number, zmena: Partial<KontrolaPoOpraveData["polozky"][number]>) => {
    onChange({
      ...kontrola,
      polozky: kontrola.polozky.map((p, idx) => (idx === i ? { ...p, ...zmena } : p)),
      upraveno: new Date().toISOString(),
    });
  };
  const tlacitko = (i: number, stav: StavPolozky, text: string, popisek: string, barva: string) => {
    const aktivni = kontrola.polozky[i].stav === stav;
    return (
      <button
        type="button"
        aria-label={`${popisek} – ${text}`}
        aria-pressed={aktivni}
        onClick={() => nastav(i, { stav: aktivni ? null : stav, poznamka: stav === "chyba" && !aktivni ? kontrola.polozky[i].poznamka : undefined })}
        style={{
          minWidth: 34,
          height: 28,
          padding: "0 8px",
          borderRadius: 8,
          border: `1px solid ${aktivni ? barva : "var(--border)"}`,
          background: aktivni ? barva : "transparent",
          color: aktivni ? "#fff" : "var(--muted)",
          fontSize: 12,
          fontWeight: 700,
          cursor: "pointer",
        }}
      >
        {popisek}
      </button>
    );
  };

  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 13, color: "var(--muted)" }}>
          {tr("{sablona} · ověřeno {hotovo} z {celkem}", { sablona: kontrola.sablonaNazev, hotovo: shrnuti.hotovo, celkem: shrnuti.celkem })}{shrnuti.chyb > 0 ? tr(" · {chyb} s chybou", { chyb: shrnuti.chyb }) : shrnuti.dokonceno ? tr(" · vše v pořádku") : ""}
        </span>
        <div style={{ display: "flex", gap: 6 }}>
          {!shrnuti.dokonceno && (
            <Button size="sm" variant="ghost" onClick={() => onChange({ ...kontrola, polozky: kontrola.polozky.map((p) => (p.stav === null ? { ...p, stav: "ok" } : p)), upraveno: new Date().toISOString() })}>
              {tr("Zbytek OK")}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => onChange(null)} title={tr("Odebrat kontrolní seznam ze zakázky")}>
            {tr("Odebrat")}
          </Button>
        </div>
      </div>
      <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
        {kontrola.polozky.map((p, i) => (
          <li key={`${i}_${p.text}`} style={{ display: "grid", gap: 6, padding: "8px 10px", borderRadius: 10, border: "1px solid var(--border)", background: p.stav === "chyba" ? "rgba(239,68,68,0.08)" : "var(--panel-2)" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontSize: 13, fontWeight: 600, textDecoration: p.stav === "ok" ? "none" : "none", color: p.stav === "neoverovano" ? "var(--muted)" : "var(--text)" }}>{p.text}</span>
              <span style={{ display: "flex", gap: 4 }}>
                {tlacitko(i, "ok", p.text, tr("OK"), "var(--success-strong, #15803d)")}
                {tlacitko(i, "chyba", p.text, tr("Chyba", undefined, "kontrola"), "#dc2626")}
                {tlacitko(i, "neoverovano", p.text, tr("Neověřeno"), "var(--muted)")}
              </span>
            </div>
            {p.stav === "chyba" && (
              <input
                type="text"
                value={p.poznamka ?? ""}
                onChange={(e) => nastav(i, { poznamka: e.target.value })}
                placeholder={tr("Co je špatně a co s tím (zákazník to uvidí v protokolu)")}
                aria-label={tr("Poznámka – {text}", { text: p.text })}
                style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--panel)", color: "var(--text)", fontSize: 13, fontFamily: "inherit", width: "100%", boxSizing: "border-box" }}
              />
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
