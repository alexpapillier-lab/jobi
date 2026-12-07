/**
 * Ekonomika → SaaS analytika: MRR/ARR/ARPA, historie MRR a její pohyby z historie cen
 * (nikdy z dnešní ceny zpětně), bod zvratu a hypotetický scénář růstu (vizuálně oddělený).
 */
import { useMemo, useState } from "react";
import type { AdminData } from "../data";
import { cisla, type SouhrnServisu } from "../prehled";
import { cislo, datum, kc } from "../format";
import { sestavHash } from "../smerovani";
import { Skelet } from "../ui";
import { posunMesic } from "../finance/model";
import { bodZvratu, mesiceMezi, nazevMesice, pohybyMrr, scenar, souhrnNakladu, zacatekHistorie, type PohybMrr, type Pravidelny } from "./model";
import { Hero, Info, Mini, Sparkline, procento } from "./prvky";
import { M, type useEkonomikaObdobi } from "./vypocet";

type Stav = ReturnType<typeof useEkonomikaObdobi>;
const jePohyb = (p: PohybMrr | { mesic: string; nedostupne: true }): p is PohybMrr => !("nedostupne" in p);

export function SaasAnalytika({ data, souhrny, stav }: { data: AdminData; souhrny: SouhrnServisu[]; stav: Stav }) {
  const { ek, dnes } = stav;
  const c = useMemo(() => cisla(data, souhrny, "Platby" in data.selhalo), [data, souhrny]);
  const tento = `${dnes.getFullYear()}-${String(dnes.getMonth() + 1).padStart(2, "0")}`;
  const mesice = useMemo(() => mesiceMezi(posunMesic(tento, -11), tento), [tento]);
  const pohyby = useMemo(() => (ek.data ? pohybyMrr(ek.data.ceny, mesice) : null), [ek.data, mesice]);
  const zacatek = ek.data ? zacatekHistorie(ek.data.ceny) : null;
  const platne = (pohyby ?? []).filter(jePohyb);
  const posledni = platne[platne.length - 1] ?? null;
  const arpa = c.mrr !== null && c.platicich ? c.mrr / c.platicich : null;

  // Náklady pro bod zvratu: průměr 3 posledních ukončených měsíců (manažersky).
  const naklady = useMemo(() => {
    if (!ek.data) return null;
    const prav = new Map<string, Pravidelny>(ek.data.pravidelne.map((p) => [p.id, p]));
    const m3 = [1, 2, 3].map((i) => posunMesic(tento, -i));
    const s = m3.map((m) => souhrnNakladu(ek.data!.naklady, prav, M(m), dnes));
    const bezDat = s.every((x) => x.evidovano === 0);
    const prumer = (f: (x: (typeof s)[number]) => number) => s.reduce((a, x) => a + f(x), 0) / 3;
    const marketing = ek.data.kategorie.find((k) => k.kod === "marketing")?.id;
    return { bezDat, fixni: prumer((x) => x.podleFixnosti.fixni + x.podleFixnosti.jednorazovy), variabilni: prumer((x) => x.podleFixnosti.variabilni), celkem: prumer((x) => x.evidovano), marketingId: marketing, mesice: m3 };
  }, [ek.data, tento, dnes]);
  const platicich = c.platicich ?? 0;
  const variabilniNaServis = naklady && platicich ? naklady.variabilni / platicich : 0;
  const zvrat = naklady && arpa !== null && !naklady.bezDat ? bodZvratu({ fixniMesicne: naklady.fixni, arpa, variabilniNaServis }) : null;

  // CAC / LTV jen s dostatečnou historií (≥ 6 měsíců pohybů a nenulové hodnoty).
  const cacLtv = useMemo(() => {
    const posl6 = platne.slice(-6);
    if (posl6.length < 6) return { duvod: `Potřeba aspoň 6 měsíců historie cen (teď ${platne.length}).` } as const;
    if (!ek.data || !naklady?.marketingId) return { duvod: "Chybí kategorie Marketing." } as const;
    const prav = new Map<string, Pravidelny>(ek.data.pravidelne.map((p) => [p.id, p]));
    const mkt = posl6.reduce((s, p) => s + (souhrnNakladu(ek.data!.naklady, prav, M(p.mesic), dnes).poKategoriich.get(naklady.marketingId!) ?? 0), 0);
    const novych = posl6.reduce((s, p) => s + p.novychServisu, 0);
    const churn = posl6.reduce((s, p) => s + p.ukoncenych, 0) / posl6.reduce((s, p) => s + Math.max(1, p.platicich), 0);
    const cac = mkt > 0 && novych > 0 ? mkt / novych : null;
    const marze = arpa && platicich ? (arpa - variabilniNaServis) / arpa : null;
    const ltv = churn > 0 && arpa && marze !== null ? (arpa * marze) / churn : null;
    return { cac, ltv, novych, mkt, churn, duvod: null } as const;
  }, [platne, ek.data, naklady, dnes, arpa, platicich, variabilniNaServis]);

  return (
    <>
      <div className="ek-hero">
        <Hero nazev="MRR" barva="var(--ek-prijem)" hodnota={c.mrr !== null ? kc(c.mrr) : null} neni={c.mrr === null ? "Nedostupné" : null}
          pata={posledni ? <span>čistý pohyb {nazevMesice(posledni.mesic).split(" ")[0]}: <b style={{ color: posledni.cisty < 0 ? "var(--ow-bad)" : posledni.cisty > 0 ? "var(--ow-ok)" : undefined }}>{posledni.cisty > 0 ? "+" : ""}{kc(posledni.cisty)}</b></span> : <span>dnešní ceny platících servisů</span>}
          href={sestavHash({ sekce: "servisy", parametry: { pohled: "platici" } })}
          info={<Info nadpis="MRR (měsíční opakovaný příjem)"><p>Součet dnešních měsíčních cen platících servisů bez interních a testovacích. Roční předplatné se počítá měsíční cenou. Provize, jednorázové služby a SMS navíc nejsou MRR.</p></Info>} />
        <Hero nazev="ARR" hodnota={c.mrr !== null ? kc(c.mrr * 12) : null} neni={c.mrr === null ? "Nedostupné" : null} pata={<span>MRR × 12</span>} />
        <Hero nazev="ARPA" hodnota={arpa !== null ? kc(arpa) : null} neni={arpa === null ? "Bez platících" : null} pata={<span>MRR ÷ {cislo(platicich)} platících</span>} />
        <Hero nazev="Platící servisy" hodnota={cislo(platicich)} pata={posledni ? <span>{nazevMesice(posledni.mesic).split(" ")[0]}: +{posledni.novychServisu} / −{posledni.ukoncenych}</span> : <span>bez historie</span>} href={sestavHash({ sekce: "servisy", parametry: { pohled: "platici" } })} />
      </div>

      <div className="ek-mriz">
        <section className="ek-karta ek-s7">
          <div className="ek-karta-hlava"><h2>Vývoj MRR</h2><span>{zacatek ? `historie cen od ${datum(zacatek)}` : "historie cen zatím není"}</span>
            <span className="ek-vpravo"><Info nadpis="Odkud je historie MRR" vpravo><p>Každá změna ceny, tarifu, doplňků, zrušení nebo nové předplatné se ukládá jako snímek (tabulka platby_ceny). MRR za měsíc = stav snímků ke konci měsíce.</p><p>Měsíce před prvním snímkem se nepočítají – dopočítat minulost z dnešní ceny by bylo zavádějící.</p></Info></span>
          </div>
          {!pohyby ? <div style={{ padding: 16 }}><Skelet sirka={240} /></div>
            : platne.length < 2 ? <div className="ek-prazdno"><b>Historie MRR začíná nasazením historie cen</b>{zacatek ? `První snímek ${datum(zacatek)}. ` : "Migrace 20261219120000_owner_ceny_historie ještě neběží. "}Vývoj a pohyby se ukážou po prvním celém měsíci.</div>
            : (
              <div className="ek-karta-telo">
                <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
                  <strong style={{ fontSize: 22, fontWeight: 680, letterSpacing: "-0.02em" }} className="ow-num">{kc(posledni!.mrr)}</strong>
                  <span className="ow-dim">ke konci {nazevMesice(posledni!.mesic)}{platne.length > 1 ? ` · od ${nazevMesice(platne[0].mesic)} ${platne[0].mrr ? procento((posledni!.mrr - platne[0].mrr) / platne[0].mrr) : "–"}` : ""}</span>
                </div>
                <Sparkline hodnoty={pohyby.map((p) => (jePohyb(p) ? p.mrr : null))} />
                <div style={{ display: "flex", justifyContent: "space-between", color: "var(--ow-faint)", fontSize: 11 }}><span>{nazevMesice(mesice[0], true)}</span><span>{nazevMesice(mesice[mesice.length - 1], true)}</span></div>
              </div>
            )}
          {platne.length > 0 && (
            <div className="ek-tab-obal"><table className="ow-tabulka ek-tab ek-vodopad" data-husta>
              <thead><tr><th>Měsíc</th><th className="r">Nové</th><th className="r">Rozšíření</th><th className="r">Snížení</th><th className="r">Odchod</th><th className="r">Čistý</th><th className="r" data-desktop>MRR</th></tr></thead>
              <tbody>
                {[...platne].reverse().map((p) => (
                  <tr key={p.mesic} style={{ cursor: "default" }}>
                    <td>{nazevMesice(p.mesic)}</td>
                    <td className="r nove">{p.nove ? `+${kc(p.nove)}` : "–"}{p.novychServisu ? <span className="ek-pod">{p.novychServisu}×</span> : null}</td>
                    <td className="r nove">{p.rozsireni ? `+${kc(p.rozsireni)}` : "–"}</td>
                    <td className="r snizeni">{p.snizeni ? `−${kc(p.snizeni)}` : "–"}</td>
                    <td className="r odchod">{p.odchod ? `−${kc(p.odchod)}` : "–"}{p.ukoncenych ? <span className="ek-pod">{p.ukoncenych}×</span> : null}</td>
                    <td className={`r${p.cisty < 0 ? " zaporne" : ""}`}><b>{p.cisty > 0 ? "+" : ""}{kc(p.cisty)}</b></td>
                    <td className="r" data-desktop title={`${cislo(p.platicich)} platících servisů`}>{kc(p.mrr)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </section>

        <section className="ek-karta ek-s5">
          <div className="ek-karta-hlava"><h2>Bod zvratu</h2><span>skutečná data · průměr 3 měsíců</span>
            <span className="ek-vpravo"><Info nadpis="Bod zvratu" vpravo><p>Fixní měsíční náklady (pravidelné pevné + jednorázové, průměr {naklady ? naklady.mesice.map((m) => nazevMesice(m, true)).join(", ") : "3 měsíců"}) ÷ příspěvek jednoho platícího servisu (ARPA − variabilní náklady na servis).</p><p>Přibližný počet platících zákazníků, při kterém příjmy z předplatného pokryjí náklady. Bez provizí.</p></Info></span>
          </div>
          {!naklady ? <div style={{ padding: 16 }}><Skelet sirka={200} /></div>
            : naklady.bezDat ? <div className="ek-prazdno"><b>Chybí evidované náklady</b>Bod zvratu potřebuje náklady za poslední 3 měsíce.<div><a className="ow-btn" href={sestavHash({ sekce: "penize", cast: "ekonomika", parametry: { z: "naklady" } })}>Náklady</a></div></div>
            : (
              <div className="ek-zvrat">
                <div className="ek-zvrat-cislo"><strong>{zvrat?.servisu !== null && zvrat ? cislo(zvrat.servisu) : "–"}</strong><span>{zvrat?.servisu !== null ? "platících servisů" : "příspěvek na servis není kladný"}</span></div>
                {zvrat?.servisu ? (
                  <>
                    <div className="ek-zvrat-osa" aria-hidden="true"><i style={{ width: `${Math.min(100, (platicich / Math.max(zvrat.servisu, platicich)) * 100)}%` }} /><b style={{ left: `${(zvrat.servisu / Math.max(zvrat.servisu, platicich)) * 100}%` }} /></div>
                    <div className="ek-zvrat-popisky"><span>dnes {cislo(platicich)}</span><span>{platicich >= zvrat.servisu ? `o ${cislo(platicich - zvrat.servisu)} nad bodem zvratu` : `chybí ${cislo(zvrat.servisu - platicich)}`}</span></div>
                  </>
                ) : null}
                <div className="ek-mini" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))", marginTop: 14 }}>
                  <Mini nazev="Fixní / měs." hodnota={kc(naklady.fixni)} />
                  <Mini nazev="Variabilní / servis" hodnota={kc(variabilniNaServis)} />
                  <Mini nazev="Příspěvek / servis" hodnota={zvrat ? kc(zvrat.prispevekNaServis) : "–"} />
                </div>
              </div>
            )}
          <div className="ek-karta-hlava" style={{ borderTop: "1px solid var(--ow-line-soft)" }}><h2>CAC a LTV</h2>
            <span className="ek-vpravo"><Info nadpis="CAC a LTV" vpravo><p>CAC = marketingové náklady za 6 měsíců ÷ noví platící servisy. LTV = ARPA × příspěvková marže ÷ měsíční míra odchodu.</p><p>Ukáže se jen s dostatečnou historií; při malém počtu zákazníků jsou čísla velmi nejistá.</p></Info></span>
          </div>
          <div className="ek-karta-telo">
            {cacLtv.duvod ? <span className="ow-dim">Nedostupné – {cacLtv.duvod}</span> : (
              <div className="ek-mini" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))", margin: 0 }}>
                <Mini nazev="CAC" hodnota={cacLtv.cac !== null ? kc(cacLtv.cac) : null} neni={cacLtv.cac === null ? (cacLtv.mkt ? "bez nových" : "bez marketingu") : null} />
                <Mini nazev="LTV" hodnota={cacLtv.ltv !== null ? kc(cacLtv.ltv) : null} neni={cacLtv.ltv === null ? "bez odchodů" : null} />
                <Mini nazev="LTV : CAC" hodnota={cacLtv.cac && cacLtv.ltv ? `${(cacLtv.ltv / cacLtv.cac).toLocaleString("cs-CZ", { maximumFractionDigits: 1 })} : 1` : null} neni={!(cacLtv.cac && cacLtv.ltv) ? "–" : null} />
              </div>
            )}
          </div>
        </section>
      </div>

      <Scenar key={`${platicich}|${arpa}|${naklady?.bezDat ? "-" : naklady?.fixni}|${variabilniNaServis}`} mrr={c.mrr} platicich={platicich} arpa={arpa} fixni={naklady && !naklady.bezDat ? naklady.fixni : null} variabilni={naklady && !naklady.bezDat ? variabilniNaServis : null} />
    </>
  );
}

/** Hypotetický scénář: posuvníky s výchozími hodnotami ze skutečnosti; výsledky nikdy nesplývají se skutečnými čísly. */
function Scenar({ mrr, platicich, arpa, fixni, variabilni }: { mrr: number | null; platicich: number; arpa: number | null; fixni: number | null; variabilni: number | null }) {
  const vychozi = { servisu: Math.max(1, platicich), cena: arpa ?? 1490, variabilni: variabilni ?? 120, fixni: fixni ?? 8000 };
  // Výchozí hodnoty jsou přesné (nezaokrouhlené), aby výchozí scénář dal přesně dnešní čísla; posuvník zaokrouhlí až po pohybu.
  const [s, setS] = useState(vychozi);
  const zmeneno = JSON.stringify(s) !== JSON.stringify(vychozi);
  const r = scenar({ servisu: s.servisu, prumernaCena: s.cena, variabilniNaServis: s.variabilni, fixniMesicne: s.fixni });
  const dnes = mrr !== null && fixni !== null && variabilni !== null ? scenar({ servisu: platicich, prumernaCena: arpa ?? 0, variabilniNaServis: variabilni, fixniMesicne: fixni }) : null;
  const zvrat = bodZvratu({ fixniMesicne: s.fixni, arpa: s.cena, variabilniNaServis: s.variabilni });
  const pos = (k: keyof typeof s, nazev: string, min: number, max: number, krok: number, fmt: (n: number) => string, pozn: string) => (
    <div className="ek-posuvnik">
      <label htmlFor={`sc-${k}`}>{nazev}<b>{fmt(s[k])}</b></label>
      <input id={`sc-${k}`} type="range" min={min} max={max} step={krok} value={s[k]} onChange={(e) => setS((x) => ({ ...x, [k]: Number(e.target.value) }))} />
      <small>{pozn}</small>
    </div>
  );
  return (
    <section className="ek-hypoteza" style={{ marginTop: 14 }} aria-label="Hypotetický scénář růstu">
      <div className="ek-karta-hlava">
        <h2>Scénář růstu</h2><span className="ek-stitek-hyp">Hypotéza</span><span>nejde o skutečná data ani předpověď</span>
        <span className="ek-vpravo">{zmeneno && <button type="button" className="ow-btn" data-maly onClick={() => setS(vychozi)}>Vrátit na dnešek</button>}
          <Info nadpis="Scénář" vpravo><p>Výchozí hodnoty jsou dnešní skutečnost (platící servisy, ARPA, variabilní náklady na servis a fixní náklady z průměru 3 měsíců). Posuvníky nic neukládají a nic nemění.</p><p>Model je zjednodušený: lineární variabilní náklady, bez provizí, bez DPH a daní.</p></Info>
        </span>
      </div>
      <div className="ek-posuvniky">
        {pos("servisu", "Platících servisů", 0, Math.max(200, platicich * 3), 1, cislo, `dnes ${cislo(platicich)}`)}
        {pos("cena", "Průměrná cena / měs.", 290, 4990, 10, kc, `dnes ARPA ${arpa !== null ? kc(arpa) : "–"}`)}
        {pos("variabilni", "Variabilní náklad / servis", 0, 1500, 10, kc, `dnes ${variabilni !== null ? kc(variabilni) : "neznámé"}`)}
        {pos("fixni", "Fixní náklady / měs.", 0, Math.max(60000, Math.round((fixni ?? 0) * 3)), 500, kc, `dnes ${fixni !== null ? kc(fixni) : "neznámé"}`)}
      </div>
      <div className="ek-vysledky">
        <div><span>MRR</span><strong>{kc(r.mrr)}</strong><small>{dnes ? `dnes ${kc(dnes.mrr)}` : ""}</small></div>
        <div><span>ARR</span><strong>{kc(r.arr)}</strong></div>
        <div><span>Náklady / měs.</span><strong>{kc(r.naklady)}</strong><small>{dnes ? `dnes ${kc(dnes.naklady)}` : ""}</small></div>
        <div><span>Výsledek / měs.</span><strong style={{ color: r.vysledek < 0 ? "var(--ow-bad)" : "var(--ow-ok)" }}>{kc(r.vysledek)}</strong><small>marže {procento(r.marze)}</small></div>
        <div><span>Bod zvratu</span><strong>{zvrat.servisu !== null ? `${cislo(zvrat.servisu)} serv.` : "nedosažitelný"}</strong><small>příspěvek {kc(zvrat.prispevekNaServis)} / servis</small></div>
      </div>
    </section>
  );
}
