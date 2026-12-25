/**
 * Detail servisu = kontextový zákaznický profil (Owner 2.0, etapa 5, proud B).
 *
 * Čtyři záložky bez vodorovného posouvání: Profil (vše podstatné o vztahu +
 * správa servisu dole), Předplatné a moduly, Tým a integrace, Aktivita.
 * Hlavní akce jsou vidět v hlavičce, ne jen v menu. Otevřený dialog má adresu
 * (?dialog=…), takže jde poslat odkaz rovnou na „Upravit předplatné“.
 * Místa pro CRM (proud A) jsou v servis/crmSloty.ts.
 */
import { EkonomikaServisu } from "../ekonomika/EkonomikaServisu";
import { useEffect, useMemo, useState } from "react";
import { POPIS_STAVU, obdobiZData } from "../../lib/platbyServisu";
import { nazevTarifu } from "../../lib/cenik";
import { NAZEV_AKTIVITY, NAZEV_OBCHODU, TON_AKTIVITY, TON_OBCHODU, TON_PLATBY, seskupChyby, type SouhrnServisu } from "../prehled";
import { DiagnostikaServisu } from "../provoz/DiagnostikaServisu";
import { ZALOZKY_SERVISU, nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { AnalytikaServisu } from "./AnalytikaServisu";
import { useAnalytikaServisu } from "../analytika/hooky";
import { obdobiAPredtim, radaZeDnu, seskup } from "../analytika/rady";
import { celkovyStav, signalyDetailu } from "../analytika/signaly";
import type { Kontext } from "../analytika/zdroj";
import { useDetailServisu, type AdminData, type DetailData } from "../data";
import { cislo, datum, kc, predCasem, zmena } from "../format";
import { Kpi, Nabidka, Prazdno, Skelet, Stav, TRI_TECKY, Ikona } from "../ui";
import { Graf } from "../Graf";
import { useZapisPlatby } from "../finance/kontext";
import { sousede } from "../seznamServisu";
import { useSpravaServisu, type SpravaServisu } from "../servis/hooky";
import { PredplatneModuly } from "../servis/PredplatneModuly";
import { TymIntegrace } from "../servis/TymIntegrace";
import { ZivotniCyklus } from "../servis/ZivotniCyklus";
import "../servis/servis.css";
import { CRM_SLOTY, type CrmSlotProps } from "../servis/crmSloty";
import { useOblibene } from "../servis/oblibene";
import {
  NAZEV_REZIMU, NAZEV_ZDROJE, delkaVztahu, maIndividualniCenu, nazevModulu, posledniAktivita, stavIntegraci, stavNaroku, type NarokRadek,
} from "../servis/model";
import type { Ton } from "../prehled";
import { zkopirovat } from "../../lib/schranka";

type ServisProPanel = { service_id: string; service_name: string; role: string; active?: boolean; member_count?: number };

export function DetailServisu({ id, zalozka, souhrn, data, servisy, obnov, cesta, kontext }: {
  id: string; zalozka: string; souhrn: SouhrnServisu | undefined; data: AdminData; servisy: ServisProPanel[]; obnov: () => Promise<void>; cesta: Cesta; kontext: Kontext;
}) {
  const [zkopirovano, setZkopirovano] = useState(false);
  const d = useDetailServisu(id);
  const sprava = useSpravaServisu(id);
  const an = useAnalytikaServisu(id, 90, kontext, !!data.nacteno);
  const { otevri } = useZapisPlatby();
  const { jeOblibeny, prepni } = useOblibene();
  const ted = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  const dialog = cesta.parametry?.dialog ?? null;
  const nastavDialog = (dlg: string | null) => nastavParametry(cesta, { dialog: dlg });
  const obnovVse = async () => { await Promise.all([obnov(), sprava.obnov()]); };

  // Klávesy J / K = další / předchozí servis v posledním (filtrovaném) seznamu.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement)?.closest?.("input, textarea, select, dialog, [contenteditable]")) return;
      if (e.key !== "j" && e.key !== "k") return;
      const o = sousede(id);
      const cil = e.key === "j" ? o?.dalsi : o?.predchozi;
      if (cil) window.location.hash = sestavHash({ sekce: "servisy", servis: cil, zalozka: zalozka === "souhrn" ? undefined : zalozka });
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [id, zalozka]);

  if (!souhrn) {
    return (
      <div className="ow-box">
        {data.nacitam ? <div className="ow-row"><Skelet sirka={240} /></div>
          : <Prazdno nadpis="Servis tu není">Mohl být smazán, nebo adresa neodpovídá žádnému servisu. <a className="ow-odkaz" style={{ marginLeft: 0, textDecoration: "underline" }} href={sestavHash({ sekce: "servisy" })}>Zpět na servisy</a></Prazdno>}
      </div>
    );
  }

  const kopiruj = async () => {
    try { if (!(await zkopirovat(id))) throw new Error("Zápis do schránky se nepovedl"); setZkopirovano(true); window.setTimeout(() => setZkopirovano(false), 1600); } catch { /* ID je vidět a dá se označit */ }
  };
  const potrebujePlatbu = souhrn.platbaOverit || souhrn.platba === "po_splatnosti" || souhrn.platba === "splatne";
  const bezTarifu = souhrn.obchod === "zkusebni" || souhrn.obchod === "bez_tarifu";
  const zalozen = sprava.profil.data?.servis?.zalozen ?? d.zalozen;
  const vztah = zalozen ? delkaVztahu(zalozen, ted) : null;
  const posledni = sprava.profil.data ? posledniAktivita(sprava.profil.data) : null;
  const okoli = sousede(id);
  const maZkusebni = (sprava.naroky.data?.naroky ?? []).some((n) => n.zdroj === "zkusebni" && n.active && (!n.valid_until || new Date(n.valid_until) > ted));
  const odkaz = (z: string, parametry?: Record<string, string>) => sestavHash({ sekce: "servisy", servis: id, zalozka: z === "souhrn" ? undefined : z, parametry });
  const slotProps: CrmSlotProps = { serviceId: id, nazev: souhrn.nazev, ted, obnov: () => void obnovVse() };
  const CrmAkce = CRM_SLOTY.akce;
  const oblibeny = jeOblibeny(id);

  return (
    <>
      <div className="ow-profil">
        <div className="ow-profil-id">
          <div className="ow-profil-nazev">
            <h1>{souhrn.nazev}</h1>
            <button type="button" className="ow-hvezda" aria-pressed={oblibeny} onClick={() => prepni(id)} title={oblibeny ? "Odebrat z oblíbených" : "Připnout mezi oblíbené"} aria-label={oblibeny ? "Odebrat z oblíbených" : "Připnout mezi oblíbené"}>
              <Ikona><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5Z" /></Ikona>
            </button>
          </div>
          <div className="ow-profil-meta">
            <Stav ton={TON_OBCHODU[souhrn.obchod]}>{NAZEV_OBCHODU[souhrn.obchod]}</Stav>
            <span title="Tarif">{souhrn.tarif ? nazevTarifu(souhrn.tarif) || souhrn.tarif : <span className="ow-dim">bez tarifu</span>}{souhrn.cenaMesicne ? <> · <b className="ow-num">{kc(souhrn.cenaMesicne)}</b>/měs.</> : null}</span>
            {souhrn.obchodni && souhrn.platba !== "neaktivni" && <Stav ton={souhrn.platbaOverit ? "pozor" : TON_PLATBY[souhrn.platba]}>{souhrn.platbaOverit ? "platba k ověření" : POPIS_STAVU[souhrn.platba]}</Stav>}
            <span title={zalozen ? `Servis založen ${datum(zalozen)}` : "Datum založení se nenačetlo"}>{vztah ? `v Jobi ${vztah}` : d.nacitam ? <Skelet sirka={70} /> : <span className="ow-dim">založení neznámé</span>}</span>
            <span title="Poslední doložená aktivita (zakázka, přihlášení člena, SMS, zásilka, API)">{posledni ? `${posledni.co} ${predCasem(posledni.kdy, ted)}` : souhrn.posledniZakazka ? `poslední zakázka ${predCasem(souhrn.posledniZakazka, ted)}` : <span className="ow-dim">bez doložené aktivity</span>}</span>
            <button type="button" className="ow-mono ow-dim ow-id" onClick={() => void kopiruj()} title="Zkopírovat ID servisu">{zkopirovano ? "zkopírováno" : id.slice(0, 8)}</button>
          </div>
        </div>
        <div className="ow-head-akce ow-profil-akce">
          {okoli && (
            <div className="ow-sousede" aria-label={`Servis ${okoli.poradi} z ${okoli.celkem} (${okoli.popis})`}>
              <a className="ow-btn" data-maly href={okoli.predchozi ? sestavHash({ sekce: "servisy", servis: okoli.predchozi, zalozka: zalozka === "souhrn" ? undefined : zalozka }) : undefined} aria-disabled={!okoli.predchozi} title="Předchozí v seznamu (K)">‹</a>
              <span className="ow-num ow-dim" title={okoli.popis}>{okoli.poradi}/{okoli.celkem}</span>
              <a className="ow-btn" data-maly href={okoli.dalsi ? sestavHash({ sekce: "servisy", servis: okoli.dalsi, zalozka: zalozka === "souhrn" ? undefined : zalozka }) : undefined} aria-disabled={!okoli.dalsi} title="Další v seznamu (J)">›</a>
            </div>
          )}
          <button type="button" className="ow-btn" data-hlavni={potrebujePlatbu ? "" : undefined} onClick={() => otevri({ serviceId: id })}>Zapsat platbu</button>
          <a className="ow-btn" data-hlavni={!potrebujePlatbu && bezTarifu ? "" : undefined} href={odkaz("moduly", { dialog: "predplatne" })}>{bezTarifu ? "Nastavit tarif" : <><span className="ow-skryt-mobil">Upravit předplatné</span><span className="ow-jen-mobil">Předplatné</span></>}</a>
          {maZkusebni && <a className="ow-btn" href={odkaz("moduly", { dialog: "zkusebni" })}>Prodloužit zkušební</a>}
          <a className="ow-btn ow-skryt-mobil" href={odkaz("tym", { dialog: "pozvat" })}>Pozvat člena</a>
          {CrmAkce && <CrmAkce {...slotProps} />}
          <Nabidka popis="Další akce" tlacitko={TRI_TECKY}>
            <a className="ow-menu-polozka ow-jen-mobil" href={odkaz("tym", { dialog: "pozvat" })}>Pozvat člena</a>
            <a className="ow-menu-polozka" href={sestavHash({ sekce: "penize", cast: "platby", parametry: { q: souhrn.nazev, o: String(ted.getFullYear()) } })}>Platby servisu</a>
            <a className="ow-menu-polozka" href={sestavHash({ sekce: "penize", cast: "platby", parametry: { z: "rocni", q: souhrn.nazev } })}>Roční historie plateb</a>
            <a className="ow-menu-polozka" href={sestavHash({ sekce: "penize", cast: "faktury", parametry: { q: souhrn.nazev } })}>Faktury servisu</a>
            <div className="ow-menu-oddel" />
            <a className="ow-menu-polozka" href={odkaz("souhrn", { dialog: "sprava" })}>Přejmenovat a export</a>
            <a className="ow-menu-polozka" href={odkaz("souhrn", { dialog: souhrn.obchod === "vypnuty" ? "aktivovat" : "deaktivovat" })}>{souhrn.obchod === "vypnuty" ? "Aktivovat…" : "Deaktivovat…"}</a>
            <a className="ow-menu-polozka" data-nebezpecne href={odkaz("souhrn", { dialog: "smazat" })}>Smazat natrvalo…</a>
          </Nabidka>
        </div>
      </div>

      <nav className="ow-tabs ow-tabs-detail" aria-label="Části detailu">
        {ZALOZKY_SERVISU.map((z) => <a key={z.id} className="ow-tab" href={odkaz(z.id)} aria-current={zalozka === z.id ? "page" : undefined}><span className="ow-skryt-mobil">{z.nazev}</span><span className="ow-jen-mobil">{KRATKE_ZALOZKY[z.id] ?? z.nazev}</span></a>)}
      </nav>

      {zalozka === "moduly" ? <PredplatneModuly id={id} nazev={souhrn.nazev} sprava={sprava} funkce={an.data?.funkce ?? null} vyuzitiSms={d.spotreba?.smsSegmenty ?? null} dialog={dialog} nastavDialog={nastavDialog} ted={ted} />
        : zalozka === "tym" ? <TymIntegrace id={id} nazev={souhrn.nazev} sprava={sprava} servisy={servisy} obnovVse={obnovVse} dialog={dialog} nastavDialog={nastavDialog} ted={ted} />
        : zalozka === "analytika" ? <AnalytikaServisu id={id} s={souhrn} data={data} cesta={cesta} kontext={kontext} />
        // Diagnostika čte jen ostrá data (RPC owner_diagnostika_servisu) – v ukázce by skončila na blokaci backendu.
        : zalozka === "diagnostika" ? (sprava.demo ? <div className="ow-box"><Prazdno nadpis="V ukázkovém režimu nedostupné">Diagnostika servisu čte jen ostrá data.</Prazdno></div> : <DiagnostikaServisu serviceId={id} />)
        : <>
          <Profil id={id} s={souhrn} data={data} d={d} sprava={sprava} an={an} slotProps={slotProps} ted={ted} />
          {sprava.demo ? null : (
            <ZivotniCyklus id={id} nazev={souhrn.nazev} aktivni={souhrn.obchod !== "vypnuty"} clenu={sprava.profil.data?.aktivita.clenu ?? souhrn.clenu} pobocek={sprava.profil.data?.pobocky.length ?? null}
              maPredplatne={!!sprava.predplatne.data?.predplatne?.aktivni} dialog={dialog} nastavDialog={nastavDialog} poZmene={obnovVse} ted={ted} />
          )}
        </>}
    </>
  );
}

/** Krátké názvy záložek pro telefon – všech pět se vejde do jednoho řádku i při 320 px. */
const KRATKE_ZALOZKY: Record<string, string> = { moduly: "Předplatné", tym: "Tým", diagnostika: "Diagnostika" };
const TON_VAHY: Record<string, Ton> = { problem: "problem", pozor: "pozor", ok: "ok", info: "klid" };

function Profil({ id, s, data, d, sprava, an, slotProps, ted }: {
  id: string; s: SouhrnServisu; data: AdminData; d: DetailData; sprava: SpravaServisu; an: ReturnType<typeof useAnalytikaServisu>; slotProps: CrmSlotProps; ted: Date;
}) {
  const zal = an.data?.zalozene ?? null;
  // Posledních 91 pražských kalendářních dnů včetně dneška (stejně jako seznam a analytika).
  const rada91 = useMemo(() => (zal?.uplne ? radaZeDnu(zal.dny, ted, 91) : null), [zal, ted]);
  const anNacitam = !an.data && !an.chyba;
  const vsechnySignaly = useMemo(() => (an.data ? signalyDetailu(s, an.data, { clenu: s.clenu, sms: d.spotreba ? { segmenty: d.spotreba.smsSegmenty, limit: d.spotreba.smsLimit } : null }, ted) : []), [an.data, s, d.spotreba, ted]);
  const signaly = vsechnySignaly.filter((g) => g.akce);
  const naroky = ((sprava.naroky.data?.naroky ?? data.naroky.filter((n) => n.service_id === id)) as NarokRadek[]).filter((n) => stavNaroku(n, ted).platny);
  const pristup = naroky.find((n) => n.module === "access");
  // Servis bez platného přístupu je jen pro čtení – to je problém vztahu, i když analytika nic nehlásí.
  const zdravi = !an.data ? null : !pristup ? { vaha: "problem" as const, text: "Bez platného přístupu" } : celkovyStav(vsechnySignaly);
  const moduly = naroky.filter((n) => n.module !== "access");
  const chybyServisu = useMemo(() => data.chyby.filter((ch) => ch.service_id === id), [data.chyby, id]);
  const chyby = useMemo(() => seskupChyby(chybyServisu, ted), [chybyServisu, ted]);
  const verze = useMemo(() => [...new Set(chybyServisu.map((c) => [c.platform, c.app_version].filter(Boolean).join(" ")).filter(Boolean))], [chybyServisu]);
  const platba = data.platby.find((p) => p.serviceId === id);
  const p = sprava.predplatne.data?.predplatne ?? null;
  const profil = sprava.profil.data ?? null;
  const integrace = useMemo(() => (profil ? stavIntegraci(profil, sprava.naroky.data?.naroky ?? [], ted) : null), [profil, sprava.naroky.data, ted]);
  const rucnich = naroky.filter((n) => n.zdroj === "rucne").length;
  const limitClenu = naroky.find((n) => n.module === "members")?.quota ?? null;
  const limitPobocek = naroky.find((n) => n.module === "branches")?.quota ?? null;
  const posledni = profil ? posledniAktivita(profil) : null;

  const pocet = (dni: number) => (rada91 ? obdobiAPredtim(rada91.hodnoty, dni).ted : null);
  const z7 = pocet(7), z30 = pocet(30), z90 = pocet(90);
  const t30 = zmena(s.zakazky30 ?? 0, s.zakazkyPred30);
  const mesice = useMemo(() => Array.from({ length: 12 }, (_, i) => { const m = new Date(ted.getFullYear(), ted.getMonth() - 11 + i, 1); return { obdobi: obdobiZData(m), nazev: m.toLocaleDateString("cs-CZ", { month: "short" }) }; }), [ted]);
  const prijato12 = d.platby ? Object.values(d.platby).reduce((a, b) => a + b, 0) : null;
  const { Poznamky, Ukoly, Prilezitosti, Historie, StavCrm } = { Poznamky: CRM_SLOTY.poznamky, Ukoly: CRM_SLOTY.ukoly, Prilezitosti: CRM_SLOTY.prilezitosti, Historie: CRM_SLOTY.historie, StavCrm: CRM_SLOTY.stav };
  const odkaz = (z: string) => sestavHash({ sekce: "servisy", servis: id, zalozka: z });
  const profilNedostupny = sprava.profil.chybiFunkce ? "Na serveru chybí funkce owner_servis_profil (migrace 20261222100000)." : sprava.profil.chyba;

  return (
    <>
      <div className="ow-kpis">
        <Kpi nazev="Měsíční cena" hodnota={s.cenaMesicne !== null ? kc(s.cenaMesicne) : "–"} neni={s.cenaMesicne === null ? "Neplatí" : null}
          napoveda="Měsíční platba nastavená u servisu." poznamka={platba?.aktivni ? `splatnost ${platba.denPlatby}. v měsíci` : s.zkusebniDo ? `zkušební do ${datum(s.zkusebniDo)}` : "bez nastavené platby"} />
        <Kpi nazev="Platba tento měsíc" hodnota={<Stav ton={s.platbaOverit ? "pozor" : TON_PLATBY[s.platba]}>{s.platbaOverit ? "K ověření" : POPIS_STAVU[s.platba].replace(/^./, (c) => c.toUpperCase())}</Stav>} neni={s.platba === "neaktivni" ? "–" : null}
          napoveda="Stav platby za aktuální kalendářní měsíc podle ruční evidence plateb." poznamka={platba?.zaplacenoAt ? `zapsáno ${datum(platba.zaplacenoAt)}` : s.platba === "po_splatnosti" ? `${s.dniPoSplatnosti} dní po splatnosti` : s.platbaOverit ? "servis nahlásil zaplacení" : ""} />
        <Kpi nazev="Zakázky za 30 dní" nacitam={anNacitam && s.zakazky30 === null} hodnota={cislo(z30 ?? s.zakazky30 ?? 0)} neni={z30 === null && s.zakazky30 === null ? "Nedostupné" : null}
          napoveda="Počet zakázek založených za posledních 30 dní. Počítá se založení, ne dokončení." poznamka={t30 ? <><span className="ow-trend" data-smer={t30.smer}>{t30.text}</span> proti předchozím 30 dnům</> : "bez srovnání"} />
        <Kpi nazev="SMS tento měsíc" nacitam={d.nacitam} hodnota={cislo(d.spotreba?.smsSegmenty ?? 0)} neni={!d.spotreba ? "Nedostupné" : !d.spotreba.smsZapnuto ? "Vypnuto" : null}
          napoveda="Odeslané SMS segmenty v aktuálním měsíci (rezervace spotřeby)." poznamka={d.spotreba?.smsLimit ? `z limitu ${cislo(d.spotreba.smsLimit)}` : d.spotreba?.smsZapnuto ? "bez limitu" : "modul SMS není zapnutý"} />
      </div>

      {Poznamky && <div style={{ marginTop: 16 }}><Poznamky {...slotProps} /></div>}

      {signaly.length > 0 && (
        <section className="ow-box" style={{ marginTop: 16 }}>
          <div className="ow-box-hlava">Doporučené kroky <span>{signaly.length}</span><a className="ow-odkaz" href={odkaz("analytika")}>Zdraví a analytika</a></div>
          {signaly.slice(0, 4).map((g) => (
            <div key={g.id} className="ow-row">
              <span className="ow-tecka" data-ton={g.vaha === "info" ? "klid" : g.vaha} />
              <span className="ow-row-text" data-zalom title={`Pravidlo: ${g.pravidlo}`}><b>{g.nazev}</b><small>{g.duvod}</small></span>
              <a className="ow-btn" href={g.akce!.href}>{g.akce!.text}</a>
            </div>
          ))}
        </section>
      )}

      <div className="ow-grid" style={{ marginTop: 16 }}>
        <section className="ow-box" style={{ gridColumn: "span 5" }}>
          <div className="ow-box-hlava">Obchodní vztah<a className="ow-odkaz" href={sestavHash({ sekce: "servisy", servis: id, zalozka: "moduly", parametry: { dialog: "predplatne" } })}>Upravit</a></div>
          <dl className="ow-fakta">
            <div><dt>Stav</dt><dd><Stav ton={TON_OBCHODU[s.obchod]}>{NAZEV_OBCHODU[s.obchod]}</Stav>{p && p.rezim !== "standard" ? <span className="ow-dim"> · {NAZEV_REZIMU[p.rezim]}</span> : null}</dd></div>
            <div><dt>Tarif</dt><dd>{p?.tarif ? nazevTarifu(p.tarif) : s.tarif ? nazevTarifu(s.tarif) || s.tarif : <span className="ow-dim">bez tarifu</span>}{p?.rocne ? <span className="ow-dim"> · ročně</span> : null}</dd></div>
            <div><dt>Individuální podmínky</dt><dd>{!p ? (sprava.predplatne.chyba ? <span className="ow-dim">nenačteno</span> : <Skelet sirka={80} />)
              : [maIndividualniCenu(p) ? (p.cenaCenik != null ? `cena ${kc(p.cenaMesicne)} (ceník ${kc(p.cenaCenik)})` : `ruční cena ${kc(p.cenaMesicne)}`) : null,
                p.doplnkyZdarma.length ? `${p.doplnkyZdarma.length} doplněk zdarma` : null,
                p.vyjimkaLimitu ? "výjimka z limitů" : null,
                rucnich ? `${rucnich} ${rucnich === 1 ? "ruční výjimka" : rucnich < 5 ? "ruční výjimky" : "ručních výjimek"}` : null].filter(Boolean).join(" · ") || <span className="ow-dim">žádné</span>}</dd></div>
            <div><dt>Začátek spolupráce</dt><dd>{(profil?.servis?.zalozen ?? d.zalozen) ? datum((profil?.servis?.zalozen ?? d.zalozen)!) : <span className="ow-dim">neznámé</span>}</dd></div>
            <div><dt>Poslední doložená aktivita</dt><dd>{posledni ? `${predCasem(posledni.kdy, ted)} · ${posledni.co}` : profilNedostupny ? <span className="ow-dim" title={profilNedostupny}>nedostupné</span> : profil ? <span className="ow-dim">žádná</span> : <Skelet sirka={80} />}</dd></div>
            <div><dt>Zdraví vztahu</dt><dd>{zdravi ? <a href={odkaz("analytika")} style={{ color: "inherit" }}><Stav ton={TON_VAHY[zdravi.vaha]}>{zdravi.text}</Stav></a> : an.chyba ? <span className="ow-dim">nedostupné</span> : <Skelet sirka={80} />}</dd></div>
            {p?.zaplacenoDo && <div><dt>Zaplaceno do</dt><dd>{datum(p.zaplacenoDo)}</dd></div>}
            {s.chybiFakturacni.length > 0 && <div><dt>Fakturační údaje</dt><dd style={{ color: "var(--ow-warn)" }}>chybí {s.chybiFakturacni.join(", ")}</dd></div>}
          </dl>
        </section>

        <section className="ow-box" style={{ gridColumn: "span 7" }}>
          <div className="ow-box-hlava">Aktivita <span>nové zakázky po týdnech, 13 týdnů</span></div>
          {anNacitam ? <div style={{ padding: 14 }}><Skelet sirka={320} /></div>
            : zal && !zal.uplne ? <Prazdno nadpis="Neúplná data">Zakázek je víc, než prohlížeč načte; čísla se neukazují (nutná serverová agregace).</Prazdno>
            : !rada91 ? <Prazdno nadpis="Aktivita není k dispozici">Zakázky servisu se nepodařilo načíst.</Prazdno>
            : pocet(91) === 0 ? <Prazdno nadpis="Žádná zakázka za 90 dní">Servis za poslední tři měsíce nezaložil žádnou zakázku.</Prazdno>
            : <Graf body={seskup(rada91.dny, rada91.hodnoty, "tyden")} jednotka={(n) => n === 1 ? "nová zakázka" : n >= 2 && n <= 4 ? "nové zakázky" : "nových zakázek"} />}
          <dl className="ow-fakta" style={{ borderTop: "1px solid var(--ow-line-soft)" }}>
            <div><dt>Stav</dt><dd><Stav ton={TON_AKTIVITY[s.aktivita]}>{NAZEV_AKTIVITY[s.aktivita]}</Stav></dd></div>
            <div><dt>Zakázky za 7 / 30 / 90 dní</dt><dd className="ow-num">{z7 ?? "–"} / {z30 ?? "–"} / {z90 ?? "–"}</dd></div>
          </dl>
        </section>

        {StavCrm && <div style={{ gridColumn: "span 12" }}><StavCrm {...slotProps} /></div>}
      </div>

      <EkonomikaServisu id={id} data={data} />

      <div className="ow-grid" style={{ marginTop: 16 }}>
        <section className="ow-box" style={{ gridColumn: "span 5" }}>
          <div className="ow-box-hlava">Platby <span>12 měsíců</span><a className="ow-odkaz" href={sestavHash({ sekce: "penize", cast: "platby", parametry: { q: s.nazev } })}>Evidence plateb</a></div>
          {d.nacitam ? <div style={{ padding: 14 }}><Skelet sirka={240} /></div>
            : !d.platby ? <Prazdno nadpis="Platby nejsou k dispozici" />
            : (
              <div className="ow-mesice" role="img" aria-label="Zapsané platby po měsících">
                {mesice.map((m) => {
                  const castka = d.platby![m.obdobi];
                  const aktualni = m.obdobi === obdobiZData(ted);
                  const stav = castka !== undefined ? "ok" : aktualni && (s.platba === "po_splatnosti" || s.platba === "splatne") ? "dluh" : "nic";
                  return <div key={m.obdobi} data-stav={stav} title={`${m.nazev}: ${castka !== undefined ? kc(castka) : stav === "dluh" ? "nezaplaceno" : "bez zapsané platby"}`}><i /><span>{m.nazev}</span></div>;
                })}
              </div>
            )}
          <dl className="ow-fakta" style={{ borderTop: "1px solid var(--ow-line-soft)" }}>
            <div><dt>Přijato za 12 měsíců</dt><dd>{prijato12 === null ? "–" : kc(prijato12)}</dd></div>
            <div><dt>Přístup do aplikace</dt><dd>{!pristup ? <span style={{ color: "var(--ow-bad)" }}>nemá – servis je jen pro čtení</span> : pristup.valid_until ? `do ${datum(pristup.valid_until)}` : "bez omezení"}{pristup?.zdroj ? ` · ${(NAZEV_ZDROJE[pristup.zdroj] ?? pristup.zdroj).toLowerCase()}` : ""}</dd></div>
            {p?.kredit ? <div><dt>Kredit</dt><dd>{kc(p.kredit)}</dd></div> : null}
          </dl>
        </section>

        <section className="ow-box" style={{ gridColumn: "span 7" }}>
          <div className="ow-box-hlava">Využívané funkce <span>{moduly.length === 0 ? "" : `${moduly.length} placených modulů`}</span><a className="ow-odkaz" href={odkaz("moduly")}>Předplatné a moduly</a></div>
          {moduly.length === 0 ? <Prazdno nadpis="Žádný placený modul" />
            : moduly.map((n) => {
              const f = an.data?.funkce.find((x) => x.funkce.narok?.includes(n.module));
              return (
                <div key={n.module} className="ow-row" style={{ minHeight: 38 }}>
                  <span className="ow-row-text"><b>{nazevModulu(n.module)}</b></span>
                  {typeof n.quota === "number" && <span className="ow-dim ow-num">limit {cislo(n.quota)}</span>}
                  {f && <span className="ow-dim ow-skryt-mobil" title={f.funkce.mira.definice} style={{ fontSize: 12 }}>{f.stav === "pouziva" ? "používá" : f.stav === "nenastaveno" ? "nedokončené nastavení" : f.stav === "bez_pouziti" ? "bez použití za 90 dní" : ""}</span>}
                  <span className="ow-stitek">{n.zdroj ? (NAZEV_ZDROJE[n.zdroj] ?? n.zdroj) : "povoleno"}</span>
                  <span className="ow-dim ow-num" style={{ width: 96, textAlign: "right" }}>{n.valid_until ? `do ${datum(n.valid_until)}` : "trvale"}</span>
                </div>
              );
            })}
          <div className="ow-box-pata ow-dim" style={{ fontSize: 12 }}><span>Použití je doložené za posledních 90 dní. Všechny funkce včetně základních najdete v záložce <a href={odkaz("analytika")} style={{ color: "var(--accent)" }}>Aktivita</a>.</span></div>
        </section>

        <section className="ow-box" style={{ gridColumn: "span 6" }}>
          <div className="ow-box-hlava">Tým a pobočky<a className="ow-odkaz" href={odkaz("tym")}>Spravovat</a></div>
          {profilNedostupny ? <p className="ow-hlaska" style={{ margin: 14 }}>{profilNedostupny}</p> : !profil ? <div style={{ padding: 14 }}><Skelet sirka={200} /></div> : (
            <dl className="ow-fakta">
              <div><dt>Aktivní členové</dt><dd className="ow-num">{profil.aktivita.clenu}{limitClenu !== null ? ` z ${limitClenu}` : ""}{profil.aktivita.pozastavenych ? <span className="ow-dim"> · {profil.aktivita.pozastavenych} pozastavených</span> : null}</dd></div>
              <div><dt>Pobočky</dt><dd className="ow-num">{profil.pobocky.length}{limitPobocek !== null ? ` z ${limitPobocek}` : ""}{profil.pobocky.length ? <span className="ow-dim"> · {profil.pobocky.slice(0, 3).map((b) => b.nazev).join(", ")}{profil.pobocky.length > 3 ? "…" : ""}</span> : null}</dd></div>
              <div><dt>Poslední přihlášení člena</dt><dd>{profil.aktivita.posledniPrihlaseni ? predCasem(profil.aktivita.posledniPrihlaseni, ted) : <span className="ow-dim">neevidováno</span>}</dd></div>
            </dl>
          )}
        </section>

        <section className="ow-box" style={{ gridColumn: "span 6" }}>
          <div className="ow-box-hlava">Integrace<a className="ow-odkaz" href={odkaz("tym")}>Detail</a></div>
          {profilNedostupny ? <p className="ow-hlaska" style={{ margin: 14 }}>{profilNedostupny}</p> : !integrace ? <div style={{ padding: 14 }}><Skelet sirka={200} /></div>
            : integrace.filter((i) => i.aktivni || i.narok).length === 0 ? <Prazdno nadpis="Bez integrací">Servis nemá zapnutou žádnou integraci.</Prazdno>
            : integrace.filter((i) => i.aktivni || i.narok).map((i) => (
              <div key={i.id} className="ow-row" style={{ minHeight: 38 }}>
                <span className="ow-row-text"><b>{i.nazev}</b><small>{i.konfigurace}</small></span>
                <span className="ow-dim ow-num ow-skryt-mobil" style={{ fontSize: 12 }}>{i.posledniUspech ? predCasem(i.posledniUspech, ted) : "neevidováno"}</span>
                <Stav ton={i.ton}>{i.chyba ? "chyba" : i.aktivni ? "aktivní" : "nezapnuto"}</Stav>
              </div>
            ))}
        </section>

        <section className="ow-box" style={{ gridColumn: "span 6" }}>
          <div className="ow-box-hlava">Technický stav <span>{chyby.length === 0 ? "" : `${chyby.reduce((a, c) => a + c.pocet, 0)} chyb za 24 h`}</span>{chyby.length > 0 && <a className="ow-odkaz" href={sestavHash({ sekce: "provoz", cast: "chyby" })}>Všechny chyby</a>}</div>
          {chyby.length === 0 ? <Prazdno nadpis="Bez chyb">Za posledních 24 hodin aplikace u servisu nic nehlásila.</Prazdno>
            : chyby.slice(0, 5).map((ch) => (
              <div key={ch.kod} className="ow-row">
                <span className="ow-row-text"><b className="ow-mono">{ch.kod}</b><small>{predCasem(ch.posledni, ted)}{ch.verze.length ? ` · verze ${ch.verze.join(", ")}` : ""}</small></span>
                <span className="ow-num" style={{ fontWeight: 550 }}>{ch.pocet}×</span>
              </div>
            ))}
          {verze.length > 0 && <div className="ow-box-pata ow-dim" style={{ fontSize: 12 }}>Verze aplikace z hlášených chyb: {verze.join(", ")}</div>}
        </section>

        {(Ukoly || Prilezitosti) && (
          <div style={{ gridColumn: "span 6", display: "grid", gap: 16 }}>
            {Ukoly && <Ukoly {...slotProps} />}
            {Prilezitosti && <Prilezitosti {...slotProps} />}
          </div>
        )}
      </div>

      {Historie && <div style={{ marginTop: 16 }}><Historie {...slotProps} /></div>}
    </>
  );
}
