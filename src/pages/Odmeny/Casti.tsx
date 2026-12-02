import type { ReactNode } from "react";
import { popisek } from "./styly";

function Pocet({ n, zvyraznit }: { n: number; zvyraznit?: boolean }) {
  return (
    <span style={{ fontSize: 12, fontWeight: 800, padding: "1px 8px", borderRadius: 999, background: n > 0 && zvyraznit ? "var(--accent)" : "var(--panel)", color: n > 0 && zvyraznit ? "var(--accent-contrast, #fff)" : "var(--muted)", border: "1px solid var(--border)" }}>{n}</span>
  );
}

const ramecek = (zvyraznit?: boolean): React.CSSProperties => ({
  display: "grid", gap: 10, padding: 14, borderRadius: 14, minWidth: 0,
  border: `1px solid ${zvyraznit ? "var(--accent)" : "var(--border)"}`,
  background: zvyraznit ? "var(--accent-soft)" : "var(--panel-2, var(--panel))",
});

const nadpisStyl: React.CSSProperties = { margin: 0, fontSize: 16, fontWeight: 850, color: "var(--text)", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" };

/** Vždy otevřený oddíl: to hlavní, co má člověk na stránce vidět. */
export function Sekce({ dataTour, nadpis, pocet, popis, zvyraznit, vpravo, children }: {
  dataTour: string;
  nadpis: string;
  pocet?: number;
  popis?: ReactNode;
  zvyraznit?: boolean;
  vpravo?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section data-tour={dataTour} style={ramecek(zvyraznit)}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div style={{ minWidth: 0, flex: "1 1 260px" }}>
          <h2 style={nadpisStyl}>
            {nadpis}
            {pocet !== undefined && <Pocet n={pocet} zvyraznit={zvyraznit} />}
          </h2>
          {popis && <div style={{ ...popisek, marginTop: 4, lineHeight: 1.5 }}>{popis}</div>}
        </div>
        {vpravo}
      </div>
      {children}
    </section>
  );
}

/** Méně důležitý oddíl: jen nadpis se souhrnem, obsah po kliknutí. */
export function Sbalitelna({ klic, dataTour, nadpis, pocet, souhrn, otevreno, onPrepnout, children }: {
  klic: "rozpis" | "ceka" | "zebricek";
  dataTour: string;
  nadpis: string;
  pocet?: number;
  souhrn?: string;
  otevreno: boolean;
  onPrepnout: () => void;
  children: ReactNode;
}) {
  return (
    <section data-tour={dataTour} style={{ ...ramecek(false), padding: 0, gap: 0 }}>
      <button
        type="button"
        data-tour={`odmeny-hlavicka-${klic}`}
        aria-expanded={otevreno}
        onClick={onPrepnout}
        style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", textAlign: "left", background: "transparent", border: "none", padding: 14, cursor: "pointer", fontFamily: "inherit", color: "var(--text)" }}
      >
        <span aria-hidden style={{ width: 12, color: "var(--muted)", transform: otevreno ? "rotate(90deg)" : undefined, transition: "transform 0.15s" }}>▸</span>
        <h2 style={{ ...nadpisStyl, flex: 1, fontSize: 14 }}>
          {nadpis}
          {pocet !== undefined && <Pocet n={pocet} />}
          {souhrn && <span style={{ fontSize: 13, fontWeight: 700, color: "var(--muted)" }}>{souhrn}</span>}
        </h2>
      </button>
      {otevreno && <div style={{ display: "grid", gap: 10, padding: "0 14px 14px", minWidth: 0 }}>{children}</div>}
    </section>
  );
}
