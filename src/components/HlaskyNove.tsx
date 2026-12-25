import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckIcon, XIcon } from "./icons";
import { useIsNarrow } from "../hooks/useIsNarrow";
import { tr } from "../i18n/preklad";

/**
 * Hlášky v novém vzhledu. Stejná fronta i pravidla jako Toast.tsx (nejvýš
 * tři, chyba sama nezmizí, Esc), jiná podoba a místo:
 *  - vlevo dole vedle postranní lišty (vpravo nahoře jsou tlačítka stránky,
 *    vpravo dole „+“ a chat), na telefonu nad spodní navigací;
 *  - nejvýš tři najednou, další čekají pod „+ N další“;
 *  - chyba sama nezmizí – zavře ji křížek nebo Esc;
 *  - ostatní ubíhají proužkem, najetí myší čas zastaví.
 */
export type Hlaska = {
  id: string;
  message: string;
  type?: "success" | "error" | "info";
  persistent?: boolean;
  actionLabel?: string;
  onAction?: () => void;
  secondaryLabel?: string;
  onSecondaryAction?: () => void;
  subtitle?: string;
  onDismiss?: () => void;
  onNavigate?: () => void;
  createdAt: number;
  duration: number;
};

export const NEJVYS_HLASEK = 3;

/** Kolik milisekund hláška vydrží; 0 = dokud ji člověk nezavře. */
export function dobaHlasky(h: Pick<Hlaska, "type" | "persistent" | "duration">): number {
  if (h.persistent || h.type === "error") return 0;
  return h.duration;
}

/** Které hlášky jsou vidět a kolik jich čeká. Chyby mají přednost před ostatními. */
export function rozdelHlasky<T extends Pick<Hlaska, "type">>(vse: T[], rozbaleno: boolean): { videt: T[]; ceka: number } {
  if (rozbaleno || vse.length <= NEJVYS_HLASEK) return { videt: vse, ceka: 0 };
  const chyby = vse.filter((h) => h.type === "error");
  const ostatni = vse.filter((h) => h.type !== "error");
  const vybrane = new Set([...chyby, ...ostatni].slice(0, NEJVYS_HLASEK));
  return { videt: vse.filter((h) => vybrane.has(h)), ceka: vse.length - NEJVYS_HLASEK };
}

/**
 * Odpočet hlášky. Čas hlídá časovač, ne animace: se systémovým „omezit pohyb“
 * skončí animace okamžitě a hláška by zmizela dřív, než ji kdo přečte.
 */
function Odpocet({ ms, stoji, onKonec }: { ms: number; stoji: boolean; onKonec: () => void }) {
  const zbyva = useRef(ms);
  const konec = useRef(onKonec);
  useEffect(() => { konec.current = onKonec; });
  useEffect(() => {
    if (stoji) return;
    const od = Date.now();
    const t = window.setTimeout(() => konec.current(), zbyva.current);
    return () => { window.clearTimeout(t); zbyva.current = Math.max(300, zbyva.current - (Date.now() - od)); };
  }, [stoji]);
  return <i className="hl__cas" style={{ animationDuration: `${ms}ms` }} />;
}

/**
 * Esc zavře nejnovější hlášku – pokud zrovna nepatří oknu, nabídce nebo
 * rozepsanému poli. Stejné v původním i novém vzhledu.
 */
export function useEscZavreHlasku<T>(posledni: T | undefined, zavri: (h: T) => void): void {
  useEffect(() => {
    if (!posledni) return;
    const naKlavesu = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const cil = e.target as HTMLElement | null;
      if (cil && (cil.tagName === "INPUT" || cil.tagName === "TEXTAREA" || cil.tagName === "SELECT" || cil.isContentEditable)) return;
      if (cil?.closest?.('[role="dialog"], [role="menu"]')) return;
      for (const o of document.querySelectorAll<HTMLElement>('[role="dialog"], [aria-modal="true"], [data-panel-zaznamu]')) if (o.getAttribute("aria-hidden") !== "true" && o.getClientRects().length > 0) return;
      zavri(posledni);
    };
    window.addEventListener("keydown", naKlavesu);
    return () => window.removeEventListener("keydown", naKlavesu);
  });
}

function levyOkrajObsahu(): number {
  const main = document.querySelector("main");
  const x = main ? main.getBoundingClientRect().left : 0;
  return Math.max(0, Math.round(x)) + 16;
}

export function HlaskyNove({ hlasky, onZavrit }: { hlasky: Hlaska[]; onZavrit: (id: string) => void }) {
  const uzky = useIsNarrow();
  const [rozbaleno, setRozbaleno] = useState(false);
  const [vlevo, setVlevo] = useState(16);
  /** Myš nad hláškami zastaví odpočet všech – člověk čte. */
  const [stoji, setStoji] = useState(false);
  const { videt, ceka } = rozdelHlasky(hlasky, rozbaleno);

  useEffect(() => { if (hlasky.length <= NEJVYS_HLASEK) setRozbaleno(false); }, [hlasky.length]);

  const jsou = hlasky.length > 0;
  /* Postranní lišta jde sbalit i přesunout – okraj obsahu se měří, ne odhaduje. */
  useLayoutEffect(() => {
    const zmer = () => setVlevo(levyOkrajObsahu());
    zmer();
    window.addEventListener("resize", zmer);
    window.addEventListener("jobsheet:ui-updated", zmer);
    return () => { window.removeEventListener("resize", zmer); window.removeEventListener("jobsheet:ui-updated", zmer); };
  }, [jsou]);

  const zavri = (h: Hlaska) => { h.onDismiss?.(); onZavrit(h.id); };

  /* Esc zavře nejnovější hlášku – pokud zrovna nepatří oknu, nabídce nebo rozepsanému poli. */
  useEscZavreHlasku(videt[videt.length - 1], zavri);

  if (hlasky.length === 0) return null;

  return createPortal(
    <div className={`hl-sloupec${uzky ? " hl-sloupec--uzky" : ""}${stoji ? " hl-sloupec--stoji" : ""}`} style={uzky ? undefined : { left: vlevo }} data-hlasky="" onMouseEnter={() => setStoji(true)} onMouseLeave={() => setStoji(false)}>
      {ceka > 0 && (
        <button type="button" className="hl-dalsi" onClick={() => setRozbaleno(true)}>
          {tr("+ {ceka} další · zobrazit", { ceka })}
        </button>
      )}
      {videt.map((h) => {
        const druh = h.type ?? "success";
        const ms = dobaHlasky(h);
        return (
          <div key={h.id} className={`hl hl--${druh}`} role={druh === "error" ? "alert" : "status"}>
            <span className="hl__znak" aria-hidden="true">
              {druh === "success" ? <CheckIcon size={13} /> : <b>{druh === "error" ? "!" : "i"}</b>}
            </span>
            <div className="hl__text">
              {h.onNavigate ? (
                <button type="button" className="hl__odkaz" onClick={() => { h.onNavigate?.(); onZavrit(h.id); }}>{h.message}</button>
              ) : (
                <div className="hl__nazev">{h.message}</div>
              )}
              {h.subtitle && <div className="hl__pod">{h.subtitle}</div>}
              {(h.actionLabel || h.secondaryLabel) && (
                <div className="hl__akce">
                  {h.actionLabel && <button type="button" className="hl__tl hl__tl--hlavni" onClick={() => { h.onAction?.(); onZavrit(h.id); }}>{h.actionLabel}</button>}
                  {h.secondaryLabel && <button type="button" className="hl__tl" onClick={() => { h.onSecondaryAction?.(); onZavrit(h.id); }}>{h.secondaryLabel}</button>}
                </div>
              )}
            </div>
            <button type="button" className="hl__x" aria-label={tr("Zavřít hlášku")} title={tr("Zavřít (Esc)")} onClick={() => zavri(h)}><XIcon size={15} /></button>
            {ms > 0 && <Odpocet key={h.createdAt} ms={ms} stoji={stoji} onKonec={() => onZavrit(h.id)} />}
          </div>
        );
      })}
    </div>,
    document.body,
  );
}
