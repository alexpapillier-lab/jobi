import { useEffect, useRef, useState } from "react";
import { CheckIcon, CopyIcon } from "./icons";
import { zkopirovat } from "../lib/schranka";
import { tr } from "../i18n/preklad";

/** Malé tlačítko „zkopírovat“ vedle údaje. Po zkopírování na chvíli ukáže fajfku. */
export function CopyButton({ value, label, size = 13 }: { value: string | null | undefined; label: string; size?: number }) {
  const [hotovo, setHotovo] = useState(false);
  const casovac = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (casovac.current) clearTimeout(casovac.current);
  }, []);

  const text = (value ?? "").trim();
  if (!text) return null;

  return (
    <button
      type="button"
      className="copy-btn"
      aria-label={hotovo ? tr("{co} – zkopírováno", { co: label }) : tr("Zkopírovat {co}", { co: label })}
      title={hotovo ? tr("Zkopírováno") : tr("Zkopírovat {co}", { co: label })}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={async (e) => {
        e.stopPropagation();
        if (!(await zkopirovat(text))) return;
        setHotovo(true);
        if (casovac.current) clearTimeout(casovac.current);
        casovac.current = setTimeout(() => setHotovo(false), 1500);
      }}
      style={{
        display: "inline-grid",
        placeItems: "center",
        flexShrink: 0,
        width: size + 11,
        height: size + 11,
        padding: 0,
        border: "none",
        borderRadius: 7,
        background: "transparent",
        color: hotovo ? "var(--accent-pismo, var(--accent))" : "var(--muted)",
        cursor: "pointer",
        verticalAlign: "middle",
      }}
    >
      {hotovo ? <CheckIcon size={size} /> : <CopyIcon size={size} />}
    </button>
  );
}
