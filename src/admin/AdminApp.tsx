import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAuth } from "../auth/AuthProvider";
import { useIsRootOwner } from "../hooks/useIsRootOwner";
import { Login } from "../components/Login";
import { useAdminData } from "./data";
import { sestavSouhrny, sestavUkoly } from "./prehled";
import { CASTI, MOBIL_DALSI, MOBIL_LISTA, NAZEV_SEKCE, SEKCE, ZALOZKY_SERVISU, parseCestu, sestavHash, type Cesta, type Sekce } from "./smerovani";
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
const RUST = new Set(["zdravi", "porovnani", "feedback", "oznameni", "report"]);
/** Sekce, které na telefonu nejsou ve spodní liště (5 položek), jen v listu „Další“. */
const V_DALSIM: readonly Sekce[] = SEKCE.filter((s) => !MOBIL_LISTA.includes(s));
const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

export function AdminApp() {
  const { session, initializing } = useAuth();
  const jeMajitel = useIsRootOwner();

  // Ukázkový režim (jen vývojový server) nepotřebuje přihlášení: data jsou
  // smyšlená a požadavky na backend blokuje demoRezim.ts.
  if (jeDemo()) return <Owner />;
  if (initializing) return <div className="ow ow-stred" style={{ display: "grid" }}>Načítám…</div>;
  if (!session) return <Login onLogin={() => {}} />;
  // Skrytí rozhraní není ochrana: každé čtení i zápis znovu ověřuje databáze
  // (RLS, je_root_owner) a edge funkce. Tohle jen ušetří zmatek cizímu účtu.
  if (!jeMajitel) {
    return (
      <div className="ow ow-stred" style={{ display: "grid" }}>
        <div>
          <b>Tahle stránka je jen pro správce Jobi</b>
          Jste přihlášeni jako {session.user.email ?? "uživatel servisu"}.
          <div style={{ marginTop: 16 }}><a className="ow-btn" data-hlavni href="/servis/">Otevřít Jobi</a></div>
        </div>
      </div>
    );
  }
  return <Owner />;
}

function Owner() {
  const cesta = useCesta();
  const data = useAdminData(true);
  const kontext = useKontext(data);
  const [paleta, setPaleta] = useState(false);
  const [dalsi, setDalsi] = useState(false);
  const hlavni = useRef<HTMLElement>(null);

  const ted = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  const souhrny = useMemo(() => sestavSouhrny(data, ted), [data, ted]);
  const ukolyNakladu = useUkolyEkonomiky(data);
  const ukolyCrm = usePropojeniCrm(data, souhrny);
  const ukoly = useMemo(() => [...sestavUkoly(data, souhrny, ted), ...ukolyNakladu, ...ukolyCrm], [data, souhrny, ted, ukolyNakladu, ukolyCrm]);
  const nalehavych = ukoly.filter((u) => u.ton !== "klid").length;
  const servisyProPanely = useMemo(() => data.servisy.map((s) => ({ ...s, role: s.role ?? "owner" })), [data.servisy]);

  useEffect(() => predNactiObrazovky(), []);
  useEffect(() => {
    const klavesa = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPaleta((p) => !p); }
    };
    window.addEventListener("keydown", klavesa);
    return () => window.removeEventListener("keydown", klavesa);
  }, []);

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
    document.title = `${vybrany?.nazev ?? cast?.nazev ?? NAZEV_SEKCE[cesta.sekce]} – Jobi Owner`;
  }, [cesta.sekce, cast?.nazev, vybrany?.nazev]);

  let obsah: ReactNode;
  if (cesta.sekce === "prehled") obsah = <Prehled data={data} souhrny={souhrny} ukoly={ukoly} />;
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
  else if (cesta.sekce === "analytika" && cesta.cast === "oznameni") obsah = <Oznameni cesta={cesta} souhrny={souhrny} data={data} />;
  else if (cesta.sekce === "analytika" && cesta.cast === "report") obsah = <Report cesta={cesta} souhrny={souhrny} data={data} kontext={kontext} />;
  else if (cesta.sekce === "penize" && cesta.cast === "platby") obsah = <Platby cesta={cesta} data={data} />;
  else if (cesta.sekce === "penize" && cesta.cast === "faktury") obsah = <Faktury cesta={cesta} data={data} servisy={servisyProPanely} />;
  else if (cesta.sekce === "penize" && cesta.cast === "ekonomika") obsah = <Ekonomika data={data} souhrny={souhrny} cesta={cesta} />;
  else if (cesta.sekce === "penize" && cesta.cast === "provize") obsah = <Provize cesta={cesta} data={data} servisy={servisyProPanely} />;
  else if (cesta.sekce === "provoz") obsah = <Provoz cesta={cesta} data={data} servisy={servisyProPanely} />;
  else obsah = jeDemo()
    ? <div className="ow-box"><Prazdno nadpis="V ukázkovém režimu nedostupné">Tahle obrazovka zatím používá původní panel, který pracuje jen s ostrými daty. V ukázkovém režimu je proto vypnutá.</Prazdno></div>
    : <PuvodniPanel sekce={cesta.sekce} cast={cesta.cast ?? ""} servisy={servisyProPanely} />;

  const polozka = (s: Sekce, c?: { id: string; nazev: string }) => (
    <a key={`${s}/${c?.id ?? ""}`} className={`ow-nav-item${c ? " ow-nav-sub" : ""}`} href={sestavHash({ sekce: s, cast: c?.id })} aria-current={cesta.sekce === s && (!c || cesta.cast === c.id) ? "page" : undefined}>
      {!c && <Ikona>{IKONY[s]}</Ikona>}
      {c ? c.nazev : NAZEV_SEKCE[s]}
      {s === "prehled" && nalehavych > 0 && (
        <span className="ow-count" data-ton={ukoly.some((u) => u.ton === "problem") ? "problem" : undefined} aria-label={`${nalehavych} k vyřízení`}>{nalehavych}</span>
      )}
    </a>
  );

  return (
    <div className="ow">
    <ZapisPlatbyProvider data={data} poZapisu={() => void data.obnov()}>
      <nav className="ow-side" aria-label="Jobi Owner">
        <div className="ow-brand"><img src={`${import.meta.env.BASE_URL}logos/logopic.svg`} alt="" />Jobi <span>Owner</span></div>
        <button type="button" className="ow-search" onClick={() => setPaleta(true)} aria-label="Hledat servis nebo obrazovku">
          <Ikona><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></Ikona>
          <span>Hledat…</span>
          <kbd className="ow-kbd">{MAC ? "⌘K" : "Ctrl K"}</kbd>
        </button>
        {polozka("prehled")}
        {polozka("servisy")}
        <OblibeneVNavigaci servisy={souhrny} aktivni={cesta.servis ?? null} />
        {(["obchod", "analytika", "penize", "provoz", "nastaveni"] as const).map((s) => (
          <div className="ow-nav-group" key={s}>
            <div className="ow-nav-label">{NAZEV_SEKCE[s]}</div>
            {/* Na telefonu jedna položka na sekci (méně časté sekce jsou v „Další“);
                podstránky jsou v záložkách obrazovky. */}
            <a className={`ow-nav-item ow-jen-mobil${V_DALSIM.includes(s) ? " ow-v-dalsim" : ""}`} href={sestavHash({ sekce: s })} aria-current={cesta.sekce === s ? "page" : undefined}><Ikona>{IKONY[s]}</Ikona>{NAZEV_SEKCE[s]}</a>
            {CASTI[s].map((c) => polozka(s, c))}
          </div>
        ))}
        <button type="button" className="ow-nav-item ow-jen-mobil ow-dalsi-btn" aria-expanded={dalsi} aria-haspopup="dialog" aria-current={V_DALSIM.includes(cesta.sekce) ? "page" : undefined} onClick={() => setDalsi(true)}>
          <Ikona><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></Ikona>
          Další
        </button>
        <div className="ow-side-foot">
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
            <button type="button" className="ow-btn ow-jen-mobil" data-tichy data-ikona onClick={() => setPaleta(true)} aria-label="Hledat servis, zájemce, fakturu nebo obrazovku" title="Hledat">
              <Ikona><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></Ikona>
            </button>
            {data.nacteno && <span className="ow-dim ow-num ow-skryt-mobil">Stav k {data.nacteno.toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" })}</span>}
            <button type="button" className="ow-btn" data-tichy data-ikona onClick={() => void data.obnov()} disabled={data.nacitam} aria-label="Obnovit data" title="Obnovit data">
              <Ikona><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></Ikona>
            </button>
          </div>
        </header>
        <div className="ow-page" key={klicObrazovky} data-uzka={cesta.sekce === "prehled" || (cesta.sekce === "servisy" && !!cesta.servis) ? "" : undefined}>
          {!vybrany && <PodnavigaceSekce sekce={cesta.sekce} cast={cesta.cast} />}
          <Suspense fallback={<div className="ow-box"><div className="ow-row"><Skelet sirka={240} /></div></div>}>{obsah}</Suspense>
        </div>
      </main>
      {paleta && <Paleta servisy={souhrny} onZavrit={() => setPaleta(false)} />}
      {dalsi && (
        <div className="ow-sheet-pozadi" onClick={(e) => { if (e.target === e.currentTarget) setDalsi(false); }}>
          <div className="ow-sheet" role="dialog" aria-modal="true" aria-label="Všechny sekce">
            <div className="ow-sheet-uchyt" aria-hidden="true" />
            <div className="ow-sheet-hlava">
              <b>Všechny sekce</b>
              <button type="button" className="ow-btn" data-tichy data-ikona onClick={() => setDalsi(false)} aria-label="Zavřít" autoFocus>✕</button>
            </div>
            {MOBIL_DALSI.map((s) => (
              <section key={s} className="ow-sheet-sekce" aria-label={NAZEV_SEKCE[s]}>
                <div className="ow-sheet-nazev"><Ikona>{IKONY[s]}</Ikona>{NAZEV_SEKCE[s]}</div>
                <div className="ow-sheet-mrizka">
                  {CASTI[s].map((c) => (
                    <a key={c.id} className="ow-sheet-odkaz" href={sestavHash({ sekce: s, cast: c.id })} aria-current={cesta.sekce === s && cesta.cast === c.id ? "page" : undefined} onClick={() => setDalsi(false)}>{c.nazev}</a>
                  ))}
                </div>
              </section>
            ))}
            <div className="ow-sheet-pata">
              <button type="button" className="ow-btn" onClick={() => { setDalsi(false); setPaleta(true); }}>Hledat…</button>
              <a className="ow-btn" href="/servis/">Zpět do Jobi</a>
            </div>
          </div>
        </div>
      )}
    </ZapisPlatbyProvider>
    </div>
  );
}

/**
 * Podstránky aktuální sekce na telefonu (na počítači jsou v levém panelu). Do čtyř položek
 * se vejdou vedle sebe; delší seznam (Analytika, Provoz) se vodorovně posouvá a aktivní
 * položka se posune do zorného pole – celý seznam je navíc v listu „Další“.
 */
function PodnavigaceSekce({ sekce, cast }: { sekce: Sekce; cast?: string }) {
  const ref = useRef<HTMLElement>(null);
  const casti = CASTI[sekce];
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (el && ref.current && ref.current.scrollWidth > ref.current.clientWidth) el.scrollIntoView({ block: "nearest", inline: "center" });
  }, [sekce, cast]);
  if (casti.length === 0) return null;
  return (
    <nav ref={ref} className="ow-podnav ow-jen-mobil" data-posun={casti.length > 4 ? "" : undefined} aria-label={`Části sekce ${NAZEV_SEKCE[sekce]}`}>
      {casti.map((c) => <a key={c.id} href={sestavHash({ sekce, cast: c.id })} aria-current={cast === c.id ? "page" : undefined}>{c.nazev}</a>)}
    </nav>
  );
}
