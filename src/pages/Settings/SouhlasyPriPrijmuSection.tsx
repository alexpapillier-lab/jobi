import { useEffect, useState } from "react";
import { Card, SettingRow, SettingRows } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { loadServiceConfig, mergeServiceConfig } from "../../lib/serviceSettingsSync";
import { KLIC_PREDVYPLNENI, souhlasyPredvyplnit } from "../../lib/souhlasyPriPrijmu";

/**
 * Nastavení → Zakázky → Povinná pole: dříve udělené souhlasy se SMS při
 * příjmu (jen zobrazení, nic nového nezapisuje). Nastavení servisu (platí pro všechny zařízení a kolegy), jen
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
    showToast(dalsi ? "Dříve udělené souhlasy se u nové zakázky zobrazí." : "Dříve udělené souhlasy se už nepředvyplňují.", "success");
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
          label="Předvyplnit dříve udělené souhlasy zákazníka"
          description="U nové zakázky se podle telefonu zobrazí zaškrtnuté souhlasy, které zákazník tomuto servisu už dříve prokazatelně dal a neodvolal (odpověď STOP i odvolání v kartě zákazníka se respektují). Znovu se nezapisují. Nový zákazník má vše nezaškrtnuté a obsluha zaškrtne jen to, s čím výslovně souhlasí."
          control={<input type="checkbox" checked={zapnuto} disabled={ukladam} onChange={(e) => void zmen(e.target.checked)} />}
        />
      </SettingRows>
    </Card>
  );
}
