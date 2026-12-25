import { useCallback, useEffect, useState } from "react";
import { Card, SettingRow, SettingRows, useSavedHint } from "../../components/ui";
import { nactiServiceConfig, mergeServiceConfig, subscribeServiceConfig } from "../../lib/serviceSettingsSync";
import { useConfigNacteno } from "./useConfigNacteno";
import { showToast } from "../../components/Toast";
import { KLIC_NAVRH_TERMINU, nastaveniNavrhuZConfigu } from "../../lib/navrhTerminu";
import { tr } from "../../i18n/preklad";

/**
 * Nastavení → Průběh zakázky → Návrh termínu (service_settings.config.navrh_terminu).
 *
 * Při příjmu se pod termínem dokončení ukáže „Obvykle hotovo do…“ podle
 * podobných zakázek (src/lib/navrhTerminu.ts). Výchozí = zapnuto; ukládá se
 * jen vypnutí (false). Ukládat smí admin a člen s oprávněním „Upravit
 * nastavení servisu“ (kontroluje i server v update_service_settings).
 */
export function NavrhTerminuSettingsSection({ activeServiceId, muzeMenit }: { activeServiceId: string | null; muzeMenit: boolean }) {
  const [zapnuto, setZapnuto] = useState(true);
  const [otevreniDny, setOtevreniDny] = useState(false);
  const { nacteno, oznacNacteno } = useConfigNacteno(activeServiceId);
  const hint = useSavedHint();
  const zamceno = !nacteno || !muzeMenit;

  useEffect(() => {
    if (!activeServiceId) return;
    let zruseno = false;
    const pouzij = (config: unknown) => {
      const n = nastaveniNavrhuZConfigu(config);
      setZapnuto(n.zapnuto);
      setOtevreniDny(n.kalendar.dny !== null);
    };
    nactiServiceConfig(activeServiceId).then((r) => {
      if (zruseno || r.stav === "chyba") return;
      pouzij(r.stav === "ok" ? r.config : undefined);
      oznacNacteno();
    });
    const unsubscribe = subscribeServiceConfig(activeServiceId, pouzij, "navrh-terminu-nastaveni");
    return () => { zruseno = true; unsubscribe(); };
  }, [activeServiceId, oznacNacteno]);

  const uloz = useCallback(async (dalsi: boolean) => {
    if (zamceno || !activeServiceId) return;
    setZapnuto(dalsi);
    try {
      const r = await mergeServiceConfig(activeServiceId, { [KLIC_NAVRH_TERMINU]: dalsi });
      if (r.error) throw new Error(r.error);
      window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
      hint.show();
    } catch (e) {
      console.error("[NavrhTerminu] uložení selhalo", e);
      setZapnuto(!dalsi);
      showToast(tr("Nastavení se nepodařilo uložit"), "error");
    }
  }, [activeServiceId, zamceno, hint]);

  return (
    <Card data-config-nacteno={nacteno ? "1" : "0"} data-sekce="navrh-terminu">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--space-2)", marginBottom: "var(--space-3)" }}>
        <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)" }}>{tr("Návrh termínu dokončení")}</div>
        {hint.node}
      </div>
      <SettingRows>
        <SettingRow
          clickable={!zamceno}
          label={tr("Navrhovat termín při příjmu")}
          description={`${tr("Pod „Předpokládaný termín dokončení“ se ukáže třeba „Obvykle hotovo do čt 11. 12. (medián 2 dny, 37 podobných zakázek)“ s tlačítkem Použít. Počítá se z dokončených zakázek se stejným typem zařízení a stejnou nebo podobnou opravou za posledních 6 měsíců, bez extrémů a storna; návrh se ukáže od 5 podobných zakázek. Sám nic nevyplní.")} ${otevreniDny ? tr("Počítá se v otevíracích dnech z nastavení online rezervací, bez státních svátků.") : tr("Počítá se v kalendářních dnech; když v online rezervacích nastavíte otevírací dny, víkendy a svátky se přeskočí.")}`}
          control={
            <input
              type="checkbox"
              aria-label={tr("Navrhovat termín při příjmu")}
              checked={zapnuto}
              disabled={zamceno}
              onChange={(e) => void uloz(e.target.checked)}
            />
          }
        />
      </SettingRows>
      {!muzeMenit && (
        <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginTop: "var(--space-2)" }}>
          {tr("Nastavení může měnit jen admin nebo člen s oprávněním upravovat nastavení servisu.")}
        </div>
      )}
    </Card>
  );
}
