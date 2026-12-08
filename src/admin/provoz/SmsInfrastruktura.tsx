/**
 * Provoz → SMS infrastruktura (bod 16). Přepis původního SmsPoolPanel se zachováním
 * všech funkcí: sdílená čísla a kapacita, připojené servisy, kolize, zadržené zprávy
 * (zobrazit / přiřadit / odložit), spotřeba, audit. Navíc: segmenty vůči limitům,
 * chyby doručení, trend po měsících a odhad nákladů ze sazeb (naklady_sazby).
 *
 * Telefony a texty zůstávají skryté; odhalení jen přes existující auditovanou
 * proceduru sms_owner_odhal. Žádná testovací SMS, nic neobchází souhlas zákazníka.
 */
import { useMemo, useState } from "react";
import { cislo, kc } from "../format";
import { Kpi, Prazdno, Skelet, Stav } from "../ui";
import { sestavHash, type Cesta } from "../smerovani";
import { klient, useNacteni, volej, type Vysledek } from "./data";
import { posledniMesice } from "./model";
import { Cas, Hlava, Nenasazeno, OdkazServisu, Prubeh } from "./prvky";

type ServisRef = { id: string; nazev: string | null; aktivni?: boolean };
type Cislo = { twilio_number: string; zeme: string; aktivni: boolean; prijima_nove: boolean; obsazeno: number; servisy: ServisRef[]; vazeb: number; odhlasenych: number };
type Kolize = { klic: string; twilio_number: string; telefon: string; typy: string[]; pokusu: number; servisy: ServisRef[]; vazba: ServisRef | null; posledni_at: string };
type Neprirazena = { id: string; twilio_number: string; telefon: string; prijato_at: string; duvod: string; znaku: number; klicove_slovo: string | null };
type Prehled = {
  nastaveni: { kapacita: number; upozorneni_pct: number };
  cisla: Cislo[]; kolize: Kolize[]; neprirazene: Neprirazena[];
  spotreba: { id: string; nazev: string | null; odchozi: number; prichozi: number }[];
  zadrzeno_mesic: number;
  audit: { akce: string; objekt: string; poznamka: string | null; kdy: string }[];
};
type SpotrebaServisu = { serviceId: string; nazev: string; smsSegmenty: number; smsBezRezervace: number; smsLimit: number | null; smsZapnuto: boolean };
type Doruceni = {
  od: string;
  servisy: { serviceId: string; odchozich: number; doruceno: number; nedoruceno: number; bezStavu: number; prichozich: number; posledniNedoruceni: string | null }[];
  mesice: { mesic: string; odchozich: number; prichozich: number; nedoruceno: number }[];
};
type Sazby = { odchozi: number | null; prichozi: number | null; cislo: number | null };
type Akce = { typ: "prirad" | "zahod" | "kolize"; id: string; service: string; poznamka: string };

const DUVODY: Record<string, string> = {
  bez_vazby: "telefon nemá vazbu na servis",
  kolize: "telefon v kolizi",
  nezname_cislo: "číslo mimo pool",
  servis_neexistuje: "servis z vazby už neexistuje",
  chyba: "chyba při zpracování – zkontroluj ručně",
};

/** Platné sazby (poslední platnost_od ≤ dnes), přepočtené na Kč. Bez řádku = null (žádný odhad). */
async function nactiSazby(): Promise<Vysledek<Sazby>> {
  const sb = klient();
  if (!sb) return { chyba: "Chybí konfigurace Supabase." };
  const dnes = new Date().toISOString().slice(0, 10);
  const { data, error } = await sb.from("naklady_sazby").select("klic, platnost_od, cena, kurz_czk").lte("platnost_od", dnes).order("platnost_od", { ascending: false });
  if (error) return error.code === "42P01" || error.code === "PGRST205" ? { nenasazeno: true } : { chyba: error.message };
  const posledni = (k: string) => { const r = (data as { klic: string; cena: number; kurz_czk: number }[]).find((x) => x.klic === k); return r ? Number(r.cena) * Number(r.kurz_czk) : null; };
  return { data: { odchozi: posledni("sms_odchozi_segment"), prichozi: posledni("sms_prichozi_segment"), cislo: posledni("telefonni_cislo_mesic") } };
}

export function SmsInfrastruktura({ cesta, nazvy }: { cesta: Cesta; nazvy: Map<string, string> }) {
  const p = useNacteni(() => volej<Prehled>("sms_owner_prehled"), "sms-prehled");
  const sp = useNacteni(() => volej<{ servisy: SpotrebaServisu[] }>("jobi_spotreba_prehled"), "sms-spotreba");
  const dor = useNacteni(() => volej<Doruceni>("owner_sms_doruceni", { p_dni: 30 }), "sms-doruceni");
  const saz = useNacteni(nactiSazby, "sms-sazby");
  const [odhaleno, setOdhaleno] = useState<Record<string, { telefon: string; text?: string }>>({});
  const [akce, setAkce] = useState<Akce | null>(null);
  const [nastaveni, setNastaveni] = useState<{ kapacita: string; pct: string } | null>(null);
  const [pracuji, setPracuji] = useState(false);
  const [hlaska, setHlaska] = useState<{ ton: "ok" | "problem"; text: string } | null>(null);
  const ted = p.kdy ?? new Date();
  const d = p.data;
  const obnovVse = () => { p.obnov(); sp.obnov(); dor.obnov(); saz.obnov(); };

  const proved = async (fn: string, args: Record<string, unknown>, hotovo: string) => {
    setPracuji(true);
    const r = await volej(fn, args);
    setPracuji(false);
    if (!("data" in r)) { setHlaska({ ton: "problem", text: "chyba" in r ? r.chyba : "Funkce na serveru není." }); return; }
    setHlaska({ ton: "ok", text: hotovo });
    setAkce(null);
    setNastaveni(null);
    p.obnov();
  };
  const odhal = async (objekt: "neprirazena" | "kolize", id: string) => {
    const r = await volej<{ telefon: string; text?: string }>("sms_owner_odhal", { p_objekt: objekt, p_id: id });
    if (!("data" in r)) { setHlaska({ ton: "problem", text: "chyba" in r ? r.chyba : "Funkce na serveru není." }); return; }
    setOdhaleno((o) => ({ ...o, [id]: r.data }));
    p.obnov(); // zobrazení se zapsalo do auditu
  };

  // Spotřeba tento měsíc: segmenty a limit (jobi_spotreba_prehled) + zprávy (sms_owner_prehled) + doručení 30 dní.
  const radky = useMemo(() => {
    const m = new Map<string, { id: string; zpravOdch: number; zpravPrich: number; segmentu: number | null; limit: number | null; zapnuto: boolean | null; nedoruceno: number | null; odchozich30: number | null; posledniNedoruceni: string | null }>();
    const radek = (id: string) => { if (!m.has(id)) m.set(id, { id, zpravOdch: 0, zpravPrich: 0, segmentu: null, limit: null, zapnuto: null, nedoruceno: null, odchozich30: null, posledniNedoruceni: null }); return m.get(id)!; };
    for (const s of d?.spotreba ?? []) { const r = radek(s.id); r.zpravOdch = s.odchozi; r.zpravPrich = s.prichozi; }
    for (const s of sp.data?.servisy ?? []) if (s.smsSegmenty || s.smsBezRezervace || s.smsZapnuto) { const r = radek(s.serviceId); r.segmentu = s.smsSegmenty + s.smsBezRezervace; r.limit = s.smsLimit; r.zapnuto = s.smsZapnuto; }
    for (const s of dor.data?.servisy ?? []) { const r = radek(s.serviceId); r.nedoruceno = s.nedoruceno; r.odchozich30 = s.odchozich; r.posledniNedoruceni = s.posledniNedoruceni; }
    return [...m.values()].sort((a, b) => (b.segmentu ?? b.zpravOdch) - (a.segmentu ?? a.zpravOdch));
  }, [d, sp.data, dor.data]);

  const segmentuCelkem = sp.data ? sp.data.servisy.reduce((s, x) => s + x.smsSegmenty + x.smsBezRezervace, 0) : null;
  const prichozichCelkem = d ? d.spotreba.reduce((s, x) => s + x.prichozi, 0) : null;
  const odhad = (segmentu: number | null, prichozich: number | null) => {
    const s = saz.data;
    if (!s || s.odchozi === null || segmentu === null) return null;
    return segmentu * s.odchozi + (prichozich !== null && s.prichozi !== null ? prichozich * s.prichozi : 0);
  };
  const odhadCelkem = odhad(segmentuCelkem, prichozichCelkem);
  const odhadCisel = saz.data?.cislo != null && d ? saz.data.cislo * d.cisla.filter((c) => c.aktivni).length : null;
  const nedorucenoCelkem = dor.data ? dor.data.servisy.reduce((s, x) => s + x.nedoruceno, 0) : null;
  const odeslano30 = dor.data ? dor.data.servisy.reduce((s, x) => s + x.odchozich, 0) : null;
  const maxObsazenost = d && d.cisla.length ? Math.max(...d.cisla.map((c) => Math.round((c.obsazeno / d.nastaveni.kapacita) * 100))) : null;

  const mesice = posledniMesice(ted, 6);
  const trend = (k: "odchozich" | "prichozich" | "nedoruceno") => (dor.data ? mesice.map((m) => dor.data!.mesice.find((x) => x.mesic === m)?.[k] ?? 0) : mesice.map(() => null));

  const formularAkce = (moznosti: ServisRef[], bezServisu: boolean) => akce && (
    <div className="pv-akce" style={{ marginTop: 8 }}>
      {akce.typ !== "zahod" && (
        <select className="ow-input" value={akce.service} onChange={(e) => setAkce({ ...akce, service: e.target.value })} aria-label="Servis">
          <option value="">{bezServisu ? "— jen uzavřít, bez vazby —" : "— vyber servis —"}</option>
          {moznosti.map((s) => <option key={s.id} value={s.id}>{s.nazev ?? s.id}</option>)}
        </select>
      )}
      <input className="ow-input" style={{ flex: "1 1 220px" }} placeholder={akce.typ === "zahod" ? "Důvod (povinný)" : "Jak bylo ověřeno (povinné)"} value={akce.poznamka} onChange={(e) => setAkce({ ...akce, poznamka: e.target.value })} />
      <button type="button" className="ow-btn" data-hlavni data-maly disabled={pracuji || akce.poznamka.trim().length < 5 || (akce.typ === "prirad" && !akce.service)} onClick={() => {
        if (akce.typ === "prirad") void proved("sms_owner_prirad", { p_id: akce.id, p_service: akce.service, p_poznamka: akce.poznamka }, "Zpráva přiřazena.");
        else if (akce.typ === "zahod") void proved("sms_owner_zahod", { p_id: akce.id, p_poznamka: akce.poznamka }, "Zpráva odložena (zůstává uložená).");
        else void proved("sms_owner_vyres_kolizi", { p_klic: akce.id, p_service: akce.service || null, p_poznamka: akce.poznamka }, "Kolize vyřešena.");
      }}>Potvrdit</button>
      <button type="button" className="ow-btn" data-maly onClick={() => setAkce(null)}>Zrušit</button>
    </div>
  );

  return (
    <>
      <Hlava nazev="SMS infrastruktura" cesta={cesta} puvodni
        popis="Sdílená Twilio čísla Jobi: obsazenost, kolize, zadržené odpovědi, spotřeba segmentů, doručování a odhad nákladů. Telefony a texty jsou skryté; každé zobrazení se zapisuje do auditu."
        akce={<button type="button" className="ow-btn" onClick={obnovVse} disabled={p.nacitam}>Obnovit</button>} />
      {p.nenasazeno && <Nenasazeno co="Sdílená SMS čísla" />}
      {p.chyba && <p className="ow-hlaska" data-ton="problem">{p.chyba}</p>}
      {hlaska && <p className="ow-hlaska" data-ton={hlaska.ton}>{hlaska.text}</p>}

      <div className="ow-kpis ow-kpis-5">
        <Kpi napoveda="Aktivní sdílená Twilio čísla; obsazenost = připojené servisy / kapacita." nazev="Sdílená čísla" hodnota={d ? cislo(d.cisla.filter((c) => c.aktivni).length) : "–"} poznamka={maxObsazenost !== null ? `nejvíc obsazené ${maxObsazenost} %` : undefined} nacitam={p.nacitam && !d} />
        <Kpi napoveda="Kolize a zadržené příchozí zprávy čekající na rozhodnutí." nazev="Ke kontrole" hodnota={d ? cislo(d.kolize.length + d.neprirazene.length) : "–"} poznamka={d ? `${d.kolize.length} kolizí · ${d.neprirazene.length} zadržených` : undefined} nacitam={p.nacitam && !d} />
        <Kpi napoveda="Odchozí SMS segmenty v aktuálním měsíci (rezervace + starší zprávy bez rezervace)." nazev="Segmenty tento měsíc" hodnota={segmentuCelkem !== null ? cislo(segmentuCelkem) : "–"} poznamka={prichozichCelkem !== null ? `${cislo(prichozichCelkem)} příchozích zpráv` : undefined} nacitam={sp.nacitam && !sp.data} neni={sp.nenasazeno ? "Měření není nasazené" : undefined} />
        <Kpi napoveda="Odchozí zprávy se stavem Twilia failed nebo undelivered za posledních 30 dní." nazev="Nedoručeno (30 dní)" hodnota={nedorucenoCelkem !== null ? cislo(nedorucenoCelkem) : "–"} poznamka={odeslano30 ? `z ${cislo(odeslano30)} odeslaných (${((100 * (nedorucenoCelkem ?? 0)) / odeslano30).toFixed(1).replace(".", ",")} %)` : undefined} nacitam={dor.nacitam && !dor.data} neni={dor.nenasazeno ? "Funkce není nasazená" : undefined} />
        <Kpi napoveda="Segmenty a příchozí zprávy × sazby z naklady_sazby, plus aktivní čísla × měsíční sazba. Odhad, ne doložený náklad." nazev="Odhad nákladů měsíce" hodnota={odhadCelkem !== null ? kc(odhadCelkem + (odhadCisel ?? 0)) : "–"} poznamka={odhadCelkem !== null ? `zprávy ${kc(odhadCelkem)}${odhadCisel !== null ? ` · čísla ${kc(odhadCisel)}` : ""}` : "chybí sazby – bez odhadu"} nacitam={saz.nacitam && !saz.data} />
      </div>

      {d && (
        <>
          <div className="ow-sec"><h2>Čísla a obsazenost</h2><span>čísla se nekupují automaticky – další přidáš ručně (jobi-interni:docs/SMS_SDILENA_CISLA.md)</span></div>
          <div className="ow-box">
            <div className="ow-box-pata" style={{ flexWrap: "wrap", borderTop: 0 }}>
              <label className="ow-dim">Kapacita čísla <input className="ow-input" style={{ width: 70 }} type="number" min={1} value={nastaveni?.kapacita ?? d.nastaveni.kapacita} onChange={(e) => setNastaveni({ kapacita: e.target.value, pct: nastaveni?.pct ?? String(d.nastaveni.upozorneni_pct) })} /> servisů</label>
              <label className="ow-dim">upozornit od <input className="ow-input" style={{ width: 60 }} type="number" min={1} max={100} value={nastaveni?.pct ?? d.nastaveni.upozorneni_pct} onChange={(e) => setNastaveni({ kapacita: nastaveni?.kapacita ?? String(d.nastaveni.kapacita), pct: e.target.value })} /> %</label>
              <button type="button" className="ow-btn" data-maly disabled={pracuji || !nastaveni || (nastaveni.kapacita === String(d.nastaveni.kapacita) && nastaveni.pct === String(d.nastaveni.upozorneni_pct))}
                onClick={() => nastaveni && void proved("sms_owner_nastav", { p_kapacita: Number(nastaveni.kapacita), p_upozorneni_pct: Number(nastaveni.pct) }, "Nastavení kapacity uloženo.")}>Uložit</button>
            </div>
            {d.cisla.length === 0 ? <Prazdno nadpis="Žádné sdílené číslo" /> : (
              <ul className="pv-seznam">{d.cisla.map((c) => {
                const procent = Math.round((c.obsazeno / d.nastaveni.kapacita) * 100);
                return (
                  <li key={c.twilio_number} style={{ flexWrap: "wrap" }}>
                    <b className="ow-num">{c.twilio_number}</b><span className="ow-dim">{c.zeme}</span>
                    <span className="pv-meter" data-ton={procent >= d.nastaveni.upozorneni_pct ? "problem" : undefined} title={`${c.obsazeno} / ${d.nastaveni.kapacita}`}><span><i style={{ width: `${Math.min(100, procent)}%` }} /></span></span>
                    <span className="ow-num">{c.obsazeno} / {d.nastaveni.kapacita} ({procent} %)</span>
                    {procent >= d.nastaveni.upozorneni_pct && <Stav ton="problem">blíží se kapacitě</Stav>}
                    {!c.aktivni ? <Stav ton="klid">vypnuté</Stav> : !c.prijima_nove && <Stav ton="pozor">nepřijímá nové servisy</Stav>}
                    <span className="ow-dim">vazeb {cislo(c.vazeb)} · odhlášených (STOP) {cislo(c.odhlasenych)}</span>
                    <div className="ow-dim" style={{ flexBasis: "100%", fontSize: 12 }}>{c.servisy.map((s) => `${s.nazev ?? s.id}${s.aktivni === false ? " (neaktivní)" : ""}`).join(", ") || "žádné servisy"}</div>
                  </li>
                );
              })}</ul>
            )}
          </div>

          <div className="ow-sec"><h2>Kolize ({d.kolize.length})</h2><span>stejný telefon u více servisů na jednom čísle</span></div>
          <div className="ow-tabulka-obal">
            <table className="ow-tabulka" data-husta>
              <thead><tr><th>Telefon</th><th>Servisy</th><th data-desktop>Vazba</th><th className="ow-r" data-desktop>Pokusů</th><th>Naposledy</th><th /></tr></thead>
              <tbody>{d.kolize.length === 0 ? <tr><td colSpan={6} className="ow-dim">Žádné kolize.</td></tr> : d.kolize.map((k) => (
                <tr key={k.klic}>
                  <td className="ow-num">{odhaleno[k.klic]?.telefon ?? k.telefon}<div className="ow-dim" style={{ fontSize: 11 }}>{k.typy.includes("historicka") ? "z historie" : "odchozí pokus"}</div></td>
                  <td style={{ whiteSpace: "normal" }}>{k.servisy.map((s) => s.nazev ?? s.id).join(", ")}</td>
                  <td data-desktop>{k.vazba?.nazev ?? "–"}</td>
                  <td className="ow-r ow-num" data-desktop>{k.pokusu}</td>
                  <td><Cas iso={k.posledni_at} ted={ted} /></td>
                  <td style={{ whiteSpace: "normal" }}>
                    <div className="pv-akce">
                      {!odhaleno[k.klic] && <button type="button" className="ow-btn" data-maly data-tichy onClick={() => void odhal("kolize", k.klic)} title="Zobrazení se zapíše do auditu">Zobrazit telefon</button>}
                      <button type="button" className="ow-btn" data-maly onClick={() => setAkce({ typ: "kolize", id: k.klic, service: "", poznamka: "" })}>Rozhodnout</button>
                    </div>
                    {akce?.id === k.klic && formularAkce(k.vazba ? [k.vazba] : k.servisy, true)}
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>

          <div className="ow-sec"><h2>Zadržené zprávy ({d.neprirazene.length})</h2><span>tento měsíc přišlo {cislo(d.zadrzeno_mesic)}</span></div>
          <div className="ow-tabulka-obal">
            <table className="ow-tabulka" data-husta>
              <thead><tr><th>Přišlo</th><th>Telefon</th><th data-desktop>Důvod</th><th>Zpráva</th><th /></tr></thead>
              <tbody>{d.neprirazene.length === 0 ? <tr><td colSpan={5} className="ow-dim">Žádné.</td></tr> : d.neprirazene.map((n) => {
                const servisyCisla = d.cisla.find((c) => c.twilio_number === n.twilio_number)?.servisy ?? [];
                const o = odhaleno[n.id];
                return (
                  <tr key={n.id}>
                    <td><Cas iso={n.prijato_at} ted={ted} /></td>
                    <td className="ow-num">{o?.telefon ?? n.telefon}</td>
                    <td data-desktop style={{ whiteSpace: "normal" }}>{DUVODY[n.duvod] ?? n.duvod}{n.klicove_slovo && <div className="ow-dim" style={{ fontSize: 11 }}>{n.klicove_slovo === "odhlasit" ? "STOP – odhlášení zapsáno" : "START – přihlášení zapsáno"}</div>}</td>
                    <td style={{ whiteSpace: "pre-wrap", maxWidth: 320 }}>{o?.text ?? <span className="ow-dim">skrytý text ({n.znaku} znaků)</span>}</td>
                    <td style={{ whiteSpace: "normal" }}>
                      <div className="pv-akce">
                        {!o && <button type="button" className="ow-btn" data-maly data-tichy onClick={() => void odhal("neprirazena", n.id)} title="Zobrazení se zapíše do auditu">Zobrazit</button>}
                        <button type="button" className="ow-btn" data-maly onClick={() => setAkce({ typ: "prirad", id: n.id, service: "", poznamka: "" })}>Přiřadit</button>
                        <button type="button" className="ow-btn" data-maly onClick={() => setAkce({ typ: "zahod", id: n.id, service: "", poznamka: "" })}>Odložit</button>
                      </div>
                      {akce?.id === n.id && formularAkce(servisyCisla, false)}
                    </td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        </>
      )}

      <div className="ow-sec"><h2>Spotřeba a doručování po servisech</h2><a href={sestavHash({ sekce: "penize", cast: "ekonomika", parametry: { z: "ziskovost", f: "spotreba" } })}>Ziskovost v Ekonomice →</a></div>
      <div className="ow-tabulka-obal">
        <table className="ow-tabulka" data-husta>
          <thead><tr><th>Servis</th><th className="ow-r">Segmenty / limit</th><th className="ow-r" data-desktop>Zpráv odchozích</th><th className="ow-r" data-desktop>Příchozích</th><th className="ow-r">Nedoručeno 30 d</th><th className="ow-r" data-desktop>Odhad nákladů</th></tr></thead>
          <tbody>
            {(p.nacitam || sp.nacitam) && radky.length === 0 ? <tr><td colSpan={6}><Skelet sirka={200} /></td></tr>
              : radky.length === 0 ? <tr><td colSpan={6} className="ow-dim">Tento měsíc zatím žádné zprávy.</td></tr>
              : radky.map((r) => {
                const preLimit = r.segmentu !== null && r.limit !== null && r.segmentu > r.limit;
                const o = odhad(r.segmentu, r.zpravPrich);
                return (
                  <tr key={r.id}>
                    <td style={{ whiteSpace: "normal" }}><OdkazServisu id={r.id} nazvy={nazvy} />{r.zapnuto === false && <span className="ow-dim"> · modul vypnutý</span>}</td>
                    <td className="ow-r ow-num">{r.segmentu === null ? "–" : cislo(r.segmentu)}{r.limit !== null ? <span className="ow-dim"> / {cislo(r.limit)}</span> : r.zapnuto ? <span className="ow-dim"> (bez stropu)</span> : null}{preLimit && <> <Stav ton="problem">přes limit</Stav></>}</td>
                    <td className="ow-r ow-num" data-desktop>{cislo(r.zpravOdch)}</td>
                    <td className="ow-r ow-num" data-desktop>{cislo(r.zpravPrich)}</td>
                    <td className="ow-r ow-num">{r.nedoruceno === null ? "–" : r.nedoruceno > 0 ? <span title={r.posledniNedoruceni ? `naposledy ${new Date(r.posledniNedoruceni).toLocaleString("cs-CZ")}` : undefined}><Stav ton={r.odchozich30 && r.nedoruceno / r.odchozich30 > 0.05 ? "problem" : "pozor"}>{cislo(r.nedoruceno)}</Stav></span> : "0"}</td>
                    <td className="ow-r ow-num" data-desktop>{o === null ? <span className="ow-dim">–</span> : kc(o)}</td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
      <p className="ow-dim" style={{ fontSize: 12, margin: "6px 2px" }}>Segmenty: rezervované + starší zprávy bez rezervace. Nedoručeno = stav Twilia failed/undelivered za 30 dní. Odhad nákladů = segmenty × sazba z Ekonomiky ({saz.data?.odchozi != null ? `${saz.data.odchozi.toLocaleString("cs-CZ", { maximumFractionDigits: 3 })} Kč/segment` : "sazba nezadaná – bez odhadu"}), není to doložený náklad.</p>

      <div className="ow-sec"><h2>Provoz po měsících</h2><span>{dor.nenasazeno ? "funkce owner_sms_doruceni není nasazená" : "posledních 6 měsíců"}</span></div>
      <div className="ow-box">
        <dl className="ow-fakta">
          <div><dt>Odchozí zprávy</dt><dd><Prubeh hodnoty={trend("odchozich")} popis="Odchozí SMS po měsících" /></dd></div>
          <div><dt>Příchozí zprávy</dt><dd><Prubeh hodnoty={trend("prichozich")} popis="Příchozí SMS po měsících" /></dd></div>
          <div><dt>Nedoručené</dt><dd><Prubeh hodnoty={trend("nedoruceno")} popis="Nedoručené SMS po měsících" /></dd></div>
        </dl>
      </div>

      {d && (
        <details className="ow-definice" style={{ marginTop: 12 }}>
          <summary>Audit (posledních {d.audit.length})</summary>
          <ul>{d.audit.map((a, i) => <li key={i}>{new Date(a.kdy).toLocaleString("cs-CZ")} · {a.akce} · {a.objekt}{a.poznamka ? ` · ${a.poznamka}` : ""}</li>)}</ul>
        </details>
      )}
    </>
  );
}
