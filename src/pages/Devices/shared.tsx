import type { ReactNode } from "react";
import { Button } from "../../components/ui";
import { tr } from "../../i18n/preklad";
import { kcText } from "../../i18n/format";

/**
 * Drobnosti sdílené stromem zařízení a panelem oprav.
 */

export function formatKc(n: number) {
  // „1 999,90 Kč“, ne „1 999,9 Kč“; celé částky zůstávají bez haléřů.
  return kcText(n, Number.isInteger(n) ? undefined : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** 45 → „45 min“, 90 → „1 h 30 min“, 120 → „2 h“. */
export function formatMinutes(min: number) {
  if (!min || min < 60) return `${min || 0} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** Ikonové tlačítko akce – ghost, malé, jen s ikonou. */
export function IconButton({
  label,
  icon,
  onClick,
  danger = false,
  disabled = false,
  className,
}: {
  label: string;
  icon: ReactNode;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  danger?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      iconOnly
      icon={icon}
      aria-label={label}
      title={label}
      disabled={disabled}
      className={className}
      onClick={(e) => {
        e.stopPropagation();
        onClick(e);
      }}
      style={danger ? { color: "var(--danger-text)" } : undefined}
    />
  );
}

/**
 * Štítek „v API“ / „mimo API“ s přepnutím.
 *
 * Text, ne ikona: „jde tahle položka na web?“ nevystihne žádný piktogram.
 */
export function ApiPill({
  hidden,
  onToggle,
  cascade = false,
  size = "sm",
  zdedeno = null,
}: {
  hidden: boolean;
  onToggle: () => void;
  /** Skrytí se dědí dolů (značka schová i kategorie a modely). */
  cascade?: boolean;
  size?: "sm" | "md";
  /**
   * Vlastní přepínač je zapnutý, ale položka se stejně neposílá – něco nad
   * ní (nebo u opravy všechny její modely) je skryté. Text je důvod do
   * titulku. Štítek pak vypadá jako „mimo API“, jen s přerušovaným rámem,
   * ať uživatel nehledá položku v odpovědi zbytečně.
   */
  zdedeno?: string | null;
}) {
  const zdedene = !hidden && !!zdedeno;
  const title = hidden
    ? cascade
      ? tr("Neposílá se do veřejného ceníku, včetně všeho pod tím. Kliknutím zařadíte.")
      : tr("Neposílá se do veřejného ceníku. Kliknutím zařadíte.")
    : zdedene
      ? tr("Neposílá se do veřejného ceníku – {duvod}. Vlastní štítek je zapnutý; kliknutím ho vypnete.", { duvod: zdedeno ?? "" })
      : cascade
        ? tr("Ve veřejném ceníku. Kliknutím vyřadíte i všechno pod tím.")
        : tr("Ve veřejném ceníku. Kliknutím vyřadíte.");
  const jakoSkryte = hidden || zdedene;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      title={title}
      aria-pressed={!hidden}
      data-zdedeno={zdedene ? "1" : undefined}
      style={{
        flexShrink: 0,
        border: `1px ${zdedene ? "dashed" : "solid"} ${jakoSkryte ? "var(--warning)" : "var(--border)"}`,
        background: hidden ? "var(--warning-soft)" : "var(--panel-2)",
        borderRadius: "var(--radius-pill)",
        padding: size === "md" ? "3px var(--space-2)" : "1px var(--space-2)",
        fontSize: size === "md" ? "var(--text-sm)" : "var(--text-xs)",
        fontWeight: 700,
        lineHeight: 1.5,
        cursor: "pointer",
        fontFamily: "inherit",
        color: jakoSkryte ? "var(--warning-text)" : "var(--muted)",
        whiteSpace: "nowrap",
      }}
    >
      {jakoSkryte ? tr("mimo API") : tr("v API")}
    </button>
  );
}
