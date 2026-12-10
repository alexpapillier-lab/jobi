/**
 * Peníze → Provize → Statistiky. Jen čte (provize_statistiky, provize_cekajici);
 * výpočet provizí ani sazby se tu nemění. Pravidla a součty: statistiky.ts.
 * Servisy: jen ty se zapnutými provizemi a s řádky (vybírá databázová funkce).
 */
import { useMemo, type ReactNode } from "react";
import { cislo, kc, zmena } from "../format";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { Kpi, Prazdno, Skelet } from "../ui";
import { Graf } from "../Graf";
import { csvBunka } from "../csv";
import { mesicZData, posunMesic, type Mesic } from "../finance/model";
import {
  DIMENZE, DRUHY_OBDOBI, filtrujServisy, kcZ, mesiceOd, nacistOd, nazevObdobi, nazevSrovnani, obdobiPro, obdobiZParametru, penize as spoctiPenize,
  poMesicich, posunObdobi, postrehy as sestavPostrehy, radkyExportu, rozklad, rozkladSedi, rozpad, souhrn, srovnavaci, tempo as spoctiTempo, zkratRozpad,
  type Dimenze, type Porovnani, type Skupina,
} from "./statistiky";
import { useStatistikyProvizi } from "./statistikyData";

const MESICE = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];
const nazevMesice = (m: Mesic) => { const [r, mm] = m.split("-").map(Number); return `${MESICE[mm - 1]} ${r}`; };
const velke = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const kcH = (hal: number) => kc(kcZ(hal));
const kcHZn = (hal: number) => `${hal > 0 ? "+" : hal < 0 ? "−" : ""}${kc(Math.abs(kcZ(hal)))}`;
const procenta = (x: number | null, des = 1) => (x === null ? "–" : `${(x * 100).toLocaleString("cs-CZ", { maximumFractionDigits: des, minimumFractionDigits: des })} %`);
const posledniDen = (m: Mesic) => { const [r, mm] = m.split("-").map(Number); return `${m}-${String(new Date(r, mm, 0).getDate()).padStart(2, "0")}`; };

function Trend({ ted, pred }: { ted: number; pred: number | null }) {
  const z = zmena(ted, pred);
  return z ? <span className="ow-trend" data-smer={z.smer}>{z.text}</span> : null;
}

export function StatistikyProvizi({ cesta, dnes }: { cesta: Cesta; dnes: Date }) {
  const par = cesta.parametry ?? {};
  const porovnani: Porovnani = par.sp === "loni" ? "loni" : "minule";
  const o = useMemo(() => obdobiZParametru(par.so, par.sm, dnes), [par.so, par.sm, dnes]);
  const pred = useMemo(() => srovnavaci(o, porovnani), [o, porovnani]);
  const dim: Dimenze = DIMENZE.some((d) => d.id === par.sd) ? (par.sd as Dimenze) : "servis";
  const tento = mesicZData(dnes);
  const st = useStatistikyProvizi(nacistOd(o), dnes);
  const nastav = (z: Record<string, string | null>) => nastavParametry(cesta, z);

  const vyberServisu = par.ss ? par.ss.split(",").filter(Boolean) : [];
  const data = st.data;
  const ss = par.ss ?? "";
  const d = useMemo(() => {
    if (!data) return null;
    const vyber = ss.split(",").filter((id) => data.servisy.some((s) => s.id === id));
    return filtrujServisy(data, vyber);
  }, [data, ss]);

  const v = useMemo(() => {
    if (!d) return null;
    const ted = souhrn(d.radky, o), predS = souhrn(d.radky, pred);
    const konecGrafu = o.do > tento ? tento : o.do;
    const mesice = mesiceOd(posunMesic(konecGrafu, -11), konecGrafu);
    const rada = poMesicich(d.radky, mesice), radaLoni = poMesicich(d.radky, mesice.map((m) => posunMesic(m, -12)));
    const prvni = d.radky.length ? d.radky[0].zapsanoAt.slice(0, 7) : null;
    const pen = spoctiPenize(d, mesiceOd(posunMesic(konecGrafu, -5), konecGrafu), dnes);
    const penGraf = spoctiPenize(d, mesice, dnes);
    const rozpady = (["servis", "pobocka", "znacka", "oprava"] as Dimenze[]).map((x) => ({ dim: x, ted: rozpad(d.radky, o, x, d.servisy), pred: rozpad(d.radky, pred, x, d.servisy) }));
    return {
      ted, pred: predS, mesice, rada, radaLoni, prvni, pen, penGraf, rozpady,
      tempo: spoctiTempo(d.radky, dnes),
      postrehy: sestavPostrehy({ ted, pred: predS, srovnani: `ve srovnání ${nazevSrovnani(pred)}`, rozpady: rozpady.filter((r) => r.dim !== "pobocka" || d.servisy.length > 1 || r.ted.length > 1), penize: pen }),
    };
  }, [d, o, pred, tento, dnes]);

  if (st.chyba && !st.data) return <div className="ow-box"><Prazdno nadpis="Statistiky provizí se nepodařilo načíst">{st.chyba} <button type="button" className="ow-btn" data-maly onClick={st.obnov}>Zkusit znovu</button></Prazdno></div>;
  if (st.data && st.data.servisy.length === 0) return <div className="ow-box"><Prazdno nadpis="Žádný servis nemá zapnuté provize s řádky">Statistiky ukazují jen servisy, které mají provize zapnuté a aspoň jeden spočtený řádek.</Prazdno></div>;

  const exportovat = () => {
    if (!d || !v) return;
    const radky = radkyExportu(d, mesiceOd(posunMesic(v.mesice[v.mesice.length - 1], -23), v.mesice[v.mesice.length - 1]));
    const text = "﻿" + radky.map((r) => r.map((c) => csvBunka(c)).join(";")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    a.download = `jobi-provize-${v.mesice[0]}_${v.mesice[v.mesice.length - 1]}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const dalsiOk = posunObdobi(o, 1).do <= tento || (o.druh !== "mesic" && posunObdobi(o, 1).od <= tento);
  const t = v?.ted, p = v?.pred;

  return (
    <div className="pv-st" aria-busy={st.nacitam}>
      <div className="pv-st-lista">
        <div className="ow-chips" role="group" aria-label="Délka období">
          {DRUHY_OBDOBI.map((x) => <button key={x.id} type="button" className="ow-chip" aria-pressed={o.druh === x.id} onClick={() => nastav({ so: x.id === "mesic" ? null : x.id, sm: obdobiPro(x.id, o.do).do > tento ? tento : obdobiPro(x.id, o.do).do })}>{x.nazev}</button>)}
        </div>
        <div className="pv-st-krok" role="group" aria-label="Období">
          <button type="button" className="ow-btn" data-maly aria-label="Předchozí období" onClick={() => nastav({ sm: posunObdobi(o, -1).do })}>‹</button>
          <b aria-live="polite">{nazevObdobi(o)}</b>
          <button type="button" className="ow-btn" data-maly aria-label="Další období" disabled={!dalsiOk} onClick={() => { const n = posunObdobi(o, 1); nastav({ sm: n.do > tento ? tento : n.do }); }}>›</button>
        </div>
        <label className="pv-st-porovnani"><span className="ow-dim">Porovnat</span>
          <select className="ow-input" value={porovnani} onChange={(e) => nastav({ sp: e.target.value === "loni" ? "loni" : null })} aria-label="Porovnat s">
            <option value="minule">{nazevSrovnani(srovnavaci(o, "minule"))}</option>
            {o.druh !== "rok" && o.druh !== "12m" && <option value="loni">{nazevSrovnani(srovnavaci(o, "loni"))}</option>}
          </select>
        </label>
        <button type="button" className="ow-btn" data-maly onClick={exportovat} disabled={!v} title="Měsíce × servisy za 24 měsíců: spočteno, zakázek, vyúčtováno, doloženo (CSV)">Export CSV</button>
      </div>
      {st.data && st.data.servisy.length > 1 && (
        <div className="ow-chips pv-st-servisy" role="group" aria-label="Servisy">
          <button type="button" className="ow-chip" aria-pressed={vyberServisu.length === 0} onClick={() => nastav({ ss: null })}>Všechny servisy</button>
          {st.data.servisy.map((s) => <button key={s.id} type="button" className="ow-chip" aria-pressed={vyberServisu.includes(s.id)} onClick={() => nastav({ ss: vyberServisu.includes(s.id) && vyberServisu.length === 1 ? null : s.id })}>{s.nazev}</button>)}
        </div>
      )}

      <div className="ow-kpis pv-st-kpis">
        <Kpi nazev="Spočtená provize" nacitam={!t} hodnota={t && kcH(t.spocteno)} poznamka={t && p && <><Trend ted={t.spocteno} pred={p.spocteno} /> předtím {kcH(p.spocteno)}</>}
          napoveda="Součet provize řádků zapsaných v období (den, kdy zakázka poprvé došla do sledovaného stavu), bez vyřazených. Včetně doplatků, ručních a měsíčních položek – stejné číslo jako „vypočteno“ v Ekonomice." />
        <Kpi nazev="Zakázek s provizí" nacitam={!t} hodnota={t && cislo(t.pocetZakazek)} poznamka={t && p && <><Trend ted={t.pocetZakazek} pred={p.pocetZakazek} /> předtím {cislo(p.pocetZakazek)}</>}
          napoveda="Zakázky zapsané v období s provizí větší než nula (bez doplatků, ručních a měsíčních položek a bez vyřazených)." />
        <Kpi nazev="Průměr na zakázku" nacitam={!t} hodnota={t && (t.prumer === null ? "–" : kcH(t.prumer))} poznamka={t && p && <><Trend ted={t.prumer ?? 0} pred={p.prumer} /> vč. doplatků</>}
          napoveda="(provize zakázek + doplatků) / zakázek s provizí. Bez ručních a měsíčních položek." />
        <Kpi nazev="Efektivní sazba" nacitam={!t} hodnota={t && procenta(t.efektivniSazba)} poznamka={t && <>smluvní {procenta(t.smluvniSazba)}</>}
          napoveda="Provize zakázek a doplatků / plná cena zakázek včetně vyloučených oprav. Smluvní = sazby servisů vážené plnou cenou. Rozdíl dělají hlavně vyloučené opravy." />
      </div>
      <div className="pv-st-mini">
        <Mini nazev="Vyúčtováno" hodnota={v ? kcH(sumaMesicu(v.penGraf.mesice, o, "vyuctovano")) : null} pozn="podle data vyúčtování" />
        <Mini nazev="Doloženo" hodnota={v ? kcH(sumaMesicu(v.penGraf.mesice, o, "dolozeno")) : null} pozn="přijaté peníze v období" />
        <Mini nazev="Čeká na doložení" hodnota={v ? kcH(v.pen.stari.do30 + v.pen.stari.do60 + v.pen.stari.nad60) : null} pozn={v && v.pen.stari.do60 + v.pen.stari.nad60 > 0 ? `${kcH(v.pen.stari.do60 + v.pen.stari.nad60)} déle než 30 dní` : "dnes"} ton={v && v.pen.stari.do60 + v.pen.stari.nad60 > 0 ? "pozor" : undefined} />
        <Mini nazev="Ušlo vyloučenými opravami" hodnota={t ? `≈ ${kcH(t.vylouceno)}` : null} pozn={t ? `${cislo(t.zakazekSVyloucenim)} zakázek` : ""} />
        <Mini nazev="Ke kontrole" hodnota={t ? cislo(t.keKontrole.pocet) : null} pozn={t ? (t.keKontrole.pocet ? `${kcH(t.keKontrole.provize)} zatím ve výpočtu` : "nic nečeká") : ""} ton={t && t.keKontrole.pocet ? "pozor" : undefined} />
      </div>

      {v && <TempoKarta t={v.tempo} cekajici={st.cekajici} />}

      <div className="pv-st-mriz">
        <section className="pv-st-karta pv-st-s7">
          <h2>Vývoj po měsících <span>{nazevMesice(v?.mesice[0] ?? o.do)} – {nazevMesice(v?.mesice[11] ?? o.do)}</span></h2>
          {!v ? <div style={{ padding: 16 }}><Skelet sirka={260} /></div> : (
            <Graf mesicne jednotka={() => "Kč"} popisPredtim="stejný měsíc loni"
              body={v.mesice.map((m, i) => ({ od: `${m}-01`, do: m === tento ? `${m}-${String(dnes.getDate()).padStart(2, "0")}` : posledniDen(m), hodnota: Math.round(kcZ(v.rada[i])), castecny: m === tento }))}
              predtim={v.prvni && v.prvni <= posunMesic(v.mesice[0], -12) ? v.radaLoni.map((x) => Math.round(kcZ(x))) : null} />
          )}
          <p className="pv-st-pozn">Spočtená provize podle měsíce zápisu. Značka u sloupce = stejný měsíc o rok dřív (jen když už tehdy data byla).</p>
        </section>
        <section className="pv-st-karta pv-st-s5">
          <h2>Co se změnilo <span>{nazevObdobi(o)} ve srovnání {nazevSrovnani(pred)}</span></h2>
          {!v ? <div style={{ padding: 16 }}><Skelet sirka={200} /></div> : v.postrehy.length === 0 ? <p className="pv-st-pozn">Žádná výrazná změna (prahy: 300 Kč nebo 5 % provize období a aspoň 10 %).</p> : (
            <ul className="pv-st-postrehy">
              {v.postrehy.map((x, i) => (
                <li key={i} data-typ={x.typ}><span aria-hidden="true">{x.typ === "up" ? "▲" : x.typ === "down" ? "▼" : "!"}</span>
                  <div><b>{x.nadpis}</b><small>{x.text}{x.akce && <> <a href={sestavHash({ ...cesta, parametry: x.akce === "kontrola" ? { f: "kontrola" } : {} })}>{x.akce === "kontrola" ? "Rozhodnout" : "Doložit"} →</a></>}</small></div></li>
              ))}
            </ul>
          )}
        </section>

        <section className="pv-st-karta pv-st-s6">
          <h2>Odkud provize je <span>{nazevObdobi(o)}</span></h2>
          <div className="ow-chips pv-st-dim" role="group" aria-label="Rozpad podle">
            {DIMENZE.filter((x) => x.id !== "servis" || (d?.servisy.length ?? 0) > 1 || dim === "servis").map((x) => <button key={x.id} type="button" className="ow-chip" aria-pressed={dim === x.id} onClick={() => nastav({ sd: x.id === "servis" ? null : x.id })}>{x.nazev}</button>)}
          </div>
          {!v ? <Skelet sirka={220} /> : <Rozpad sk={v.rozpady.find((r) => r.dim === dim)!.ted} pred={v.rozpady.find((r) => r.dim === dim)!.pred} celkem={v.ted.spocteno} dim={dim}
            onServis={dim === "servis" && (d?.servisy.length ?? 0) > 1 ? (id) => nastav({ ss: id }) : undefined} />}
          <p className="pv-st-pozn">{dim === "oprava" ? "Provize zakázky je rozpočítaná podle ceny započítaných oprav (na haléř). Počet = zakázky s touto opravou." : dim === "znacka" ? "Značka zařízení ze zakázky." : dim === "pobocka" ? "Pobočka zakázky." : "Podíl na spočtené provizi období."} Šipka = změna ve srovnání {nazevSrovnani(pred)}.</p>
        </section>
        <section className="pv-st-karta pv-st-s6">
          <h2>Od plné ceny ke spočtené provizi <span>{nazevObdobi(o)}</span></h2>
          {!t ? <Skelet sirka={220} /> : <Rozklad kroky={rozklad(t)} sedi={rozkladSedi(t)} />}
          <p className="pv-st-pozn">Plná cena = cena zakázky včetně vyloučených oprav, jak ji servis účtuje (DPH se nepřepočítává). Rozhodnutí u kontroly („plně“, vlastní částka) jsou v řádku vyloučených oprav.</p>
        </section>

        <section className="pv-st-karta pv-st-s12">
          <h2>Spočteno → vyúčtováno → doloženo <span>posledních 6 měsíců</span></h2>
          {!v ? <Skelet sirka={260} /> : <Penize p={v.pen} />}
        </section>
      </div>
      {st.nacitam && st.data && <p className="ow-dim pv-st-pozn" role="status">Načítám…</p>}
    </div>
  );
}

function sumaMesicu(m: readonly { mesic: Mesic; vyuctovano: number; dolozeno: number }[], o: { od: Mesic; do: Mesic }, k: "vyuctovano" | "dolozeno"): number {
  return m.filter((x) => x.mesic >= o.od && x.mesic <= o.do).reduce((a, x) => a + x[k], 0);
}

function Mini({ nazev, hodnota, pozn, ton }: { nazev: string; hodnota: string | null; pozn: ReactNode; ton?: "pozor" }) {
  return <div className="pv-st-minik" data-ton={ton}><span>{nazev}</span><b className="ow-num">{hodnota ?? <Skelet sirka={70} />}</b><small>{pozn}</small></div>;
}

function TempoKarta({ t, cekajici }: { t: ReturnType<typeof spoctiTempo>; cekajici: number | null }) {
  const podil = t.odhad ? Math.min(100, (t.zatim / t.odhad) * 100) : (t.den / t.dniVMesici) * 100;
  return (
    <section className="pv-st-karta pv-st-tempo" aria-label="Tento měsíc podle tempa">
      <h2>{velke(nazevMesice(t.mesic))} podle tempa <span>k {t.den}. dni z {t.dniVMesici}</span></h2>
      <div className="pv-st-tempo-mriz">
        <div><span>Zatím spočteno</span><b className="ow-num">{kcH(t.zatim)}</b>
          <i className="pv-st-pruh" aria-hidden="true"><i style={{ width: `${podil}%` }} /></i>
          <small>{t.odhad !== null ? <>odhad měsíce <b className="ow-num">≈ {kcH(t.odhad)}</b> (prosté tempo dní)</> : "na odhad je zatím málo dní"}</small></div>
        <div><span>Stejných {t.den} dní {nazevMesice(t.minuly.mesic).split(" ")[0]}u</span><b className="ow-num">{kcH(t.minuly.stejneDny)}</b><small><Trend ted={t.zatim} pred={t.minuly.stejneDny} /> celý {kcH(t.minuly.cely)}</small></div>
        <div><span>{velke(nazevMesice(t.loni.mesic))} k {t.den}. dni</span>{t.loni.maData ? <><b className="ow-num">{kcH(t.loni.stejneDny)}</b><small><Trend ted={t.zatim} pred={t.loni.stejneDny} /> celý {kcH(t.loni.cely)}</small></> : <><b>–</b><small>loni ještě bez dat</small></>}</div>
        <div><span>Rozpracované zakázky</span><b className="ow-num">{cekajici === null ? "–" : `≈ ${kc(cekajici)}`}</b><small>ještě nejsou ve sledovaném stavu · odhad</small></div>
      </div>
    </section>
  );
}

function Rozpad({ sk, pred, celkem, dim, onServis }: { sk: Skupina[]; pred: Skupina[]; celkem: number; dim: Dimenze; onServis?: (id: string) => void }) {
  const radky = zkratRozpad(sk, 8);
  const pm = new Map(pred.map((x) => [x.klic, x.castka]));
  const max = Math.max(1, ...radky.map((x) => Math.abs(x.castka)));
  if (radky.length === 0) return <p className="pv-st-pozn">V období nic.</p>;
  return (
    <ul className="pv-st-rozpad">
      {radky.map((x) => {
        const obsah = (
          <>
            <span className="pv-st-rn"><b>{x.nazev}</b><small>{celkem ? `${Math.round((x.castka / celkem) * 100)} %` : ""}{x.pocet ? ` · ${cislo(x.pocet)} ${dim === "oprava" ? "×" : "zak."}` : ""}{x.pocet && dim !== "oprava" && x.castka > 0 ? ` · ⌀ ${kcH(Math.round(x.castka / x.pocet))}` : ""}</small></span>
            <i className="pv-st-pruh" aria-hidden="true"><i style={{ width: `${Math.max(1, (Math.abs(x.castka) / max) * 100)}%` }} data-zaporne={x.castka < 0 ? "" : undefined} /></i>
            <span className="pv-st-rv"><b className="ow-num">{kcH(x.castka)}</b><Trend ted={x.castka} pred={x.klic.startsWith("~ostatni") ? null : pm.get(x.klic) ?? null} /></span>
          </>
        );
        return <li key={x.klic}>{onServis && x.servis ? <button type="button" onClick={() => onServis(x.servis!)} title="Zúžit statistiky na tento servis">{obsah}</button> : <div>{obsah}</div>}</li>;
      })}
    </ul>
  );
}

function Rozklad({ kroky, sedi }: { kroky: ReturnType<typeof rozklad>; sedi: boolean }) {
  const max = Math.max(1, ...kroky.map((k) => Math.abs(k.castka)));
  // Vodopád: každý krok začíná tam, kde skončil předchozí (základ a výsledek od nuly).
  const pozice = kroky.reduce<{ od: number; konec: number }[]>((acc, k) => {
    const bezi = acc.length ? acc[acc.length - 1].konec : 0;
    if (k.druh === "zaklad" || k.druh === "vysledek") return [...acc, { od: 0, konec: k.castka }];
    return [...acc, { od: k.castka < 0 ? bezi + k.castka : bezi, konec: bezi + k.castka }];
  }, []);
  return (
    <>
      <ul className="pv-st-rozklad">
        {kroky.map((k, i) => {
          const od = pozice[i].od, sirka = Math.abs(k.castka);
          return (
            <li key={i} data-druh={k.druh}>
              <span>{k.nazev}</span>
              <i aria-hidden="true"><i style={{ left: `${(Math.max(0, od) / max) * 100}%`, width: `${Math.max(k.castka ? 0.6 : 0, (sirka / max) * 100)}%` }} /></i>
              <b className="ow-num">{k.druh === "zaklad" || k.druh === "vysledek" ? kcH(k.castka) : kcHZn(k.castka)}</b>
            </li>
          );
        })}
      </ul>
      {!sedi && <p className="ow-hlaska" data-ton="problem" role="alert">Rozklad nesedí na spočtenou provizi. Čísla se nepřepočítávají – nahlaste to prosím, ať se zjistí proč.</p>}
    </>
  );
}

function Penize({ p }: { p: ReturnType<typeof spoctiPenize> }) {
  const celkem = p.stari.do30 + p.stari.do60 + p.stari.nad60;
  return (
    <div className="pv-st-penize">
      <table className="pv-st-tab">
        <thead><tr><th>Měsíc</th><th className="r">Spočteno</th><th className="r">Vyúčtováno</th><th className="r">Doloženo</th></tr></thead>
        <tbody>{[...p.mesice].reverse().map((m) => <tr key={m.mesic}><td>{nazevMesice(m.mesic)}</td><td className="r ow-num">{kcH(m.spocteno)}</td><td className="r ow-num">{kcH(m.vyuctovano)}</td><td className="r ow-num">{kcH(m.dolozeno)}</td></tr>)}</tbody>
      </table>
      <div className="pv-st-stari">
        <span className="ow-dim">Čeká na doložení podle stáří vyúčtování</span>
        <b className="ow-num">{kcH(celkem)}</b>
        {celkem > 0 && <div className="pv-st-stack" aria-hidden="true">
          <i style={{ flexGrow: p.stari.do30 }} data-k="a" /><i style={{ flexGrow: p.stari.do60 }} data-k="b" /><i style={{ flexGrow: p.stari.nad60 }} data-k="c" />
        </div>}
        <div className="pv-st-legenda"><span data-k="a">0–30 dní <b className="ow-num">{kcH(p.stari.do30)}</b></span><span data-k="b">31–60 dní <b className="ow-num">{kcH(p.stari.do60)}</b></span><span data-k="c">nad 60 dní <b className="ow-num">{kcH(p.stari.nad60)}</b></span></div>
        <dl>
          <div><dt>Průměrně od zápisu do vyúčtování</dt><dd>{p.dniDoVyuctovani === null ? "–" : `${cislo(p.dniDoVyuctovani)} dní`}</dd></div>
          <div><dt>Průměrně od vyúčtování do přijetí</dt><dd>{p.dniDoPrijeti === null ? "–" : `${cislo(p.dniDoPrijeti)} dní`}</dd></div>
          <div><dt>Značka „vyplaceno“ bez dokladu</dt><dd className={p.jenZnacka > 0 ? "pv-varovani" : undefined}>{kcH(p.jenZnacka)}</dd></div>
        </dl>
      </div>
    </div>
  );
}
