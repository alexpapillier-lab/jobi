/**
 * Detail servisu → Předplatné a moduly. Tarif, doplňky, individuální cena,
 * režim, nároky po oblastech (nárok / aktivace / konfigurace / používání /
 * zdroj / platnost / limit) a úprava s přesným dopadem PŘED uložením.
 */
import { useMemo, useRef, useState } from "react";
import { CENA_POBOCKY, CENA_SMS_BALICKU, DOPLNKY, MAX_POBOCEK_NAVIC, MAX_SMS_BALICKU, SMS_V_BALICKU, TARIFY, doplnekKDokoupeni, doplnekVCene, narokyTarifu, nazevTarifu, type DoplnekKod, type TarifKod } from "../../lib/cenik";
import { EntitlementsPanel } from "../../pages/Settings/EntitlementsPanel";
import { cislo, datum, kc, predCasem } from "../format";
import { Prazdno, Skelet, Stav } from "../ui";
import type { FunkceServisu } from "../analytika/funkce";
import { textChyby } from "../../utils/errorNormalizer";
import { nastavRezim, prodlouzZkusebni, ulozPredplatne, zapisAudit, zmenNarok } from "./api";
import { useHistorieCen, useHlaska, type SpravaServisu } from "./hooky";
import {
  JEDNOTKA_LIMITU, NAZEV_REZIMU, NAZEV_STAVU_NAROKU, NAZEV_ZDROJE, POPIS_ZDROJE, dopadZmenyNaroku, dopadZmenyPredplatneho, dopadZmenyRezimu,
  maIndividualniCenu, navrhProdlouzeniZkusebniho, pouzitiZAnalytiky, prehledModulu, type ModulVPrehledu, type NarokRadek, type Predplatne, type RezimServisu, type ZmenaPredplatneho,
} from "./model";
import { Dialog, Hlaska, PuvodniZaloha, VypisDopadu } from "./prvky";
import type { Ton } from "../prehled";

const TON_STAVU: Record<string, Ton> = { trvaly: "ok", do_data: "pozor", vyprsel: "problem", vypnuty: "klid", zadny: "klid" };
const NAZEV_POUZITI: Record<string, string> = { pouziva: "používá", bez_pouziti: "bez použití za 90 dní", nenastaveno: "nedokončené nastavení", vypnuto: "nezapnuto", bez_naroku: "bez nároku", nevime: "nedostupné" };

export function PredplatneModuly({ id, nazev, sprava, funkce, vyuzitiSms, dialog, nastavDialog, ted }: {
  id: string; nazev: string; sprava: SpravaServisu; funkce: FunkceServisu[] | null; vyuzitiSms: number | null;
  dialog: string | null; nastavDialog: (d: string | null) => void; ted: Date;
}) {
  const [zmena, setZmena] = useState(0);
  const historie = useHistorieCen(id, zmena);
  const p = sprava.predplatne.data?.predplatne ?? null;
  const n = sprava.naroky.data;
  const naroky = useMemo(() => n?.naroky ?? [], [n]);
  const skupiny = useMemo(() => prehledModulu({
    naroky, predplatne: p,
    vyuziti: { branches: n?.pobocek ?? null, members: n?.clenu ?? null, sms: vyuzitiSms },
    pouziti: pouzitiZAnalytiky(funkce), ted,
  }), [naroky, p, n, vyuzitiSms, funkce, ted]);
  const [modul, setModul] = useState<ModulVPrehledu | null>(null);
  const poUlozeni = async () => { setZmena((x) => x + 1); await sprava.obnov(); };
  const zkusebnich = naroky.filter((x) => x.zdroj === "zkusebni" && x.active && (!x.valid_until || new Date(x.valid_until) > ted));

  if (sprava.demo) return <div className="ow-box"><Prazdno nadpis="V ukázkovém režimu nedostupné">Předplatné a nároky se čtou jen z ostrých dat.</Prazdno></div>;

  return (
    <>
      <section className="ow-box">
        <div className="ow-box-hlava">Předplatné
          <span>{p?.rezim && p.rezim !== "standard" ? NAZEV_REZIMU[p.rezim] : ""}</span>
          <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
            {zkusebnich.length > 0 && <button type="button" className="ow-btn" data-maly onClick={() => nastavDialog("zkusebni")}>Prodloužit zkušební</button>}
            <button type="button" className="ow-btn" data-maly data-hlavni onClick={() => nastavDialog("predplatne")} disabled={!sprava.predplatne.data}>Upravit předplatné</button>
          </span>
        </div>
        {sprava.predplatne.chyba ? <p className="ow-hlaska" data-ton="problem" style={{ margin: 14 }}>Předplatné se nenačetlo: {sprava.predplatne.chyba}</p>
          : !sprava.predplatne.data ? <div style={{ padding: 14 }}><Skelet sirka={280} /></div>
          : <SouhrnPredplatneho p={p} ted={ted} />}
        <HistorieCen h={historie} />
      </section>

      <section className="ow-box" style={{ marginTop: 16 }}>
        <div className="ow-box-hlava">Moduly a nároky <span>{naroky.filter((x) => x.active && (!x.valid_until || new Date(x.valid_until) > ted)).length} platných</span></div>
        <div className="ow-moduly-legenda ow-dim">Nárok = co servis smí (service_entitlements). Zdroj: <b>faktura</b> a <b>zkušební období</b> řídí přepočet podle plateb, <b>ruční výjimka</b> má přednost. Používání = doložené za 90 dní.</div>
        {sprava.naroky.chyba ? <p className="ow-hlaska" data-ton="problem" style={{ margin: 14 }}>Nároky se nenačetly: {sprava.naroky.chyba}</p>
          : !n ? <div style={{ padding: 14 }}><Skelet sirka={320} /></div>
          : skupiny.map((s) => (
            <div key={s.oblast.id} className="ow-oblast">
              <div className="ow-oblast-nazev">{s.oblast.nazev}</div>
              {s.moduly.map((m) => <RadekModulu key={m.modul} m={m} ted={ted} onUpravit={() => setModul(m)} />)}
            </div>
          ))}
      </section>

      <PuvodniZaloha nazev="Placené moduly">{() => <EntitlementsPanel services={[{ service_id: id, service_name: nazev }]} />}</PuvodniZaloha>

      {modul && <DialogModulu m={modul} id={id} p={p} onZavrit={() => setModul(null)} poUlozeni={poUlozeni} ted={ted} />}
      {dialog === "predplatne" && p !== undefined && sprava.predplatne.data && (
        <DialogPredplatneho id={id} p={p ?? prazdnePredplatne(id)} slevaPct={sprava.predplatne.data.slevaRocniPct} clenu={n?.clenu ?? null} pobocek={n?.pobocek ?? null}
          onZavrit={() => nastavDialog(null)} poUlozeni={poUlozeni} />
      )}
      {dialog === "zkusebni" && <DialogZkusebni id={id} naroky={naroky} onZavrit={() => nastavDialog(null)} poUlozeni={poUlozeni} ted={ted} />}
    </>
  );
}

function prazdnePredplatne(id: string): Predplatne {
  return { serviceId: id, maNastaveni: false, aktivni: false, tarif: null, cenaMesicne: 0, rocne: false, cenaRocne: null, pobockyNavic: 0, smsBalicky: 0, doplnky: [], doplnkyZdarma: [], cenaCenik: null, vyjimkaLimitu: false, rezim: "standard", automat: false, fakturacniEmail: null, zaplacenoDo: null, kredit: null, zadostAt: null };
}

function SouhrnPredplatneho({ p, ted }: { p: Predplatne | null; ted: Date }) {
  if (!p || !p.maNastaveni) return <Prazdno nadpis="Předplatné není nastavené">Servis zatím nemá tarif ani cenu. Nastavte ho tlačítkem Upravit předplatné.</Prazdno>;
  const indiv = maIndividualniCenu(p);
  const doplnkyText = p.doplnky.length ? p.doplnky.map((d) => `${DOPLNKY.find((x) => x.kod === d)?.nazev ?? d}${p.doplnkyZdarma.includes(d) ? " (zdarma)" : ""}`).join(", ") : "žádné";
  return (
    <dl className="ow-fakta ow-fakta-2">
      <div><dt>Tarif</dt><dd>{p.tarif ? nazevTarifu(p.tarif) : <span className="ow-dim">bez tarifu</span>}{!p.aktivni && <> · <Stav ton="klid">vypnuto</Stav></>}</dd></div>
      <div><dt>Cena</dt><dd className="ow-num">{kc(p.cenaMesicne)}/měs.{p.rocne ? <span className="ow-dim"> · ročně {kc(p.cenaRocne ?? 0)}</span> : null}</dd></div>
      <div><dt>Individuální podmínky</dt><dd>{indiv ? <span style={{ color: "var(--ow-warn)" }}>{p.tarif && p.cenaCenik != null ? `${p.cenaMesicne < p.cenaCenik ? "sleva" : "příplatek"} ${kc(Math.abs(p.cenaCenik - p.cenaMesicne))} proti ceníku (${kc(p.cenaCenik)})` : "ruční cena bez tarifu"}</span> : p.doplnkyZdarma.length || p.vyjimkaLimitu ? "ano" : <span className="ow-dim">ceník</span>}</dd></div>
      <div><dt>Doplňky</dt><dd>{doplnkyText}</dd></div>
      <div><dt>Pobočky navíc / SMS balíčky</dt><dd className="ow-num">{p.pobockyNavic} / {p.smsBalicky}{p.vyjimkaLimitu ? <span className="ow-dim"> · výjimka z limitů</span> : null}</dd></div>
      <div><dt>Režim a fakturace</dt><dd>{NAZEV_REZIMU[p.rezim]} · {p.automat ? "automatická fakturace" : "ruční fakturace"}</dd></div>
      <div><dt>Zaplaceno do</dt><dd>{p.zaplacenoDo ? `${datum(p.zaplacenoDo)}${new Date(p.zaplacenoDo) < ted ? " (prošlé)" : ""}` : <span className="ow-dim">neevidováno</span>}{p.kredit ? <span className="ow-dim"> · kredit {kc(p.kredit)}</span> : null}</dd></div>
      <div><dt>E-mail pro faktury</dt><dd>{p.fakturacniEmail ?? <span className="ow-dim">z údajů firmy</span>}</dd></div>
      {p.zadostAt && <div><dt>Žádost servisu o změnu</dt><dd style={{ color: "var(--ow-warn)" }}>{predCasem(p.zadostAt, ted)} – vyřizuje se v Penězích → Faktury</dd></div>}
    </dl>
  );
}

function HistorieCen({ h }: { h: ReturnType<typeof useHistorieCen> }) {
  if (h.chyba) return <div className="ow-box-pata ow-dim">Historie cen se nenačetla: {h.chyba}</div>;
  if (!h.data || h.data.length === 0) return <div className="ow-box-pata ow-dim" style={{ fontSize: 12 }}>Historie cen: zatím bez záznamu (vede se od zavedení historie, starší změny nejsou).</div>;
  return (
    <details className="ow-box-pata ow-historie">
      <summary>Historie cen <span className="ow-dim">({h.data.length} {h.data.length === 1 ? "záznam" : h.data.length < 5 ? "záznamy" : "záznamů"})</span></summary>
      <ul>
        {h.data.map((r, i) => (
          <li key={i}><span className="ow-num">{datum(r.platne_od)}</span> <b className="ow-num">{kc(Number(r.cena_mesicne))}</b> {r.tarif ? nazevTarifu(r.tarif) : "bez tarifu"}{r.rocne ? " · ročně" : ""}{r.aktivni === false ? " · vypnuto" : ""} <span className="ow-dim">{r.zdroj === "zavedeni" ? "výchozí stav" : r.zdroj === "novy" ? "založení" : "změna"}</span></li>
        ))}
      </ul>
    </details>
  );
}

function RadekModulu({ m, ted, onUpravit }: { m: ModulVPrehledu; ted: Date; onUpravit: () => void }) {
  const platnost = m.stav === "do_data" && m.radek?.valid_until ? `do ${datum(m.radek.valid_until)}` : m.stav === "vyprsel" && m.radek?.valid_until ? `vypršel ${datum(m.radek.valid_until)}` : m.stav === "trvaly" ? "trvale" : "";
  const jednotka = JEDNOTKA_LIMITU[m.modul];
  return (
    <div className="ow-modul" data-platny={m.platny ? "" : undefined}>
      <div className="ow-modul-nazev">
        <b>{m.nazev}</b>
        <small>{m.vTarifu ? "v tarifu" : "mimo tarif"}{m.radek?.note ? ` · ${m.radek.note}` : ""}</small>
      </div>
      <div className="ow-modul-bunka" data-popis="Nárok"><Stav ton={TON_STAVU[m.stav]}>{NAZEV_STAVU_NAROKU[m.stav]}</Stav>{platnost && <small>{platnost}{m.dniDoKonce !== null && m.dniDoKonce <= 14 ? ` (${m.dniDoKonce} d)` : ""}</small>}</div>
      <div className="ow-modul-bunka" data-popis="Zdroj">{m.zdroj ? <span title={POPIS_ZDROJE[m.zdroj] ?? ""}>{NAZEV_ZDROJE[m.zdroj] ?? m.zdroj}</span> : <span className="ow-dim">–</span>}</div>
      <div className="ow-modul-bunka" data-popis="Limit a využití">{jednotka ? (
        <span className="ow-num" style={m.nadLimitem ? { color: "var(--ow-bad)", fontWeight: 600 } : undefined}>
          {m.vyuzito !== null ? cislo(m.vyuzito) : "?"}{m.limit !== null ? ` z ${cislo(m.limit)}` : m.platny ? " · bez limitu" : ""}
          <small>{jednotka}{m.nadLimitem ? " · nad limitem" : ""}</small>
        </span>) : <span className="ow-dim">–</span>}</div>
      <div className="ow-modul-bunka" data-popis="Aktivace a používání">{m.pouziti ? (
        <span title={m.pouziti.definice ?? ""}>
          {m.pouziti.aktivni === false ? "nezapnuto v aplikaci" : m.pouziti.nastaveno === false ? "nedokončené nastavení" : NAZEV_POUZITI[m.pouziti.stav] ?? m.pouziti.stav}
          {m.pouziti.posledni && <small>naposledy {predCasem(m.pouziti.posledni, ted)}</small>}
        </span>) : <span className="ow-dim" title="Pro tento modul analytika použití neměří">neměří se</span>}</div>
      <div className="ow-modul-akce"><button type="button" className="ow-btn" data-maly onClick={onUpravit} aria-label={`Upravit ${m.nazev}`}>Upravit</button></div>
      {m.rozpor && <div className="ow-modul-rozpor">{m.rozpor}</div>}
    </div>
  );
}

function DialogModulu({ m, id, p, onZavrit, poUlozeni, ted }: { m: ModulVPrehledu; id: string; p: Predplatne | null; onZavrit: () => void; poUlozeni: () => Promise<void>; ted: Date }) {
  const r = m.radek;
  const [zapnuto, setZapnuto] = useState(m.platny);
  const puvodniDatum = r?.valid_until && m.platny ? r.valid_until.slice(0, 10) : "";
  const [trvale, setTrvale] = useState(!(r?.valid_until && m.platny));
  const [doDatum, setDoDatum] = useState(puvodniDatum);
  const [limit, setLimit] = useState(r?.quota != null ? String(r.quota) : "");
  const [poznamka, setPoznamka] = useState(r?.note ?? "");
  const [ukladam, setUkladam] = useState(false);
  const [hlaska, nastavHlasku] = useHlaska();
  const bezi = useRef(false);
  const jednotka = JEDNOTKA_LIMITU[m.modul];

  const zmena = useMemo(() => {
    if (!zapnuto) return { modul: m.modul, akce: "vypnout" as const };
    const z: Parameters<typeof dopadZmenyNaroku>[1] = { modul: m.modul, akce: m.platny ? "upravit" : "zapnout" };
    const nova = trvale ? null : doDatum;
    if (!m.platny || nova !== (r?.valid_until ? puvodniDatum : null)) z.platnostDo = nova;
    if (jednotka) { const l = limit.trim() === "" ? null : Number(limit); if (l !== (r?.quota ?? null)) z.limit = l; }
    if ((poznamka.trim() || null) !== (r?.note ?? null)) z.poznamka = poznamka;
    return z;
  }, [zapnuto, trvale, doDatum, limit, poznamka, m, r, puvodniDatum, jednotka]);
  const vTarifu = p?.tarif ? m.modul in narokyTarifu({ tarif: p.tarif, pobocky: p.pobockyNavic, sms: p.smsBalicky, doplnky: p.doplnky }) : false;
  const vysledek = useMemo(() => (!zapnuto && !m.platny ? { dopady: [], telo: null, chyba: "Nic se nemění." } : dopadZmenyNaroku(r, zmena, { serviceId: id, vyuzito: m.vyuzito, vTarifu, tarif: p?.tarif ?? null, ted })), [zapnuto, m, r, zmena, id, vTarifu, p, ted]);

  const uloz = async () => {
    if (!vysledek.telo || bezi.current || ukladam) return;
    bezi.current = true; setUkladam(true);
    try {
      const o = await zmenNarok(vysledek.telo);
      zapisAudit({ serviceId: id, typ: `narok.${vysledek.telo.action}`, pred: r ?? null, po: vysledek.telo });
      nastavHlasku(true, o.vLimitu === false ? "Uloženo. Servis je teď nad limitem – vlastník musí vybrat aktivní členy a pobočky." : "Uloženo.");
      await poUlozeni();
      onZavrit();
    } catch (e) { nastavHlasku(false, textChyby(e)); } finally { bezi.current = false; setUkladam(false); }
  };

  return (
    <Dialog id="modul" nadpis={m.nazev} onZavrit={onZavrit} zaneprazdneno={ukladam} pata={<>
      <button type="button" className="ow-btn" onClick={onZavrit} disabled={ukladam}>Zrušit</button>
      <button type="button" className="ow-btn" data-hlavni data-nebezpecne={!zapnuto && m.platny ? "" : undefined} onClick={() => void uloz()} disabled={!vysledek.telo || ukladam}>{ukladam ? "Ukládám…" : !zapnuto ? (m.platny ? "Vypnout modul" : "Uložit") : m.platny ? "Uložit změny" : "Zapnout modul"}</button>
    </>}>
      <dl className="ow-fakta ow-fakta-uzke">
        <div><dt>Nárok</dt><dd>{NAZEV_STAVU_NAROKU[m.stav]}{r?.valid_until ? ` (${m.platny ? "do" : "do"} ${datum(r.valid_until)})` : ""}</dd></div>
        <div><dt>Zdroj</dt><dd title={m.zdroj ? POPIS_ZDROJE[m.zdroj] : ""}>{m.zdroj ? NAZEV_ZDROJE[m.zdroj] : "–"}</dd></div>
        <div><dt>V současném tarifu</dt><dd>{vTarifu ? "ano" : "ne"}</dd></div>
        {jednotka && <div><dt>Využití</dt><dd className="ow-num">{m.vyuzito ?? "?"} {jednotka}</dd></div>}
      </dl>
      <label className="ow-check" style={{ color: "var(--text)" }}><input type="checkbox" checked={zapnuto} onChange={(e) => setZapnuto(e.target.checked)} disabled={ukladam} /> Modul zapnutý</label>
      {zapnuto && <>
        <fieldset className="ow-pole" style={{ border: 0, padding: 0, margin: 0 }}>
          <span>Platnost</span>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <label className="ow-check"><input type="radio" name="platnost" checked={trvale} onChange={() => setTrvale(true)} disabled={ukladam} /> trvale</label>
            <label className="ow-check"><input type="radio" name="platnost" checked={!trvale} onChange={() => setTrvale(false)} disabled={ukladam} /> do</label>
            <input className="ow-input" type="date" value={doDatum} onChange={(e) => { setDoDatum(e.target.value); setTrvale(false); }} disabled={ukladam} aria-label="Platnost do" min={new Date(ted.getTime() + 86_400_000).toISOString().slice(0, 10)} />
          </div>
        </fieldset>
        {jednotka && (
          <label className="ow-pole"><span>Limit ({jednotka}) – prázdné = bez omezení</span>
            <input className="ow-input ow-num" type="number" min={1} step={1} inputMode="numeric" value={limit} placeholder="∞" onChange={(e) => setLimit(e.target.value)} disabled={ukladam} />
          </label>
        )}
        <label className="ow-pole"><span>Poznámka <i className="ow-dim">(nepovinné, vidí jen Owner)</i></span>
          <input className="ow-input" value={poznamka} maxLength={200} onChange={(e) => setPoznamka(e.target.value)} disabled={ukladam} placeholder="např. dohoda do konce sezóny" />
        </label>
      </>}
      {vysledek.chyba && vysledek.chyba !== "Nic se nemění." && <p className="ow-hlaska" data-ton="problem" role="alert">{vysledek.chyba}</p>}
      <VypisDopadu dopady={vysledek.dopady} />
      <Hlaska h={hlaska} />
    </Dialog>
  );
}

function DialogPredplatneho({ id, p, slevaPct, clenu, pobocek, onZavrit, poUlozeni }: { id: string; p: Predplatne; slevaPct: number; clenu: number | null; pobocek: number | null; onZavrit: () => void; poUlozeni: () => Promise<void> }) {
  const [tarif, setTarif] = useState<TarifKod | null>(p.tarif);
  const [pob, setPob] = useState(String(p.pobockyNavic));
  const [sms, setSms] = useState(String(p.smsBalicky));
  const [doplnky, setDoplnky] = useState<DoplnekKod[]>(p.doplnky);
  const [zdarma, setZdarma] = useState<DoplnekKod[]>(p.doplnkyZdarma);
  const [rucniCena, setRucniCena] = useState(maIndividualniCenu(p));
  const [cena, setCena] = useState(String(p.cenaMesicne));
  const [rocne, setRocne] = useState(p.rocne);
  const [aktivni, setAktivni] = useState(p.maNastaveni ? p.aktivni : true);
  const [vyjimka, setVyjimka] = useState(p.vyjimkaLimitu);
  const [email, setEmail] = useState(p.fakturacniEmail ?? "");
  const [rezim, setRezim] = useState<RezimServisu>(p.rezim);
  const [ukladam, setUkladam] = useState(false);
  const [hlaska, nastavHlasku] = useHlaska();
  const bezi = useRef(false);

  const z = useMemo<ZmenaPredplatneho>(() => {
    const o: ZmenaPredplatneho = {};
    if (tarif !== p.tarif) o.tarif = tarif;
    if (Number(pob) !== p.pobockyNavic) o.pobockyNavic = Number(pob) || 0;
    if (Number(sms) !== p.smsBalicky) o.smsBalicky = Number(sms) || 0;
    if ([...doplnky].sort().join() !== [...p.doplnky].sort().join()) o.doplnky = doplnky;
    if ([...zdarma].sort().join() !== [...p.doplnkyZdarma].sort().join()) o.doplnkyZdarma = zdarma;
    if (rucniCena && Number(cena.replace(",", ".")) !== p.cenaMesicne) o.cenaMesicne = Number(cena.replace(",", "."));
    if (!rucniCena && maIndividualniCenu(p)) o.prepocitat = true;
    if (rocne !== p.rocne) o.rocne = rocne;
    if (aktivni !== (p.maNastaveni ? p.aktivni : true) || !p.maNastaveni) o.aktivni = aktivni;
    if (vyjimka !== p.vyjimkaLimitu) o.vyjimkaLimitu = vyjimka;
    if ((email.trim() || null) !== p.fakturacniEmail) o.fakturacniEmail = email.trim() || null;
    return o;
  }, [tarif, pob, sms, doplnky, zdarma, rucniCena, cena, rocne, aktivni, vyjimka, email, p]);
  const zmenaPredplatneho = Object.keys(z).length > 0;
  const vysledek = useMemo(() => dopadZmenyPredplatneho(p, z, { clenu, pobocek, slevaRocniPct: slevaPct }), [p, z, clenu, pobocek, slevaPct]);
  const dopadRezimu = useMemo(() => dopadZmenyRezimu(p.rezim, rezim, p.automat), [p, rezim]);
  const emailChyba = email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? "Neplatný e-mail pro faktury." : null;
  const chyba = emailChyba ?? (zmenaPredplatneho ? vysledek.chyba : null);
  const nicSeNemeni = !zmenaPredplatneho && rezim === p.rezim;

  const uloz = async () => {
    if (chyba || nicSeNemeni || bezi.current || ukladam) return;
    bezi.current = true; setUkladam(true);
    try {
      if (zmenaPredplatneho && vysledek.radek) {
        await ulozPredplatne(vysledek.radek);
        zapisAudit({ serviceId: id, typ: "predplatne.zmena", pred: p, po: vysledek.radek });
      }
      if (rezim !== p.rezim) {
        await nastavRezim(id, rezim, p.automat && (rezim === "standard" || rezim === "individualni"));
        zapisAudit({ serviceId: id, typ: "predplatne.rezim", pred: p.rezim, po: rezim });
      }
      await poUlozeni();
      onZavrit();
    } catch (e) { nastavHlasku(false, textChyby(e)); } finally { bezi.current = false; setUkladam(false); }
  };

  const t = TARIFY.find((x) => x.kod === tarif);
  const prepni = (seznam: DoplnekKod[], k: DoplnekKod) => (seznam.includes(k) ? seznam.filter((x) => x !== k) : [...seznam, k]);

  return (
    <Dialog id="predplatne" siroky nadpis="Upravit předplatné" onZavrit={onZavrit} zaneprazdneno={ukladam} pata={<>
      <button type="button" className="ow-btn" onClick={onZavrit} disabled={ukladam}>Zrušit</button>
      <button type="button" className="ow-btn" data-hlavni onClick={() => void uloz()} disabled={!!chyba || nicSeNemeni || ukladam}>{ukladam ? "Ukládám…" : "Uložit změny"}</button>
    </>}>
      <div className="ow-pole-radek">
        <label className="ow-pole"><span>Tarif</span>
          <select className="ow-input" value={tarif ?? ""} onChange={(e) => setTarif((e.target.value || null) as TarifKod | null)} disabled={ukladam}>
            <option value="">bez tarifu (jen ruční cena)</option>
            {TARIFY.map((x) => <option key={x.kod} value={x.kod}>{x.nazev} – {kc(x.cena)}</option>)}
          </select>
        </label>
        <label className="ow-pole"><span>Režim servisu</span>
          <select className="ow-input" value={rezim} onChange={(e) => setRezim(e.target.value as RezimServisu)} disabled={ukladam}>
            {(Object.keys(NAZEV_REZIMU) as RezimServisu[]).map((r) => <option key={r} value={r}>{NAZEV_REZIMU[r]}</option>)}
          </select>
        </label>
      </div>
      {tarif && <>
        <div className="ow-pole-radek">
          <label className="ow-pole"><span>Pobočky navíc ({kc(CENA_POBOCKY)}){t && !t.pobockyNavic ? " – tarif je nemá" : ""}</span>
            <input className="ow-input ow-num" type="number" min={0} max={vyjimka ? undefined : MAX_POBOCEK_NAVIC} value={pob} onChange={(e) => setPob(e.target.value)} disabled={ukladam || (!!t && !t.pobockyNavic)} />
          </label>
          <label className="ow-pole"><span>Balíčky SMS ({SMS_V_BALICKU} SMS, {kc(CENA_SMS_BALICKU)})</span>
            <input className="ow-input ow-num" type="number" min={0} max={vyjimka ? undefined : MAX_SMS_BALICKU} value={sms} onChange={(e) => setSms(e.target.value)} disabled={ukladam} />
          </label>
        </div>
        <fieldset className="ow-pole" style={{ border: 0, padding: 0, margin: 0 }}>
          <span>Doplňky</span>
          {DOPLNKY.map((d) => {
            const vCene = doplnekVCene(tarif, d.kod);
            const lze = doplnekKDokoupeni(tarif, d.kod);
            return (
              <div key={d.kod} style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
                <label className="ow-check" style={{ color: lze ? "var(--text)" : undefined }}>
                  <input type="checkbox" checked={vCene || doplnky.includes(d.kod)} disabled={ukladam || !lze} onChange={() => setDoplnky((s) => prepni(s, d.kod))} />
                  {d.nazev} {vCene ? <span className="ow-dim">(v ceně tarifu)</span> : lze ? <span className="ow-dim">{kc(d.cena)}</span> : <span className="ow-dim">(k tarifu nelze)</span>}
                </label>
                {lze && doplnky.includes(d.kod) && <label className="ow-check"><input type="checkbox" checked={zdarma.includes(d.kod)} disabled={ukladam} onChange={() => setZdarma((s) => prepni(s, d.kod))} /> zdarma</label>}
              </div>
            );
          })}
        </fieldset>
      </>}
      <div className="ow-pole-radek">
        <label className="ow-pole"><span>Cena</span>
          <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <label className="ow-check"><input type="checkbox" checked={rucniCena || !tarif} disabled={ukladam || !tarif} onChange={(e) => setRucniCena(e.target.checked)} /> individuální</label>
            <input className="ow-input ow-num" inputMode="decimal" value={rucniCena || !tarif ? cena : String(vysledek.radek?.cena_mesicne ?? p.cenaMesicne)} onChange={(e) => setCena(e.target.value)} disabled={ukladam || (!rucniCena && !!tarif)} aria-label="Měsíční cena v Kč" style={{ width: 110 }} /> Kč/měs.
          </span>
        </label>
        <label className="ow-pole"><span>E-mail pro faktury</span>
          <input className="ow-input" type="email" value={email} placeholder="z údajů firmy" onChange={(e) => setEmail(e.target.value)} disabled={ukladam} />
        </label>
      </div>
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
        <label className="ow-check"><input type="checkbox" checked={aktivni} onChange={(e) => setAktivni(e.target.checked)} disabled={ukladam} /> předplatné aktivní (očekávat platbu)</label>
        <label className="ow-check"><input type="checkbox" checked={rocne} onChange={(e) => setRocne(e.target.checked)} disabled={ukladam} /> roční platba (sleva {slevaPct} %)</label>
        <label className="ow-check"><input type="checkbox" checked={vyjimka} onChange={(e) => setVyjimka(e.target.checked)} disabled={ukladam} /> výjimka z limitů</label>
      </div>
      {chyba && <p className="ow-hlaska" data-ton="problem" role="alert">{chyba}</p>}
      {nicSeNemeni ? <p className="ow-hlaska">Zatím nic neměníte.</p> : <VypisDopadu dopady={[...(zmenaPredplatneho ? vysledek.dopady : []), ...dopadRezimu]} />}
      <Hlaska h={hlaska} />
    </Dialog>
  );
}

function DialogZkusebni({ id, naroky, onZavrit, poUlozeni, ted }: { id: string; naroky: NarokRadek[]; onZavrit: () => void; poUlozeni: () => Promise<void>; ted: Date }) {
  const konec = naroky.filter((n) => n.zdroj === "zkusebni" && n.active && n.valid_until).map((n) => n.valid_until!).sort().at(-1);
  const navrh = new Date(Math.max(konec ? new Date(konec).getTime() : ted.getTime(), ted.getTime()) + 14 * 86_400_000).toISOString().slice(0, 10);
  const [doDatum, setDoDatum] = useState(navrh);
  const [duvod, setDuvod] = useState("");
  const [ukladam, setUkladam] = useState(false);
  const [hlaska, nastavHlasku] = useHlaska();
  const v = useMemo(() => navrhProdlouzeniZkusebniho(naroky, doDatum, { serviceId: id, ted }), [naroky, doDatum, id, ted]);
  const uloz = async () => {
    if (!v.prodlouzit || ukladam) return;
    setUkladam(true);
    try {
      await prodlouzZkusebni(v.prodlouzit.serviceId, v.prodlouzit.do, duvod.trim() || undefined);
      await poUlozeni();
      onZavrit();
    } catch (e) {
      nastavHlasku(false, textChyby(e));
    } finally { setUkladam(false); }
  };
  return (
    <Dialog id="zkusebni" nadpis="Prodloužit zkušební období" onZavrit={onZavrit} zaneprazdneno={ukladam} pata={<>
      <button type="button" className="ow-btn" onClick={onZavrit} disabled={ukladam}>Zrušit</button>
      <button type="button" className="ow-btn" data-hlavni onClick={() => void uloz()} disabled={!!v.chyba || ukladam}>{ukladam ? "Ukládám…" : "Prodloužit"}</button>
    </>}>
      <p className="ow-dim" style={{ margin: 0 }}>Současný konec: {konec ? datum(konec) : "–"}</p>
      <label className="ow-pole"><span>Prodloužit do</span>
        <input className="ow-input" type="date" value={doDatum} min={new Date(ted.getTime() + 86_400_000).toISOString().slice(0, 10)} onChange={(e) => setDoDatum(e.target.value)} disabled={ukladam} />
      </label>
      {v.chyba && <p className="ow-hlaska" data-ton="problem" role="alert">{v.chyba}</p>}
      <label className="ow-pole"><span>Důvod (do historie, nepovinné)</span>
        <input className="ow-input" value={duvod} maxLength={500} onChange={(e) => setDuvod(e.target.value)} disabled={ukladam} placeholder="např. domluva po telefonu" />
      </label>
      <VypisDopadu dopady={v.dopady} />
      <Hlaska h={hlaska} />
    </Dialog>
  );
}
