/**
 * Obrazovky pro pozvané lidi: Přehled, Servisy a detail servisu. Ukazují jen to,
 * na co má člověk pravomoc – a čtou jen zdroje, které mu server vydá. Obrazovky
 * vlastníka (peníze, zdraví, správa týmu) se pozvanému vůbec nenačítají.
 */
import { useEffect, useMemo, useState } from "react";
import { showToast } from "../../components/Toast";
import { POPIS_STAVU } from "../../lib/platbyServisu";
import type { AdminData } from "../data";
import { jeDemo } from "../demoRezim";
import { datum, kc, kratkeDatum, predCasem, zmena } from "../format";
import { NAZEV_AKTIVITY, NAZEV_OBCHODU, TON_AKTIVITY, TON_OBCHODU, TON_PLATBY, bezDiakritiky, platnyNarok, sklonuj, type SouhrnServisu } from "../prehled";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { nactiProfil, prodlouzZkusebni, zmenNarok } from "../servis/api";
import { OBLASTI_MODULU, nazevModulu, type ProfilServisu } from "../servis/model";
import { Neni, Prazdno, Skelet, Stav } from "../ui";
import { useJa } from "./ja";
import { POPIS_PRAVOMOCI, sekceProJa, smi, stropZkusebni, pozvanySmiPrepnout } from "./pravomoci";

const NA_STRANKU = 100;
const NIKDY = new Date(0);
/** Založený za posledních 30 dní (počítáno k okamžiku načtení dat). */
const jeNovy = (s: SouhrnServisu, ted: number): boolean => !!s.zalozeno && ted - new Date(s.zalozeno).getTime() < 30 * 86_400_000;

export function PrehledPozvaneho({ data, souhrny }: { data: AdminData; souhrny: readonly SouhrnServisu[] }) {
  const ja = useJa();
  const prvni = data.nacitam && !data.nacteno;
  const sekce = sekceProJa(ja);
  const zakaznici = souhrny.filter((s) => s.zakazky30 !== null);
  const aktivnich = zakaznici.filter((s) => (s.zakazky30 ?? 0) > 0).length;
  const ted = (data.nacteno ?? NIKDY).getTime();
  const novych = souhrny.filter((s) => jeNovy(s, ted)).length;
  const nej = [...zakaznici].sort((a, b) => (b.zakazky30 ?? 0) - (a.zakazky30 ?? 0)).slice(0, 6).filter((s) => (s.zakazky30 ?? 0) > 0);
  const tichych = zakaznici.filter((s) => (s.zakazky30 ?? 0) === 0 && (s.zakazkyPred30 ?? 0) > 0).slice(0, 6);

  return (
    <>
      <div className="ow-head">
        <div>
          <h1>{ja.jmeno ? `Dobrý den, ${ja.jmeno}` : "Dobrý den"}</h1>
          <p>Vidíte jen to, co vám vlastník jobi zpřístupnil.</p>
        </div>
      </div>
      {"Servisy" in data.selhalo && (
        <div className="ow-alert" role="status"><span>Servisy se nepodařilo načíst: {data.selhalo.Servisy}</span></div>
      )}
      <div className="ow-kpis al-kpis-3">
        <a className="ow-kpi" href={sestavHash({ sekce: "servisy" })}><span className="ow-kpi-nazev">Servisy</span><span className="ow-kpi-hodnota">{prvni ? <Skelet sirka={60} /> : souhrny.length}</span><span className="ow-kpi-pozn">všechny servisy v jobi</span></a>
        <div className="ow-kpi"><span className="ow-kpi-nazev">Pracují</span><span className="ow-kpi-hodnota">{prvni ? <Skelet sirka={60} /> : data.zakazky ? aktivnich : "–"}</span><span className="ow-kpi-pozn">založily zakázku za 30 dní</span></div>
        <div className="ow-kpi"><span className="ow-kpi-nazev">Nové</span><span className="ow-kpi-hodnota">{prvni ? <Skelet sirka={60} /> : novych}</span><span className="ow-kpi-pozn">založené za 30 dní</span></div>
      </div>

      <div className="ow-sec"><h2>Co tu můžete dělat</h2></div>
      <div className="ow-box">
        {ja.pravomoci.map((p) => (
          <div className="ow-row" key={p}>
            <span className="ow-row-text" data-zalom><b>{POPIS_PRAVOMOCI[p].nazev}</b><small>{POPIS_PRAVOMOCI[p].popis}</small></span>
            {p === "servisy" && <a className="ow-btn" data-maly href={sestavHash({ sekce: "servisy" })}>Servisy</a>}
            {p === "obchod" && sekce.includes("obchod") && <a className="ow-btn" data-maly href={sestavHash({ sekce: "obchod" })}>Obchod</a>}
            {p === "oznameni" && sekce.includes("oznameni") && <a className="ow-btn" data-maly href={sestavHash({ sekce: "oznameni" })}>Oznámení</a>}
          </div>
        ))}
      </div>
      <p className="ow-poznamka ow-dim">Potřebujete vidět víc? Napište vlastníkovi jobi – pravomoci vám může upravit a změna platí hned.</p>

      {data.zakazky && (nej.length > 0 || tichych.length > 0) && (
        <div className="ow-grid" style={{ marginTop: 24 }}>
          <div className="ow-box" style={{ gridColumn: "span 6" }}>
            <div className="ow-box-hlava">Nejaktivnější <span>zakázky za 30 dní</span></div>
            {nej.map((s) => <RadekServisu key={s.id} s={s} />)}
          </div>
          <div className="ow-box" style={{ gridColumn: "span 6" }}>
            <div className="ow-box-hlava">Ztichly <span>dřív pracovaly, za 30 dní nic</span></div>
            {tichych.length === 0 ? <Prazdno nadpis="Nikdo neztichl" /> : tichych.map((s) => <RadekServisu key={s.id} s={s} />)}
          </div>
        </div>
      )}
    </>
  );
}

function RadekServisu({ s }: { s: SouhrnServisu }) {
  const t = zmena(s.zakazky30 ?? 0, s.zakazkyPred30);
  return (
    <a className="ow-row" data-husty href={sestavHash({ sekce: "servisy", servis: s.id })}>
      <span className="ow-row-text"><b>{s.nazev}</b></span>
      {t && <span className="ow-trend" data-smer={t.smer}>{t.text}</span>}
      <span className="ow-num" style={{ width: 36, textAlign: "right", fontWeight: 550 }}>{s.zakazky30}</span>
    </a>
  );
}

type Filtr = "vse" | "pracuji" | "tichy" | "nove";
const FILTRY: { id: Filtr; nazev: string }[] = [{ id: "vse", nazev: "Všechny" }, { id: "pracuji", nazev: "Pracují" }, { id: "tichy", nazev: "Bez zakázky 30 dní" }, { id: "nove", nazev: "Nové" }];

export function ServisyPozvaneho({ cesta, souhrny, data }: { cesta: Cesta; souhrny: readonly SouhrnServisu[]; data: AdminData }) {
  const ja = useJa();
  const trzby = smi(ja, "trzby");
  const kontakty = smi(ja, "kontakty");
  const p = cesta.parametry ?? {};
  const filtr: Filtr = FILTRY.some((f) => f.id === p.pohled) ? (p.pohled as Filtr) : "vse";
  const dotaz = p.q ?? "";
  const stranek = Math.max(1, Number(p.strana) || 1);
  const prvni = data.nacitam && !data.nacteno;
  const ted = (data.nacteno ?? NIKDY).getTime();

  const odpovida = (s: SouhrnServisu, f: Filtr) => f === "vse" ? true
    : f === "pracuji" ? (s.zakazky30 ?? 0) > 0
    : f === "tichy" ? s.zakazky30 === 0
    : jeNovy(s, ted);
  const nalezene = useMemo(() => {
    const d = bezDiakritiky(dotaz.trim());
    const hleda = (s: SouhrnServisu) => bezDiakritiky(s.nazev).includes(d) || (!!s.vlastnikEmail && s.vlastnikEmail.toLowerCase().includes(d)) || s.id.startsWith(d);
    return souhrny.filter((s) => (d ? hleda(s) : odpovida(s, filtr))).sort((a, b) => a.nazev.localeCompare(b.nazev, "cs"));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- odpovida závisí jen na filtru a čase načtení
  }, [souhrny, dotaz, filtr, ted]);
  const videt = nalezene.slice(0, stranek * NA_STRANKU);

  return (
    <>
      <div className="ow-head"><div><h1>Servisy</h1></div></div>
      <div className="ow-tabs" role="group" aria-label="Pohledy">
        {FILTRY.map((f) => (
          <button key={f.id} type="button" className="ow-tab" aria-pressed={!dotaz.trim() && filtr === f.id} onClick={() => nastavParametry(cesta, { pohled: f.id === "vse" ? null : f.id, q: null, strana: null })}>
            {f.nazev} <small>{prvni ? "" : souhrny.filter((s) => odpovida(s, f.id)).length}</small>
          </button>
        ))}
      </div>
      <div className="ow-lista">
        <input className="ow-input" type="search" value={dotaz} onChange={(e) => nastavParametry(cesta, { q: e.target.value, strana: null })} placeholder={kontakty ? "Hledat název nebo e-mail…" : "Hledat název…"} aria-label="Hledat servis" />
        <span className="ow-lista-pocet">{prvni ? "" : sklonuj(nalezene.length, "servis", "servisy", "servisů")}</span>
      </div>
      <div className="ow-tabulka-obal">
        <table className="ow-tabulka">
          <thead>
            <tr>
              <th>Servis</th>
              {trzby && <th data-desktop>Stav</th>}
              {trzby && <th className="ow-vpravo" data-desktop>Tarif</th>}
              {trzby && <th data-desktop>Platba</th>}
              <th>Poslední zakázka</th>
              <th className="ow-vpravo">Zakázky 30 d</th>
              <th className="ow-vpravo" data-desktop>Členů</th>
              {kontakty && <th data-desktop>Zakladatel</th>}
              <th data-desktop>Založeno</th>
            </tr>
          </thead>
          <tbody>
            {prvni && [0, 1, 2, 3].map((i) => <tr key={i} style={{ cursor: "default" }}><td><Skelet sirka={150 + i * 30} /></td><td><Skelet sirka={70} /></td><td><Skelet sirka={30} /></td></tr>)}
            {!prvni && videt.map((s) => (
              <tr key={s.id} onClick={() => { window.location.hash = sestavHash({ sekce: "servisy", servis: s.id }); }}>
                <td className="ow-nazev"><a href={sestavHash({ sekce: "servisy", servis: s.id })} onClick={(e) => e.stopPropagation()}>{s.nazev}</a></td>
                {trzby && <td data-desktop>{s.obchod === "zkusebni" ? <Stav ton="pozor">Zkušební{s.zkusebniDo ? ` do ${kratkeDatum(s.zkusebniDo)}` : ""}</Stav> : <span className={s.obchod === "platici" ? undefined : "ow-dim"}>{NAZEV_OBCHODU[s.obchod]}</span>}</td>}
                {trzby && <td className="ow-vpravo" data-desktop>{s.cenaMesicne !== null ? kc(s.cenaMesicne) : <Neni proc="Servis nemá nastavenou měsíční platbu" />}</td>}
                {trzby && <td data-desktop>{s.platba === "neaktivni" ? <Neni proc="Servis neplatí" /> : <Stav ton={s.platbaOverit ? "pozor" : TON_PLATBY[s.platba]}>{s.platbaOverit ? "k ověření" : POPIS_STAVU[s.platba]}</Stav>}</td>}
                <td>{s.zakazky30 === null ? <Neni /> : s.posledniZakazka ? predCasem(s.posledniZakazka) : <span className="ow-dim">déle než 60 dní</span>}</td>
                <td className="ow-vpravo">{s.zakazky30 ?? <Neni />}</td>
                <td className="ow-vpravo" data-desktop>{s.clenu ?? <Neni />}</td>
                {kontakty && <td data-desktop>{s.vlastnikEmail ?? <Neni proc="Servis nemá zakladatele s e-mailem" />}</td>}
                <td data-desktop>{s.zalozeno ? kratkeDatum(s.zalozeno) : <Neni />}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!prvni && nalezene.length === 0 && <Prazdno nadpis={dotaz.trim() ? "Žádný servis neodpovídá" : "V tomhle pohledu nic není"}>{dotaz.trim() ? "Zkuste jiný název." : "Zkuste jiný pohled."}</Prazdno>}
      </div>
      {videt.length < nalezene.length && (
        <div style={{ display: "flex", justifyContent: "center", marginTop: 12 }}>
          <button type="button" className="ow-btn" onClick={() => nastavParametry(cesta, { strana: String(stranek + 1) })}>Zobrazit další</button>
        </div>
      )}
    </>
  );
}

export function DetailPozvaneho({ id, souhrn, data, obnov }: { id: string; souhrn: SouhrnServisu | undefined; data: AdminData; obnov: () => Promise<void> }) {
  const ja = useJa();
  const trzby = smi(ja, "trzby");
  const tarify = smi(ja, "tarify");
  const kontakty = smi(ja, "kontakty");
  const [profil, setProfil] = useState<{ id: string; data: ProfilServisu | null; chyba: string | null } | null>(null);
  const [pracuji, setPracuji] = useState<string | null>(null);
  const [zkusebni, setZkusebni] = useState("");

  useEffect(() => {
    if (jeDemo()) return;
    let zije = true;
    nactiProfil(id).then((d) => { if (zije) setProfil({ id, data: d, chyba: null }); }, (e: unknown) => { if (zije) setProfil({ id, data: null, chyba: e instanceof Error ? e.message : "Nepodařilo se načíst." }); });
    return () => { zije = false; };
  }, [id]);

  const ted = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  const naroky = useMemo(() => new Map(data.naroky.filter((n) => n.service_id === id).map((n) => [n.module, n])), [data.naroky, id]);
  const fakturace = data.fakturace?.find((f) => f.serviceId === id);
  const prvni = data.nacitam && !data.nacteno;
  const p = profil?.id === id ? profil.data : null;

  if (!souhrn) {
    return <div className="ow-box">{prvni ? <div className="ow-row"><Skelet sirka={240} /></div> : <Prazdno nadpis="Servis nenalezen">Možná byl smazán. <a className="ow-odkaz" href={sestavHash({ sekce: "servisy" })}>Zpět na servisy</a></Prazdno>}</div>;
  }
  const t = zmena(souhrn.zakazky30 ?? 0, souhrn.zakazkyPred30);

  const prepni = async (modul: string, zapnout: boolean) => {
    if (pracuji) return;
    setPracuji(modul);
    try {
      await zmenNarok({ action: zapnout ? "grant" : "revoke", serviceId: id, module: modul });
      showToast(`${nazevModulu(modul)}: ${zapnout ? "zapnuto" : "vypnuto"}. Zapsáno do záznamu.`);
      await obnov();
    } catch (e) { showToast(e instanceof Error ? e.message : "Změna se nepovedla.", "error"); } finally { setPracuji(null); }
  };
  const prodluz = async () => {
    if (pracuji || !zkusebni) return;
    setPracuji("zkusebni");
    try {
      await prodlouzZkusebni(id, new Date(`${zkusebni}T23:59:59`).toISOString(), "Prodlouženo z adminu");
      showToast("Zkušební doba prodloužena.");
      setZkusebni("");
      await obnov();
    } catch (e) { showToast(e instanceof Error ? e.message : "Prodloužení se nepovedlo.", "error"); } finally { setPracuji(null); }
  };

  return (
    <>
      <div className="ow-head">
        <div>
          <h1>{souhrn.nazev}</h1>
          <p>{trzby ? <Stav ton={TON_OBCHODU[souhrn.obchod]}>{NAZEV_OBCHODU[souhrn.obchod]}{souhrn.tarif ? ` · ${souhrn.tarif}` : ""}</Stav> : <Stav ton={TON_AKTIVITY[souhrn.aktivita]}>{NAZEV_AKTIVITY[souhrn.aktivita]}</Stav>}</p>
        </div>
        <div className="ow-head-akce">
          {smi(ja, "obchod") && <a className="ow-btn" href={sestavHash({ sekce: "obchod", cast: "ukoly", parametry: { novy: "1", s: id } })}>Nový úkol</a>}
          <a className="ow-btn" href={sestavHash({ sekce: "servisy" })}>Zpět na servisy</a>
        </div>
      </div>

      <div className="ow-grid">
        <div className="ow-box" style={{ gridColumn: "span 6" }}>
          <div className="ow-box-hlava">Aktivita</div>
          <dl className="ow-fakta">
            <div><dt>Zakázky za 30 dní</dt><dd>{souhrn.zakazky30 ?? "–"}{t && <span className="ow-trend" data-smer={t.smer} style={{ marginLeft: 8 }}>{t.text}</span>}</dd></div>
            <div><dt>Poslední zakázka</dt><dd>{souhrn.posledniZakazka ? predCasem(souhrn.posledniZakazka) : souhrn.zakazky30 === null ? "–" : "déle než 60 dní"}</dd></div>
            <div><dt>Poslední přihlášení</dt><dd>{p?.aktivita?.posledniPrihlaseni ? predCasem(p.aktivita.posledniPrihlaseni) : "–"}</dd></div>
            <div><dt>Členů týmu</dt><dd>{p?.aktivita?.clenu ?? souhrn.clenu ?? "–"}</dd></div>
            <div><dt>Poboček</dt><dd>{p?.pobocky ? p.pobocky.length : "–"}</dd></div>
            <div><dt>Založeno</dt><dd>{souhrn.zalozeno ? datum(souhrn.zalozeno) : "–"}</dd></div>
          </dl>
          {profil?.chyba && <p className="ow-hlaska" data-ton="pozor" style={{ margin: "0 14px 12px" }}>Podrobnosti se nepodařilo načíst: {profil.chyba}</p>}
        </div>

        <div className="ow-box" style={{ gridColumn: "span 6" }}>
          <div className="ow-box-hlava">Kontakt</div>
          {kontakty ? (
            <dl className="ow-fakta">
              <div><dt>Zakladatel</dt><dd style={{ overflowWrap: "anywhere" }}>{souhrn.vlastnikEmail ?? "–"}</dd></div>
              {trzby && <div><dt>Fakturační e-mail</dt><dd style={{ overflowWrap: "anywhere" }}>{fakturace?.fakturacniEmail ?? fakturace?.firma?.email ?? "–"}</dd></div>}
              {trzby && <div><dt>IČO</dt><dd>{fakturace?.firma?.ico ?? "–"}</dd></div>}
              {trzby && <div><dt>Město</dt><dd>{fakturace?.firma?.mesto ?? "–"}</dd></div>}
            </dl>
          ) : <Prazdno nadpis="Kontakty nevidíte">Na kontakty servisů nemáte pravomoc. Požádejte vlastníka jobi.</Prazdno>}
        </div>

        {trzby && (
          <div className="ow-box" style={{ gridColumn: "span 12" }}>
            <div className="ow-box-hlava">Tarif a moduly <span>{tarify ? "změna platí hned a zapíše se do záznamu; přístup do aplikace mění jen vlastník" : "jen pro čtení"}</span></div>
            <dl className="ow-fakta">
              <div><dt>Tarif</dt><dd>{souhrn.tarif ?? "–"}</dd></div>
              <div><dt>Měsíční cena</dt><dd>{souhrn.cenaMesicne !== null ? kc(souhrn.cenaMesicne) : "neplatí"}</dd></div>
              <div><dt>Platba tento měsíc</dt><dd>{souhrn.platba === "neaktivni" ? "–" : <Stav ton={souhrn.platbaOverit ? "pozor" : TON_PLATBY[souhrn.platba]}>{souhrn.platbaOverit ? "k ověření" : POPIS_STAVU[souhrn.platba]}</Stav>}</dd></div>
              {souhrn.zkusebniDo && (
                <div><dt>Zkušební doba</dt><dd>do {datum(souhrn.zkusebniDo)}
                  {tarify && <span className="al-zkusebni"><input className="ow-input" type="date" value={zkusebni} min={souhrn.zkusebniDo.slice(0, 10)} max={stropZkusebni(ted)} title="Nejvýš 30 dní dopředu; delší prodloužení udělá vlastník" onChange={(e) => setZkusebni(e.target.value)} aria-label="Nový konec zkušební doby" />
                    <button type="button" className="ow-btn" data-maly disabled={!zkusebni || !!pracuji} onClick={() => void prodluz()}>{pracuji === "zkusebni" ? "Ukládám…" : "Prodloužit"}</button></span>}
                </dd></div>
              )}
            </dl>
            {OBLASTI_MODULU.map((o) => (
              <div key={o.id}>
                <div className="ow-skupina">{o.nazev}</div>
                {o.moduly.map((m) => {
                  const n = naroky.get(m);
                  const plati = !!n && platnyNarok(n, ted);
                  return (
                    <div className="ow-row" data-husty key={m}>
                      <span className="ow-row-text"><b>{nazevModulu(m)}</b>{n?.valid_until && plati && <small>do {datum(n.valid_until)}</small>}</span>
                      <Stav ton={plati ? "ok" : "klid"}>{plati ? "Zapnuto" : "Vypnuto"}</Stav>
                      {tarify && pozvanySmiPrepnout(m, plati) && <button type="button" className="ow-btn al-vzdy" data-maly disabled={!!pracuji} onClick={() => void prepni(m, !plati)}>{pracuji === m ? "…" : plati ? "Vypnout" : "Zapnout"}</button>}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
