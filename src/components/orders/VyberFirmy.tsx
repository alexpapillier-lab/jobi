import type { Firma } from "../../lib/firmy";

/**
 * Výběr firmy (IČO) zakázky nebo reklamace. Ukáže se jen servisu, který má
 * v Nastavení → Firmy aspoň jednu další firmu. Prázdná hodnota = hlavní firma.
 * Archivovaná firma se nabízí jen tam, kde už je vybraná.
 */
export function VyberFirmy({ firmy, hodnota, nazevHlavni, onZmena, ariaLabel, jakoStitek = false, disabled = false }: {
  firmy: Firma[];
  hodnota: string | null | undefined;
  nazevHlavni: string;
  onZmena: (firmaId: string | null) => void;
  ariaLabel: string;
  /** Malý štítek v hlavičce detailu místo běžného pole. */
  jakoStitek?: boolean;
  disabled?: boolean;
}) {
  const nabidka = firmy.filter((f) => !f.archivovana || f.id === hodnota);
  if (nabidka.length === 0) return null;
  const neznama = hodnota && !nabidka.some((f) => f.id === hodnota);
  const styl: React.CSSProperties = jakoStitek
    ? { width: "auto", maxWidth: 220, padding: "2px 8px", borderRadius: 999, border: "1px solid var(--border)", background: "var(--panel-2)", color: "var(--muted)", fontSize: 11, fontWeight: 600, cursor: disabled ? "default" : "pointer", fontFamily: "inherit" }
    : { width: "auto", maxWidth: 220, padding: "6px 10px", fontSize: 12, fontWeight: 600 };
  return (
    <select
      className={jakoStitek ? undefined : "ui-input"}
      aria-label={ariaLabel}
      title="Firma (IČO), na kterou vyjdou doklady zakázky"
      data-testid="vyber-firmy"
      value={hodnota ?? ""}
      disabled={disabled}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => onZmena(e.target.value || null)}
      style={styl}
    >
      <option value="">{nazevHlavni || "Hlavní firma"}</option>
      {nabidka.map((f) => (
        <option key={f.id} value={f.id}>{f.nazev}{f.archivovana ? " (archivovaná)" : ""}</option>
      ))}
      {neznama && <option value={hodnota!}>Neznámá firma</option>}
    </select>
  );
}
