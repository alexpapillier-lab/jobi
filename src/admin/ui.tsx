/** Sdílené stavební prvky Owneru. Vzhled je v admin.css (prefix „ow-“). */
import { useEffect, useRef, type ReactNode } from "react";
import type { Ton } from "./prehled";

export function Ikona({ children }: { children: ReactNode }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
}

export function Stav({ ton, children }: { ton: Ton; children: ReactNode }) {
  return <span className="ow-stav" data-ton={ton}>{children}</span>;
}

export function Skelet({ sirka = 60 }: { sirka?: number }) {
  return <span className="ow-skel" style={{ width: sirka }} aria-hidden="true" />;
}

/** Hodnota, která nemá podklad v datech. Nikdy nula – vždy řekne proč. */
export function Neni({ proc = "Data nejsou k dispozici" }: { proc?: string }) {
  return <span className="ow-neni" title={proc} aria-label={proc}>–</span>;
}

export function Kpi({ nazev, hodnota, poznamka, href, nacitam, neni, napoveda }: {
  nazev: string; hodnota: ReactNode; poznamka?: ReactNode; href?: string; nacitam?: boolean;
  /** Text místo hodnoty, když ukazatel nejde spočítat. */
  neni?: string | null;
  /** Definice ukazatele (title). */
  napoveda: string;
}) {
  const obsah = (
    <>
      <span className="ow-kpi-nazev" title={napoveda}>{nazev}</span>
      {nacitam ? <span className="ow-kpi-hodnota"><Skelet sirka={90} /></span>
        : neni ? <span className="ow-kpi-hodnota" data-neni>{neni}</span>
        : <span className="ow-kpi-hodnota">{hodnota}</span>}
      <span className="ow-kpi-pozn">{nacitam ? <Skelet sirka={120} /> : poznamka}</span>
    </>
  );
  return href ? <a className="ow-kpi" href={href}>{obsah}</a> : <div className="ow-kpi">{obsah}</div>;
}

export function Prazdno({ nadpis, children }: { nadpis: string; children?: ReactNode }) {
  return <div className="ow-empty"><b>{nadpis}</b>{children}</div>;
}

/** Rozbalovací nabídka; zavře se klikem mimo, Escapem i výběrem položky. */
export function Nabidka({ tlacitko, popis, children, nechOtevrene }: { tlacitko: ReactNode; popis: string; children: ReactNode; nechOtevrene?: boolean }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const zavri = (e: Event) => {
      const el = ref.current;
      if (!el?.open) return;
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener("mousedown", zavri);
    document.addEventListener("keydown", zavri);
    return () => { document.removeEventListener("mousedown", zavri); document.removeEventListener("keydown", zavri); };
  }, []);
  return (
    <details className="ow-menu" ref={ref} onClick={(e) => e.stopPropagation()} onToggle={(e) => {
      // U posledních řádků tabulky by se nabídka ořízla – otevře se nahoru.
      const el = e.currentTarget;
      if (!el.open) return;
      const obal = el.closest(".ow-tabulka-obal");
      const dole = (obal?.getBoundingClientRect().bottom ?? window.innerHeight);
      el.toggleAttribute("data-nahoru", el.getBoundingClientRect().bottom + 240 > Math.min(dole, window.innerHeight));
    }}>
      <summary className="ow-btn" data-ikona={typeof tlacitko === "string" ? undefined : ""} data-tichy={typeof tlacitko === "string" ? undefined : ""} aria-label={popis} title={popis}>{tlacitko}</summary>
      <div className="ow-menu-obsah" role="menu" onClick={() => { if (!nechOtevrene && ref.current) ref.current.open = false; }}>{children}</div>
    </details>
  );
}

export const TRI_TECKY = <Ikona><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></Ikona>;

/** Sloupcový graf bez knihovny; hodnoty zleva nejstarší. */
export function Sloupce({ hodnoty, popisky, mini }: { hodnoty: number[]; popisky?: [string, string]; mini?: boolean }) {
  const max = Math.max(1, ...hodnoty);
  const sloupce = hodnoty.map((h, i) => <i key={i} data-ted={!mini && i === hodnoty.length - 1 ? "" : undefined} style={{ height: `${Math.round((h / max) * 100)}%` }} title={mini ? undefined : String(h)} />);
  if (mini) return <span className="ow-mini" aria-hidden="true">{sloupce}</span>;
  return (
    <>
      <div className="ow-sloupce" role="img" aria-label={`Vývoj: ${hodnoty.join(", ")}`}>{sloupce}</div>
      {popisky && <div className="ow-sloupce-osa"><span>{popisky[0]}</span><span>{popisky[1]}</span></div>}
    </>
  );
}
