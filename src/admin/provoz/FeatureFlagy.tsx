/**
 * Provoz → Feature flags (bod 15). Minimální mechanismus oddělený od placených nároků:
 * efektivní dostupnost = flag AND nárok; flag neobchází RLS ani oprávnění; žádný flag
 * nevypíná bezpečnostní nebo účetní mechanismus (databáze takové názvy odmítne).
 * Výchozí stav nového flagu je „vypnuto“; zapnutí všem vyžaduje potvrzení.
 */
import { useMemo, useState } from "react";
import { cislo } from "../format";
import type { AdminData } from "../data";
import { Prazdno, Skelet, Stav } from "../ui";
import { klient, novyKlic, useNacteni, volej, type Vysledek } from "./data";
import { vyhodnotFlag, type DefiniceFlagu, type SkupinaServisu, type StavFlagu } from "../../lib/featureFlags";
import { Cas, Dialog, Hlava, Nenasazeno, OdkazServisu } from "./prvky";

type Flag = { klic: string; nazev: string; popis: string | null; stav: StavFlagu; duvod: string | null; zavislosti: string[]; vyzaduje_modul: string | null; zmeneno_at: string; vytvoreno_at: string };
type Audit = { objekt: string; objekt_id: string; akce: string; puvodni: Record<string, unknown> | null; nove: Record<string, unknown> | null; duvod: string | null; at: string };
type Data = { flagy: Flag[]; vybrane: { klic: string; service_id: string }[]; skupiny: { service_id: string; skupina: SkupinaServisu }[]; audit: Audit[] };

const STAVY: { id: StavFlagu; nazev: string; popis: string }[] = [
  { id: "vypnuto", nazev: "Vypnuto", popis: "Nikomu (výchozí)." },
  { id: "interni", nazev: "Interní", popis: "Jen servisy ve skupině Interní." },
  { id: "beta", nazev: "Beta", popis: "Interní a beta testeři." },
  { id: "vybrane", nazev: "Vybrané", popis: "Interní a vybrané servisy." },
  { id: "vsichni", nazev: "Všichni oprávnění", popis: "Všechny servisy – u placeného modulu jen s platným nárokem." },
];
const NAZEV_STAVU = Object.fromEntries(STAVY.map((s) => [s.id, s.nazev])) as Record<StavFlagu, string>;

async function nacti(): Promise<Vysledek<Data>> {
  const sb = klient();
  if (!sb) return { chyba: "Chybí konfigurace Supabase." };
  const [f, v, s, a] = await Promise.all([
    sb.from("feature_flagy").select("*").order("klic"),
    sb.from("feature_flagy_vybrane").select("klic, service_id"),
    sb.from("feature_skupiny_servisu").select("service_id, skupina"),
    sb.from("owner_provoz_audit").select("objekt, objekt_id, akce, puvodni, nove, duvod, at").in("objekt", ["flag", "skupina"]).order("at", { ascending: false }).limit(200),
  ]);
  const chyba = f.error ?? v.error ?? s.error ?? a.error;
  if (chyba) return chyba.code === "42P01" || chyba.code === "PGRST205" ? { nenasazeno: true } : { chyba: chyba.message };
  return { data: { flagy: f.data ?? [], vybrane: v.data ?? [], skupiny: s.data ?? [], audit: a.data ?? [] } };
}

export function FeatureFlagy({ data, nazvy }: { data: AdminData; nazvy: Map<string, string> }) {
  const d = useNacteni(nacti, "flagy");
  const [upravit, setUpravit] = useState<Flag | "novy" | null>(null);
  const ted = useMemo(() => d.kdy ?? new Date(), [d.kdy]);

  // Moduly s platným nárokem po servisech (pro náhled efektivní dostupnosti).
  const naroky = useMemo(() => {
    const m = new Map<string, Set<string>>();
    const nyni = ted.getTime();
    for (const n of data.naroky) if (n.active && (!n.valid_until || new Date(n.valid_until).getTime() > nyni)) { if (!m.has(n.service_id)) m.set(n.service_id, new Set()); m.get(n.service_id)!.add(n.module); }
    return m;
  }, [data.naroky, ted]);
  const moduly = useMemo(() => [...new Set(data.naroky.map((n) => n.module))].sort(), [data.naroky]);
  const definice = useMemo(() => new Map((d.data?.flagy ?? []).map((f): [string, DefiniceFlagu] => [f.klic, { klic: f.klic, stav: f.stav, zavislosti: f.zavislosti, vyzadujeModul: f.vyzaduje_modul, vybrane: (d.data?.vybrane ?? []).filter((v) => v.klic === f.klic).map((v) => v.service_id) }])), [d.data]);
  const skupiny = useMemo(() => new Map((d.data?.skupiny ?? []).map((s) => [s.service_id, s.skupina])), [d.data]);
  const zapnutoU = (klic: string, defs = definice) => data.servisy.filter((s) => vyhodnotFlag(klic, defs, { serviceId: s.service_id, skupina: skupiny.get(s.service_id) ?? null, naroky: naroky.get(s.service_id) ?? new Set() })).length;

  return (
    <>
      <Hlava nazev="Feature flags" popis="Řízené zpřístupnění nových funkcí interním servisům, beta testerům, vybraným servisům nebo všem oprávněným. Odděleno od placených nároků."
        akce={<><button type="button" className="ow-btn" onClick={d.obnov} disabled={d.nacitam}>Obnovit</button><button type="button" className="ow-btn" data-hlavni onClick={() => setUpravit("novy")} disabled={!d.data}>Nový flag</button></>} />
      {d.nenasazeno && <Nenasazeno co="Feature flags" />}
      {d.chyba && <p className="ow-hlaska" data-ton="problem">{d.chyba}</p>}
      <p className="ow-hlaska pv-varovani">Pravidla: flag jen zpřístupňuje novou funkci (vypnuto = dosavadní chování). Efektivní dostupnost = flag <b>a zároveň</b> platný nárok, pokud funkce patří do placeného modulu. Flag neobchází RLS ani oprávnění a nesmí nést jméno bezpečnostního ani účetního mechanismu. Čtečka pro aplikaci servisů (src/lib/featureFlags.ts) zatím není zapojená – flag dnes nic u zákazníků nemění.</p>

      <div className="ow-tabulka-obal">
        <table className="ow-tabulka" data-husta>
          <thead><tr><th>Funkce</th><th>Rozsah</th><th data-desktop>Placený modul</th><th data-desktop>Závislosti</th><th className="ow-r">Zapnuto u</th><th data-desktop>Změněno</th></tr></thead>
          <tbody>
            {d.nacitam && !d.data ? <tr><td colSpan={6}><Skelet sirka={240} /></td></tr>
              : !d.data?.flagy.length ? <tr><td colSpan={6}><Prazdno nadpis="Zatím žádný flag">Nový flag vzniká vypnutý; nic se zákazníkům nezapíná.</Prazdno></td></tr>
              : d.data.flagy.map((f) => (
                <tr key={f.klic} onClick={() => setUpravit(f)}>
                  <td style={{ whiteSpace: "normal" }}><b>{f.nazev}</b> <span className="pv-kod ow-dim">{f.klic}</span>{f.duvod && <div className="pv-ukazka">{f.duvod}</div>}</td>
                  <td><Stav ton={f.stav === "vypnuto" ? "klid" : f.stav === "vsichni" ? "ok" : "pozor"}>{NAZEV_STAVU[f.stav]}</Stav></td>
                  <td data-desktop>{f.vyzaduje_modul ?? <span className="ow-dim">–</span>}</td>
                  <td data-desktop className="ow-dim">{f.zavislosti.join(", ") || "–"}</td>
                  <td className="ow-r ow-num">{cislo(zapnutoU(f.klic))} <span className="ow-dim">servisů</span></td>
                  <td data-desktop><Cas iso={f.zmeneno_at} ted={ted} /></td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      {d.data && <Skupiny data={d.data} servisy={data.servisy} nazvy={nazvy} poZmene={d.obnov} />}

      <div className="ow-sec"><h2>Historie změn</h2><span>flagy a skupiny</span></div>
      <div className="ow-box">
        {!d.data?.audit.length ? <Prazdno nadpis="Žádné změny" />
          : <ul className="pv-seznam">{d.data.audit.slice(0, 50).map((a, i) => (
            <li key={i}>
              <span className="pv-kod">{a.objekt === "skupina" ? (nazvy.get(a.objekt_id) ?? a.objekt_id.slice(0, 8)) : a.objekt_id}</span>
              <span className="ow-dim" style={{ minWidth: 0 }}>{a.objekt === "skupina" ? `skupina: ${String(a.puvodni?.skupina ?? "žádná")} → ${String(a.nove?.skupina ?? "žádná")}` : `${a.akce}: ${a.puvodni ? `${NAZEV_STAVU[a.puvodni.stav as StavFlagu] ?? a.puvodni.stav} → ` : ""}${NAZEV_STAVU[a.nove?.stav as StavFlagu] ?? a.nove?.stav}`}{a.duvod ? ` · ${a.duvod}` : ""}</span>
              <Cas iso={a.at} ted={ted} />
            </li>
          ))}</ul>}
      </div>

      {upravit && d.data && <UpravaFlagu flag={upravit === "novy" ? null : upravit} data={d.data} moduly={moduly} servisy={data.servisy} nazvy={nazvy} definice={definice} zapnutoU={zapnutoU} zavri={() => setUpravit(null)} poUlozeni={() => { setUpravit(null); d.obnov(); }} />}
    </>
  );
}

function Skupiny({ data, servisy, nazvy, poZmene }: { data: Data; servisy: AdminData["servisy"]; nazvy: Map<string, string>; poZmene: () => void }) {
  const [servis, setServis] = useState("");
  const [skupina, setSkupina] = useState<SkupinaServisu>("beta");
  const [chyba, setChyba] = useState<string | null>(null);
  const [pracuji, setPracuji] = useState(false);
  const nastav = async (id: string, sk: SkupinaServisu | null) => {
    setPracuji(true);
    const r = await volej("owner_flag_skupina", { p_service_id: id, p_skupina: sk, p_klic_operace: novyKlic() });
    setPracuji(false);
    if ("data" in r) { setChyba(null); setServis(""); poZmene(); } else setChyba("chyba" in r ? r.chyba : "Funkce na serveru není.");
  };
  return (
    <>
      <div className="ow-sec"><h2>Cílové skupiny</h2><span>interní servisy a beta testeři · neovlivňují nároky ani oprávnění</span></div>
      <div className="ow-box">
        {data.skupiny.length === 0 ? <Prazdno nadpis="Zatím žádný servis ve skupině" />
          : <ul className="pv-seznam">{data.skupiny.map((s) => <li key={s.service_id}><OdkazServisu id={s.service_id} nazvy={nazvy} /><span className="ow-stitek">{s.skupina === "interni" ? "Interní" : "Beta"}</span><button type="button" className="ow-btn" data-maly data-tichy disabled={pracuji} onClick={() => void nastav(s.service_id, null)}>Odebrat</button></li>)}</ul>}
        <div className="ow-box-pata" style={{ flexWrap: "wrap" }}>
          <select className="ow-input" value={servis} onChange={(e) => setServis(e.target.value)} aria-label="Servis" style={{ flex: "1 1 200px" }}>
            <option value="">Přidat servis…</option>
            {servisy.filter((s) => !data.skupiny.some((x) => x.service_id === s.service_id)).map((s) => <option key={s.service_id} value={s.service_id}>{s.service_name}</option>)}
          </select>
          <select className="ow-input" value={skupina} onChange={(e) => setSkupina(e.target.value as SkupinaServisu)} aria-label="Skupina"><option value="beta">Beta tester</option><option value="interni">Interní</option></select>
          <button type="button" className="ow-btn" disabled={!servis || pracuji} onClick={() => void nastav(servis, skupina)}>Přidat</button>
        </div>
        {chyba && <p className="ow-hlaska" data-ton="problem" style={{ margin: "0 14px 12px" }}>{chyba}</p>}
      </div>
    </>
  );
}

function UpravaFlagu({ flag, data, moduly, servisy, nazvy, definice, zapnutoU, zavri, poUlozeni }: {
  flag: Flag | null; data: Data; moduly: string[]; servisy: AdminData["servisy"]; nazvy: Map<string, string>;
  definice: Map<string, DefiniceFlagu>; zapnutoU: (klic: string, defs?: Map<string, DefiniceFlagu>) => number; zavri: () => void; poUlozeni: () => void;
}) {
  const [klic, setKlic] = useState(flag?.klic ?? "");
  const [nazev, setNazev] = useState(flag?.nazev ?? "");
  const [popis, setPopis] = useState(flag?.popis ?? "");
  const [stav, setStav] = useState<StavFlagu>(flag?.stav ?? "vypnuto");
  const [duvod, setDuvod] = useState("");
  const [zavislosti, setZavislosti] = useState<string[]>(flag?.zavislosti ?? []);
  const [modul, setModul] = useState(flag?.vyzaduje_modul ?? "");
  const [vybrane, setVybrane] = useState<string[]>(flag ? data.vybrane.filter((v) => v.klic === flag.klic).map((v) => v.service_id) : []);
  const [hledat, setHledat] = useState("");
  const [potvrzeno, setPotvrzeno] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);
  const [ukladam, setUkladam] = useState(false);
  const [klicOperace] = useState(novyKlic);
  const historie = data.audit.filter((a) => a.objekt === "flag" && a.objekt_id === flag?.klic);

  const nahled = useMemo(() => {
    const k = klic || "__novy__";
    const defs = new Map(definice);
    defs.set(k, { klic: k, stav, zavislosti, vyzadujeModul: modul || null, vybrane });
    return zapnutoU(k, defs);
  }, [klic, stav, zavislosti, modul, vybrane, definice, zapnutoU]);

  const platnyKlic = /^[a-z][a-z0-9_.-]{2,48}$/.test(klic);
  const zakazany = /(rls|auth|opravnen|permission|security|bezpec|platb|faktur|dph|ucet|ucetn|audit|narok|entitle|tarif|souhlas|consent|gdpr|heslo|password|token|root)/.test(klic);
  const lzeUlozit = platnyKlic && !zakazany && nazev.trim().length >= 3 && duvod.trim().length >= 5 && (stav !== "vsichni" || potvrzeno) && !ukladam;

  const uloz = async () => {
    setUkladam(true);
    const r = await volej("owner_flag_uloz", { p_klic: klic, p_nazev: nazev, p_popis: popis || null, p_stav: stav, p_duvod: duvod, p_zavislosti: zavislosti, p_vyzaduje_modul: modul || null, p_vybrane: stav === "vybrane" ? vybrane : null, p_klic_operace: klicOperace });
    setUkladam(false);
    if ("data" in r) poUlozeni(); else setChyba("chyba" in r ? r.chyba : "Funkce na serveru není.");
  };

  return (
    <Dialog nazev={flag ? `Flag ${flag.klic}` : "Nový feature flag"} zavri={zavri} siroky pata={<>
      <span className="ow-dim" style={{ marginRight: "auto" }}>Po uložení zapnuto u {cislo(nahled)} servisů (náhled podle dnešních nároků a skupin).</span>
      <button type="button" className="ow-btn" onClick={zavri}>Zrušit</button>
      <button type="button" className="ow-btn" data-hlavni disabled={!lzeUlozit} onClick={() => void uloz()}>{ukladam ? "Ukládám…" : "Uložit"}</button>
    </>}>
      <div className="ow-pole-radek">
        <label className="ow-pole"><span>Klíč (malá písmena, a-z 0-9 _ . -)</span><input className="ow-input" value={klic} onChange={(e) => setKlic(e.target.value.trim())} disabled={!!flag} maxLength={49} placeholder="např. kalendar_v2" /></label>
        <label className="ow-pole"><span>Název</span><input className="ow-input" value={nazev} onChange={(e) => setNazev(e.target.value)} maxLength={120} /></label>
      </div>
      {klic && !platnyKlic && <p className="ow-hlaska" data-ton="pozor">Klíč: 3–49 znaků, začíná písmenem.</p>}
      {zakazany && <p className="ow-hlaska" data-ton="problem">Tento název připomíná bezpečnostní nebo účetní mechanismus – takový flag nejde vytvořit.</p>}
      <label className="ow-pole"><span>Popis</span><input className="ow-input" value={popis} onChange={(e) => setPopis(e.target.value)} maxLength={2000} /></label>
      <div className="ow-pole"><span>Rozsah dostupnosti</span>
        <div className="ow-chips">{STAVY.map((s) => <button key={s.id} type="button" className="ow-chip" aria-pressed={stav === s.id} title={s.popis} onClick={() => { setStav(s.id); setPotvrzeno(false); }}>{s.nazev}</button>)}</div>
        <small className="ow-dim">{STAVY.find((s) => s.id === stav)?.popis}</small>
      </div>
      {stav === "vybrane" && (
        <div className="ow-pole"><span>Vybrané servisy ({vybrane.length})</span>
          <input className="ow-input" value={hledat} onChange={(e) => setHledat(e.target.value)} placeholder="Hledat servis" />
          <div className="pv-vyber">{servisy.filter((s) => !hledat || s.service_name.toLowerCase().includes(hledat.toLowerCase())).slice(0, 100).map((s) => (
            <label key={s.service_id} className="ow-check"><input type="checkbox" checked={vybrane.includes(s.service_id)} onChange={(e) => setVybrane((v) => (e.target.checked ? [...v, s.service_id] : v.filter((x) => x !== s.service_id)))} /> {nazvy.get(s.service_id) ?? s.service_name}</label>
          ))}</div>
        </div>
      )}
      <div className="ow-pole-radek">
        <label className="ow-pole"><span>Placený modul (flag AND nárok)</span>
          <select className="ow-input" value={modul} onChange={(e) => setModul(e.target.value)}><option value="">Žádný – funkce není placená</option>{moduly.map((m) => <option key={m} value={m}>{m}</option>)}</select>
        </label>
        <div className="ow-pole"><span>Závislosti (musí být zapnuté)</span>
          <div className="pv-vyber" style={{ maxHeight: 120 }}>{data.flagy.filter((f) => f.klic !== klic).length === 0 ? <span className="ow-dim">Žádné další flagy.</span> : data.flagy.filter((f) => f.klic !== klic).map((f) => (
            <label key={f.klic} className="ow-check"><input type="checkbox" checked={zavislosti.includes(f.klic)} onChange={(e) => setZavislosti((z) => (e.target.checked ? [...z, f.klic] : z.filter((x) => x !== f.klic)))} /> {f.klic}</label>
          ))}</div>
        </div>
      </div>
      <label className="ow-pole"><span>Důvod změny (povinný, do historie)</span><input className="ow-input" value={duvod} onChange={(e) => setDuvod(e.target.value)} maxLength={1000} placeholder="Např. „Zkouška na interním servisu před vydáním 0.9“" /></label>
      {stav === "vsichni" && <label className="ow-check" style={{ color: "var(--text)" }}><input type="checkbox" checked={potvrzeno} onChange={(e) => setPotvrzeno(e.target.checked)} /> Rozumím, že funkce se zpřístupní všem oprávněným servisům ({cislo(nahled)}).</label>}
      {chyba && <p className="ow-hlaska" data-ton="problem">{chyba}</p>}
      {historie.length > 0 && (
        <details className="ow-definice"><summary>Historie ({historie.length})</summary>
          <ul>{historie.map((a, i) => <li key={i}>{new Date(a.at).toLocaleString("cs-CZ")}: {a.akce} → {NAZEV_STAVU[a.nove?.stav as StavFlagu] ?? String(a.nove?.stav)}{a.duvod ? ` · ${a.duvod}` : ""}</li>)}</ul>
        </details>
      )}
    </Dialog>
  );
}
