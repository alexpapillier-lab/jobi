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
import { MIN_HISTORIE, bodZvratu, jednotkovaEkonomika, mesiceMezi, nazevMesice, pohybyMrr, scenar, souhrnNakladu, zacatekHistorie, type MesicNakladu, type PohybMrr, type Pravidelny } from "./model";
import { Hero, Info, Mini, Sparkline } from "./prvky";
import { procento } from "./formatEk";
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
  const platne = useMemo(() => (pohyby ?? []).filter(jePohyb), [pohyby]);
  const posledni = platne[platne.length - 1] ?? null;
  const arpa = c.mrr !== null && c.platicich ? c.mrr / c.platicich : null;

  // Ukončené měsíce nákladů (manažersky) pro bod zvratu, CAC a LTV – metodika a prahy v model.ts (jednotkovaEkonomika).
  const mesiceNakladu = useMemo(() => {
    if (!ek.data) return null;
    const prav = new Map<string, Pravidelny>(ek.data.pravidelne.map((p) => [p.id, p]));
    const marketing = ek.data.kategorie.find((k) => k.kod === "marketing")?.id ?? null;
    return { marketing, rada: [6, 5, 4, 3, 2, 1].map((i): MesicNakladu => {
      const m = posunMesic(tento, -i);
      const x = souhrnNakladu(ek.data!.naklady, prav, M(m), dnes);
      return { mesic: m, evidovano: x.evidovano, fixni: x.podleFixnosti.fixni + x.podleFixnosti.jednorazovy, variabilni: x.podleFixnosti.variabilni, marketing: marketing ? x.poKategoriich.get(marketing) ?? 0 : 0, neuplnost: x.neuplnost };
    }) };
  }, [ek.data, tento, dnes]);
  const platicich = c.platicich ?? 0;
  const je = useMemo(() => (mesiceNakladu ? jednotkovaEkonomika({ naklady: mesiceNakladu.rada, pohyby: platne, arpa, platicich, maMarketing: !!mesiceNakladu.marketing }) : null), [mesiceNakladu, platne, arpa, platicich]);
  const zvrat = je?.zvrat ?? null;
  const naklady3 = mesiceNakladu?.rada.slice(-3) ?? null;
  const fixniScenar = zvrat ? zvrat.fixni : null;
  const variabilniNaServis = zvrat ? zvrat.variabilniNaServis : 0;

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
            <span className="ek-vpravo"><Info nadpis="Bod zvratu" vpravo><p>Fixní měsíční náklady (pravidelné pevné + jednorázové, průměr {naklady3 ? naklady3.map((m) => nazevMesice(m.mesic, true)).join(", ") : "3 měsíců"}) ÷ příspěvek jednoho platícího servisu (ARPA − variabilní náklady na servis).</p><p>Přibližný počet platících zákazníků, při kterém příjmy z předplatného pokryjí náklady. Bez provizí.</p><p>Ukáže se jen tehdy, když všechny 3 ukončené měsíce mají doložené náklady bez nepotvrzených a nepřepočtených položek – s neúplnými náklady by bod zvratu vyšel příliš nízko.</p></Info></span>
          </div>
          {!je ? <div style={{ padding: 16 }}><Skelet sirka={200} /></div>
            : !zvrat ? <div className="ek-prazdno"><b>Bod zvratu teď nepočítáme</b>{je.zvratDuvod}<div><a className="ow-btn" href={sestavHash({ sekce: "penize", cast: "ekonomika", parametry: { z: "naklady" } })}>Náklady</a></div></div>
            : (
              <div className="ek-zvrat">
                <div className="ek-zvrat-cislo"><strong>{zvrat.servisu !== null ? cislo(zvrat.servisu) : "–"}</strong><span>{zvrat.servisu !== null ? "platících servisů" : "příspěvek na servis není kladný"}</span></div>
                {zvrat.servisu ? (
                  <>
                    <div className="ek-zvrat-osa" aria-hidden="true"><i style={{ width: `${Math.min(100, (platicich / Math.max(zvrat.servisu, platicich)) * 100)}%` }} /><b style={{ left: `${(zvrat.servisu / Math.max(zvrat.servisu, platicich)) * 100}%` }} /></div>
                    <div className="ek-zvrat-popisky"><span>dnes {cislo(platicich)}</span><span>{platicich >= zvrat.servisu ? `o ${cislo(platicich - zvrat.servisu)} nad bodem zvratu` : `chybí ${cislo(zvrat.servisu - platicich)}`}</span></div>
                  </>
                ) : null}
                <div className="ek-mini" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))", marginTop: 14 }}>
                  <Mini nazev="Fixní / měs." hodnota={kc(zvrat.fixni)} />
                  <Mini nazev="Variabilní / servis" hodnota={kc(zvrat.variabilniNaServis)} />
                  <Mini nazev="Příspěvek / servis" hodnota={kc(zvrat.prispevekNaServis)} />
                </div>
              </div>
            )}
          <div className="ek-karta-hlava" style={{ borderTop: "1px solid var(--ow-line-soft)" }}><h2>CAC a LTV</h2><span>orientační</span>
            <span className="ek-vpravo"><Info nadpis="CAC a LTV" vpravo>
              <p>CAC = marketingové náklady za 6 měsíců ÷ noví platící servisy za stejných 6 měsíců (z historie cen).</p>
              <p>LTV = ARPA × příspěvková marže ÷ měsíční míra odchodu (odchody ÷ součet platících servisů v měsících).</p>
              <p>Číslo se ukáže jen při dostatku dat: {MIN_HISTORIE.mesicuCac} měsíců historie cen, úplné náklady, aspoň {MIN_HISTORIE.novychCac} noví platící (CAC) a aspoň {MIN_HISTORIE.odchoduLtv} odchody (LTV). Jinak by šlo o náhodu, ne měření – při desítkách zákazníků jsou i tak velmi nejistá.</p>
            </Info></span>
          </div>
          <div className="ek-karta-telo">
            {!je ? <Skelet sirka={200} /> : (
              <div className="ek-mini" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))", margin: 0 }}>
                <Mini nazev="CAC" hodnota={je.cac !== null ? kc(je.cac) : null} neni={je.cac === null ? "Nedostupné" : null} />
                <Mini nazev="LTV" hodnota={je.ltv !== null ? kc(je.ltv) : null} neni={je.ltv === null ? "Nedostupné" : null} />
                <Mini nazev="LTV : CAC" hodnota={je.cac && je.ltv ? `${(je.ltv / je.cac).toLocaleString("cs-CZ", { maximumFractionDigits: 1 })} : 1` : null} neni={!(je.cac && je.ltv) ? "–" : null} />
              </div>
            )}
            {je && (je.cacDuvod || je.ltvDuvod) && (
              <ul className="ek-duvody">
                {je.cacDuvod && <li><b>CAC:</b> {je.cacDuvod}</li>}
                {je.ltvDuvod && je.ltvDuvod !== je.cacDuvod && <li><b>LTV:</b> {je.ltvDuvod}</li>}
              </ul>
            )}
          </div>
        </section>
      </div>

      <Scenar key={`${platicich}|${arpa}|${fixniScenar ?? "-"}|${variabilniNaServis}`} mrr={c.mrr} platicich={platicich} arpa={arpa} fixni={fixniScenar} variabilni={zvrat ? variabilniNaServis : null} />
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
  // Posuvník + přesné číslo vedle; číslo se ořízne do rozsahu až při opuštění pole (psaní nepřeskakuje).
  const pos = (k: keyof typeof s, nazev: string, min: number, max: number, krok: number, jednotka: string, pozn: string) => (
    <div className="ek-posuvnik">
      <label htmlFor={`sc-${k}`}>{nazev}</label>
      <div className="ek-posuvnik-radek">
        <input id={`sc-${k}-r`} type="range" min={min} max={max} step={krok} value={Math.min(max, Math.max(min, s[k]))} onChange={(e) => setS((x) => ({ ...x, [k]: Number(e.target.value) }))} aria-label={`${nazev} – posuvník`} />
        <CisloPole id={`sc-${k}`} hodnota={s[k]} cele={k === "servisu"} min={min} nastav={(v) => setS((x) => ({ ...x, [k]: v }))} />
        <span className="ow-dim" aria-hidden="true">{jednotka}</span>
      </div>
      <small>{pozn}</small>
    </div>
  );
  return (
    <section className="ek-hypoteza" style={{ marginTop: 14 }} aria-label="Hypotetický scénář růstu">
      <div className="ek-karta-hlava">
        <h2>Scénář růstu</h2><span className="ek-stitek-hyp">Hypotéza</span><span>nejde o skutečná data ani předpověď – nic se neukládá</span>
        <span className="ek-vpravo">{zmeneno && <button type="button" className="ow-btn" data-maly onClick={() => setS(vychozi)}>Vrátit na dnešek</button>}
          <Info nadpis="Scénář" vpravo><p>Výchozí hodnoty jsou dnešní skutečnost (platící servisy, ARPA, variabilní náklady na servis a fixní náklady z průměru 3 měsíců). Posuvníky nic neukládají a nic nemění.</p><p>Model je zjednodušený: lineární variabilní náklady, bez provizí, bez DPH a daní.</p></Info>
        </span>
      </div>
      <div className="ek-posuvniky">
        {pos("servisu", "Platících servisů", 0, Math.max(200, platicich * 3), 1, "ks", `dnes ${cislo(platicich)}`)}
        {pos("cena", "Průměrná cena / měs.", 0, 4990, 10, "Kč", `dnes ARPA ${arpa !== null ? kc(arpa) : "–"}`)}
        {pos("variabilni", "Variabilní náklad / servis", 0, 1500, 10, "Kč", `dnes ${variabilni !== null ? kc(variabilni) : "neznámé"}`)}
        {pos("fixni", "Fixní náklady / měs.", 0, Math.max(60000, Math.round((fixni ?? 0) * 3)), 500, "Kč", `dnes ${fixni !== null ? kc(fixni) : "neznámé"}`)}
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

/** Přesné zadání čísla vedle posuvníku: během psaní se nic nepřepisuje, potvrdí se Enterem nebo opuštěním pole. */
function CisloPole({ id, hodnota, cele, min, nastav }: { id: string; hodnota: number; cele: boolean; min: number; nastav: (v: number) => void }) {
  const zobraz = (v: number) => String(Math.round(v * 100) / 100).replace(".", ",");
  const [text, setText] = useState<string | null>(null);
  const potvrd = () => {
    if (text === null) return;
    const v = Number(text.replace(/\s/g, "").replace(",", "."));
    if (text.trim() !== "" && Number.isFinite(v)) nastav(Math.max(min, cele ? Math.round(v) : v));
    setText(null);
  };
  return (
    <input id={id} className="ow-input" inputMode={cele ? "numeric" : "decimal"} value={text ?? zobraz(hodnota)}
      onChange={(e) => setText(e.target.value)} onBlur={potvrd} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); potvrd(); } }} />
  );
}
