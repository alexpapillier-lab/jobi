import { Button } from "../ui";
import type { ClenServisu } from "../../hooks/useClenoveServisu";
import { JMENO_SYSTEM, skrytyRootOwner } from "../../lib/rootOwner";
import { tr, trD } from "../../i18n/preklad";

/**
 * Karta „Technik“ v detailu zakázky: kdo zakázku dělá. Výběr ze členů
 * servisu a zkratka „Přidělit mně“ – u pultu se většinou přiděluje sám sobě.
 */
export function TechnikZakazky({ clenove, hodnota, jaId, onChange }: {
  clenove: ClenServisu[];
  hodnota: string | null | undefined;
  jaId: string | null;
  onChange: (userId: string | null) => void;
}) {
  const vybrany = hodnota ? clenove.find((c) => c.userId === hodnota) : undefined;
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <select
        aria-label={tr("Přidělený technik")}
        value={hodnota ?? ""}
        onChange={(e) => onChange(e.target.value || null)}
        style={{ minWidth: 180 }}
      >
        <option value="">{tr("— nepřidělena —")}</option>
        {clenove.map((c) => (
          <option key={c.userId} value={c.userId}>{c.jmeno}{c.userId === jaId ? tr(" (já)") : ""}</option>
        ))}
        {/* Technik, který už v servisu není, zůstane v historii vidět. */}
        {/* Majitel aplikace (neviditelný) se ostatním ukáže jako „Systém“. */}
        {hodnota && !vybrany && <option value={hodnota}>{skrytyRootOwner(hodnota, jaId) ? trD(JMENO_SYSTEM) : tr("Bývalý člen")}</option>}
      </select>
      {jaId && hodnota !== jaId && (
        <Button size="sm" variant="soft" onClick={() => onChange(jaId)}>{tr("Přidělit mně")}</Button>
      )}
      {hodnota && (
        <Button size="sm" variant="ghost" onClick={() => onChange(null)}>{tr("Odebrat")}</Button>
      )}
    </div>
  );
}
