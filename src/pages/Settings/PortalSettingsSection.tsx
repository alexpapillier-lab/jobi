import { useCallback, useEffect, useState } from "react";
import { Card, Select, SettingRow, SettingRows, Switch, useSavedHint } from "../../components/ui";
import { nactiServiceConfig, mergeServiceConfig, subscribeServiceConfig } from "../../lib/serviceSettingsSync";
import { useConfigNacteno } from "./useConfigNacteno";
import { showToast } from "../../components/Toast";
import { useStatuses } from "../../state/StatusesStore";
import {
  KLIC_PORTAL_STAV,
  KROKY_PORTALU,
  NAZVY_KROKU,
  VOLBY_KROKU,
  VYPNUTO_PORTAL_STAV,
  normalizujPortalStav,
  volbaProStav,
  type NastaveniPortalStav,
  type VolbaKroku,
} from "../../../supabase/functions/_shared/portalStav";
import { tr, trD } from "../../i18n/preklad";

/**
 * Nastavení → Komunikace se zákazníkem → Zákaznický portál
 * (service_settings.config.portal_stav).
 *
 * Servis si zapne „Ukazovat zákazníkovi stav zakázky“ a každý svůj stav
 * přiřadí k jednomu z pěti srozumitelných kroků (Přijato → Diagnostika →
 * V opravě → Hotovo, k vyzvednutí → Předáno), k „Ukončeno bez opravy“, nebo
 * ho nechá skrytý. Zákazník v portálu vidí jen krok a datum, nikdy interní
 * název stavu (supabase/functions/_shared/portalStav.ts).
 *
 * Výchozí = vypnuto. Při zapnutí se uloží návrh přiřazení podle názvů
 * stavů, aby servis viděl přesně to, co uvidí zákazník. Ukládat smí admin
 * a člen s oprávněním „Upravit nastavení servisu“ (kontroluje i server).
 */
export function PortalSettingsSection({ activeServiceId, muzeMenit }: { activeServiceId: string | null; muzeMenit: boolean }) {
  const { statuses } = useStatuses();
  const [n, setN] = useState<NastaveniPortalStav>(VYPNUTO_PORTAL_STAV);
  const { nacteno, oznacNacteno } = useConfigNacteno(activeServiceId);
  const hint = useSavedHint();
  const zamceno = !nacteno || !muzeMenit;

  useEffect(() => {
    if (!activeServiceId) return;
    let zruseno = false;
    nactiServiceConfig(activeServiceId).then((r) => {
      if (zruseno || r.stav === "chyba") return;
      setN(normalizujPortalStav(r.stav === "ok" ? r.config[KLIC_PORTAL_STAV] : undefined));
      oznacNacteno();
    });
    const unsubscribe = subscribeServiceConfig(activeServiceId, (config) => {
      setN(normalizujPortalStav(config[KLIC_PORTAL_STAV]));
    }, "portal-stav-nastaveni");
    return () => { zruseno = true; unsubscribe(); };
  }, [activeServiceId, oznacNacteno]);

  const uloz = useCallback(async (dalsi: NastaveniPortalStav) => {
    if (zamceno || !activeServiceId) return;
    const pred = n;
    setN(dalsi);
    try {
      const r = await mergeServiceConfig(activeServiceId, { [KLIC_PORTAL_STAV]: dalsi });
      if (r.error) throw new Error(r.error);
      hint.show();
    } catch (e) {
      console.error("[PortalStav] uložení selhalo", e);
      setN(pred);
      showToast(tr("Nastavení se nepodařilo uložit"), "error");
    }
  }, [activeServiceId, zamceno, n, hint]);

  /** Přiřazení všech stavů, jak ho teď vidí servis (uložené volby + návrhy u ostatních). */
  const uplneKroky = (zaklad: NastaveniPortalStav): Record<string, VolbaKroku> => {
    const kroky: Record<string, VolbaKroku> = { ...zaklad.kroky };
    for (const s of statuses) kroky[s.key] = volbaProStav(zaklad, { key: s.key, label: s.label, is_final: s.isFinal });
    return kroky;
  };

  const prepni = (zapnout: boolean) => {
    // Návrh se při zapnutí uloží napevno: co servis vidí, to uvidí zákazník,
    // i kdyby se pravidla návrhu v budoucnu změnila.
    void uloz({ zapnuto: zapnout, kroky: zapnout ? uplneKroky(n) : n.kroky });
  };

  const nastavKrok = (key: string, volba: VolbaKroku) => {
    void uloz({ ...n, kroky: { ...uplneKroky(n), [key]: volba } });
  };

  const viditelne = statuses.filter((s) => volbaProStav(n, { key: s.key, label: s.label, is_final: s.isFinal }) !== "skryt");

  return (
    <Card data-config-nacteno={nacteno ? "1" : "0"} data-sekce="portal-stav">
      <div style={{ marginBottom: "var(--space-3)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--space-2)" }}>
          <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)" }}>{tr("Stav zakázky v portálu")}</div>
          {hint.node}
        </div>
        <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginTop: 2, lineHeight: 1.5 }}>
          {tr("Zákazník v odkazu na stav zakázky uvidí, jak daleko oprava je: Přijato → Diagnostika → V opravě → Hotovo, k vyzvednutí → Předáno. Vaše interní názvy stavů neuvidí. Stav, u kterého zvolíte „Nezobrazovat“, se zákazníkovi neukáže nijak.")}
        </div>
      </div>
      {!muzeMenit && (
        <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginBottom: "var(--space-3)" }}>
          {tr("Nastavení může měnit jen admin nebo člen s oprávněním upravovat nastavení servisu.")}
        </div>
      )}
      <SettingRows>
        <SettingRow
          label={tr("Ukazovat zákazníkovi stav zakázky")}
          description={n.zapnuto
            ? tr("Zapnuto. Zákazník uvidí krok u {viditelnych} z {vsech} stavů.", { viditelnych: viditelne.length, vsech: statuses.length })
            : tr("Vypnuto. Zákazník v portálu vidí zařízení, nabídku, cenu a fotky, ale ne stav zakázky.")}
          control={
            <Switch
              checked={n.zapnuto}
              disabled={zamceno}
              aria-label={tr("Ukazovat zákazníkovi stav zakázky")}
              data-tour="settings-portal-stav-zapnout"
              onChange={(e) => prepni(e.target.checked)}
            />
          }
        />
        {n.zapnuto && (
          <SettingRow
            label={tr("Co zákazník u stavu uvidí")}
            description={tr("U každého vašeho stavu vyberte krok, který se zákazníkovi ukáže. Hotová a předaná zakázka se ukazuje zeleně.")}
            control={
              <div role="group" aria-label={tr("Kroky pro zákazníka")} data-tour="settings-portal-stav-kroky" style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 280, maxWidth: 440 }}>
                {statuses.map((s) => {
                  const volba = volbaProStav(n, { key: s.key, label: s.label, is_final: s.isFinal });
                  const navrzeno = !Object.prototype.hasOwnProperty.call(n.kroky, s.key);
                  return (
                    <div key={s.key} data-stav={s.key} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, minHeight: 36 }}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600, minWidth: 0 }}>
                        {s.bg ? <span aria-hidden style={{ width: 10, height: 10, borderRadius: 999, background: s.bg, border: "1px solid var(--border)", flex: "none" }} /> : null}
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.label}</span>
                        {navrzeno && <span style={{ color: "var(--muted)", fontWeight: 400 }} title={tr("Nový stav – krok je navržený podle názvu.")}>{tr("(návrh)")}</span>}
                      </span>
                      <Select
                        value={volba}
                        disabled={zamceno}
                        aria-label={tr("Krok pro zákazníka u stavu {label}", { label: s.label })}
                        style={{ width: 210, flex: "none" }}
                        onChange={(e) => nastavKrok(s.key, e.target.value as VolbaKroku)}
                      >
                        {VOLBY_KROKU.map((v) => (
                          <option key={v} value={v}>
                            {(KROKY_PORTALU as readonly string[]).includes(v) ? `${KROKY_PORTALU.indexOf(v as (typeof KROKY_PORTALU)[number]) + 1}. ` : ""}{trD(NAZVY_KROKU[v])}
                          </option>
                        ))}
                      </Select>
                    </div>
                  );
                })}
              </div>
            }
          />
        )}
      </SettingRows>
    </Card>
  );
}
