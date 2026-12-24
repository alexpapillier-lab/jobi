import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useIsNarrow } from "../../hooks/useIsNarrow";
import { useStrankaAktivni } from "../../lib/strankaAktivni";
import { Button } from "../../components/ui";
import { EditIcon, TrashIcon, XIcon } from "../../components/icons";
import { minimalniZasoba } from "../../lib/inventoryDb";
import { dochaziBrzy, marze, navrhObjednavky, stavDilu, vydrziDni } from "../../lib/skladDily";
import { nactiPohyby, nactiRezervaceDilu, POPIS_DUVODU, poznamkaPohybu, type Pohyb, type RezervaceDilu } from "../../lib/skladPohyby";
import { nactiPrezdivkyClenu } from "../../lib/profilyClenu";
import { NahledDilu, StitekStavu, type DilSkladu } from "./SeznamDilu";
import type { DruhPohybu } from "./PohybDialog";
import { tr, trD, trN } from "../../i18n/preklad";
import { datumCasText, ksText } from "../../i18n/format";

const formatKc = new Intl.NumberFormat("cs-CZ", { style: "currency", currency: "CZK", maximumFractionDigits: 0 }); // bez-prekladu: měna servisu
const kdy = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : datumCasText(d, { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
};

/**
 * Detail dílu: ceny a marže, kusy po skladech s +/−, rezervace na
 * zakázkách, spotřeba a odhad, na jak dlouho díl vydrží, a historie pohybů
 * s autorem. Na počítači panel vedle seznamu, na telefonu celá obrazovka
 * s tlačítkem zpět (sklad.css).
 */
export function DetailDilu({
  dil,
  serviceId,
  sklady,
  rezervovano,
  naCeste,
  spotreba90,
  dodaciLhuta,
  dodavatel,
  kategorie,
  modely,
  canAdjust,
  canEdit,
  stitekApi,
  onZavrit,
  onUpravit,
  onSmazat,
  onUpravKusy,
  onPohyb,
  onObjednat,
}: {
  dil: DilSkladu;
  serviceId: string | null;
  /** Sklady, které jsou v pobočce vidět. */
  sklady: { id: string; name: string }[];
  rezervovano: number;
  naCeste: number;
  spotreba90: number;
  dodaciLhuta: number | null;
  dodavatel: string | null;
  kategorie: string | null;
  modely: string;
  canAdjust: boolean;
  canEdit: boolean;
  stitekApi: React.ReactNode;
  onZavrit: () => void;
  onUpravit: () => void;
  onSmazat: () => void;
  onUpravKusy: (warehouseId: string, delta: number) => void;
  onPohyb: (druh: DruhPohybu) => void;
  onObjednat: (ks: number) => void;
}) {
  const kusy = sklady.reduce((a, s) => a + (dil.stockByWarehouse[s.id] ?? 0), 0);
  const stav = stavDilu({ stock: kusy, minStock: dil.minStock });
  const m = marze(dil);
  const volne = Math.max(0, kusy - rezervovano);
  const vydrzi = vydrziDni(volne, spotreba90);
  const brzy = dochaziBrzy(vydrzi, dodaciLhuta);
  const doporuceno = navrhObjednavky({ volne, minimum: minimalniZasoba(dil), naCeste, spotrebaZaObdobi: spotreba90 });

  const [rezervace, setRezervace] = useState<RezervaceDilu[] | null>(null);
  const [pohyby, setPohyby] = useState<Pohyb[] | null>(null);
  const [pohybyChyba, setPohybyChyba] = useState<string | null>(null);
  const [lide, setLide] = useState<Record<string, string>>({});

  /* Stav kusů jako klíč: po +/− nebo pohybu se historie načte znovu.
     S odkladem – +/− se ukládá s malým zpožděním a čtení hned po kliku
     by nový pohyb ještě nevidělo. */
  const otisk = JSON.stringify(dil.stockByWarehouse);
  useEffect(() => {
    if (!serviceId) return;
    let pryc = false;
    const t = window.setTimeout(async () => {
      const [p, r] = await Promise.all([nactiPohyby(serviceId, dil.id, 20), nactiRezervaceDilu(serviceId, dil.id)]);
      if (pryc) return;
      setRezervace(r.data ?? []);
      setPohyby(p.data ?? []);
      setPohybyChyba(p.data ? null : p.error ?? null);
      const ids = [...new Set((p.data ?? []).map((x) => x.createdBy).filter((x): x is string => !!x))];
      if (ids.length) {
        const jmena = await nactiPrezdivkyClenu(serviceId, ids).catch(() => ({}));
        if (!pryc) setLide(jmena);
      }
    }, 900);
    return () => {
      pryc = true;
      window.clearTimeout(t);
    };
  }, [serviceId, dil.id, otisk]);

  const vZakazce = (ticketId: string) =>
    window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders", openTicketId: ticketId } }));

  const vice = sklady.length > 1;
  /* Na telefonu přes celou obrazovku – do body, ať ho nepřekryje lišta
     pobočky ani spodní navigace a nezáleží na posunutí stránky. */
  /* Portál do body jen na zobrazené stránce – jinak by detail zůstal ležet přes
     jinou stránku, když se odejde jinudy než tlačítkem zpět (hledání, upozornění). */
  const strankaAktivni = useStrankaAktivni();
  const naCelouObrazovku = useIsNarrow() && strankaAktivni;

  const obsah = (
    <aside className="sk-panel sk-detail" aria-label={tr("Detail dílu {name}", { name: dil.name })}>
      <div className="sk-detail__hlava">
        <Button variant="ghost" size="sm" data-zpet="" className="sk-detail__zpet" onClick={onZavrit}>
          {tr("← Zpět na seznam")}
        </Button>
        <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
          <NahledDilu url={dil.imageUrl} />
          <div className="sk-detail__nazev" style={{ flex: 1 }}>{dil.name}</div>
          <Button variant="ghost" size="sm" iconOnly aria-label={tr("Zavřít detail")} icon={<XIcon size={16} />} onClick={onZavrit} className="sk-jen-pocitac" />
        </div>
        <div className="sk-kody">
          <StitekStavu stav={stav} />
          {rezervovano > 0 && <span className="sk-stitek sk-stitek--rez">{tr("Rezervováno {pocet}", { pocet: rezervovano })}</span>}
          {naCeste > 0 && <span className="sk-stitek sk-stitek--cesta">{tr("Na cestě {pocet}", { pocet: naCeste })}</span>}
          {stitekApi}
        </div>
        {(dil.sku || dil.barcode || dil.supplierSku) && (
          <div className="sk-kody">
            {dil.sku && <span className="sk-kod" title={tr("Kód (SKU)")}>{dil.sku}</span>}
            {dil.barcode && <span className="sk-kod" title={tr("EAN / čárový kód")}>{tr("EAN {kod}", { kod: dil.barcode })}</span>}
            {dil.supplierSku && <span className="sk-kod" title={tr("Kód u dodavatele")}>{dodavatel ? `${dodavatel}: ` : ""}{dil.supplierSku}</span>}
          </div>
        )}
        {(modely || kategorie) && <div className="sk-tlumene">{[kategorie, modely].filter(Boolean).join(" · ")}</div>}
      </div>

      {(canAdjust || canEdit) && (
        <div className="sk-akce" style={canAdjust ? undefined : { gridTemplateColumns: "minmax(0, 1fr)" }}>
          {canAdjust && (
            <>
              <button type="button" className="sk-akce__tl sk-akce__tl--prijem" onClick={() => onPohyb("prijem")}>
                <span className="sk-akce__ik" aria-hidden="true">+</span>{tr("Příjem", {}, "skladu")}
              </button>
              <button type="button" className="sk-akce__tl sk-akce__tl--vydej" onClick={() => onPohyb("vydej")} disabled={kusy === 0}>
                <span className="sk-akce__ik" aria-hidden="true">−</span>{tr("Výdej")}
              </button>
              <button
                type="button"
                className="sk-akce__tl sk-akce__tl--presun"
                onClick={() => onPohyb("presun")}
                disabled={!vice || kusy === 0}
                title={vice ? tr("Přesunout kusy do jiného skladu") : tr("Servis má jen jeden sklad")}
              >
                <span className="sk-akce__ik" aria-hidden="true">⇄</span>{tr("Přesun")}
              </button>
            </>
          )}
          <button
            type="button"
            className="sk-akce__tl sk-akce__tl--objednat"
            onClick={() => onObjednat(Math.max(1, doporuceno))}
            title={tr("Přidá {ks} do návrhu objednávky u dodavatele", { ks: ksText(Math.max(1, doporuceno)) })}
          >
            <span className="sk-akce__ik" aria-hidden="true">↻</span>{tr("Objednat")}
          </button>
        </div>
      )}

      <div className="sk-oddil">
        <div className="sk-ceny">
          <div><span>{tr("Prodej", {}, "cena")}</span><strong>{formatKc.format(dil.price)}</strong></div>
          <div><span>{tr("Nákup", {}, "cena")}</span><strong>{dil.purchasePrice == null ? "—" : formatKc.format(dil.purchasePrice)}</strong></div>
          <div>
            <span>{tr("Marže")}</span>
            <strong>{m ? `${m.procent == null ? formatKc.format(m.kc) : `${m.procent} %`}` : "—"}</strong>
          </div>
        </div>
      </div>

      <div className="sk-oddil">
        <h4>{tr("Skladem {ks} · minimum {minimum}", { ks: ksText(kusy), minimum: minimalniZasoba(dil) })}</h4>
        {sklady.map((s) => {
          const n = dil.stockByWarehouse[s.id] ?? 0;
          return (
            <div key={s.id} className="sk-radka">
              <span className="sk-radka__l">{s.name}</span>
              {canAdjust ? (
                <span className="sk-krokovac">
                  <button type="button" aria-label={tr("Odebrat kus")} title={tr("Odebrat kus ({name})", { name: s.name })} disabled={n === 0} onClick={() => onUpravKusy(s.id, -1)}>−</button>
                  <strong aria-label={`${s.name}: ${ksText(n)}`}>{n}</strong>
                  <button type="button" aria-label={tr("Přidat kus")} title={tr("Přidat kus ({name})", { name: s.name })} onClick={() => onUpravKusy(s.id, 1)}>+</button>
                </span>
              ) : (
                <strong>{ksText(n)}</strong>
              )}
            </div>
          );
        })}
        {!canAdjust && <div className="sk-tlumene">{tr("Počty kusů může měnit jen člen s právem upravovat množství.")}</div>}
      </div>

      <div className="sk-oddil">
        <h4>{tr("Spotřeba")}</h4>
        {spotreba90 > 0 ? (
          <>
            <div className="sk-radka">
              <span>{tr("Za 90 dní na zakázky")}</span>
              <strong>{ksText(spotreba90)}</strong>
            </div>
            {vydrzi !== null && (
              <div className={brzy ? "sk-rada" : "sk-rada sk-rada--info"}>
                {trN(vydrzi, "Volné kusy vydrží zhruba {n} den", "Volné kusy vydrží zhruba {n} dny", "Volné kusy vydrží zhruba {n} dní")}
                {dodaciLhuta != null ? `, ${trN(dodaciLhuta, "dodavatel dodává za {n} den", "dodavatel dodává za {n} dny", "dodavatel dodává za {n} dní")}` : ""}.
                {brzy && doporuceno > 0 ? ` ${tr("Doporučujeme objednat {ks}.", { ks: ksText(doporuceno) })}` : ""}
              </div>
            )}
          </>
        ) : (
          <div className="sk-tlumene">{tr("Za posledních 90 dní se na zakázky nespotřeboval.")}</div>
        )}
      </div>

      {(rezervace?.length ?? 0) > 0 && (
        <div className="sk-oddil">
          <h4>{tr("Rezervace na zakázkách")}</h4>
          {rezervace!.map((r) => (
            <div key={r.ticketId} className="sk-radka">
              <span className="sk-radka__l">
                <button type="button" className="sk-odkaz" onClick={() => vZakazce(r.ticketId)}>{r.kod ?? tr("Zakázka")}</button>
                {r.zakaznik ? ` · ${r.zakaznik}` : ""}
              </span>
              <strong>{ksText(r.qty)}</strong>
            </div>
          ))}
          {rezervovano > kusy && (
            <div className="sk-rada">{tr("Na zakázky chybí {ks}.", { ks: ksText(rezervovano - kusy) })}</div>
          )}
        </div>
      )}

      <div className="sk-oddil">
        <h4>{tr("Historie pohybů")}</h4>
        {pohyby === null && !pohybyChyba && <div className="sk-tlumene">{tr("Načítám…")}</div>}
        {pohybyChyba && <div className="sk-tlumene">{pohybyChyba}</div>}
        {pohyby && pohyby.length === 0 && <div className="sk-tlumene">{tr("Zatím žádný pohyb. Historie se zapisuje od aktualizace skladu.")}</div>}
        {pohyby?.map((p) => {
          const sklad = vice ? sklady.find((s) => s.id === p.warehouseId)?.name : null;
          const popis = [trD(POPIS_DUVODU[p.reason], {}, "skladu"), p.refLabel, poznamkaPohybu(p.note)].filter(Boolean).join(" · ");
          return (
            <div key={p.id} className="sk-radka" style={{ alignItems: "flex-start" }}>
              <span className="sk-radka__l sk-radka__l--zalom">
                <span style={{ fontWeight: 650 }}>{popis}</span>
                {p.reason === "zakazka" && p.refId && (
                  <> · <button type="button" className="sk-odkaz" onClick={() => vZakazce(p.refId!)}>{tr("otevřít")}</button></>
                )}
                <span className="sk-tlumene" style={{ display: "block" }}>
                  {kdy(p.createdAt)}
                  {p.createdBy ? ` · ${lide[p.createdBy] ?? tr("člen týmu")}` : ""}
                  {sklad ? ` · ${sklad}` : ""}
                </span>
              </span>
              <span style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                <span className={p.delta > 0 ? "sk-plus" : "sk-minus"}>{p.delta > 0 ? `+${p.delta}` : p.delta}</span>
                <span className="sk-tlumene" style={{ display: "block" }}>→ {ksText(p.quantityAfter)}</span>
              </span>
            </div>
          );
        })}
      </div>

      {dil.description && (
        <div className="sk-oddil">
          <h4>{tr("Popis")}</h4>
          <div style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>{dil.description}</div>
        </div>
      )}

      {canEdit && (
        <div className="sk-paticka">
          <Button variant="soft" icon={<EditIcon size={14} />} onClick={onUpravit}>{tr("Upravit")}</Button>
          <Button variant="ghost" icon={<TrashIcon size={14} />} onClick={onSmazat} style={{ color: "var(--danger-text)" }}>{tr("Smazat")}</Button>
        </div>
      )}
    </aside>
  );
  return naCelouObrazovku ? createPortal(obsah, document.body) : obsah;
}
