import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Card, SettingRow, SettingRows, useSavedHint } from "../../components/ui";
import { nactiServiceConfig, mergeServiceConfig, subscribeServiceConfig } from "../../lib/serviceSettingsSync";
import { useConfigNacteno } from "./useConfigNacteno";
import { useBranches } from "../../context/BranchContext";
import { useStatuses } from "../../state/StatusesStore";
import { showToast } from "../../components/Toast";
import { klicTrasy, normalizujNastaveniZasilek, type NastaveniZasilek } from "../../lib/zasilky";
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
 * Nastavení → Firma → Přesuny mezi pobočkami: zapínací modul zásilek.
 *
 * Zapnutý modul (service_settings.config.zasilky) přidá stránku Zásilky,
 * kartu „Kde je zakázka“ v detailu a štítek místa v seznamu. Dává smysl jen
 * servisu s víc pobočkami – s jednou není kam posílat.
 */
export function ZasilkySettingsSection({ activeServiceId }: { activeServiceId: string | null }) {
  const [zapnuto, setZapnuto] = useState(false);
  const [volby, setVolby] = useState<NastaveniZasilek>(() => normalizujNastaveniZasilek(undefined));
  const { nacteno, oznacNacteno } = useConfigNacteno(activeServiceId);
  const { branches, isMulti } = useBranches();
  const { statuses } = useStatuses();
  const hint = useSavedHint();

  useEffect(() => {
    if (!activeServiceId) return;
    let zruseno = false;
    nactiServiceConfig(activeServiceId).then((r) => {
      if (zruseno || r.stav === "chyba") return;
      setZapnuto(r.stav === "ok" && r.config.zasilky === true);
      setVolby(normalizujNastaveniZasilek(r.stav === "ok" ? r.config : undefined));
      oznacNacteno();
    });
    const unsubscribe = subscribeServiceConfig(activeServiceId, (config) => {
      setZapnuto(config.zasilky === true);
      setVolby(normalizujNastaveniZasilek(config));
    }, "zasilky-nastaveni");
    return () => { zruseno = true; unsubscribe(); };
  }, [activeServiceId, oznacNacteno]);

  const ulozPatch = useCallback(async (patch: Record<string, unknown>) => {
    if (!nacteno || !activeServiceId) return;
    try {
      const r = await mergeServiceConfig(activeServiceId, patch);
      if (r.error) throw new Error(r.error);
      window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
      hint.show();
    } catch (e) {
      console.error("[Zasilky] uložení selhalo", e);
      showToast(tr("Nastavení se nepodařilo uložit"), "error");
    }
  }, [activeServiceId, nacteno, hint]);

  const ulozit = useCallback(async (hodnota: boolean) => {
    if (!nacteno || !activeServiceId) return;
    setZapnuto(hodnota);
    try {
      const r = await mergeServiceConfig(activeServiceId, { zasilky: hodnota });
      if (r.error) throw new Error(r.error);
      window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
      hint.show();
    } catch (e) {
      console.error("[Zasilky] uložení selhalo", e);
      showToast(tr("Nastavení se nepodařilo uložit"), "error");
    }
  }, [activeServiceId, nacteno, hint]);

  return (
    <Card data-config-nacteno={nacteno ? "1" : "0"}>
      <CardHeader
        title={tr("Přesuny mezi pobočkami")}
        description={tr("Zakázka se přijme na jedné pobočce, opraví na druhé a vydá zase na první. Místo stavů typu „Posláno do Prahy“ vede aplikace zvlášť, kde zařízení fyzicky je: zásilky (koncept → odesláno → převzato) s dopravcem a sledovacím číslem, karta „Kde je zakázka“ v detailu a štítek místa v seznamu. Člen omezený na pobočku vidí i zakázky, které k němu přijely.")}
        right={hint.node}
      />
      <SettingRows>
        <SettingRow
          clickable
          label={tr("Zásilky mezi pobočkami")}
          description={isMulti
            ? tr("Přidá stránku Zásilky do navigace. Pobočky: {branches}.", { branches: branches.map((b) => b.name).join(", ") })
            : tr("Servis má jednu pobočku – zásilky nemají kam jet. Pobočky přidáte v Nastavení → Firma → Pobočky.")}
          control={
            <input
              type="checkbox"
              checked={zapnuto}
              disabled={!nacteno || (!isMulti && !zapnuto)}
              aria-label={tr("Zapnout zásilky mezi pobočkami")}
              onChange={(e) => void ulozit(e.target.checked)}
            />
          }
        />
        {zapnuto && (
          <>
            <SettingRow
              clickable
              label={tr("Kroky přesunu v Postupu zakázky")}
              description={tr("V detailu se do postupu přidá „Odesláno do Prahy → Převzato v Praze → Zpět v Brně“, aby recepce viděla, kde zakázka vázne. Jen u zakázek, které někam jely.")}
              control={<input type="checkbox" checked={volby.postup} disabled={!nacteno} aria-label={tr("Kroky přesunu v postupu zakázky")} onChange={(e) => { setVolby({ ...volby, postup: e.target.checked }); void ulozPatch({ zasilky_postup: e.target.checked }); }} />}
            />
            <SettingRow
              clickable
              label={tr("Rychlý filtr „Přesuny“ v seznamu zakázek")}
              description={tr("Vedle Aktivní / Vše přibude záložka se zakázkami, které jsou na cestě nebo leží na jiné pobočce. Z Aktivních se skryjí; ve Vše zůstávají vidět (se štítkem, kde jsou).")}
              control={<input type="checkbox" checked={volby.filtr} disabled={!nacteno} aria-label={tr("Rychlý filtr Přesuny")} onChange={(e) => { setVolby({ ...volby, filtr: e.target.checked }); void ulozPatch({ zasilky_filtr: e.target.checked }); }} />}
            />
            <SettingRow
              label={tr("Ve kterých stavech může zakázka jet domů")}
              description={volby.stavyDomu
                ? tr("V konceptu zásilky nabídneme „můžou jet domů“ jen zakázky ve stavech: {statuses}. Zakázky v jiných stavech jdou do zásilky přidat ručně.", { statuses: statuses.filter((s) => volby.stavyDomu?.includes(s.key)).map((s) => s.label).join(", ") || tr("vybrané stavy") })
                : tr("Zatím nevybráno: nabízíme domů všechny zakázky z cizí pobočky bez ohledu na stav. Vyberte stavy, ve kterých je opravdu posíláte zpátky, třeba „K otestování“ nebo „Hotovo“.")}
              control={
                <div role="group" aria-label={tr("Stavy, ve kterých může zakázka jet domů")} data-tour="settings-zasilky-stavy-domu" style={{ display: "flex", flexWrap: "wrap", gap: 6, maxWidth: 420, justifyContent: "flex-end" }}>
                  {statuses.map((s) => {
                    const vybrano = !!volby.stavyDomu?.includes(s.key);
                    return (
                      <label
                        key={s.key}
                        data-stav={s.key}
                        style={{
                          display: "inline-flex", alignItems: "center", gap: 6, cursor: nacteno ? "pointer" : "default",
                          padding: "4px 10px", borderRadius: 999, fontSize: 13, fontWeight: 600,
                          border: `1px solid ${vybrano ? "var(--accent)" : "var(--border)"}`,
                          background: vybrano ? "color-mix(in srgb, var(--accent) 12%, transparent)" : "transparent",
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={vybrano}
                          disabled={!nacteno}
                          onChange={(e) => {
                            const nove = new Set(volby.stavyDomu ?? []);
                            if (e.target.checked) nove.add(s.key); else nove.delete(s.key);
                            /* Pořadí podle stavů servisu; prázdný výběr = nevybráno (všechny). */
                            const klice = statuses.map((x) => x.key).filter((k) => nove.has(k));
                            setVolby({ ...volby, stavyDomu: klice.length > 0 ? klice : null });
                            void ulozPatch({ zasilky_stavy_domu: klice.length > 0 ? klice : null });
                          }}
                        />
                        {s.bg ? <span aria-hidden style={{ width: 10, height: 10, borderRadius: 999, background: s.bg, border: "1px solid var(--border)" }} /> : null}
                        {s.label}
                      </label>
                    );
                  })}
                </div>
              }
            />
            {isMulti && (
              <SettingRow
                label={tr("Výchozí dopravce podle trasy")}
                description={tr("Platí, když máte zapnutou přepravu DPD i PPL. Vybraný dopravce se v novém konceptu předvybere, druhý zůstane v přepínači. Automaticky: z pobočky se svozem PPL jede PPL, odjinud DPD.")}
                control={
                  <div role="group" aria-label={tr("Výchozí dopravce podle trasy")} data-tour="settings-zasilky-dopravce-tras" style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 280 }}>
                    {branches.flatMap((odkud) => branches.filter((kam) => kam.id !== odkud.id).map((kam) => {
                      const klic = klicTrasy(odkud.id, kam.id);
                      return (
                        <label key={klic} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontSize: 13 }}>
                          <span>{odkud.name} → {kam.name}</span>
                          <select
                            className="ui-input"
                            style={{ width: 150 }}
                            disabled={!nacteno}
                            aria-label={tr("Výchozí dopravce {name} → {name2}", { name: odkud.name, name2: kam.name })}
                            value={volby.dopravceTras[klic] ?? ""}
                            onChange={(e) => {
                              const nove = { ...volby.dopravceTras };
                              if (e.target.value === "ppl" || e.target.value === "dpd") nove[klic] = e.target.value; else delete nove[klic];
                              setVolby({ ...volby, dopravceTras: nove });
                              void ulozPatch({ zasilky_dopravce_tras: nove });
                            }}
                          >
                            <option value="">{tr("Automaticky")}</option>
                            <option value="ppl">{tr("PPL")}</option>
                            <option value="dpd">{tr("DPD")}</option>
                          </select>
                        </label>
                      );
                    }))}
                  </div>
                }
              />
            )}
            <SettingRow
              label={tr("Upozornit, když zakázka leží jinde bez změny")}
              description={tr("Zakázka mimo svou pobočku, která se tolik dní neuložila (žádná změna stavu ani oprav), dostane v seznamu červený štítek a v detailu upozornění. 0 = vypnuto.")}
              control={
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <input
                    type="number"
                    className="ui-input"
                    min={0}
                    max={365}
                    step={1}
                    defaultValue={volby.upozorneniDni}
                    disabled={!nacteno}
                    aria-label={tr("Počet dní bez změny")}
                    style={{ width: 80 }}
                    onBlur={(e) => {
                      const n = Math.max(0, Math.min(365, Math.floor(Number(e.target.value) || 0)));
                      e.target.value = String(n);
                      if (n !== volby.upozorneniDni) { setVolby({ ...volby, upozorneniDni: n }); void ulozPatch({ zasilky_upozorneni_dni: n }); }
                    }}
                  />
                  <span style={{ color: "var(--muted)", fontSize: 13 }}>{tr("dní")}</span>
                </span>
              }
            />
            <SettingRow
              clickable
              label={tr("Zákaznický portál: „Zařízení je v opravně“")}
              description={tr("Když je zakázka mimo svou pobočku nebo na cestě, portál zákazníkovi řekne jen to, že zařízení je v opravně – bez názvu pobočky. Vyžaduje nasazenou edge funkci portal-ticket.")}
              control={<input type="checkbox" checked={volby.portal} disabled={!nacteno} aria-label={tr("Zákaznický portál: zařízení je v opravně")} onChange={(e) => { setVolby({ ...volby, portal: e.target.checked }); void ulozPatch({ zasilky_portal: e.target.checked }); }} />}
            />
          </>
        )}
      </SettingRows>
    </Card>
  );
}
