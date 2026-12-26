import { SLEVA_ROCNI_PCT } from "../lib/fakturyJobi";
import { tr } from "../i18n/preklad";

/**
 * Měsíčně / Ročně −15 % – volba způsobu fakturace předplatného (stejně jako
 * přepínač v ceníku na webu). Roční faktura je na 12 měsíců se slevou.
 */
export function PrepinacPlatby({ rocne, onChange, slevaPct = SLEVA_ROCNI_PCT }: {
  rocne: boolean;
  onChange: (rocne: boolean) => void;
  slevaPct?: number;
}) {
  const volba = (hodnota: boolean, text: string) => (
    <button
      type="button"
      aria-pressed={rocne === hodnota}
      onClick={() => onChange(hodnota)}
      style={{
        flex: 1, padding: "7px 10px", borderRadius: 9, border: "none", cursor: "pointer", fontFamily: "inherit",
        fontSize: 13, fontWeight: 700,
        background: rocne === hodnota ? "var(--panel)" : "transparent",
        color: rocne === hodnota ? "var(--text)" : "var(--muted)",
        boxShadow: rocne === hodnota ? "var(--shadow-soft)" : "none",
      }}
    >
      {text}
    </button>
  );
  return (
    <div role="group" aria-label={tr("Způsob platby")} style={{ display: "flex", gap: 4, padding: 3, borderRadius: 11, background: "var(--panel-2)", border: "1px solid var(--border)" }}>
      {volba(false, tr("Měsíčně"))}
      {volba(true, slevaPct > 0 ? tr("Ročně −{slevaPct} %", { slevaPct }) : tr("Ročně"))}
    </div>
  );
}
