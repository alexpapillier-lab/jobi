/**
 * Provoz → Incidenty a integrita (bod 18).
 * - Incidenty: evidence (název, závažnost, části, servisy, začátek/konec, stav, příčina,
 *   řešení, prevence) s vazbou na skupiny chyb (otisky). Zápis přes owner_incident_uloz.
 * - Kontroly integrity: jen čtení (owner_kontroly_integrity) – seznam k prověření, nic se neopravuje.
 * - Zálohy: jen skutečné výsledky (běhy GitHub workflow záloh + chyby „zaloha.*“ z error_logs).
 */
import { useMemo, useState } from "react";
import { cislo } from "../format";
import type { AdminData } from "../data";
import { Kpi, Prazdno, Skelet, Stav } from "../ui";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { klient, nactiGithub, novyKlic, ODKAZ_GITHUB, useNacteni, volej, type Vysledek } from "./data";
import { POPIS_ZAVAZNOSTI, TON_ZAVAZNOSTI, type ProvozStav, type Zavaznost } from "./model";
import { sanitizuj } from "./sanitizace";
import { Cas, Dialog, Hlava, Nenasazeno, OdkazServisu } from "./prvky";

type StavIncidentu = "otevreny" | "vysetruje_se" | "vyresen" | "uzavren";
type Incident = { id: string; nazev: string; zavaznost: Zavaznost; casti: string[]; servisy: string[]; zacatek: string; konec: string | null; stav: StavIncidentu; pricina: string | null; reseni: string | null; prevence: string | null; otisky: string[]; vytvoreno_at: string; zmeneno_at: string };
type Nalez = { kontrola: string; zavaznost: string; serviceId: string | null; objekt: string; ids: string[]; popis: string };

const CASTI: Record<string, string> = { web: "Web", desktop: "Desktop", ios: "iOS", databaze: "Databáze", edge: "Edge funkce", sms: "SMS", portal: "Portál", fakturace: "Fakturace", integrace: "Integrace", ulohy: "Naplánované úlohy", zalohy: "Zálohy", jine: "Jiné" };
const STAVY: Record<StavIncidentu, { nazev: string; ton: "problem" | "pozor" | "ok" | "klid" }> = {
  otevreny: { nazev: "Otevřený", ton: "problem" }, vysetruje_se: { nazev: "Vyšetřuje se", ton: "pozor" }, vyresen: { nazev: "Vyřešený", ton: "ok" }, uzavren: { nazev: "Uzavřený", ton: "klid" },
};
const KONTROLY: Record<string, { nazev: string; popis: string }> = {
  duplicitni_platby: { nazev: "Duplicitní platby", popis: "Stejná částka, den a protistrana víckrát." },
  faktura_platby: { nazev: "Faktury a platby", popis: "Stav faktury neodpovídá úhradám; spárovaná platba bez přiřazení." },
  naroky: { nazev: "Nároky", popis: "Nárok z faktury bez faktury; prošlý, ale aktivní nárok; nárok u deaktivovaného servisu." },
  integrace: { nazev: "Integrace", popis: "Aktivní integrace s dlouhodobou chybou nebo bez konfigurace." },
  vazby: { nazev: "Vazby", popis: "Člen s pobočkou jiného servisu; platba nebo opravný doklad napříč servisy." },
  povinne_udaje: { nazev: "Povinné údaje", popis: "Servis bez vlastníka nebo stavů zakázek; platící servis bez e-mailu; neúplné údaje dodavatele." },
};
const ZALOZKY = [{ id: "incidenty", nazev: "Incidenty" }, { id: "integrita", nazev: "Kontroly integrity" }, { id: "zalohy", nazev: "Zálohy" }] as const;

async function nactiIncidenty(): Promise<Vysledek<Incident[]>> {
  const sb = klient();
  if (!sb) return { chyba: "Chybí konfigurace Supabase." };
  const { data, error } = await sb.from("owner_incidenty").select("*").order("zacatek", { ascending: false }).limit(200);
  if (error) return error.code === "42P01" || error.code === "PGRST205" ? { nenasazeno: true } : { chyba: error.message };
  return { data: data ?? [] };
}

export function Incidenty({ cesta, data }: { cesta: Cesta; data: AdminData }) {
  const par = cesta.parametry ?? {};
  const zalozka = ZALOZKY.find((z) => z.id === par.z)?.id ?? "incidenty";
  const nazvy = useMemo(() => new Map(data.servisy.map((s) => [s.service_id, s.service_name])), [data.servisy]);
  return (
    <>
      <Hlava nazev="Incidenty a integrita" popis="Evidence výpadků a problémů s příčinou, řešením a prevencí; kontroly integrity dat (jen čtení – nic se neopravuje) a výsledky záloh." />
      <div className="ow-segment" role="tablist" aria-label="Část" style={{ marginBottom: 12 }}>
        {ZALOZKY.map((z) => <button key={z.id} type="button" role="tab" aria-pressed={zalozka === z.id} aria-selected={zalozka === z.id} onClick={() => nastavParametry(cesta, { z: z.id === "incidenty" ? null : z.id, i: null, novy: null, otisk: null })}>{z.nazev}</button>)}
      </div>
      {zalozka === "incidenty" && <SeznamIncidentu cesta={cesta} data={data} nazvy={nazvy} />}
      {zalozka === "integrita" && <Integrita nazvy={nazvy} />}
      {zalozka === "zalohy" && <Zalohy />}
    </>
  );
}

function SeznamIncidentu({ cesta, data, nazvy }: { cesta: Cesta; data: AdminData; nazvy: Map<string, string> }) {
  const par = cesta.parametry ?? {};
  const inc = useNacteni(nactiIncidenty, "incidenty");
  const ted = inc.kdy ?? new Date();
  const otevreny = par.i ? inc.data?.find((x) => x.id === par.i) ?? null : null;
  const novy = par.novy === "1";
  const zavri = () => nastavParametry(cesta, { i: null, novy: null, otisk: null });
  const aktivni = (inc.data ?? []).filter((x) => x.stav === "otevreny" || x.stav === "vysetruje_se");
  const za90 = (inc.data ?? []).filter((x) => Date.parse(x.zacatek) > ted.getTime() - 90 * 864e5);
  const doba = (x: Incident) => (x.konec ? (Date.parse(x.konec) - Date.parse(x.zacatek)) / 60_000 : null);
  const doby = za90.map(doba).filter((x): x is number => x !== null);

  return (
    <>
      <div className="ow-kpis">
        <Kpi napoveda="Incidenty ve stavu otevřený nebo vyšetřuje se." nazev="Aktivní incidenty" hodnota={cislo(aktivni.length)} poznamka={aktivni.some((x) => x.zavaznost === "kriticka") ? "z toho kritické" : undefined} nacitam={inc.nacitam && !inc.data} />
        <Kpi napoveda="Incidenty se začátkem za posledních 90 dní." nazev="Za 90 dní" hodnota={cislo(za90.length)} nacitam={inc.nacitam && !inc.data} />
        <Kpi napoveda="Medián doby od začátku do konce u ukončených incidentů za 90 dní." nazev="Medián trvání" hodnota={doby.length ? formatujDobu(doby.sort((a, b) => a - b)[Math.floor(doby.length / 2)]) : "–"} neni={doby.length ? null : "Žádný ukončený"} nacitam={inc.nacitam && !inc.data} />
        <Kpi napoveda="Vyřešené nebo uzavřené incidenty bez vyplněné prevence." nazev="Bez prevence" hodnota={cislo((inc.data ?? []).filter((x) => (x.stav === "vyresen" || x.stav === "uzavren") && !x.prevence).length)} nacitam={inc.nacitam && !inc.data} />
      </div>
      <div className="pv-filtry">
        <button type="button" className="ow-btn" data-hlavni onClick={() => nastavParametry(cesta, { novy: "1", i: null })} disabled={!inc.data}>Nový incident</button>
        <button type="button" className="ow-btn" onClick={inc.obnov} disabled={inc.nacitam}>Obnovit</button>
      </div>
      {inc.nenasazeno && <Nenasazeno co="Evidence incidentů" />}
      {inc.chyba && <p className="ow-hlaska" data-ton="problem">{inc.chyba}</p>}
      <div className="ow-tabulka-obal">
        <table className="ow-tabulka" data-husta>
          <thead><tr><th>Incident</th><th>Stav</th><th data-desktop>Závažnost</th><th data-desktop>Části</th><th>Začátek</th><th className="ow-r" data-desktop>Trvání</th></tr></thead>
          <tbody>
            {inc.nacitam && !inc.data ? <tr><td colSpan={6}><Skelet sirka={240} /></td></tr>
              : !inc.data?.length ? <tr><td colSpan={6}><Prazdno nadpis="Žádný incident">Incident založíš tlačítkem nebo z detailu skupiny chyb.</Prazdno></td></tr>
              : inc.data.map((x) => {
                const t = doba(x);
                return (
                  <tr key={x.id} onClick={() => nastavParametry(cesta, { i: x.id, novy: null })} style={{ cursor: "pointer" }}>
                    <td style={{ whiteSpace: "normal" }}><b>{x.nazev}</b>{x.servisy.length > 0 && <div className="ow-dim" style={{ fontSize: 12 }}>{x.servisy.length === 1 ? nazvy.get(x.servisy[0]) ?? "1 servis" : `${x.servisy.length} servisů`}</div>}</td>
                    <td><Stav ton={STAVY[x.stav].ton}>{STAVY[x.stav].nazev}</Stav></td>
                    <td data-desktop><Stav ton={TON_ZAVAZNOSTI[x.zavaznost]}>{POPIS_ZAVAZNOSTI[x.zavaznost]}</Stav></td>
                    <td data-desktop className="ow-dim" style={{ whiteSpace: "normal" }}>{x.casti.map((c) => CASTI[c] ?? c).join(", ") || "–"}</td>
                    <td><Cas iso={x.zacatek} ted={ted} /></td>
                    <td className="ow-r ow-num" data-desktop>{t === null ? <span className="ow-dim">trvá</span> : formatujDobu(t)}</td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
      {(novy || otevreny) && inc.data && (
        <UpravaIncidentu key={otevreny?.id ?? "novy"} incident={otevreny} predvyplnOtisk={novy ? par.otisk ?? null : null} servisy={data.servisy} nazvy={nazvy} zavri={zavri} poUlozeni={() => { zavri(); inc.obnov(); }} />
      )}
    </>
  );
}

function formatujDobu(minut: number): string {
  if (minut < 60) return `${Math.round(minut)} min`;
  if (minut < 48 * 60) return `${(minut / 60).toFixed(1).replace(".", ",")} h`;
  return `${Math.round(minut / 1440)} d`;
}

const naLokalni = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

function UpravaIncidentu({ incident, predvyplnOtisk, servisy, nazvy, zavri, poUlozeni }: {
  incident: Incident | null; predvyplnOtisk: string | null; servisy: AdminData["servisy"]; nazvy: Map<string, string>; zavri: () => void; poUlozeni: () => void;
}) {
  const [f, setF] = useState(() => ({
    nazev: incident?.nazev ?? "",
    zavaznost: incident?.zavaznost ?? ("stredni" as Zavaznost),
    stav: incident?.stav ?? ("otevreny" as StavIncidentu),
    casti: incident?.casti ?? [],
    servisy: incident?.servisy ?? [],
    zacatek: naLokalni(incident?.zacatek ?? new Date().toISOString()),
    konec: naLokalni(incident?.konec ?? null),
    pricina: incident?.pricina ?? "",
    reseni: incident?.reseni ?? "",
    prevence: incident?.prevence ?? "",
    otisky: incident?.otisky ?? (predvyplnOtisk && /^[0-9a-f]{16}$/.test(predvyplnOtisk) ? [predvyplnOtisk] : []),
  }));
  const [novyOtisk, setNovyOtisk] = useState("");
  const [servis, setServis] = useState("");
  const [chyba, setChyba] = useState<string | null>(null);
  const [ukladam, setUkladam] = useState(false);
  const [klic] = useState(novyKlic);
  const nastav = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const ukonceny = f.stav === "vyresen" || f.stav === "uzavren";
  const problem = f.nazev.trim().length < 3 ? "Název má aspoň 3 znaky." : !f.zacatek ? "Chybí začátek." : ukonceny && !f.konec ? "Vyřešený nebo uzavřený incident potřebuje konec." : f.konec && f.konec < f.zacatek ? "Konec je před začátkem." : null;

  const uloz = async () => {
    setUkladam(true);
    const r = await volej<string>("owner_incident_uloz", {
      p_id: incident?.id ?? null, p_klic: klic,
      p_data: { nazev: f.nazev.trim(), zavaznost: f.zavaznost, stav: f.stav, casti: f.casti, servisy: f.servisy, zacatek: new Date(f.zacatek).toISOString(), konec: f.konec ? new Date(f.konec).toISOString() : null, pricina: f.pricina, reseni: f.reseni, prevence: f.prevence, otisky: f.otisky },
    });
    setUkladam(false);
    if ("data" in r) poUlozeni(); else setChyba("chyba" in r ? sanitizuj(r.chyba) : "Funkce na serveru není.");
  };

  return (
    <Dialog nazev={incident ? "Incident" : "Nový incident"} zavri={zavri} siroky pata={<>
      {problem && <span className="ow-dim" style={{ marginRight: "auto" }}>{problem}</span>}
      <button type="button" className="ow-btn" onClick={zavri}>Zrušit</button>
      <button type="button" className="ow-btn" data-hlavni disabled={!!problem || ukladam} onClick={() => void uloz()}>{ukladam ? "Ukládám…" : "Uložit"}</button>
    </>}>
      <label className="ow-pole"><span>Název</span><input className="ow-input" value={f.nazev} onChange={(e) => nastav("nazev", e.target.value)} maxLength={200} placeholder="Např. Výpadek odesílání SMS" /></label>
      <div className="ow-pole-radek">
        <label className="ow-pole"><span>Závažnost</span><select className="ow-input" value={f.zavaznost} onChange={(e) => nastav("zavaznost", e.target.value as Zavaznost)}>{(Object.keys(POPIS_ZAVAZNOSTI) as Zavaznost[]).map((z) => <option key={z} value={z}>{POPIS_ZAVAZNOSTI[z]}</option>)}</select></label>
        <label className="ow-pole"><span>Stav</span><select className="ow-input" value={f.stav} onChange={(e) => nastav("stav", e.target.value as StavIncidentu)}>{(Object.keys(STAVY) as StavIncidentu[]).map((s) => <option key={s} value={s}>{STAVY[s].nazev}</option>)}</select></label>
      </div>
      <div className="ow-pole-radek">
        <label className="ow-pole"><span>Začátek</span><input className="ow-input" type="datetime-local" value={f.zacatek} onChange={(e) => nastav("zacatek", e.target.value)} /></label>
        <label className="ow-pole"><span>Konec{ukonceny ? " (povinný)" : ""}</span><input className="ow-input" type="datetime-local" value={f.konec} onChange={(e) => nastav("konec", e.target.value)} /></label>
      </div>
      <div className="ow-pole"><span>Dotčené části</span>
        <div className="ow-chips">{Object.entries(CASTI).map(([id, n]) => <button key={id} type="button" className="ow-chip" aria-pressed={f.casti.includes(id)} onClick={() => nastav("casti", f.casti.includes(id) ? f.casti.filter((x) => x !== id) : [...f.casti, id])}>{n}</button>)}</div>
      </div>
      <div className="ow-pole"><span>Dotčené servisy ({f.servisy.length === 0 ? "žádné / všechny" : f.servisy.length})</span>
        {f.servisy.length > 0 && <div className="ow-chips">{f.servisy.map((s) => <button key={s} type="button" className="ow-chip" aria-pressed title="Odebrat" onClick={() => nastav("servisy", f.servisy.filter((x) => x !== s))}>{nazvy.get(s) ?? s.slice(0, 8)} ×</button>)}</div>}
        <div className="pv-akce">
          <select className="ow-input" value={servis} onChange={(e) => setServis(e.target.value)} aria-label="Přidat servis" style={{ flex: "1 1 200px" }}>
            <option value="">Přidat servis…</option>
            {servisy.filter((s) => !f.servisy.includes(s.service_id)).map((s) => <option key={s.service_id} value={s.service_id}>{s.service_name}</option>)}
          </select>
          <button type="button" className="ow-btn" data-maly disabled={!servis} onClick={() => { nastav("servisy", [...f.servisy, servis]); setServis(""); }}>Přidat</button>
        </div>
      </div>
      <label className="ow-pole"><span>Příčina</span><textarea className="ow-input" rows={2} value={f.pricina} onChange={(e) => nastav("pricina", e.target.value)} maxLength={4000} /></label>
      <label className="ow-pole"><span>Řešení</span><textarea className="ow-input" rows={2} value={f.reseni} onChange={(e) => nastav("reseni", e.target.value)} maxLength={4000} /></label>
      <label className="ow-pole"><span>Prevence (co zabrání opakování)</span><textarea className="ow-input" rows={2} value={f.prevence} onChange={(e) => nastav("prevence", e.target.value)} maxLength={4000} /></label>
      <div className="ow-pole"><span>Související chyby (otisky skupin)</span>
        {f.otisky.length > 0 && <ul className="pv-seznam">{f.otisky.map((o) => (
          <li key={o}><a className="pv-kod" href={sestavHash({ sekce: "provoz", cast: "chyby", parametry: { otisk: o, o: "30", p: "vse" } })}>{o}</a><button type="button" className="ow-btn" data-maly data-tichy onClick={() => nastav("otisky", f.otisky.filter((x) => x !== o))}>Odebrat</button></li>
        ))}</ul>}
        <div className="pv-akce">
          <input className="ow-input" value={novyOtisk} onChange={(e) => setNovyOtisk(e.target.value.trim().toLowerCase())} placeholder="16 znaků z Centra chyb" maxLength={16} style={{ flex: "1 1 200px" }} />
          <button type="button" className="ow-btn" data-maly disabled={!/^[0-9a-f]{16}$/.test(novyOtisk) || f.otisky.includes(novyOtisk)} onClick={() => { nastav("otisky", [...f.otisky, novyOtisk]); setNovyOtisk(""); }}>Připojit</button>
        </div>
      </div>
      {chyba && <p className="ow-hlaska" data-ton="problem">{chyba}</p>}
    </Dialog>
  );
}

function Integrita({ nazvy }: { nazvy: Map<string, string> }) {
  const k = useNacteni(() => volej<{ ted: string; nalezy: Nalez[] }>("owner_kontroly_integrity"), "integrita");
  const [otevrena, setOtevrena] = useState<string | null>(null);
  const skupiny = useMemo(() => {
    const m = new Map<string, Nalez[]>();
    for (const n of k.data?.nalezy ?? []) { if (!m.has(n.kontrola)) m.set(n.kontrola, []); m.get(n.kontrola)!.push(n); }
    return m;
  }, [k.data]);
  return (
    <>
      <p className="ow-hlaska pv-varovani">Kontroly jen čtou – nic neopravují. Každý nález je podnět k prověření; opravu dělej vědomě v příslušné části Owneru. Každá kontrola vrací nejvýš 50–150 nálezů.</p>
      <div className="pv-filtry">
        <button type="button" className="ow-btn" onClick={k.obnov} disabled={k.nacitam}>{k.nacitam ? "Kontroluji…" : "Spustit znovu"}</button>
        {k.kdy && <span className="ow-dim">Zkontrolováno {k.kdy.toLocaleTimeString("cs-CZ")}</span>}
      </div>
      {k.nenasazeno && <Nenasazeno co="Kontroly integrity" />}
      {k.chyba && <p className="ow-hlaska" data-ton="problem">{k.chyba}</p>}
      <div className="ow-box">
        {k.nacitam && !k.data ? <div style={{ padding: 14 }}><Skelet sirka={240} /></div> : (
          <ul className="pv-seznam">{Object.entries(KONTROLY).map(([id, def]) => {
            const n = skupiny.get(id) ?? [];
            const vysoka = n.some((x) => x.zavaznost === "vysoka" || x.zavaznost === "kriticka");
            return (
              <li key={id} style={{ flexWrap: "wrap", cursor: n.length ? "pointer" : undefined }} onClick={() => n.length && setOtevrena(otevrena === id ? null : id)}>
                <b>{def.nazev}</b><span className="ow-dim" style={{ flex: "1 1 220px", minWidth: 0 }}>{def.popis}</span>
                {k.data ? (n.length === 0 ? <Stav ton="ok">v pořádku</Stav> : <Stav ton={vysoka ? "problem" : "pozor"}>{n.length} k prověření</Stav>) : <span className="ow-dim">–</span>}
                {otevrena === id && (
                  <div style={{ flexBasis: "100%" }} onClick={(e) => e.stopPropagation()}>
                    <ul className="pv-seznam">{n.map((x, i) => (
                      <li key={i} style={{ flexWrap: "wrap", paddingLeft: 0 }}>
                        <Stav ton={x.zavaznost === "vysoka" ? "problem" : x.zavaznost === "nizka" ? "klid" : "pozor"}>{x.zavaznost === "vysoka" ? "Vysoká" : x.zavaznost === "stredni" ? "Střední" : "Nízká"}</Stav>
                        {x.serviceId && <OdkazServisu id={x.serviceId} nazvy={nazvy} />}
                        <span style={{ flex: "1 1 240px", minWidth: 0 }}>{sanitizuj(x.popis, 300)}</span>
                        <span className="pv-kod ow-dim" title={x.ids.join("\n")}>{x.objekt} · {x.ids.length} {x.ids.length === 1 ? "záznam" : "záznamů"}</span>
                      </li>
                    ))}</ul>
                  </div>
                )}
              </li>
            );
          })}</ul>
        )}
      </div>
    </>
  );
}

function Zalohy() {
  const gh = useNacteni(() => nactiGithub(false), "zalohy-gh");
  const st = useNacteni(() => volej<ProvozStav>("owner_provoz_stav"), "zalohy-stav");
  const ted = gh.kdy ?? new Date();
  const workflow = (gh.data?.workflow ?? []).filter((w) => w.soubor.startsWith("backup-"));
  return (
    <>
      <p className="ow-hlaska">Zobrazují se jen skutečné výsledky: běhy GitHub workflow záloh (databáze včetně zkoušky obnovy, úložiště) z veřejného API a chyby „zaloha.*“ hlášené do error_logs. Obsah záloh ani jejich velikost Owner nečte.</p>
      <div className="pv-filtry">
        <button type="button" className="ow-btn" onClick={() => { void nactiGithub(true).then(() => gh.obnov()); st.obnov(); }} disabled={gh.nacitam}>Obnovit</button>
        <a className="ow-btn" data-tichy href={`${ODKAZ_GITHUB}/actions`} target="_blank" rel="noreferrer">GitHub Actions</a>
      </div>
      {gh.chyba && <p className="ow-hlaska" data-ton="pozor">GitHub nedostupný: {gh.chyba} – stav záloh nelze doložit.</p>}
      <div className="ow-tabulka-obal">
        <table className="ow-tabulka" data-husta>
          <thead><tr><th>Záloha</th><th>Poslední běh</th><th>Výsledek</th><th data-desktop>Posledních 6 běhů</th></tr></thead>
          <tbody>
            {gh.nacitam && !gh.data ? <tr><td colSpan={4}><Skelet sirka={200} /></td></tr>
              : workflow.length === 0 ? <tr><td colSpan={4} className="ow-dim">Výsledky záloh nejsou dostupné.</td></tr>
              : workflow.map((w) => {
                const b = w.behy[0];
                const ok = b?.zaver === "success";
                return (
                  <tr key={w.soubor}>
                    <td style={{ whiteSpace: "normal" }}><b>{w.nazev}</b> <span className="pv-kod ow-dim">{w.soubor}</span></td>
                    <td>{b ? <a href={b.url} target="_blank" rel="noreferrer"><Cas iso={b.zacatek} ted={ted} /></a> : "–"}</td>
                    <td>{!b ? <Stav ton="pozor">žádný běh</Stav> : b.stav !== "completed" ? <Stav ton="klid">běží</Stav> : <Stav ton={ok ? "ok" : "problem"}>{ok ? "úspěch" : b.zaver ?? "neznámý"}</Stav>}</td>
                    <td data-desktop><span className="pv-behy">{w.behy.map((x, i) => <a key={i} href={x.url} target="_blank" rel="noreferrer" data-z={x.zaver ?? x.stav} title={`${new Date(x.zacatek).toLocaleString("cs-CZ")} · ${x.zaver ?? x.stav}`} />)}</span></td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
      <div className="ow-sec"><h2>Hlášené chyby záloh (30 dní)</h2></div>
      <div className="ow-box">
        {st.nenasazeno ? <Nenasazeno co="owner_provoz_stav" /> : st.chyba ? <p className="ow-hlaska" data-ton="problem">{st.chyba}</p>
          : !st.data ? <div style={{ padding: 14 }}><Skelet sirka={160} /></div>
          : st.data.zalohy30d.length === 0 ? <Prazdno nadpis="Žádná chyba záloh">Absence chyb neznamená, že zálohy fungují – rozhoduje výsledek běhu výše.</Prazdno>
          : <ul className="pv-seznam">{st.data.zalohy30d.map((z) => <li key={z.kod}><span className="pv-kod">{z.kod}</span><Stav ton="problem">{cislo(z.pocet)}×</Stav><Cas iso={z.posledni} ted={ted} /></li>)}</ul>}
      </div>
    </>
  );
}
