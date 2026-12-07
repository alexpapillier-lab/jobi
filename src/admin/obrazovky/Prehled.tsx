import { useMemo } from "react";
import { cisla, sestavUkoly, type SouhrnServisu } from "../prehled";
import { sestavHash } from "../smerovani";
import type { AdminData } from "../data";

const kc = (n: number) => `${Math.round(n).toLocaleString("cs-CZ")} Kč`;

export function Prehled({ data, souhrny, onObnov }: { data: AdminData; souhrny: SouhrnServisu[]; onObnov: () => void }) {
  const ted = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  const ukoly = useMemo(() => sestavUkoly(data, ted), [data, ted]);
  const c = useMemo(() => cisla({ souhrny, platby: data.platby, chyby: data.chyby }, ted), [souhrny, data.platby, data.chyby, ted]);
  const selhalo = Object.keys(data.selhalo);
  const prvni = data.nacitam && !data.nacteno;

  return (
    <>
      <div className="ad-hlava">
        <div>
          <h1>Přehled</h1>
          <p>{prvni ? "Načítám…" : data.nacteno ? `Stav k ${data.nacteno.toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" })}` : ""}</p>
        </div>
        <div className="ad-hlava-akce">
          <button type="button" className="ad-btn" onClick={onObnov} disabled={data.nacitam}>{data.nacitam ? "Načítám…" : "Obnovit"}</button>
        </div>
      </div>

      {selhalo.length > 0 && (
        <div className="ad-upozorneni" role="status">Nenačetlo se: {selhalo.join(", ")}. Přehled proto nemusí být úplný.</div>
      )}

      <div className="ad-cisla">
        <a className="ad-cislo" href={sestavHash({ sekce: "finance", zalozka: "platby" })}>
          <span>Měsíční příjem</span><b>{prvni ? "–" : kc(c.prijem)}</b><small>{c.platicich === 1 ? "1 platící servis" : `${c.platicich} platících servisů`}</small>
        </a>
        <a className="ad-cislo" href={sestavHash({ sekce: "servisy" })}>
          <span>Servisy</span><b>{prvni ? "–" : souhrny.filter((s) => s.stav !== "vypnuty" && s.stav !== "bez_pristupu").length}</b><small>{c.zkusebnich > 0 ? `z toho ${c.zkusebnich} zkušební` : "s platným přístupem"}</small>
        </a>
        <a className="ad-cislo" data-ton={c.poSplatnosti > 0 ? "problem" : undefined} href={sestavHash({ sekce: "finance", zalozka: "platby" })}>
          <span>Po splatnosti</span><b>{prvni ? "–" : c.poSplatnosti}</b><small>{c.poSplatnosti === 0 ? "nikdo nedluží" : "čeká na platbu"}</small>
        </a>
        <a className="ad-cislo" href={sestavHash({ sekce: "provoz" })}>
          <span>Chyby za 24 h</span><b>{prvni ? "–" : c.chyb24h}</b><small>bez testovacích</small>
        </a>
      </div>

      <section className="ad-karta" aria-label="K vyřízení">
        <h2>K vyřízení{ukoly.length > 0 && <span className="ad-stitek">{ukoly.length}</span>}</h2>
        {prvni ? (
          <div className="ad-prazdno">Načítám…</div>
        ) : ukoly.length === 0 ? (
          <div className="ad-prazdno"><b>Vše vyřízeno</b>Nic nečeká na platbu, rozhodnutí ani opravu.</div>
        ) : ukoly.map((u) => (
          <a key={u.klic} className="ad-radek" href={sestavHash(u.cil)}>
            <span className="ad-stitek ad-druh" data-ton={u.ton === "klid" ? undefined : u.ton}>{u.druh}</span>
            <span className="ad-radek-text"><b>{u.text}</b><small>{u.detail}</small></span>
            <span className="ad-btn" aria-hidden="true">{u.akce}</span>
          </a>
        ))}
      </section>
    </>
  );
}
