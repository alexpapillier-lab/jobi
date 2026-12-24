import { useCallback, useState } from "react";
import { Button } from "../ui/Button";
import { tr } from "../../i18n/preklad";

/**
 * Seskupení podle stavu: každá skupina vykreslí nejdřív KARET_VE_SKUPINE
 * karet, další přidá tlačítko. Všechny skupiny i jejich počty zůstávají
 * vidět – jen se nevykreslují tisíce karet najednou (10 000 zakázek v tomto
 * režimu = ~470 ms na každý úhoz do hledání a 63 MB paměti).
 */
export const KARET_VE_SKUPINE = 50;
const KARET_DALSICH = 100;

export function useLimitSkupin() {
  const [limity, setLimity] = useState<Record<string, number>>({});
  const limit = useCallback((klic: string) => limity[klic] ?? KARET_VE_SKUPINE, [limity]);
  const pridej = useCallback((klic: string) => setLimity((l) => ({ ...l, [klic]: (l[klic] ?? KARET_VE_SKUPINE) + KARET_DALSICH })), []);
  return { limit, pridej };
}

export function DalsiVeSkupine({ zobrazeno, celkem, onDalsi }: { zobrazeno: number; celkem: number; onDalsi: () => void }) {
  if (zobrazeno >= celkem) return null;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 8px", fontSize: 12, color: "var(--muted)" }}>
      <span>
        {tr("Zobrazeno {zobrazeno} z {celkem}", { zobrazeno, celkem })}
      </span>
      <Button size="sm" variant="soft" data-testid="skupina-dalsi" onClick={onDalsi}>
        {tr("Zobrazit další ({pocet})", { pocet: Math.min(KARET_DALSICH, celkem - zobrazeno) })}
      </Button>
    </div>
  );
}
