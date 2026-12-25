import { useMemo, useState, type CSSProperties } from "react";
import { Button, Segmented } from "../../components/ui";
import { celeCislo, procenta, zakazky } from "./format";
import {
  denDlouze,
  NEUVEDENO,
  popisHodiny,
  rozlozeniZBunek,
  rozsahHodin,
  rozsahHodinText,
  shrnutiHodin,
  zpusobyZBunek,
  type BunkaHodin,
  type Udalost,
} from "./hodiny";
import { denZkratka } from "../../i18n/format";
import { tr } from "../../i18n/preklad";
import { nazevPredani } from "../../lib/handoffOptions";

/**
 * Heatmapa den v týdnu × hodina: kdy lidé nosí zařízení a kdy si je berou.
 *
 * Jedna barva (akcent servisu) od světlé po tmavou – jde o množství, ne
 * o rozlišení kategorií. Číslo v buňce je jen tam, kde je co číst; zbytek
 * říká barva a titulek. Tabulka pod grafem je pro ty, kdo barvy nerozliší,
 * a pro kopírování do mailu.
 */
export function HodinyChart({
  bunky,
  uzky = false,
}: {
  /** Buňky den × hodina × způsob ze serveru (příjmy i výdeje v období, storno bez výdeje). */
  bunky: BunkaHodin[];
  /** Telefon: hodiny po dvou, bez sloupce „celkem“ – vejde se bez posouvání. */
  uzky?: boolean;
}) {
  const [udalost, setUdalost] = useState<Udalost>("prijem");
  /* Způsob převzetí / předání: „Osobně“ ukáže, kdy lidé chodí na pobočku,
     „Poštou“ kdy přijíždí kurýr. Null = vše. */
  const [zpusob, setZpusob] = useState<string | null>(null);
  const [showTable, setShowTable] = useState(false);
  const [hover, setHover] = useState<{ den: number; hodina: number } | null>(null);

  const zpusoby = useMemo(() => zpusobyZBunek(bunky, udalost), [bunky, udalost]);
  const vsech = useMemo(() => zpusoby.reduce((a, z) => a + z.pocet, 0), [zpusoby]);
  // Po přepnutí události nemusí vybraný způsob existovat – pak zpátky na vše.
  const zpusobPlatny = zpusob !== null && zpusoby.some((z) => z.zpusob === zpusob) ? zpusob : null;

  const r = useMemo(() => rozlozeniZBunek(bunky, udalost, zpusobPlatny), [bunky, udalost, zpusobPlatny]);
  const { od, do: doH } = rozsahHodin(r);
  const hodiny = Array.from({ length: doH - od + 1 }, (_, i) => od + i);
  /* Sloupce grafu: na počítači hodina, na telefonu dvě hodiny (8–10, 10–12…),
     aby se celý týden vešel na 343 px bez posouvání do strany. */
  const krok = uzky ? 2 : 1;
  const sloupce: Sloupec[] = [];
  for (let h = od; h <= doH; h += krok) sloupce.push({ od: h, do: Math.min(doH, h + krok - 1) });
  const hodnota = (den: number[], sl: Sloupec) => {
    let n = 0;
    for (let h = sl.od; h <= sl.do; h += 1) n += den[h];
    return n;
  };
  const max = Math.max(1, ...r.matice.flatMap((den) => sloupce.map((sl) => hodnota(den, sl))));
  const shrnuti = shrnutiHodin(r, udalost);
  /** „12 % příjmů“ */
  const podil = (n: number) => {
    const procent = procenta(Math.round((n / r.celkem) * 100));
    return udalost === "prijem" ? tr("{procent} příjmů", { procent }) : tr("{procent} výdejů", { procent });
  };

  const ovladani = (
    <>
      <Prepinac udalost={udalost} onChange={setUdalost} />
      {zpusoby.length > 1 && (
        <VyberZpusobu udalost={udalost} zpusoby={zpusoby} vybrany={zpusobPlatny} onChange={setZpusob} />
      )}
    </>
  );

  if (r.celkem === 0) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" }}>{ovladani}</div>
        <div style={{ color: "var(--muted)", fontSize: "var(--text-base)" }}>
          {udalost === "prijem" ? tr("V období nebyla přijata žádná zakázka.") : tr("V období nebyla vydána žádná zakázka.")}
        </div>
      </div>
    );
  }

  /* Pět stupňů jedné barvy. Prázdná buňka je jen rám; plná sytost patří
     špičce, ať je na první pohled vidět, kam se provoz soustředí. */
  const barva = (n: number): string => {
    if (n === 0) return "transparent";
    const podil = n / max;
    const pct = podil >= 0.8 ? 100 : podil >= 0.6 ? 78 : podil >= 0.4 ? 56 : podil >= 0.2 ? 36 : 18;
    return `color-mix(in srgb, var(--accent) ${pct}%, var(--panel))`;
  };
  const inkoust = (n: number): string => (n / max >= 0.6 ? "var(--accent-contrast, #fff)" : "var(--text)");

  const hoverSloupec = hover ? sloupce.find((sl) => sl.od === hover.hodina) ?? null : null;
  const hovered = hover && hoverSloupec ? hodnota(r.matice[hover.den], hoverSloupec) : 0;
  const popisSloupce = (sl: Sloupec) => (sl.od === sl.do ? popisHodiny(sl.od) : rozsahHodinText(sl.od, sl.do + 1));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" }}>
        {ovladani}
        <span style={{ fontSize: "var(--text-sm)", color: "var(--muted)" }}>
          {zpusobPlatny ? tr("{zakazky} z {celkem}", { zakazky: zakazky(r.celkem), celkem: celeCislo(vsech) }) : zakazky(r.celkem)}{uzky ? "" : ` · ${tr("čas servisu (Praha)")}`}
        </span>
        <span style={{ marginLeft: "auto" }}>
          <Button variant="ghost" size="sm" onClick={() => setShowTable((v) => !v)} aria-expanded={showTable}>
            {showTable ? tr("Skrýt tabulku") : tr("Zobrazit tabulku")}
          </Button>
        </span>
      </div>

      {shrnuti && <div style={{ fontSize: "var(--text-base)", color: "var(--text)" }}>{shrnuti}</div>}

      <div style={{ overflowX: uzky ? "visible" : "auto" }}>
        <div
          role="img"
          aria-label={udalost === "prijem" ? tr("Rozložení příjmů podle dne v týdnu a hodiny") : tr("Rozložení výdejů podle dne v týdnu a hodiny")}
          style={{
            display: "grid",
            gridTemplateColumns: uzky ? `28px repeat(${sloupce.length}, minmax(0, 1fr))` : `36px repeat(${sloupce.length}, minmax(28px, 1fr)) 48px`,
            gap: 2,
            minWidth: uzky ? 0 : 36 + sloupce.length * 30 + 48,
            fontVariantNumeric: "tabular-nums",
            fontSize: "var(--text-xs)",
          }}
          onMouseLeave={() => setHover(null)}
        >
          <div />
          {sloupce.map((sl) => (
            <div key={`h${sl.od}`} style={{ textAlign: "center", color: "var(--muted)", padding: "2px 0", whiteSpace: "nowrap", fontSize: uzky ? 10 : undefined }}>
              {/* Na telefonu jen začátek dvouhodiny – „10–12“ se do buňky nevejde. */}
              {sl.od}
            </div>
          ))}
          {!uzky && <div style={{ textAlign: "right", color: "var(--muted)", padding: "2px 4px" }}>{tr("celkem")}</div>}

          {r.matice.map((den, d) => (
            <RadekDne key={d} d={d} den={den} sloupce={sloupce} hodnota={hodnota} popisSloupce={popisSloupce} uzky={uzky} barva={barva} inkoust={inkoust} max={max} hover={hover} setHover={setHover} celkemDne={r.podleDne[d]} podil={podil} />
          ))}

          <div style={{ textAlign: "right", color: "var(--muted)", padding: "4px 4px 0 0" }}>Σ</div>
          {sloupce.map((sl) => {
            const n = hodnota(r.podleHodiny, sl);
            return (
              <div key={`s${sl.od}`} style={{ textAlign: "center", color: "var(--muted)", padding: "4px 0 0" }}>
                {n > 0 ? celeCislo(n) : ""}
              </div>
            );
          })}
          {!uzky && <div style={{ textAlign: "right", color: "var(--text)", fontWeight: 700, padding: "4px 4px 0 0" }}>{celeCislo(r.celkem)}</div>}
        </div>
      </div>

      <div aria-live="polite" style={{ minHeight: "1.4em", fontSize: "var(--text-sm)", color: "var(--muted)" }}>
        {hover && hoverSloupec
          ? `${denDlouze(hover.den)[0].toUpperCase()}${denDlouze(hover.den).slice(1)} ${popisSloupce(hoverSloupec)}: ${zakazky(hovered)}` +
            (hovered > 0 ? ` (${podil(hovered)})` : "")
          : uzky
            ? tr("Sloupce jsou po dvou hodinách (10 = 10–12 h). Klepněte na buňku pro podrobnosti.")
            : tr("Najeďte nebo klepněte na buňku pro podrobnosti.")}
      </div>

      {showTable && (
        <div style={{ overflowX: "auto" }}>
          <table style={{ borderCollapse: "collapse", fontSize: "var(--text-sm)", fontVariantNumeric: "tabular-nums" }}>
            <thead>
              <tr style={{ borderBottom: "1px solid var(--border)" }}>
                <th style={th("left")}>{tr("Hodina")}</th>
                {r.matice.map((_, d) => <th key={d} style={th("right")}>{denZkratka(d)}</th>)}
                <th style={th("right")}>{tr("Celkem")}</th>
              </tr>
            </thead>
            <tbody>
              {hodiny.map((h) => (
                <tr key={h} style={{ borderBottom: "1px solid var(--border)" }}>
                  <td style={{ ...td, textAlign: "left" }}>{popisHodiny(h)}</td>
                  {r.matice.map((den, d) => (
                    <td key={d} style={{ ...td, textAlign: "right", color: den[h] === 0 ? "var(--muted)" : "var(--text)" }}>{den[h] === 0 ? "–" : celeCislo(den[h])}</td>
                  ))}
                  <td style={{ ...td, textAlign: "right", fontWeight: 700 }}>{celeCislo(r.podleHodiny[h])}</td>
                </tr>
              ))}
              <tr>
                <td style={{ ...td, textAlign: "left", fontWeight: 700 }}>{tr("Celkem")}</td>
                {r.podleDne.map((n, d) => <td key={d} style={{ ...td, textAlign: "right", fontWeight: 700 }}>{celeCislo(n)}</td>)}
                <td style={{ ...td, textAlign: "right", fontWeight: 700 }}>{celeCislo(r.celkem)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Prepinac({ udalost, onChange }: { udalost: Udalost; onChange: (u: Udalost) => void }) {
  return (
    <Segmented<Udalost>
      ariaLabel={tr("Událost")}
      size="sm"
      value={udalost}
      onChange={onChange}
      options={[
        { value: "prijem", label: tr("Příjem", undefined, "zakázek"), title: tr("Kdy lidé zakázky přinášejí (založení zakázky)") },
        { value: "vydej", label: tr("Výdej", undefined, "zakázek"), title: tr("Kdy si je berou (přepnutí do koncového stavu)") },
      ]}
    />
  );
}

/**
 * Filtr způsobu převzetí / předání. Do čtyř hodnot přepínač vedle
 * události, víc hodnot (servis píše vlastní texty) už je na roletku.
 */
function VyberZpusobu({
  udalost,
  zpusoby,
  vybrany,
  onChange,
}: {
  udalost: Udalost;
  zpusoby: Array<{ zpusob: string; pocet: number }>;
  vybrany: string | null;
  onChange: (z: string | null) => void;
}) {
  const popisek = udalost === "prijem" ? tr("Způsob převzetí") : tr("Způsob předání");
  const nazev = (z: string) => (z === NEUVEDENO ? tr("Neuvedeno") : nazevPredani(z));
  const VSE = "\u0000vse";
  if (zpusoby.length <= 4) {
    return (
      <Segmented<string>
        ariaLabel={popisek}
        size="sm"
        value={vybrany ?? VSE}
        onChange={(v) => onChange(v === VSE ? null : v)}
        options={[
          { value: VSE, label: tr("Vše") },
          ...zpusoby.map((z) => ({ value: z.zpusob, label: nazev(z.zpusob), title: `${nazev(z.zpusob)}: ${zakazky(z.pocet)}` })),
        ]}
      />
    );
  }
  return (
    <label style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-2)", fontSize: "var(--text-sm)", color: "var(--muted)" }}>
      {popisek}
      <select
        value={vybrany ?? VSE}
        onChange={(e) => onChange(e.target.value === VSE ? null : e.target.value)}
        style={{
          padding: "6px 10px", borderRadius: "var(--radius-xs)", border: "1px solid var(--border)",
          background: "var(--panel)", color: "var(--text)", font: "inherit",
        }}
      >
        <option value={VSE}>{tr("Vše")}</option>
        {zpusoby.map((z) => (
          <option key={z.zpusob} value={z.zpusob}>{nazev(z.zpusob)} ({z.pocet})</option>
        ))}
      </select>
    </label>
  );
}

type Sloupec = { od: number; do: number };

function RadekDne({
  d, den, sloupce, hodnota, popisSloupce, uzky, barva, inkoust, max, hover, setHover, celkemDne, podil,
}: {
  d: number;
  den: number[];
  sloupce: Sloupec[];
  hodnota: (den: number[], sl: Sloupec) => number;
  popisSloupce: (sl: Sloupec) => string;
  uzky: boolean;
  barva: (n: number) => string;
  inkoust: (n: number) => string;
  max: number;
  hover: { den: number; hodina: number } | null;
  setHover: (h: { den: number; hodina: number } | null) => void;
  celkemDne: number;
  podil: (n: number) => string;
}) {
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", color: "var(--muted)", fontWeight: 600 }}>{denZkratka(d)}</div>
      {sloupce.map((sl) => {
        const h = sl.od;
        const n = hodnota(den, sl);
        const aktivni = hover?.den === d && hover.hodina === h;
        return (
          <div
            key={h}
            title={`${denDlouze(d)} ${popisSloupce(sl)}: ${zakazky(n)}`}
            onMouseEnter={() => setHover({ den: d, hodina: h })}
            onFocus={() => setHover({ den: d, hodina: h })}
            onClick={() => setHover({ den: d, hodina: h })}
            tabIndex={0}
            style={{
              height: uzky ? 30 : 28,
              borderRadius: 4,
              background: barva(n),
              border: `1px solid ${n === 0 ? "var(--border)" : "transparent"}`,
              outline: aktivni ? "2px solid var(--accent)" : "none",
              outlineOffset: 1,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: inkoust(n),
              fontWeight: n / max >= 0.6 ? 700 : 500,
              cursor: "default",
            }}
          >
            {n > 0 && n / max >= 0.4 ? celeCislo(n) : ""}
          </div>
        );
      })}
      {!uzky && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", paddingRight: 4, color: "var(--text)", fontWeight: 600 }} title={`${denDlouze(d)}: ${zakazky(celkemDne)} (${podil(celkemDne)})`}>
          {celkemDne > 0 ? celeCislo(celkemDne) : ""}
        </div>
      )}
    </>
  );
}

function th(align: "left" | "right"): CSSProperties {
  return { padding: "var(--space-1) var(--space-2)", textAlign: align, color: "var(--muted)", fontWeight: 600, whiteSpace: "nowrap" };
}

const td: CSSProperties = { padding: "var(--space-1) var(--space-2)", whiteSpace: "nowrap" };
