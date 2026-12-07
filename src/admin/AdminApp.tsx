import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAuth } from "../auth/AuthProvider";
import { useIsRootOwner } from "../hooks/useIsRootOwner";
import { Login } from "../components/Login";
import { useAdminData } from "./data";
import { sestavUkoly, souhrnServisu } from "./prehled";
import { NAZEV_SEKCE, SEKCE, parseCestu, sestavHash, type Cesta, type Sekce } from "./smerovani";
import { Paleta } from "./Paleta";
import { Prehled } from "./obrazovky/Prehled";
import { Servisy } from "./obrazovky/Servisy";
import { DetailServisu } from "./obrazovky/DetailServisu";
import { Finance, Platforma, Provize, Provoz } from "./obrazovky/Sekce";
import { OwnerSettings } from "../pages/Settings/OwnerSettings";

const IKONY: Record<Sekce, ReactNode> = {
  prehled: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  servisy: <><rect x="3" y="4" width="18" height="6" rx="1.5" /><rect x="3" y="14" width="18" height="6" rx="1.5" /><path d="M7 7h.01M7 17h.01" /></>,
  provize: <><circle cx="7.5" cy="7.5" r="2.5" /><circle cx="16.5" cy="16.5" r="2.5" /><path d="M19 5 5 19" /></>,
  finance: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18M7 15h4" /></>,
  provoz: <path d="M3 12h4l3-8 4 16 3-8h4" />,
  platforma: <><path d="m12 3 9 5-9 5-9-5z" /><path d="m3 13 9 5 9-5" /></>,
};

function Ikona({ children }: { children: ReactNode }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
}

function useCesta(): Cesta {
  const [cesta, setCesta] = useState(() => parseCestu(window.location.hash));
  useEffect(() => {
    const zmena = () => setCesta(parseCestu(window.location.hash));
    window.addEventListener("hashchange", zmena);
    return () => window.removeEventListener("hashchange", zmena);
  }, []);
  return cesta;
}

const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

export function AdminApp() {
  const { session, initializing } = useAuth();
  const jeMajitel = useIsRootOwner();

  if (initializing) return <div className="ad-stred">Načítám…</div>;
  if (!session) return <Login onLogin={() => {}} />;
  if (!jeMajitel) {
    return (
      <div className="ad-stred">
        <div>
          <b>Tahle stránka je jen pro správce Jobi</b>
          Jste přihlášeni jako {session.user.email ?? "uživatel servisu"}.
          <div style={{ marginTop: 16 }}><a className="ad-btn" data-hlavni href="/servis/">Otevřít Jobi</a></div>
        </div>
      </div>
    );
  }
  return <Admin />;
}

function Admin() {
  const cesta = useCesta();
  const data = useAdminData(true);
  const [paleta, setPaleta] = useState(false);
  const hlavni = useRef<HTMLElement>(null);

  const ted = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  const souhrny = useMemo(() => {
    const platby = new Map(data.platby.map((p) => [p.serviceId, p]));
    return data.servisy.map((s) => souhrnServisu(s, data.naroky, platby.get(s.service_id), ted));
  }, [data.servisy, data.naroky, data.platby, ted]);
  const ukoly = useMemo(() => sestavUkoly(data, ted), [data, ted]);
  const nalehavych = ukoly.filter((u) => u.ton !== "klid").length;
  const servisyProPanely = useMemo(() => data.servisy.map((s) => ({ ...s, role: s.role ?? "owner" })), [data.servisy]);

  useEffect(() => {
    const klavesa = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPaleta((p) => !p); }
    };
    window.addEventListener("keydown", klavesa);
    return () => window.removeEventListener("keydown", klavesa);
  }, []);

  const vybrany = cesta.servis && cesta.servis !== "novy" ? souhrny.find((s) => s.id === cesta.servis) : undefined;
  const klicObrazovky = `${cesta.sekce}/${cesta.servis ?? ""}`;
  useEffect(() => { hlavni.current?.scrollTo({ top: 0 }); }, [klicObrazovky]);
  useEffect(() => {
    document.title = `${vybrany?.nazev ?? NAZEV_SEKCE[cesta.sekce]} – Jobi admin`;
  }, [cesta.sekce, vybrany?.nazev]);

  let obsah: ReactNode;
  if (cesta.sekce === "prehled") obsah = <Prehled data={data} souhrny={souhrny} onObnov={() => void data.obnov()} />;
  else if (cesta.sekce === "servisy" && cesta.servis && cesta.servis !== "novy") {
    obsah = <DetailServisu id={cesta.servis} zalozka={cesta.zalozka ?? "souhrn"} souhrn={vybrany} data={data} servisy={servisyProPanely} obnov={data.obnov} />;
  } else if (cesta.sekce === "servisy") {
    obsah = (
      <>
        <Servisy souhrny={souhrny} nacitam={data.nacitam} />
        {cesta.servis === "novy" && (
          <OwnerSettings jen="zalozeni" services={servisyProPanely} refreshServices={data.obnov} onZavrit={() => { window.location.hash = sestavHash({ sekce: "servisy" }); }} />
        )}
      </>
    );
  } else if (cesta.sekce === "provize") obsah = <Provize servisy={servisyProPanely} />;
  else if (cesta.sekce === "finance") obsah = <Finance zalozka={cesta.zalozka} />;
  else if (cesta.sekce === "provoz") obsah = <Provoz zalozka={cesta.zalozka} />;
  else obsah = <Platforma zalozka={cesta.zalozka} servisy={servisyProPanely} />;

  return (
    <div className="ad">
      <nav className="ad-nav" aria-label="Jobi admin">
        <div className="ad-znacka">Jobi <small>admin</small></div>
        <button type="button" className="ad-hledat" onClick={() => setPaleta(true)} aria-label="Hledat servis nebo obrazovku">
          <Ikona><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></Ikona>
          <span>Hledat</span>
          <kbd>{MAC ? "⌘K" : "Ctrl K"}</kbd>
        </button>
        {SEKCE.map((s) => (
          <a key={s} className="ad-polozka" href={sestavHash({ sekce: s })} aria-current={cesta.sekce === s ? "page" : undefined}>
            <Ikona>{IKONY[s]}</Ikona>
            {NAZEV_SEKCE[s]}
            {s === "prehled" && nalehavych > 0 && (
              <span className="ad-pocet" data-ton={ukoly.some((u) => u.ton === "problem") ? undefined : "pozor"} aria-label={`${nalehavych} k vyřízení`}>{nalehavych}</span>
            )}
          </a>
        ))}
        <div className="ad-nav-pata">
          <a className="ad-polozka" href="/servis/">
            <Ikona><path d="M15 6 9 12l6 6" /></Ikona>
            Zpět do Jobi
          </a>
        </div>
      </nav>
      <main className="ad-main" ref={hlavni}>
        <div className="ad-obsah" key={klicObrazovky}>{obsah}</div>
      </main>
      {paleta && <Paleta servisy={souhrny} onZavrit={() => setPaleta(false)} />}
    </div>
  );
}
