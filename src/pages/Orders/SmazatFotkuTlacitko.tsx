import { tr } from "../../i18n/preklad";

/** Křížek v rohu fotky zakázky. Jen se zeptá, maže až potvrzený dotaz. */
export function SmazatFotkuTlacitko({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={tr("Smazat fotku")}
      title={tr("Smazat fotku")}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      style={{
        position: "absolute", top: 4, right: 4, width: 24, height: 24, borderRadius: "50%",
        background: "rgba(239, 68, 68, 0.9)", color: "white", border: "none", cursor: "pointer",
        display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, fontWeight: 700,
      }}
    >
      ×
    </button>
  );
}
