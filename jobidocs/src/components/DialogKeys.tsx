import { useEffect, useRef } from "react";

/**
 * Klávesnice pro dialogy editoru. Vkládá se jako první potomek `.dlg`:
 *
 *  - Escape dialog zavře (a nedojde k editoru pod ním, který by na Escape
 *    zrušil výběr bloku),
 *  - po otevření dostane fokus první ovládací prvek dialogu (pokud ho už
 *    nemá pole s autoFocus), po zavření se fokus vrátí, kde byl.
 *
 * Bez `onClose` (dialog, který vyžaduje rozhodnutí) Escape nedělá nic.
 */
export function DialogKeys({ onClose }: { onClose?: () => void }) {
  const kotva = useRef<HTMLSpanElement>(null);
  const zavri = useRef(onClose);
  useEffect(() => {
    zavri.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const dialog = kotva.current?.parentElement ?? null;
    const predtim = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (dialog && !dialog.contains(document.activeElement)) {
      const prvni = dialog.querySelector<HTMLElement>("input, select, textarea, button, [tabindex]:not([tabindex='-1'])");
      prvni?.focus();
    }
    const naKlavesu = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (zavri.current) {
        e.preventDefault();
        zavri.current();
      }
    };
    document.addEventListener("keydown", naKlavesu, true);
    return () => {
      document.removeEventListener("keydown", naKlavesu, true);
      if (predtim && document.contains(predtim)) predtim.focus();
    };
  }, []);

  return <span ref={kotva} hidden />;
}
