/** Sdílené prvky provozního centra (vzhled v provoz.css, prefix „pv-“ nad systémem „ow-“). */
import { useEffect, useRef, type ReactNode } from "react";
import { sestavHash, nastavParametry, type Cesta } from "../smerovani";
import type { Jistota } from "./model";
import { stariText } from "./model";

export function Hlava({ nazev, popis, akce, cesta, puvodni }: { nazev: string; popis: ReactNode; akce?: ReactNode; cesta?: Cesta; puvodni?: boolean }) {
  return (
    <div className="ow-head">
      <div><h1>{nazev}</h1><p>{popis}</p></div>
      <div className="ow-head-akce">
        {akce}
        {puvodni && cesta && <button type="button" className="ow-btn" data-tichy onClick={() => nastavParametry(cesta, { puvodni: "1" })} title="Původní panel z dřívějšího Owneru – záloha, funguje beze změny">Původní panel</button>}
      </div>
    </div>
  );
}

const JISTOTA: Record<Jistota, string> = { overeno: "Ověřeno teď", posledni_zname: "Poslední známý stav", nedostupne: "Data nedostupná" };
export function StitekJistoty({ j }: { j: Jistota }) {
  return <span className="pv-jistota" data-j={j} title={j === "overeno" ? "Kontrola proběhla právě teď z Owneru." : j === "posledni_zname" ? "Údaj z evidence (log, běh úlohy, hlídač) – platí k uvedenému času." : "Zdroj chybí nebo selhal – stav nelze doložit."}>{JISTOTA[j]}</span>;
}

export function Cas({ iso, ted }: { iso: string | null | undefined; ted: Date }) {
  if (!iso) return <span className="ow-dim">–</span>;
  return <time className="ow-num" dateTime={iso} title={new Date(iso).toLocaleString("cs-CZ")}>{stariText(iso, ted)}</time>;
}

/** Malý sloupcový průběh (posledních n měsíců). null = chybí data (šrafa), ne nula. */
export function Prubeh({ hodnoty, popis }: { hodnoty: (number | null)[]; popis: string }) {
  const max = Math.max(1, ...hodnoty.map((h) => h ?? 0));
  return (
    <span className="pv-prubeh" role="img" aria-label={`${popis}: ${hodnoty.map((h) => (h === null ? "–" : h)).join(", ")}`} title={hodnoty.map((h) => (h === null ? "–" : h.toLocaleString("cs-CZ"))).join(" · ")}>
      {hodnoty.map((h, i) => <i key={i} data-neni={h === null ? "" : undefined} style={{ height: h === null ? "100%" : `${Math.max(6, (h / max) * 100)}%` }} />)}
    </span>
  );
}

/** Modální dialog (systém ow-dialog). */
export function Dialog({ nazev, zavri, children, pata, siroky }: { nazev: string; zavri: () => void; children: ReactNode; pata?: ReactNode; siroky?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} className="ow-dialog" data-siroky={siroky ? "" : undefined} aria-label={nazev} onClose={zavri}>
      <div className="ow-dialog-hlava"><h2>{nazev}</h2><button type="button" className="ow-btn" data-tichy data-maly onClick={zavri} aria-label="Zavřít">✕</button></div>
      <div className="ow-dialog-telo">{children}</div>
      {pata && <div className="ow-dialog-pata">{pata}</div>}
    </dialog>
  );
}

export function OdkazServisu({ id, nazvy }: { id: string | null; nazvy: Map<string, string> }) {
  if (!id) return <span className="ow-dim">bez servisu</span>;
  return <a href={sestavHash({ sekce: "servisy", servis: id })}>{nazvy.get(id) ?? `${id.slice(0, 8)}…`}</a>;
}

export function Nenasazeno({ co }: { co: string }) {
  return <p className="ow-hlaska" data-ton="pozor">{co}: migrace provozního centra (20261223100000) zatím není na serveru – údaje jsou neevidované, nic se neodhaduje.</p>;
}
