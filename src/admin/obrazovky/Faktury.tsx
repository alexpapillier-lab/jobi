/**
 * Peníze → Faktury: faktury Jobi → servisům ve stejném tvaru jako Platby
 * (KPI, rychlé pohledy, tabulka), s vazbou faktura ↔ platby ↔ servis.
 *
 * Vystavení, odeslání, storno, dobropis, tarify a hromadné akce zůstávají
 * beze změny v záložce Správa a vystavení (FakturyJobiPanel) – tam jsou
 * i potvrzovací dialogy s výčtem dotčených faktur. Tento přehled jen čte;
 * platbu zapisuje sdíleným formulářem (idempotentní, viz finance/zapis.ts).
 */
import { useMemo, useState } from "react";
import type { AdminData } from "../data";
import { cislo, datum, kc } from "../format";
import { Kpi, Prazdno, Skelet, Stav } from "../ui";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { FakturyJobiPanel } from "../../pages/Settings/FakturyJobiPanel";
import { jeDemo } from "../demoRezim";
import { useZapisPlatby } from "../finance/kontext";
import { POHLEDY_FAKTUR, POPIS_STAVU, odpovidaPohleduFaktur, souhrnFaktur, stavFakturyPrehled, useFaktury, type PohledFaktur, type StavFakturyPrehled } from "../finance/faktury";
import type { Ton } from "../prehled";

const ZOBRAZENI = [{ id: "prehled", nazev: "Přehled faktur" }, { id: "sprava", nazev: "Správa a vystavení" }] as const;
type Zobrazeni = (typeof ZOBRAZENI)[number]["id"];
const TON: Record<StavFakturyPrehled, Ton> = { zaplacena: "ok", castecne: "pozor", po_splatnosti: "problem", ceka: "klid", stornovana: "klid", opravna: "klid" };
const PORADI: Record<StavFakturyPrehled, number> = { po_splatnosti: 0, castecne: 1, ceka: 2, zaplacena: 3, opravna: 4, stornovana: 5 };
const DRUH: Record<string, string> = { predplatne: "Předplatné", doplatek: "Doplatek", jednorazova: "Jednorázová", opravna: "Opravný doklad" };
const ZDROJ: Record<string, string> = { rucne: "ručně", banka: "banka", import: "import", kredit: "z kreditu" };
const DEN = 86_400_000;

export function Faktury({ cesta, data, servisy }: { cesta: Cesta; data: AdminData; servisy: { service_id: string; service_name: string }[] }) {
  const par = cesta.parametry ?? {};
  const zobrazeni: Zobrazeni = par.z === "sprava" ? "sprava" : "prehled";
  return (
    <>
      <div className="ow-head">
        <div>
          <h1>Faktury</h1>
          <p>Faktury, které Jobi vystavuje servisům za předplatné a doplňky. Faktury, které servisy vystavují svým zákazníkům, sem nepatří – jsou v aplikaci servisu.</p>
        </div>
      </div>
      <div className="ow-tabs" role="tablist" aria-label="Zobrazení faktur">
        {ZOBRAZENI.map((z) => <button key={z.id} type="button" role="tab" className="ow-tab" aria-selected={zobrazeni === z.id} aria-pressed={zobrazeni === z.id} onClick={() => nastavParametry(cesta, { z: z.id === "prehled" ? null : z.id })}>{z.nazev}</button>)}
      </div>
      {zobrazeni === "sprava"
        ? (jeDemo() ? <div className="ow-box"><Prazdno nadpis="V ukázkovém režimu nedostupné">Správa faktur pracuje jen s ostrými daty.</Prazdno></div> : <FakturyJobiPanel />)
        : <Prehled cesta={cesta} data={data} servisy={servisy} />}
    </>
  );
}

function Prehled({ cesta, data, servisy }: { cesta: Cesta; data: AdminData; servisy: { service_id: string; service_name: string }[] }) {
  const par = cesta.parametry ?? {};
  const dnes = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  const rok = Number(par.rok) || dnes.getFullYear();
  const pohled: PohledFaktur = POHLEDY_FAKTUR.some((p) => p.id === par.p) ? (par.p as PohledFaktur) : "vse";
  const dotaz = (par.q ?? "").trim().toLowerCase();
  const { otevri, zmena } = useZapisPlatby();
  const f = useFaktury(data, rok);
  const [posledniZmena, setPosledniZmena] = useState(zmena);
  if (zmena !== posledniZmena) { setPosledniZmena(zmena); f.obnov(); }
  const [otevrena, setOtevrena] = useState<string | null>(null);

  // Jména z evidence plateb i ze seznamu servisů (majitel Jobi nemusí být členem každého servisu).
  const nazvy = useMemo(() => new Map([...data.platby.map((p) => [p.serviceId, p.nazev] as const), ...servisy.map((s) => [s.service_id, s.service_name] as const)]), [servisy, data.platby]);
  const nazev = (id: string | null) => (id ? nazvy.get(id) ?? "Neznámý servis" : "Bez servisu");
  const sStavem = useMemo(() => (f.data ?? []).map((x) => ({ ...x, s: stavFakturyPrehled(x, dnes) })), [f.data, dnes]);
  const pocty = useMemo(() => Object.fromEntries(POHLEDY_FAKTUR.map((p) => [p.id, sStavem.filter((x) => odpovidaPohleduFaktur(x.s, p.id)).length])) as Record<PohledFaktur, number>, [sStavem]);
  const souhrn = f.data ? souhrnFaktur(f.data, dnes) : null;
  const radky = useMemo(() => sStavem
    .filter((x) => odpovidaPohleduFaktur(x.s, pohled))
    .filter((x) => !dotaz || x.cislo.toLowerCase().includes(dotaz) || nazev(x.serviceId).toLowerCase().includes(dotaz))
    .sort((a, b) => PORADI[a.s] - PORADI[b.s] || (a.splatnost < b.splatnost ? -1 : 1)),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [sStavem, pohled, dotaz, nazvy]);
  const tentoRok = dnes.getFullYear();
  const mira = souhrn && souhrn.vystaveno > 0 ? souhrn.uhrazeno / souhrn.vystaveno : null;

  return (
    <>
      <div className="ow-lista">
        <div className="ow-segment" role="group" aria-label="Rok vystavení">
          <button type="button" onClick={() => nastavParametry(cesta, { rok: String(rok - 1) })} aria-label="Předchozí rok">‹</button>
          <button type="button" aria-pressed="true">{rok}</button>
          <button type="button" onClick={() => nastavParametry(cesta, { rok: rok + 1 >= tentoRok ? null : String(rok + 1) })} disabled={rok >= tentoRok} aria-label="Další rok">›</button>
        </div>
        <span className="ow-lista-pocet">faktury vystavené v roce {rok}</span>
        <button type="button" className="ow-btn" onClick={f.obnov} disabled={f.nacitam}>{f.nacitam ? "Načítám…" : "Obnovit"}</button>
      </div>

      {f.chyba ? <div className="ow-box"><Prazdno nadpis="Faktury se nepodařilo načíst">{f.chyba}</Prazdno></div> : (
        <>
          <div className="ow-kpis ow-kpis-5">
            <Kpi nazev="Vystaveno" nacitam={f.nacitam} hodnota={souhrn ? kc(souhrn.vystaveno) : "–"} napoveda="Součet faktur vystavených v roce, bez stornovaných a opravných dokladů." poznamka={souhrn ? `${cislo(sStavem.filter((x) => x.s !== "stornovana" && x.s !== "opravna").length)} faktur` : null} />
            <Kpi nazev="Uhrazeno" nacitam={f.nacitam} hodnota={souhrn ? kc(souhrn.uhrazeno) : "–"} napoveda="Kolik z těchto faktur je uhrazeno (přijaté platby a kredit započtené na fakturu). Přeplatek se nepočítá – jde do kreditu." poznamka={mira !== null ? `${Math.round(mira * 100)} % vystaveného` : null} />
            <Kpi nazev="Zbývá uhradit" nacitam={f.nacitam} hodnota={souhrn ? kc(souhrn.zbyva) : "–"} napoveda="Neuhrazená část faktur (včetně ještě nesplatných)." poznamka={souhrn ? `${cislo(pocty.neuhrazene)} neuhrazených` : null} />
            <Kpi nazev="Po splatnosti" nacitam={f.nacitam} hodnota={souhrn ? <span data-ton={souhrn.poSplatnostiPocet ? "problem" : undefined}>{kc(souhrn.poSplatnosti)}</span> : "–"} napoveda="Neuhrazená část faktur vystavených ve zvoleném roce, po dni splatnosti, k dnešku. Platby → Po splatnosti počítá posledních 12 měsíců a zahrnuje i ruční evidenci bez faktury – proto se částky mohou lišit." poznamka={souhrn ? `${cislo(souhrn.poSplatnostiPocet)} faktur` : null} href={sestavHash({ sekce: "penize", cast: "platby", parametry: { z: "pohledavky" } })} />
            <Kpi nazev="Opravné doklady" nacitam={f.nacitam} hodnota={souhrn ? kc(souhrn.opravy) : "–"} napoveda="Součet dobropisů (záporné částky). Snižují tržby, nejsou to vrácené peníze." poznamka="dobropisy v roce" />
          </div>

          <div className="ow-lista">
            <div className="ow-chips" role="group" aria-label="Rychlé pohledy">
              {POHLEDY_FAKTUR.map((p) => (
                <button key={p.id} type="button" className="ow-chip" aria-pressed={pohled === p.id} onClick={() => nastavParametry(cesta, { p: p.id === "vse" ? null : p.id })}>
                  {p.nazev}<small>{f.data ? cislo(pocty[p.id]) : "…"}</small>
                </button>
              ))}
            </div>
            <input className="ow-input" type="search" value={par.q ?? ""} onChange={(e) => nastavParametry(cesta, { q: e.target.value })} placeholder="Hledat číslo faktury nebo servis" aria-label="Hledat ve fakturách" />
          </div>

          <div className="ow-tabulka-obal">
            <table className="ow-tabulka ow-tabulka-penize" data-karty>
              <thead><tr><th>Faktura</th><th>Servis</th><th data-desktop>Druh</th><th data-desktop>Období</th><th data-desktop>Splatnost</th><th className="ow-r">Částka</th><th className="ow-r">Uhrazeno</th><th>Stav</th><th data-desktop>Platby</th><th aria-label="Akce" /></tr></thead>
              <tbody>
                {f.nacitam ? Array.from({ length: 6 }, (_, i) => <tr key={i}><td colSpan={10}><Skelet sirka={240} /></td></tr>)
                  : radky.length === 0 ? <tr><td colSpan={10}><Prazdno nadpis={pohled === "vse" && !dotaz ? `V roce ${rok} nebyla vystavena žádná faktura` : "Nic neodpovídá"}>{pohled === "vse" && !dotaz ? "Faktury se vystavují v záložce Správa a vystavení. Automatická fakturace je vypnutá." : "Zkuste jiný pohled nebo hledání."}</Prazdno></td></tr>
                  : radky.map((x) => {
                    const zbyva = Math.max(0, x.castka - x.uhrazeno);
                    const dniPo = x.s === "po_splatnosti" ? Math.floor((dnes.getTime() - new Date(`${x.splatnost}T12:00:00`).getTime()) / DEN) : 0;
                    const lzeZapsat = zbyva > 0 && x.serviceId && x.s !== "stornovana" && x.s !== "opravna" && (x.druh === "predplatne" || x.druh === "doplatek");
                    const rozbaleno = otevrena === x.id;
                    return (
                      <tr key={x.id} aria-expanded={rozbaleno} onClick={() => setOtevrena(rozbaleno ? null : x.id)} style={{ cursor: "pointer" }}>
                        <td className="ow-num"><b>{x.cislo}</b>{rozbaleno && <div className="ow-dim" style={{ fontWeight: 400 }}>vystaveno {datum(x.vystaveno)}{x.odeslano ? ` · odesláno ${datum(x.odeslano)}` : " · neodesláno"}</div>}
                          {rozbaleno && <div className="ow-jen-mobil ow-dim" style={{ fontWeight: 400, flexDirection: "column" }}><span>{DRUH[x.druh] ?? x.druh} · {x.obdobi} · splatnost {datum(x.splatnost)}</span>{x.platby.map((p) => <span key={p.id}>platba {datum(p.prijato)} · {kc(p.castka)}</span>)}</div>}</td>
                        <td>{x.serviceId ? <a href={sestavHash({ sekce: "servisy", servis: x.serviceId })} onClick={(e) => e.stopPropagation()}>{nazev(x.serviceId)}</a> : <span className="ow-dim">{nazev(null)}</span>}</td>
                        <td data-desktop>{DRUH[x.druh] ?? x.druh}</td>
                        <td className="ow-num" data-desktop>{x.obdobi}{x.mesicu > 1 ? ` · ${x.mesicu} měs.` : ""}</td>
                        <td className="ow-num" data-desktop>{datum(x.splatnost)}</td>
                        <td className="ow-r ow-num" data-k="Částka">{kc(x.castka)}</td>
                        <td className="ow-r ow-num" data-k="Uhrazeno">{x.uhrazeno ? kc(x.uhrazeno) : <span className="ow-dim">0</span>}{zbyva > 0 && x.uhrazeno > 0 && <div className="ow-dim">zbývá {kc(zbyva)}</div>}</td>
                        <td><Stav ton={TON[x.s]}>{POPIS_STAVU[x.s]}{dniPo > 0 ? ` · ${dniPo} d` : ""}</Stav></td>
                        <td data-desktop>
                          {x.platby.length === 0 ? <span className="ow-dim">–</span>
                            : rozbaleno ? <ul className="ow-platby-faktury">{x.platby.map((p) => <li key={p.id} className="ow-num">{datum(p.prijato)} · {kc(p.castka)} <span className="ow-dim">{ZDROJ[p.zdroj] ?? p.zdroj}</span></li>)}</ul>
                            : <span className="ow-num" title={x.platby.map((p) => `${datum(p.prijato)}: ${kc(p.castka)}`).join("\n")}>{x.platby.length}× · {datum(x.platby[x.platby.length - 1].prijato)}</span>}
                        </td>
                        <td className="ow-r ow-karta-akce" onClick={(e) => e.stopPropagation()}>
                          {lzeZapsat ? <button type="button" className="ow-btn" data-maly onClick={() => otevri({ serviceId: x.serviceId!, obdobi: x.obdobi, fakturaId: x.id })}>Zapsat platbu</button>
                            : x.serviceId && x.druh !== "jednorazova" && x.druh !== "opravna" ? <a className="ow-odkaz" href={sestavHash({ sekce: "penize", cast: "platby", parametry: { z: "rocni", rok: x.obdobi.slice(0, 4), q: nazev(x.serviceId) } })}>V historii</a> : null}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
          <details className="ow-definice">
            <summary>Jak se počítá</summary>
            <ul>
              <li><b>Stav faktury</b> se odvozuje z částky a uhrazené části: uhrazeno ≥ částka = zaplacená; nezaplacená po dni splatnosti = po splatnosti (i když část přišla); jinak čeká nebo částečně.</li>
              <li><b>Platby</b> jsou přijaté platby započtené na fakturu (jobi_platby_alokace). Zrušené a vrácené platby se neukazují. Přeplatek je v kreditu servisu.</li>
              <li><b>Zapsat platbu</b> u předplatného a doplatku otevře stejný formulář jako v Platbách (idempotentní klíč, částečná úhrada i přeplatek → kredit). Jednorázové faktury a storna se řeší v Správě a vystavení.</li>
              <li>Platba faktury, stav faktury a nárok na moduly jsou oddělené: nárok přepočítává databáze podle pravidel tarifu, tento přehled ho nemění.</li>
              <li>Automatická fakturace je vypnutá; nic se tu nevystavuje ani neodesílá.</li>
              <li>Zdroje: jobi_faktury (podle data vystavení), jobi_platby_alokace, jobi_platby_prijate.</li>
            </ul>
          </details>
        </>
      )}
    </>
  );
}
