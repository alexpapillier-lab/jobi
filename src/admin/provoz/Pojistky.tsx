/**
 * Provoz → Pojistky (blue team audit 8. 12. 2026, migrace 20261229100000).
 *
 * Vypínač a stropy odchozích SMS a e-mailů za celou platformu, výjimky pro
 * jednotlivé servisy, poslední zastavená odeslání a hlídání syntetického
 * hlídače. Vše se mění v databázi bez nasazení; každá změna potřebuje důvod
 * a jde do historie (owner_provoz_audit). Zápis jen přes RPC owner_* s
 * idempotentním klíčem (dvojklik = jedna změna).
 */
import { useMemo, useState } from "react";
import { cislo } from "../format";
import type { AdminData } from "../data";
import { Prazdno, Skelet, Stav } from "../ui";
import { novyKlic, useNacteni, volej, type Vysledek } from "./data";
import { Cas, Dialog, Hlava, OdkazServisu } from "./prvky";
import { NAZEV_DUVODU, NAZEV_KANALU, POLE_LIMITU, POLE_STROPU, popisStropu, rozeberPredvolby, zmenyLimitu, zmenyStropu, type Kanal, type KanalPojistky, type LimityPrijemcu } from "./pojistkyModel";

type Udalost = { id: number; at: string; kanal: Kanal; service_id: string | null; duvod: string; detail: { pocet?: number; strop?: number } | null };
type Vyjimka = { service_id: string; kanal: Kanal; strop_den: number; duvod: string | null; zmeneno_at: string };
type Historie = { objekt: string; objekt_id: string; akce: string; duvod: string | null; at: string };
type Data = {
  kanaly: KanalPojistky[];
  vyjimky: Vyjimka[];
  udalosti: Udalost[];
  hlidac: { posledni: string | null; behu_24h: number; max_minut: number | null };
  historie: Historie[];
};

const nacti = (): Promise<Vysledek<Data>> => volej<Data>("owner_pojistky_stav");

export function Pojistky({ data, nazvy }: { data: AdminData; nazvy: Map<string, string> }) {
  const d = useNacteni(nacti, "pojistky");
  const ted = useMemo(() => d.kdy ?? new Date(), [d.kdy]);
  const [vypinac, setVypinac] = useState<KanalPojistky | null>(null);
  const [stropy, setStropy] = useState<KanalPojistky | null>(null);
  const [vyjimka, setVyjimka] = useState(false);
  const [hlidani, setHlidani] = useState(false);

  const minutOdHlidace = d.data?.hlidac.posledni ? Math.round((ted.getTime() - new Date(d.data.hlidac.posledni).getTime()) / 60_000) : null;
  const hlidacTicho = d.data?.hlidac.max_minut != null && (minutOdHlidace === null || minutOdHlidace > d.data.hlidac.max_minut);

  return (
    <>
      <Hlava nazev="Pojistky odesílání" popis="Nouzový vypínač a stropy odchozích SMS a e-mailů za celou platformu i za servis. Mění se v databázi okamžitě, bez nasazení. Zastavená zpráva se neodešle a zapíše se."
        akce={<button type="button" className="ow-btn" onClick={d.obnov} disabled={d.nacitam}>Obnovit</button>} />
      {d.nenasazeno && <p className="ow-hlaska" data-ton="pozor">Pojistky: migrace 20261229100000 zatím není na serveru – vypínač ani stropy neplatí.</p>}
      {d.chyba && <p className="ow-hlaska" data-ton="problem">{d.chyba}</p>}

      <div className="pv-casti">
        {!d.data ? Array.from({ length: 2 }, (_, i) => <div key={i} className="pv-cast"><Skelet sirka={180} /><Skelet sirka={240} /></div>)
          : d.data.kanaly.map((k) => (
            <section key={k.kanal} className="pv-cast" data-ton={k.vypnuto ? "problem" : k.zablokovano_den > 0 ? "pozor" : "ok"} aria-label={NAZEV_KANALU[k.kanal]}>
              <div className="pv-cast-hlava">
                <b>{NAZEV_KANALU[k.kanal]}</b>
                <Stav ton={k.vypnuto ? "problem" : "ok"}>{k.vypnuto ? "Zastaveno" : "Odesílá se"}</Stav>
              </div>
              {k.vypnuto && k.duvod && <p className="ow-dim">Důvod: {k.duvod}</p>}
              <p>
                Za 24 h <b className="ow-num">{cislo(k.den)}</b>{k.strop_den_platforma != null && <span className="ow-dim"> z {cislo(k.strop_den_platforma)}</span>}
                {" · "}za hodinu <b className="ow-num">{cislo(k.hodina)}</b>
                {" · "}zastaveno za 24 h <b className="ow-num">{cislo(k.zablokovano_den)}</b>
                <span className="ow-dim"> ({k.kanal === "sms" ? "segmenty" : "příjemci"})</span>
              </p>
              <ul>{POLE_STROPU.map((p) => <li key={p.klic}>{p.nazev}: <b className="ow-num">{popisStropu(k[p.klic])}</b></li>)}</ul>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                <button type="button" className="ow-btn" data-hlavni={k.vypnuto ? "" : undefined} data-nebezpecne={k.vypnuto ? undefined : ""} onClick={() => setVypinac(k)}>
                  {k.vypnuto ? `Znovu zapnout ${NAZEV_KANALU[k.kanal]}` : `Zastavit všechny ${NAZEV_KANALU[k.kanal]}`}
                </button>
                <button type="button" className="ow-btn" onClick={() => setStropy(k)}>Upravit stropy</button>
              </div>
              <small>Změněno <Cas iso={k.zmeneno_at} ted={ted} /></small>
            </section>
          ))}
        {d.data && (
          <section className="pv-cast" data-ton={hlidacTicho ? "problem" : "ok"} aria-label="Syntetický hlídač">
            <div className="pv-cast-hlava"><b>Syntetický hlídač</b><Stav ton={hlidacTicho ? "problem" : "ok"}>{hlidacTicho ? "Ztichl" : "Běží"}</Stav></div>
            <p>Poslední běh <Cas iso={d.data.hlidac.posledni} ted={ted} /> · za 24 h <b className="ow-num">{cislo(d.data.hlidac.behu_24h)}</b> <span className="ow-dim">(má být ~96)</span></p>
            <p className="ow-dim">Poplach (alerts-check), když neproběhne déle než {d.data.hlidac.max_minut != null ? `${d.data.hlidac.max_minut} minut` : "– nehlídá se"}. Spouští ho Cron Trigger Workeru jobi-api.</p>
            <div><button type="button" className="ow-btn" onClick={() => setHlidani(true)}>Nastavit hlídání</button></div>
          </section>
        )}
      </div>

      <LimityPrijemcuCast data={data} nazvy={nazvy} ted={ted} />

      <div className="ow-sec"><h2>Výjimky servisů</h2><span>vlastní denní strop místo výchozího „za servis“</span><button type="button" className="ow-btn" data-maly onClick={() => setVyjimka(true)} disabled={!d.data}>Přidat výjimku</button></div>
      <div className="ow-box">
        {!d.data?.vyjimky.length ? <Prazdno nadpis="Žádné výjimky">Všechny servisy mají výchozí denní strop.</Prazdno>
          : <ul className="pv-seznam">{d.data.vyjimky.map((v) => (
            <li key={`${v.kanal}:${v.service_id}`}>
              <OdkazServisu id={v.service_id} nazvy={nazvy} />
              <span className="ow-dim">{NAZEV_KANALU[v.kanal]}: {cislo(v.strop_den)} za 24 h{v.duvod ? ` · ${v.duvod}` : ""}</span>
              <Cas iso={v.zmeneno_at} ted={ted} />
            </li>
          ))}</ul>}
      </div>

      <div className="ow-sec"><h2>Poslední zastavení</h2><span>pojistky_udalosti · bez textu zpráv a adres</span></div>
      <div className="ow-box">
        {!d.data?.udalosti.length ? <Prazdno nadpis="Pojistka zatím nic nezastavila" />
          : <ul className="pv-seznam">{d.data.udalosti.map((u) => (
            <li key={u.id}>
              <span className="ow-stitek">{NAZEV_KANALU[u.kanal]}</span>
              <span style={{ minWidth: 0 }}>{NAZEV_DUVODU[u.duvod] ?? u.duvod}{u.detail?.strop != null ? <span className="ow-dim"> ({cislo(u.detail.pocet ?? 0)} / {cislo(u.detail.strop)})</span> : null}</span>
              <OdkazServisu id={u.service_id} nazvy={nazvy} />
              <Cas iso={u.at} ted={ted} />
            </li>
          ))}</ul>}
      </div>

      <div className="ow-sec"><h2>Historie změn</h2><span>owner_provoz_audit</span></div>
      <div className="ow-box">
        {!d.data?.historie.length ? <Prazdno nadpis="Žádné změny" />
          : <ul className="pv-seznam">{d.data.historie.map((h, i) => (
            <li key={i}><span className="pv-kod">{h.objekt_id.split(":")[0]}</span><span className="ow-dim" style={{ minWidth: 0 }}>{h.akce}{h.duvod ? ` · ${h.duvod}` : ""}</span><Cas iso={h.at} ted={ted} /></li>
          ))}</ul>}
      </div>

      <details className="ow-definice">
        <summary>Jak pojistky fungují a co nastavit u poskytovatelů</summary>
        <ul>
          <li>SMS se počítají v segmentech (to platíme Twiliu), e-maily v příjemcích (to počítá Resend). Denní stropy jsou za posledních 24 hodin, minutové za poslední minutu. Prázdné pole = bez stropu.</li>
          <li>Pojistka platí před měsíčním balíčkem servisu: SMS zastavená pojistkou se do balíčku nepočítá. Opakovaný požadavek na už odeslanou zprávu projde i při vypnutí (nic se neodešle).</li>
          <li>E-mail s poplachem majiteli aplikace (alerts-check) vypínač nezastaví – jinak by se o problému nikdo nedozvěděl. Tlumí ho alert_events.</li>
          <li>Když pojistku nejde ověřit (chyba databáze), nic neodejde.</li>
          <li><b>Twilio (doporučení, nastavuje majitel):</b> Messaging → Settings → Geo permissions povolit jen Česko a Slovensko; Usage Triggers s e-mailem při neobvyklé denní útratě. Hlasové hovory a jiné země nepotřebujeme.</li>
          <li><b>Resend:</b> denní strop tarifu Resendu platí navíc; pojistka v jobi je nastavená pod ním, aby se e-maily zastavily dřív, než Resend odmítne i důležité zprávy.</li>
        </ul>
      </details>

      {vypinac && <DialogVypinace kanal={vypinac} zavri={() => setVypinac(null)} poUlozeni={() => { setVypinac(null); d.obnov(); }} />}
      {stropy && <DialogStropu kanal={stropy} zavri={() => setStropy(null)} poUlozeni={() => { setStropy(null); d.obnov(); }} />}
      {vyjimka && <DialogVyjimky servisy={data.servisy} zavri={() => setVyjimka(false)} poUlozeni={() => { setVyjimka(false); d.obnov(); }} />}
      {hlidani && d.data && <DialogHlidani max={d.data.hlidac.max_minut} zavri={() => setHlidani(false)} poUlozeni={() => { setHlidani(false); d.obnov(); }} />}
    </>
  );
}

function useUlozeni() {
  const [klic] = useState(novyKlic);
  const [chyba, setChyba] = useState<string | null>(null);
  const [ukladam, setUkladam] = useState(false);
  const uloz = async (fn: string, args: Record<string, unknown>, hotovo: () => void) => {
    setUkladam(true);
    const r = await volej(fn, { ...args, p_klic: klic });
    setUkladam(false);
    if ("data" in r) hotovo(); else setChyba("chyba" in r ? r.chyba : "Funkce na serveru není (migrace 20261229100000).");
  };
  return { chyba, ukladam, uloz };
}

function PoleDuvodu({ duvod, setDuvod, placeholder }: { duvod: string; setDuvod: (s: string) => void; placeholder: string }) {
  return <label className="ow-pole"><span>Důvod (povinný, do historie)</span><input className="ow-input" value={duvod} onChange={(e) => setDuvod(e.target.value)} maxLength={1000} placeholder={placeholder} /></label>;
}

function DialogVypinace({ kanal, zavri, poUlozeni }: { kanal: KanalPojistky; zavri: () => void; poUlozeni: () => void }) {
  const [duvod, setDuvod] = useState("");
  const [potvrzeno, setPotvrzeno] = useState(false);
  const { chyba, ukladam, uloz } = useUlozeni();
  const vypnout = !kanal.vypnuto;
  const lze = duvod.trim().length >= 5 && (!vypnout || potvrzeno) && !ukladam;
  return (
    <Dialog nazev={vypnout ? `Zastavit všechny ${NAZEV_KANALU[kanal.kanal]}` : `Znovu zapnout ${NAZEV_KANALU[kanal.kanal]}`} zavri={zavri} pata={<>
      <button type="button" className="ow-btn" onClick={zavri}>Zrušit</button>
      <button type="button" className="ow-btn" data-hlavni disabled={!lze} onClick={() => void uloz("owner_pojistka_nastav", { p_kanal: kanal.kanal, p_zmeny: { vypnuto: vypnout }, p_duvod: duvod }, poUlozeni)}>{ukladam ? "Ukládám…" : vypnout ? "Zastavit" : "Zapnout"}</button>
    </>}>
      {vypnout
        ? <p className="ow-hlaska" data-ton="problem">Okamžitě se zastaví {kanal.kanal === "sms" ? "všechny odchozí SMS (chat i automatizace) ve všech servisech" : "všechny odchozí e-maily (faktury, pozvánky, obnova hesla, automatizace) ve všech servisech"}. Projdou jen e-maily s poplachem majiteli.</p>
        : <p className="ow-hlaska">Odesílání se obnoví hned. Stropy zůstávají, jak jsou.</p>}
      <PoleDuvodu duvod={duvod} setDuvod={setDuvod} placeholder={vypnout ? "Např. „podezřelý nárůst SMS do zahraničí“" : "Např. „klíč Twilia vyměněn, provoz v pořádku“"} />
      {vypnout && <label className="ow-check" style={{ color: "var(--text)" }}><input type="checkbox" checked={potvrzeno} onChange={(e) => setPotvrzeno(e.target.checked)} /> Rozumím, že zákazníci teď nedostanou žádné {kanal.kanal === "sms" ? "SMS" : "e-maily"}.</label>}
      {chyba && <p className="ow-hlaska" data-ton="problem">{chyba}</p>}
    </Dialog>
  );
}

function DialogStropu({ kanal, zavri, poUlozeni }: { kanal: KanalPojistky; zavri: () => void; poUlozeni: () => void }) {
  const [hodnoty, setHodnoty] = useState<Record<string, string>>(() => Object.fromEntries(POLE_STROPU.map((p) => [p.klic, kanal[p.klic] == null ? "" : String(kanal[p.klic])])));
  const [duvod, setDuvod] = useState("");
  const { chyba, ukladam, uloz } = useUlozeni();
  const zmeny = zmenyStropu(kanal, hodnoty);
  const lze = !!zmeny && Object.keys(zmeny).length > 0 && duvod.trim().length >= 5 && !ukladam;
  return (
    <Dialog nazev={`Stropy ${NAZEV_KANALU[kanal.kanal]}`} zavri={zavri} pata={<>
      <button type="button" className="ow-btn" onClick={zavri}>Zrušit</button>
      <button type="button" className="ow-btn" data-hlavni disabled={!lze} onClick={() => void uloz("owner_pojistka_nastav", { p_kanal: kanal.kanal, p_zmeny: zmeny, p_duvod: duvod }, poUlozeni)}>{ukladam ? "Ukládám…" : "Uložit"}</button>
    </>}>
      <p className="ow-dim">{kanal.kanal === "sms" ? "Počítají se segmenty SMS." : "Počítají se příjemci e-mailů."} Prázdné pole = bez stropu.</p>
      <div className="ow-pole-radek" style={{ flexWrap: "wrap" }}>
        {POLE_STROPU.map((p) => (
          <label key={p.klic} className="ow-pole" style={{ flex: "1 1 200px" }}><span>{p.nazev}</span>
            <input className="ow-input" inputMode="numeric" value={hodnoty[p.klic]} onChange={(e) => setHodnoty((h) => ({ ...h, [p.klic]: e.target.value.replace(/[^0-9]/g, "") }))} placeholder="bez stropu" />
          </label>
        ))}
      </div>
      {zmeny === null && <p className="ow-hlaska" data-ton="pozor">Práh poplachu musí být aspoň 1.</p>}
      <PoleDuvodu duvod={duvod} setDuvod={setDuvod} placeholder="Např. „servisů přibylo, zvyšuji denní strop“" />
      {chyba && <p className="ow-hlaska" data-ton="problem">{chyba}</p>}
    </Dialog>
  );
}

function DialogVyjimky({ servisy, zavri, poUlozeni }: { servisy: AdminData["servisy"]; zavri: () => void; poUlozeni: () => void }) {
  const [servis, setServis] = useState("");
  const [kanal, setKanal] = useState<Kanal>("sms");
  const [strop, setStrop] = useState("");
  const [duvod, setDuvod] = useState("");
  const { chyba, ukladam, uloz } = useUlozeni();
  const serazene = useMemo(() => servisy.slice().sort((a, b) => a.service_name.localeCompare(b.service_name, "cs")), [servisy]);
  const lze = !!servis && duvod.trim().length >= 5 && !ukladam;
  return (
    <Dialog nazev="Výjimka denního stropu servisu" zavri={zavri} pata={<>
      <button type="button" className="ow-btn" onClick={zavri}>Zrušit</button>
      <button type="button" className="ow-btn" data-hlavni disabled={!lze} onClick={() => void uloz("owner_pojistka_servis", { p_service_id: servis, p_kanal: kanal, p_strop_den: strop === "" ? null : Number(strop), p_duvod: duvod }, poUlozeni)}>{ukladam ? "Ukládám…" : strop === "" ? "Zrušit výjimku" : "Uložit"}</button>
    </>}>
      <div className="ow-pole-radek">
        <label className="ow-pole"><span>Servis</span>
          <select className="ow-input" value={servis} onChange={(e) => setServis(e.target.value)}><option value="">Vyber servis…</option>{serazene.map((s) => <option key={s.service_id} value={s.service_id}>{s.service_name}</option>)}</select>
        </label>
        <label className="ow-pole"><span>Kanál</span>
          <select className="ow-input" value={kanal} onChange={(e) => setKanal(e.target.value as Kanal)}><option value="sms">SMS</option><option value="email">E-maily</option></select>
        </label>
      </div>
      <label className="ow-pole"><span>Strop za 24 h (prázdné = výjimku zrušit)</span><input className="ow-input" inputMode="numeric" value={strop} onChange={(e) => setStrop(e.target.value.replace(/[^0-9]/g, ""))} /></label>
      <PoleDuvodu duvod={duvod} setDuvod={setDuvod} placeholder="Např. „hromadná výzva k vyzvednutí, domluveno se servisem“" />
      {chyba && <p className="ow-hlaska" data-ton="problem">{chyba}</p>}
    </Dialog>
  );
}

function DialogHlidani({ max, zavri, poUlozeni }: { max: number | null; zavri: () => void; poUlozeni: () => void }) {
  const [minut, setMinut] = useState(max == null ? "" : String(max));
  const [duvod, setDuvod] = useState("");
  const { chyba, ukladam, uloz } = useUlozeni();
  const n = minut === "" ? null : Number(minut);
  const platne = n === null || (n >= 15 && n <= 10080);
  const lze = platne && duvod.trim().length >= 5 && !ukladam;
  return (
    <Dialog nazev="Hlídání syntetického hlídače" zavri={zavri} pata={<>
      <button type="button" className="ow-btn" onClick={zavri}>Zrušit</button>
      <button type="button" className="ow-btn" data-hlavni disabled={!lze} onClick={() => void uloz("owner_hlidani_nastav", { p_max_minut: n, p_duvod: duvod }, poUlozeni)}>{ukladam ? "Ukládám…" : "Uložit"}</button>
    </>}>
      <label className="ow-pole"><span>Poplach po kolika minutách ticha (15–10080, prázdné = nehlídat)</span><input className="ow-input" inputMode="numeric" value={minut} onChange={(e) => setMinut(e.target.value.replace(/[^0-9]/g, ""))} /></label>
      {!platne && <p className="ow-hlaska" data-ton="pozor">Zadej 15 až 10080 minut.</p>}
      <PoleDuvodu duvod={duvod} setDuvod={setDuvod} placeholder="Např. „Worker ještě není nastavený“" />
      {chyba && <p className="ow-hlaska" data-ton="problem">{chyba}</p>}
    </Dialog>
  );
}

// ── Limity příjemců (migrace 20261229110000, nálezy V2, S2, S7) ─────────────

type PredvolbyServisu = { service_id: string; nazev: string | null; predvolby: string[]; duvod: string | null; zmeneno_at: string };
type DataLimitu = {
  limity: LimityPrijemcu;
  predvolby_servisu: PredvolbyServisu[];
  dnes: { faktury: number; faktury_jina_adresa: number; potvrzeni_rezervaci: number };
};
const nactiLimity = (): Promise<Vysledek<DataLimitu>> => volej<DataLimitu>("owner_limity_prijemcu_stav");

function LimityPrijemcuCast({ data, nazvy, ted }: { data: AdminData; nazvy: Map<string, string>; ted: Date }) {
  const d = useNacteni(nactiLimity, "limity-prijemcu");
  const [upravit, setUpravit] = useState(false);
  const [predvolby, setPredvolby] = useState(false);
  return (
    <>
      <div className="ow-sec"><h2>Limity příjemců</h2><span>faktury e-mailem, potvrzení rezervací, předvolby SMS</span>
        <button type="button" className="ow-btn" data-maly onClick={() => setUpravit(true)} disabled={!d.data}>Upravit</button>
        <button type="button" className="ow-btn" data-maly onClick={() => setPredvolby(true)} disabled={!d.data}>Předvolby servisu</button>
      </div>
      <div className="ow-box">
        {d.nenasazeno ? <p className="ow-hlaska" data-ton="pozor">Migrace 20261229110000 zatím není na serveru – limity příjemců neplatí.</p>
          : d.chyba ? <p className="ow-hlaska" data-ton="problem">{d.chyba}</p>
          : !d.data ? <Skelet sirka={240} />
          : <>
            <ul>
              {POLE_LIMITU.map((p) => <li key={p.klic}>{p.nazev}: <b className="ow-num">{cislo(d.data!.limity[p.klic])}</b></li>)}
              <li>SMS jen na předvolby: <b>{d.data.limity.sms_predvolby.join(", ")}</b> <span className="ow-dim">(výchozí pro všechny servisy)</span></li>
            </ul>
            <p className="ow-dim">Za 24 h: faktur e-mailem {cislo(d.data.dnes.faktury)} (z toho na jinou adresu {cislo(d.data.dnes.faktury_jina_adresa)}), potvrzení rezervací {cislo(d.data.dnes.potvrzeni_rezervaci)}.</p>
            {d.data.predvolby_servisu.length > 0 && <ul className="pv-seznam">{d.data.predvolby_servisu.map((p) => (
              <li key={p.service_id}>
                <OdkazServisu id={p.service_id} nazvy={nazvy} />
                <span className="ow-dim">SMS na {p.predvolby.join(", ")}{p.duvod ? ` · ${p.duvod}` : ""}</span>
                <Cas iso={p.zmeneno_at} ted={ted} />
              </li>
            ))}</ul>}
          </>}
      </div>
      {upravit && d.data && <DialogLimitu limity={d.data.limity} zavri={() => setUpravit(false)} poUlozeni={() => { setUpravit(false); d.obnov(); }} />}
      {predvolby && d.data && <DialogPredvoleb servisy={data.servisy} vychozi={d.data.limity.sms_predvolby} zavri={() => setPredvolby(false)} poUlozeni={() => { setPredvolby(false); d.obnov(); }} />}
    </>
  );
}

function DialogLimitu({ limity, zavri, poUlozeni }: { limity: LimityPrijemcu; zavri: () => void; poUlozeni: () => void }) {
  const [hodnoty, setHodnoty] = useState<Record<string, string>>(() => Object.fromEntries(POLE_LIMITU.map((p) => [p.klic, String(limity[p.klic])])));
  const [predvolby, setPredvolby] = useState(limity.sms_predvolby.join(", "));
  const [duvod, setDuvod] = useState("");
  const { chyba, ukladam, uloz } = useUlozeni();
  const zmeny = zmenyLimitu(limity, hodnoty, predvolby);
  const lze = !!zmeny && Object.keys(zmeny).length > 0 && duvod.trim().length >= 5 && !ukladam;
  return (
    <Dialog nazev="Limity příjemců" zavri={zavri} pata={<>
      <button type="button" className="ow-btn" onClick={zavri}>Zrušit</button>
      <button type="button" className="ow-btn" data-hlavni disabled={!lze} onClick={() => void uloz("owner_limity_prijemcu_nastav", { p_zmeny: zmeny, p_duvod: duvod }, poUlozeni)}>{ukladam ? "Ukládám…" : "Uložit"}</button>
    </>}>
      <div className="ow-pole-radek" style={{ flexWrap: "wrap" }}>
        {POLE_LIMITU.map((p) => (
          <label key={p.klic} className="ow-pole" style={{ flex: "1 1 200px" }}><span>{p.nazev}</span>
            <input className="ow-input" inputMode="numeric" value={hodnoty[p.klic]} onChange={(e) => setHodnoty((h) => ({ ...h, [p.klic]: e.target.value.replace(/[^0-9]/g, "") }))} />
          </label>
        ))}
      </div>
      <label className="ow-pole"><span>Předvolby SMS pro všechny servisy (např. +420, +421)</span><input className="ow-input" value={predvolby} onChange={(e) => setPredvolby(e.target.value)} /></label>
      {zmeny === null && <p className="ow-hlaska" data-ton="pozor">Limity musí být celá čísla 0–10000 a předvolby ve tvaru +420 (1–30, bez opakování).</p>}
      <PoleDuvodu duvod={duvod} setDuvod={setDuvod} placeholder="Např. „servis fakturuje hromadně na konci měsíce“" />
      {chyba && <p className="ow-hlaska" data-ton="problem">{chyba}</p>}
    </Dialog>
  );
}

function DialogPredvoleb({ servisy, vychozi, zavri, poUlozeni }: { servisy: AdminData["servisy"]; vychozi: string[]; zavri: () => void; poUlozeni: () => void }) {
  const [servis, setServis] = useState("");
  const [text, setText] = useState("");
  const [duvod, setDuvod] = useState("");
  const { chyba, ukladam, uloz } = useUlozeni();
  const serazene = useMemo(() => servisy.slice().sort((a, b) => a.service_name.localeCompare(b.service_name, "cs")), [servisy]);
  const predvolby = text.trim() === "" ? null : rozeberPredvolby(text);
  const platne = text.trim() === "" || predvolby !== null;
  const lze = !!servis && platne && duvod.trim().length >= 5 && !ukladam;
  return (
    <Dialog nazev="Předvolby SMS servisu" zavri={zavri} pata={<>
      <button type="button" className="ow-btn" onClick={zavri}>Zrušit</button>
      <button type="button" className="ow-btn" data-hlavni disabled={!lze} onClick={() => void uloz("owner_sms_predvolby_servis", { p_service_id: servis, p_predvolby: predvolby, p_duvod: duvod }, poUlozeni)}>{ukladam ? "Ukládám…" : predvolby === null ? "Vrátit na výchozí" : "Uložit"}</button>
    </>}>
      <label className="ow-pole"><span>Servis</span>
        <select className="ow-input" value={servis} onChange={(e) => setServis(e.target.value)}><option value="">Vyber servis…</option>{serazene.map((s) => <option key={s.service_id} value={s.service_id}>{s.service_name}</option>)}</select>
      </label>
      <label className="ow-pole"><span>Předvolby (prázdné = výchozí {vychozi.join(", ")})</span><input className="ow-input" value={text} onChange={(e) => setText(e.target.value)} placeholder="+420, +421, +43" /></label>
      <p className="ow-dim">Nahrazuje výchozí seznam – vypiš všechny země, kam servis posílá. Drahé destinace (SMS pumping) nepovoluj bez domluvy.</p>
      {!platne && <p className="ow-hlaska" data-ton="pozor">Předvolby zadej jako +420, +421 … (1–30, bez opakování).</p>}
      <PoleDuvodu duvod={duvod} setDuvod={setDuvod} placeholder="Např. „pobočka ve Vídni, zákazníci s +43“" />
      {chyba && <p className="ow-hlaska" data-ton="problem">{chyba}</p>}
    </Dialog>
  );
}
