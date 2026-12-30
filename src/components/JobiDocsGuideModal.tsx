import { useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { tr, trD, trText } from "../i18n/preklad";

type JobiDocsGuideModalProps = {
  open: boolean;
  onClose: () => void;
};

const STEPS_JOBIDOCS = [
  trText("Vyberte výchozí tiskárnu pro tisk dokumentů."),
  trText("V části Značka nahrajte logo a razítko a zvolte vzhled a barvu dokumentů (Moderní, Strohý nebo Formulář)."),
  trText("V části Dokumenty upravte, co je na jednotlivých dokladech: údaje, texty a podpisy."),
];

const STEPS_JOBI = [
  trText("V Nastavení → JobiDocs a automatický tisk nastavte, které doklady se mají tisknout samy při vytvoření zakázky nebo změně stavu."),
];

export function JobiDocsGuideModal({ open, onClose }: JobiDocsGuideModalProps) {
  const handleClose = useCallback(() => {
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        handleClose();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, handleClose]);

  if (!open) return null;

  const overlay = (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.5)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 10000,
      }}
      onClick={handleClose}
    >
      <div
        style={{
          background: "var(--panel)",
          borderRadius: 16,
          padding: 24,
          maxWidth: 420,
          width: "90%",
          boxShadow: "0 25px 60px rgba(0,0,0,0.3)",
          border: "1px solid var(--border)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ fontWeight: 900, fontSize: 18, marginBottom: 8, color: "var(--text)" }}>
          {tr("Nastavení JobiDocs")}
        </div>
        <p style={{ fontSize: 14, color: "var(--muted)", marginBottom: 16, lineHeight: 1.45 }}>
          {tr("JobiDocs je připojen. Zde je přehled, co kde nastavit:")}
        </p>
        <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>
          {tr("V aplikaci JobiDocs:")}
        </div>
        <ul
          style={{
            margin: 0,
            paddingLeft: 20,
            fontSize: 14,
            color: "var(--text)",
            lineHeight: 1.6,
            marginBottom: 16,
          }}
        >
          {STEPS_JOBIDOCS.map((text, i) => (
            <li key={i} style={{ marginBottom: 4 }}>
              {trD(text)}
            </li>
          ))}
        </ul>
        <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>
          {tr("V jobi:")}
        </div>
        <ul
          style={{
            margin: 0,
            paddingLeft: 20,
            fontSize: 14,
            color: "var(--text)",
            lineHeight: 1.6,
            marginBottom: 24,
          }}
        >
          {STEPS_JOBI.map((text, i) => (
            <li key={i} style={{ marginBottom: 4 }}>
              {trD(text)}
            </li>
          ))}
        </ul>
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button
            type="button"
            onClick={handleClose}
            style={{
              padding: "10px 20px",
              borderRadius: 10,
              border: "none",
              background: "var(--accent)",
              color: "var(--accent-fg)",
              fontSize: 14,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            {tr("Rozumím")}
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(overlay, document.body);
}
