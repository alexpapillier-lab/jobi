import { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useAuth } from "../auth/AuthProvider";
import { useIsRootOwner } from "../hooks/useIsRootOwner";
import { Login } from "../components/Login";
import { useAdminData, type AdminData } from "./data";
import { sestavSouhrny, sestavUkoly } from "./prehled";
import { CASTI, MOBIL_DALSI, MOBIL_LISTA, NAZEV_SEKCE, ZALOZKY_SERVISU, kodPozvanky, parseCestu, sestavHash, type Cesta, type Sekce } from "./smerovani";
import { JaProvider, useAdminJa } from "./lide/ja";
import { castiProJa, sekceProJa, smi, smiNaAdresu, type Ja } from "./lide/pravomoci";
import { nastavRezimCrm } from "./crm/data";
import { Pozvanka } from "./lide/Pozvanka";
import { DetailPozvaneho, PrehledPozvaneho, ServisyPozvaneho } from "./lide/Pozvany";
import { Ikona, Skelet } from "./ui";
import { Paleta } from "./Paleta";
import { Prehled } from "./obrazovky/Prehled";
import { Servisy } from "./obrazovky/Servisy";
import { ZalozeniServisu } from "./servis/ZalozeniServisu";
import { useUkolyEkonomiky } from "./ekonomika/ukoly";
import { Live } from "./obrazovky/Live";
import { Adopce } from "./obrazovky/Adopce";
import { Onboarding } from "./obrazovky/Onboarding";
import { ZdraviSCrm } from "./crm/proAnalytikuUi";
import { useKontext } from "./analytika/hooky";
import { jeDemo } from "./demoRezim";
import { Prazdno } from "./ui";
import { ZapisPlatbyProvider } from "./finance/ZapisPlatby";
import { ObchodObrazovka } from "./crm/ObchodObrazovka";
import { usePropojeniCrm } from "./crm/ukoly";
import "./crm/sloty";
import { OblibeneVNavigaci } from "./crm/Oblibene";

// Těžké obrazovky se načítají až při otevření (vlastní chunky): detail servisu,
// peníze (s původními panely ze src/pages/Settings), Provoz a Růst. Pro Přehled,
// seznam servisů ani ⌘K nejsou potřeba (jobi-interni:docs/OWNER_2_VYKON.md). Po vykreslení
// Přehledu se v klidu stáhnou na pozadí, takže první otevření na síť nečeká.
const LINE = {
  Ekonomika: () => import("./obrazovky/Ekonomika"),
  Provize: () => import("./provize/Provize"),
  Puvodni: () => import("./obrazovky/Puvodni"),
  Porovnani: () => import("./rust/Porovnani"),
  Feedback: () => import("./rust/Feedback"),
  Oznameni: () => import("./rust/Oznameni"),
  Report: () => import("./rust/Report"),
  Provoz: () => import("./provoz/Provoz"),
  DetailServisu: () => import("./obrazovky/DetailServisu"),
  Platby: () => import("./obrazovky/Platby"),
  Faktury: () => import("./obrazovky/Faktury"),
  Lide: () => import("./lide/Lide"),
};
const Ekonomika = lazy(() => LINE.Ekonomika().then((m) => ({ default: m.Ekonomika })));
const Provize = lazy(() => LINE.Provize().then((m) => ({ default: m.Provize })));
const PuvodniPanel = lazy(() => LINE.Puvodni().then((m) => ({ default: m.PuvodniPanel })));
const Porovnani = lazy(() => LINE.Porovnani().then((m) => ({ default: m.Porovnani })));
const Feedback = lazy(() => LINE.Feedback().then((m) => ({ default: m.Feedback })));
const Oznameni = lazy(() => LINE.Oznameni().then((m) => ({ default: m.Oznameni })));
const Report = lazy(() => LINE.Report().then((m) => ({ default: m.Report })));
const Provoz = lazy(() => LINE.Provoz().then((m) => ({ default: m.Provoz })));
const DetailServisu = lazy(() => LINE.DetailServisu().then((m) => ({ default: m.DetailServisu })));
const Platby = lazy(() => LINE.Platby().then((m) => ({ default: m.Platby })));
const Faktury = lazy(() => LINE.Faktury().then((m) => ({ default: m.Faktury })));
const Lide = lazy(() => LINE.Lide().then((m) => ({ default: m.Lide })));

/** Stáhne líně načítané obrazovky v klidu na pozadí (nejdřív detail a platby – nejčastější další krok). */
function predNactiObrazovky(): () => void {
  const nacti = () => { for (const f of Object.values(LINE)) void f().catch(() => { /* zkusí se znovu při otevření */ }); };
  if (typeof window.requestIdleCallback === "function") { const id = window.requestIdleCallback(nacti, { timeout: 3000 }); return () => window.cancelIdleCallback(id); }
  const t = window.setTimeout(nacti, 1500);
  return () => window.clearTimeout(t);
}

const IKONY: Record<Sekce, ReactNode> = {
  prehled: <><rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" /></>,
  servisy: <><path d="M3 9.5 12 4l9 5.5" /><path d="M5 10v9h14v-9" /><path d="M10 19v-5h4v5" /></>,
  obchod: <><path d="M4 5h16l-6 7v6l-4 2v-8z" /></>,
  analytika: <><path d="M4 19V9" /><path d="M10 19V5" /><path d="M16 19v-7" /><path d="M21 19H3" /></>,
  penize: <><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10.5h18" /><path d="M7 15h3" /></>,
  oznameni: <><path d="M4 10v4h3l6 4V6l-6 4z" /><path d="M17 9.5a3.5 3.5 0 0 1 0 5" /></>,
  lide: <><circle cx="9" cy="8.5" r="3.2" /><path d="M3 19.5c.6-3.2 3-5 6-5s5.4 1.8 6 5" /><path d="M16 5.6a3.2 3.2 0 0 1 0 5.8M18 14.9c1.7.7 2.7 2.3 3 4.6" /></>,
  provoz: <path d="M3 12h4l3-7 4 14 3-7h4" />,
  nastaveni: <><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></>,
};

function useCesta(): Cesta {
  const [cesta, setCesta] = useState(() => parseCestu(window.location.hash));
  useEffect(() => {
    const zmena = () => setCesta(parseCestu(window.location.hash));
    window.addEventListener("hashchange", zmena);
    return () => window.removeEventListener("hashchange", zmena);
  }, []);
  return cesta;
}

/** Obrazovky růstu (proud D) – v ukázkovém režimu nemají data. */
const RUST = new Set(["zdravi", "porovnani", "feedback", "report"]);
const hashOdber = (f: () => void) => { window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); };
/** Pro pozvaného: zdroje jen pro vlastníka se vůbec nečtou (hooky dostanou „nenačtená“ data). */
const PRAZDNA_DATA: AdminData = { servisy: [], naroky: [], platby: [], chyby: [], sms: null, fakturace: null, zakazky: null, pobocek: null, selhalo: {}, nacteno: null, nacitam: false };
const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

export function AdminApp() {
  const { session, initializing } = useAuth();
  const jeMajitel = useIsRootOwner();
  const stavJa = useAdminJa(session?.user?.id ?? null, jeMajitel);
  const pozvanka = useSyncExternalStore(hashOdber, () => kodPozvanky(window.location.hash));

  // Ukázkový režim (jen vývojový server) nepotřebuje přihlášení: data jsou
  // smyšlená a požadavky na backend blokuje demoRezim.ts.
  if (jeDemo()) return stavJa.ja ? <Owner ja={stavJa.ja} email="vlastnik@ukazka.test" /> : null;
  if (initializing) return <div className="ow ow-stred" style={{ display: "grid" }}>Načítám…</div>;
  if (!session) {
    return (
      <>
        {pozvanka && <p className="al-pred-prihlasenim" role="status">Máte pozvánku do správy jobi. Přihlaste se účtem jobi se stejným e-mailem, na který pozvánka přišla – účet si případně nejdřív založte.</p>}
        <Login onLogin={() => {}} />
      </>
    );
  }
  if (stavJa.nacitam) return <div className="ow ow-stred" style={{ display: "grid" }}>Ověřuji přístup…</div>;
  // Pozvánku přijímá účet, který do adminu ještě nesmí (vlastník ani už přijatý ji nepotřebují).
  if (pozvanka && !stavJa.ja) return <Pozvanka kod={pozvanka} email={session.user.email ?? null} onPrijato={stavJa.obnov} />;
  // Pozvaný bez dvoufázového ověření: server mu nevydá nic, tady se dozví proč a co s tím.
  if (!stavJa.ja && stavJa.potreba2fa) {
    return (
      <div className="ow ow-stred" style={{ display: "grid" }}>
        <div>
          <b>Zapněte si dvoufázové ověření</b>
          Do správy jobi se dostanete jen s účtem chráněným dvoufázovým ověřením. Zapnete ho v jobi:
          Nastavení → Můj účet → Přihlášení a zabezpečení. Potom se odhlaste, přihlaste znovu (s kódem z aplikace) a vraťte se sem.
          <div style={{ marginTop: 16, display: "flex", gap: 8, justifyContent: "center" }}>
            <button type="button" className="ow-btn" onClick={stavJa.obnov}>Už ho mám, zkusit znovu</button>
            <a className="ow-btn" data-hlavni href="/servis/">Otevřít Jobi</a>
          </div>
        </div>
      </div>
    );
  }
  // Skrytí rozhraní není ochrana: každé čtení i zápis znovu ověřuje databáze
  // (RLS, je_root_owner, admin_smi) a edge funkce. Tohle jen ušetří zmatek cizímu účtu.
  if (!stavJa.ja) {
    return (
      <div className="ow ow-stred" style={{ display: "grid" }}>
        <div>
          <b>Tahle stránka je jen pro lidi ze správy jobi</b>
          Jste přihlášeni jako {session.user.email ?? "uživatel servisu"}.
          {stavJa.chyba && <p className="ow-hlaska" data-ton="pozor" style={{ marginTop: 12 }}>{stavJa.chyba}</p>}
          <div style={{ marginTop: 16, display: "flex", gap: 8, justifyContent: "center" }}>
            {stavJa.chyba && <button type="button" className="ow-btn" onClick={stavJa.obnov}>Zkusit znovu</button>}
            <a className="ow-btn" data-hlavni href="/servis/">Otevřít Jobi</a>
          </div>
        </div>
      </div>
    );
  }
  return <Owner ja={stavJa.ja} email={session.user.email ?? null} />;
}

function Owner({ ja, email }: { ja: Ja; email: string | null }) {
  const cesta = useCesta();
  const data = useAdminData(true, ja);
  const vlastnik = ja.vlastnik;
  const sekce = useMemo(() => sekceProJa(ja), [ja]);
  /** Sekce, které na telefonu nejsou ve spodní liště (5 položek), jen v listu „Další“. */
  const vDalsim = sekce.filter((s) => !MOBIL_LISTA.includes(s));
  const smim = smiNaAdresu(ja, cesta.sekce, cesta.cast);
  const kontext = useKontext(data);
  const [paleta, setPaleta] = useState(false);
  const [dalsi, setDalsi] = useState(false);
  const hlavni = useRef<HTMLElement>(null);

  const ted = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  const souhrny = useMemo(() => sestavSouhrny(data, ted), [data, ted]);
  // Úkoly z nákladů čtou tabulky jen pro vlastníka – pozvanému se nenačítají (PRAZDNA_DATA se nikdy „nenačtou“).
  const ukolyNakladu = useUkolyEkonomiky(vlastnik ? data : PRAZDNA_DATA);
  // CRM potřebuje data i souhrny servisů (obrazovky Obchodu je čtou odsud). Pozvaný čte přes
  // funkce crm_*_cti (částky a kontakty podle pravomocí), bez „obchod“ se nečte nic.
  nastavRezimCrm({ pozvany: !vlastnik, obchod: smi(ja, "obchod"), kontakty: smi(ja, "kontakty") });
  const ukolyCrm = usePropojeniCrm(data, souhrny);
  const ukoly = useMemo(() => [...sestavUkoly(data, souhrny, ted), ...ukolyNakladu, ...ukolyCrm], [data, souhrny, ted, ukolyNakladu, ukolyCrm]);
  const nalehavych = ukoly.filter((u) => u.ton !== "klid").length;
  const servisyProPanely = useMemo(() => data.servisy.map((s) => ({ ...s, role: s.role ?? "owner" })), [data.servisy]);

  useEffect(() => (vlastnik ? predNactiObrazovky() : undefined), [vlastnik]);
  useEffect(() => {
    // Rychlý skok (⌘K) hledá i ve fakturách a nabízí zápis platby – jen pro vlastníka.
    if (!vlastnik) return;
    const klavesa = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPaleta((p) => !p); }
    };
    window.addEventListener("keydown", klavesa);
    return () => window.removeEventListener("keydown", klavesa);
  }, [vlastnik]);

  const vybrany = cesta.servis && cesta.servis !== "novy" ? souhrny.find((s) => s.id === cesta.servis) : undefined;
  const cast = cesta.cast ? CASTI[cesta.sekce].find((c) => c.id === cesta.cast) : undefined;
  const klicObrazovky = `${cesta.sekce}/${cesta.cast ?? ""}/${cesta.servis ?? ""}`;
  useEffect(() => { hlavni.current?.scrollTo({ top: 0 }); }, [klicObrazovky]);
  useEffect(() => {
    if (!dalsi) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setDalsi(false); };
    // Přechod jinam (i tlačítkem Zpět) list zavře.
    const zavri = () => setDalsi(false);
    window.addEventListener("keydown", esc);
    window.addEventListener("hashchange", zavri);
    return () => { window.removeEventListener("keydown", esc); window.removeEventListener("hashchange", zavri); };
  }, [dalsi]);
  useEffect(() => {
    document.title = `${vybrany?.nazev ?? cast?.nazev ?? NAZEV_SEKCE[cesta.sekce]} – Jobi admin`;
  }, [cesta.sekce, cast?.nazev, vybrany?.nazev]);

  let obsah: ReactNode;
  if (!smim) obsah = <div className="ow-box"><Prazdno nadpis="Sem nemáte přístup">Tuhle část správy vidí jen vlastník jobi, nebo na ni nemáte pravomoc. <a className="ow-odkaz" href={sestavHash({ sekce: "prehled" })}>Zpět na přehled</a></Prazdno></div>;
  // Pozvaný člověk má vlastní, jednodušší Přehled, seznam a detail servisu: obrazovky vlastníka
  // stojí na penězích a správě, které pozvanému server nevydá.
  else if (!vlastnik && cesta.sekce === "prehled") obsah = <PrehledPozvaneho data={data} souhrny={souhrny} />;
  else if (!vlastnik && cesta.sekce === "servisy" && cesta.servis && cesta.servis !== "novy") obsah = <DetailPozvaneho id={cesta.servis} souhrn={vybrany} data={data} obnov={data.obnov} />;
  else if (!vlastnik && cesta.sekce === "servisy") obsah = <ServisyPozvaneho cesta={cesta} souhrny={souhrny} data={data} />;
  else if (cesta.sekce === "prehled") obsah = <Prehled data={data} souhrny={souhrny} ukoly={ukoly} />;
  else if (cesta.sekce === "servisy" && cesta.servis && cesta.servis !== "novy") {
    obsah = <DetailServisu id={cesta.servis} zalozka={cesta.zalozka ?? "souhrn"} souhrn={vybrany} data={data} servisy={servisyProPanely} obnov={data.obnov} cesta={cesta} kontext={kontext} />;
  } else if (cesta.sekce === "servisy") {
    obsah = (
      <>
        <Servisy cesta={cesta} souhrny={souhrny} data={data} />
        {cesta.servis === "novy" && !jeDemo() && (
          <ZalozeniServisu poZalozeni={data.obnov} onZavrit={() => { window.location.hash = sestavHash({ sekce: "servisy" }); }} />
        )}
      </>
    );
  } else if (cesta.sekce === "obchod") obsah = <ObchodObrazovka cesta={cesta} souhrny={souhrny} data={data} />;
  else if (cesta.sekce === "analytika" && cesta.cast === "live") obsah = <Live cesta={cesta} souhrny={souhrny} />;
  else if (cesta.sekce === "analytika" && cesta.cast === "adopce") obsah = <Adopce cesta={cesta} souhrny={souhrny} data={data} kontext={kontext} />;
  else if (cesta.sekce === "analytika" && cesta.cast === "onboarding") obsah = <Onboarding souhrny={souhrny} data={data} />;
  else if (cesta.sekce === "analytika" && RUST.has(cesta.cast ?? "") && jeDemo()) obsah = <div className="ow-box"><Prazdno nadpis="V ukázkovém režimu nedostupné">Tahle obrazovka počítá ze serverových agregací nad ostrými daty, ukázková data je nemají.</Prazdno></div>;
  else if (cesta.sekce === "analytika" && cesta.cast === "zdravi") obsah = <ZdraviSCrm cesta={cesta} souhrny={souhrny} data={data} kontext={kontext} />;
  else if (cesta.sekce === "analytika" && cesta.cast === "porovnani") obsah = <Porovnani cesta={cesta} souhrny={souhrny} data={data} />;
  else if (cesta.sekce === "analytika" && cesta.cast === "feedback") obsah = <Feedback cesta={cesta} souhrny={souhrny} data={data} />;
  else if (cesta.sekce === "analytika" && cesta.cast === "report") obsah = <Report cesta={cesta} souhrny={souhrny} data={data} kontext={kontext} />;
  else if (cesta.sekce === "penize" && cesta.cast === "platby") obsah = <Platby cesta={cesta} data={data} />;
  else if (cesta.sekce === "penize" && cesta.cast === "faktury") obsah = <Faktury cesta={cesta} data={data} servisy={servisyProPanely} />;
  else if (cesta.sekce === "penize" && cesta.cast === "ekonomika") obsah = <Ekonomika data={data} souhrny={souhrny} cesta={cesta} />;
  else if (cesta.sekce === "penize" && cesta.cast === "provize") obsah = <Provize cesta={cesta} data={data} servisy={servisyProPanely} />;
  else if (cesta.sekce === "provoz") obsah = <Provoz cesta={cesta} data={data} servisy={servisyProPanely} />;
  else if (cesta.sekce === "oznameni") obsah = jeDemo()
    ? <div className="ow-box"><Prazdno nadpis="V ukázkovém režimu nedostupné">Oznámení pracují s ostrými daty, ukázková data je nemají.</Prazdno></div>
    : <Oznameni cesta={cesta} souhrny={souhrny} data={data} />;
  else if (cesta.sekce === "lide") obsah = <Lide souhrny={souhrny} vlastnikEmail={email} />;
  else obsah = jeDemo()
    ? <div className="ow-box"><Prazdno nadpis="V ukázkovém režimu nedostupné">Tahle obrazovka zatím používá původní panel, který pracuje jen s ostrými daty. V ukázkovém režimu je proto vypnutá.</Prazdno></div>
    : <PuvodniPanel sekce={cesta.sekce} cast={cesta.cast ?? ""} servisy={servisyProPanely} />;

  // Levý panel má jen hlavní sekce; podstránky sekce jsou jako záložky nahoře na stránce.
  const polozka = (s: Sekce) => (
    <a key={s} className={`ow-nav-item${vDalsim.includes(s) ? " ow-v-dalsim" : ""}`} href={sestavHash({ sekce: s })} aria-current={cesta.sekce === s ? "page" : undefined}>
      <Ikona>{IKONY[s]}</Ikona>
      {NAZEV_SEKCE[s]}
      {s === "prehled" && vlastnik && nalehavych > 0 && (
        <span className="ow-count" data-ton={ukoly.some((u) => u.ton === "problem") ? "problem" : undefined} aria-label={`${nalehavych} k vyřízení`}>{nalehavych}</span>
      )}
    </a>
  );

  return (
    <div className="ow">
    <JaProvider value={ja}>
    <ZapisPlatbyProvider data={data} poZapisu={() => void data.obnov()}>
      <nav className="ow-side" aria-label="Jobi admin">
        <div className="ow-brand"><img src={`${import.meta.env.BASE_URL}logos/logopic.svg`} alt="" />Jobi <span>admin</span></div>
        {vlastnik && (
          <button type="button" className="ow-search" onClick={() => setPaleta(true)} aria-label="Hledat servis nebo obrazovku">
            <Ikona><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></Ikona>
            <span>Hledat…</span>
            <kbd className="ow-kbd">{MAC ? "⌘K" : "Ctrl K"}</kbd>
          </button>
        )}
        {sekce.filter((s) => s === "prehled" || s === "servisy").map(polozka)}
        {vlastnik && <OblibeneVNavigaci servisy={souhrny} aktivni={cesta.servis ?? null} />}
        {sekce.filter((s) => s !== "prehled" && s !== "servisy").map(polozka)}
        {vDalsim.length > 0 && (
          <button type="button" className="ow-nav-item ow-jen-mobil ow-dalsi-btn" aria-expanded={dalsi} aria-haspopup="dialog" aria-current={vDalsim.includes(cesta.sekce) ? "page" : undefined} onClick={() => setDalsi(true)}>
            <Ikona><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></Ikona>
            Další
          </button>
        )}
        <div className="ow-side-foot">
          {!vlastnik && <div className="al-kdo-jsem" title="Vidíte jen to, co vám vlastník jobi zpřístupnil."><b>{ja.jmeno ?? email ?? "Pozvaný"}</b><small>omezený přístup</small></div>}
          <a className="ow-nav-item" href="/servis/"><Ikona><path d="M15 6 9 12l6 6" /></Ikona>Zpět do Jobi</a>
        </div>
      </nav>
      <main className="ow-main" ref={hlavni}>
        <header className="ow-top">
          <div className="ow-crumbs">
            {cesta.sekce === "servisy" && vybrany ? (
              <><a href={sestavHash({ sekce: "servisy" })}>Servisy</a><i>/</i><b>{vybrany.nazev}</b>{cesta.zalozka && cesta.zalozka !== "souhrn" && <><i>/</i><span>{ZALOZKY_SERVISU.find((z) => z.id === cesta.zalozka)?.nazev}</span></>}</>
            ) : cast ? (
              <><span>{NAZEV_SEKCE[cesta.sekce]}</span><i>/</i><b>{cast.nazev}</b></>
            ) : <b>{NAZEV_SEKCE[cesta.sekce]}</b>}
          </div>
          <div className="ow-top-akce">
            {vlastnik && (
              <button type="button" className="ow-btn ow-jen-mobil" data-tichy data-ikona onClick={() => setPaleta(true)} aria-label="Hledat servis, zájemce, fakturu nebo obrazovku" title="Hledat">
                <Ikona><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></Ikona>
              </button>
            )}
            <button type="button" className="ow-btn" data-tichy data-ikona onClick={() => void data.obnov()} disabled={data.nacitam} aria-label="Obnovit data" title={data.nacteno ? `Obnovuje se samo každou minutu (naposledy ${data.nacteno.toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" })})` : "Obnovit data"}>
              <Ikona><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></Ikona>
            </button>
          </div>
        </header>
        <div className="ow-page" key={klicObrazovky} data-uzka={cesta.sekce === "prehled" || cesta.sekce === "lide" || (cesta.sekce === "servisy" && !!cesta.servis) ? "" : undefined}>
          {!vybrany && smim && <PodnavigaceSekce sekce={cesta.sekce} cast={cesta.cast} casti={castiProJa(cesta.sekce, ja)} />}
          <Suspense fallback={<div className="ow-box"><div className="ow-row"><Skelet sirka={240} /></div></div>}>{obsah}</Suspense>
        </div>
      </main>
      {paleta && vlastnik && <Paleta servisy={souhrny} onZavrit={() => setPaleta(false)} />}
      {dalsi && (
        <div className="ow-sheet-pozadi" onClick={(e) => { if (e.target === e.currentTarget) setDalsi(false); }}>
          <div className="ow-sheet" role="dialog" aria-modal="true" aria-label="Všechny sekce">
            <div className="ow-sheet-uchyt" aria-hidden="true" />
            <div className="ow-sheet-hlava">
              <b>Všechny sekce</b>
              <button type="button" className="ow-btn" data-tichy data-ikona onClick={() => setDalsi(false)} aria-label="Zavřít" autoFocus>✕</button>
            </div>
            {MOBIL_DALSI.filter((s) => sekce.includes(s)).map((s) => (
              <section key={s} className="ow-sheet-sekce" aria-label={NAZEV_SEKCE[s]}>
                <div className="ow-sheet-nazev"><Ikona>{IKONY[s]}</Ikona>{NAZEV_SEKCE[s]}</div>
                <div className="ow-sheet-mrizka">
                  {castiProJa(s, ja).map((c) => (
                    <a key={c.id} className="ow-sheet-odkaz" href={sestavHash({ sekce: s, cast: c.id })} aria-current={cesta.sekce === s && cesta.cast === c.id ? "page" : undefined} onClick={() => setDalsi(false)}>{c.nazev}</a>
                  ))}
                  {/* Sekce bez podstránek (Oznámení, Lidé a pravomoci) má jediný odkaz. */}
                  {CASTI[s].length === 0 && <a className="ow-sheet-odkaz" href={sestavHash({ sekce: s })} aria-current={cesta.sekce === s ? "page" : undefined} onClick={() => setDalsi(false)}>Otevřít</a>}
                </div>
              </section>
            ))}
            <div className="ow-sheet-pata">
              {vlastnik && <button type="button" className="ow-btn" onClick={() => { setDalsi(false); setPaleta(true); }}>Hledat…</button>}
              <a className="ow-btn" href="/servis/">Zpět do Jobi</a>
            </div>
          </div>
        </div>
      )}
    </ZapisPlatbyProvider>
    </JaProvider>
    </div>
  );
}

/**
 * Podstránky aktuální sekce jako záložky nad obsahem (na počítači i na telefonu – levý panel
 * má jen hlavní sekce). Na telefonu se do čtyř položek vejdou vedle sebe; delší seznam
 * (Analytika, Provoz) se vodorovně posouvá a aktivní položka se posune do zorného pole.
 */
function PodnavigaceSekce({ sekce, cast, casti }: { sekce: Sekce; cast?: string; casti: readonly { id: string; nazev: string }[] }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (el && ref.current && ref.current.scrollWidth > ref.current.clientWidth) el.scrollIntoView({ block: "nearest", inline: "center" });
  }, [sekce, cast]);
  if (casti.length === 0) return null;
  return (
    <nav ref={ref} className="ow-podnav" data-posun={casti.length > 4 ? "" : undefined} aria-label={`Části sekce ${NAZEV_SEKCE[sekce]}`}>
      {casti.map((c) => <a key={c.id} href={sestavHash({ sekce, cast: c.id })} aria-current={cast === c.id ? "page" : undefined}>{c.nazev}</a>)}
    </nav>
  );
}
