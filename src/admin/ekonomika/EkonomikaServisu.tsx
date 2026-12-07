/** Ekonomický souhrn v detailu servisu: poslední 3 měsíce (včetně aktuálního), stejná pravidla jako Ziskovost servisů. */
import { useMemo } from "react";
import type { AdminData } from "../data";
import { cislo, kc } from "../format";
import { sestavHash } from "../smerovani";
import { Skelet } from "../ui";
import { posunMesic } from "../finance/model";
import { predchoziObdobi, type Obdobi } from "./model";
import { useEkonomikaObdobi } from "./vypocet";
import { useZiskovost, vysokaSpotreba } from "./Ziskovost";
import { Info, kcPresne, procento } from "./prvky";
import "./ekonomika.css";

export function EkonomikaServisu({ id, data }: { id: string; data: AdminData }) {
  const dnes = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  const tento = `${dnes.getFullYear()}-${String(dnes.getMonth() + 1).padStart(2, "0")}`;
  const o: Obdobi = useMemo(() => ({ druh: "vlastni", od: posunMesic(tento, -2), do: tento, nazev: "3 měsíce" }), [tento]);
  const pred = useMemo(() => predchoziObdobi(o), [o]);
  const stav = useEkonomikaObdobi(data, o, pred);
  const z = useZiskovost(data, o, stav);
  const r = z?.radky.find((x) => x.serviceId === id) ?? null;
  const odkaz = sestavHash({ sekce: "penize", cast: "ekonomika", parametry: { z: "ziskovost", o: "vlastni", od: o.od, do: o.do, q: data.platby.find((p) => p.serviceId === id)?.nazev ?? "" } });
  const nedostupne = stav.spot.nenasazeno || !!stav.ek.data?.nenasazeno.length;
  return (
    <section className="ow-box" style={{ marginTop: 16 }}>
      <div className="ow-box-hlava">Ekonomika servisu <span>{o.od.split("-").reverse().join("/")} – {o.do.split("-").reverse().join("/")}</span>
        <Info nadpis="Ekonomika servisu"><p>Příjmy = předepsané předplatné, jednorázové služby a vyúčtované provize. Přímé náklady = doložené (přiřazené servisu) + odhad ze spotřeby × sazby (≈). Sdílené náklady se dělí rovným dílem mezi platící servisy.</p><p>Řídicí odhad, ne účetnictví.</p></Info>
        <a className="ow-odkaz" href={odkaz}>Ziskovost všech servisů</a>
      </div>
      {nedostupne ? <div className="ek-prazdno"><b>Na tomto serveru ještě není ekonomika servisů</b>Čeká na nasazení migrací nákladů a spotřeby.</div>
        : stav.spot.chyba || stav.ek.chyba ? <div className="ek-prazdno"><b>Nepodařilo se načíst</b>{stav.spot.chyba ?? stav.ek.chyba}</div>
        : !z ? <div style={{ padding: 14 }}><Skelet sirka={320} /></div>
        : !r ? <div className="ek-prazdno"><b>Bez ekonomických dat</b>Servis v období nemá příjmy ani náklady.</div>
        : (
          <>
            <div className="ek-servis">
              <div><span>Příjmy</span><strong>{kc(r.prijmy)}</strong><small>tarif {kc(r.tarif)} · moduly {kc(r.moduly)}{Math.abs(r.individualni) >= 1 ? ` · úprava ${kc(r.individualni)}` : ""}</small></div>
              <div><span>Přímé náklady</span><strong className={r.primeOdhad.celkem > 0 ? "ek-odhad" : undefined}>{kc(r.primeDolozene + r.primeOdhad.celkem)}</strong><small>doloženo {kc(r.primeDolozene)}{r.primeOdhad.celkem > 0 ? <> · odhad <span className="ek-odhad">{kc(r.primeOdhad.celkem)}</span></> : null}</small></div>
              <div><span>Příspěvek</span><strong className={r.prispevek < 0 ? "ek-zaporne" : undefined}>{kc(r.prispevek)}</strong><small>marže {procento(r.marze, 1)}</small></div>
              <div><span>Výsledek po sdílených</span><strong className={r.vysledek < 0 ? "ek-zaporne" : undefined}>{r.interni ? "–" : kc(r.vysledek)}</strong><small>{r.interni ? "interní servis, mimo výsledek" : `podíl sdílených ${kc(r.sdilene)}`}</small></div>
            </div>
            <dl className="ow-fakta" style={{ borderTop: "1px solid var(--ow-line-soft)" }}>
              <div><dt>Přijato z předepsaného</dt><dd>{kc(r.prijato)}</dd></div>
              <div><dt>SMS odchozí (segmenty)</dt><dd>{cislo((r.spotreba?.smsOdchoziSegmenty ?? 0) + (r.spotreba?.smsOdchoziBezRezervace ?? 0))}{r.smsVyuziti !== null ? <span className={r.smsVyuziti > 1 ? "ek-zaporne" : "ow-dim"}> · {Math.round(r.smsVyuziti * 100)} % měsíční kvóty</span> : null} · ≈ {kcPresne(r.primeOdhad.sms ?? 0)}</dd></div>
              <div><dt>SMS příchozí (segmenty)</dt><dd>{cislo(r.spotreba?.smsPrichoziSegmenty ?? 0)} · ≈ {kcPresne(r.primeOdhad.prichozi ?? 0)}</dd></div>
              <div><dt>Telefonní čísla · úložiště</dt><dd>{cislo(r.spotreba?.telefonnichCisel ?? 0)} · {((r.spotreba?.ulozisteBajtu ?? 0) / 1024 ** 3).toLocaleString("cs-CZ", { maximumFractionDigits: 2 })} GB</dd></div>
              {(r.vysledek < 0 || vysokaSpotreba(r)) && <div><dt>Signál</dt><dd className="ek-zaporne">{r.vysledek < 0 ? "Ztrátový servis" : "Vysoká spotřeba proti tarifu"}</dd></div>}
            </dl>
          </>
        )}
    </section>
  );
}
