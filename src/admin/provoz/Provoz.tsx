/**
 * Sekce Provoz (proud C, body 11–18): rozcestník podstránek. Původní panely
 * (chyby, SMS, spotřeba) zůstávají dostupné jako záloha přes ?puvodni=1.
 */
import { useMemo } from "react";
import "./provoz.css";
import type { AdminData } from "../data";
import { Prazdno } from "../ui";
import { jeDemo } from "../demoRezim";
import { nastavParametry, type Cesta } from "../smerovani";
import { PuvodniPanel } from "../obrazovky/Puvodni";
import { StavJobi } from "./StavJobi";
import { CentrumChyb } from "./CentrumChyb";
import { DiagnostikaServisu } from "./DiagnostikaServisu";
import { ReleaseCenter } from "./ReleaseCenter";
import { FeatureFlagy } from "./FeatureFlagy";
import { SmsInfrastruktura } from "./SmsInfrastruktura";
import { Spotreba } from "./Spotreba";
import { Incidenty } from "./Incidenty";
import { Pojistky } from "./Pojistky";
import { Hlava } from "./prvky";

const S_PUVODNIM = ["chyby", "sms", "spotreba"];

export function Provoz({ cesta, data, servisy }: { cesta: Cesta; data: AdminData; servisy: { service_id: string; service_name: string; role: string }[] }) {
  const nazvy = useMemo(() => new Map(data.servisy.map((s) => [s.service_id, s.service_name])), [data.servisy]);
  const cast = cesta.cast ?? "stav";

  if (jeDemo()) {
    return <div className="ow-box"><Prazdno nadpis="V ukázkovém režimu nedostupné">Provozní centrum čte jen ostrá data (chyby, úlohy, SMS, zálohy). V ukázkovém režimu je proto vypnuté – nic se nepředstírá.</Prazdno></div>;
  }

  if (cesta.parametry?.puvodni === "1" && S_PUVODNIM.includes(cast)) {
    return (
      <>
        <p className="ow-hlaska pv-varovani" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          Původní panel z dřívějšího Owneru – záloha, funguje beze změny.
          <button type="button" className="ow-btn" data-maly onClick={() => nastavParametry(cesta, { puvodni: null })}>Zpět na nový pohled</button>
        </p>
        <PuvodniPanel sekce="provoz" cast={cast} servisy={servisy} />
      </>
    );
  }

  switch (cast) {
    case "chyby": return <CentrumChyb cesta={cesta} nazvy={nazvy} />;
    case "diagnostika": return <Diagnostika cesta={cesta} data={data} />;
    case "verze": return <ReleaseCenter nazvy={nazvy} />;
    case "flagy": return <FeatureFlagy data={data} nazvy={nazvy} />;
    case "sms": return <SmsInfrastruktura cesta={cesta} nazvy={nazvy} />;
    case "spotreba": return <Spotreba cesta={cesta} data={data} />;
    case "incidenty": return <Incidenty cesta={cesta} data={data} />;
    case "pojistky": return <Pojistky data={data} nazvy={nazvy} />;
    default: return <StavJobi />;
  }
}

/** Samostatná obrazovka diagnostiky: výběr servisu (?s=) a komponenta DiagnostikaServisu. */
function Diagnostika({ cesta, data }: { cesta: Cesta; data: AdminData }) {
  const vybrany = cesta.parametry?.s ?? "";
  const serazene = useMemo(() => data.servisy.slice().sort((a, b) => a.service_name.localeCompare(b.service_name, "cs")), [data.servisy]);
  return (
    <>
      <Hlava nazev="Diagnostika servisu" popis="Technický stav jednoho servisu na jednom místě a diagnostický report v Markdownu pro AI agenta – bez tokenů, klíčů, hesel, telefonů a obsahu zakázek či zpráv. Nic se nikam neodesílá." />
      <div className="pv-filtry">
        <select className="ow-input" value={vybrany} onChange={(e) => nastavParametry(cesta, { s: e.target.value || null })} aria-label="Servis" style={{ maxWidth: 360, flex: "1 1 260px" }}>
          <option value="">{data.nacitam && !data.servisy.length ? "Načítám servisy…" : "Vyber servis…"}</option>
          {serazene.map((s) => <option key={s.service_id} value={s.service_id}>{s.service_name}</option>)}
        </select>
      </div>
      {vybrany ? <DiagnostikaServisu key={vybrany} serviceId={vybrany} /> : <div className="ow-box"><Prazdno nadpis="Vyber servis">Diagnostika se načte až po výběru – nic se nenačítá dopředu.</Prazdno></div>}
    </>
  );
}
