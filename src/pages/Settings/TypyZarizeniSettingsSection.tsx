import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { Card, Button } from "../../components/ui";
import { nactiServiceConfig, mergeServiceConfig, subscribeServiceConfig } from "../../lib/serviceSettingsSync";
import { useConfigNacteno } from "./useConfigNacteno";
import { normalizujSablony, type SablonaKontroly } from "../../lib/kontrolniSeznamy";
import { showToast } from "../../components/Toast";
import {
  normalizujText,
  typyZarizeniZConfigu,
  type PoleZarizeni,
  type TypPole,
  type TypZarizeni,
} from "../../../supabase/functions/_shared/obory";

/**
 * Nastavení → Zařízení a obory → Typy zařízení a pole (E2).
 *
 * Typ zařízení (Kolo, Pračka, Hodinky…) určuje, jaká vlastní pole se při
 * příjmu nabídnou, jak se jmenuje sériové číslo, jestli se ptát na IMEI
 * a heslo, a kterou kontrolu po opravě nabídnout. Ukládá se do
 * service_settings.config.typyZarizeni, sdílené pro celý servis.
 *
 * Typy ani pole se nemažou, jen archivují: hodnoty na starých zakázkách
 * zůstanou i s původním názvem a jednotkou. Id pole se po založení nemění.
 */

const TYPY_POLI: Array<{ typ: TypPole; nazev: string }> = [
  { typ: "text", nazev: "Text" },
  { typ: "cislo", nazev: "Číslo" },
  { typ: "datum", nazev: "Datum" },
  { typ: "vyber", nazev: "Výběr z možností" },
  { typ: "ano_ne", nazev: "Ano / ne" },
];

/** Id z názvu: bez diakritiky, malá písmena, podtržítka, unikátní v seznamu. */
export function idZNazvu(nazev: string, obsazene: string[], zaklad = "pole"): string {
  const k = normalizujText(nazev).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || zaklad;
  let id = k;
  for (let i = 2; obsazene.includes(id); i++) id = `${k}_${i}`;
  return id;
}

const seznam = (text: string) => text.split(",").map((x) => x.trim()).filter(Boolean);

export function TypyZarizeniSettingsSection({ activeServiceId }: { activeServiceId: string | null }) {
  const [typy, setTypy] = useState<TypZarizeni[]>([]);
  const [kontroly, setKontroly] = useState<SablonaKontroly[]>(() => normalizujSablony(undefined));
  const [rozbaleny, setRozbaleny] = useState<string | null>(null);
  const [ukazArchiv, setUkazArchiv] = useState(false);
  const { nacteno, oznacNacteno } = useConfigNacteno(activeServiceId);
  const [chybaNacteni, setChybaNacteni] = useState(false);

  useEffect(() => {
    if (!activeServiceId) return;
    let zruseno = false;
    nactiServiceConfig(activeServiceId).then((r) => {
      if (zruseno) return;
      if (r.stav === "chyba") {
        setChybaNacteni(true);
        return;
      }
      setChybaNacteni(false);
      const config = r.stav === "ok" ? (r.config as Record<string, unknown>) : {};
      setTypy(typyZarizeniZConfigu(config, true));
      setKontroly(normalizujSablony(config.kontrolniSeznamy));
      oznacNacteno();
    });
    const unsubscribe = subscribeServiceConfig(activeServiceId, (config) => {
      setTypy(typyZarizeniZConfigu(config, true));
      setKontroly(normalizujSablony(config.kontrolniSeznamy));
    }, "typy-zarizeni");
    return () => { zruseno = true; unsubscribe(); };
  }, [activeServiceId, oznacNacteno]);

  const ulozit = useCallback(async (next: TypZarizeni[]) => {
    // Viz useConfigNacteno: uložení před načtením by přepsalo typy servisu.
    if (!nacteno || !activeServiceId) return;
    setTypy(next);
    const r = await mergeServiceConfig(activeServiceId, { typyZarizeni: next });
    if (r.error) showToast("Typy zařízení se nepodařilo uložit: " + r.error, "error");
  }, [activeServiceId, nacteno]);

  const upravTyp = (id: string, zmena: Partial<TypZarizeni>) => void ulozit(typy.map((t) => (t.id === id ? { ...t, ...zmena } : t)));
  const upravPole = (typId: string, poleId: string, zmena: Partial<PoleZarizeni>) => {
    const t = typy.find((x) => x.id === typId);
    if (!t) return;
    upravTyp(typId, { pole: t.pole.map((p) => (p.id === poleId ? { ...p, ...zmena } : p)) });
  };
  const posunPole = (typId: string, i: number, smer: -1 | 1) => {
    const t = typy.find((x) => x.id === typId);
    if (!t || i + smer < 0 || i + smer >= t.pole.length) return;
    const pole = [...t.pole];
    [pole[i], pole[i + smer]] = [pole[i + smer], pole[i]];
    upravTyp(typId, { pole });
  };

  const pridatTyp = () => {
    const nazev = window.prompt("Název typu zařízení (např. Kolo, Pračka, Hodinky)")?.trim();
    if (!nazev) return;
    const id = idZNazvu(nazev, typy.map((t) => t.id), "typ");
    void ulozit([...typy, { id, nazev, pole: [], skrytImei: true }]);
    setRozbaleny(id);
  };
  const pridatPole = (t: TypZarizeni) => {
    const nazev = window.prompt("Název pole (např. Číslo rámu, Najeto, Chybový kód)")?.trim();
    if (!nazev) return;
    const id = idZNazvu(nazev, t.pole.map((p) => p.id));
    upravTyp(t.id, { pole: [...t.pole, { id, nazev, typ: "text", viditelnost: { portal: false, zakazkovyList: true, protokol: true } }] });
  };

  const input: React.CSSProperties = { width: "100%" };
  const popisek: React.CSSProperties = { display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" };
  const zaskrt: React.CSSProperties = { display: "inline-flex", gap: 6, alignItems: "center", fontSize: 12, color: "var(--text)", cursor: "pointer" };
  const zakaz = !nacteno;

  const viditelne = typy.filter((t) => ukazArchiv || !t.archivovano);
  const archivovanych = typy.filter((t) => t.archivovano).length;

  return (
    <Card>
      {chybaNacteni && (
        <div style={{ marginBottom: 12, padding: 10, borderRadius: 8, border: "1px solid var(--danger, #dc2626)", color: "var(--danger, #dc2626)", fontSize: 13 }}>
          Typy zařízení se nepodařilo načíst. Dokud se nenačtou, nejde je měnit.
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 12 }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 15 }}>Typy zařízení a pole</div>
          <div style={{ color: "var(--muted)", fontSize: 13, marginTop: 4 }}>
            Typ určuje, na co se při příjmu ptát: vlastní pole (číslo rámu, chybový kód, motohodiny…), název sériového čísla a kontrolu po opravě.
            Typy ani pole se nemažou, jen archivují – staré zakázky si údaje ponechají.
          </div>
        </div>
        <Button size="sm" variant="soft" onClick={pridatTyp} disabled={zakaz}>+ Typ zařízení</Button>
      </div>

      {typy.length === 0 && nacteno && (
        <div style={{ padding: 12, borderRadius: 10, background: "var(--panel-2)", color: "var(--muted)", fontSize: 13 }}>
          Zatím žádné typy. Bez nich se zakázky přijímají jako dosud. Typy přidá i šablona oboru při založení servisu.
        </div>
      )}

      <div style={{ display: "grid", gap: 10 }}>
        {viditelne.map((t) => {
          const otevreny = rozbaleny === t.id;
          const aktivniPole = t.pole.filter((p) => !p.archivovano).length;
          return (
            <div key={t.id} style={{ border: "1px solid var(--border)", borderRadius: 12, padding: 12, display: "grid", gap: 10, opacity: t.archivovano ? 0.7 : 1 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={() => setRozbaleny(otevreny ? null : t.id)}
                  aria-expanded={otevreny}
                  className="ui-dotyk"
                  style={{ background: "transparent", border: "none", color: "var(--text)", fontWeight: 700, fontSize: 14, cursor: "pointer", padding: 0, textAlign: "left" }}
                >
                  {otevreny ? "▾" : "▸"} {t.nazev}{" "}
                  <span style={{ color: "var(--muted)", fontWeight: 500 }}>· {aktivniPole} {aktivniPole === 1 ? "pole" : "polí"}{t.archivovano ? " · archivováno" : ""}</span>
                </button>
                <Button size="sm" variant="ghost" disabled={zakaz} onClick={() => upravTyp(t.id, { archivovano: !t.archivovano })}>
                  {t.archivovano ? "Obnovit" : "Archivovat"}
                </Button>
              </div>

              {otevreny && (
                <div style={{ display: "grid", gap: 10 }}>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 }}>
                    <label style={popisek}>
                      Název
                      <input className="ui-input ui-input--sm" key={`${t.id}-n-${t.nazev}`} defaultValue={t.nazev} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== t.nazev && upravTyp(t.id, { nazev: e.target.value.trim() })} style={input} disabled={zakaz} />
                    </label>
                    <label style={popisek}>
                      Popisek sériového čísla
                      <input className="ui-input ui-input--sm" key={`${t.id}-sn-${t.serioveCislo ?? ""}`} defaultValue={t.serioveCislo ?? ""} placeholder="IMEI / SN" onBlur={(e) => upravTyp(t.id, { serioveCislo: e.target.value.trim() || undefined })} style={input} disabled={zakaz} />
                    </label>
                    <label style={popisek}>
                      Kontrola po opravě
                      <select className="ui-input ui-input--sm" value={t.kontrolaId ?? ""} onChange={(e) => upravTyp(t.id, { kontrolaId: e.target.value || undefined })} style={input} disabled={zakaz}>
                        <option value="">Podle názvu zařízení</option>
                        {kontroly.map((k) => <option key={k.id} value={k.id}>{k.nazev}</option>)}
                      </select>
                    </label>
                  </div>
                  <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
                    <label style={zaskrt}>
                      <input type="checkbox" checked={!t.skrytImei} onChange={(e) => upravTyp(t.id, { skrytImei: !e.target.checked })} disabled={zakaz} />
                      Kontrolovat IMEI (telefony)
                    </label>
                    <label style={zaskrt}>
                      <input type="checkbox" checked={!t.skrytHeslo} onChange={(e) => upravTyp(t.id, { skrytHeslo: !e.target.checked })} disabled={zakaz} />
                      Ptát se na heslo / kód
                    </label>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 10 }}>
                    <label style={popisek}>
                      Nápověda k požadované opravě
                      <input className="ui-input ui-input--sm" key={`${t.id}-no-${t.napovedaOprava ?? ""}`} defaultValue={t.napovedaOprava ?? ""} onBlur={(e) => upravTyp(t.id, { napovedaOprava: e.target.value.trim() || undefined })} style={input} disabled={zakaz} />
                    </label>
                    <label style={popisek}>
                      Stav při příjmu – nabídka (oddělená čárkou)
                      <input className="ui-input ui-input--sm" key={`${t.id}-st-${(t.stavPriPrijmu ?? []).join()}`} defaultValue={(t.stavPriPrijmu ?? []).join(", ")} onBlur={(e) => upravTyp(t.id, { stavPriPrijmu: seznam(e.target.value) })} style={input} disabled={zakaz} />
                    </label>
                    <label style={popisek}>
                      Příslušenství – nabídka (oddělená čárkou)
                      <input className="ui-input ui-input--sm" key={`${t.id}-pr-${(t.prislusenstvi ?? []).join()}`} defaultValue={(t.prislusenstvi ?? []).join(", ")} onBlur={(e) => upravTyp(t.id, { prislusenstvi: seznam(e.target.value) })} style={input} disabled={zakaz} />
                    </label>
                  </div>

                  <div style={{ fontWeight: 700, fontSize: 13, marginTop: 4 }}>Pole</div>
                  {t.pole.length === 0 && <div style={{ color: "var(--muted)", fontSize: 13 }}>Žádná vlastní pole.</div>}
                  {t.pole.map((p, i) => {
                    const podminkaMoznosti = t.pole.filter((q) => q.id !== p.id && (q.typ === "vyber" || q.typ === "ano_ne") && !q.archivovano);
                    const cil = t.pole.find((q) => q.id === p.kdyz?.pole);
                    return (
                      <div key={p.id} style={{ border: "1px dashed var(--border)", borderRadius: 10, padding: 10, display: "grid", gap: 8, opacity: p.archivovano ? 0.6 : 1 }}>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8, alignItems: "end" }}>
                          <label style={popisek}>
                            Název
                            <input className="ui-input ui-input--sm" key={`${p.id}-n-${p.nazev}`} defaultValue={p.nazev} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== p.nazev && upravPole(t.id, p.id, { nazev: e.target.value.trim() })} style={input} disabled={zakaz} />
                          </label>
                          <label style={popisek}>
                            Typ
                            <select className="ui-input ui-input--sm" value={p.typ} onChange={(e) => upravPole(t.id, p.id, { typ: e.target.value as TypPole })} style={input} disabled={zakaz}>
                              {TYPY_POLI.map((x) => <option key={x.typ} value={x.typ}>{x.nazev}</option>)}
                            </select>
                          </label>
                          {p.typ === "cislo" && (
                            <label style={popisek}>
                              Jednotka
                              <input className="ui-input ui-input--sm" key={`${p.id}-j-${p.jednotka ?? ""}`} defaultValue={p.jednotka ?? ""} maxLength={20} placeholder="km, Wh, mth" onBlur={(e) => upravPole(t.id, p.id, { jednotka: e.target.value.trim() || undefined })} style={input} disabled={zakaz} />
                            </label>
                          )}
                          {p.typ === "vyber" && (
                            <label style={{ ...popisek, gridColumn: "span 2" }}>
                              Možnosti (oddělené čárkou)
                              <input className="ui-input ui-input--sm" key={`${p.id}-m-${(p.moznosti ?? []).join()}`} defaultValue={(p.moznosti ?? []).join(", ")} onBlur={(e) => upravPole(t.id, p.id, { moznosti: seznam(e.target.value) })} style={input} disabled={zakaz} />
                            </label>
                          )}
                        </div>
                        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
                          <label style={zaskrt} title="Při příjmu ho jde vždy splnit zaškrtnutím „zákazník neví“">
                            <input type="checkbox" checked={!!p.povinne} onChange={(e) => upravPole(t.id, p.id, { povinne: e.target.checked || undefined })} disabled={zakaz} />
                            Povinné
                          </label>
                          <label style={zaskrt} title="Hesla, kódy, interní poznámky: nikdy do portálu, na doklady ani do hledání">
                            <input type="checkbox" checked={!!p.citlive} onChange={(e) => upravPole(t.id, p.id, e.target.checked ? { citlive: true, viditelnost: { portal: false, zakazkovyList: false, protokol: false } } : { citlive: undefined })} disabled={zakaz} />
                            Citlivé (jen interně)
                          </label>
                          <span style={{ fontSize: 12, color: "var(--muted)" }}>Zobrazit:</span>
                          {([["portal", "v portálu"], ["zakazkovyList", "na zakázkovém listu"], ["protokol", "v protokolu"]] as const).map(([k, text]) => (
                            <label key={k} style={{ ...zaskrt, opacity: p.citlive ? 0.5 : 1 }}>
                              <input type="checkbox" checked={!p.citlive && p.viditelnost[k]} disabled={zakaz || !!p.citlive} onChange={(e) => upravPole(t.id, p.id, { viditelnost: { ...p.viditelnost, [k]: e.target.checked } })} />
                              {text}
                            </label>
                          ))}
                        </div>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", fontSize: 12, color: "var(--muted)" }}>
                          <span>Zobrazit jen když</span>
                          <select className="ui-input ui-input--sm"
                            value={p.kdyz?.pole ?? ""}
                            onChange={(e) => {
                              const q = t.pole.find((x) => x.id === e.target.value);
                              upravPole(t.id, p.id, { kdyz: q ? { pole: q.id, je: q.typ === "ano_ne" ? "ano" : (q.moznosti?.[0] ?? "") } : undefined });
                            }}
                            style={{ ...input, width: "auto" }}
                            disabled={zakaz || podminkaMoznosti.length === 0}
                          >
                            <option value="">vždy</option>
                            {podminkaMoznosti.map((q) => <option key={q.id} value={q.id}>{q.nazev}</option>)}
                          </select>
                          {cil && p.kdyz && (
                            <>
                              <span>je</span>
                              <select className="ui-input ui-input--sm" value={p.kdyz.je} onChange={(e) => upravPole(t.id, p.id, { kdyz: { pole: cil.id, je: e.target.value } })} style={{ ...input, width: "auto" }} disabled={zakaz}>
                                {(cil.typ === "ano_ne" ? ["ano", "ne"] : (cil.moznosti ?? [])).map((m) => <option key={m} value={m}>{m}</option>)}
                              </select>
                            </>
                          )}
                          <span style={{ flex: 1 }} />
                          <Button size="sm" variant="ghost" disabled={zakaz || i === 0} onClick={() => posunPole(t.id, i, -1)} aria-label="Posunout nahoru">↑</Button>
                          <Button size="sm" variant="ghost" disabled={zakaz || i === t.pole.length - 1} onClick={() => posunPole(t.id, i, 1)} aria-label="Posunout dolů">↓</Button>
                          <Button size="sm" variant="ghost" disabled={zakaz} onClick={() => upravPole(t.id, p.id, { archivovano: p.archivovano ? undefined : true })}>
                            {p.archivovano ? "Obnovit" : "Archivovat"}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                  <div>
                    <Button size="sm" variant="soft" onClick={() => pridatPole(t)} disabled={zakaz}>+ Pole</Button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {archivovanych > 0 && (
          <div>
            <Button size="sm" variant="ghost" onClick={() => setUkazArchiv((v) => !v)}>
              {ukazArchiv ? "Skrýt archivované" : `Zobrazit archivované (${archivovanych})`}
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}
