import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Card, SettingRow, SettingRows, useSavedHint } from "../../components/ui";
import { nactiServiceConfig, mergeServiceConfig, subscribeServiceConfig } from "../../lib/serviceSettingsSync";
import { useConfigNacteno } from "./useConfigNacteno";
import { showToast } from "../../components/Toast";
import { useStatuses } from "../../state/StatusesStore";
import { TicketDniVeStavu } from "../../components/tickets/fields";
import {
  KLIC_DNI_VE_STAVU,
  MAX_DNI_VE_STAVU,
  VYPNUTO_DNI_VE_STAVU,
  jeHlidaniZapnute,
  normalizujDniVeStavu,
  pocetDni,
  serializujDniVeStavu,
  vychoziDniProNovyStav,
  type NastaveniDniVeStavu,
} from "../../lib/dniVeStavu";
import { tr } from "../../i18n/preklad";

/** Stejná hlavička karty jako v Settings.tsx (tam je jen lokální). */
function CardHeader({ title, description, right }: { title: ReactNode; description?: ReactNode; right?: ReactNode }) {
  return (
    <div style={{ marginBottom: "var(--space-3)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--space-2)" }}>
        <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)" }}>{title}</div>
        {right}
      </div>
      {description ? <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginTop: 2, lineHeight: 1.5 }}>{description}</div> : null}
    </div>
  );
}

/**
 * Nastavení → Průběh zakázky → Dlouho ve stavu (service_settings.config.dni_ve_stavu).
 *
 * Servis vybere stavy a u každého počet dní; zakázka, která je ve vybraném
 * stavu tolik dní nebo déle, má v seznamu i v detailu štítek „V tomto stavu N dní“
 * (src/lib/dniVeStavu.ts). Výchozí = žádný stav = vypnuto.
 * Ukládat smí admin a člen s oprávněním „Upravit nastavení servisu“
 * (kontroluje i server v update_service_settings).
 */
export function DniVeStavuSettingsSection({ activeServiceId, muzeMenit }: { activeServiceId: string | null; muzeMenit: boolean }) {
  const { statuses } = useStatuses();
  const [n, setN] = useState<NastaveniDniVeStavu>(VYPNUTO_DNI_VE_STAVU);
  const { nacteno, oznacNacteno } = useConfigNacteno(activeServiceId);
  const hint = useSavedHint();
  const zamceno = !nacteno || !muzeMenit;

  useEffect(() => {
    if (!activeServiceId) return;
    let zruseno = false;
    nactiServiceConfig(activeServiceId).then((r) => {
      if (zruseno || r.stav === "chyba") return;
      setN(normalizujDniVeStavu(r.stav === "ok" ? r.config[KLIC_DNI_VE_STAVU] : undefined));
      oznacNacteno();
    });
    const unsubscribe = subscribeServiceConfig(activeServiceId, (config) => {
      setN(normalizujDniVeStavu(config[KLIC_DNI_VE_STAVU]));
    }, "dni-ve-stavu-nastaveni");
    return () => { zruseno = true; unsubscribe(); };
  }, [activeServiceId, oznacNacteno]);

  const uloz = useCallback(async (dalsi: NastaveniDniVeStavu) => {
    if (zamceno || !activeServiceId) return;
    const pred = n;
    setN(dalsi);
    try {
      const r = await mergeServiceConfig(activeServiceId, { [KLIC_DNI_VE_STAVU]: serializujDniVeStavu(dalsi) });
      if (r.error) throw new Error(r.error);
      window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
      hint.show();
    } catch (e) {
      console.error("[DniVeStavu] uložení selhalo", e);
      setN(pred);
      showToast(tr("Nastavení se nepodařilo uložit"), "error");
    }
  }, [activeServiceId, zamceno, n, hint]);

  const prepniStav = (key: string, zapnout: boolean) => {
    const dniPodleStavu = { ...n.dniPodleStavu };
    if (zapnout) dniPodleStavu[key] = dniPodleStavu[key] ?? vychoziDniProNovyStav(n);
    else delete dniPodleStavu[key];
    void uloz({ dniPodleStavu });
  };

  const nastavDni = (key: string, dni: number) => {
    if (n.dniPodleStavu[key] === dni) return;
    void uloz({ dniPodleStavu: { ...n.dniPodleStavu, [key]: dni } });
  };

  const zapnuto = jeHlidaniZapnute(n);
  const vybrane = statuses.filter((s) => Object.prototype.hasOwnProperty.call(n.dniPodleStavu, s.key));
  const ukazka = vybrane[0];

  return (
    <Card data-config-nacteno={nacteno ? "1" : "0"} data-sekce="dni-ve-stavu">
      <CardHeader
        title={tr("Dlouho ve stavu")}
        description={tr("Zakázka, která je ve vybraném stavu zadaný počet dní nebo déle, dostane v seznamu zakázek i v detailu výrazný štítek. Hodí se třeba na „Dokončeno“, které někdo zapomněl přepnout na „Připraveno k vyzvednutí“. Počítá se od poslední změny stavu, jiné úpravy zakázky ho nenulují.")}
        right={hint.node}
      />
      {!muzeMenit && (
        <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginBottom: "var(--space-3)" }}>
          {tr("Nastavení může měnit jen admin nebo člen s oprávněním upravovat nastavení servisu.")}
        </div>
      )}
      <SettingRows>
        <SettingRow
          label={tr("Hlídané stavy")}
          description={zapnuto
            ? tr("Zapnuto: {vybrane}. U každého stavu zadejte, po kolika celých dnech (po 24 hodinách) se štítek ukáže.", { vybrane: vybrane.map((s) => `${s.label} ${pocetDni(n.dniPodleStavu[s.key])}`).join(", ") || tr("vybrané stavy") })
            : tr("Vypnuto. Zaškrtněte aspoň jeden stav a u něj zadejte počet dní.")}
          control={
            <div role="group" aria-label={tr("Hlídané stavy")} data-tour="settings-dni-ve-stavu-stavy" style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "stretch", minWidth: 280, maxWidth: 420 }}>
              {statuses.map((s) => {
                const vybrano = Object.prototype.hasOwnProperty.call(n.dniPodleStavu, s.key);
                const dni = n.dniPodleStavu[s.key];
                return (
                  <div key={s.key} data-stav={s.key} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, minHeight: 34 }}>
                    <label
                      style={{
                        display: "inline-flex", alignItems: "center", gap: 6, cursor: zamceno ? "default" : "pointer",
                        padding: "4px 10px", borderRadius: 999, fontSize: 13, fontWeight: 600,
                        border: `1px solid ${vybrano ? "var(--accent)" : "var(--border)"}`,
                        background: vybrano ? "color-mix(in srgb, var(--accent) 12%, transparent)" : "transparent",
                        opacity: zamceno ? 0.7 : 1,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={vybrano}
                        disabled={zamceno}
                        onChange={(e) => prepniStav(s.key, e.target.checked)}
                      />
                      {s.bg ? <span aria-hidden style={{ width: 10, height: 10, borderRadius: 999, background: s.bg, border: "1px solid var(--border)" }} /> : null}
                      {s.label}
                    </label>
                    {vybrano && (
                      <span data-tour="settings-dni-ve-stavu-dni" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <span style={{ color: "var(--muted)", fontSize: 13 }}>{tr("po")}</span>
                        <input
                          key={`${activeServiceId}-${s.key}-${dni}`}
                          type="number"
                          className="ui-input"
                          min={1}
                          max={MAX_DNI_VE_STAVU}
                          step={1}
                          defaultValue={dni}
                          disabled={zamceno}
                          aria-label={tr("Počet dní ve stavu {label}", { label: s.label })}
                          style={{ width: 72 }}
                          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                          onBlur={(e) => {
                            const cislo = Math.max(1, Math.min(MAX_DNI_VE_STAVU, Math.floor(Number(e.target.value) || 0)));
                            e.target.value = String(cislo);
                            nastavDni(s.key, cislo);
                          }}
                        />
                        <span style={{ color: "var(--muted)", fontSize: 13, minWidth: 26 }}>{tr("dnech")}</span>
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          }
        />
        {zapnuto && ukazka && (
          <SettingRow
            label={tr("Ukázka štítku")}
            description={tr("Takhle bude v seznamu vypadat zakázka, která je ve stavu „{label}“ {pocetDni}.", { label: ukazka.label, pocetDni: pocetDni(n.dniPodleStavu[ukazka.key]) })}
            control={<TicketDniVeStavu dni={n.dniPodleStavu[ukazka.key]} />}
          />
        )}
      </SettingRows>
    </Card>
  );
}
