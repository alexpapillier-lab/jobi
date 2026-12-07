/**
 * Analytika → Měsíční report (bod 25). Jedno shrnutí měsíce ze STEJNÝCH
 * zdrojů jako ostatní obrazovky: Ekonomika (spocitejObdobi, pohybyMrr),
 * agregace růstu (aktivita, adopce, chyby) a signály Zdraví zákazníků.
 * Žádná druhá evidence – report se jen sestaví, vytiskne nebo stáhne
 * (CSV / Markdown). Nic se neodesílá.
 */
import { useMemo } from "react";
import "../ekonomika/ekonomika.css";
import "./rust.css";
import type { AdminData } from "../data";
import type { SouhrnServisu } from "../prehled";
import { nastavParametry, type Cesta } from "../smerovani";
import { kc } from "../format";
import { Skelet } from "../ui";
import type { Kontext } from "../analytika/zdroj";
import { FUNKCE } from "../analytika/funkce";
import { posunMesic, type Mesic } from "../finance/model";
import { nazevMesice, pohybyMrr, type Obdobi } from "../ekonomika/model";
import { spocitejObdobi, useEkonomikaObdobi } from "../ekonomika/vypocet";
import { Info } from "../ekonomika/prvky";
import { klicMiry, prehledZdravi, reportCsv, reportMarkdown, sestavReport, type VstupReportu } from "./model";
import { hraniceMesicu, mesicTed, nactiAdopciMesicne, nactiAktivitu, nactiChyby, stahni, zacatekMesice, useNacteni } from "./data";
import { useVstupCrm } from "../crm/proAnalytiku";
import { useZdravi } from "./zdraviData";

const JE_MESIC = /^\d{4}-(0[1-9]|1[0-2])$/;

export function Report({ cesta, souhrny, data, kontext }: { cesta: Cesta; souhrny: SouhrnServisu[]; data: AdminData; kontext: Kontext }) {
  const par = cesta.parametry ?? {};
  const dnes = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  const tento = mesicTed(dnes);
  // Výchozí je poslední celý měsíc – report za rozběhnutý měsíc jde, ale je označený.
  const mesic: Mesic = par.k && JE_MESIC.test(par.k) && par.k <= tento ? par.k : posunMesic(tento, -1);
  const predM = posunMesic(mesic, -1);
  const o = useMemo<Obdobi>(() => ({ druh: "mesic", od: mesic, do: mesic, nazev: nazevMesice(mesic) }), [mesic]);
  const pred = useMemo<Obdobi>(() => ({ druh: "mesic", od: predM, do: predM, nazev: nazevMesice(predM) }), [predM]);
  const h = useMemo(() => hraniceMesicu(mesic, mesic, dnes), [mesic, dnes]);
  const hp = useMemo(() => hraniceMesicu(predM, predM, dnes), [predM, dnes]);
  const hodina = data.nacteno ? data.nacteno.toISOString().slice(0, 13) : null;
  const obchodni = useMemo(() => souhrny.filter((s) => s.obchodni), [souhrny]);
  const ids = useMemo(() => obchodni.map((s) => s.id), [obchodni]);
  const mnozina = useMemo(() => new Set(ids), [ids]);

  const stav = useEkonomikaObdobi(data, o, pred);
  const akt = useNacteni(hodina ? `rust:aktivita:${mesic}:${mesic}:${hodina}` : null, () => nactiAktivitu(h.od, h.do));
  const aktPred = useNacteni(hodina ? `rust:aktivita:${predM}:${predM}:${hodina}` : null, () => nactiAktivitu(hp.od, hp.do));
  const adopce = useNacteni(hodina && ids.length ? `rust:adopce-report:${predM}:${ids.length}:${hodina}` : null, () => nactiAdopciMesicne(zacatekMesice(predM), ids));
  const chyby = useNacteni(hodina ? `rust:chyby:${mesic}:${mesic}:${hodina}` : null, () => nactiChyby(h.od, h.do));
  const crm = useVstupCrm();
  const z = useZdravi(souhrny, data, kontext, crm);

  const report = useMemo(() => {
    const ekHotovo = !!(stav.fin.data && stav.ek.data) || !!(stav.fin.chyba || stav.ek.chyba);
    if (!ekHotovo || akt.nacitam || aktPred.nacitam || adopce.nacitam || chyby.nacitam || z.nacitam) return null;
    const vyp = stav.fin.data && stav.ek.data ? spocitejObdobi(stav.fin.data, stav.ek.data, data, o, pred, dnes, false) : null;
    const mrr = stav.ek.data ? pohybyMrr(stav.ek.data.ceny, [mesic])[0] : null;
    const soucet = (m: Map<string, { zalozene: number; dokoncene: number }>) => {
      let zal = 0, dok = 0, aktivnich = 0;
      for (const [id, a] of m) { if (!mnozina.has(id)) continue; zal += a.zalozene; dok += a.dokoncene; if (a.zalozene > 0) aktivnich++; }
      return { zalozene: zal, dokoncene: dok, aktivnichServisu: aktivnich };
    };
    const chybyMap = new Map<string, { pocet: number; servisy: Set<string> }>();
    let chybCelkem = 0; const chybServisy = new Set<string>();
    for (const c of chyby.data ?? []) {
      if (!mnozina.has(c.serviceId)) continue;
      chybCelkem += c.pocet; chybServisy.add(c.serviceId);
      const x = chybyMap.get(c.kod) ?? { pocet: 0, servisy: new Set() }; x.pocet += c.pocet; x.servisy.add(c.serviceId); chybyMap.set(c.kod, x);
    }
    const zd = z.vysledek ? prehledZdravi(z.vysledek) : null;
    const nazevServisu = new Map(souhrny.map((x) => [x.id, x.nazev]));
    const zCrm = (crm?.prilezitosti ?? []).map((p) => ({ nazev: p.serviceId ? `${nazevServisu.get(p.serviceId) ?? "Servis"} – ${p.nazev}` : p.nazev, pozn: `CRM, ${p.stav}${p.hodnota ? ` · potenciál +${p.hodnota.toLocaleString("cs-CZ")} Kč/měs. (není v MRR)` : ""}` }));
    const zeSignalu = z.vysledek ? z.vysledek.flatMap((x) => x.signaly.filter((g) => g.id === "zkusebni-konci" || g.oblast === "kapacita").map((g) => ({ nazev: x.servis.nazev, pozn: `${g.nazev}: ${g.duvod}` }))) : null;
    const prilezitosti = zeSignalu === null && !crm ? null : [...zCrm, ...(zeSignalu ?? [])].slice(0, 25);
    const obchodniIds = new Set(souhrny.filter((s) => s.obchod !== "interni" && s.obchod !== "testovaci").map((s) => s.id));
    const zalozenoVMesici = z.milniky ? [...z.milniky.values()].filter((m) => m.zalozen?.slice(0, 7) === mesic && obchodniIds.has(m.serviceId)).length : null;
    const v: VstupReportu = {
      obdobi: { nazev: nazevMesice(mesic), mesic, obsahujeDnes: h.obsahujeDnes },
      ted: dnes, kc,
      zakaznici: { obchodnich: obchodni.length, platicich: obchodni.filter((s) => s.obchod === "platici").length, zkusebnich: obchodni.filter((s) => s.obchod === "zkusebni").length, noveZalozenych: zalozenoVMesici },
      mrr,
      finance: vyp ? {
        prijato: vyp.prehled.penezni.prijmy, predplatne: vyp.prehled.penezni.predplatne, provizePrijato: vyp.prehled.penezni.provize, nakladyZaplaceno: vyp.prehled.penezni.naklady, vysledekPenezni: vyp.prehled.penezni.vysledek,
        predepsano: vyp.prehled.manazersky.predepsano, nakladyEvidovano: vyp.prehled.manazersky.naklady, vysledekManazersky: vyp.prehled.manazersky.vysledek, pohledavky: vyp.prehled.pohledavky,
        provizeVypocteno: vyp.provize.externi.vypocteno, provizeCeka: vyp.provize.externi.cekaNaZaplaceni, neuplnost: vyp.nakladyMan.neuplnost,
      } : null,
      aktivita: akt.data ? { ...soucet(akt.data), predtim: aktPred.data ? soucet(aktPred.data) : null } : null,
      adopce: adopce.data ? FUNKCE.filter((f) => f.id !== "zakazky").map((f) => { const r = adopce.data!.get(klicMiry(f.id, f.mira.id)); return { nazev: f.nazev, servisu: r?.get(mesic) ?? 0, predtim: r?.get(predM) ?? 0 }; }).sort((a, b) => b.servisu - a.servisu) : null,
      chyby: chyby.data ? { celkem: chybCelkem, servisu: chybServisy.size, top: [...chybyMap.entries()].sort((a, b) => b[1].pocet - a[1].pocet).slice(0, 5).map(([kod, x]) => ({ kod, pocet: x.pocet, servisu: x.servisy.size })) } : null,
      pozornost: zd ? zd.pozornost.slice(0, 20).map((x) => { const g = x.signaly.find((s) => s.vaha !== "info")!; return { id: x.servis.id, nazev: x.servis.nazev, duvod: `${g.nazev} – ${g.duvod}${x.signaly.filter((s) => s.vaha !== "info").length > 1 ? ` (+${x.signaly.filter((s) => s.vaha !== "info").length - 1})` : ""}` }; }) : null,
      prilezitosti,
      crmPripojeno: !!crm,
    };
    return sestavReport(v);
  }, [stav.fin.data, stav.ek.data, stav.fin.chyba, stav.ek.chyba, akt.data, akt.nacitam, aktPred.data, aktPred.nacitam, adopce.data, adopce.nacitam, chyby.data, chyby.nacitam, z.vysledek, z.milniky, z.nacitam, data, o, pred, dnes, mesic, predM, mnozina, h.obsahujeDnes, obchodni, souhrny, crm]);

  const posun = (k: number) => { const n = posunMesic(mesic, k); nastavParametry(cesta, { k: n === posunMesic(tento, -1) ? null : n }); };
  const soubor = `jobi-report-${mesic}`;

  return (
    <div className="ow-rs-report">
      <div className="ek-hlava">
        <div>
          <h1>Měsíční report – {nazevMesice(mesic)}
            <span className="ow-rs-netisk"><Info nadpis="Odkud čísla jsou">
              <p>Report nemá vlastní evidenci: peníze a MRR počítá stejně jako Ekonomika, aktivitu, adopci a chyby stejnými agregacemi jako Analytika, pozornost ze signálů Zdraví zákazníků.</p>
              <p>Stav zákazníků, pohledávky a pozornost jsou k dnešku; aktivita, adopce, chyby a peníze za zvolený měsíc. Neúplné údaje jsou označené.</p>
              <p>Provozní výsledek je předběžný manažerský údaj – ne účetní ani daňový zisk.</p>
            </Info></span>
          </h1>
          <p>Jedno shrnutí měsíce – k vytištění nebo stažení. Nic se neodesílá.</p>
          <p className="ow-rs-jen-tisk">Jobi Owner · vytvořeno {dnes.toLocaleString("cs-CZ")}</p>
        </div>
        <div className="ek-hlava-akce ow-rs-netisk">
          <div className="ek-obdobi">
            <button type="button" onClick={() => posun(-1)} aria-label="Předchozí měsíc">‹</button>
            <b aria-live="polite">{nazevMesice(mesic)}</b>
            <button type="button" onClick={() => posun(1)} aria-label="Další měsíc" disabled={mesic >= tento}>›</button>
          </div>
          <button type="button" className="ow-btn" disabled={!report} onClick={() => window.print()}>Tisk / PDF</button>
          <button type="button" className="ow-btn" disabled={!report} onClick={() => report && stahni(`${soubor}.csv`, reportCsv(report), "text/csv;charset=utf-8")}>CSV</button>
          <button type="button" className="ow-btn" disabled={!report} onClick={() => report && stahni(`${soubor}.md`, reportMarkdown(report), "text/markdown;charset=utf-8")}>Markdown</button>
        </div>
      </div>

      {!report ? <div className="ow-box"><div style={{ padding: 16 }}><Skelet sirka={360} /></div></div> : (
        <>
          {report.upozorneni.length > 0 && (
            <div className="ek-upozorneni" style={{ marginTop: 0, marginBottom: 14 }}>
              {report.upozorneni.map((u) => <div key={u} data-ton="klid"><span>{u}</span></div>)}
            </div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(380px, 100%), 1fr))", gap: 14 }}>
            {report.sekce.map((s) => (
              <section key={s.id} className="ow-box">
                <div className="ow-box-hlava">{s.nazev}</div>
                <table className="ow-tabulka ow-rs-tabulka-reportu">
                  <tbody>
                    {s.polozky.map((p, i) => (
                      <tr key={`${p.nazev}-${i}`} data-neuplne={p.neuplne ? "" : undefined} style={{ cursor: "default" }}>
                        <td style={{ whiteSpace: "normal" }}>{p.href ? <a href={p.href}>{p.nazev}</a> : p.nazev}</td>
                        <td>{p.hodnota}</td>
                        <td style={{ whiteSpace: "normal", fontSize: 12 }}>{p.pozn ?? ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {s.poznamka && <div className="ow-box-pata ow-dim" style={{ fontSize: 12 }}>{s.poznamka}</div>}
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
