import type { ReactNode } from "react";
import { Card } from "../../components/ui";
import { procenta } from "./format";
import { tr } from "../../i18n/preklad";

/**
 * Změna oproti srovnávacímu období.
 *
 * Procenta dávají smysl jen tehdy, když bylo předchozí období nenulové;
 * jinak (a u veličin, kde procento z procenta mate – marže, dny) se ukáže
 * absolutní rozdíl formátovaný volajícím.
 */
export type Zmena = {
  current: number;
  previous: number;
  /** Formát absolutního rozdílu (částka, počet, dny). Dostává kladné číslo. */
  formatAbsolute: (n: number) => string;
  /** true = vždy absolutní rozdíl. */
  absolute?: boolean;
  /** true = růst je špatná zpráva (náklady, slevy, doba zakázky, reklamace). */
  invert?: boolean;
};

export function ZmenaStitek({ zmena, popis }: { zmena: Zmena; popis?: string | null }) {
  const diff = zmena.current - zmena.previous;
  // Zaokrouhlovací šum (0,000001 Kč po přepočtu DPH) není změna.
  const smer: "up" | "down" | "flat" = Math.abs(diff) < 1e-6 ? "flat" : diff > 0 ? "up" : "down";
  let text: string;
  if (smer === "flat") text = tr("beze změny");
  else {
    const z = diff > 0 ? "+" : "−";
    if (!zmena.absolute && zmena.previous > 0) {
      const pct = (Math.abs(diff) / zmena.previous) * 100;
      text = `${z}${procenta(pct, pct < 10 ? 1 : 0)}`;
    } else {
      text = `${z}${zmena.formatAbsolute(Math.abs(diff))}`;
    }
  }
  const dobra = smer === "flat" ? null : zmena.invert ? smer === "down" : smer === "up";
  const trida = dobra === null ? "st-zmena" : dobra ? "st-zmena st-zmena--dobra" : "st-zmena st-zmena--spatna";
  return (
    <span className={trida} title={popis ? tr("Změna {popis}", { popis }) : tr("Změna oproti srovnávacímu období")}>
      {smer !== "flat" && <span aria-hidden="true">{smer === "up" ? "▲" : "▼"}</span>}
      {text}
    </span>
  );
}

/**
 * Křivka posledních měsíců pod hlavním číslem. Jen tvar trendu – přesná
 * čísla jsou v grafu níž. Šířku bere z dlaždice (viewBox bez zachování
 * poměru), tloušťka čáry zůstane díky non-scaling-stroke stejná.
 */
export function Krivka({ hodnoty, popis }: { hodnoty: number[]; popis: string }) {
  if (hodnoty.length < 2 || hodnoty.every((v) => v === 0)) return <span className="st-krivka" aria-hidden="true" />;
  const w = 100;
  const h = 34;
  const min = Math.min(...hodnoty);
  const max = Math.max(...hodnoty);
  const rozsah = max - min || 1;
  const body = hodnoty.map((v, i) => [(i / (hodnoty.length - 1)) * w, h - 3 - ((v - min) / rozsah) * (h - 8)] as const);
  const d = body.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`).join(" ");
  const plocha = `${d} L${w} ${h} L0 ${h} Z`;
  return (
    <svg className="st-krivka" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={popis}>
      <path d={plocha} fill="var(--accent)" opacity={0.1} />
      <path d={d} fill="none" stroke="var(--accent)" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function HlavniDlazdice({
  nazev,
  stitek,
  hodnota,
  zmena,
  popisZmeny,
  podtext,
  krivka,
  popisKrivky,
}: {
  nazev: string;
  /** „bez DPH“ / „vč. DPH“ – malým písmem za názvem. */
  stitek?: string | null;
  hodnota: string;
  zmena?: Zmena;
  popisZmeny?: string | null;
  podtext?: ReactNode;
  krivka?: number[];
  popisKrivky?: string;
}) {
  return (
    <Card className="st-dlazdice" data-dlazdice={nazev}>
      <div className="st-dlazdice__k">
        <span>{nazev}</span>
        {stitek && <small>{stitek}</small>}
      </div>
      <div className="st-dlazdice__v">{hodnota}</div>
      <div className="st-dlazdice__radek">
        {zmena && <ZmenaStitek zmena={zmena} popis={popisZmeny} />}
        {podtext && <span className="st-dlazdice__s">{podtext}</span>}
      </div>
      {krivka && <Krivka hodnoty={krivka} popis={popisKrivky ?? tr("{nazev} za posledních {pocet} měsíců", { nazev, pocet: krivka.length })} />}
    </Card>
  );
}

export function MalaDlazdice({
  nazev,
  hodnota,
  zmena,
  popisZmeny,
  podtext,
}: {
  nazev: string;
  hodnota: string;
  zmena?: Zmena;
  popisZmeny?: string | null;
  podtext?: ReactNode;
}) {
  return (
    <Card data-dlazdice={nazev}>
      <div className="st-mini__k" title={nazev}>{nazev}</div>
      <div className="st-mini__v">{hodnota}</div>
      {zmena ? <ZmenaStitek zmena={zmena} popis={popisZmeny} /> : podtext ? <div className="st-mini__s">{podtext}</div> : null}
    </Card>
  );
}

/** Kostra dlaždice, dokud se čísla počítají (e2e čeká na zmizení `.stats-skeleton`). */
export function KostraDlazdice({ mala = false }: { mala?: boolean }) {
  return (
    <Card className={mala ? undefined : "st-dlazdice"} aria-hidden="true">
      <span className="st-skeleton stats-skeleton" style={{ width: "55%", height: 12 }} />
      <span className="st-skeleton stats-skeleton" style={{ width: "75%", height: mala ? 18 : 26, marginTop: 8 }} />
      {!mala && <span className="st-skeleton stats-skeleton" style={{ width: "100%", height: 28, marginTop: 10 }} />}
    </Card>
  );
}
