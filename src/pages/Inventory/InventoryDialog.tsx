import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Button } from "../../components/ui";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { XIcon } from "../../components/icons";
import { tr } from "../../i18n/preklad";

/**
 * Modální okno pro stránku Sklad (naskladnění, nový produkt).
 *
 * Vlastní místo ConfirmDialogu: ten má pevný text a dvě tlačítka, tady je
 * potřeba libovolný obsah s posuvníkem. Escape zavírá (posluchač je v
 * bublající fázi, takže vnořené pole může Escape zastavit přes
 * stopPropagation a jen zrušit vlastní úpravu). Po otevření dostane fokus
 * `initialFocusRef`, jinak samotný panel.
 */
export function InventoryDialog({
  open,
  title,
  subtitle,
  onClose,
  children,
  width = 640,
  initialFocusRef,
  rozepsano = false,
}: {
  open: boolean;
  title: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  width?: number;
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Neuložené změny: Esc, křížek i klik vedle okna se nejdřív zeptají. */
  rozepsano?: boolean;
}) {
  const [zahodit, setZahodit] = useState(false);
  const zavrit = () => (rozepsano ? setZahodit(true) : onClose());
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        // Nad tímhle oknem může být další (Nový dodavatel nad úpravou dílu) – Esc patří hornímu.
        const okna = document.querySelectorAll("[data-okno-skladu]");
        if (okna[okna.length - 1] !== panelRef.current) return;
        e.preventDefault();
        // Pole, která se ukládají při opuštění (detail objednávky), by se zavřením okna neuložila.
        if (panelRef.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
        if (rozepsano) setZahodit(true);
        else onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose, rozepsano]);

  useEffect(() => {
    if (!open) return;
    const el = initialFocusRef?.current ?? panelRef.current;
    const t = window.setTimeout(() => el?.focus(), 0);
    return () => window.clearTimeout(t);
  }, [open, initialFocusRef]);

  if (!open) return null;

  return createPortal(
    <>
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.5)",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        padding: "var(--space-6) var(--space-4)",
        zIndex: 9000,
        overflowY: "auto",
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) zavrit();
      }}
    >
      <div
        ref={panelRef}
        data-okno-skladu
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : undefined}
        tabIndex={-1}
        style={{
          background: "var(--panel)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius-lg)",
          boxShadow: "0 25px 60px rgba(0,0,0,0.3)",
          width: "100%",
          maxWidth: width,
          maxHeight: "calc(100vh / var(--ui-scale, 1) - 2 * var(--space-6))",
          display: "flex",
          flexDirection: "column",
          outline: "none",
          color: "var(--text)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: "var(--space-3)",
            padding: "var(--space-4) var(--space-5)",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 950, fontSize: "var(--text-lg)", color: "var(--text)" }}>{title}</div>
            {subtitle && (
              <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginTop: "var(--space-1)" }}>{subtitle}</div>
            )}
          </div>
          <Button variant="ghost" size="sm" iconOnly aria-label={tr("Zavřít")} icon={<XIcon size={16} />} onClick={zavrit} />
        </div>
        <div style={{ padding: "var(--space-5)", overflowY: "auto", minHeight: 0 }}>{children}</div>
      </div>
    </div>
    <ConfirmDialog
      open={zahodit}
      title={tr("Zahodit rozepsané změny?")}
      message={tr("Změny nejsou uložené. Když okno zavřete, přijdete o ně.")}
      confirmLabel={tr("Zahodit")}
      cancelLabel={tr("Zpět k úpravám")}
      variant="danger"
      onConfirm={() => { setZahodit(false); onClose(); }}
      onCancel={() => setZahodit(false)}
    />
    </>,
    document.body,
  );
}
