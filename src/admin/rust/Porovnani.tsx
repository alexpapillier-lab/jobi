/**
 * Analytika → Porovnání servisů (bod 20). Vybrané servisy vedle sebe za
 * STEJNÉ období a stejnými výpočty: aktivita z rust_aktivita_obdobi, funkce
 * z rust_pouziti_obdobi (stejná definice jako Využití funkcí), peníze
 * z Ekonomiky (sestavZiskovost – žádná druhá metodika). K tomu medián
 * skupiny podobné velikosti a omezení srovnatelnosti.
 */
import { Fragment, useMemo } from "react";
import "../ekonomika/ekonomika.css";
import "./rust.css";
import type { AdminData } from "../data";
import { NAZEV_OBCHODU, type SouhrnServisu } from "../prehled";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { cislo, kc } from "../format";
import { Prazdno, Skelet } from "../ui";
import { FUNKCE } from "../analytika/funkce";
import { mesiceObdobi, obdobiZParametru, predchoziObdobi } from "../ekonomika/model";
import { Info, VolbaObdobi, procento } from "../ekonomika/prvky";
import { spocitejObdobi, useEkonomikaObdobi } from "../ekonomika/vypocet";
import { useZiskovost } from "../ekonomika/Ziskovost";
import { METRIKY_SKUPINY, NAZEV_VELIKOSTI, sestavPorovnani, sklon, skupinyPodleVelikosti, type RadekPorovnani } from "./model";
import { chybyPoServisech, hraniceMesicu, nactiAktivitu, nactiChyby, nactiMilniky, nactiPouziti, useNacteni } from "./data";
import { StavDat, VyberServisu } from "./prvky";

const MAX = 6;
const MAX_MESICU = 24;

type Radek = { nazev: string; hodnota: (r: RadekPorovnani) => string | null; skupina?: (typeof METRIKY_SKUPINY)[number]["id"]; oddil?: string; format?: (n: number) => string };
const n = (x: number | null | undefined) => (x === null || x === undefined ? null : cislo(Math.round(x)));
const RADKY: Radek[] = [
  { oddil: "Obchod", nazev: "Stav", hodnota: (r) => NAZEV_OBCHODU[r.obchod] },
  { nazev: "Tarif", hodnota: (r) => r.tarif ?? "–" },
  { nazev: "Cena měsíčně (dnes)", hodnota: (r) => (r.cenaMesicne !== null ? kc(r.cenaMesicne) : null) },
  { nazev: "Velikost (zakázky 30 dní)", hodnota: (r) => (r.velikost ? NAZEV_VELIKOSTI[r.velikost] : null) },
  { oddil: "Aktivita v období", nazev: "Založené zakázky", hodnota: (r) => n(r.aktivita?.zalozene), skupina: "zalozene", format: (x) => cislo(Math.round(x)) },
  { nazev: "Dokončené zakázky", hodnota: (r) => n(r.aktivita?.dokoncene), skupina: "dokoncene", format: (x) => cislo(Math.round(x)) },
  { nazev: "Aktivní dny", hodnota: (r) => n(r.aktivita?.aktivniDny), skupina: "aktivniDny", format: (x) => cislo(Math.round(x)) },
  { nazev: "Aktivní členové", hodnota: (r) => n(r.aktivita?.aktivniClenove), skupina: "aktivniClenove", format: (x) => cislo(Math.round(x)) },
  { nazev: "Úkony (historie zakázek)", hodnota: (r) => n(r.aktivita?.ukony) },
  { oddil: "Funkce a spotřeba", nazev: "Používané funkce", hodnota: (r) => (r.funkce ? `${r.funkce.length} z ${FUNKCE.length - 1}` : null), skupina: "funkci", format: (x) => cislo(Math.round(x)) },
  { nazev: "SMS segmenty (odchozí)", hodnota: (r) => n(r.smsSegmenty), skupina: "smsSegmenty", format: (x) => cislo(Math.round(x)) },
  { nazev: "Úložiště", hodnota: (r) => (r.ulozisteGb === null ? null : `${r.ulozisteGb.toLocaleString("cs-CZ", { maximumFractionDigits: 2 })} GB`) },
  { nazev: "Hlášení chyb", hodnota: (r) => n(r.chyb), skupina: "chyb", format: (x) => cislo(Math.round(x)) },
  { oddil: "Peníze v období", nazev: "Příjmy", hodnota: (r) => (r.prijmy === null ? null : kc(r.prijmy)), skupina: "prijmy", format: kc },
  { nazev: "Přímé náklady", hodnota: (r) => (r.primeNaklady === null ? null : kc(r.primeNaklady)) },
  { nazev: "Příspěvek na úhradu", hodnota: (r) => (r.prispevek === null ? null : kc(r.prispevek)), skupina: "prispevek", format: kc },
  { nazev: "Příspěvková marže", hodnota: (r) => (r.prispevek === null ? null : procento(r.marze, 0)) },
];

export function Porovnani({ cesta, souhrny, data }: { cesta: Cesta; souhrny: SouhrnServisu[]; data: AdminData }) {
  const par = cesta.parametry ?? {};
  const { o: pO, k: pK, od: pOd, do: pDo, s: pS } = par;
  const ids = useMemo(() => (pS ?? "").split(",").filter((x) => souhrny.some((s) => s.id === x)).slice(0, MAX), [pS, souhrny]);
  const dnes = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  const o = useMemo(() => obdobiZParametru({ o: pO, k: pK, od: pOd, do: pDo }, dnes), [pO, pK, pOd, pDo, dnes]);
  const pred = useMemo(() => predchoziObdobi(o), [o]);
  const mesicu = mesiceObdobi(o).length;
  const prilisDlouhe = mesicu > MAX_MESICU;
  const h = useMemo(() => hraniceMesicu(o.od, o.do, dnes), [o.od, o.do, dnes]);
  const budouci = h.od >= dnes;
  const klic = data.nacteno && !prilisDlouhe && !budouci ? `${o.od}:${o.do}:${data.nacteno.toISOString().slice(0, 13)}` : null;

  // Vše za celé období pro VŠECHNY servisy – mediány skupin potřebují i nevybrané.
  const aktivita = useNacteni(klic && `rust:aktivita:${klic}`, () => nactiAktivitu(h.od, h.do));
  const pouziti = useNacteni(klic && `rust:pouziti:${klic}`, () => nactiPouziti(h.od, h.do));
  const chyby = useNacteni(klic && `rust:chyby:${klic}`, () => nactiChyby(h.od, h.do));
  const milniky = useNacteni(data.nacteno ? `rust:milniky:${data.nacteno.toISOString().slice(0, 13)}` : null, () => nactiMilniky());
  const stav = useEkonomikaObdobi(data, o, pred);
  const z = useZiskovost(data, o, stav);
  const nakladyNeuplne = useMemo(() => (stav.fin.data && stav.ek.data ? spocitejObdobi(stav.fin.data, stav.ek.data, data, o, pred, dnes, false).nakladyMan.neuplnost : []), [stav.fin.data, stav.ek.data, data, o, pred, dnes]);
  const spotreba = useMemo(() => (stav.spot.data && !stav.spot.nenasazeno ? new Map(stav.spot.data.map((x) => [x.serviceId, { smsSegmenty: x.smsOdchoziSegmenty, ulozisteBajtu: x.ulozisteBajtu }])) : null), [stav.spot.data, stav.spot.nenasazeno]);
  const ziskovost = useMemo(() => (z ? new Map(z.radky.map((r) => [r.serviceId, r])) : null), [z]);
  const nacitam = aktivita.nacitam || pouziti.nacitam || chyby.nacitam || milniky.nacitam || stav.spot.nacitam || (!z && !stav.fin.chyba && !stav.ek.chyba);

  const vstup = useMemo(() => ({
    souhrny, obdobi: { od: h.od.toISOString(), doEx: h.do.toISOString(), nazev: o.nazev, obsahujeDnes: h.obsahujeDnes },
    aktivita: aktivita.data, pouziti: pouziti.data, spotreba, ziskovost, chyby: chyby.data ? chybyPoServisech(chyby.data) : null, milniky: milniky.data, nakladyNeuplne,
  }), [souhrny, h, o.nazev, aktivita.data, pouziti.data, spotreba, ziskovost, chyby.data, milniky.data, nakladyNeuplne]);
  const radky = useMemo(() => (nacitam ? null : sestavPorovnani({ ...vstup, ids })), [nacitam, vstup, ids]);
  const skupiny = useMemo(() => (nacitam ? null : skupinyPodleVelikosti(sestavPorovnani({ ...vstup, ids: souhrny.filter((s) => s.obchodni).map((s) => s.id) }))), [nacitam, vstup, souhrny]);

  const chybejici = [
    aktivita.chyba && `aktivita (${aktivita.nenasazeno ? "na serveru chybí migrace" : aktivita.chyba})`,
    pouziti.chyba && `funkce (${pouziti.nenasazeno ? "na serveru chybí migrace" : pouziti.chyba})`,
    chyby.chyba && `chyby (${chyby.nenasazeno ? "na serveru chybí migrace" : chyby.chyba})`,
    stav.spot.nenasazeno && "spotřeba (chybí agregace owner_spotreba_servisu)",
    (stav.fin.chyba || stav.ek.chyba) && `peníze (${stav.fin.chyba ?? stav.ek.chyba})`,
  ].filter(Boolean) as string[];
  const velikosti = new Set((radky ?? []).map((r) => r.velikost));
  const tarify = new Set((radky ?? []).map((r) => r.tarif));
  const nastav = (x: string[]) => nastavParametry(cesta, { s: x.length ? x.join(",") : null });
  const navrhy = useMemo(() => souhrny.filter((s) => s.obchod === "platici" && !ids.includes(s.id)).sort((a, b) => (b.zakazky30 ?? 0) - (a.zakazky30 ?? 0)).slice(0, 4), [souhrny, ids]);

  return (
    <>
      <div className="ek-hlava">
        <div>
          <h1>Porovnání servisů
            <Info nadpis="Jak se porovnává">
              <p>Všechny vybrané servisy za stejné období a stejným výpočtem: aktivita podle data v Praze, funkce podle stejné definice jako Využití funkcí, peníze přímo z Ekonomiky (ziskovost servisů).</p>
              <p>Medián skupiny = prostřední hodnota obchodních servisů stejné velikosti (podle zakázek za posledních 30 dní). Pomáhá poznat, jestli je číslo na svou velikost obvyklé.</p>
            </Info>
          </h1>
          <p>Až {MAX} servisů vedle sebe – aktivita, funkce, spotřeba a peníze za stejné období.</p>
        </div>
        <div className="ek-hlava-akce"><VolbaObdobi cesta={cesta} o={o} /></div>
      </div>

      <div className="ow-box" style={{ padding: 12, marginBottom: 14 }}>
        <VyberServisu souhrny={souhrny} vybrane={ids} nastav={nastav} max={MAX} popis="Přidat servis k porovnání…" />
        {ids.length === 0 && navrhy.length > 0 && (
          <div className="ek-lista" style={{ marginTop: 10, marginBottom: 0 }}>
            <span className="ow-dim">Rychlý výběr:</span>
            <button type="button" className="ek-chip" onClick={() => nastav(navrhy.map((s) => s.id))}>{navrhy.length} největší platící</button>
          </div>
        )}
      </div>

      {prilisDlouhe ? <div className="ow-box"><Prazdno nadpis="Příliš dlouhé období">Porovnání počítá nejvýš {MAX_MESICU} měsíců najednou. Zkraťte období.</Prazdno></div>
        : budouci ? <div className="ow-box"><Prazdno nadpis="Období ještě nezačalo">Vyberte měsíc, který už začal.</Prazdno></div>
        : ids.length === 0 ? <div className="ow-box"><Prazdno nadpis="Vyberte servisy">Napište název nebo IČO do pole výše. Výběr se ukládá do adresy, takže jde poslat odkazem.</Prazdno></div>
        : (
          <>
            {(chybejici.length > 0 || (radky && (velikosti.size > 1 || tarify.size > 1 || h.obsahujeDnes))) && (
              <div className="ek-upozorneni" style={{ marginTop: 0, marginBottom: 14 }}>
                {chybejici.length > 0 && <div data-ton="pozor"><span>Nedostupné: {chybejici.join(", ")}. Tyto řádky jsou „–“, ne nula.</span></div>}
                {radky && velikosti.size > 1 && <div data-ton="klid"><span>Servisy jsou různě velké. Absolutní čísla nesrovnávejte napřímo – porovnejte každý s mediánem jeho skupiny níže.</span></div>}
                {radky && tarify.size > 1 && <div data-ton="klid"><span>Servisy mají různé tarify – liší se i dostupné funkce a kvóty SMS.</span></div>}
                {h.obsahujeDnes && <div data-ton="klid"><span>Období ještě běží (do dneška) – čísla nejsou konečná.</span></div>}
              </div>
            )}
            {!radky ? <div className="ow-box"><div style={{ padding: 16 }}><Skelet sirka={320} /></div></div> : (
              <>
                <div className="ow-box ow-rs-tabulka-desktop">
                  <div className="ow-tabulka-obal">
                    <table className="ow-tabulka ow-rs-porovnani">
                      <thead>
                        <tr><th>{o.nazev}</th>{radky.map((r) => <th key={r.id} className="ow-vpravo"><a href={sestavHash({ sekce: "servisy", servis: r.id })}>{r.nazev}</a></th>)}</tr>
                      </thead>
                      <tbody>
                        {RADKY.map((d) => (
                          <Fragment key={d.nazev}>
                            {d.oddil && <tr className="ow-rs-oddel"><th colSpan={radky.length + 1}>{d.oddil}</th></tr>}
                            <tr>
                              <th>{d.nazev}</th>
                              {radky.map((r) => {
                                const med = d.skupina && r.velikost ? skupiny?.find((g) => g.velikost === r.velikost)?.mediany[d.skupina] ?? null : null;
                                return <td key={r.id} className="ow-vpravo">{d.hodnota(r) ?? <span className="ow-dim" title="Nedostupné">–</span>}{med !== null && d.format && <small className="ow-dim" style={{ display: "block" }}>medián skupiny {d.format(med)}</small>}</td>;
                              })}
                            </tr>
                          </Fragment>
                        ))}
                        <tr className="ow-rs-oddel"><th colSpan={radky.length + 1}>Omezení srovnatelnosti</th></tr>
                        <tr><th>Poznámky</th>{radky.map((r) => <td key={r.id} style={{ whiteSpace: "normal", minWidth: 180, fontSize: 12 }}>{r.omezeni.length ? r.omezeni.map((x) => <div key={x}>{x}</div>) : <span className="ow-dim">bez omezení</span>}</td>)}</tr>
                      </tbody>
                    </table>
                  </div>
                </div>
                <div className="ow-rs-karty">
                  {radky.map((r) => (
                    <section key={r.id} className="ow-rs-karta">
                      <h3><a href={sestavHash({ sekce: "servisy", servis: r.id })}>{r.nazev}</a></h3>
                      <dl>
                        {RADKY.map((d) => <FragmentRadku key={d.nazev} nazev={d.nazev} hodnota={d.hodnota(r)} />)}
                      </dl>
                      {r.omezeni.length > 0 && <div className="ow-rs-omezeni">{r.omezeni.join(" ")}</div>}
                    </section>
                  ))}
                </div>
              </>
            )}

            {skupiny && skupiny.length > 0 && (
              <div className="ow-box" style={{ marginTop: 14 }}>
                <div className="ow-box-hlava">Medián skupin podobné velikosti <span>obchodní servisy, {o.nazev}</span></div>
                <div className="ow-tabulka-obal">
                  <table className="ow-tabulka ow-rs-porovnani">
                    <thead><tr><th>Metrika</th>{skupiny.map((g) => <th key={g.velikost} className="ow-vpravo">{NAZEV_VELIKOSTI[g.velikost]}<small className="ow-dim" style={{ display: "block", fontWeight: 400 }}>{sklon(g.servisu, "servis", "servisy", "servisů")}</small></th>)}</tr></thead>
                    <tbody>
                      {METRIKY_SKUPINY.map((m) => (
                        <tr key={m.id}><th>{m.nazev}</th>{skupiny.map((g) => <td key={g.velikost} className="ow-vpravo">{g.mediany[m.id] === null ? "–" : m.id === "prijmy" || m.id === "prispevek" ? kc(g.mediany[m.id]!) : cislo(Math.round(g.mediany[m.id]!))}</td>)}</tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}

      <StavDat n={milniky} co="Milníky servisů" />
      <details className="ow-definice" style={{ marginTop: 14 }}>
        <summary>Metodika a limity</summary>
        <ul>
          <li><b>Aktivita</b>: založené a dokončené zakázky podle data v Praze, aktivní dny = dny se založenou zakázkou nebo změnou stavu, aktivní členové = různí autoři změn v historii zakázek.</li>
          <li><b>Funkce</b>: funkce s aspoň jedním doloženým použitím v období (stejné měřítko jako Využití funkcí), bez zakázek samotných.</li>
          <li><b>Peníze</b>: přesně čísla Ekonomiky → Ziskovost (předepsané předplatné, jednorázové služby, provize; přímé náklady doložené i odhadnuté ze spotřeby). Bez sdílených nákladů – ty se dělí manažerským klíčem.</li>
          <li><b>Velikost</b> se určuje podle zakázek za posledních 30 dní (dnes), ne podle zvoleného období.</li>
          <li>Servis založený během období má čísla za kratší dobu; interní a testovací servisy nejsou ve skupinách.</li>
        </ul>
      </details>
    </>
  );
}

function FragmentRadku({ nazev, hodnota }: { nazev: string; hodnota: string | null }) {
  return <><dt>{nazev}</dt><dd>{hodnota ?? <span className="ow-dim">–</span>}</dd></>;
}
