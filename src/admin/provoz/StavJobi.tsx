/** Provoz → Stav Jobi (bod 11): ověřený / poslední známý / nedostupný stav částí systému. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Prazdno, Skelet, Stav } from "../ui";
import { kontrolaEdge, kontrolaWebu, nactiGithub, ODKAZ_GITHUB, volej, type Vysledek } from "./data";
import { sestavStavJobi, stariText, type GithubData, type KontrolaZive, type ProvozStav, type StavCasti } from "./model";
import { Cas, Hlava, StitekJistoty } from "./prvky";

type Nacteno = { provoz: Vysledek<ProvozStav>; github: Vysledek<GithubData>; web: KontrolaZive | null; edge: KontrolaZive; kdy: Date };
const POPIS_TONU: Record<string, string> = { ok: "V pořádku", pozor: "Pozor", problem: "Problém", nezname: "Neznámý", klid: "–" };

export function StavJobi() {
  const [n, setN] = useState<Nacteno | null>(null);
  const [nacitam, setNacitam] = useState(true);
  const [auto, setAuto] = useState(false);

  const nacti = useCallback((vynutitGithub = false) => Promise.all([volej<ProvozStav>("owner_provoz_stav"), nactiGithub(vynutitGithub), kontrolaWebu(), kontrolaEdge()])
    .then(([provoz, github, web, edge]) => { setN({ provoz, github, web, edge, kdy: new Date() }); setNacitam(false); }), []);
  useEffect(() => { void nacti(); }, [nacti]);
  const obnov = useCallback((vynutitGithub = false) => { setNacitam(true); void nacti(vynutitGithub); }, [nacti]);

  // Volitelné obnovení nejdřív po 60 s a jen při viditelné kartě (žádný agresivní polling).
  useEffect(() => {
    if (!auto) return;
    const id = window.setInterval(() => { if (document.visibilityState === "visible") obnov(); }, 60_000);
    return () => window.clearInterval(id);
  }, [auto, obnov]);

  const ted = n?.kdy ?? new Date();
  const provoz = n && "data" in n.provoz ? n.provoz.data : null;
  const github = n && "data" in n.github ? n.github.data : null;
  const casti = useMemo<StavCasti[]>(() => (n ? sestavStavJobi({ ted: n.kdy, provoz, provozChyba: n && "chyba" in n.provoz ? n.provoz.chyba : n && "nenasazeno" in n.provoz ? "migrace provozního centra není na serveru" : null, github, web: n.web, edge: n.edge }) : []), [n, provoz, github]);
  const pocty = casti.reduce<Record<string, number>>((a, c) => ({ ...a, [c.ton]: (a[c.ton] ?? 0) + 1 }), {});
  const celkem = pocty.problem ? "problem" : pocty.pozor ? "pozor" : pocty.nezname ? "nezname" : "ok";

  return (
    <>
      <Hlava nazev="Stav Jobi" popis="Co je ověřené teď, co je poslední známý stav z evidence a kde data chybí. Absence hlášené chyby neznamená, že služba funguje."
        akce={<button type="button" className="ow-btn" onClick={() => obnov(true)} disabled={nacitam}>{nacitam ? "Kontroluji…" : "Zkontrolovat znovu"}</button>} />
      <div className="pv-souhrn" data-ton={celkem} role="status">
        {n ? <>
          <b>{celkem === "ok" ? "Vše doložené je v pořádku" : celkem === "problem" ? "Některá část má problém" : celkem === "pozor" ? "Některá část potřebuje pozornost" : "Část stavu nelze doložit"}</b>
          <span className="ow-dim">{["ok", "pozor", "problem", "nezname"].filter((t) => pocty[t]).map((t) => `${POPIS_TONU[t]} ${pocty[t]}`).join(" · ")}</span>
          <span className="ow-dim ow-num">Poslední kontrola {n.kdy.toLocaleTimeString("cs-CZ")}</span>
        </> : <Skelet sirka={260} />}
        <label className="ow-check" title="Nejdřív po 60 s a jen když je karta prohlížeče vidět."><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Obnovovat každou minutu</label>
      </div>
      {n && "nenasazeno" in n.provoz && <p className="ow-hlaska" data-ton="pozor" style={{ marginBottom: 12 }}>Funkce owner_provoz_stav na serveru zatím není (migrace 20261223100000) – databázové části jsou „nedostupné“.</p>}
      {n && "chyba" in n.github && <p className="ow-hlaska" style={{ marginBottom: 12 }}>GitHub (hlídače a zálohy) nedostupný: {n.github.chyba}</p>}

      <div className="pv-casti">
        {!n ? Array.from({ length: 6 }, (_, i) => <div key={i} className="pv-cast"><Skelet sirka={180} /><Skelet sirka={240} /></div>)
          : casti.map((c) => (
            <section key={c.id} className="pv-cast" data-ton={c.ton} aria-label={c.nazev}>
              <div className="pv-cast-hlava"><b>{c.nazev}</b><Stav ton={c.ton === "nezname" ? "klid" : c.ton}>{POPIS_TONU[c.ton]}</Stav></div>
              <div className="pv-meta"><StitekJistoty j={c.jistota} />{c.cas && <span>k {new Date(c.cas).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })} ({stariText(c.cas, ted)})</span>}</div>
              <p>{c.shrnuti}</p>
              {c.podrobnosti.length > 0 && <ul>{c.podrobnosti.map((p, i) => <li key={i}>{p}</li>)}</ul>}
              <small>Zdroj: {c.zdroj}</small>
            </section>
          ))}
      </div>

      <div className="ow-sec"><h2>Naplánované úlohy</h2><span>pg_cron · posledních 24 h</span></div>
      <div className="ow-tabulka-obal">
        <table className="ow-tabulka" data-husta>
          <thead><tr><th>Úloha</th><th data-desktop>Plán</th><th>Poslední běh</th><th>Výsledek</th><th data-desktop>Poslední úspěch</th><th className="ow-r">Selhání 24 h</th></tr></thead>
          <tbody>
            {!provoz ? <tr><td colSpan={6}>{nacitam ? <Skelet sirka={200} /> : <span className="ow-dim">Nedostupné.</span>}</td></tr>
              : !provoz.cron ? <tr><td colSpan={6}><span className="ow-dim">pg_cron v této databázi není – běhy úloh nejsou k dispozici.</span></td></tr>
              : provoz.cron.map((c) => (
                <tr key={c.uloha} style={{ cursor: "default" }}>
                  <td className="pv-kod">{c.uloha}{!c.aktivni && <span className="ow-stitek" style={{ marginLeft: 6 }}>vypnutá</span>}</td>
                  <td data-desktop className="ow-mono">{c.plan}</td>
                  <td><Cas iso={c.posledniBeh} ted={ted} /></td>
                  <td>{c.posledniStav ? <Stav ton={c.posledniStav === "succeeded" ? "ok" : c.posledniStav === "failed" ? "problem" : "klid"}>{c.posledniStav === "succeeded" ? "OK" : c.posledniStav === "failed" ? "Selhala" : c.posledniStav}</Stav> : <span className="ow-dim">neběžela</span>}</td>
                  <td data-desktop><Cas iso={c.posledniUspech} ted={ted} /></td>
                  <td className="ow-r ow-num">{c.selhani24h ? <b style={{ color: "var(--ow-bad)" }}>{c.selhani24h}</b> : <span className="ow-dim">0</span>} <span className="ow-dim">/ {c.behu24h}</span></td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      <div className="ow-sec"><h2>Externí kontroly a zálohy</h2><span>GitHub Actions, posledních 6 běhů</span><a href={`${ODKAZ_GITHUB}/actions`} target="_blank" rel="noreferrer noopener">Otevřít GitHub Actions</a></div>
      <div className="ow-box">
        {!github ? <Prazdno nadpis={nacitam ? "Načítám…" : "Nedostupné"}>{n && "chyba" in n.github ? n.github.chyba : null}</Prazdno>
          : <ul className="pv-seznam">{github.workflow.map((w) => {
            const posl = w.behy.find((b) => b.stav === "completed");
            return (
              <li key={w.soubor}>
                <span style={{ minWidth: 0 }}><b style={{ fontWeight: 550 }}>{w.nazev}</b> <span className="ow-dim ow-mono">{w.soubor}</span></span>
                <span className="pv-behy" aria-label={`Běhy: ${w.behy.map((b) => b.zaver ?? b.stav).join(", ")}`}>{w.behy.slice().reverse().map((b, i) => <a key={i} href={b.url} target="_blank" rel="noreferrer noopener" data-z={b.zaver ?? b.stav} title={`${new Date(b.zacatek).toLocaleString("cs-CZ")} · ${b.zaver ?? b.stav}`} />)}</span>
                <span className="ow-dim ow-num">{posl ? `${posl.zaver === "success" ? "OK" : posl.zaver} ${stariText(posl.zacatek, ted)}` : "bez běhu"}</span>
              </li>
            );
          })}</ul>}
      </div>

      <div className="ow-sec"><h2>Upozornění hlídače</h2><span>odeslané e-maily za 30 dní (alert_events)</span></div>
      <div className="ow-box">
        {!provoz ? <Prazdno nadpis="Nedostupné" />
          : provoz.upozorneni.length === 0 ? <Prazdno nadpis="Za 30 dní žádné upozornění neodešlo">Hlídač alerts-check běží každou hodinu; tichý hlídač ale sám o sobě není důkaz funkčnosti.</Prazdno>
          : <ul className="pv-seznam">{provoz.upozorneni.map((u) => <li key={u.druh}><span className="pv-kod">{u.druh}</span><span className="ow-dim">{u.pocet}×</span><Cas iso={u.posledni} ted={ted} /></li>)}</ul>}
      </div>
      <details className="ow-definice">
        <summary>Jak se stav určuje</summary>
        <ul>
          <li><b>Ověřeno teď</b>: Owner právě teď zavolal databázi (owner_provoz_stav), kontrolní edge funkci (error-logs-list) a – v produkci – version.json webu.</li>
          <li><b>Poslední známý stav</b>: údaj z evidence s časem – běh hlídače dostupnosti (každých 10 min) a syntetického hlídače (15 min) na GitHubu, běhy pg_cron, poslední SMS, akce v portálu, telemetrie, chyby. Starší údaj se označí.</li>
          <li><b>Data nedostupná</b>: zdroj chybí (např. telemetrie není nasazená, pg_cron v databázi není, GitHub neodpověděl). Nikdy se nezobrazí jako „v pořádku“.</li>
          <li>Desktop a iOS nemají živou kontrolu – jejich stav je jen poslední doložená aktivita a chyby. Bez nich je stav „neznámý“, ne „v pořádku“.</li>
          <li>Žádná placená monitorovací služba ani nová infrastruktura; GitHub se čte přes veřejné API bez tokenu (mezipaměť 5 min, limit 60 dotazů za hodinu).</li>
          <li>Obrazovka se sama neobnovuje, pokud nezapnete obnovování (nejdřív po 60 s a jen při viditelné kartě).</li>
        </ul>
      </details>
    </>
  );
}
