import { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { normalizeError } from "../utils/errorNormalizer";
import { tr } from "../i18n/preklad";

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => Promise<void> | void;
  /** Bez něj se „Zrušit“ neukáže (okno jen s informací). */
  onCancel?: () => void;
  /**
   * Escape a klik vedle dialogu. Bez něj volají onCancel. Potřeba tam, kde
   * „Zrušit“ něco zahazuje (např. „Zahodit“ komentář) – omylem stisknutý
   * Escape nesmí nic smazat.
   */
  onDismiss?: () => void;
  variant?: "default" | "danger";
};

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = tr("Potvrdit"),
  cancelLabel = tr("Zrušit"),
  onConfirm,
  onCancel,
  onDismiss,
  variant = "default",
}: ConfirmDialogProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setError(null);
      setPending(false);
    }
  }, [open]);

  const handleConfirm = useCallback(async () => {
    setPending(true);
    setError(null);
    try {
      await onConfirm();
    } catch (err) {
      const errorMessage = normalizeError(err);
      setError(errorMessage);
      setPending(false);
    }
  }, [onConfirm]);

  const handleCancel = useCallback(() => {
    if (onCancel) onCancel();
  }, [onCancel]);
  const handleDismiss = useCallback(() => {
    if (onDismiss) onDismiss();
    else handleCancel();
  }, [onDismiss, handleCancel]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        handleDismiss();
      } else if (e.key === "Enter") {
        // Fokus na tlačítku dialogu: Enter ať zmáčkne to, na kterém stojí.
        if (e.target instanceof HTMLButtonElement && panelRef.current?.contains(e.target)) return;
        e.preventDefault();
        // Držený Enter, kterým se dialog otevřel, ho nesmí hned potvrdit.
        if (e.repeat) return;
        if (!pending) handleConfirm();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, pending, handleDismiss, handleConfirm]);

  if (!open) return null;

  const overlay = (
    <div
      // Escape si dialog obstará sám – stránka pod ním (detail zakázky) ho nesmí zavřít.
      data-escape-vlastni
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.5)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 10000,
      }}
      onClick={handleDismiss}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{
          background: "var(--panel)",
          borderRadius: 16,
          padding: 24,
          maxWidth: 400,
          width: "90%",
          boxShadow: "0 25px 60px rgba(0,0,0,0.3)",
          border: "1px solid var(--border)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ fontWeight: 900, fontSize: 18, marginBottom: 12, color: "var(--text)" }}>
          {title}
        </div>
        <div style={{ fontSize: 14, color: "var(--muted)", marginBottom: 20, whiteSpace: "pre-line" }}>{message}</div>
        {error && (
          <div style={{ color: "rgba(239,68,68,0.9)", fontSize: 13, marginBottom: 16, padding: 12, background: "rgba(239,68,68,0.1)", borderRadius: 8 }}>
            {error}
          </div>
        )}
        <div style={{ display: "flex", gap: 12, justifyContent: "flex-end", flexWrap: "wrap" }}>
          {onCancel && (
          <button
            onClick={handleCancel}
            disabled={pending}
            style={{
              padding: "10px 20px",
              borderRadius: 10,
              border: "1px solid var(--border)",
              background: "var(--panel)",
              color: "var(--text)",
              fontSize: 14,
              fontWeight: 700,
              cursor: pending ? "not-allowed" : "pointer",
              opacity: pending ? 0.5 : 1,
            }}
          >
            {cancelLabel}
          </button>
          )}
          <button
            onClick={handleConfirm}
            disabled={pending}
            style={{
              padding: "10px 20px",
              borderRadius: 10,
              border: "none",
              background: variant === "danger" ? "var(--danger-strong)" : "var(--accent)",
              color: variant === "danger" ? "#fff" : "var(--accent-fg)",
              fontSize: 14,
              fontWeight: 900,
              cursor: pending ? "not-allowed" : "pointer",
              opacity: pending ? 0.5 : 1,
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            {pending && (
              <span style={{ width: 14, height: 14, border: "2px solid white", borderTopColor: "transparent", borderRadius: "50%", animation: "spin 0.6s linear infinite" }} />
            )}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(overlay, document.body);
}

