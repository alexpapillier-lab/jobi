/** Sdílené prvky CRM: dialog, pole formuláře, výsledek zápisu, idempotentní klíč. */
import { useEffect, useRef, type ReactNode } from "react";
import { Ikona } from "../ui";
import type { Vysledek } from "./data";
import "./crm.css";


/** Modální dialog (nativní <dialog>): Esc zavře, fokus zůstane uvnitř. Na telefonu jako spodní panel. */
export function Dialog({ nadpis, popis, onZavrit, children, pata, siroky }: { nadpis: string; popis?: ReactNode; onZavrit: () => void; children: ReactNode; pata?: ReactNode; siroky?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) { try { d.showModal(); } catch { d.setAttribute("open", ""); } }
    // showModal přesune fokus na první prvek (zavírací křížek) – vrátíme ho na první pole formuláře.
    d?.querySelector<HTMLElement>(".ow-dialog-telo input:not([type=checkbox]), .ow-dialog-telo textarea, .ow-dialog-telo select")?.focus();
  }, []);
  return (
    <dialog ref={ref} className="ow-dialog crm-dialog" data-siroky={siroky ? "" : undefined} aria-label={nadpis} onClose={onZavrit} onCancel={(e) => { e.preventDefault(); onZavrit(); }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onZavrit(); }}>
      <div className="ow-dialog-hlava">
        <div style={{ minWidth: 0 }}><h2>{nadpis}</h2>{popis && <div className="ow-dim" style={{ marginTop: 2, fontSize: 12.5 }}>{popis}</div>}</div>
        <button type="button" className="ow-btn" data-tichy data-ikona onClick={onZavrit} aria-label="Zavřít"><Ikona><path d="M6 6l12 12M18 6 6 18" /></Ikona></button>
      </div>
      <div className="ow-dialog-telo">{children}</div>
      {pata && <div className="ow-dialog-pata">{pata}</div>}
    </dialog>
  );
}

export function Pole({ nazev, children, napoveda, siroke }: { nazev: string; children: ReactNode; napoveda?: ReactNode; siroke?: boolean }) {
  return (
    <label className="ow-pole" style={siroke ? { gridColumn: "1 / -1" } : undefined}>
      <span>{nazev}</span>
      {children}
      {napoveda && <small className="crm-napoveda">{napoveda}</small>}
    </label>
  );
}

export function VysledekZapisu({ v }: { v: Vysledek | null }) {
  if (!v) return null;
  return <p className="ow-hlaska" role={v.ok ? "status" : "alert"} data-ton={v.ok ? "ok" : "problem"}>{v.zprava}</p>;
}

/** Hláška, že CRM migrace na serveru ještě není, nebo chyba načtení. */
export function StavCrm({ nenasazeno, chyba, obnov }: { nenasazeno: boolean; chyba: string | null; obnov: () => void }) {
  if (nenasazeno) return <div className="ow-alert" role="status">CRM na tomto serveru ještě není – čeká na migrace <code>20261221100000_owner_audit</code> a <code>20261221110000_owner_crm</code>. Nic se nezobrazuje ani neukládá.</div>;
  if (chyba) return <div className="ow-alert" role="alert">CRM se nepodařilo načíst: {chyba}<button type="button" className="ow-btn" onClick={obnov}>Zkusit znovu</button></div>;
  return null;
}

