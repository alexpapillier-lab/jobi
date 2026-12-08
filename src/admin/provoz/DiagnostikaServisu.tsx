/**
 * Diagnostické centrum servisu (bod 13).
 *
 * API pro vložení do detailu servisu (proud B / hlavní session):
 *
 *   import { DiagnostikaServisu } from "../provoz/DiagnostikaServisu";
 *   <DiagnostikaServisu serviceId={id} />
 *
 * Komponenta si data načte sama (RPC owner_diagnostika_servisu a owner_chyby_skupiny
 * za 30 dní), nepotřebuje AdminData. Volitelně
 * `kompaktni` (bez nadpisu, pro záložku detailu).
 * Tlačítko „Vytvořit diagnostický report“ otevře náhled Markdownu; kopírovat nebo
 * stáhnout lze až z náhledu. Nic se neodesílá žádné externí službě.
 */
import { useMemo, useState } from "react";
import "./provoz.css";
import { cislo } from "../format";
import { Prazdno, Skelet, Stav } from "../ui";
import { sestavHash } from "../smerovani";
import { useNacteni, volej, stahni } from "./data";
import { PLATFORMY, POPIS_ZAVAZNOSTI, seradSkupiny, TON_ZAVAZNOSTI, zobrazenyStav, type SkupinaChyb } from "./model";
import { sestavReport, type DiagnostikaData } from "./report";
import { sanitizuj } from "./sanitizace";
import { Cas, Dialog, Nenasazeno } from "./prvky";

const MB = 1024 ** 2;

export function DiagnostikaServisu({ serviceId, kompaktni }: { serviceId: string; kompaktni?: boolean }) {
  const d = useNacteni(() => volej<DiagnostikaData>("owner_diagnostika_servisu", { p_service_id: serviceId }), serviceId);
  const ch = useNacteni(() => volej<SkupinaChyb[]>("owner_chyby_skupiny", { p_od: new Date(Date.now() - 30 * 86_400_000).toISOString(), p_do: new Date().toISOString(), p_service_id: serviceId }), serviceId);
  const [report, setReport] = useState(false);
  const ted = d.kdy ?? new Date();
  const chyby = useMemo(() => (ch.data ?? []).slice().sort(seradSkupiny), [ch.data]);
  const souvisejici = chyby.filter((c) => c.servisuVubec > 1);
  const x = d.data;

  if (d.nenasazeno) return <Nenasazeno co="Diagnostika servisu" />;
  if (d.chyba) return <div className="ow-box"><Prazdno nadpis="Diagnostiku se nepodařilo načíst">{d.chyba}</Prazdno></div>;
  if (!x) return <div className="ow-box" style={{ padding: 16 }}><Skelet sirka={240} /><br /><Skelet sirka={320} /></div>;

  const platne = x.moduly.filter((m) => m.platny);
  const smsKvota = x.moduly.find((m) => m.modul === "sms" && m.platny)?.kvota ?? null;
  const clenLimit = x.moduly.find((m) => m.modul === "members" && m.platny)?.kvota ?? null;
  const pobLimit = x.moduly.find((m) => m.modul === "branches" && m.platny)?.kvota ?? null;

  return (
    <div style={{ display: "grid", gap: 14 }}>
      {!kompaktni && (
        <div className="ow-head" style={{ marginBottom: 0 }}>
          <div><h1 style={{ fontSize: 18 }}>{x.servis.nazev}</h1><p>Technický stav servisu pro podporu · k {ted.toLocaleTimeString("cs-CZ")}</p></div>
          <div className="ow-head-akce">
            <a className="ow-btn" href={sestavHash({ sekce: "servisy", servis: serviceId })}>Detail servisu</a>
            <button type="button" className="ow-btn" onClick={() => { d.obnov(); ch.obnov(); }} disabled={d.nacitam}>Obnovit</button>
            <button type="button" className="ow-btn" data-hlavni onClick={() => setReport(true)} disabled={ch.nacitam}>Vytvořit diagnostický report</button>
          </div>
        </div>
      )}
      {kompaktni && <div className="pv-akce"><button type="button" className="ow-btn" data-hlavni onClick={() => setReport(true)} disabled={ch.nacitam}>Vytvořit diagnostický report</button><button type="button" className="ow-btn" onClick={() => { d.obnov(); ch.obnov(); }} disabled={d.nacitam}>Obnovit</button></div>}

      <div className="pv-mriz">
        <section className="ow-box">
          <div className="ow-box-hlava">Platformy a verze</div>
          <dl className="ow-fakta">
            {x.telemetrie === null && <div><dt>Telemetrie</dt><dd className="ow-dim">neevidováno (není nasazená)</dd></div>}
            {x.telemetrie?.length === 0 && <div><dt>Telemetrie</dt><dd className="ow-dim">žádný záznam</dd></div>}
            {x.telemetrie?.map((t, i) => <div key={i}><dt>{PLATFORMY[t.platforma] ?? t.platforma} {t.verze ?? "?"}</dt><dd>{t.clenu} členů · {t.posledniDen.split("-").reverse().join(". ")}</dd></div>)}
            {x.chybyVerze.map((c, i) => <div key={`c${i}`}><dt>Z chyb: {PLATFORMY[c.platforma] ?? c.platforma} {c.verze ?? "?"}</dt><dd><Cas iso={c.posledni} ted={ted} /></dd></div>)}
            {x.telemetrie !== null && !x.telemetrie.length && !x.chybyVerze.length && <div><dt>Verze</dt><dd className="ow-dim">neevidováno</dd></div>}
          </dl>
        </section>
        <section className="ow-box">
          <div className="ow-box-hlava">Aktivita</div>
          <dl className="ow-fakta">
            <div><dt>Servis</dt><dd>{x.servis.aktivni ? <Stav ton="ok">Aktivní</Stav> : <Stav ton="problem">Deaktivovaný</Stav>}</dd></div>
            <div><dt>Poslední zakázka</dt><dd><Cas iso={x.aktivita.posledniZakazka} ted={ted} /> · {cislo(x.aktivita.zakazek30d)} za 30 dní</dd></div>
            <div><dt>Zákaznický portál</dt><dd>{x.aktivita.posledniPortal ? <Cas iso={x.aktivita.posledniPortal} ted={ted} /> : <span className="ow-dim">bez akcí</span>}</dd></div>
            <div><dt>API za 7 dní</dt><dd>{cislo(x.aktivita.api7d)}</dd></div>
            <div><dt>Poslední SMS</dt><dd><Cas iso={x.sms.posledniOdchozi} ted={ted} /></dd></div>
          </dl>
        </section>
        <section className="ow-box">
          <div className="ow-box-hlava">Limity a využití</div>
          <dl className="ow-fakta">
            <div><dt>Tarif</dt><dd>{x.predplatne?.tarif ?? <span className="ow-dim">neevidováno</span>}{x.predplatne?.rezim && x.predplatne.rezim !== "standard" ? ` · ${x.predplatne.rezim}` : ""}</dd></div>
            <div><dt>Členové</dt><dd>{x.clenove.celkem}{clenLimit !== null ? ` / ${clenLimit}` : ""}{x.clenove.pozastaveno ? ` · ${x.clenove.pozastaveno} pozast.` : ""}</dd></div>
            <div><dt>Pobočky</dt><dd>{x.pobocek}{pobLimit !== null ? ` / ${pobLimit}` : ""}</dd></div>
            <div><dt>SMS tento měsíc</dt><dd>{cislo(x.sms.segmentuMesic)}{smsKvota !== null ? ` / ${cislo(smsKvota)}` : ""} segmentů{x.sms.nedoruceno30d ? ` · ${x.sms.nedoruceno30d} nedoručeno (30 d)` : ""}</dd></div>
            <div><dt>Úložiště</dt><dd>{x.aktivita.uloziste === null ? <span className="ow-dim">neměřeno</span> : `${(x.aktivita.uloziste / MB).toLocaleString("cs-CZ", { maximumFractionDigits: 1 })} MB`}</dd></div>
          </dl>
        </section>
        <section className="ow-box">
          <div className="ow-box-hlava">Moduly a integrace <span>{platne.length} platných</span></div>
          <dl className="ow-fakta">
            {x.moduly.length === 0 && <div><dt>Moduly</dt><dd className="ow-dim">žádné nároky</dd></div>}
            {x.moduly.map((m) => <div key={m.modul}><dt>{m.modul}</dt><dd>{m.platny ? <Stav ton="ok">platný</Stav> : m.aktivni ? <Stav ton="pozor">prošlý</Stav> : <Stav ton="klid">vypnutý</Stav>}{m.platnyDo ? <span className="ow-dim"> do {new Date(m.platnyDo).toLocaleDateString("cs-CZ")}</span> : null}</dd></div>)}
            {x.integrace.map((i) => <div key={i.poskytovatel}><dt>{i.poskytovatel}</dt><dd>{!i.aktivni ? <Stav ton="klid">vypnutá</Stav> : !i.nastaveno ? <Stav ton="problem">bez konfigurace</Stav> : i.chyba ? <Stav ton="problem">poslední pokus chybou</Stav> : <Stav ton="ok">v pořádku</Stav>}</dd></div>)}
            {x.servis.webhook && <div><dt>Webhook objednávek</dt><dd>{(x.servis.webhook.stav ?? 0) >= 400 ? <Stav ton="problem">HTTP {x.servis.webhook.stav}</Stav> : <Stav ton="ok">HTTP {x.servis.webhook.stav ?? "–"}</Stav>}</dd></div>}
          </dl>
        </section>
      </div>

      <section className="ow-box">
        <div className="ow-box-hlava">Relevantní chyby <span>30 dní · {chyby.length} skupin</span><a className="ow-odkaz" href={sestavHash({ sekce: "provoz", cast: "chyby", parametry: { s: serviceId, o: "30", p: "vse" } })}>Centrum chyb</a></div>
        {ch.nacitam && !ch.data ? <div style={{ padding: 14 }}><Skelet sirka={240} /></div>
          : chyby.length === 0 ? <Prazdno nadpis="Za 30 dní žádná hlášená chyba">Absence chyb neznamená, že vše funguje.</Prazdno>
          : <ul className="pv-seznam">{chyby.slice(0, 8).map((c) => (
            <li key={c.otisk}>
              <Stav ton={TON_ZAVAZNOSTI[c.zavaznost]}>{POPIS_ZAVAZNOSTI[c.zavaznost]}</Stav>
              <span style={{ minWidth: 0, flex: 1 }}><a className="pv-kod" href={sestavHash({ sekce: "provoz", cast: "chyby", parametry: { s: serviceId, o: "30", p: "vse", otisk: c.otisk } })}>{c.kod}</a> <span className="ow-dim">{c.pocet}× · {zobrazenyStav(c).text}</span><div className="pv-ukazka">{sanitizuj(c.ukazka, 140)}</div></span>
              <Cas iso={c.posledni} ted={ted} />
            </li>
          ))}</ul>}
      </section>

      <div className="pv-mriz">
        <section className="ow-box">
          <div className="ow-box-hlava">Související problémy jiných servisů</div>
          {souvisejici.length === 0 ? <Prazdno nadpis="Žádné">Chyby tohoto servisu se jinde neobjevují.</Prazdno>
            : <ul className="pv-seznam">{souvisejici.slice(0, 6).map((c) => <li key={c.otisk}><span className="pv-kod">{c.kod}</span><span className="ow-dim">i v {c.servisuVubec - 1} dalších servisech</span><a className="ow-odkaz" href={sestavHash({ sekce: "provoz", cast: "chyby", parametry: { o: "30", p: "vse", otisk: c.otisk } })}>všechny</a></li>)}</ul>}
        </section>
        <section className="ow-box">
          <div className="ow-box-hlava">Incidenty</div>
          {x.incidenty.length === 0 ? <Prazdno nadpis="Žádné evidované" />
            : <ul className="pv-seznam">{x.incidenty.slice(0, 6).map((i) => <li key={i.id}><Stav ton={i.stav === "vyresen" || i.stav === "uzavren" ? "klid" : "problem"}>{i.nazev}</Stav><span className="ow-dim">{i.stav}</span><a className="ow-odkaz" href={sestavHash({ sekce: "provoz", cast: "incidenty", parametry: { i: i.id } })}><Cas iso={i.zacatek} ted={ted} /></a></li>)}</ul>}
        </section>
        <section className="ow-box">
          <div className="ow-box-hlava">Nedávné administrativní změny <span>90 dní</span></div>
          {x.zmeny.length === 0 ? <Prazdno nadpis="Žádné" />
            : <ul className="pv-seznam">{x.zmeny.slice(0, 8).map((z, i) => <li key={i}><span>{z.zdroj}</span><span className="ow-dim">{z.akce}</span><Cas iso={z.kdy} ted={ted} /></li>)}</ul>}
        </section>
      </div>

      {report && <NahledReportu data={x} chyby={chyby} zavri={() => setReport(false)} />}
    </div>
  );
}

function NahledReportu({ data, chyby, zavri }: { data: DiagnostikaData; chyby: SkupinaChyb[]; zavri: () => void }) {
  const [poznamka, setPoznamka] = useState("");
  const [zkopirovano, setZkopirovano] = useState<boolean | null>(null);
  const vysledek = useMemo(() => {
    try { return { text: sestavReport(data, chyby, poznamka) }; } catch (e) { return { chyba: e instanceof Error ? e.message : String(e) }; }
  }, [data, chyby, poznamka]);
  const text = "text" in vysledek ? vysledek.text : null;
  return (
    <Dialog nazev="Diagnostický report" zavri={zavri} siroky pata={<>
      <span className="ow-dim" style={{ marginRight: "auto" }}>{zkopirovano === true ? "Zkopírováno do schránky." : zkopirovano === false ? "Schránka nedostupná – použijte Stáhnout." : "Nic se neodesílá – jen kopie nebo soubor."}</span>
      <button type="button" className="ow-btn" disabled={!text} onClick={() => text && stahni(`jobi-diagnostika-${data.servis.id.slice(0, 8)}.md`, text, "text/markdown;charset=utf-8")}>Stáhnout .md</button>
      <button type="button" className="ow-btn" data-hlavni disabled={!text} onClick={() => { if (text) navigator.clipboard.writeText(text).then(() => setZkopirovano(true), () => setZkopirovano(false)); }}>Kopírovat</button>
    </>}>
      <p className="ow-hlaska">Report je pro vývojářského AI agenta: technické údaje bez tokenů, klíčů, hesel, telefonů, e-mailů, obsahu zakázek a textů zpráv. Před kopírováním si ho prohlédněte.</p>
      <label className="ow-pole"><span>Popis potíže (nepovinné, také se vyčistí)</span>
        <textarea className="ow-input" style={{ height: 64, padding: 8 }} value={poznamka} onChange={(e) => setPoznamka(e.target.value)} maxLength={1000} placeholder="Např. „od rána nejde uložit zakázku na macOS“" />
      </label>
      {text ? <pre className="pv-pre" style={{ maxHeight: "50dvh" }} aria-label="Náhled reportu">{text}</pre> : <p className="ow-hlaska" data-ton="problem">{"chyba" in vysledek ? vysledek.chyba : ""}</p>}
    </Dialog>
  );
}
