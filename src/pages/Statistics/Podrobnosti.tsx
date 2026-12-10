import { useState } from "react";
import { Card, Segmented } from "../../components/ui";
import type { ServerDil, ServerDoba, StatistikyPodrobnosti } from "../../lib/statistikyServer";
import { upravDil, type Prepocet } from "./dph";
import { celeCislo, cislo, formatCurrencyRounded, formatDoba, zakazky } from "./format";
import { marginPercent } from "./margin";

/**
 * Karty z `statistiky_podrobnosti`: díly na vydaných zakázkách a doba
 * opravy (medián vedle průměru – jedna zapomenutá zakázka průměr roztáhne,
 * medián ne).
 */

/** Kolik řádků ukázat před „Zobrazit všech“: na telefonu méně, ať stránka není nekonečná. */
const KOLIK = 8;
const KOLIK_MOBIL = 5;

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
  const stitek = prepocet.stitek;
  const marzePct = (d: { prodej: number; marze: number }) =>
    d.prodej > 0 ? marginPercent(d.marze, d.prodej * (prepocet.zaklad / (prepocet.trzby || 1))) : null;

  return (
    <Card className="st-karta" data-tour="statistics-dily">
      <div className="st-karta__hlava">
        <h2>Díly</h2>
        <span className="st-tlumene">na vydaných zakázkách</span>
      </div>
      {s.kusu === 0 ? (
        <div className="st-tlumene">
          V období se na vydaných zakázkách nepoužil žádný díl ze skladu. Díly se počítají, když je oprava v ceníku má
          přiřazené nebo je na zakázce vyberete.
        </div>
      ) : (
        <>
          <div className="st-souhrn">
            <div>
              <span className="st-tlumene">Použito</span>
              <b>{celeCislo(s.kusu)} ks</b>
              <small>{celeCislo(s.druhu)} {s.druhu === 1 ? "druh" : s.druhu < 5 ? "druhy" : "druhů"}</small>
            </div>
            <div>
              <span className="st-tlumene">Nákup dílů</span>
              <b>{formatCurrencyRounded(s.naklad)}</b>
              <small>{s.bezCeny > 0 ? `${celeCislo(s.bezCeny)} ks bez nákupní ceny` : "všechny s cenou"}</small>
            </div>
            <div>
              <span className="st-tlumene">Marže na dílech</span>
              <b>{souhrn.prodej > 0 ? formatCurrencyRounded(souhrn.marze) : "—"}</b>
              <small>
                {souhrn.prodej > 0 ? `${cislo(marzePct(souhrn) ?? 0, 0)} % z ceníkové ceny` : "díly bez prodejní ceny"}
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
                    <th>Díl</th>
                    <th className="c">Kusů</th>
                    <th className="c">Nákup</th>
                    <th className="c" title={stitek ? `Ceníková cena ${stitek}` : "Ceníková cena"}>Ceník</th>
                    <th className="c">Marže</th>
                  </tr>
                </thead>
                <tbody>
                  {zobrazene.map((d) => {
                    const pct = marzePct(d);
                    return (
                      <tr key={d.productId ?? d.name} data-dil={d.productId ?? ""} data-kusu={d.kusu} data-marze={Math.round(d.marze)}>
                        <td className="n">
                          <b>{d.name}</b>
                          {d.bezCeny > 0 && <div className="st-tlumene">{celeCislo(d.bezCeny)} ks bez nákupní ceny</div>}
                        </td>
                        <td className="c" title={`na ${zakazky(d.zakazek)}`}><b>{celeCislo(d.kusu)}</b></td>
                        <td className="c">{d.naklad > 0 ? formatCurrencyRounded(d.naklad) : "—"}</td>
                        <td className="c">{d.prodej > 0 ? formatCurrencyRounded(d.prodej) : "—"}</td>
                        <td className="c">
                          {pct === null ? "—" : formatCurrencyRounded(d.marze)}
                          {pct !== null && <div className="st-tlumene">{cislo(pct, 0)} %</div>}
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
                {vse ? "Méně" : `Zobrazit všech ${celeCislo(radky.length)}`}
              </button>
            )}
            {s.bezCeny > 0 && (
              <button type="button" className="st-odkaz" onClick={() => onPrejdi("inventory")}>Doplnit nákupní ceny ve skladu ›</button>
            )}
          </div>
          <details className="st-poznamka">
            <summary>Jak se počítá ▾</summary>
            <div>
              Díly z oprav na zakázkách vydaných v období (storno ne): díly vybrané na zakázce, jinak díly přiřazené opravě v ceníku.
              Nákup = cena z poslední přijaté objednávky u dodavatele, jinak nákupní cena u dílu ve skladu – stejně jako v nákladech.
              Marže dílu = ceníková prodejní cena dílu ve skladu minus nákup{prepocet.prepinac ? ", ze základu bez DPH" : ""}; počítá se jen
              u kusů, které mají obě ceny. Kolik zákazník za díl skutečně zaplatil, zakázka neeviduje – je v ceně opravy.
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
        <span className="st-radek__castka">{celeCislo(d.kusu)} ks</span>
      </div>
      <div className="st-radek__2">
        <span>nákup {d.naklad > 0 ? formatCurrencyRounded(d.naklad) : "—"}{d.bezCeny > 0 ? ` · ${celeCislo(d.bezCeny)} bez ceny` : ""}</span>
        <span>{marzePct === null ? "" : `marže ${cislo(marzePct, 0)} %`}</span>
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
        <h2>Doba opravy</h2>
        <span className="st-tlumene">od přijetí po vydání</span>
      </div>
      {data.doba.pocet === 0 ? (
        <div className="st-tlumene">V období se neuzavřela žádná zakázka.</div>
      ) : (
        <>
          <div className="st-souhrn">
            <div>
              <span className="st-tlumene">Medián</span>
              <b>{formatDoba(data.doba.median)}</b>
              <small>polovina zakázek byla hotová dřív</small>
            </div>
            <div>
              <span className="st-tlumene">Průměr</span>
              <b>{formatDoba(data.doba.prumer)}</b>
              <small>z {celeCislo(data.doba.pocet)} uzavřených</small>
            </div>
          </div>
          <Segmented<PodleCeho>
            ariaLabel="Doba podle"
            size="sm"
            value={podle}
            onChange={setPodle}
            options={[
              { value: "opravy", label: "Podle opravy" },
              { value: "zarizeni", label: "Podle zařízení" },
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
                  <span>průměr {formatDoba(r.prumer)}</span>
                </div>
                <span className="st-pruh st-pruh--modry" aria-hidden="true"><i style={{ width: `${(r.median / maxMedian) * 100}%` }} /></span>
              </div>
            ))}
          </div>
          {vsechny.length > kolik && (
            <div className="st-paticka">
              <button type="button" className="st-odkaz" onClick={() => setVse((v) => !v)}>
                {vse ? "Méně" : `Zobrazit všech ${celeCislo(vsechny.length)}`}
              </button>
            </div>
          )}
          <details className="st-poznamka">
            <summary>Jak se počítá ▾</summary>
            <div>
              Číslo vpravo je medián. Zakázky uzavřené v období (i storno – ta zakázka tu také ležela), od přijetí po přepnutí do koncového stavu. Průměr je
              stejný jako v dlaždici „Průměrná doba“. Zakázka se dvěma opravami se počítá u každé z nich.
            </div>
          </details>
        </>
      )}
    </Card>
  );
}
