import { useCallback, useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Card, Button } from "../../components/ui";
import { nactiServiceConfig, mergeServiceConfig, subscribeServiceConfig } from "../../lib/serviceSettingsSync";
import { useConfigNacteno } from "./useConfigNacteno";
import { VYCHOZI_SABLONY, normalizujSablony, type SablonaKontroly } from "../../lib/kontrolniSeznamy";
import { showToast } from "../../components/Toast";
import { tr, trN } from "../../i18n/preklad";

/**
 * Nastavení → Průběh zakázky → Kontrola po opravě: šablony kontrolních seznamů.
 *
 * Každá šablona má název, klíčová slova (podle nich se vybere ke zařízení)
 * a položky po řádcích. Ukládá se do service_settings.config.kontrolniSeznamy
 * – sdílené pro celý servis, v reálném čase.
 */
export function KontrolniSeznamySettingsSection({ activeServiceId }: { activeServiceId: string | null }) {
  const [sablony, setSablony] = useState<SablonaKontroly[]>(VYCHOZI_SABLONY);
  const [rozbalena, setRozbalena] = useState<string | null>(null);
  /* Mazání a obnovení výchozích se ptá: šablony jsou společné pro celý servis. */
  const [potvrdit, setPotvrdit] = useState<{ smazat: SablonaKontroly } | "vychozi" | null>(null);
  const { nacteno, oznacNacteno } = useConfigNacteno(activeServiceId);
  const [chybaNacteni, setChybaNacteni] = useState(false);

  useEffect(() => {
    if (!activeServiceId) return;
    let zruseno = false;
    nactiServiceConfig(activeServiceId).then((r) => {
      if (zruseno) return;
      if (r.stav === "chyba") {
        // Bez jistoty, co je v databázi, se nesmí ukládat – uložil by se
        // prázdný výchozí seznam přes ten skutečný.
        setChybaNacteni(true);
        return;
      }
      setChybaNacteni(false);
      setSablony(normalizujSablony(r.stav === "ok" ? (r.config as any)?.kontrolniSeznamy : undefined));
      oznacNacteno();
    });
    const unsubscribe = subscribeServiceConfig(activeServiceId, (config) => {
      setSablony(normalizujSablony(config.kontrolniSeznamy));
    });
    return () => { zruseno = true; unsubscribe(); };
  }, [activeServiceId, oznacNacteno]);

  const ulozit = useCallback(async (next: SablonaKontroly[]) => {
    // Viz useConfigNacteno: uložení před načtením by přepsalo šablony servisu.
    if (!nacteno) return;
    setSablony(next);
    if (!activeServiceId) return;
    try {
      const r = await mergeServiceConfig(activeServiceId, { kontrolniSeznamy: next });
      if (r.error) throw new Error(r.error);
    } catch (err) {
      console.error("[KontrolniSeznamy] uložení selhalo", err);
      showToast(tr("Šablony se nepodařilo uložit"), "error");
    }
  }, [activeServiceId, nacteno]);

  const uprav = (id: string, zmena: Partial<SablonaKontroly>) => {
    void ulozit(sablony.map((s) => (s.id === id ? { ...s, ...zmena } : s)));
  };

  const pridat = () => {
    const id = `s_${Date.now().toString(36)}`;
    // bez-prekladu: ukládá se servisu a tiskne do protokolu, který je česky
    void ulozit([...sablony, { id, nazev: "Nová šablona", klicovaSlova: [], polozky: ["Základní funkce zařízení"] }]);
    setRozbalena(id);
  };

  const input: React.CSSProperties = { width: "100%" };

  return (
    <Card>
      {chybaNacteni && (
        <div style={{ marginBottom: 12, padding: 10, borderRadius: 8, border: "1px solid var(--danger, #dc2626)", color: "var(--danger-text, #dc2626)", fontSize: 13 }}>
          {tr("Šablony se nepodařilo načíst. Dokud se nenačtou, nejde je měnit – jinak by se uložily prázdné.")}
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 12 }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 15 }}>{tr("Kontrola po opravě")}</div>
          <div style={{ color: "var(--muted)", fontSize: 13, marginTop: 4 }}>
            {tr("Co technik ověří před předáním. Šablona se v zakázce vybere podle názvu zařízení (klíčová slova); šablona bez klíčových slov je obecná záloha. Výsledek jde do protokolu.")}
          </div>
        </div>
        <Button data-tour="settings-kontrola-nova" size="sm" variant="soft" onClick={pridat}>{tr("+ Šablona")}</Button>
      </div>
      <div style={{ display: "grid", gap: 10 }}>
        {sablony.map((s, i) => {
          const otevrena = rozbalena === s.id;
          return (
            <div key={s.id} style={{ border: "1px solid var(--border)", borderRadius: 12, padding: 12, display: "grid", gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  data-tour={i === 0 ? "settings-kontrola-prvni" : undefined}
                  onClick={() => setRozbalena(otevrena ? null : s.id)}
                  aria-expanded={otevrena}
                  className="ui-dotyk"
                  style={{ background: "transparent", border: "none", color: "var(--text)", fontWeight: 700, fontSize: 14, cursor: "pointer", padding: 0, textAlign: "left" }}
                >
                  {otevrena ? "▾" : "▸"} {s.nazev} <span style={{ color: "var(--muted)", fontWeight: 500 }}>· {trN(s.polozky.length, "{n} položka", "{n} položky", "{n} položek")}{s.klicovaSlova.length === 0 ? tr(" · obecná") : ""}</span>
                </button>
                <Button size="sm" variant="ghost" onClick={() => setPotvrdit({ smazat: s })} disabled={sablony.length <= 1}>
                  {tr("Smazat")}
                </Button>
              </div>
              {otevrena && (
                <div data-tour="settings-kontrola-editor" style={{ display: "grid", gap: 8 }}>
                  <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" }}>
                    {tr("Název")}
                    <input className="ui-input ui-input--sm" type="text" key={s.nazev} defaultValue={s.nazev} onBlur={(e) => { const nazev = e.target.value.trim(); if (!nazev) { e.target.value = s.nazev; return; } if (nazev !== s.nazev) uprav(s.id, { nazev }); }} style={input} />
                  </label>
                  <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" }}>
                    {tr("Klíčová slova v názvu zařízení (oddělená čárkou)")}
                    <input className="ui-input ui-input--sm"
                      type="text"
                      defaultValue={s.klicovaSlova.join(", ")}
                      onBlur={(e) => uprav(s.id, { klicovaSlova: e.target.value.split(",").map((k) => k.trim().toLowerCase()).filter(Boolean) })}
                      placeholder={tr("např. iphone, samsung, telefon")}
                      style={input}
                    />
                  </label>
                  <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" }}>
                    {tr("Položky (každá na vlastní řádek)")}
                    <textarea className="ui-input ui-input--sm"
                      defaultValue={s.polozky.join("\n")}
                      onBlur={(e) => {
                        const polozky = e.target.value.split("\n").map((p) => p.trim()).filter(Boolean);
                        if (polozky.length > 0) uprav(s.id, { polozky });
                      }}
                      rows={Math.min(12, Math.max(4, s.polozky.length + 1))}
                      style={{ ...input, resize: "vertical" }}
                    />
                  </label>
                </div>
              )}
            </div>
          );
        })}
        <div>
          <Button data-tour="settings-kontrola-obnovit" size="sm" variant="ghost" onClick={() => setPotvrdit("vychozi")}>{tr("Obnovit výchozí šablony")}</Button>
        </div>
      </div>
      <ConfirmDialog
        open={potvrdit !== null}
        title={potvrdit === "vychozi" ? tr("Obnovit výchozí šablony?") : tr("Smazat šablonu?")}
        message={potvrdit === "vychozi"
          ? tr("Vaše vlastní šablony kontroly zmizí všem v servisu a nahradí je výchozí. Kontroly uložené v zakázkách zůstanou.")
          : potvrdit ? tr("„{nazev}“ zmizí všem v servisu. Kontroly uložené v zakázkách zůstanou.", { nazev: potvrdit.smazat.nazev }) : ""}
        confirmLabel={potvrdit === "vychozi" ? tr("Obnovit výchozí") : tr("Smazat")}
        variant="danger"
        onConfirm={async () => {
          const co = potvrdit;
          if (co === "vychozi") await ulozit(VYCHOZI_SABLONY);
          else if (co) await ulozit(sablony.filter((x) => x.id !== co.smazat.id));
          setPotvrdit(null);
        }}
        onCancel={() => setPotvrdit(null)}
      />
    </Card>
  );
}
