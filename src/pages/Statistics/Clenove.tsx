import { useMemo, useState } from "react";
import { Card, Segmented } from "../../components/ui";
import type { ServerClen } from "../../lib/statistikyServer";
import { MAX_OTEVRENY_USEK_HODIN } from "../../lib/usekyPrace";
import { ZmenaStitek } from "./Dlazdice";
import { celeCislo, cislo, formatCurrencyRounded, formatDoba, zakazky } from "./format";
import { marginPercent } from "./margin";

/**
 * Záložka Členové: kdo kolik přijal, opravil a vydal, kolik na tom servis
 * vydělal a jak dlouho oprava trvala – s trendem proti srovnávacímu období.
 *
 * Přijal, Dokončil a Na opravách jsou ze `statistiky_technici` – tedy přesně
 * čísla z Nastavení → Tým. Opravil, tržba, zisk a doba jsou ze zakázek
 * přidělených technikovi a vydaných v období (stejná pravidla jako Tržby).
 */

type Razeni = "trzba" | "opraveno" | "doba";

export function Clenove({
  radky,
  nacitam,
  chyba,
  uzky,
  stitek,
  ziskStitek,
  porovnani,
  zakladKZobrazeni = 1,
}: {
  /** Už přepočtené podle DPH (upravClena); null = ještě nenačteno. */
  radky: ServerClen[] | null;
  nacitam: boolean;
  chyba: string | null;
  uzky: boolean;
  /** Štítek tržeb („bez DPH“, „vč. DPH“) nebo null u neplátce. */
  stitek: string | null;
  /** „bez DPH“ u plátce, jinak null. */
  ziskStitek: string | null;
  porovnani: string | null;
  /** Převod zobrazené tržby na základ bez DPH (marže je vždy ze základu). */
  zakladKZobrazeni?: number;
}) {
  const [razeni, setRazeni] = useState<Razeni>("trzba");
  const vsechny = useMemo(() => radky ?? [], [radky]);

  const serazene = useMemo(() => {
    const lide = vsechny.filter((r) => r.klic !== "bez");
    const bez = vsechny.filter((r) => r.klic === "bez");
    const klic = (r: ServerClen) =>
      razeni === "trzba" ? -r.trzba : razeni === "opraveno" ? -r.opraveno : r.dobaMedian ?? Number.POSITIVE_INFINITY;
    return [...lide.sort((a, b) => klic(a) - klic(b) || b.dokonceno - a.dokonceno || a.name.localeCompare(b.name, "cs")), ...bez];
  }, [vsechny, razeni]);

  const celkem = useMemo(
    () =>
      vsechny.reduce(
        (a, r) => ({
          prijato: a.prijato + r.prijato,
          opraveno: a.opraveno + r.opraveno,
          dokonceno: a.dokonceno + r.dokonceno,
          trzba: a.trzba + r.trzba,
          zisk: a.zisk + r.zisk,
          reklamace: a.reklamace + r.reklamace,
          hodiny: a.hodiny + r.odpracovanoHodin,
        }),
        { prijato: 0, opraveno: 0, dokonceno: 0, trzba: 0, zisk: 0, reklamace: 0, hodiny: 0 },
      ),
    [vsechny],
  );
  const maxTrzba = Math.max(1, ...vsechny.map((r) => r.trzba));
  const bezici = vsechny.some((r) => r.odpracovanoHodin > 0);

  if (chyba) {
    return (
      <Card className="st-karta" data-tour="statistics-clenove">
        <div className="st-tlumene">Statistiky členů se nepodařilo načíst: {chyba}</div>
      </Card>
    );
  }
  if (radky === null || (nacitam && radky.length === 0)) {
    return (
      <Card className="st-karta" data-tour="statistics-clenove">
        <div className="st-tlumene">Načítám členy…</div>
      </Card>
    );
  }

  return (
    <Card className="st-karta" data-tour="statistics-clenove" data-nacteno={nacitam ? undefined : "ano"}>
      <div className="st-karta__hlava">
        <h2>Členové týmu</h2>
        <span className="st-tlumene">Přijal, Dokončil a Na opravách = Nastavení → Tým</span>
      </div>
      {radky.length === 0 ? (
        <div className="st-tlumene">V období nikdo nic nepřijal, neopravil ani nevydal. Zkuste šipkou předchozí období.</div>
      ) : (
        <>
          <div className="st-souhrn">
            <div>
              <span className="st-tlumene">Opraveno</span>
              <b>{celeCislo(celkem.opraveno)}</b>
              <small>vydaných zakázek</small>
            </div>
            <div>
              <span className="st-tlumene">Tržby{stitek ? ` ${stitek}` : ""}</span>
              <b>{formatCurrencyRounded(celkem.trzba)}</b>
              <small>zisk {formatCurrencyRounded(celkem.zisk)}{ziskStitek ? ` ${ziskStitek}` : ""}</small>
            </div>
            <div>
              <span className="st-tlumene">Reklamace</span>
              <b>{celeCislo(celkem.reklamace)}</b>
              <small>přijaté v období</small>
            </div>
          </div>

          <div className="st-clenove__razeni">
            <Segmented<Razeni>
              ariaLabel="Řadit členy"
              size="sm"
              value={razeni}
              onChange={setRazeni}
              options={[
                { value: "trzba", label: "Tržby" },
                { value: "opraveno", label: "Opraveno" },
                { value: "doba", label: "Nejrychlejší" },
              ]}
            />
          </div>

          {uzky ? (
            <div className="st-clenove">
              {serazene.map((r) => (
                <ClenKarta key={r.klic} r={r} maxTrzba={maxTrzba} porovnani={porovnani} />
              ))}
            </div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="st-tabulka st-tabulka--clenove">
                <thead>
                  <tr>
                    <th>Člen</th>
                    <th className="c" title="Založené zakázky (jako v Týmu)">Přijal</th>
                    <th className="c" title="Zakázky přidělené technikovi a vydané v období">Opravil</th>
                    <th className="c" title="Kdo zakázku naposledy přepnul do hotového stavu (jako v Týmu)">Dokončil</th>
                    <th className="c">Tržby{stitek ? ` (${stitek})` : ""}</th>
                    <th className="c">Zisk{ziskStitek ? ` (${ziskStitek})` : ""}</th>
                    <th className="c" title="Medián / průměr od přijetí po vydání">Doba opravy</th>
                    <th className="c">Reklamace</th>
                    <th className="c" title="Čas ze stopek (jako v Týmu)">Na opravách</th>
                  </tr>
                </thead>
                <tbody>
                  {serazene.map((r) => {
                    const p = r.predchozi;
                    return (
                      <tr key={r.klic} data-clen={r.klic} data-trzba={Math.round(r.trzba)} data-opraveno={r.opraveno}>
                        <td className="n"><b>{r.name}</b></td>
                        <td className="c">{celeCislo(r.prijato)}</td>
                        <td className="c">
                          <b>{celeCislo(r.opraveno)}</b>
                          {p && <div><ZmenaStitek zmena={{ current: r.opraveno, previous: p.opraveno, formatAbsolute: celeCislo, absolute: true }} popis={porovnani} /></div>}
                        </td>
                        <td className="c">{celeCislo(r.dokonceno)}</td>
                        <td className="c">
                          <span className="st-pruh st-pruh--modry" aria-hidden="true"><i style={{ width: `${(Math.max(0, r.trzba) / maxTrzba) * 100}%` }} /></span>
                          <b>{r.trzba > 0 ? formatCurrencyRounded(r.trzba) : "—"}</b>
                          {p && (p.trzba > 0 || r.trzba > 0) && (
                            <div><ZmenaStitek zmena={{ current: r.trzba, previous: p.trzba, formatAbsolute: formatCurrencyRounded }} popis={porovnani} /></div>
                          )}
                        </td>
                        <td className="c">
                          {r.trzba > 0 || r.zisk !== 0 ? formatCurrencyRounded(r.zisk) : "—"}
                          {r.trzba > 0 && <div className="st-tlumene">{cislo(marginPercent(r.zisk, r.trzba * zakladKZobrazeni), 0)} %</div>}
                        </td>
                        <td className="c">
                          {formatDoba(r.dobaMedian)}
                          {r.dobaPrumer !== null && <div className="st-tlumene">ø {formatDoba(r.dobaPrumer)}</div>}
                        </td>
                        <td className="c">
                          {r.reklamace > 0 ? celeCislo(r.reklamace) : "—"}
                          {p && (p.reklamace > 0 || r.reklamace > 0) && (
                            <div><ZmenaStitek zmena={{ current: r.reklamace, previous: p.reklamace, formatAbsolute: celeCislo, absolute: true, invert: true }} popis={porovnani} /></div>
                          )}
                        </td>
                        <td className="c">{hodiny(r.odpracovanoHodin)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <details className="st-poznamka">
            <summary>Jak se počítá ▾</summary>
            <div>
              Přijal, Dokončil a Na opravách jsou stejná čísla jako v Nastavení → Tým: přijal = založil zakázku, dokončil = naposledy ji
              přepnul do hotového stavu (bez storna), na opravách = čas ze stopek{bezici ? ` (nezastavené stopky nejvýš ${MAX_OTEVRENY_USEK_HODIN} h za úsek)` : ""}.
              Opravil, tržby, zisk a doba jsou ze zakázek přidělených technikovi a vydaných v období – stejná pravidla jako Tržby na
              Přehledu, součet všech řádků je tedy stejný jako Tržby a Zisk tam{stitek ? `; tržby ${stitek}, zisk vždy bez DPH` : ""}.
              Reklamace podle technika původní zakázky. „Bez technika“ = zakázky bez přiděleného technika, z portálu a automatizací.
              {porovnani ? ` Šipky ukazují změnu ${porovnani}.` : ""}
            </div>
          </details>
        </>
      )}
    </Card>
  );
}

function hodiny(h: number): string {
  return h > 0 ? `${h.toLocaleString("cs-CZ", { maximumFractionDigits: 1 })} h` : "—";
}

/** Telefon: jedna karta na člena, nic se neposouvá do strany. */
function ClenKarta({ r, maxTrzba, porovnani }: { r: ServerClen; maxTrzba: number; porovnani: string | null }) {
  const p = r.predchozi;
  return (
    <div className="st-clen" data-clen={r.klic} data-trzba={Math.round(r.trzba)} data-opraveno={r.opraveno}>
      <div className="st-clen__hlava">
        <span className="st-clen__jmeno">{r.name}</span>
        <span className="st-clen__trzba">{r.trzba > 0 ? formatCurrencyRounded(r.trzba) : "—"}</span>
      </div>
      <span className="st-pruh st-pruh--modry" aria-hidden="true"><i style={{ width: `${(Math.max(0, r.trzba) / maxTrzba) * 100}%` }} /></span>
      <dl className="st-clen__cisla">
        <div><dt>Přijal</dt><dd>{celeCislo(r.prijato)}</dd></div>
        <div><dt>Opravil</dt><dd>{celeCislo(r.opraveno)}</dd></div>
        <div><dt>Dokončil</dt><dd>{celeCislo(r.dokonceno)}</dd></div>
        <div><dt>Zisk</dt><dd>{r.trzba > 0 || r.zisk !== 0 ? formatCurrencyRounded(r.zisk) : "—"}</dd></div>
        <div><dt>Doba (medián)</dt><dd>{formatDoba(r.dobaMedian)}</dd></div>
        <div><dt>Reklamace</dt><dd>{r.reklamace > 0 ? celeCislo(r.reklamace) : "—"}</dd></div>
      </dl>
      <div className="st-clen__pata">
        <span className="st-tlumene">
          {r.odpracovanoHodin > 0 ? `na opravách ${hodiny(r.odpracovanoHodin)}` : zakazky(r.opraveno)}
        </span>
        {p && (p.trzba > 0 || r.trzba > 0) && (
          <span className="st-clen__trend">
            <span className="st-tlumene">tržby</span>
            <ZmenaStitek zmena={{ current: r.trzba, previous: p.trzba, formatAbsolute: formatCurrencyRounded }} popis={porovnani} />
          </span>
        )}
      </div>
    </div>
  );
}
