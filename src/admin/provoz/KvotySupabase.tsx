/**
 * Provoz → Spotřeba: Supabase vůči kvótám tarifu Pro (spend cap).
 * Data owner_supabase_kvoty(); logika a projekce v kvoty.ts.
 */
import { useMemo } from "react";
import { Skelet, Stav } from "../ui";
import { ODKAZ_GITHUB, volej, useNacteni } from "./data";
import { hodnotaKvoty, sluzbyZMereni, stavMereni, vyhodnotKvoty, type KvotyData } from "./kvoty";
import { Cas } from "./prvky";

const procenta = (x: number | null) => (x === null ? "–" : `${Math.round(x * 100)} %`);
const den = (iso: string) => new Date(iso).toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric" });

export function KvotySupabase() {
  const d = useNacteni(() => volej<KvotyData>("owner_supabase_kvoty"), "supabase-kvoty");
  const radky = useMemo(() => (d.data ? vyhodnotKvoty(d.data) : []), [d.data]);
  const mereni = d.data ? stavMereni(d.data) : null;
  const ostatni = d.data ? sluzbyZMereni(d.data) : null;
  const ted = d.data ? new Date(d.data.ted) : new Date();
  const nad = radky.filter((r) => r.ton === "pozor" || r.ton === "problem");
  const souhrn = radky.some((r) => r.ton === "problem") ? "problem" : nad.length ? "pozor" : mereni?.stare ? "nezname" : "ok";

  return (
    <>
      <div className="ow-sec">
        <h2>Supabase vůči kvótám tarifu Pro</h2>
        <span>{d.data ? `cyklus ${den(d.data.cyklusOd)} – ${den(d.data.cyklusDo)} · projekce do konce cyklu` : "fakturační cyklus 18.–18."}</span>
        <a href="https://supabase.com/dashboard/org/_/usage" target="_blank" rel="noreferrer noopener">Usage v dashboardu</a>
        <a href={`${ODKAZ_GITHUB}/actions/workflows/supabase-kvoty.yml`} target="_blank" rel="noreferrer noopener">Měření v GitHub Actions</a>
      </div>
      {d.nenasazeno && <p className="ow-hlaska" data-ton="pozor">owner_supabase_kvoty: migrace 20270102090000 zatím není na serveru – kvóty Supabase se nehlídají.</p>}
      {d.chyba && <p className="ow-hlaska" data-ton="problem">{d.chyba}</p>}
      {d.data && (
        <div className="pv-souhrn" data-ton={souhrn} role="status">
          <b>{souhrn === "problem" ? "Projekce překračuje kvótu – hrozí spend cap" : souhrn === "pozor" ? `Nad 80 % kvóty míří: ${nad.map((r) => r.nazev).join(", ")}` : souhrn === "nezname" ? "Chybí čerstvé měření z Management API" : "Všechny změřené metriky jsou pod 80 % kvóty"}</b>
          <span className="ow-dim">
            {mereni?.posledniApi ? <>Poslední měření API <Cas iso={mereni.posledniApi.mereno} ted={ted} /></> : "Management API zatím neměřilo – metriky z databáze jsou živé, ostatní chybí."}
            {mereni?.posledni?.chyba ? ` · poslední běh: ${mereni.posledni.chyba}` : ""}
          </span>
        </div>
      )}
      <div className="ow-tabulka-obal">
        <table className="ow-tabulka" data-husta>
          <thead><tr><th>Metrika</th><th className="ow-r">Teď</th><th className="ow-r" data-desktop>Kvóta</th><th>Využito</th><th className="ow-r">Projekce</th><th data-desktop>Zdroj</th></tr></thead>
          <tbody>
            {d.nacitam && !d.data ? <tr><td colSpan={6}><Skelet sirka={260} /></td></tr>
              : radky.map((r) => (
                <tr key={r.klic} style={{ cursor: "default" }}>
                  <td style={{ whiteSpace: "normal" }}>{r.nazev}{r.poznamka && <div className="ow-dim" style={{ fontSize: 11 }}>{r.poznamka}</div>}</td>
                  <td className="ow-r ow-num">{hodnotaKvoty(r.jednotka, r.hodnota)}</td>
                  <td className="ow-r ow-num ow-dim" data-desktop>{hodnotaKvoty(r.jednotka, r.kvota)}</td>
                  <td>
                    {r.podil === null ? <span className="ow-dim">–</span> : (
                      <span className="pv-meter" data-ton={r.ton === "pozor" || r.ton === "problem" ? r.ton : undefined} title={`${hodnotaKvoty(r.jednotka, r.hodnota)} z ${hodnotaKvoty(r.jednotka, r.kvota)}`}>
                        <span><i style={{ width: `${Math.min(100, r.podil * 100)}%` }} /></span><small className="ow-num">{procenta(r.podil)}</small>
                      </span>
                    )}
                  </td>
                  <td className="ow-r ow-num">
                    {r.projekce === null ? <span className="ow-dim">–</span> : r.ton === "pozor" || r.ton === "problem" ? <Stav ton={r.ton}>{procenta(r.podilProjekce)}</Stav> : <span title={hodnotaKvoty(r.jednotka, r.projekce)}>{procenta(r.podilProjekce)}</span>}
                  </td>
                  <td data-desktop className="ow-dim">{r.zdroj === "api" ? <>API, <Cas iso={r.mereno} ted={ted} /></> : r.zdroj === "databaze" ? "databáze, živě" : "nedostupné"}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <div className="ow-sec"><h2>Ostatní služby</h2><span>{ostatni?.mereno ? <>certifikáty, doména, termíny, GitHub, Cloudflare Pages · <Cas iso={ostatni.mereno} ted={ted} /></> : "zatím neměřeno"}</span></div>
      <div className="ow-box">
        {!ostatni?.sluzby.length ? <p className="ow-dim" style={{ margin: 0 }}>{d.nacitam && !d.data ? "Načítám…" : "Denní workflow zatím nic nezměřilo."}</p>
          : <ul className="pv-seznam">{ostatni.sluzby.map((s) => (
            <li key={s.klic} style={{ flexWrap: "wrap" }}>
              <Stav ton={s.stav === "nezname" ? "klid" : s.stav}>{s.stav === "ok" ? "OK" : s.stav === "pozor" ? "Pozor" : s.stav === "problem" ? "Problém" : "?"}</Stav>
              <b style={{ fontWeight: 550 }}>{s.nazev}</b>
              <span className="ow-num">{s.hodnota}</span>
              {s.detail && <span className="ow-dim" style={{ minWidth: 0, flex: "1 1 240px", fontSize: 12 }}>{s.detail}</span>}
            </li>
          ))}</ul>}
      </div>
      <p className="ow-dim" style={{ fontSize: 12, margin: "6px 2px 16px" }}>
        Volání edge funkcí z logů projektu přes Management API /v1 jednou denně (workflow supabase-kvoty.yml, scoped token jen pro čtení v GitHub secrets); velikost DB, úložiště a odhad MAU živě z databáze.
        Egress, realtime a log ingestion vrací jen dashboard → Usage (scoped token je nečte) – proto „nezjištěno“.
        Projekce: kumulativní metriky úměrně uplynulé části cyklu, velikosti a špička spojení podle současného stavu. Nad 80 % projekce zapíše měření kvota.* do error_logs a hlídač pošle e-mail.
      </p>
    </>
  );
}
