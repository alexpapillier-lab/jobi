/**
 * Detail servisu → Aktivita a analytika. Každé číslo má definici, zdroj,
 * období a úplnost (title u názvu); co nemáme, je „nedostupné“, ne nula.
 */
import { Fragment, useMemo, useState } from "react";
import type { SouhrnServisu } from "../prehled";
import { nastavParametry, type Cesta } from "../smerovani";
import { cislo, datum, predCasem, zmena } from "../format";
import { Kpi, Neni, Prazdno, Skelet, Stav } from "../ui";
import { Graf } from "../Graf";
import type { AdminData } from "../data";
import { useAnalytikaServisu } from "../analytika/hooky";
import { useSamoObnova } from "../samoObnova";
import { NAZEV_OBDOBI, NAZEV_SESKUPENI, OBDOBI, aktivnichDni, denPraha, jeObdobi, radaZeDnu, obdobiAPredtim, seskup, seskupeniProObdobi, type Obdobi, type Seskupeni } from "../analytika/rady";
import { NAZEV_STAVU, tvar, type FunkceServisu, type StavFunkce } from "../analytika/funkce";
import { chybiVNastaveni, fazeCyklu, krokyCyklu } from "../analytika/cyklus";
import { NAZEV_OBLASTI, celkovyStav, signalyDetailu } from "../analytika/signaly";
import type { AnalytikaServisu as Data, Kontext, Rada } from "../analytika/zdroj";

const DEN = 86_400_000;
const METRIKY = { zalozene: "Založené zakázky", dokoncene: "Dokončené zakázky", ukony: "Úkony v zakázkách" } as const;
type Metrika = keyof typeof METRIKY;

const TON_STAVU: Record<StavFunkce, "ok" | "pozor" | "klid" | "problem"> = { pouziva: "ok", bez_naroku: "klid", vypnuto: "klid", nenastaveno: "pozor", bez_pouziti: "klid", nevime: "klid" };

function ano(v: boolean | null) {
  return v === null ? <Neni proc="Údaj se nepodařilo zjistit" /> : v ? "ano" : <span className="ow-dim">ne</span>;
}

export function AnalytikaServisu({ id, s, data, cesta, kontext }: { id: string; s: SouhrnServisu; data: AdminData; cesta: Cesta; kontext: Kontext }) {
  const p = cesta.parametry ?? {};
  const obdobi: Obdobi = jeObdobi(p.obdobi) ? (Number(p.obdobi) as Obdobi) : 30;
  const metrika: Metrika = (p.metrika as Metrika) in METRIKY ? (p.metrika as Metrika) : "zalozene";
  const pripraveno = !!data.nacteno;
  const a = useAnalytikaServisu(id, obdobi, kontext, pripraveno);
  const [otevrena, setOtevrena] = useState<string | null>(null);
  useSamoObnova(a.data?.nacteno ?? null, a.nacitam, a.obnov);
  const ted = a.data?.nacteno ?? new Date();

  return (
    <>
      <div className="ow-lista" style={{ marginBottom: 14 }}>
        <div className="ow-segment" role="group" aria-label="Období">
          {OBDOBI.map((o) => <button key={o} type="button" aria-pressed={obdobi === o} onClick={() => nastavParametry(cesta, { obdobi: o === 30 ? null : String(o) })}>{NAZEV_OBDOBI[o]}</button>)}
        </div>
        <span className="ow-lista-pocet" />
        <button type="button" className="ow-btn" onClick={a.obnov} disabled={a.nacitam} title={a.data ? `Obnovuje se samo každou minutu (naposledy ${a.data.nacteno.toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" })})` : undefined}>{a.nacitam && !a.data ? "Načítám…" : "Obnovit"}</button>
      </div>

      {a.chyba ? <div className="ow-box"><Prazdno nadpis="Analytiku se nepodařilo načíst">{a.chyba}</Prazdno></div>
        : <Obsah id={id} s={s} data={data} a={a.data} obdobi={obdobi} metrika={metrika} cesta={cesta} ted={ted} otevrena={otevrena} setOtevrena={setOtevrena} />}
    </>
  );
}

function Obsah({ id, s, data, a, obdobi, metrika, cesta, ted, otevrena, setOtevrena }: {
  id: string; s: SouhrnServisu; data: AdminData; a: Data | null; obdobi: Obdobi; metrika: Metrika; cesta: Cesta; ted: Date; otevrena: string | null; setOtevrena: (v: string | null) => void;
}) {
  const nacitam = !a;
  const rady = useMemo(() => {
    if (!a) return null;
    const dni = a.dniRady;
    const r = (c: Rada) => (c ? { ...radaZeDnu(c.dny, ted, dni), uplne: c.uplne } : null);
    const ukony = a.cinnost ? { ...radaZeDnu(a.cinnost.dny, ted, obdobi), uplne: a.cinnost.uplne } : null;
    return { zalozene: r(a.zalozene), dokoncene: r(a.dokoncene), ukony };
  }, [a, ted, obdobi]);

  const zal = rady?.zalozene, dok = rady?.dokoncene, uk = rady?.ukony;
  const vObdobi = (x: typeof zal) => (x && x.uplne ? obdobiAPredtim(x.hodnoty, obdobi) : null);
  const zalO = vObdobi(zal), dokO = vObdobi(dok);
  const tyden = zal?.uplne ? obdobiAPredtim(zal.hodnoty, 7) : null;
  const mesic = zal?.uplne ? obdobiAPredtim(zal.hodnoty, 30) : null;
  const aktivniDny = uk?.uplne ? aktivnichDni(uk.hodnoty) : null;
  const lide = a?.cinnost?.uplne ? a.cinnost.lide : null;
  const posledni = useMemo(() => {
    if (!a) return null;
    const kandidati: { kdy: string; co: string }[] = [];
    if (a.cinnost?.posledni) kandidati.push({ kdy: a.cinnost.posledni, co: "úkon v zakázce" });
    if (a.zalozene?.posledni) kandidati.push({ kdy: a.zalozene.posledni, co: "založení zakázky" });
    if (a.dokoncene?.posledni) kandidati.push({ kdy: a.dokoncene.posledni, co: "dokončení zakázky" });
    for (const f of a.funkce) if (f.pouziti && "posledni" in f.pouziti && f.pouziti.posledni && f.funkce.id !== "zakazky") kandidati.push({ kdy: f.pouziti.posledni, co: f.funkce.nazev.toLowerCase() });
    return kandidati.sort((x, y) => (x.kdy < y.kdy ? 1 : -1))[0] ?? null;
  }, [a]);

  const stariDni = a?.cyklus.zalozen ? Math.floor((ted.getTime() - new Date(a.cyklus.zalozen).getTime()) / DEN) : null;
  const kroky = useMemo(() => (a ? krokyCyklu(a.cyklus, { clenu: s.clenu, plati: s.obchod === "platici" ? true : s.obchod === "interni" || s.obchod === "testovaci" ? null : false, dnyZakazek: a.zalozene?.uplne ? a.zalozene.dny : null, ted }) : null), [a, s.clenu, s.obchod, ted]);
  const naroky = data.naroky.filter((n) => n.service_id === id);
  const limitClenu = naroky.find((n) => n.module === "members" && n.active)?.quota ?? null;
  const signaly = useMemo(() => (a ? signalyDetailu(s, a, { clenu: s.clenu, limitClenu, onboardingChybi: kroky ? chybiVNastaveni(kroky) : null, stariDni }, ted) : []), [a, s, limitClenu, kroky, stariDni, ted]);
  const stav = celkovyStav(signaly);

  const neuplne = "Data přesahují rozpočet čtení v prohlížeči – údaj se neukazuje, dokud nebude serverová agregace.";
  const zdrojZak = "Zdroj: tabulka zakázek (čas založení), bez ukázkových a smazaných.";
  const zm = (x: { ted: number; predtim: number | null } | null) => (x && x.predtim !== null ? zmena(x.ted, x.predtim) : null);
  const vyber = (m: Metrika) => nastavParametry(cesta, { metrika: m === "zalozene" ? null : m });

  const graf = metrika === "ukony" ? uk : metrika === "dokoncene" ? dok : zal;
  const moznosti = seskupeniProObdobi(obdobi);
  const po: Seskupeni = moznosti.includes(cesta.parametry?.po as Seskupeni) ? (cesta.parametry!.po as Seskupeni) : obdobi === 365 ? "mesic" : obdobi === 90 ? "tyden" : "den";
  const body = graf ? seskup(graf.dny.slice(-obdobi), graf.hodnoty.slice(-obdobi), po) : null;
  // Předchozí stejně dlouhé období (jen u řad, které ho mají načtené); úkony se načítají jen za období.
  const predtimBody = graf && metrika !== "ukony" && graf.dny.length >= 2 * obdobi
    ? seskup(graf.dny.slice(-2 * obdobi, -obdobi), graf.hodnoty.slice(-2 * obdobi, -obdobi), po) : null;
  const predtim = predtimBody && body && predtimBody.length === body.length ? predtimBody.map((b) => b.hodnota) : null;
  const soucet = body ? body.reduce((x, b) => x + b.hodnota, 0) : null;
  const soucetPred = predtimBody ? predtimBody.reduce((x, b) => x + b.hodnota, 0) : null;
  const jednotkaGrafu = (n: number) => tvar(n, metrika === "ukony" ? ["úkon", "úkony", "úkonů"] : metrika === "dokoncene" ? ["dokončená zakázka", "dokončené zakázky", "dokončených zakázek"] : ["zakázka", "zakázky", "zakázek"]);

  return (
    <>
      <div className="ow-kpis" data-sest>
        <Kpi nazev="Poslední doložená aktivita" nacitam={nacitam} hodnota={posledni ? predCasem(posledni.kdy, ted) : "–"} neni={a && !posledni ? "Žádná doložená" : null}
          napoveda="Nejnovější záznam z historie zakázek, založení/dokončení zakázky nebo použití funkce. Není to přihlášení – přihlášení se neeviduje." poznamka={posledni ? posledni.co : ""} />
        <Kpi nazev="Aktivní dny" nacitam={nacitam} hodnota={aktivniDny !== null ? `${aktivniDny} z ${obdobi}` : "–"} neni={a && aktivniDny === null ? (uk && !uk.uplne ? "Neúplné" : "Nedostupné") : null}
          napoveda={`Dny (pražský čas) s aspoň jedním úkonem v zakázkách za ${NAZEV_OBDOBI[obdobi]}. Zdroj: historie zakázek, bez úkonů majitele Jobi.`} poznamka="dny s úkonem v zakázkách" />
        <Kpi nazev="Založené zakázky" nacitam={nacitam} hodnota={zalO ? cislo(zalO.ted) : "–"} neni={a && !zalO ? (zal && !zal.uplne ? "Neúplné" : "Nedostupné") : null}
          napoveda={`Za ${NAZEV_OBDOBI[obdobi]}. ${zdrojZak}`} poznamka={<TrendPoznamka z={zm(zalO)} text="proti předchozímu období" />} />
        <Kpi nazev="Dokončené zakázky" nacitam={nacitam} hodnota={dokO ? cislo(dokO.ted) : "–"} neni={a && !dokO ? (dok && !dok.uplne ? "Neúplné" : "Nedostupné") : null}
          napoveda={`Zakázky s časem dokončení v období ${NAZEV_OBDOBI[obdobi]}. Zdroj: tabulka zakázek (completed_at).`} poznamka={<TrendPoznamka z={zm(dokO)} text="proti předchozímu období" />} />
        <Kpi nazev="Aktivní členové" nacitam={nacitam} hodnota={lide !== null ? `${lide}${s.clenu ? ` z ${s.clenu}` : ""}` : "–"} neni={a && lide === null ? "Nedostupné" : null}
          napoveda={`Lidé, kteří za ${NAZEV_OBDOBI[obdobi]} udělali aspoň jeden úkon v zakázce. Zdroj: historie zakázek (kdo změnil). Kdo jen prohlíží, se nepočítá.`} poznamka="s úkonem v zakázkách" />
        <Kpi nazev="Týden / měsíc" nacitam={nacitam} hodnota={<span className="ow-num">{tyden ? `${tyden.ted} / ${mesic?.ted ?? "–"}` : "–"}</span>} neni={a && !tyden ? "Nedostupné" : null}
          napoveda="Založené zakázky za posledních 7 a 30 dní a změna proti předchozím 7 a 30 dnům." poznamka={<>{zm(tyden) ? <span className="ow-trend" data-smer={zm(tyden)!.smer}>{zm(tyden)!.text}</span> : "–"} · {zm(mesic) ? <span className="ow-trend" data-smer={zm(mesic)!.smer}>{zm(mesic)!.text}</span> : "–"}</>} />
      </div>

      <div className="ow-grid" style={{ marginTop: 16 }}>
        <section className="ow-box" style={{ gridColumn: "span 8" }}>
          <div className="ow-box-hlava">
            <div className="ow-segment" data-maly role="group" aria-label="Metrika grafu">
              {(Object.keys(METRIKY) as Metrika[]).map((m) => <button key={m} type="button" aria-pressed={metrika === m} onClick={() => vyber(m)}>{METRIKY[m]}</button>)}
            </div>
            {moznosti.length > 1 && (
              <div className="ow-segment" data-maly role="group" aria-label="Seskupení grafu" style={{ marginLeft: "auto" }}>
                {moznosti.map((m) => <button key={m} type="button" aria-pressed={po === m} onClick={() => nastavParametry(cesta, { po: m })}>{NAZEV_SESKUPENI[m]}</button>)}
              </div>
            )}
          </div>
          {nacitam ? <div style={{ padding: 14 }}><Skelet sirka={420} /></div>
            : !graf ? <Prazdno nadpis="Data nejsou k dispozici">Zdroj se nepodařilo načíst. Chybějící data nejsou nula – graf se proto nekreslí.</Prazdno>
            : !graf.uplne ? <Prazdno nadpis="Neúplná data">{neuplne}</Prazdno>
            : soucet === 0 && !soucetPred ? <Prazdno nadpis="Nulová aktivita">Za {NAZEV_OBDOBI[obdobi]} žádný záznam. To je doložená nula, ne chybějící data.</Prazdno>
            : <Graf body={body!} predtim={predtim} jednotka={jednotkaGrafu} mesicne={po === "mesic"} popisPredtim="předchozí období" />}
          <dl className="ow-fakta" style={{ borderTop: "1px solid var(--ow-line-soft)" }}>
            <div><dt>Součet za {NAZEV_OBDOBI[obdobi]}</dt><dd className="ow-num">{soucet !== null && graf?.uplne ? cislo(soucet) : "–"}{soucetPred !== null && soucet !== null && graf?.uplne && <> · předtím {cislo(soucetPred)} {(() => { const z = zmena(soucet, soucetPred); return z ? <span className="ow-trend" data-smer={z.smer}>{z.text}</span> : null; })()}</>}</dd></div>
            <div><dt>Úplnost</dt><dd>{graf ? (graf.uplne ? "úplná (načteno vše za období)" : "neúplná") : "–"}</dd></div>
          </dl>
          <details className="ow-definice">
            <summary>Definice a zdroj</summary>
            <p>{metrika === "zalozene" ? "Zakázky založené v daný den (pražský čas), bez ukázkových a smazaných." : metrika === "dokoncene" ? "Zakázky s časem dokončení v daný den (pražský čas)." : "Záznamy v historii zakázek (vytvoření, změny, smazání) – bez úkonů majitele Jobi."} Sloupec bez záznamu je skutečná nula; když data chybí, graf se nekreslí vůbec. Týdny jdou po 7 dnech od dneška, měsíce podle kalendáře; neúplný týden nebo měsíc je šrafovaný.{predtim ? " Modrá čárka = stejný sloupec v předchozím stejně dlouhém období." : ""}</p>
            <p>Zdroj: <span className="ow-mono">{metrika === "ukony" ? "ticket_history.created_at" : metrika === "dokoncene" ? "tickets.completed_at" : "tickets.created_at"}</span>{a?.zdroj === "server" ? " (serverová agregace)" : ""}.</p>
          </details>
        </section>

        <section className="ow-box" style={{ gridColumn: "span 4" }}>
          <div className="ow-box-hlava">Zdraví a doporučené kroky {a && <Stav ton={stav.vaha === "ok" ? "ok" : stav.vaha === "problem" ? "problem" : "pozor"}>{stav.text}</Stav>}</div>
          {nacitam ? <div style={{ padding: 14 }}><Skelet sirka={200} /></div>
            : signaly.length === 0 ? <Prazdno nadpis="Bez varovných signálů">Platby, aktivita, nastavení i chyby jsou v pořádku podle pravidel níže.</Prazdno>
            : signaly.map((g) => (
              <div key={g.id} className="ow-row" style={{ alignItems: "flex-start", paddingTop: 10, paddingBottom: 10 }}>
                <span className="ow-tecka" data-ton={g.vaha === "info" ? "klid" : g.vaha} style={{ marginTop: 5 }} />
                <span className="ow-row-text" data-zalom title={`Pravidlo: ${g.pravidlo}`}><b>{g.nazev}</b><small>{NAZEV_OBLASTI[g.oblast]} · {g.duvod}</small></span>
                {g.akce && <a className="ow-btn" href={g.akce.href}>{g.akce.text}</a>}
              </div>
            ))}
          <div className="ow-box-pata ow-dim" style={{ fontSize: 12 }}>Signály vycházejí z pevných pravidel (najetím na signál se ukáže). Skóre 0–100 záměrně nepoužíváme – zatím na něj není dost historie.</div>
        </section>

        <section className="ow-box" style={{ gridColumn: "span 12" }}>
          <div className="ow-box-hlava">Využití funkcí <span>nárok · zapnuto · nastavení · doložené použití za {NAZEV_OBDOBI[obdobi]}</span></div>
          {nacitam ? <div style={{ padding: 14 }}><Skelet sirka={480} /></div> : (
            <div className="ow-tabulka-obal" style={{ border: 0, borderRadius: 0 }}>
              <table className="ow-tabulka" data-husta>
                <thead><tr><th>Funkce</th><th data-desktop>Nárok</th><th data-desktop>Zapnuto</th><th data-desktop>Nastavení</th><th className="ow-vpravo">Použití</th><th data-desktop>Naposledy</th><th>Stav</th></tr></thead>
                <tbody>
                  {a!.funkce.map((f) => (
                    <Fragment key={f.funkce.id}>
                      <tr onClick={() => setOtevrena(otevrena === f.funkce.id ? null : f.funkce.id)} aria-expanded={otevrena === f.funkce.id}>
                        <td className="ow-nazev">{f.funkce.nazev}<span className="ow-dim" data-desktop style={{ marginLeft: 8, fontWeight: 400 }}>{f.funkce.skupina}</span></td>
                        <td data-desktop>{f.narok === null ? <span className="ow-dim">základ</span> : ano(f.narok)}</td>
                        <td data-desktop>{f.funkce.aktivace ? ano(f.aktivni) : <span className="ow-dim">–</span>}</td>
                        <td data-desktop>{f.funkce.konfigurace ? ano(f.nastaveno) : <span className="ow-dim">–</span>}</td>
                        <td className="ow-vpravo"><Pouziti f={f} /></td>
                        <td data-desktop>{f.pouziti && "posledni" in f.pouziti && f.pouziti.posledni ? predCasem(f.pouziti.posledni, ted) : f.pouziti && "pocet" in f.pouziti ? <span className="ow-dim">nikdy</span> : <Neni />}</td>
                        <td><Stav ton={TON_STAVU[f.stav]}>{NAZEV_STAVU[f.stav]}</Stav></td>
                      </tr>
                      {otevrena === f.funkce.id && (
                        <tr className="ow-rozbaleno"><td colSpan={7}>
                          <dl className="ow-fakta">
                            <div><dt>Nárok · zapnuto · nastaveno</dt><dd>{f.narok === null ? "v základu" : f.narok ? "nárok má" : "bez nároku"} · {f.funkce.aktivace ? (f.aktivni === null ? "nevíme" : f.aktivni ? "zapnuto" : "vypnuto") : "nezapíná se"} · {f.funkce.konfigurace ? (f.nastaveno === null ? "nevíme" : f.nastaveno ? "nastaveno" : "nenastaveno") : "bez nastavení"}</dd></div>
                            <div><dt>Jednotka použití</dt><dd>{f.funkce.mira.definice}</dd></div>
                            <div><dt>Zdroj</dt><dd className="ow-mono">{f.funkce.mira.tabulka}.{f.funkce.mira.cas}</dd></div>
                            {f.funkce.aktivace && <div><dt>Zapnuto znamená</dt><dd>{f.funkce.aktivace.popis}</dd></div>}
                            {f.funkce.konfigurace && <div><dt>Nastavení znamená</dt><dd>{f.funkce.konfigurace.popis}</dd></div>}
                            <div><dt>Naposledy</dt><dd>{f.pouziti && "posledni" in f.pouziti && f.pouziti.posledni ? datum(f.pouziti.posledni) : "–"}</dd></div>
                          </dl>
                        </td></tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="ow-box-pata ow-dim" style={{ fontSize: 12 }}>„Bez použití v období“ znamená doloženou nulu. „Nedostupné“ = data nemáme; nehodnotí se jako nepoužívané. Kliknutím na řádek se ukáže definice.</div>
        </section>

        <section className="ow-box" id="cyklus" style={{ gridColumn: "span 7" }}>
          <div className="ow-box-hlava">Životní cyklus {kroky && <span>{fazeCyklu(kroky)}</span>}</div>
          {!kroky ? <div style={{ padding: 14 }}><Skelet sirka={300} /></div> : (
            <ol className="ow-kroky">
              {kroky.map((k) => (
                <li key={k.id} data-stav={k.stav}>
                  <i aria-hidden="true" />
                  <div>
                    <b>{k.nazev}{k.volitelny && <span className="ow-stitek" style={{ marginLeft: 8 }}>volitelné</span>}</b>
                    <small>{k.kdy ? `${datum(k.kdy)} · ` : ""}{k.stav === "nevime" ? "nedostupné" : k.popis}</small>
                    {k.podkroky && (
                      <ul>{k.podkroky.map((p) => <li key={p.nazev} data-hotovo={p.hotovo ? "" : undefined}>{p.hotovo ? "✓" : "○"} {p.nazev}{p.volitelny ? " (volitelné)" : ""}{p.kdy ? <span className="ow-dim"> · {datum(p.kdy)}</span> : null}</li>)}</ul>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="ow-box" style={{ gridColumn: "span 5" }}>
          <div className="ow-box-hlava">Platformy a verze</div>
          {nacitam ? <div style={{ padding: 14 }}><Skelet sirka={200} /></div> : (
            <>
              <dl className="ow-fakta">
                <Clenove c={a!.clenove ?? null} clenu={s.clenu} ted={ted} />
                <div><dt>Platformy v hlášení chyb</dt><dd>{a!.platformy === null ? <Neni proc="Hlášení chyb se nepodařilo načíst" /> : a!.platformy.length ? a!.platformy.map((x) => `${x.platforma} (${x.pocet}×)`).join(", ") : <span className="ow-dim">žádné hlášení v období</span>}</dd></div>
                <div><dt>Verze v hlášení chyb</dt><dd>{a!.verze && a!.verze.length ? a!.verze.map((x) => `${x.verze} (${x.pocet}×)`).join(", ") : <span className="ow-dim" title="Sloupec verze v hlášení chyb je dnes prázdný – aplikace verzi neposílá.">neevidováno</span>}</dd></div>
                <div><dt>Hlášení chyb za 24 h</dt><dd className="ow-num">{cislo(s.chyb24h)}</dd></div>
              </dl>
              <div className="ow-box-pata ow-dim" style={{ fontSize: 12 }}>Otevřená aplikace: člen se zapíše nejvýš jednou denně (den, platforma, verze – žádné kliky ani obsah, mazání po 400 dnech). Hlášení chyb za {NAZEV_OBDOBI[obdobi]} jsou zvlášť: servis bez chyb tam nic nemá.</div>
            </>
          )}
        </section>
      </div>
    </>
  );
}

function TrendPoznamka({ z, text }: { z: ReturnType<typeof zmena>; text: string }) {
  if (!z) return <>bez srovnání</>;
  return <><span className="ow-trend" data-smer={z.smer}>{z.text}</span> {text}</>;
}

function Pouziti({ f }: { f: FunkceServisu }) {
  if (!f.pouziti) return <Neni />;
  if ("chyba" in f.pouziti) return <Neni proc={f.pouziti.chyba} />;
  return <span className="ow-num" title={f.funkce.mira.definice}>{cislo(f.pouziti.pocet)} <span className="ow-dim">{tvar(f.pouziti.pocet, f.funkce.mira.jednotka)}</span></span>;
}

/** Telemetrie členů: kolik členů mělo aplikaci otevřenou, na čem a v jaké verzi (bez jmen). */
function Clenove({ c, clenu, ted }: { c: { den: string; platforma: string | null; verze: string | null }[] | null; clenu: number | null; ted: Date }) {
  if (c === null) return <div><dt>Otevřená aplikace</dt><dd><Neni proc="Telemetrie ještě není na serveru (migrace 20261218140000) nebo se nenačetla" /></dd></div>;
  if (!c.length) return <div><dt>Otevřená aplikace</dt><dd><span className="ow-dim">zatím nikdo nezapsán</span></dd></div>;
  const dnes = denPraha(ted);
  const za7 = denPraha(new Date(ted.getTime() - 6 * 86_400_000));
  const posledni = c.map((x) => x.den).sort().at(-1)!;
  const tyden = c.filter((x) => x.den >= za7).length;
  const secti = (k: "platforma" | "verze") => {
    const m = new Map<string, number>();
    for (const x of c) { const v = x[k]; if (v) m.set(v, (m.get(v) ?? 0) + 1); }
    return [...m].sort((a, b) => b[1] - a[1]).map(([v, n]) => `${v} (${n})`).join(", ") || "–";
  };
  return (
    <>
      <div><dt>Otevřená aplikace</dt><dd>{posledni === dnes ? "dnes" : datum(posledni)} · <span className="ow-num">{tyden}</span>{clenu ? ` z ${clenu}` : ""} členů za 7 dní</dd></div>
      <div><dt>Platformy členů</dt><dd>{secti("platforma")}</dd></div>
      <div><dt>Verze u členů</dt><dd>{secti("verze")}</dd></div>
    </>
  );
}
