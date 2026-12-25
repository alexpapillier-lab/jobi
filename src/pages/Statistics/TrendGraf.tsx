import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { formatCurrencyRounded, monthLabelLong, monthLabelShort, zakazky } from "./format";
import type { MonthStat } from "./typy";
import { tr } from "../../i18n/preklad";

/**
 * Tržby (sloupce) a zisk (čára) po měsících, čárkovaně tržby stejného
 * měsíce o rok dřív.
 *
 * Kreslí se ručně v SVG – knihovna pro jeden graf nestojí za 100 kB. Šířka
 * se měří, aby písmo zůstalo v pixelech a graf se na telefonu vešel na
 * šířku bez posouvání do strany. Klepnutí na měsíc ukáže jeho čísla pod
 * grafem a zúží celé statistiky (stejně jako dřív klik v měsíčním přehledu).
 */
const MESICU = 12;

function osaPopis(n: number): string {
  if (n === 0) return "0";
  const abs = Math.abs(n);
  // bez-prekladu-od: částky se řídí zemí servisu, přeloží se jen „tis.“ a „mil.“
  const castka = (x: number, desetinnych = 0) => x.toLocaleString("cs-CZ", { maximumFractionDigits: desetinnych });
  // bez-prekladu-do
  if (abs >= 1_000_000) return tr("{castka} mil.", { castka: castka(n / 1_000_000, 1) });
  if (abs >= 1000) return tr("{castka} tis.", { castka: castka(n / 1000) });
  return castka(n, 3);
}

/** Hezký krok osy: 1, 2, 2,5, 5 × 10^n. */
function krokOsy(rozsah: number, kroku: number): number {
  const hruby = rozsah / kroku || 1;
  const rad = 10 ** Math.floor(Math.log10(hruby));
  for (const k of [1, 2, 2.5, 5, 10]) if (k * rad >= hruby) return k * rad;
  return 10 * rad;
}

export function TrendGraf({
  mesice,
  vybrany,
  onVyber,
  uzky,
}: {
  /** Souvislá řada měsíců (ideálně 24), poslední je konec vybraného období. */
  mesice: MonthStat[];
  vybrany: { year: number; monthIndex: number } | null;
  onVyber: (year: number, monthIndex: number) => void;
  uzky: boolean;
}) {
  const obal = useRef<HTMLDivElement>(null);
  const [sirka, setSirka] = useState(0);
  useEffect(() => {
    const el = obal.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((e) => setSirka(Math.floor(e[0]?.contentRect.width ?? 0)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const posledni = mesice.slice(-MESICU);
  const podleKlice = new Map(mesice.map((m) => [`${m.year}-${m.monthIndex}`, m]));
  // Loňská čára až od prvního měsíce s daty – dřív servis v aplikaci nebyl
  // a nula by vypadala jako měsíc bez práce.
  const prvni = mesice.find((m) => m.count > 0 || m.revenue > 0);
  const poradiMesice = (m: { year: number; monthIndex: number }) => m.year * 12 + m.monthIndex;
  const loni = posledni.map((m) => {
    const l = podleKlice.get(`${m.year - 1}-${m.monthIndex}`);
    return l && prvni && poradiMesice(l) >= poradiMesice(prvni) ? l : null;
  });

  if (posledni.length === 0 || posledni.every((m) => m.revenue === 0 && m.margin === 0)) {
    return (
      <div ref={obal} className="st-tlumene" style={{ padding: "var(--space-4) 0" }}>
        {tr("Za posledních 12 měsíců tu zatím nejsou žádné tržby. Graf se naplní, jakmile se vydají první zakázky s cenou.")}
      </div>
    );
  }

  const vyska = uzky ? 180 : 220;
  const vlevo = uzky ? 38 : 50;
  const vpravo = 6;
  const nahore = 14;
  const dole = 24;
  const w = Math.max(sirka, 240);
  const plochaW = w - vlevo - vpravo;
  const plochaH = vyska - nahore - dole;

  const hodnoty = [...posledni.flatMap((m) => [m.revenue, m.margin]), ...loni.map((m) => m?.revenue ?? 0)];
  const maxV = Math.max(0, ...hodnoty);
  const minV = Math.min(0, ...hodnoty);
  const krok = krokOsy(maxV - minV, uzky ? 3 : 4);
  const horni = Math.ceil(maxV / krok) * krok || krok;
  const dolni = Math.floor(minV / krok) * krok;
  const y = (v: number) => nahore + plochaH - ((v - dolni) / (horni - dolni)) * plochaH;
  const slot = plochaW / posledni.length;
  const sloupec = Math.min(36, slot * 0.58);
  const stred = (i: number) => vlevo + i * slot + slot / 2;
  const ticks: number[] = [];
  for (let v = dolni; v <= horni + krok / 2; v += krok) ticks.push(v);

  const aktivniIdx = (() => {
    if (vybrany) {
      const i = posledni.findIndex((m) => m.year === vybrany.year && m.monthIndex === vybrany.monthIndex);
      if (i >= 0) return i;
    }
    return posledni.length - 1;
  })();
  const aktivni = posledni[aktivniIdx];
  const aktivniLoni = loni[aktivniIdx];

  const cara = (body: Array<[number, number] | null>) =>
    body.reduce((d, b, i) => {
      if (!b) return d;
      const predchozi = i > 0 && body[i - 1];
      return `${d}${predchozi ? "L" : "M"}${b[0].toFixed(1)} ${b[1].toFixed(1)} `;
    }, "");
  const ziskCara = cara(posledni.map((m, i) => [stred(i), y(m.margin)]));
  const loniCara = cara(loni.map((m, i) => (m ? [stred(i), y(m.revenue)] : null)));
  const popisekKazdy = uzky && posledni.length > 6 ? 2 : 1;

  const klavesa = (e: KeyboardEvent, m: MonthStat) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onVyber(m.year, m.monthIndex);
    }
  };

  return (
    <div ref={obal}>
      {sirka > 0 && (
        <svg className="st-graf" width={w} height={vyska} viewBox={`0 0 ${w} ${vyska}`} role="group" aria-label={tr("Tržby a zisk po měsících")}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={vlevo} x2={w - vpravo} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={t === 0 ? 1.5 : 1} />
              <text x={vlevo - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--muted)">{osaPopis(t)}</text>
            </g>
          ))}
          {posledni.map((m, i) => {
            const vybranyMesic = vybrany ? i === aktivniIdx : false;
            const zvyrazneny = vybrany ? vybranyMesic : i === posledni.length - 1;
            const x = stred(i) - sloupec / 2;
            const y0 = y(0);
            const y1 = y(Math.max(0, m.revenue));
            const popis = tr("{mesic}: tržby {trzby}, zisk {zisk}", { mesic: monthLabelLong(m.year, m.monthIndex), trzby: formatCurrencyRounded(m.revenue), zisk: formatCurrencyRounded(m.margin) });
            return (
              <g
                key={`${m.year}-${m.monthIndex}`}
                className="st-graf__sloupec"
                role="button"
                tabIndex={0}
                aria-pressed={vybranyMesic}
                aria-label={popis}
                onClick={() => onVyber(m.year, m.monthIndex)}
                onKeyDown={(e) => klavesa(e, m)}
              >
                <title>{popis}</title>
                <rect className="st-graf__plocha" x={vlevo + i * slot} y={nahore} width={slot} height={plochaH + dole} fill="transparent" rx={6} />
                <rect x={x} y={y1} width={sloupec} height={Math.max(0, y0 - y1)} rx={4} fill="var(--accent)" opacity={zvyrazneny ? 1 : 0.35} />
                {i % popisekKazdy === (posledni.length - 1) % popisekKazdy && (
                  <text x={stred(i)} y={vyska - 7} textAnchor="middle" fontSize={11} fill={zvyrazneny ? "var(--text)" : "var(--muted)"} fontWeight={zvyrazneny ? 700 : 400}>
                    {monthLabelShort(m.year, m.monthIndex).split(" ")[0]}
                  </text>
                )}
              </g>
            );
          })}
          {loniCara && <path d={loniCara} fill="none" stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="4 4" opacity={0.8} pointerEvents="none" />}
          <path d={ziskCara} fill="none" stroke="var(--success)" strokeWidth={2.4} strokeLinejoin="round" pointerEvents="none" />
          {posledni.map((m, i) => (
            <circle key={i} cx={stred(i)} cy={y(m.margin)} r={i === aktivniIdx ? 4 : 2.6} fill="var(--success)" pointerEvents="none" />
          ))}
        </svg>
      )}
      <div className="st-detail-mesice" aria-live="polite">
        <b>{monthLabelLong(aktivni.year, aktivni.monthIndex)}</b>
        <span>{tr("tržby {castka}", { castka: formatCurrencyRounded(aktivni.revenue) })}</span>
        <span>{tr("zisk {castka}", { castka: formatCurrencyRounded(aktivni.margin) })}</span>
        <span>{tr("přijato {zakazky}", { zakazky: zakazky(aktivni.count) })}</span>
        {aktivniLoni && <span className="st-tlumene">{tr("před rokem {castka}", { castka: formatCurrencyRounded(aktivniLoni.revenue) })}</span>}
      </div>
    </div>
  );
}
