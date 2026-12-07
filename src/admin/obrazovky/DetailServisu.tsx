import { useMemo, useState } from "react";
import { EntitlementsPanel, MODULE_LABELS } from "../../pages/Settings/EntitlementsPanel";
import { OwnerSettings } from "../../pages/Settings/OwnerSettings";
import { PrepravaDpdPanel } from "../../pages/Settings/PrepravaDpdPanel";
import { POPIS_STAVU, stavPlatby } from "../../lib/platbyServisu";
import { platnyNarok, type SouhrnServisu } from "../prehled";
import { sestavHash } from "../smerovani";
import type { AdminData } from "../data";
import { Zalozky } from "./Sekce";

type ServisProPanel = { service_id: string; service_name: string; role: string; active?: boolean; member_count?: number };

const datum = (iso: string) => new Date(iso).toLocaleDateString("cs-CZ");

export function DetailServisu({ id, zalozka, souhrn, data, servisy, obnov }: {
  id: string;
  zalozka: string;
  souhrn: SouhrnServisu | undefined;
  data: AdminData;
  servisy: ServisProPanel[];
  obnov: () => Promise<void>;
}) {
  const [zkopirovano, setZkopirovano] = useState(false);
  const jeden = useMemo(() => servisy.filter((s) => s.service_id === id), [servisy, id]);
  const zpet = <a className="ad-zpet" href={sestavHash({ sekce: "servisy" })}>‹ Servisy</a>;

  if (!souhrn) {
    return (
      <>
        {zpet}
        <div className="ad-karta">
          <div className="ad-prazdno">
            {data.nacitam ? "Načítám…" : <><b>Servis tu není</b>Mohl být smazán, nebo adresa neodpovídá žádnému servisu.</>}
          </div>
        </div>
      </>
    );
  }

  const kopiruj = async () => {
    try {
      await navigator.clipboard.writeText(id);
      setZkopirovano(true);
      window.setTimeout(() => setZkopirovano(false), 1600);
    } catch { /* schránka není dostupná – ID je vidět a dá se označit */ }
  };

  return (
    <>
      {zpet}
      <div className="ad-hlava">
        <div>
          <h1>{souhrn.nazev}</h1>
          <p>
            <button type="button" className="ad-id" onClick={() => void kopiruj()} title="Zkopírovat ID servisu">
              <span className="ad-mono">{id}</span> {zkopirovano ? "· zkopírováno" : "· kopírovat"}
            </button>
          </p>
        </div>
        <div className="ad-hlava-akce"><span className="ad-stitek" data-ton={souhrn.ton === "klid" ? undefined : souhrn.ton}>{souhrn.stitek}</span></div>
      </div>
      <Zalozky sekce="servisy" servis={id} aktivni={zalozka} />
      <div className="ad-panel" key={zalozka}>
        {zalozka === "moduly" ? <EntitlementsPanel services={jeden} />
          : zalozka === "integrace" ? <PrepravaDpdPanel services={jeden} />
          : zalozka === "sprava" ? <OwnerSettings jen="sprava" vybranyServisId={id} services={servisy} refreshServices={obnov} />
          : <Souhrn id={id} souhrn={souhrn} data={data} />}
      </div>
    </>
  );
}

function Souhrn({ id, souhrn, data }: { id: string; souhrn: SouhrnServisu; data: AdminData }) {
  const ted = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  const platba = data.platby.find((p) => p.serviceId === id);
  const naroky = data.naroky.filter((n) => n.service_id === id && platnyNarok(n, ted));
  const pristup = naroky.find((n) => n.module === "access");
  const moduly = naroky.filter((n) => n.module !== "access");
  const chyby = data.chyby.filter((ch) => ch.service_id === id);
  const stavP = platba ? stavPlatby(platba, ted) : "neaktivni";
  const kody = [...new Set(chyby.map((ch) => ch.code))];

  return (
    <div className="ad-mrizka">
      <section className="ad-karta">
        <h2>Tarif a platba</h2>
        <dl className="ad-fakta">
          <div><dt>Cena</dt><dd>{souhrn.cenaMesicne !== null ? `${Math.round(souhrn.cenaMesicne).toLocaleString("cs-CZ")} Kč měsíčně` : "Neplatí"}</dd></div>
          {platba?.aktivni && <div><dt>Den platby</dt><dd>{platba.denPlatby}. v měsíci</dd></div>}
          {platba?.aktivni && <div><dt>Tento měsíc</dt><dd>{POPIS_STAVU[stavP]}{platba.zaplacenoAt ? ` ${datum(platba.zaplacenoAt)}` : ""}</dd></div>}
          <div><dt>Přístup</dt><dd>{!pristup ? "Nemá" : pristup.valid_until ? `do ${datum(pristup.valid_until)}` : "Bez omezení"}</dd></div>
        </dl>
        <div className="ad-karta-pata">
          <a className="ad-btn" href={sestavHash({ sekce: "servisy", servis: id, zalozka: "moduly" })}>Upravit tarif a moduly</a>
          <a className="ad-btn" data-tichy href={sestavHash({ sekce: "finance", zalozka: "platby" })}>Platby</a>
        </div>
      </section>

      <section className="ad-karta">
        <h2>Moduly{moduly.length > 0 && <span className="ad-stitek">{moduly.length}</span>}</h2>
        {moduly.length === 0 ? (
          <div className="ad-prazdno">Žádný placený modul.</div>
        ) : moduly.map((n) => (
          <div key={n.module} className="ad-radek">
            <span className="ad-radek-text"><b>{MODULE_LABELS[n.module] ?? n.module}</b></span>
            <small className="ad-ztlumene">{n.valid_until ? `do ${datum(n.valid_until)}` : "trvale"}</small>
          </div>
        ))}
      </section>

      <section className="ad-karta">
        <h2>Tým</h2>
        <dl className="ad-fakta">
          <div><dt>Členů</dt><dd>{souhrn.clenu ?? "–"}</dd></div>
        </dl>
        <div className="ad-karta-pata">
          <a className="ad-btn" href={sestavHash({ sekce: "servisy", servis: id, zalozka: "sprava" })}>Tým a správa</a>
        </div>
      </section>

      <section className="ad-karta">
        <h2>Chyby za 24 h{chyby.length > 0 && <span className="ad-stitek" data-ton="pozor">{chyby.length}</span>}</h2>
        {chyby.length === 0 ? (
          <div className="ad-prazdno">Bez chyb.</div>
        ) : kody.slice(0, 5).map((kod) => (
          <div key={kod} className="ad-radek">
            <span className="ad-radek-text"><b className="ad-mono">{kod}</b></span>
            <small className="ad-ztlumene">{chyby.filter((ch) => ch.code === kod).length}×</small>
          </div>
        ))}
        {chyby.length > 0 && (
          <div className="ad-karta-pata"><a className="ad-btn" data-tichy href={sestavHash({ sekce: "provoz", zalozka: "chyby" })}>Všechny chyby</a></div>
        )}
      </section>
    </div>
  );
}
