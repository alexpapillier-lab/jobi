import { useMemo, useState } from "react";
import { Card, Segmented } from "../../components/ui";
import type { ServerClen } from "../../lib/statistikyServer";
import { MAX_OTEVRENY_USEK_HODIN } from "../../lib/usekyPrace";
import { ZmenaStitek } from "./Dlazdice";
import { celeCislo, formatCurrencyRounded, formatDoba, procenta, zakazky } from "./format";
import { marginPercent } from "./margin";
import { localeJazyka } from "../../i18n/format";
import { tr, trD, trText } from "../../i18n/preklad";

/**
 * Záložka Členové: kdo kolik přijal, opravil a vydal, kolik na tom servis
 * vydělal a jak dlouho oprava trvala – s trendem proti srovnávacímu období.
 *
 * Přijal, Dokončil a Na opravách jsou ze `statistiky_technici` – tedy přesně
 * čísla z Nastavení → Tým. Opravil, tržba, zisk a doba jsou ze zakázek
 * přidělených technikovi a vydaných v období (stejná pravidla jako Tržby).
 */

/** Řádek „bez technika“ pojmenovává databáze česky. */
const BEZ_TECHNIKA = trText("Bez technika (portál, automat)");
const jmeno = (r: ServerClen): string => (r.name === BEZ_TECHNIKA ? trD(BEZ_TECHNIKA) : r.name);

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
        <div className="st-tlumene">{tr("Statistiky členů se nepodařilo načíst: {chyba}", { chyba })}</div>
      </Card>
    );
  }
  if (radky === null || (nacitam && radky.length === 0)) {
    return (
      <Card className="st-karta" data-tour="statistics-clenove">
        <div className="st-tlumene">{tr("Načítám členy…")}</div>
      </Card>
    );
  }

  return (
    <Card className="st-karta" data-tour="statistics-clenove" data-nacteno={nacitam ? undefined : "ano"}>
      <div className="st-karta__hlava">
        <h2>{tr("Členové týmu")}</h2>
        <span className="st-tlumene">{tr("Přijal, Dokončil a Na opravách = Nastavení → Tým")}</span>
      </div>
      {radky.length === 0 ? (
        <div className="st-tlumene">{tr("V období nikdo nic nepřijal, neopravil ani nevydal. Zkuste šipkou předchozí období.")}</div>
      ) : (
        <>
          <div className="st-souhrn">
            <div>
              <span className="st-tlumene">{tr("Opraveno")}</span>
              <b>{celeCislo(celkem.opraveno)}</b>
              <small>{tr("vydaných zakázek")}</small>
            </div>
            <div>
              <span className="st-tlumene">{tr("Tržby")}{stitek ? ` ${stitek}` : ""}</span>
              <b>{formatCurrencyRounded(celkem.trzba)}</b>
              <small>{tr("zisk {castka}", { castka: `${formatCurrencyRounded(celkem.zisk)}${ziskStitek ? ` ${ziskStitek}` : ""}` })}</small>
            </div>
            <div>
              <span className="st-tlumene">{tr("Reklamace", undefined, "počet")}</span>
              <b>{celeCislo(celkem.reklamace)}</b>
              <small>{tr("přijaté v období")}</small>
            </div>
          </div>

          <div className="st-clenove__razeni">
            <Segmented<Razeni>
              ariaLabel={tr("Řadit členy")}
              size="sm"
              value={razeni}
              onChange={setRazeni}
              options={[
                { value: "trzba", label: tr("Tržby") },
                { value: "opraveno", label: tr("Opraveno") },
                { value: "doba", label: tr("Nejrychlejší") },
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
                    <th>{tr("Člen")}</th>
                    <th className="c" title={tr("Založené zakázky (jako v Týmu)")}>{tr("Přijal")}</th>
                    <th className="c" title={tr("Zakázky přidělené technikovi a vydané v období")}>{tr("Opravil")}</th>
                    <th className="c" title={tr("Kdo zakázku naposledy přepnul do hotového stavu (jako v Týmu)")}>{tr("Dokončil")}</th>
                    <th className="c">{tr("Tržby")}{stitek ? ` (${stitek})` : ""}</th>
                    <th className="c">{tr("Zisk")}{ziskStitek ? ` (${ziskStitek})` : ""}</th>
                    <th className="c" title={tr("Medián / průměr od přijetí po vydání")}>{tr("Doba opravy")}</th>
                    <th className="c">{tr("Reklamace", undefined, "sloupec")}</th>
                    <th className="c" title={tr("Čas ze stopek (jako v Týmu)")}>{tr("Na opravách")}</th>
                  </tr>
                </thead>
                <tbody>
                  {serazene.map((r) => {
                    const p = r.predchozi;
                    return (
                      <tr key={r.klic} data-clen={r.klic} data-trzba={Math.round(r.trzba)} data-opraveno={r.opraveno}>
                        <td className="n"><b>{jmeno(r)}</b></td>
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
                          {r.trzba > 0 && <div className="st-tlumene">{procenta(marginPercent(r.zisk, r.trzba * zakladKZobrazeni))}</div>}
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
            <summary>{tr("Jak se počítá ▾")}</summary>
            <div>
              {[
                bezici
                  ? tr("Přijal, Dokončil a Na opravách jsou stejná čísla jako v Nastavení → Tým: přijal = založil zakázku, dokončil = naposledy ji přepnul do hotového stavu (bez storna), na opravách = čas ze stopek (nezastavené stopky nejvýš {hodin} h za úsek).", { hodin: MAX_OTEVRENY_USEK_HODIN })
                  : tr("Přijal, Dokončil a Na opravách jsou stejná čísla jako v Nastavení → Tým: přijal = založil zakázku, dokončil = naposledy ji přepnul do hotového stavu (bez storna), na opravách = čas ze stopek."),
                stitek
                  ? tr("Opravil, tržby, zisk a doba jsou ze zakázek přidělených technikovi a vydaných v období – stejná pravidla jako Tržby na Přehledu, součet všech řádků je tedy stejný jako Tržby a Zisk tam; tržby {stitek}, zisk vždy bez DPH.", { stitek })
                  : tr("Opravil, tržby, zisk a doba jsou ze zakázek přidělených technikovi a vydaných v období – stejná pravidla jako Tržby na Přehledu, součet všech řádků je tedy stejný jako Tržby a Zisk tam."),
                tr("Reklamace podle technika původní zakázky."),
                tr("„Bez technika“ = zakázky bez přiděleného technika, z portálu a automatizací."),
                porovnani ? tr("Šipky ukazují změnu {porovnani}.", { porovnani }) : "",
              ].filter(Boolean).join(" ")}
            </div>
          </details>
        </>
      )}
    </Card>
  );
}

function hodiny(h: number): string {
  return h > 0 ? `${h.toLocaleString(localeJazyka(), { maximumFractionDigits: 1 })} h` : "—";
}

/** Telefon: jedna karta na člena, nic se neposouvá do strany. */
function ClenKarta({ r, maxTrzba, porovnani }: { r: ServerClen; maxTrzba: number; porovnani: string | null }) {
  const p = r.predchozi;
  return (
    <div className="st-clen" data-clen={r.klic} data-trzba={Math.round(r.trzba)} data-opraveno={r.opraveno}>
      <div className="st-clen__hlava">
        <span className="st-clen__jmeno">{jmeno(r)}</span>
        <span className="st-clen__trzba">{r.trzba > 0 ? formatCurrencyRounded(r.trzba) : "—"}</span>
      </div>
      <span className="st-pruh st-pruh--modry" aria-hidden="true"><i style={{ width: `${(Math.max(0, r.trzba) / maxTrzba) * 100}%` }} /></span>
      <dl className="st-clen__cisla">
        <div><dt>{tr("Přijal")}</dt><dd>{celeCislo(r.prijato)}</dd></div>
        <div><dt>{tr("Opravil")}</dt><dd>{celeCislo(r.opraveno)}</dd></div>
        <div><dt>{tr("Dokončil")}</dt><dd>{celeCislo(r.dokonceno)}</dd></div>
        <div><dt>{tr("Zisk")}</dt><dd>{r.trzba > 0 || r.zisk !== 0 ? formatCurrencyRounded(r.zisk) : "—"}</dd></div>
        <div><dt>{tr("Doba (medián)")}</dt><dd>{formatDoba(r.dobaMedian)}</dd></div>
        <div><dt>{tr("Reklamace", undefined, "sloupec")}</dt><dd>{r.reklamace > 0 ? celeCislo(r.reklamace) : "—"}</dd></div>
      </dl>
      <div className="st-clen__pata">
        <span className="st-tlumene">
          {r.odpracovanoHodin > 0 ? tr("na opravách {cas}", { cas: hodiny(r.odpracovanoHodin) }) : zakazky(r.opraveno)}
        </span>
        {p && (p.trzba > 0 || r.trzba > 0) && (
          <span className="st-clen__trend">
            <span className="st-tlumene">{tr("tržby")}</span>
            <ZmenaStitek zmena={{ current: r.trzba, previous: p.trzba, formatAbsolute: formatCurrencyRounded }} popis={porovnani} />
          </span>
        )}
      </div>
    </div>
  );
}
