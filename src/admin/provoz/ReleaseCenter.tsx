/**
 * Provoz → Verze (Release Center, bod 14).
 * Dostupné verze jen z doložitelných zdrojů (GitHub Releases, version.json webu, package.json
 * ve zdrojích), používané verze z telemetrie (clen_aktivita) a z chyb (error_logs.app_version).
 * Co nejde zjistit = „neevidováno“. Poslední hlášená verze ≠ verze nainstalovaná na všech zařízeních.
 */
import { useEffect, useMemo, useState } from "react";
import { version as verzeZdroju } from "../../../package.json";
import { cislo, datum } from "../format";
import { Prazdno, Skelet, Stav } from "../ui";
import { kontrolaWebu, nactiGithub, ODKAZ_GITHUB, useNacteni, volej, type Vysledek } from "./data";
import { nejnovejsiDesktop, PLATFORMY, porovnejVerze, type GithubData, type KontrolaZive } from "./model";
import { sanitizuj } from "./sanitizace";
import { Cas, Hlava, Nenasazeno, OdkazServisu } from "./prvky";

type Verze = {
  telemetrie: { platforma: string; verze: string; clenu: number; servisu: number; aktivnich7d: number; aktivnich30d: number; posledniDen: string }[] | null;
  telemetrieServisy: { serviceId: string; platforma: string; verze: string | null; posledniDen: string }[] | null;
  chyby: { platforma: string; verze: string; chyb: number; padu: number; servisu: number; uzivatelu: number; prvni: string; posledni: string }[];
  chybyServisy: { serviceId: string; platforma: string; verze: string; posledni: string }[];
};

const NEEVID = <span className="ow-dim" title="Údaj nelze doložit z dostupných zdrojů.">neevidováno</span>;

export function ReleaseCenter({ nazvy }: { nazvy: Map<string, string> }) {
  const v = useNacteni(() => volej<Verze>("owner_verze"), "verze");
  const [gh, setGh] = useState<Vysledek<GithubData> | null>(null);
  const [web, setWeb] = useState<KontrolaZive | null | undefined>(undefined);
  useEffect(() => { void nactiGithub().then(setGh); void kontrolaWebu().then(setWeb); }, []);
  const ted = v.kdy ?? new Date();
  const github = gh && "data" in gh ? gh.data : null;
  const desktop = github ? nejnovejsiDesktop(github.vydani) : null;
  const windows = github?.vydani.find((r) => r.prilohy.some((a) => /\.(msi|exe)$/i.test(a)) && /^(jobi-)?v\d/.test(r.tag)) ?? null;
  const tel = v.data?.telemetrie ?? null;

  // Adopce poslední desktopové verze podle telemetrie (aktivní za 30 dní).
  const adopce = useMemo(() => {
    if (!tel || !desktop) return null;
    const des = tel.filter((t) => t.platforma === "macos" || t.platforma === "windows");
    const celkem = des.reduce((s, t) => s + t.aktivnich30d, 0);
    if (!celkem) return null;
    const nove = des.filter((t) => (porovnejVerze(t.verze, desktop.verze) ?? -1) >= 0).reduce((s, t) => s + t.aktivnich30d, 0);
    return { nove, celkem };
  }, [tel, desktop]);

  // Servisy na zastaralé desktopové verzi: telemetrie, jinak poslední verze z chyb (označeno).
  const zastarale = useMemo(() => {
    if (!desktop || !v.data) return [];
    const zdroj = v.data.telemetrieServisy ?? null;
    const radky = (zdroj ?? v.data.chybyServisy.map((c) => ({ serviceId: c.serviceId, platforma: c.platforma, verze: c.verze, posledniDen: c.posledni })))
      .filter((r) => (r.platforma === "macos" || r.platforma === "windows") && r.verze && (porovnejVerze(r.verze, desktop.verze) ?? 0) < 0);
    return radky.map((r) => ({ ...r, zdroj: zdroj ? "telemetrie" : "chyby" }));
  }, [desktop, v.data]);

  const chybovost = (pl: string, ver: string) => {
    const t = tel?.find((x) => x.platforma === pl && x.verze === ver);
    const c = v.data?.chyby.find((x) => x.platforma === pl && x.verze === ver);
    if (!t || !c || !t.aktivnich30d) return null;
    return c.chyb / t.aktivnich30d;
  };

  return (
    <>
      <Hlava nazev="Verze" popis="Dostupné verze podle platforem, verze skutečně hlášené z aplikací a chybovost podle verze. Co nejde doložit, je „neevidováno“."
        akce={<button type="button" className="ow-btn" onClick={() => { v.obnov(); void nactiGithub(true).then(setGh); }} disabled={v.nacitam}>Obnovit</button>} />
      {v.nenasazeno && <Nenasazeno co="Release Center" />}
      {v.chyba && <p className="ow-hlaska" data-ton="problem">{v.chyba}</p>}

      <div className="ow-sec"><h2>Dostupné verze</h2><span>jen z doložitelných zdrojů</span></div>
      <div className="ow-tabulka-obal">
        <table className="ow-tabulka" data-husta>
          <thead><tr><th>Platforma</th><th>Aktuální dostupná</th><th data-desktop>Vydáno</th><th>Zdroj</th></tr></thead>
          <tbody>
            <tr style={{ cursor: "default" }}><td>Web (appjobi.com/servis)</td><td>{web === undefined ? <Skelet sirka={80} /> : web?.ok ? web.detail : web === null ? NEEVID : <Stav ton="problem">{web.detail}</Stav>}</td><td data-desktop>{web?.ok ? "nasazeno" : "–"}</td><td className="ow-dim">{web === null ? "version.json jde ověřit jen z produkce" : "version.json (build = commit z main)"}</td></tr>
            <tr style={{ cursor: "default" }}><td>macOS</td><td>{!gh ? <Skelet sirka={60} /> : desktop ? <b>{desktop.verze}</b> : NEEVID}</td><td data-desktop>{desktop ? datum(desktop.publikovano) : "–"}</td><td className="ow-dim">GitHub Releases (kanál aktualizací jobi-stable / latest.json)</td></tr>
            <tr style={{ cursor: "default" }}><td>Windows</td><td>{!gh ? <Skelet sirka={60} /> : windows ? <b>{windows.tag}</b> : NEEVID}</td><td data-desktop>{windows ? datum(windows.publikovano) : "–"}</td><td className="ow-dim">{windows ? "GitHub Releases" : "žádné vydání s instalátorem pro Windows"}</td></tr>
            <tr style={{ cursor: "default" }}><td>iOS</td><td>{NEEVID}</td><td data-desktop>–</td><td className="ow-dim">metadata App Store nejsou v repozitáři ani na webu</td></tr>
            <tr style={{ cursor: "default" }}><td>Ve zdrojích (nevydáno)</td><td className="ow-num">{verzeZdroju}</td><td data-desktop>–</td><td className="ow-dim">package.json tohoto buildu Owneru</td></tr>
          </tbody>
        </table>
      </div>
      {gh && "chyba" in gh && <p className="ow-hlaska" style={{ marginTop: 8 }}>GitHub nedostupný: {gh.chyba}</p>}

      <div className="ow-sec"><h2>Používané verze</h2><span>{tel ? "telemetrie: poslední hlášená verze člena" : "telemetrie není nasazená – jen verze z chyb"}</span></div>
      <div className="ow-tabulka-obal">
        <table className="ow-tabulka" data-husta>
          <thead><tr><th>Platforma</th><th>Verze</th><th className="ow-r">Členů</th><th className="ow-r" data-desktop>Servisů</th><th className="ow-r" data-desktop>Aktivní 7 / 30 dní</th><th data-desktop>Naposledy</th><th className="ow-r">Chyb 30 d</th><th className="ow-r" data-desktop>Chyb na aktivního</th></tr></thead>
          <tbody>
            {v.nacitam && !v.data ? <tr><td colSpan={8}><Skelet sirka={240} /></td></tr> : (() => {
              const klice = new Map<string, { pl: string; ver: string }>();
              for (const t of tel ?? []) klice.set(`${t.platforma}|${t.verze}`, { pl: t.platforma, ver: t.verze });
              for (const c of v.data?.chyby ?? []) klice.set(`${c.platforma}|${c.verze}`, { pl: c.platforma, ver: c.verze });
              const seznam = [...klice.values()].sort((a, b) => a.pl.localeCompare(b.pl) || (porovnejVerze(b.ver, a.ver) ?? b.ver.localeCompare(a.ver)));
              if (!seznam.length) return <tr><td colSpan={8}><Prazdno nadpis="Žádná hlášená verze">{tel ? "Telemetrie zatím nic nezapsala." : "Telemetrie není nasazená a chyby za 30 dní neuvádějí verzi."}</Prazdno></td></tr>;
              return seznam.map(({ pl, ver }) => {
                const t = tel?.find((x) => x.platforma === pl && x.verze === ver);
                const c = v.data?.chyby.find((x) => x.platforma === pl && x.verze === ver);
                const ch = chybovost(pl, ver);
                const stara = desktop && (pl === "macos" || pl === "windows") && (porovnejVerze(ver, desktop.verze) ?? 0) < 0;
                return (
                  <tr key={`${pl}|${ver}`} style={{ cursor: "default" }}>
                    <td>{PLATFORMY[pl] ?? pl}</td>
                    <td className="ow-num">{ver || <span className="ow-dim">neuvedena</span>}{stara && <span className="ow-stitek" style={{ marginLeft: 6 }}>zastaralá</span>}</td>
                    <td className="ow-r ow-num">{t ? cislo(t.clenu) : tel ? "0" : NEEVID}</td>
                    <td className="ow-r ow-num" data-desktop>{t ? cislo(t.servisu) : c ? <span title="servisů v chybách">{c.servisu}*</span> : "–"}</td>
                    <td className="ow-r ow-num" data-desktop>{t ? `${t.aktivnich7d} / ${t.aktivnich30d}` : NEEVID}</td>
                    <td data-desktop>{t ? t.posledniDen.split("-").reverse().join(". ") : c ? <Cas iso={c.posledni} ted={ted} /> : "–"}</td>
                    <td className="ow-r ow-num">{c ? <>{cislo(c.chyb)}{c.padu ? <span style={{ color: "var(--ow-bad)" }}> · {c.padu} pádů</span> : null}</> : <span className="ow-dim">0</span>}</td>
                    <td className="ow-r ow-num" data-desktop>{ch === null ? NEEVID : ch.toLocaleString("cs-CZ", { maximumFractionDigits: 2 })}</td>
                  </tr>
                );
              });
            })()}
          </tbody>
        </table>
      </div>
      <p className="ow-dim" style={{ marginTop: 6 }}>* počet servisů, které z dané verze hlásily chybu (ne počet servisů na verzi).</p>

      <div className="pv-mriz" style={{ marginTop: 16 }}>
        <section className="ow-box">
          <div className="ow-box-hlava">Adopce poslední verze desktopu</div>
          <dl className="ow-fakta">
            <div><dt>Na {desktop?.verze ?? "poslední verzi"} a novější</dt><dd>{adopce ? `${Math.round((adopce.nove / adopce.celkem) * 100)} % (${adopce.nove} z ${adopce.celkem} aktivních)` : NEEVID}</dd></div>
            <div><dt>Vývoj adopce v čase</dt><dd>{NEEVID}</dd></div>
          </dl>
          <p className="ow-dim" style={{ margin: "0 14px 12px" }}>Telemetrie drží jen poslední stav člena (žádnou historii), proto vývoj v čase nejde doložit.</p>
        </section>
        <section className="ow-box">
          <div className="ow-box-hlava">Servisy na zastaralé verzi desktopu <span>{zastarale.length}</span></div>
          {!desktop ? <Prazdno nadpis="Nelze určit">Poslední vydaná verze není známá.</Prazdno>
            : zastarale.length === 0 ? <Prazdno nadpis="Žádné doložené">{tel ? "Podle telemetrie všichni hlásí aktuální verzi." : "Bez telemetrie jen podle verzí v chybách."}</Prazdno>
            : <ul className="pv-seznam">{zastarale.slice(0, 30).map((z) => <li key={`${z.serviceId}|${z.platforma}`}><OdkazServisu id={z.serviceId} nazvy={nazvy} /><span className="ow-dim">{PLATFORMY[z.platforma]} {z.verze}{z.zdroj === "chyby" ? " (z chyb)" : ""}</span><span className="ow-dim ow-num">{String(z.posledniDen).slice(0, 10)}</span></li>)}</ul>}
        </section>
      </div>

      <div className="ow-sec"><h2>Changelog</h2><span>poslední vydání z GitHubu</span><a href={`${ODKAZ_GITHUB}/releases`} target="_blank" rel="noreferrer noopener">Všechna vydání</a></div>
      <div className="ow-box">
        {!github ? <Prazdno nadpis={gh ? "Nedostupné" : "Načítám…"} />
          : <ul className="pv-seznam">{github.vydani.filter((r) => /^v\d/.test(r.tag)).slice(0, 5).map((r) => (
            <li key={r.tag} style={{ display: "block" }}>
              <details><summary style={{ cursor: "pointer" }}><b>{r.tag}</b> <span className="ow-dim">{datum(r.publikovano)}</span></summary>
                <pre className="pv-pre" style={{ marginTop: 6 }}>{sanitizuj(r.popis, 2000) || "Bez poznámek."}</pre>
              </details>
            </li>
          ))}</ul>}
      </div>
      <details className="ow-definice">
        <summary>Odkud čísla jsou</summary>
        <ul>
          <li><b>Dostupná verze</b>: macOS z GitHub Releases (tagy jobi-vX.Y.Z / vX.Y.Z s balíčkem aktualizace), web z version.json produkce. Windows a iOS zatím nemají doložitelné vydání → neevidováno.</li>
          <li><b>Používané verze</b>: telemetrie (clen_aktivita) ukládá poslední verzi a platformu, se kterou člen aplikaci otevřel – není to důkaz, že tutéž verzi mají všechna jeho zařízení. Bez nasazené telemetrie se ukazují jen verze z hlášených chyb.</li>
          <li><b>Chyb na aktivního</b> = chyby za 30 dní / členové aktivní za 30 dní na téže verzi (jen s telemetrií). Testovací chyby se nepočítají.</li>
          <li><b>Zastaralá</b> = nižší než poslední vydaná verze desktopu.</li>
        </ul>
      </details>
    </>
  );
}
