import { useMemo, useState } from "react";
import { Button, Card, Segmented } from "../../components/ui";
import { formatCurrencyRounded, procentniBody, procenta } from "./format";
import type { MarginRow } from "./margin";
import { tr, trD, trText } from "../../i18n/preklad";

/**
 * Žebříček oprav a zařízení: kolik kusů, tržby, náklady, zisk a marže –
 * a jak se to změnilo oproti srovnávacímu období. Na počítači tabulka, na
 * telefonu řádky jako karty (název, zisk, marže), ať nic neujíždí do strany.
 * Klik zúží celé statistiky na tu opravu / zařízení.
 */
export type DruhZebricku = "repair" | "device";
type Razeni = "margin" | "revenue" | "count" | "pct";

const RAZENI: Array<{ value: Razeni; label: string }> = [
  { value: "margin", label: trText("Zisk") },
  { value: "revenue", label: trText("Tržby") },
  { value: "count", label: trText("Počet") },
  { value: "pct", label: trText("Marže") },
];

const NA_ZACATKU = 6;

function seradit(rows: MarginRow[], r: Razeni): MarginRow[] {
  const klic = (x: MarginRow) => (r === "margin" ? x.margin : r === "revenue" ? x.revenue : r === "count" ? x.count : x.noCostData ? -Infinity : x.marginPct);
  return [...rows].sort((a, b) => klic(b) - klic(a) || b.count - a.count || a.name.localeCompare(b.name, "cs"));
}

function trida(pct: number, bezNakladu: boolean): string {
  if (bezNakladu) return "st-pruh st-pruh--modry";
  if (pct < 0) return "st-pruh st-pruh--zaporna";
  if (pct < 50) return "st-pruh st-pruh--nizka";
  return "st-pruh";
}

/** Barva podle marže v %, délka podle `sirka` (na telefonu podíl na největším zisku), jinak podle marže. */
function Pruh({ pct, bezNakladu, sirka }: { pct: number; bezNakladu: boolean; sirka?: number }) {
  const delka = bezNakladu ? 100 : Math.max(0, Math.min(100, sirka ?? pct));
  return (
    <span className={trida(pct, bezNakladu)} aria-hidden="true">
      <i style={{ width: `${delka}%` }} />
    </span>
  );
}

function zmenaPocetText(d: number): string {
  return d === 0 ? "±0" : `${d > 0 ? "+" : "−"}${Math.abs(d)}`;
}

function zmenaMarzeText(d: number): string {
  if (Math.abs(d) < 0.5) return `±${procentniBody(0)}`;
  return `${d > 0 ? "+" : "−"}${procentniBody(Math.abs(d))}`;
}

export function Zebricek({
  opravy,
  zarizeni,
  opravyPred,
  zarizeniPred,
  porovnani,
  vybrano,
  onVyber,
  uzky,
}: {
  opravy: MarginRow[];
  zarizeni: MarginRow[];
  /** Řádky srovnávacího období; null = porovnání vypnuté. */
  opravyPred: MarginRow[] | null;
  zarizeniPred: MarginRow[] | null;
  porovnani: string | null;
  vybrano: { type: DruhZebricku; value: string } | null;
  onVyber: (druh: DruhZebricku, nazev: string) => void;
  uzky: boolean;
}) {
  const [druh, setDruh] = useState<DruhZebricku>(vybrano?.type ?? "repair");
  const [razeni, setRazeni] = useState<Razeni>("margin");
  const [vse, setVse] = useState(false);

  const radky = druh === "repair" ? opravy : zarizeni;
  const pred = druh === "repair" ? opravyPred : zarizeniPred;
  const predMapa = useMemo(() => (pred ? new Map(pred.map((r) => [r.key, r])) : null), [pred]);
  const serazene = useMemo(() => seradit(radky, razeni), [radky, razeni]);
  const zobrazene = vse ? serazene : serazene.slice(0, NA_ZACATKU);
  const maxZisk = Math.max(1, ...radky.map((r) => Math.abs(r.margin)));
  const vybranyNazev = vybrano?.type === druh ? vybrano.value : null;

  const hlavicka = (
    <div className="st-karta__hlava">
      <Segmented<DruhZebricku>
        ariaLabel={tr("Žebříček")}
        size="sm"
        value={druh}
        onChange={(d) => { setDruh(d); setVse(false); }}
        options={[
          { value: "repair", label: tr("Opravy") },
          { value: "device", label: tr("Zařízení") },
        ]}
      />
      {!uzky && <span className="st-tlumene">{tr("klik zúží celé statistiky")}</span>}
      <span className="st-mezera" />
      <label className="st-tlumene" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
        {tr("Řadit")}
        <select className="st-vyber" value={razeni} onChange={(e) => setRazeni(e.target.value as Razeni)} aria-label={tr("Řadit žebříček podle")}>
          {RAZENI.map((r) => <option key={r.value} value={r.value}>{trD(r.label)}</option>)}
        </select>
      </label>
    </div>
  );

  if (radky.length === 0) {
    return (
      <Card className="st-karta" data-tour="statistics-zebricek">
        {hlavicka}
        <div className="st-tlumene">
          {druh === "repair" ? tr("Ve vybraném období nejsou žádné provedené opravy vydaných zakázek.") : tr("Ve vybraném období nejsou žádná vydaná zařízení.")}
        </div>
      </Card>
    );
  }

  return (
    <Card className="st-karta" data-tour="statistics-zebricek">
      {hlavicka}
      {uzky ? (
        <div aria-label={druh === "repair" ? tr("Žebříček oprav") : tr("Žebříček zařízení")} role="group">
          {zobrazene.map((r) => {
            const idx = serazene.indexOf(r) + 1;
            const p = predMapa?.get(r.key);
            const dm = p && !p.noCostData && !r.noCostData && p.revenue > 0 ? r.marginPct - p.marginPct : null;
            return (
              <button
                key={r.key}
                type="button"
                className={`st-radek${vybranyNazev === r.name ? " st-vybrany" : ""}`}
                aria-pressed={vybranyNazev === r.name}
                onClick={() => onVyber(druh, r.name)}
              >
                <div className="st-radek__1">
                  <span className="st-poradi" style={{ marginRight: 0 }}>{idx}</span>
                  <span className="st-radek__nazev">{r.name}</span>
                  <span className="st-radek__castka">{formatCurrencyRounded(r.margin)}</span>
                </div>
                <div className="st-radek__2">
                  <span>{`${r.count}×${p ? ` (${zmenaPocetText(r.count - p.count)})` : ""} · ${tr("tržby {castka}", { castka: formatCurrencyRounded(r.revenue) })}`}</span>
                  <span className={dm !== null && dm <= -5 ? "st-cervena" : undefined}>
                    {r.noCostData ? tr("bez nákladů") : procenta(r.marginPct)}
                    {dm !== null && ` (${zmenaMarzeText(dm)})`}
                  </span>
                </div>
                <Pruh pct={r.marginPct} sirka={(Math.max(0, r.margin) / maxZisk) * 100} bezNakladu={r.noCostData} />
              </button>
            );
          })}
        </div>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="st-tabulka">
            <thead>
              <tr>
                <th>{druh === "repair" ? tr("Oprava") : tr("Zařízení", undefined, "jedno")}</th>
                <th className="c">{predMapa ? tr("Počet (změna)") : tr("Počet")}</th>
                <th className="c">{tr("Tržby")}</th>
                <th className="c">{tr("Náklady")}</th>
                <th className="c">{tr("Zisk")}</th>
                <th className="c">{tr("Marže")}</th>
                {predMapa && <th className="c" title={porovnani ?? undefined}>{tr("Změna marže")}</th>}
              </tr>
            </thead>
            <tbody>
              {zobrazene.map((r) => {
                const idx = serazene.indexOf(r) + 1;
                const p = predMapa?.get(r.key);
                const dm = p && !p.noCostData && !r.noCostData && p.revenue > 0 ? r.marginPct - p.marginPct : null;
                const vyb = vybranyNazev === r.name;
                return (
                  <tr
                    key={r.key}
                    role="button"
                    tabIndex={0}
                    aria-pressed={vyb}
                    className={vyb ? "st-vybrany" : undefined}
                    onClick={() => onVyber(druh, r.name)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onVyber(druh, r.name);
                      }
                    }}
                    title={tr("Zúžit statistiky: {name}", { name: r.name })}
                  >
                    <td className="n"><span className="st-poradi">{idx}</span><b>{r.name}</b></td>
                    <td className="c">
                      {r.count}×
                      {p !== undefined && <span className="st-tlumene"> {zmenaPocetText(r.count - p.count)}</span>}
                      {predMapa && p === undefined && <span className="st-tlumene"> {tr("nové")}</span>}
                    </td>
                    <td className="c">{formatCurrencyRounded(r.revenue)}</td>
                    <td className="c st-tlumene">{r.noCostData ? "—" : formatCurrencyRounded(r.cost)}</td>
                    <td className="c"><b className={r.margin < 0 ? "st-cervena" : undefined}>{formatCurrencyRounded(r.margin)}</b></td>
                    <td className="c">
                      <Pruh pct={r.marginPct} bezNakladu={r.noCostData} />
                      {r.noCostData ? <span className="st-tlumene">{tr("bez nákladů")}</span> : procenta(r.marginPct)}
                    </td>
                    {predMapa && (
                      <td className={`c ${dm === null ? "st-tlumene" : dm <= -5 ? "st-cervena" : dm > 0.5 ? "st-zelena" : "st-tlumene"}`}>
                        {dm === null ? "—" : zmenaMarzeText(dm)}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {serazene.length > NA_ZACATKU && (
        <div className="st-vic">
          <Button variant="ghost" size="sm" onClick={() => setVse((v) => !v)} aria-expanded={vse}>
            {vse ? tr("Zobrazit méně") : druh === "repair" ? tr("Zobrazit všech {pocet} oprav", { pocet: serazene.length }) : tr("Zobrazit všech {pocet} zařízení", { pocet: serazene.length })}
          </Button>
        </div>
      )}
    </Card>
  );
}
