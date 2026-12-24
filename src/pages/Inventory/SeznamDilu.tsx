import { useState } from "react";
import { Button } from "../../components/ui";
import { BoxIcon } from "../../components/icons";
import { minimalniZasoba } from "../../lib/inventoryDb";
import { stavDilu, type DilProVypocet, type StavDilu } from "../../lib/skladDily";
import { tr, trD, trText } from "../../i18n/preklad";
import { ksText } from "../../i18n/format";

/** Díl, jak ho vidí seznam a detail (podmnožina produktu ze skladu). */
export type DilSkladu = DilProVypocet & {
  imageUrl?: string;
  publicVisible?: boolean;
  repairIds?: string[];
};

const PO_KOLIKA = 100;
const formatKc = new Intl.NumberFormat("cs-CZ", { style: "currency", currency: "CZK", maximumFractionDigits: 0 }); // bez-prekladu: měna servisu

export const POPIS_STAVU: Record<StavDilu, string> = { ok: trText("Skladem"), dochazi: trText("Dochází"), vyprodano: trText("Vyprodáno") };

export function StitekStavu({ stav }: { stav: StavDilu }) {
  return <span className={`sk-stitek sk-stitek--${stav}`}>{trD(POPIS_STAVU[stav])}</span>;
}

export function NahledDilu({ url }: { url?: string }) {
  return (
    <span className="sk-nahled" aria-hidden="true">
      {url ? <img src={url} alt="" loading="lazy" /> : <BoxIcon size={16} />}
    </span>
  );
}

/**
 * Seznam dílů. Vykresluje se po stovkách – dřív se kreslily všechny karty
 * naráz (2 400 dílů = 87 tisíc prvků) a psaní do hledání se sekalo.
 * Stejné řádky slouží na počítači jako tabulka a na telefonu jako hutný
 * seznam (sklad.css); klik otevře detail dílu.
 *
 * Stránkování se nuluje změnou `key` z rodiče (jiný filtr = od začátku).
 */
export function SeznamDilu({
  dily,
  vybranyId,
  onVyber,
  kusy,
  rezervovano,
  naCeste,
  popis,
}: {
  dily: DilSkladu[];
  vybranyId: string | null;
  onVyber: (id: string) => void;
  /** Kusy ve zobrazených skladech. */
  kusy: (p: DilSkladu) => number;
  rezervovano: (id: string) => number;
  naCeste: (id: string) => number;
  /** Druhý řádek pod názvem: kód, modely. */
  popis: (p: DilSkladu) => string;
}) {
  const [limit, setLimit] = useState(PO_KOLIKA);
  const viditelne = dily.slice(0, limit);

  return (
    <div className="sk-seznam" aria-label={tr("Díly na skladě")}>
      <div className="sk-seznam__hlava" aria-hidden="true">
        <span>{tr("Díl")}</span>
        <span className="sk-sl-stav">{tr("Stav")}</span>
        <span className="sk-r sk-sl-kusy">{tr("Skladem")}</span>
        <span className="sk-r sk-sl-rez">{tr("Rezervace", {}, "dílu")}</span>
        <span className="sk-r sk-sl-cena">{tr("Prodej", {}, "cena")}</span>
      </div>
      {viditelne.map((p) => {
        const n = kusy(p);
        const stav = stavDilu({ stock: n, minStock: p.minStock });
        const rez = rezervovano(p.id);
        const cesta = naCeste(p.id);
        const minimum = Math.max(1, minimalniZasoba(p));
        const naplneni = Math.min(100, Math.round((n / (minimum * 2)) * 100));
        return (
          <button
            key={p.id}
            type="button"
            className="sk-radek"
            aria-current={vybranyId === p.id ? "true" : undefined}
            onClick={() => onVyber(p.id)}
            data-dil={p.name}
          >
            <span className="sk-dil">
              <NahledDilu url={p.imageUrl} />
              <span className="sk-dil__text">
                <span className="sk-dil__nazev" style={{ display: "block" }}>{p.name}</span>
                <span className="sk-dil__meta" style={{ display: "block" }}>{popis(p) || " "}</span>
              </span>
            </span>
            <span className="sk-sl-stav"><StitekStavu stav={stav} /></span>
            <span className="sk-r sk-sl-kusy">
              <span className={`sk-kusy sk-kusy--${stav}`}>{ksText(n)}</span>
              <span className={`sk-pruh sk-pruh--${stav}`} style={{ display: "block" }}><i style={{ width: `${naplneni}%` }} /></span>
              {/* Na telefonu není sloupec rezervací – štítky jdou pod počet. */}
              {(rez > 0 || cesta > 0) && (
                <span className="sk-stitky sk-jen-mobil">
                  {rez > 0 && <span className="sk-stitek sk-stitek--rez">{tr("Rez. {pocet}", { pocet: rez })}</span>}
                  {cesta > 0 && <span className="sk-stitek sk-stitek--cesta">{tr("Na cestě {pocet}", { pocet: cesta })}</span>}
                </span>
              )}
            </span>
            <span className="sk-r sk-sl-rez">
              <span className="sk-stitky">
                {rez > 0 && <span className="sk-stitek sk-stitek--rez" title={tr("Rezervováno pro zakázky")}>{tr("{pocet} rez.", { pocet: rez })}</span>}
                {cesta > 0 && <span className="sk-stitek sk-stitek--cesta" title={tr("Objednáno, ještě nedorazilo")}>{tr("+{pocet} na cestě", { pocet: cesta })}</span>}
                {rez === 0 && cesta === 0 && <span className="sk-tlumene">—</span>}
              </span>
            </span>
            <span className="sk-r sk-sl-cena">{formatKc.format(p.price)}</span>
          </button>
        );
      })}
      <div className="sk-vic">
        <span>{tr("Zobrazeno {pocet} z {celkem}", { pocet: viditelne.length, celkem: dily.length })}</span>
        {dily.length > limit && (
          <Button variant="soft" size="sm" onClick={() => setLimit((l) => l + PO_KOLIKA * 2)}>
            {tr("Zobrazit další")}
          </Button>
        )}
      </div>
    </div>
  );
}
