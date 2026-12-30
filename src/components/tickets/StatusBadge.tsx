import type { CSSProperties } from "react";
import { CheckIcon } from "../icons";
import { barvyStitkuStavu } from "../../lib/barvyStavu";
import "./statusBadge.css";

type StatusBadgeProps = {
  label: string;
  bg: string;
  /** Barva textu stavu z nastavení – použije se u světlé barvy, když má kontrast. */
  fg?: string | null;
  isFinal?: boolean;
  size?: "sm" | "md";
};

/**
 * Štítek stavu zakázky. Barvy počítá lib/barvyStavu.ts, aby byl štítek
 * čitelný i u pastelových barev (dřív světle žlutý text na světle žluté).
 * Text pro světlý / tmavý motiv řeší třída `.ui-stav-stitek` v ui.css.
 */
export function StatusBadge({ label, bg, fg, isFinal, size = "sm" }: StatusBadgeProps) {
  const isSmall = size === "sm";
  const b = barvyStitkuStavu(bg, fg);
  return (
    <span
      className="ui-stav-stitek"
      data-prusvitny={b.prusvitny || undefined}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        padding: isSmall ? "2px 8px" : "3px 10px",
        borderRadius: 999,
        background: b.background,
        ["--sb-fg" as string]: b.color,
        ["--sb-fg-dark" as string]: b.colorDark,
        fontSize: isSmall ? 11 : 12,
        fontWeight: 700,
        whiteSpace: "nowrap",
        border: `1px solid ${b.borderColor}`,
        lineHeight: 1.35,
        letterSpacing: "0.01em",
      } as CSSProperties}
    >
      {isFinal && <CheckIcon size={isSmall ? 9 : 11} />}
      {label}
    </span>
  );
}
