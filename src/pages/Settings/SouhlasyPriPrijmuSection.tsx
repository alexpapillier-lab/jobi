import { useEffect, useState } from "react";
import { Card, SettingRow, SettingRows } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { NastaveniNenacteno } from "./components/NastaveniNenacteno";
import { mergeServiceConfig, nactiServiceConfig } from "../../lib/serviceSettingsSync";
import { KLIC_PREDVYPLNENI, KLIC_RECENZE_PREDEM, KLIC_SERVISNI_PREDEM, recenzePredemZaskrtnout, servisniPredemZaskrtnout, souhlasyPredvyplnit } from "../../lib/souhlasyPriPrijmu";
import { tr } from "../../i18n/preklad";

/**
 * Nastavení → Průběh zakázky → Povinná pole a souhlasy: souhlasy se SMS při příjmu.
 *  - předem zaškrtnout servisní SMS a žádost o hodnocení (jako možnost
 *    odmítnout; marketing nikdy, viz predemZaskrtnuteDruhy),
 *  - dříve udělené souhlasy (jen zobrazení, nic nového nezapisuje).
 * Nastavení servisu (platí pro všechna zařízení a kolegy), jen vlastník a
 * správce. Výchozí stav všech vypnuto.
 */
export function SouhlasyPriPrijmuSection({ activeServiceId }: { activeServiceId: string | null }) {
  const [zapnuto, setZapnuto] = useState<boolean | null>(null);
  const [servisniPredem, setServisniPredem] = useState<boolean | null>(null);
  const [recenzePredem, setRecenzePredem] = useState<boolean | null>(null);
  const [ukladam, setUkladam] = useState(false);
  const [nenacteno, setNenacteno] = useState(false);
  const [pokus, setPokus] = useState(0);

  useEffect(() => {
    if (!activeServiceId) return;
    let zruseno = false;
    void nactiServiceConfig(activeServiceId).then((r) => {
      if (zruseno) return;
      setNenacteno(r.stav === "chyba");
      if (r.stav === "chyba") return;
      const c = r.stav === "ok" ? r.config : null;
      setZapnuto(souhlasyPredvyplnit(c));
      setServisniPredem(servisniPredemZaskrtnout(c));
      setRecenzePredem(recenzePredemZaskrtnout(c));
    });
    return () => { zruseno = true; };
  }, [activeServiceId, pokus]);

  if (nenacteno) return <NastaveniNenacteno co={tr("Souhlasy při příjmu")} onZnovu={() => setPokus((p) => p + 1)} />;
  if (!activeServiceId || zapnuto === null || servisniPredem === null || recenzePredem === null) return null;

  const zmenRecenze = async (dalsi: boolean) => {
    setUkladam(true);
    const { error } = await mergeServiceConfig(activeServiceId, { [KLIC_RECENZE_PREDEM]: dalsi } as Record<string, unknown>);
    setUkladam(false);
    if (error) { showToast(tr("Nastavení se nepodařilo uložit: ") + error, "error"); return; }
    setRecenzePredem(dalsi);
    showToast(dalsi ? tr("Žádost o hodnocení bude u nové zakázky předem zaškrtnutá.") : tr("Žádost o hodnocení se už předem nezaškrtává."), "success");
  };

  const zmenServisni = async (dalsi: boolean) => {
    setUkladam(true);
    const { error } = await mergeServiceConfig(activeServiceId, { [KLIC_SERVISNI_PREDEM]: dalsi } as Record<string, unknown>);
    setUkladam(false);
    if (error) { showToast(tr("Nastavení se nepodařilo uložit: ") + error, "error"); return; }
    setServisniPredem(dalsi);
    showToast(dalsi ? tr("Souhlas se servisními SMS bude u nové zakázky předem zaškrtnutý.") : tr("Souhlas se servisními SMS se už předem nezaškrtává."), "success");
  };

  const zmen = async (dalsi: boolean) => {
    setUkladam(true);
    const { error } = await mergeServiceConfig(activeServiceId, { [KLIC_PREDVYPLNENI]: dalsi } as Record<string, unknown>);
    setUkladam(false);
    if (error) { showToast(tr("Nastavení se nepodařilo uložit: ") + error, "error"); return; }
    setZapnuto(dalsi);
    showToast(dalsi ? tr("Dříve udělené souhlasy se u nové zakázky zobrazí.") : tr("Dříve udělené souhlasy se už nepředvyplňují."), "success");
  };

  return (
    <Card>
      <div style={{ marginBottom: "var(--space-3)" }}>
        <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)" }}>{tr("Souhlasy se SMS při příjmu")}</div>
        <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginTop: 2, lineHeight: 1.5 }}>{tr("Platí pro celý servis a všechny kolegy.")}</div>
      </div>
      <SettingRows>
        <SettingRow
          clickable
          label={tr("Při příjmu předem zaškrtnout souhlas se servisními SMS")}
          description={tr("U nové zakázky bude po zadání telefonu zaškrtnutý souhlas se servisními SMS (stav opravy, vyzvednutí). Obsluha ho může odškrtnout – pak se neuloží.")}
          control={<input type="checkbox" aria-label={tr("Při příjmu předem zaškrtnout souhlas se servisními SMS")} checked={servisniPredem} disabled={ukladam} onChange={(e) => void zmenServisni(e.target.checked)} />}
        />
        <SettingRow
          clickable
          label={tr("Při příjmu předem zaškrtnout žádost o hodnocení")}
          description={tr("U nové zakázky bude zaškrtnutá jednorázová SMS se žádostí o hodnocení. Obsluha zákazníkovi řekne, že ji může odmítnout, a když odmítne, odškrtne ji. Do evidence se zapíše jako „neodmítl“ (výjimka pro stávající zákazníky), ne jako souhlas. Doporučujeme v automatizaci Žádost o recenzi zapnout „Každému zákazníkovi jen jednou“. Marketingové SMS se předem nezaškrtávají nikdy.")}
          control={<input type="checkbox" aria-label={tr("Při příjmu předem zaškrtnout žádost o hodnocení")} checked={recenzePredem} disabled={ukladam} onChange={(e) => void zmenRecenze(e.target.checked)} />}
        />
        <SettingRow
          clickable
          label={tr("Předvyplnit dříve udělené souhlasy zákazníka")}
          description={tr("U nové zakázky se podle telefonu zobrazí zaškrtnuté souhlasy, které zákazník tomuto servisu už dříve prokazatelně dal a neodvolal (odpověď STOP i odvolání v kartě zákazníka se respektují). Znovu se nezapisují. Nový zákazník má vše nezaškrtnuté a obsluha zaškrtne jen to, s čím výslovně souhlasí.")}
          control={<input type="checkbox" checked={zapnuto} disabled={ukladam} onChange={(e) => void zmen(e.target.checked)} />}
        />
      </SettingRows>
    </Card>
  );
}
