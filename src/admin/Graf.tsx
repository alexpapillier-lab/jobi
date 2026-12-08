/**
 * Sloupcový graf Owneru bez knihovny: osa Y s jednotkou, popisky dat na ose X,
 * tooltip s přesnou hodnotou a rozsahem dat (myš i klávesnice), značka
 * předchozího období a odlišení neúplného sloupce šrafou – ne jen barvou.
 * Stejná pravidla jako GrafToku v Ekonomice: jednotka nad osou Y, „neúplné období“
 * šrafou a v legendě, tooltip „období → hodnota s jednotkou“.
 */
import { useState } from "react";
import { cislo, zmena } from "./format";
import type { Bod } from "./analytika/rady";

const MESICE = ["led", "úno", "bře", "dub", "kvě", "čvn", "čvc", "srp", "zář", "říj", "lis", "pro"];

function den(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  return `${d}. ${m}.`;
}

/** Popis rozsahu sloupce: „7. 12.“, „1. 12. – 7. 12.“, „listopad 2026“. */
function rozsahBodu(b: Bod, mesicne: boolean): string {
  if (mesicne) {
    const [r, m] = b.od.split("-").map(Number);
    const nazev = new Date(Date.UTC(r, m - 1, 15)).toLocaleDateString("cs-CZ", { month: "long", year: "numeric", timeZone: "UTC" });
    return b.castecny ? `${nazev} (${den(b.od)} – ${den(b.do)})` : nazev;
  }
  return b.od === b.do ? den(b.od) : `${den(b.od)} – ${den(b.do)}`;
}

function popisOsy(b: Bod, mesicne: boolean): string {
  if (mesicne) { const [r, m] = b.od.split("-").map(Number); return `${MESICE[m - 1]} ${String(r).slice(2)}`; }
  return den(b.od);
}

/** Hezké maximum osy: 1, 2, 5 × 10^k. */
function hezkeMaximum(max: number): number {
  // Sudé maximum, aby polovina osy byla celé číslo (počty nejsou zlomky).
  if (max <= 2) return 2;
  const rad = 10 ** Math.floor(Math.log10(max));
  for (const k of [1, 2, 4, 5, 6, 8, 10]) if (k * rad >= max && (k * rad) % 2 === 0) return k * rad;
  return 10 * rad;
}

export function Graf({ body, predtim, jednotka, mesicne = false, popisPredtim = "předchozí období" }: {
  body: readonly Bod[];
  /** Hodnoty předchozího období zarovnané po sloupcích (stejná délka), jinak se neukazují. */
  predtim?: readonly number[] | null;
  /** Tvar jednotky podle čísla, např. (n) => tvar(n, …). */
  jednotka: (n: number) => string;
  mesicne?: boolean;
  popisPredtim?: string;
}) {
  const [aktivni, setAktivni] = useState<number | null>(null);
  const srovnani = predtim && predtim.length === body.length ? predtim : null;
  const max = hezkeMaximum(Math.max(1, ...body.map((b) => b.hodnota), ...(srovnani ?? [])));
  const krokPopisku = Math.max(1, Math.ceil(body.length / 6));
  const vyska = (h: number) => `${(h / max) * 100}%`;
  const a = aktivni !== null ? body[aktivni] : null;
  const ap = aktivni !== null && srovnani ? srovnani[aktivni] : null;
  const z = a && ap !== null ? zmena(a.hodnota, ap) : null;
  const castecny = body.some((b) => b.castecny);

  return (
    <div className="ow-graf" onMouseLeave={() => setAktivni(null)}>
      <div className="ow-graf-osa-y" aria-hidden="true">
        <span className="ow-graf-jednotka">{jednotka(max)}</span>
        <span>{cislo(max)}</span><span>{cislo(max / 2)}</span><span>0</span>
      </div>
      <div className="ow-graf-plocha">
        <div className="ow-graf-mrizka" aria-hidden="true"><i /><i /><i /></div>
        <div className="ow-graf-sloupce" role="list" aria-label={`Graf: ${body.length} sloupců, jednotka ${jednotka(5)}`}>
          {body.map((b, i) => {
            const popis = `${rozsahBodu(b, mesicne)}: ${cislo(b.hodnota)} ${jednotka(b.hodnota)}${srovnani ? `, ${popisPredtim} ${cislo(srovnani[i])}` : ""}${b.castecny ? ", neúplné období" : ""}`;
            return (
              <span key={b.od} role="listitem" tabIndex={0} aria-label={popis} className="ow-graf-sloupec"
                data-aktivni={aktivni === i ? "" : undefined} data-ted={i === body.length - 1 ? "" : undefined}
                onMouseEnter={() => setAktivni(i)} onFocus={() => setAktivni(i)} onBlur={() => setAktivni(null)}>
                <i data-castecny={b.castecny ? "" : undefined} data-nula={b.hodnota === 0 ? "" : undefined} style={{ height: vyska(b.hodnota) }} />
                {srovnani && <b style={{ bottom: vyska(srovnani[i]) }} />}
              </span>
            );
          })}
        </div>
        {a && (
          <div className="ow-graf-tip" role="status" style={{ left: `${((aktivni! + 0.5) / body.length) * 100}%` }} data-strana={aktivni! > body.length / 2 ? "vlevo" : "vpravo"}>
            <small>{rozsahBodu(a, mesicne)}{a.castecny ? " · neúplné období" : ""}</small>
            <strong className="ow-num">{cislo(a.hodnota)} <span>{jednotka(a.hodnota)}</span></strong>
            {ap !== null && <small>{popisPredtim}: <span className="ow-num">{cislo(ap)}</span>{z && <> · <span className="ow-trend" data-smer={z.smer}>{z.text}</span></>}</small>}
          </div>
        )}
        <div className="ow-graf-osa-x" aria-hidden="true">
          {body.map((b, i) => <span key={b.od}>{(i % krokPopisku === 0 && body.length - 1 - i >= krokPopisku * 0.8) || i === body.length - 1 ? popisOsy(b, mesicne) : ""}</span>)}
        </div>
      </div>
      {(srovnani || castecny) && (
        <div className="ow-graf-legenda">
          {srovnani && <><span><i data-druh="ted" />toto období</span><span><i data-druh="predtim" />{popisPredtim}</span></>}
          {castecny && <span><i data-druh="castecny" />neúplné období</span>}
        </div>
      )}
    </div>
  );
}
