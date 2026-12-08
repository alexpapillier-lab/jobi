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
  type NastaveniDniVeStavu,
} from "../../lib/dniVeStavu";

/** Počet dní, který se nabídne, když servis vybere první stav. */
const VYCHOZI_DNI = 3;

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
 * Nastavení → Zakázky → Dlouho ve stavu (service_settings.config.dni_ve_stavu).
 *
 * Servis vybere stavy a počet dní; zakázka, která je v některém z nich tolik
 * dní nebo déle, má v seznamu i v detailu štítek „V tomto stavu N dní“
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
      const r = await mergeServiceConfig(activeServiceId, { [KLIC_DNI_VE_STAVU]: dalsi });
      if (r.error) throw new Error(r.error);
      window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
      hint.show();
    } catch (e) {
      console.error("[DniVeStavu] uložení selhalo", e);
      setN(pred);
      showToast("Nastavení se nepodařilo uložit", "error");
    }
  }, [activeServiceId, zamceno, n, hint]);

  const prepniStav = (key: string, zapnout: boolean) => {
    const stavy = zapnout ? [...n.stavy.filter((s) => s !== key), key] : n.stavy.filter((s) => s !== key);
    // První vybraný stav bez počtu dní by nic neudělal – nabídne se výchozí.
    void uloz({ stavy, dni: zapnout && n.dni <= 0 ? VYCHOZI_DNI : n.dni });
  };

  const zapnuto = jeHlidaniZapnute(n);
  const vybraneNazvy = statuses.filter((s) => n.stavy.includes(s.key)).map((s) => s.label);

  return (
    <Card data-config-nacteno={nacteno ? "1" : "0"} data-sekce="dni-ve-stavu">
      <CardHeader
        title="Dlouho ve stavu"
        description="Zakázka, která je ve vybraném stavu zadaný počet dní nebo déle, dostane v seznamu zakázek i v detailu výrazný štítek. Hodí se třeba na „Dokončeno“, které někdo zapomněl přepnout na „Připraveno k vyzvednutí“. Počítá se od poslední změny stavu, jiné úpravy zakázky ho nenulují."
        right={hint.node}
      />
      {!muzeMenit && (
        <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginBottom: "var(--space-3)" }}>
          Nastavení může měnit jen admin nebo člen s oprávněním upravovat nastavení servisu.
        </div>
      )}
      <SettingRows>
        <SettingRow
          label="Hlídané stavy"
          description={zapnuto
            ? `Zapnuto: ${vybraneNazvy.join(", ") || "vybrané stavy"}.`
            : "Vypnuto. Zaškrtněte aspoň jeden stav."}
          control={
            <div role="group" aria-label="Hlídané stavy" data-tour="settings-dni-ve-stavu-stavy" style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "flex-end", maxWidth: 520 }}>
              {statuses.map((s) => {
                const vybrano = n.stavy.includes(s.key);
                return (
                  <label
                    key={s.key}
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
                );
              })}
            </div>
          }
        />
        <SettingRow
          label="Po kolika dnech upozornit"
          description="Štítek se ukáže, když je zakázka ve stavu tolik celých dní (po 24 hodinách) nebo déle."
          control={
            <span data-tour="settings-dni-ve-stavu-dni" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <input
                key={`${activeServiceId}-${n.dni}`}
                type="number"
                className="ui-input"
                min={1}
                max={MAX_DNI_VE_STAVU}
                step={1}
                defaultValue={n.dni > 0 ? n.dni : VYCHOZI_DNI}
                disabled={zamceno}
                aria-label="Počet dní ve stavu"
                style={{ width: 80 }}
                onBlur={(e) => {
                  const cislo = Math.max(1, Math.min(MAX_DNI_VE_STAVU, Math.floor(Number(e.target.value) || 0)));
                  e.target.value = String(cislo);
                  if (cislo !== n.dni) void uloz({ ...n, dni: cislo });
                }}
              />
              <span style={{ color: "var(--muted)", fontSize: 13 }}>dní</span>
            </span>
          }
        />
        {zapnuto && (
          <SettingRow
            label="Ukázka štítku"
            description={`Takhle bude v seznamu vypadat zakázka, která je ve stavu ${vybraneNazvy[0] ? `„${vybraneNazvy[0]}“` : "z výběru"} ${pocetDni(n.dni)}.`}
            control={<TicketDniVeStavu dni={n.dni} />}
          />
        )}
      </SettingRows>
    </Card>
  );
}
