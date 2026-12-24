import type { CSSProperties } from "react";
import { Button } from "../../components/ui";
import { tr } from "../../i18n/preklad";

type Pojmenovane = { id: string; name: string };

/**
 * Filtr produktů podle zařízení: Značka → Kategorie → Model v jednom řádku.
 *
 * Nahrazuje tři karty se seznamy, které zabíraly půl obrazovky nad
 * produkty. Kaskáda zůstává: kategorie jde vybrat až po značce, model až
 * po kategorii; změna výš maže výběr níž. Samotné značky, kategorie a
 * modely se spravují na stránce Zařízení.
 */
export function DeviceFilter({
  brands,
  categories,
  models,
  brandId,
  categoryId,
  modelId,
  onBrand,
  onCategory,
  onModel,
  onClear,
}: {
  brands: Pojmenovane[];
  categories: (Pojmenovane & { brandId: string })[];
  models: (Pojmenovane & { categoryId: string })[];
  brandId: string | null;
  categoryId: string | null;
  modelId: string | null;
  onBrand: (id: string | null) => void;
  onCategory: (id: string | null) => void;
  onModel: (id: string | null) => void;
  onClear: () => void;
}) {
  const kategorie = brandId ? categories.filter((c) => c.brandId === brandId) : [];
  const modely = categoryId ? models.filter((m) => m.categoryId === categoryId) : [];
  const aktivni = Boolean(brandId || categoryId || modelId);

  const select: CSSProperties = {
    width: "auto",
    minWidth: 140,
    maxWidth: 220,
    padding: "6px var(--space-3)",
    fontSize: "var(--text-sm)",
    fontWeight: 600,
  };

  return (
    <div
      style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap", minWidth: 0 }}
      title={tr("Značky, kategorie a modely se spravují na stránce Zařízení.")}
    >
      <span style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
        {tr("Zařízení")}
      </span>
      <select
        className="ui-input"
        aria-label={tr("Značka")}
        value={brandId ?? ""}
        onChange={(e) => onBrand(e.target.value || null)}
        style={select}
        disabled={brands.length === 0}
      >
        <option value="">{tr("Značka: vše")}</option>
        {brands.map((b) => (
          <option key={b.id} value={b.id}>{b.name}</option>
        ))}
      </select>
      <span aria-hidden="true" style={{ color: "var(--muted)" }}>·</span>
      <select
        className="ui-input"
        aria-label={tr("Kategorie zařízení")}
        value={categoryId ?? ""}
        onChange={(e) => onCategory(e.target.value || null)}
        style={select}
        disabled={!brandId || kategorie.length === 0}
        title={!brandId ? tr("Nejdřív vyberte značku") : undefined}
      >
        <option value="">{tr("Kategorie: vše")}</option>
        {kategorie.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>
      <span aria-hidden="true" style={{ color: "var(--muted)" }}>·</span>
      <select
        className="ui-input"
        aria-label={tr("Model")}
        value={modelId ?? ""}
        onChange={(e) => onModel(e.target.value || null)}
        style={select}
        disabled={!categoryId || modely.length === 0}
        title={!categoryId ? tr("Nejdřív vyberte kategorii") : undefined}
      >
        <option value="">{tr("Model: vše")}</option>
        {modely.map((m) => (
          <option key={m.id} value={m.id}>{m.name}</option>
        ))}
      </select>
      {aktivni && (
        <Button variant="ghost" size="sm" onClick={onClear}>
          {tr("Vymazat filtr")}
        </Button>
      )}
    </div>
  );
}
