/**
 * Jednotná časová osa zákazníka. Čte existující zdroje (platby, opravy plateb,
 * faktury, historie cen, nároky, členství a pozvánky, Owner Audit Trail, poznámky,
 * úkoly, příležitosti, chyby za 24 h) – nic nekopíruje. Zdroj, který se nenačte,
 * je vyjmenovaný; ostatní se ukážou.
 *
 * API: <CasovaOsa serviceId=… zajemceId=… chyby=… nazevModulu=… zalozen=… />
 */
import { useEffect, useMemo, useState } from "react";
import { kc } from "../format";
import { sestavHash } from "../smerovani";
import { Prazdno, Skelet } from "../ui";
import {
  NAZEV_DRUHU_UDALOSTI, poDnech, slozCasovouOsu, udalostiAuditu, udalostiAudituPlateb, udalostiCen, udalostiChyb, udalostiClenstvi, udalostiFaktur,
  udalostiNaroku, udalostiPlateb, udalostiPoznamek, udalostiPrilezitosti, udalostiUkolu, type DruhUdalosti, type Udalost,
} from "./model";
import { nactiZdrojeOsy, useCrm, useVerzeCrm, type ZdrojeOsy } from "./data";
import { datumCz } from "./pomocne";

const DRUHY = Object.keys(NAZEV_DRUHU_UDALOSTI) as DruhUdalosti[];

export function CasovaOsa({ serviceId, zajemceId, chyby, nazevModulu }: { serviceId: string; zajemceId?: string | null; chyby?: readonly { code: string; created_at: string }[]; nazevModulu?: (m: string) => string }) {
  const crm = useCrm();
  const verze = useVerzeCrm();
  const [zdroje, setZdroje] = useState<ZdrojeOsy | null>(null);
  const [chyba, setChyba] = useState<string | null>(null);
  const [druhy, setDruhy] = useState<DruhUdalosti[]>([]);
  const [limit, setLimit] = useState(60);

  useEffect(() => {
    let zije = true;
    nactiZdrojeOsy(serviceId, zajemceId ?? null).then((z) => { if (zije) { setZdroje(z); setChyba(null); } }, (e: unknown) => { if (zije) setChyba(e instanceof Error ? e.message : String(e)); });
    return () => { zije = false; };
  }, [serviceId, zajemceId, verze]);

  const vse = useMemo(() => {
    if (!zdroje) return [];
    const ukoly = crm.ukoly.filter((u) => u.serviceId === serviceId || (!!zajemceId && u.zajemceId === zajemceId));
    const prilezitosti = crm.prilezitosti.filter((p) => p.serviceId === serviceId || (!!zajemceId && p.zajemceId === zajemceId));
    const zalozeni: Udalost[] = zdroje.zalozen ? [{ id: "zalozeni", at: zdroje.zalozen, druh: "sprava", nazev: "Servis založen v Jobi" }] : [];
    const naklady: Udalost[] = zdroje.naklady.map((r) => ({ id: `naklad:${r.id}`, at: r.created_at as string, druh: "sprava", nazev: `Přímý náklad: ${r.nazev}`, castka: Number(r.castka_czk) || null, odkaz: { sekce: "penize", cast: "ekonomika", parametry: { z: "naklady" } } }));
    // Audit fakturace: jen akce bez obsahu (detail je ve Fakturách).
    const auditFakturace: Udalost[] = zdroje.fakturaceAudit.map((r) => ({ id: `fakturace_audit:${r.id}`, at: r.at as string, druh: "faktura", nazev: `Fakturace: ${String(r.akce).replace(/_/g, " ")}`, odkaz: { sekce: "penize", cast: "faktury" } }));
    return slozCasovouOsu([
      zalozeni, udalostiPlateb(zdroje.platby), udalostiAudituPlateb(zdroje.platbyAudit), udalostiFaktur(zdroje.faktury), auditFakturace, udalostiCen(zdroje.ceny),
      udalostiNaroku(zdroje.naroky, nazevModulu ?? ((m) => m)), udalostiClenstvi(zdroje.clenove, zdroje.pozvanky), naklady,
      udalostiAuditu(zdroje.audit), udalostiPoznamek(zdroje.poznamky), udalostiUkolu(ukoly), udalostiPrilezitosti(prilezitosti), udalostiChyb(chyby ?? []),
    ], null, 2000);
  }, [zdroje, crm.ukoly, crm.prilezitosti, serviceId, zajemceId, chyby, nazevModulu]);

  const pocty = useMemo(() => { const m = new Map<DruhUdalosti, number>(); for (const u of vse) m.set(u.druh, (m.get(u.druh) ?? 0) + 1); return m; }, [vse]);
  const videt = druhy.length ? vse.filter((u) => druhy.includes(u.druh)) : vse;
  const dny = poDnech(videt.slice(0, limit));
  const prepni = (d: DruhUdalosti) => { setDruhy((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d])); setLimit(60); };

  return (
    <section className="ow-box crm-sekce" aria-label="Časová osa">
      <div className="ow-box-hlava">Časová osa <span>{zdroje ? videt.length : ""}</span></div>
      <div className="ow-chips crm-osa-filtr" role="group" aria-label="Filtr událostí">
        <button type="button" className="ow-chip" data-maly aria-pressed={druhy.length === 0} onClick={() => setDruhy([])}>Vše</button>
        {DRUHY.filter((d) => pocty.has(d)).map((d) => <button key={d} type="button" className="ow-chip" data-maly aria-pressed={druhy.includes(d)} onClick={() => prepni(d)}>{NAZEV_DRUHU_UDALOSTI[d]} <small>{pocty.get(d)}</small></button>)}
      </div>
      {zdroje && zdroje.nedostupne.length > 0 && <p className="ow-hlaska" data-ton="pozor" style={{ margin: "0 14px 8px" }}>Nenačetlo se: {zdroje.nedostupne.join(", ")}. Ostatní události jsou kompletní.</p>}
      {chyba ? <p className="ow-hlaska" data-ton="problem" style={{ margin: 12 }}>{chyba}</p>
        : !zdroje ? <div className="ow-row"><Skelet sirka={240} /></div>
        : videt.length === 0 ? <Prazdno nadpis="Žádné události" />
        : (
          <ol className="crm-osa">
            {dny.map((d) => (
              <li key={d.den}>
                <div className="crm-osa-den">{datumCz(d.den)}</div>
                <ul>
                  {d.udalosti.map((u) => (
                    <li key={u.id} className="crm-udalost" data-druh={u.druh} data-ton={u.ton}>
                      <span className="crm-udalost-tecka" aria-hidden="true" />
                      <span className="crm-udalost-text">
                        <b>{u.odkaz ? <a href={sestavHash(u.odkaz)}>{u.nazev}</a> : u.nazev}</b>
                        {u.detail && <small>{u.detail}</small>}
                      </span>
                      <span className="crm-udalost-meta">
                        {u.castka ? <span className="ow-num">{kc(u.castka)}</span> : null}
                        <small>{NAZEV_DRUHU_UDALOSTI[u.druh]}{u.at.length > 10 ? ` · ${new Date(u.at).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" })}` : ""}</small>
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        )}
      {videt.length > limit && <button type="button" className="ow-btn ow-vic" onClick={() => setLimit((l) => l + 100)}>Starší události ({videt.length - limit})</button>}
      <div className="ow-box-pata ow-dim" style={{ fontSize: 12 }}>Události se čtou z existujících záznamů, nic se nekopíruje. Chyby aplikace jen za posledních 24 hodin.</div>
    </section>
  );
}
