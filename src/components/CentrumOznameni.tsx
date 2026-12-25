import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { BellIcon, CheckIcon, XIcon } from "./icons";
import { useIsNarrow } from "../hooks/useIsNarrow";
import { oznacHlaskyPrectene, predJakDlouho, useHistorieHlasek, vymazHistoriiHlasek } from "../lib/historieHlasek";
import { tr } from "../i18n/preklad";

/** Událost, kterou centrum otevírá položka „Oznámení“ v postranní liště a v nabídce Více. */
export const UDALOST_OZNAMENI = "jobi:oznameni";

export type NovinkaCentra = { id: string; nazev: string; popis: string };
export type RozdelanyCentra = { id: string; nazev: string; krok: number; celkem: number };

/**
 * Centrum oznámení (nový vzhled): místo, kam se vrátit k tomu, co mohl člověk
 * minout – rozdělaný průvodce, novinky ve funkcích a hlášky, které už zmizely
 * (chyby a hlášky s akcí). Hlášky žijí jen do obnovení stránky.
 */
export function CentrumOznameni({ novinky, rozdelany, onPruvodce, onZahoditRozdelany, onZavritNovinky }: {
  novinky: NovinkaCentra[];
  rozdelany: RozdelanyCentra | null;
  onPruvodce: (id: string, krok?: number) => void;
  onZahoditRozdelany: () => void;
  onZavritNovinky: (ids: string[]) => void;
}) {
  const uzky = useIsNarrow();
  const [otevreno, setOtevreno] = useState(false);
  const [misto, setMisto] = useState<CSSProperties>({ left: 0 });
  const [ted, setTed] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const { polozky } = useHistorieHlasek();

  useEffect(() => {
    const prepni = () => setOtevreno((v) => !v);
    window.addEventListener(UDALOST_OZNAMENI, prepni);
    return () => window.removeEventListener(UDALOST_OZNAMENI, prepni);
  }, []);

  useLayoutEffect(() => {
    if (!otevreno) return;
    const main = document.querySelector("main");
    const m = main?.getBoundingClientRect();
    const zvonek = document.querySelector("[data-oznameni-tlacitko]")?.getBoundingClientRect();
    // Panel se otevře na straně, kde je zvonek – i s menu vpravo nebo dole.
    const vpravo = !!zvonek && zvonek.left > window.innerWidth / 2;
    const odKraje = (v: number) => Math.max(0, Math.round(v)) + 8;
    setMisto({
      ...(vpravo ? { left: "auto", right: odKraje(window.innerWidth - (m?.right ?? window.innerWidth)) } : { left: odKraje(m?.left ?? 0) }),
      ...(zvonek && m && zvonek.top >= m.bottom - 1 ? { bottom: odKraje(window.innerHeight - zvonek.top + 6) } : {}),
    });
    setTed(Date.now());
    // Otevřením jsou hlášky přečtené; odznak u položky zmizí.
    oznacHlaskyPrectene();
  }, [otevreno]);

  useEffect(() => {
    if (!otevreno) return;
    const naKlavesu = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); setOtevreno(false); } };
    const naKlik = (e: MouseEvent) => {
      const cil = e.target as HTMLElement | null;
      if (ref.current?.contains(cil) || cil?.closest?.("[data-oznameni-tlacitko]")) return;
      setOtevreno(false);
    };
    window.addEventListener("keydown", naKlavesu);
    window.addEventListener("mousedown", naKlik);
    return () => { window.removeEventListener("keydown", naKlavesu); window.removeEventListener("mousedown", naKlik); };
  }, [otevreno]);

  if (!otevreno) return null;
  const prazdne = polozky.length === 0 && novinky.length === 0 && !rozdelany;
  const spust = (id: string, krok?: number) => { setOtevreno(false); onPruvodce(id, krok); };

  return createPortal(
    <div ref={ref} className={`oz${uzky ? " oz--uzky" : ""}`} role="dialog" aria-label={tr("Oznámení")} style={uzky ? undefined : misto}>
      <div className="oz__hlava">
        <span>{tr("Oznámení")}</span>
        {polozky.length > 0 && <button type="button" className="oz__odkaz" onClick={vymazHistoriiHlasek}>{tr("Vymazat hlášky")}</button>}
        <button type="button" className="oz__x" aria-label={tr("Zavřít oznámení")} title={tr("Zavřít (Esc)")} onClick={() => setOtevreno(false)}><XIcon size={16} /></button>
      </div>
      <div className="oz__telo">
        {prazdne && (
          <div className="oz__prazdno">
            <BellIcon size={22} />
            <b>{tr("Nic nového")}</b>
            <span>{tr("Chyby, novinky a rozdělaný průvodce se objeví tady.")}</span>
          </div>
        )}
        {rozdelany && (
          <section>
            <h3>{tr("Rozdělaný průvodce")}</h3>
            <div className="oz__pol">
              <span className="oz__znak oz__znak--info" aria-hidden="true"><b>i</b></span>
              <div>
                <b>{rozdelany.nazev}</b>
                <small>{tr("krok {krok} z {celkem}", { krok: rozdelany.krok + 1, celkem: rozdelany.celkem })}</small>
                <div className="oz__akce">
                  <button type="button" className="oz__tl oz__tl--hlavni" onClick={() => spust(rozdelany.id, rozdelany.krok)}>{tr("Pokračovat")}</button>
                  <button type="button" className="oz__tl" onClick={onZahoditRozdelany}>{tr("Zahodit")}</button>
                </div>
              </div>
            </div>
          </section>
        )}
        {novinky.length > 0 && (
          <section>
            <h3>{tr("Novinky")} <button type="button" className="oz__odkaz" onClick={() => onZavritNovinky(novinky.map((n) => n.id))}>{tr("Už je znám")}</button></h3>
            {novinky.map((n) => (
              <div key={n.id} className="oz__pol">
                <span className="oz__znak oz__znak--info" aria-hidden="true"><b>i</b></span>
                <div>
                  <b>{n.nazev}</b>
                  <small>{n.popis}</small>
                  <div className="oz__akce"><button type="button" className="oz__tl" onClick={() => spust(n.id)}>{tr("Projít průvodce")}</button></div>
                </div>
              </div>
            ))}
          </section>
        )}
        {polozky.length > 0 && (
          <section>
            <h3>{tr("Hlášky")}</h3>
            {polozky.map((p) => (
              <div key={p.id} className="oz__pol">
                <span className={`oz__znak oz__znak--${p.druh}`} aria-hidden="true">{p.druh === "success" ? <CheckIcon size={12} /> : <b>{p.druh === "error" ? "!" : "i"}</b>}</span>
                <div>
                  <b>{p.zprava}</b>
                  <small>{p.pod ? `${p.pod} · ` : ""}{predJakDlouho(p.kdy, ted)}</small>
                </div>
              </div>
            ))}
          </section>
        )}
      </div>
    </div>,
    document.body,
  );
}
