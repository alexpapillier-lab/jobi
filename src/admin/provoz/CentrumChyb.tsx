/**
 * Provoz → Chyby (bod 12): skupiny podle bezpečného otisku, filtry, stav řešení
 * (nový / řeší se / vyřešený / ignorovaný s důvodem, znovuotevření), nové vs. dlouhodobé,
 * detail až po rozkliknutí, sanitizace před zobrazením i exportem.
 */
import { Fragment, useMemo, useState } from "react";
import { cislo } from "../format";
import { Kpi, Prazdno, Skelet, Stav } from "../ui";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { novyKlic, useNacteni, volej, stahni } from "./data";
import { csvSkupin, jeNova, PLATFORMY, POPIS_ZAVAZNOSTI, seradSkupiny, TON_ZAVAZNOSTI, zobrazenyStav, type SkupinaChyb, type StavChyby, type VyskytChyby } from "./model";
import { sanitizuj, sanitizujHodnoty } from "./sanitizace";
import { Cas, Hlava, Nenasazeno, OdkazServisu } from "./prvky";

const OBDOBI = [{ id: "1", nazev: "24 h", hodin: 24 }, { id: "7", nazev: "7 dní", hodin: 168 }, { id: "30", nazev: "30 dní", hodin: 720 }] as const;
const POHLEDY = [
  { id: "otevrene", nazev: "Otevřené" }, { id: "nove", nazev: "Nové (7 dní)" }, { id: "dlouhodobe", nazev: "Dlouhodobé" },
  { id: "znovu", nazev: "Opakují se po vyřešení" }, { id: "vyresene", nazev: "Vyřešené" }, { id: "ignorovane", nazev: "Ignorované" }, { id: "vse", nazev: "Vše" },
] as const;
type Pohled = (typeof POHLEDY)[number]["id"];

function odpovida(s: SkupinaChyb, p: Pohled, ted: Date): boolean {
  switch (p) {
    case "otevrene": return s.opakujeSe || s.stav === "novy" || s.stav === "resi_se";
    case "nove": return jeNova(s, ted);
    case "dlouhodobe": return !jeNova(s, ted);
    case "znovu": return s.opakujeSe;
    case "vyresene": return s.stav === "vyresen" && !s.opakujeSe;
    case "ignorovane": return s.stav === "ignorovan";
    default: return true;
  }
}

export function CentrumChyb({ cesta, nazvy }: { cesta: Cesta; nazvy: Map<string, string> }) {
  const par = cesta.parametry ?? {};
  const obdobi = OBDOBI.find((o) => o.id === par.o) ?? OBDOBI[1];
  const pohled: Pohled = POHLEDY.some((p) => p.id === par.p) ? (par.p as Pohled) : "otevrene";
  const testy = par.t === "1";
  const servis = par.s ?? "";
  const platforma = par.pl ?? "";
  const verze = par.v ?? "";
  const kod = par.k ?? "";
  const [otevreny, setOtevreny] = useState<string | null>(par.otisk ?? null);

  const klic = [obdobi.id, servis, platforma, verze, kod, testy].join("|");
  const sk = useNacteni(() => volej<SkupinaChyb[]>("owner_chyby_skupiny", {
    p_od: new Date(Date.now() - obdobi.hodin * 3_600_000).toISOString(), p_do: new Date().toISOString(),
    p_service_id: servis || null, p_platforma: platforma || null, p_verze: verze || null, p_kod: kod || null, p_vcetne_testu: testy,
  }), klic);
  const ted = useMemo(() => sk.kdy ?? new Date(), [sk.kdy]);
  const vse = useMemo(() => (sk.data ?? []).slice().sort(seradSkupiny), [sk.data]);
  const pocty = useMemo(() => Object.fromEntries(POHLEDY.map((p) => [p.id, vse.filter((s) => odpovida(s, p.id, ted)).length])) as Record<Pohled, number>, [vse, ted]);
  const radky = useMemo(() => vse.filter((s) => odpovida(s, pohled, ted)), [vse, pohled, ted]);
  const vsechnyVerze = useMemo(() => [...new Set(vse.flatMap((s) => s.verze))].sort().reverse(), [vse]);
  const vsechnyKody = useMemo(() => [...new Set(vse.map((s) => s.kod))].sort(), [vse]);
  const servisyVChybach = useMemo(() => [...new Set(vse.flatMap((s) => s.servisy))], [vse]);

  const exportuj = () => stahni(`jobi-chyby-${new Date().toISOString().slice(0, 10)}.csv`, "﻿" + csvSkupin(radky, (t) => sanitizuj(t, 300)), "text/csv;charset=utf-8");

  return (
    <>
      <Hlava nazev="Chyby" popis="Chyby ze všech servisů seskupené podle bezpečného otisku (typ + hláška bez čísel, ID, e-mailů a telefonů). Hlášky jsou vyčištěné; error_logs drží 30 dní."
        cesta={cesta} puvodni
        akce={<><button type="button" className="ow-btn" onClick={exportuj} disabled={!radky.length}>Export CSV</button><button type="button" className="ow-btn" onClick={sk.obnov} disabled={sk.nacitam}>{sk.nacitam ? "Načítám…" : "Obnovit"}</button></>} />
      {sk.nenasazeno && <Nenasazeno co="Centrum chyb" />}
      {sk.chyba && <p className="ow-hlaska" data-ton="problem">Chyby se nenačetly: {sk.chyba}</p>}

      <div className="ow-kpis ow-kpis-5" style={{ marginBottom: 14 }}>
        <Kpi nazev="Skupin chyb" nacitam={sk.nacitam && !sk.data} hodnota={cislo(vse.length)} napoveda="Počet různých chyb (otisků) v období podle filtrů." poznamka={`za ${obdobi.nazev}`} />
        <Kpi nazev="Výskytů" nacitam={sk.nacitam && !sk.data} hodnota={cislo(vse.reduce((s, x) => s + x.pocet, 0))} napoveda="Součet všech výskytů v období." poznamka={`${cislo(new Set(vse.flatMap((s) => s.servisy)).size)}+ servisů`} />
        <Kpi nazev="Nové" nacitam={sk.nacitam && !sk.data} hodnota={cislo(pocty.nove ?? 0)} napoveda="Skupiny, jejichž první výskyt v evidenci je mladší než 7 dní." poznamka="poprvé za 7 dní" />
        <Kpi nazev="Opakují se" nacitam={sk.nacitam && !sk.data} hodnota={<span data-ton={pocty.znovu ? "problem" : undefined}>{cislo(pocty.znovu ?? 0)}</span>} napoveda="Vyřešené chyby, které se objevily znovu po vyřešení." poznamka="po vyřešení" />
        <Kpi nazev="Kritické" nacitam={sk.nacitam && !sk.data} hodnota={cislo(vse.filter((s) => s.zavaznost === "kriticka").length)} napoveda="Pád aplikace (react.render_crash), chyba serverové funkce (edge.*) nebo zálohy (zaloha.*)." poznamka="pády, server, zálohy" />
      </div>

      <div className="pv-filtry">
        <div className="ow-segment" role="group" aria-label="Období">
          {OBDOBI.map((o) => <button key={o.id} type="button" aria-pressed={o.id === obdobi.id} onClick={() => nastavParametry(cesta, { o: o.id === "7" ? null : o.id })}>{o.nazev}</button>)}
        </div>
        <select className="ow-input" value={servis} onChange={(e) => nastavParametry(cesta, { s: e.target.value || null })} aria-label="Servis">
          <option value="">Všechny servisy</option>
          {[...new Set([...servisyVChybach, ...(servis ? [servis] : [])])].map((id) => <option key={id} value={id}>{nazvy.get(id) ?? id.slice(0, 8)}</option>)}
        </select>
        <select className="ow-input" value={platforma} onChange={(e) => nastavParametry(cesta, { pl: e.target.value || null })} aria-label="Platforma">
          <option value="">Všechny platformy</option>
          {["web", "macos", "windows", "ios", "android", "unknown"].map((p) => <option key={p} value={p}>{PLATFORMY[p]}</option>)}
        </select>
        <select className="ow-input" value={verze} onChange={(e) => nastavParametry(cesta, { v: e.target.value || null })} aria-label="Verze">
          <option value="">Všechny verze</option>
          {[...new Set([...vsechnyVerze, ...(verze ? [verze] : [])])].map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
        <select className="ow-input" value={kod} onChange={(e) => nastavParametry(cesta, { k: e.target.value || null })} aria-label="Typ chyby">
          <option value="">Všechny typy</option>
          {[...new Set([...vsechnyKody, ...(kod ? [kod] : [])])].map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
        <label className="ow-check" title="Automatické testy a vývojový server chyby vyvolávají schválně."><input type="checkbox" checked={testy} onChange={(e) => nastavParametry(cesta, { t: e.target.checked ? "1" : null })} /> i z testů a vývoje</label>
      </div>
      <div className="ow-lista">
        <div className="ow-chips" role="group" aria-label="Pohledy">
          {POHLEDY.map((p) => <button key={p.id} type="button" className="ow-chip" aria-pressed={pohled === p.id} onClick={() => nastavParametry(cesta, { p: p.id === "otevrene" ? null : p.id })}>{p.nazev}<small>{sk.data ? cislo(pocty[p.id]) : "…"}</small></button>)}
        </div>
      </div>

      <div className="ow-tabulka-obal">
        <table className="ow-tabulka" data-husta>
          <thead><tr><th data-desktop>Závažnost</th><th>Chyba</th><th className="ow-r">Výskytů</th><th className="ow-r" data-desktop>Servisů</th><th data-desktop>Platforma · verze</th><th data-desktop>První</th><th>Naposledy</th><th data-desktop>Stav</th></tr></thead>
          <tbody>
            {sk.nacitam && !sk.data ? Array.from({ length: 6 }, (_, i) => <tr key={i}><td colSpan={8}><Skelet sirka={260} /></td></tr>)
              : radky.length === 0 ? <tr><td colSpan={8}><Prazdno nadpis={vse.length ? "V tomto pohledu nic není" : `Za ${obdobi.nazev} žádná hlášená chyba`}>{vse.length ? "Zkuste jiný pohled nebo filtr." : "Absence hlášených chyb neznamená, že vše funguje – stav služeb je v Provoz → Stav Jobi."}</Prazdno></td></tr>
              : radky.map((s) => {
                const st = zobrazenyStav(s);
                const otevreno = otevreny === s.otisk;
                return (
                  <Fragment key={s.otisk}>
                    <tr aria-expanded={otevreno} onClick={() => { setOtevreny(otevreno ? null : s.otisk); nastavParametry(cesta, { otisk: otevreno ? null : s.otisk }); }}>
                      <td data-desktop><Stav ton={TON_ZAVAZNOSTI[s.zavaznost]}>{POPIS_ZAVAZNOSTI[s.zavaznost]}</Stav></td>
                      <td style={{ whiteSpace: "normal" }}><span className="pv-kod">{s.kod}</span>{jeNova(s, ted) && <span className="ow-stitek" style={{ marginLeft: 6 }}>nová</span>}<div className="pv-ukazka">{sanitizuj(s.ukazka, 160)}</div><div className="pv-jen-mobil"><Stav ton={TON_ZAVAZNOSTI[s.zavaznost]}>{POPIS_ZAVAZNOSTI[s.zavaznost]}</Stav><Stav ton={st.ton}>{st.text}</Stav></div></td>
                      <td className="ow-r ow-num">{cislo(s.pocet)}</td>
                      <td className="ow-r ow-num" data-desktop>{s.servisu}</td>
                      <td data-desktop className="ow-dim">{s.platformy.map((p) => PLATFORMY[p] ?? p).join(", ") || "–"}{s.verze.length ? ` · ${s.verze.slice(0, 3).join(", ")}${s.verze.length > 3 ? "…" : ""}` : ""}</td>
                      <td data-desktop><Cas iso={s.prvniVubec} ted={ted} /></td>
                      <td><Cas iso={s.posledni} ted={ted} /></td>
                      <td data-desktop><Stav ton={st.ton}>{st.text}</Stav></td>
                    </tr>
                    {otevreno && <tr className="pv-detail"><td colSpan={8}><DetailSkupiny s={s} nazvy={nazvy} ted={ted} poZmene={sk.obnov} /></td></tr>}
                  </Fragment>
                );
              })}
          </tbody>
        </table>
      </div>
      <details className="ow-definice">
        <summary>Jak se chyby seskupují a hodnotí</summary>
        <ul>
          <li><b>Otisk</b> = prvních 16 znaků md5 z kódu chyby a hlášky po normalizaci (malá písmena; čísla, UUID, e-maily, JWT a dlouhé hex řetězce nahrazené značkou). Otisk nic z hlášky neprozradí a je stabilní napříč servisy i verzemi.</li>
          <li><b>Závažnost</b>: kritická = pád aplikace, chyba serverové funkce nebo zálohy; vysoká = 3+ servisy nebo 50+ výskytů; střední = 2 servisy nebo 10+ výskytů; jinak nízká.</li>
          <li><b>Nová</b> = první výskyt v evidenci za posledních 7 dní; jinak dlouhodobá (evidence drží 30 dní).</li>
          <li><b>Stav řešení</b> se ukládá k otisku (owner_chyby_stav, jen majitel Jobi, s auditem). Vyřešená chyba, která se znovu objeví, se ukáže jako „Opakuje se po vyřešení“ a jde znovu otevřít.</li>
          <li>Hlášky, stacky a kontext čistí databáze i Owner (JWT, tokeny, klíče, hesla, e-maily, telefony). Export CSV obsahuje jen vyčištěnou ukázku. Chyby z testů a vývojového serveru jsou ve výchozím stavu skryté.</li>
        </ul>
      </details>
    </>
  );
}

function DetailSkupiny({ s, nazvy, ted, poZmene }: { s: SkupinaChyb; nazvy: Map<string, string>; ted: Date; poZmene: () => void }) {
  const v = useNacteni(() => volej<VyskytChyby[]>("owner_chyby_vyskyty", { p_otisk: s.otisk, p_limit: 30 }), s.otisk);
  const [duvod, setDuvod] = useState(s.duvod ?? "");
  const [ignoruji, setIgnoruji] = useState(false);
  const [ukladam, setUkladam] = useState(false);
  const [zprava, setZprava] = useState<{ ton: "ok" | "problem"; text: string } | null>(null);
  const [klic, setKlic] = useState(novyKlic);

  const nastav = async (stav: StavChyby) => {
    setUkladam(true);
    const r = await volej<{ ok: boolean }>("owner_chyba_nastav_stav", { p_otisk: s.otisk, p_stav: stav, p_duvod: stav === "ignorovan" ? duvod : duvod || null, p_klic: klic });
    setUkladam(false);
    if ("data" in r) { setZprava({ ton: "ok", text: "Uloženo." }); setKlic(novyKlic()); setIgnoruji(false); poZmene(); }
    else setZprava({ ton: "problem", text: "chyba" in r ? r.chyba : "Funkce na serveru zatím není." });
  };

  // ID servisu se nečistí (UUID může obsahovat dlouhou řadu číslic) – zobrazuje se jen jako název.
  const vyskyty = (v.data ?? []).map((x) => ({ ...sanitizujHodnoty(x, 2000), serviceId: x.serviceId }));
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className="pv-mriz">
        <dl className="ow-fakta ow-fakta-uzke">
          <div><dt>Otisk</dt><dd className="ow-mono">{s.otisk}</dd></div>
          <div><dt>V evidenci od</dt><dd>{new Date(s.prvniVubec).toLocaleString("cs-CZ")}</dd></div>
          <div><dt>V období</dt><dd>{new Date(s.prvni).toLocaleString("cs-CZ")} – {new Date(s.posledni).toLocaleString("cs-CZ")}</dd></div>
          <div><dt>Místo v kódu</dt><dd className="ow-mono">{sanitizuj(s.zdroj, 120) || "–"}</dd></div>
          {s.servisuVubec > s.servisu && <div><dt>Celkem servisů (30 dní)</dt><dd>{s.servisuVubec}</dd></div>}
          {s.duvod && <div><dt>Důvod / poznámka</dt><dd>{sanitizuj(s.duvod, 300)}</dd></div>}
        </dl>
        <div>
          <div className="ow-dim" style={{ marginBottom: 4 }}>Dotčené servisy (posledních 5)</div>
          <div className="pv-akce">{s.servisy.length ? s.servisy.map((id) => <span key={id}><OdkazServisu id={id} nazvy={nazvy} /> · <a className="ow-dim" href={sestavHash({ sekce: "provoz", cast: "diagnostika", parametry: { s: id } })}>diagnostika</a></span>) : <span className="ow-dim">bez servisu (např. přihlášení)</span>}</div>
          <div className="ow-dim" style={{ margin: "10px 0 4px" }}>Stav řešení</div>
          <div className="pv-akce">
            {(s.stav !== "resi_se" || s.opakujeSe) && <button type="button" className="ow-btn" data-maly disabled={ukladam} onClick={() => void nastav("resi_se")}>{s.stav === "vyresen" || s.stav === "ignorovan" ? "Znovu otevřít" : "Řeší se"}</button>}
            {(s.stav !== "vyresen" || s.opakujeSe) && <button type="button" className="ow-btn" data-maly disabled={ukladam} onClick={() => void nastav("vyresen")}>Vyřešeno</button>}
            {s.stav !== "ignorovan" && <button type="button" className="ow-btn" data-maly disabled={ukladam} onClick={() => setIgnoruji((x) => !x)}>Ignorovat…</button>}
            {s.stav !== "novy" && <button type="button" className="ow-btn" data-maly data-tichy disabled={ukladam} onClick={() => void nastav("novy")}>Vrátit na nový</button>}
            <a className="ow-btn" data-maly href={sestavHash({ sekce: "provoz", cast: "incidenty", parametry: { novy: "1", otisk: s.otisk } })}>Založit incident</a>
          </div>
          {ignoruji && (
            <div className="pv-akce" style={{ marginTop: 8 }}>
              <input className="ow-input" style={{ flex: 1, minWidth: 200 }} value={duvod} onChange={(e) => setDuvod(e.target.value)} placeholder="Důvod ignorování (povinné, aspoň 5 znaků)" aria-label="Důvod ignorování" maxLength={1000} />
              <button type="button" className="ow-btn" data-hlavni data-maly disabled={ukladam || duvod.trim().length < 5} onClick={() => void nastav("ignorovan")}>Ignorovat</button>
            </div>
          )}
          {zprava && <p className="ow-hlaska" data-ton={zprava.ton} style={{ marginTop: 8 }}>{zprava.text}</p>}
        </div>
      </div>
      <div>
        <div className="ow-dim" style={{ marginBottom: 4 }}>Posledních {vyskyty.length} výskytů (vyčištěné, bez identifikace uživatele)</div>
        {v.nacitam && !v.data ? <Skelet sirka={240} /> : v.chyba ? <p className="ow-hlaska" data-ton="problem">{v.chyba}</p> : (
          <div className="ow-tabulka-obal">
            <table className="ow-tabulka" data-husta>
              <thead><tr><th>Kdy</th><th>Servis</th><th data-desktop>Platforma · verze</th><th>Hláška a technické detaily</th></tr></thead>
              <tbody>
                {vyskyty.map((x, i) => (
                  <tr key={i} style={{ cursor: "default" }}>
                    <td className="ow-num"><Cas iso={x.kdy} ted={ted} />{x.test && <span className="ow-stitek" style={{ marginLeft: 4 }}>test</span>}</td>
                    <td><OdkazServisu id={x.serviceId} nazvy={nazvy} /></td>
                    <td data-desktop className="ow-dim">{PLATFORMY[x.platforma ?? ""] ?? x.platforma ?? "–"} · {x.verze ?? "–"}</td>
                    <td style={{ whiteSpace: "normal" }}>
                      <div>{x.zprava}</div>
                      {(x.stack || Object.keys(x.kontext).length > 0) && (
                        <details><summary className="ow-dim" style={{ cursor: "pointer" }}>Technické detaily</summary>
                          {Object.keys(x.kontext).length > 0 && <pre className="pv-pre">{Object.entries(x.kontext).map(([k, h]) => `${k}: ${h}`).join("\n")}</pre>}
                          {x.stack && <pre className="pv-pre" style={{ marginTop: 6 }}>{x.stack}</pre>}
                        </details>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
