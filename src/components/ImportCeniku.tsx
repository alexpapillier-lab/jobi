import { srozumitelnaChyba } from "../lib/srozumitelnaChyba";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "./ui";
import { supabase } from "../lib/supabaseClient";
import { type CsvTabulka } from "../lib/csv";
import { SPOJENE_JMENO, nactiTabulku } from "../lib/tabulkaZeSouboru";
import { loadDevicesFromDb, type DevicesData } from "../lib/devicesDb";
import { POLE_CENIKU, POPIS_POLE_CENIKU, VYCHOZI_KATEGORIE, odhadniMapovaniCeniku, pripravCenik, zapisCenik, type PoleCeniku, type VysledekCeniku } from "../lib/importCeniku";
import { tr, trD, trN } from "../i18n/preklad";

const slovoZnacky = (n: number) => trN(n, "značka", "značky", "značek");
const slovoKategorie = (n: number) => trN(n, "kategorie", "kategorie", "kategorií");
const slovoModely = (n: number) => trN(n, "model", "modely", "modelů");
const slovoOpravy = (n: number) => trN(n, "oprava", "opravy", "oprav");

/**
 * Import ceníku oprav z CSV do katalogu servisu (značky → kategorie →
 * modely → opravy). Stejný postup jako import zákazníků: soubor → odhad
 * sloupců (jde přemapovat) → náhled a shrnutí → zápis. Co v katalogu podle
 * názvu už je, se znovu nezakládá. Stránka Zařízení si změny stáhne sama
 * přes realtime, není potřeba ji obnovovat.
 */
export function ImportCeniku({
  open,
  onClose,
  activeServiceId,
  onHotovo,
}: {
  open: boolean;
  onClose: () => void;
  activeServiceId: string | null;
  onHotovo: (vysledek: VysledekCeniku) => void;
}) {
  const [tabulka, setTabulka] = useState<CsvTabulka | null>(null);
  const [nazevSouboru, setNazevSouboru] = useState("");
  const [mapovani, setMapovani] = useState<Array<PoleCeniku | null>>([]);
  const [katalog, setKatalog] = useState<DevicesData | null>(null);
  const [bezi, setBezi] = useState(false);
  const [postup, setPostup] = useState(0);
  const [vysledek, setVysledek] = useState<VysledekCeniku | null>(null);
  const [chyba, setChyba] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setTabulka(null);
      setNazevSouboru("");
      setMapovani([]);
      setKatalog(null);
      setBezi(false);
      setPostup(0);
      setVysledek(null);
      setChyba(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !bezi) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, bezi, onClose]);

  // Stávající katalog – podle něj se pozná, co už servis má a nemá se zakládat znovu.
  useEffect(() => {
    if (!open || !activeServiceId) return;
    let zruseno = false;
    void loadDevicesFromDb(activeServiceId).then((r) => {
      if (zruseno) return;
      if (r.error) {
        setChyba(tr("Nepodařilo se načíst stávající katalog – zkuste to znovu."));
        return;
      }
      setKatalog(r.data);
    });
    return () => { zruseno = true; };
  }, [open, activeServiceId]);

  const nactiSoubor = async (soubor: File) => {
    setChyba(null);
    setVysledek(null);
    let t: CsvTabulka;
    try {
      t = await nactiTabulku(soubor);
    } catch (e) {
      setChyba(e instanceof Error ? srozumitelnaChyba(e.message) : tr("Soubor se nepodařilo přečíst."));
      setTabulka(null);
      return;
    }
    if (t.hlavicka.length === 0 || t.radky.length === 0) {
      setChyba(tr("Soubor je prázdný nebo v něm chybí hlavička se sloupci."));
      setTabulka(null);
      return;
    }
    setNazevSouboru(soubor.name);
    setTabulka(t);
    setMapovani(odhadniMapovaniCeniku(t.hlavicka));
  };

  const zmenMapovani = (i: number, pole: PoleCeniku | null) => {
    // Jedno pole smí mít jen jeden sloupec – jinak by se hodnoty tiše přebíjely.
    setMapovani((prev) => prev.map((x, j) => (j === i ? pole : x === pole ? null : x)));
  };

  const plan = useMemo(() => {
    if (!tabulka || !katalog) return null;
    return pripravCenik(tabulka, mapovani, katalog);
  }, [tabulka, mapovani, katalog]);

  const maZnackuAModel = mapovani.includes("brand") && mapovani.includes("model");
  const pocetZmen = plan ? plan.brands.length + plan.categories.length + plan.models.length + plan.repairs.length + plan.rozsireni.length : 0;

  const importovat = async () => {
    if (!plan || !activeServiceId || !supabase) return;
    setBezi(true);
    setChyba(null);
    const klient = { from: (tabulka: string) => supabase!.from(tabulka) as any };
    const v = await zapisCenik(klient, activeServiceId, plan, setPostup);
    setVysledek(v);
    setBezi(false);
    onHotovo(v);
  };

  if (!open) return null;

  const input: React.CSSProperties = { padding: "6px 8px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--panel)", color: "var(--text)", fontSize: 12, fontFamily: "inherit", width: "100%", boxSizing: "border-box" };
  const bunka: React.CSSProperties = { padding: "4px 6px", borderBottom: "1px solid var(--border)", color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 200 };

  return createPortal(
    <div role="dialog" aria-modal="true" aria-labelledby="import-ceniku-nadpis" data-escape-vlastni onMouseDown={(e) => e.stopPropagation()} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 10_000, padding: 16 }}>
      <div style={{ background: "var(--panel)", color: "var(--text)", borderRadius: 14, border: "1px solid var(--border)", padding: 20, width: "min(100%, 860px)", maxHeight: "90vh", overflow: "auto", display: "grid", gap: 14, boxShadow: "0 20px 60px rgba(0,0,0,0.35)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
          <div>
            <h2 id="import-ceniku-nadpis" style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>{tr("Import ceníku ze souboru")}</h2>
            <div style={{ color: "var(--muted)", fontSize: 13, marginTop: 4 }}>
              {tr("Jeden řádek = jedna oprava u jednoho modelu (značka, kategorie, model, oprava, cena, náklady, čas). Bez kategorie se model zařadí do „{kategorie}“. Co v katalogu podle názvu už je, se nezakládá znovu.", { kategorie: VYCHOZI_KATEGORIE })}
            </div>
          </div>
          <Button size="sm" variant="ghost" onClick={onClose} disabled={bezi}>{tr("Zavřít")}</Button>
        </div>

        {!vysledek && (
          <label style={{ display: "grid", gap: 6, fontSize: 13 }}>
            <span style={{ color: "var(--muted)" }}>{tr("Soubor (Excel .xlsx, CSV nebo TXT)")}</span>
            <input type="file" accept=".csv,.txt,.xlsx,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-label={tr("Soubor CSV s ceníkem")} disabled={bezi} onChange={(e) => { const f = e.target.files?.[0]; if (f) void nactiSoubor(f); }} style={{ ...input, padding: "8px 10px", cursor: "pointer" }} />
          </label>
        )}
        {chyba && <div role="alert" style={{ color: "var(--danger-text)", fontSize: 13 }}>{chyba}</div>}

        {tabulka && !vysledek && (
          <>
            <div style={{ fontSize: 13, color: "var(--muted)" }}>
              {trN(tabulka.radky.length, "{soubor} · {n} řádek · oddělovač „{oddelovac}“", "{soubor} · {n} řádky · oddělovač „{oddelovac}“", "{soubor} · {n} řádků · oddělovač „{oddelovac}“", { soubor: nazevSouboru, oddelovac: tabulka.oddelovac === "\t" ? tr("tabulátor") : tabulka.oddelovac })}
            </div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ borderCollapse: "collapse", fontSize: 12, minWidth: "100%" }}>
                <thead>
                  <tr>
                    {tabulka.hlavicka.map((h, i) => (
                      <th key={i} style={{ textAlign: "left", padding: "6px 6px", borderBottom: "1px solid var(--border)", verticalAlign: "top", minWidth: 140 }}>
                        <div style={{ fontWeight: 700, marginBottom: 4, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 200 }}>{h === SPOJENE_JMENO ? trD(h) : h || tr("Sloupec {cislo}", { cislo: i + 1 })}</div>
                        <select aria-label={tr("Význam sloupce {sloupec}", { sloupec: h === SPOJENE_JMENO ? trD(h) : h || i + 1 })} value={mapovani[i] ?? ""} onChange={(e) => zmenMapovani(i, (e.target.value || null) as PoleCeniku | null)} disabled={bezi} style={input}>
                          <option value="">{tr("– nepoužít –")}</option>
                          {POLE_CENIKU.map((p) => <option key={p} value={p}>{trD(POPIS_POLE_CENIKU[p])}</option>)}
                        </select>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {tabulka.radky.slice(0, 5).map((r, ri) => (
                    <tr key={ri}>
                      {tabulka.hlavicka.map((_, ci) => <td key={ci} style={bunka}>{r[ci] ?? ""}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!maZnackuAModel && <div role="alert" style={{ color: "var(--danger-text)", fontSize: 13 }}>{tr("Určete, který sloupec je značka a který model.")}</div>}

            {plan && plan.chyby.length > 0 && (
              <div role="alert" style={{ fontSize: 12, color: "var(--danger-text)", display: "grid", gap: 2 }}>
                <div style={{ fontWeight: 700 }}>{tr("Řádky s chybou se neimportují ({pocet}):", { pocet: plan.chyby.length })}</div>
                {plan.chyby.slice(0, 10).map((c) => <div key={c.radek}>{tr("řádek {radek}: {zprava}", { radek: c.radek, zprava: c.zprava })}</div>)}
                {plan.chyby.length > 10 && <div>{tr("… a dalších {pocet}", { pocet: plan.chyby.length - 10 })}</div>}
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <div style={{ fontSize: 13 }}>
                {!plan ? tr("Načítám stávající katalog…") : (
                  <>
                    {tr("Nově:")} <b>{plan.brands.length}</b> {slovoZnacky(plan.brands.length)} · <b>{plan.categories.length}</b> {slovoKategorie(plan.categories.length)} · <b>{plan.models.length}</b> {slovoModely(plan.models.length)} · <b>{plan.repairs.length}</b> {slovoOpravy(plan.repairs.length)}
                    {plan.rozsireni.length > 0 ? <> · <b>{plan.rozsireni.length}</b> {trN(plan.rozsireni.length, "oprava dostane další modely", "opravy dostanou další modely", "oprav dostane další modely")}</> : null}
                    {plan.preskoceno > 0 ? <> · {trN(plan.preskoceno, "{n} opravu už máte (přeskočí se)", "{n} opravy už máte (přeskočí se)", "{n} oprav už máte (přeskočí se)")}</> : null}
                  </>
                )}
              </div>
              <Button variant="primary" onClick={() => void importovat()} disabled={bezi || !maZnackuAModel || !plan || pocetZmen === 0}>
                {bezi ? tr("Importuji… {postup} %", { postup }) : trN(pocetZmen, "Importovat {n} položku", "Importovat {n} položky", "Importovat {n} položek")}
              </Button>
            </div>
          </>
        )}

        {vysledek && (
          <div style={{ display: "grid", gap: 8, fontSize: 14 }}>
            <div style={{ fontWeight: 800 }}>{tr("Hotovo")}</div>
            <div>
              {trN(vysledek.znacek, "Založena", "Založeny", "Založeno")} <b>{vysledek.znacek}</b> {slovoZnacky(vysledek.znacek)}, <b>{vysledek.kategorii}</b> {slovoKategorie(vysledek.kategorii)}, <b>{vysledek.modelu}</b> {slovoModely(vysledek.modelu)} {tr("a")} <b>{vysledek.oprav}</b> {slovoOpravy(vysledek.oprav)}{vysledek.rozsireno > 0 ? trN(vysledek.rozsireno, ", {n} oprava rozšířena o další modely", ", {n} opravy rozšířeny o další modely", ", {n} oprav rozšířeno o další modely") : ""}.
            </div>
            {vysledek.chyby.length > 0 && (
              <div role="alert" style={{ fontSize: 12, color: "var(--danger-text)", display: "grid", gap: 2 }}>
                {vysledek.chyby.map((c, i) => <div key={i}>{c}</div>)}
              </div>
            )}
            <div><Button variant="primary" onClick={onClose}>{tr("Zavřít")}</Button></div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
