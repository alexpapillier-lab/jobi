import { useEffect, useRef, type ReactNode } from "react";
import { ChevronDownIcon, XIcon } from "./icons";
import { sousedniZaznam } from "../lib/sousedniZaznam";
import { tr } from "../i18n/preklad";

/**
 * Panel zprava pro menší záznam (nový vzhled): seznam pod ním zůstává v plné
 * šířce a jde v něm dál klikat. Lišta nahoře ukazuje pořadí v seznamu, šipky
 * na předchozí a další záznam a zavření; Esc panel zavře, pokud nad ním není
 * otevřené okno nebo nabídka a nepíše se do pole.
 */
export function PanelZaznamu({ nazev, ceho, poradi, otevreny, onOtevrit, onZavrit, blokovano = false, children }: {
  /** Popisek panelu pro čtečky, např. „Detail dílu“. */
  nazev: string;
  /** Druhý pád pro tlačítka: „Předchozí díl“, „Další díl“. */
  ceho: string;
  poradi: string[];
  otevreny: string;
  onOtevrit: (id: string) => void;
  onZavrit: () => void;
  /** Otevřený dialog stránky – Esc pak patří jemu. */
  blokovano?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (blokovano) return;
    const naKlavesu = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const panel = ref.current;
      // Stránka zůstává připojená i na pozadí; skrytý panel na Esc nereaguje.
      if (!panel || panel.getClientRects().length === 0) return;
      const cil = e.target as HTMLElement | null;
      if (cil?.closest?.('[role="dialog"], [role="menu"]')) return;
      if (cil && (cil.tagName === "INPUT" || cil.tagName === "TEXTAREA" || cil.tagName === "SELECT" || cil.isContentEditable)) return;
      // Viditelné okno nad panelem má přednost, i když v něm zrovna není kurzor.
      const okna = document.querySelectorAll<HTMLElement>('[role="dialog"], [aria-modal="true"]');
      // Některá okna zůstávají v dokumentu i zavřená (jen skrytá přes aria-hidden) – ta se nepočítají.
      for (const o of okna) if (!panel.contains(o) && o.getAttribute("aria-hidden") !== "true" && o.getClientRects().length > 0) return;
      onZavrit();
    };
    window.addEventListener("keydown", naKlavesu);
    return () => window.removeEventListener("keydown", naKlavesu);
  }, [blokovano, onZavrit]);

  return (
    <div ref={ref} className="zaz-panel" role="complementary" aria-label={nazev} data-panel-zaznamu="">
      <div className="zaz-panel__lista">
        <SipkyZaznamu ceho={ceho} poradi={poradi} otevreny={otevreny} onOtevrit={onOtevrit} />
        <button type="button" className="zaz-panel__tl" aria-label={tr("Zavřít {nazev}", { nazev: nazev.toLowerCase() })} title={tr("Zavřít (Esc)")} onClick={onZavrit}>
          <XIcon size={16} />
        </button>
      </div>
      {children}
    </div>
  );
}

/**
 * Pořadí „x z y“ a šipky na předchozí a další záznam. V novém vzhledu jsou
 * v liště panelu zprava, v původním nad kartou vedle seznamu (`RadekSipek`).
 */
export function SipkyZaznamu({ ceho, poradi, otevreny, onOtevrit }: { ceho: string; poradi: string[]; otevreny: string; onOtevrit: (id: string) => void }) {
  const soused = sousedniZaznam(poradi, otevreny);
  return (
    <>
      <span className="zaz-panel__poradi">{soused.pozice > 0 ? tr("{poradi} z {celkem}", { poradi: soused.pozice, celkem: poradi.length }) : ""}</span>
      <button type="button" className="zaz-panel__tl" aria-label={tr("Předchozí {ceho}", { ceho })} title={tr("Předchozí {ceho}", { ceho })} disabled={!soused.predchozi} onClick={() => soused.predchozi && onOtevrit(soused.predchozi)}>
        <ChevronDownIcon size={16} />
      </button>
      <button type="button" className="zaz-panel__tl zaz-panel__tl--dalsi" aria-label={tr("Další {ceho}", { ceho })} title={tr("Další {ceho}", { ceho })} disabled={!soused.dalsi} onClick={() => soused.dalsi && onOtevrit(soused.dalsi)}>
        <ChevronDownIcon size={16} />
      </button>
    </>
  );
}

/** Původní vzhled: šipky nad kartou, která zůstává ve sloupci vedle seznamu. */
export function RadekSipek(p: { ceho: string; poradi: string[]; otevreny: string; onOtevrit: (id: string) => void }) {
  return <div className="zaz-sipky" data-sipky-zaznamu=""><SipkyZaznamu {...p} /></div>;
}
