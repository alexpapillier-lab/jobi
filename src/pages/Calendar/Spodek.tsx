import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Okno nad kalendářem: na telefonu panel zespodu přes celou šířku
 * (tlačítka na palec), na počítači bublina u tlačítka, které ji otevřelo.
 * Zavře se klepnutím vedle a klávesou Escape.
 *
 * Vrstva je pod výběrem data (DateTimePicker má z-index 1400), aby se jeho
 * kalendář ukázal nad panelem.
 */
type Props = {
  ariaLabel: string;
  dataTour?: string;
  /** Tlačítko, u kterého se bublina na počítači ukáže. */
  anchor: HTMLElement | null;
  dole: boolean;
  sirka?: number;
  onClose: () => void;
  children: ReactNode;
};

const OKRAJ = 12;

export function Spodek({ ariaLabel, dataTour, anchor, dole, sirka = 360, onClose, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pozice, setPozice] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  /* Bublina: pod tlačítkem, a když se tam nevejde, nad ním. Výška se měří
     až po vykreslení (obsah se liší podle počtu stavů / voleb). */
  useEffect(() => {
    if (dole) return;
    const el = ref.current;
    if (!el) return;
    const r = anchor?.getBoundingClientRect() ?? { right: window.innerWidth / 2 + sirka / 2, bottom: 80, top: 80 };
    const vyska = el.offsetHeight;
    let left = r.right - sirka;
    left = Math.min(Math.max(OKRAJ, left), window.innerWidth - sirka - OKRAJ);
    let top = r.bottom + 6;
    if (top + vyska > window.innerHeight - OKRAJ) top = Math.max(OKRAJ, r.top - vyska - 6);
    setPozice({ top, left });
  }, [anchor, dole, sirka]);

  /* Panel zespodu: první ovládací prvek dostane fokus (klávesnice, odečítač). */
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("button, input, [tabindex]")?.focus({ preventScroll: true });
  }, []);

  return createPortal(
    <>
      <div role="presentation" className={`kl-spodek-pozadi${dole ? " kl-spodek-pozadi--ztmavit" : ""}`} onClick={onClose} />
      <div
        ref={ref}
        role="dialog"
        aria-modal={dole ? true : undefined}
        aria-label={ariaLabel}
        data-tour={dataTour}
        className={`kl-spodek${dole ? " kl-spodek--dole" : ""}`}
        style={dole ? undefined : { width: sirka, top: pozice?.top ?? 0, left: pozice?.left ?? 0, visibility: pozice ? "visible" : "hidden" }}
      >
        {dole && <div className="kl-spodek__uchyt" aria-hidden="true" />}
        {children}
      </div>
    </>,
    document.body,
  );
}
