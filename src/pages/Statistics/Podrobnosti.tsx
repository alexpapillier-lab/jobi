import { useState } from "react";
import { Card, Segmented } from "../../components/ui";
import type { ServerDil, ServerDoba, StatistikyPodrobnosti } from "../../lib/statistikyServer";
import { stitekDph, upravDil, type Prepocet } from "./dph";
import { celeCislo, formatCurrencyRounded, formatDoba, procenta, zakazky } from "./format";
import { marginPercent } from "./margin";
import { tr, trN } from "../../i18n/preklad";

/**
 * Karty z `statistiky_podrobnosti`: díly na vydaných zakázkách a doba
 * opravy (medián vedle průměru – jedna zapomenutá zakázka průměr roztáhne,
 * medián ne).
 */

/** Kolik řádků ukázat před „Zobrazit všech“: na telefonu méně, ať stránka není nekonečná. */
const KOLIK = 8;
const KOLIK_MOBIL = 5;

const kusy = (n: number): string => trN(n, "{ks} ks", "{ks} ks", "{ks} ks", { ks: celeCislo(n) });
const kusyBezCeny = (n: number): string => trN(n, "{ks} ks bez nákupní ceny", "{ks} ks bez nákupní ceny", "{ks} ks bez nákupní ceny", { ks: celeCislo(n) });

// ========================
// Díly
// ========================

export function DilyKarta({
  data,
  prepocet,
  uzky,
  onPrejdi,
}: {
  data: StatistikyPodrobnosti;
  prepocet: Prepocet;
  uzky: boolean;
  onPrejdi: (page: string) => void;
}) {
  const [vse, setVse] = useState(false);
  const s = data.dilySouhrn;
  const radky = data.dily.map((d) => upravDil(d, prepocet));
  const souhrn = upravDil(s, prepocet);
  const kolik = uzky ? KOLIK_MOBIL : KOLIK;
  const zobrazene = vse ? radky : radky.slice(0, kolik);
  const maxKusu = Math.max(1, ...radky.map((d) => d.kusu));
  const stitek = stitekDph(prepocet);
  const marzePct = (d: { prodej: number; marze: number }) =>
    d.prodej > 0 ? marginPercent(d.marze, d.prodej * (prepocet.zaklad / (prepocet.trzby || 1))) : null;

  return (
    <Card className="st-karta" data-tour="statistics-dily">
      <div className="st-karta__hlava">
        <h2>{tr("Díly")}</h2>
        <span className="st-tlumene">{tr("na vydaných zakázkách")}</span>
      </div>
      {s.kusu === 0 ? (
        <div className="st-tlumene">
          {tr("V období se na vydaných zakázkách nepoužil žádný díl ze skladu. Díly se počítají, když je oprava v ceníku má přiřazené nebo je na zakázce vyberete.")}
        </div>
      ) : (
        <>
          <div className="st-souhrn">
            <div>
              <span className="st-tlumene">{tr("Použito")}</span>
              <b>{kusy(s.kusu)}</b>
              <small>{trN(s.druhu, "{n} druh", "{n} druhy", "{n} druhů", { n: celeCislo(s.druhu) })}</small>
            </div>
            <div>
              <span className="st-tlumene">{tr("Nákup dílů")}</span>
              <b>{formatCurrencyRounded(s.naklad)}</b>
              <small>{s.bezCeny > 0 ? kusyBezCeny(s.bezCeny) : tr("všechny s cenou")}</small>
            </div>
            <div>
              <span className="st-tlumene">{tr("Marže na dílech")}</span>
              <b>{souhrn.prodej > 0 ? formatCurrencyRounded(souhrn.marze) : "—"}</b>
              <small>
                {souhrn.prodej > 0 ? tr("{procent} z ceníkové ceny", { procent: procenta(marzePct(souhrn) ?? 0) }) : tr("díly bez prodejní ceny")}
              </small>
            </div>
          </div>

          {uzky ? (
            <div>
              {zobrazene.map((d) => (
                <DilRadek key={d.productId ?? d.name} d={d} maxKusu={maxKusu} marzePct={marzePct(d)} />
              ))}
            </div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="st-tabulka">
                <thead>
                  <tr>
                    <th>{tr("Díl")}</th>
                    <th className="c">{tr("Kusů")}</th>
                    <th className="c">{tr("Nákup")}</th>
                    <th className="c" title={stitek ? tr("Ceníková cena {stitek}", { stitek }) : tr("Ceníková cena")}>{tr("Ceník", undefined, "cena dílu")}</th>
                    <th className="c">{tr("Marže")}</th>
                  </tr>
                </thead>
                <tbody>
                  {zobrazene.map((d) => {
                    const pct = marzePct(d);
                    return (
                      <tr key={d.productId ?? d.name} data-dil={d.productId ?? ""} data-kusu={d.kusu} data-marze={Math.round(d.marze)}>
                        <td className="n">
                          <b>{d.name}</b>
                          {d.bezCeny > 0 && <div className="st-tlumene">{kusyBezCeny(d.bezCeny)}</div>}
                        </td>
                        <td className="c" title={tr("na {zakazky}", { zakazky: zakazky(d.zakazek) })}><b>{celeCislo(d.kusu)}</b></td>
                        <td className="c">{d.naklad > 0 ? formatCurrencyRounded(d.naklad) : "—"}</td>
                        <td className="c">{d.prodej > 0 ? formatCurrencyRounded(d.prodej) : "—"}</td>
                        <td className="c">
                          {pct === null ? "—" : formatCurrencyRounded(d.marze)}
                          {pct !== null && <div className="st-tlumene">{procenta(pct)}</div>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="st-paticka">
            {radky.length > kolik && (
              <button type="button" className="st-odkaz" onClick={() => setVse((v) => !v)}>
                {vse ? tr("Méně") : tr("Zobrazit všech {pocet}", { pocet: celeCislo(radky.length) })}
              </button>
            )}
            {s.bezCeny > 0 && (
              <button type="button" className="st-odkaz" onClick={() => onPrejdi("inventory")}>{tr("Doplnit nákupní ceny ve skladu ›")}</button>
            )}
          </div>
          <details className="st-poznamka">
            <summary>{tr("Jak se počítá ▾")}</summary>
            <div>
              {[
                tr("Díly z oprav na zakázkách vydaných v období (storno ne): díly vybrané na zakázce, jinak díly přiřazené opravě v ceníku."),
                tr("Nákup = cena z poslední přijaté objednávky u dodavatele, jinak nákupní cena u dílu ve skladu – stejně jako v nákladech."),
                prepocet.prepinac
                  ? tr("Marže dílu = ceníková prodejní cena dílu ve skladu minus nákup, ze základu bez DPH; počítá se jen u kusů, které mají obě ceny.")
                  : tr("Marže dílu = ceníková prodejní cena dílu ve skladu minus nákup; počítá se jen u kusů, které mají obě ceny."),
                tr("Kolik zákazník za díl skutečně zaplatil, zakázka neeviduje – je v ceně opravy."),
              ].join(" ")}
            </div>
          </details>
        </>
      )}
    </Card>
  );
}

function DilRadek({ d, maxKusu, marzePct }: { d: ServerDil & { marze: number }; maxKusu: number; marzePct: number | null }) {
  return (
    <div className="st-radek st-radek--bez" style={{ cursor: "default" }} data-dil={d.productId ?? ""} data-kusu={d.kusu} data-marze={Math.round(d.marze)}>
      <div className="st-radek__1">
        <span className="st-radek__nazev">{d.name}</span>
        <span className="st-radek__castka">{kusy(d.kusu)}</span>
      </div>
      <div className="st-radek__2">
        <span>{tr("nákup {castka}", { castka: d.naklad > 0 ? formatCurrencyRounded(d.naklad) : "—" })}{d.bezCeny > 0 ? ` · ${tr("{pocet} bez ceny", { pocet: celeCislo(d.bezCeny) })}` : ""}</span>
        <span>{marzePct === null ? "" : tr("marže {procent}", { procent: procenta(marzePct) })}</span>
      </div>
      <span className="st-pruh st-pruh--modry" aria-hidden="true"><i style={{ width: `${(d.kusu / maxKusu) * 100}%` }} /></span>
    </div>
  );
}

// ========================
// Doba opravy
// ========================

type PodleCeho = "opravy" | "zarizeni";

export function DobaKarta({ data, uzky }: { data: StatistikyPodrobnosti; uzky: boolean }) {
  const [podle, setPodle] = useState<PodleCeho>("opravy");
  const [vse, setVse] = useState(false);
  const vsechny: ServerDoba[] = podle === "opravy" ? data.dobaOpravy : data.dobaZarizeni;
  const kolik = uzky ? 4 : 6;
  const radky = vse ? vsechny : vsechny.slice(0, kolik);
  const maxMedian = Math.max(0.0001, ...vsechny.map((r) => r.median));
  return (
    <Card className="st-karta" data-tour="statistics-doba">
      <div className="st-karta__hlava">
        <h2>{tr("Doba opravy")}</h2>
        <span className="st-tlumene">{tr("od přijetí po vydání")}</span>
      </div>
      {data.doba.pocet === 0 ? (
        <div className="st-tlumene">{tr("V období se neuzavřela žádná zakázka.")}</div>
      ) : (
        <>
          <div className="st-souhrn">
            <div>
              <span className="st-tlumene">{tr("Medián")}</span>
              <b>{formatDoba(data.doba.median)}</b>
              <small>{tr("polovina zakázek byla hotová dřív")}</small>
            </div>
            <div>
              <span className="st-tlumene">{tr("Průměr")}</span>
              <b>{formatDoba(data.doba.prumer)}</b>
              <small>{tr("z {pocet} uzavřených", { pocet: celeCislo(data.doba.pocet) })}</small>
            </div>
          </div>
          <Segmented<PodleCeho>
            ariaLabel={tr("Doba podle")}
            size="sm"
            value={podle}
            onChange={setPodle}
            options={[
              { value: "opravy", label: tr("Podle opravy") },
              { value: "zarizeni", label: tr("Podle zařízení") },
            ]}
          />
          <div style={{ marginTop: "var(--space-2)" }}>
            {radky.map((r) => (
              <div key={r.name} className="st-radek st-radek--bez" style={{ cursor: "default" }}>
                <div className="st-radek__1">
                  <span className="st-radek__nazev" title={r.name}>{r.name}</span>
                  <span className="st-radek__castka">{formatDoba(r.median)}</span>
                </div>
                <div className="st-radek__2">
                  <span>{zakazky(r.pocet)}</span>
                  <span>{tr("průměr {prumer}", { prumer: formatDoba(r.prumer) })}</span>
                </div>
                <span className="st-pruh st-pruh--modry" aria-hidden="true"><i style={{ width: `${(r.median / maxMedian) * 100}%` }} /></span>
              </div>
            ))}
          </div>
          {vsechny.length > kolik && (
            <div className="st-paticka">
              <button type="button" className="st-odkaz" onClick={() => setVse((v) => !v)}>
                {vse ? tr("Méně") : tr("Zobrazit všech {pocet}", { pocet: celeCislo(vsechny.length) })}
              </button>
            </div>
          )}
          <details className="st-poznamka">
            <summary>{tr("Jak se počítá ▾")}</summary>
            <div>
              {tr("Číslo vpravo je medián. Zakázky uzavřené v období (i storno – ta zakázka tu také ležela), od přijetí po přepnutí do koncového stavu. Průměr je stejný jako v dlaždici „Průměrná doba“. Zakázka se dvěma opravami se počítá u každé z nich.")}
            </div>
          </details>
        </>
      )}
    </Card>
  );
}
