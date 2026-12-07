/** Sdílené prvky profilu servisu: dialog, výpis dopadu, řádek faktu. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { NAZEV_OBLASTI_DOPADU, type Dopad } from "./model";

/** Modální dialog nad <dialog> (Escape a klik na pozadí zavřou, když se neukládá). */
export function Dialog({ nadpis, onZavrit, children, pata, zaneprazdneno, siroky, id }: {
  nadpis: ReactNode; onZavrit: () => void; children: ReactNode; pata?: ReactNode; zaneprazdneno?: boolean; siroky?: boolean; id: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} className="ow-dialog" data-siroky={siroky ? "" : undefined} aria-labelledby={`${id}-nadpis`}
      onClose={onZavrit} onCancel={(e) => { if (zaneprazdneno) e.preventDefault(); }}
      onClick={(e) => { if (e.target === ref.current && !zaneprazdneno) ref.current?.close(); }}>
      <div className="ow-dialog-obsah">
        <div className="ow-dialog-hlava">
          <h2 id={`${id}-nadpis`}>{nadpis}</h2>
          <button type="button" className="ow-btn" data-tichy data-ikona aria-label="Zavřít" disabled={zaneprazdneno} onClick={() => ref.current?.close()}>✕</button>
        </div>
        <div className="ow-dialog-telo">{children}</div>
        {pata && <div className="ow-dialog-pata">{pata}</div>}
      </div>
    </dialog>
  );
}

/** Co se po uložení změní – seskupené podle oblasti (cena, fakturace, přístup…). */
export function VypisDopadu({ dopady, nadpis = "Co se po uložení změní" }: { dopady: Dopad[]; nadpis?: string }) {
  if (dopady.length === 0) return null;
  const oblasti = [...new Set(dopady.map((d) => d.oblast))];
  return (
    <section className="ow-dopad" aria-label={nadpis}>
      <b>{nadpis}</b>
      {oblasti.map((o) => (
        <div key={o} className="ow-dopad-oblast">
          <span>{NAZEV_OBLASTI_DOPADU[o]}</span>
          <ul>{dopady.filter((d) => d.oblast === o).map((d, i) => <li key={i} data-ton={d.ton}>{d.text}</li>)}</ul>
        </div>
      ))}
    </section>
  );
}

export function Hlaska({ h }: { h: { ok: boolean; text: string } | null }) {
  if (!h) return null;
  return <p className="ow-hlaska" data-ton={h.ok ? "ok" : "problem"} role={h.ok ? "status" : "alert"}>{h.text}</p>;
}

/** Hodnota, kterou data nedokládají: vždy řekne proč, nikdy si nic nedomýšlí. */
export function Neevidovano({ proc = "Data to nedokládají" }: { proc?: string }) {
  return <span className="ow-dim" title={proc}>neevidováno</span>;
}

/** Lazy záloha původního panelu – vykreslí se až po rozbalení. */
export function PuvodniZaloha({ nazev, children }: { nazev: string; children: () => ReactNode }) {
  const [otevreno, setOtevreno] = useState(false);
  return (
    <details className="ow-zaloha" onToggle={(e) => setOtevreno((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>Původní panel: {nazev} <span className="ow-dim">(záloha, dokud majitel nový Owner nepotvrdí)</span></summary>
      {otevreno && <div className="ow-puvodni">{children()}</div>}
    </details>
  );
}
