/**
 * Onboarding → Konverze (bod 22). Historická konverze jen z doložených
 * časů (rust_milniky_servisu): založení, první zakázka, první dokončená,
 * pravidelné používání, první platba, ukončení. Ze zakázek se bere jen
 * první a první dokončená – nikdy se neodvozuje z dnešního stavu. Krok
 * „Základní konfigurace“ má čas z telemetrie První kroky (onboarding_kroky,
 * zapisuje se od 8. 12. 2026) – u dříve hotových servisů je to čas prvního hlášení.
 */
import { useMemo } from "react";
import "../ekonomika/ekonomika.css";
import "./rust.css";
import type { AdminData } from "../data";
import { cisla, type SouhrnServisu } from "../prehled";
import { sestavHash } from "../smerovani";
import { cislo, kc } from "../format";
import { Prazdno, Skelet } from "../ui";
import { posunMesic } from "../finance/model";
import { mesiceMezi, nazevMesice, pohybyMrr, souhrnNakladu, type Pravidelny } from "../ekonomika/model";
import { useEkonomika } from "../ekonomika/data";
import { M } from "../ekonomika/vypocet";
import { Info } from "../ekonomika/prvky";
import { FAZE, NAZEV_FAZE, cacLtv, kohorty, rozlozeniFazi, sklon, type Faze, type VstupCrm } from "./model";
import { mesicTed, nactiMilniky, useNacteni } from "./data";
import { StavDat } from "./prvky";

const SLOUPCE: Faze[] = ["konfigurace", "prvni_zakazka", "prvni_dokoncena", "pravidelne", "placeny", "ukonceni"];

export function Konverze({ souhrny, data, crm = null }: { souhrny: SouhrnServisu[]; data: AdminData; crm?: VstupCrm }) {
  const ted = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  const milniky = useNacteni(data.nacteno ? `rust:milniky:${data.nacteno.toISOString().slice(0, 13)}` : null, () => nactiMilniky());
  // Interní a testovací servisy do konverze nepatří (vypnuté ano – to je ukončení).
  const zakaznicke = useMemo(() => new Set(souhrny.filter((s) => s.obchod !== "interni" && s.obchod !== "testovaci").map((s) => s.id)), [souhrny]);
  const seznam = useMemo(() => (milniky.data ? [...milniky.data.values()].filter((m) => zakaznicke.has(m.serviceId)) : null), [milniky.data, zakaznicke]);
  const k = useMemo(() => (seznam ? kohorty(seznam, ted, 12) : null), [seznam, ted]);
  const rozlozeni = useMemo(() => (seznam ? rozlozeniFazi(seznam, ted) : null), [seznam, ted]);
  const telemetrie = !!seznam?.some((m) => m.telemetrie);
  const maxF = rozlozeni ? Math.max(1, ...Object.values(rozlozeni)) : 1;

  // CAC / LTV – stejné vstupy jako Ekonomika → SaaS analytika, jen přísnější podmínky.
  const tento = mesicTed(ted);
  const ek = useEkonomika(data, `${posunMesic(tento, -8)}-01`);
  const c = useMemo(() => cisla(data, souhrny, "Platby" in data.selhalo), [data, souhrny]);
  const cl = useMemo(() => {
    if (!ek.data) return null;
    const mesice = mesiceMezi(posunMesic(tento, -6), posunMesic(tento, -1));
    const pohyby = pohybyMrr(ek.data.ceny, mesice);
    const prav = new Map<string, Pravidelny>(ek.data.pravidelne.map((p) => [p.id, p]));
    const mkt = ek.data.kategorie.find((x) => x.kod === "marketing")?.id ?? null;
    const marketing6 = mkt ? mesice.reduce((s, m) => s + (souhrnNakladu(ek.data!.naklady, prav, M(m), ted).poKategoriich.get(mkt) ?? 0), 0) : null;
    const arpa = c.mrr !== null && c.platicich ? c.mrr / c.platicich : null;
    const m3 = [1, 2, 3].map((i) => souhrnNakladu(ek.data!.naklady, prav, M(posunMesic(tento, -i)), ted));
    const variabilni = m3.reduce((s, x) => s + x.podleFixnosti.variabilni, 0) / 3;
    const podilPrimych = arpa && c.platicich ? Math.min(1, variabilni / c.platicich / arpa) : null;
    return cacLtv({ pohyby, marketing6, arpa, podilPrimych });
  }, [ek.data, tento, ted, c.mrr, c.platicich]);

  const zdroje = crm?.zdrojeZiskani ?? null;
  const poZdrojich = useMemo(() => {
    if (!zdroje || !seznam) return null;
    const m = new Map<string, { servisu: number; prvniZakazka: number; placeny: number }>();
    for (const x of seznam) {
      const z = zdroje.get(x.serviceId) ?? "Neuvedeno";
      const r = m.get(z) ?? { servisu: 0, prvniZakazka: 0, placeny: 0 };
      r.servisu++; if (x.prvniZakazka) r.prvniZakazka++; if (x.prvniPlatba || x.placenyOd) r.placeny++;
      m.set(z, r);
    }
    return [...m.entries()].sort((a, b) => b[1].servisu - a[1].servisu);
  }, [zdroje, seznam]);

  return (
    <>
      <section className="ow-box" style={{ marginTop: 16 }}>
        <div className="ow-box-hlava">Historická konverze podle měsíce založení
          <span>{seznam ? sklon(seznam.length, "zákaznický servis", "zákaznické servisy", "zákaznických servisů") : ""}</span>
          <Info nadpis="Jak se konverze počítá" vpravo>
            <p>Každý servis patří do kohorty podle měsíce založení. Pro každou fázi se počítá, kolik servisů ji doloženě dosáhlo – celkem a do 30 dní od založení.</p>
            <p>Zdroje časů: první zakázka a první dokončená (ze zakázek jen tyto dva údaje), pravidelné používání = první den, kdy měl servis za posledních 30 dní aspoň 8 dní se zakázkou; placený = první zapsaná platba nebo cena v historii cen; ukončení = datum zrušení předplatného.</p>
            <p>Základní konfigurace = kdy aplikace servisu poprvé nahlásila splnění posledního povinného kroku První kroky (telemetrie se ukládá od 8. 12. 2026). Servisy, které kroky splnily dřív, mají čas prvního hlášení, ne skutečného splnění. Bez hlášení (např. jen starší desktopová verze) je krok „neměřeno“.</p>
          </Info>
        </div>
        <StavDat n={milniky} co="Milníky servisů" />
        {!milniky.chyba && (!k ? <div style={{ padding: 14 }}><Skelet sirka={320} /></div> : k.length === 0 ? <Prazdno nadpis="Zatím žádný zákaznický servis" /> : (
          <div className="ow-tabulka-obal" style={{ border: 0, borderRadius: 0 }}>
            <table className="ow-tabulka ow-rs-funnel" data-husta>
              <thead><tr>
                <th>Kohorta</th><th className="ow-vpravo">Servisů</th>
                {SLOUPCE.map((f) => <th key={f} className="ow-vpravo" data-desktop={f === "konfigurace" || f === "ukonceni" ? "" : undefined}>{NAZEV_FAZE[f]}</th>)}
                <th className="ow-vpravo" data-desktop title="Medián dní od založení k první zakázce">Dní k 1. zakázce</th>
              </tr></thead>
              <tbody>
                {[...k].reverse().map((r) => (
                  <tr key={r.mesic} style={{ cursor: "default" }}>
                    <td className="ow-nazev">{nazevMesice(r.mesic)}{r.nedozrala && <small className="ow-dim" title="Kohorta je mladší než 30 dní"> · běží</small>}</td>
                    <td className="ow-vpravo">{cislo(r.servisu)}</td>
                    {SLOUPCE.map((f) => {
                      const d = r.dosazeno[f];
                      return (
                        <td key={f} className="ow-vpravo" data-desktop={f === "konfigurace" || f === "ukonceni" ? "" : undefined}>
                          {d === null ? <span className="ow-dim" title="Aplikace servisu splnění zatím nenahlásila">neměřeno</span> : <>
                            {cislo(d.kdykoli)} <span className="ow-dim">({Math.round((d.kdykoli / r.servisu) * 100)} %)</span>
                            {f !== "ukonceni" && <small className="ow-dim" style={{ display: "block" }}>do 30 d: {cislo(d.do30)}</small>}
                          </>}
                        </td>
                      );
                    })}
                    <td className="ow-vpravo" data-desktop>{r.dniKPrvniZakazce === null ? <span className="ow-dim">–</span> : cislo(Math.round(r.dniKPrvniZakazce))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        <div className="ow-box-pata ow-dim">Procento je z velikosti kohorty. Mladé kohorty ještě nemají čas fáze dosáhnout – nesrovnávejte je napřímo se staršími.</div>
      </section>

      <section className="ow-box" style={{ marginTop: 16 }}>
        <div className="ow-box-hlava">Kde jsou zákaznické servisy dnes <span>poslední dosažená fáze</span></div>
        {!rozlozeni ? <div style={{ padding: 14 }}><Skelet sirka={260} /></div> : [...FAZE, "nevime" as const].filter((f) => f !== "konfigurace" || telemetrie).map((f) => (
          <div key={f} className="ow-row ow-trychtyr">
            <span className="ow-row-text"><b>{f === "nevime" ? "Bez doloženého milníku" : NAZEV_FAZE[f]}</b>{f === "registrace" && <small>účet vlastníka bez dalšího kroku</small>}{f === "nevime" && <small>chybí i čas založení</small>}</span>
            <span className="ow-podil" style={{ width: 260 }}><i style={{ width: `${(rozlozeni[f] / maxF) * 100}%` }} /></span>
            <span className="ow-num" style={{ width: 48, textAlign: "right", fontWeight: 600 }}>{cislo(rozlozeni[f])}</span>
          </div>
        ))}
      </section>

      <div className="ow-rs-dvojice" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(300px, 100%), 1fr))", gap: 16, marginTop: 16 }}>
        <section className="ow-box">
          <div className="ow-box-hlava">Zdroje získání <span>z CRM</span></div>
          {!zdroje ? <Prazdno nadpis="Zatím bez zdrojů">Zdroj získání zákazníka (doporučení, web, veletrh…) se vyplňuje v CRM profilu servisu. Data CRM se teď nenačetla, proto tu konverze podle zdroje není.</Prazdno>
            : !poZdrojich ? <div style={{ padding: 14 }}><Skelet sirka={200} /></div>
            : poZdrojich.map(([z, r]) => (
              <div key={z} className="ow-row"><span className="ow-row-text"><b>{z}</b><small>{r.prvniZakazka} s první zakázkou · {r.placeny} platí nebo platilo</small></span><span className="ow-num">{cislo(r.servisu)}</span></div>
            ))}
        </section>
        <section className="ow-box">
          <div className="ow-box-hlava">CAC a LTV
            <Info nadpis="Metodika" vpravo>
              <p>CAC = marketingové náklady posledních 6 ukončených měsíců / noví platící za stejných 6 měsíců (z historie cen).</p>
              <p>LTV = ARPA × (1 − variabilní náklady na servis / ARPA) / průměrný měsíční churn. Stejné vstupy jako Ekonomika → SaaS analytika.</p>
              <p>Ukazuje se jen při 6 celých měsících historie, aspoň 3 nových platících, aspoň 1 odchodu a evidovaných nákladech na marketing.</p>
            </Info>
          </div>
          {ek.chyba ? <Prazdno nadpis="Ekonomiku se nepodařilo načíst">{ek.chyba}</Prazdno>
            : !cl ? <div style={{ padding: 14 }}><Skelet sirka={200} /></div>
            : !cl.dostupne ? (
              <div style={{ padding: "10px 14px" }}>
                <p style={{ margin: "0 0 6px", fontWeight: 600 }}>Zatím nespolehlivé – nepočítá se</p>
                <ul style={{ margin: 0, paddingLeft: 18, color: "var(--ow-dim)" }}>{cl.duvody.map((d) => <li key={d}>{d}</li>)}</ul>
              </div>
            ) : (
              <div style={{ padding: "10px 14px", display: "grid", gap: 4 }}>
                <div className="ow-row" style={{ padding: 0, border: 0 }}><span className="ow-row-text"><b>CAC</b></span><span className="ow-num">{kc(cl.cac)}</span></div>
                <div className="ow-row" style={{ padding: 0, border: 0 }}><span className="ow-row-text"><b>LTV</b></span><span className="ow-num">{kc(cl.ltv)}</span></div>
                <div className="ow-row" style={{ padding: 0, border: 0 }}><span className="ow-row-text"><b>LTV / CAC</b></span><span className="ow-num">{cl.pomer.toLocaleString("cs-CZ", { maximumFractionDigits: 1 })}×</span></div>
                <small className="ow-dim">{cl.metodika}</small>
              </div>
            )}
          <div className="ow-box-pata"><a className="ow-btn" data-maly href={sestavHash({ sekce: "penize", cast: "ekonomika", parametry: { z: "saas" } })}>SaaS analytika</a></div>
        </section>
      </div>
    </>
  );
}
