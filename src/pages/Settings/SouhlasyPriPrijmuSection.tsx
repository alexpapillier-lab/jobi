import { useEffect, useState } from "react";
import { Card, SettingRow, SettingRows } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { loadServiceConfig, mergeServiceConfig } from "../../lib/serviceSettingsSync";
import { KLIC_PREDVYPLNENI, souhlasyPredvyplnit } from "../../lib/souhlasyPriPrijmu";

/**
 * Nastavení → Zakázky → Povinná pole: předvyplněné souhlasy se SMS při
 * příjmu. Nastavení servisu (platí pro všechny zařízení a kolegy), jen
 * vlastník a správce. Výchozí stav vypnuto.
 */
export function SouhlasyPriPrijmuSection({ activeServiceId }: { activeServiceId: string | null }) {
  const [zapnuto, setZapnuto] = useState<boolean | null>(null);
  const [ukladam, setUkladam] = useState(false);

  useEffect(() => {
    if (!activeServiceId) return;
    let zruseno = false;
    void loadServiceConfig(activeServiceId).then((c) => { if (!zruseno) setZapnuto(souhlasyPredvyplnit(c)); });
    return () => { zruseno = true; };
  }, [activeServiceId]);

  if (!activeServiceId || zapnuto === null) return null;

  const zmen = async (dalsi: boolean) => {
    setUkladam(true);
    const { error } = await mergeServiceConfig(activeServiceId, { [KLIC_PREDVYPLNENI]: dalsi } as Record<string, unknown>);
    setUkladam(false);
    if (error) { showToast("Nastavení se nepodařilo uložit: " + error, "error"); return; }
    setZapnuto(dalsi);
    showToast(dalsi ? "Souhlasy se u nové zakázky předvyplní." : "Souhlasy se už nepředvyplňují.", "success");
  };

  return (
    <Card>
      <div style={{ marginBottom: "var(--space-3)" }}>
        <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)" }}>Souhlasy se SMS při příjmu</div>
        <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginTop: 2, lineHeight: 1.5 }}>Platí pro celý servis a všechny kolegy.</div>
      </div>
      <SettingRows>
        <SettingRow
          clickable
          label="Předvyplnit všechny souhlasy"
          description="U nové zakázky s telefonem se zaškrtnou souhlasy se servisními SMS, žádostí o hodnocení i obchodními sděleními. Obsluha odškrtne, s čím zákazník nesouhlasí. Odpověď STOP i odvolání v kartě zákazníka platí dál."
          control={<input type="checkbox" checked={zapnuto} disabled={ukladam} onChange={(e) => void zmen(e.target.checked)} />}
        />
      </SettingRows>
    </Card>
  );
}
