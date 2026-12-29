import { useState } from "react";
import { Button, Card } from "../../components/ui";
import { DownloadIcon } from "../../components/icons";
import type { TicketEx } from "../Orders";
import { stitekDph, upravZakazku, type Prepocet } from "./dph";
import { formatCurrencyRounded, zakazky } from "./format";
import { datumVydani, type JeKoncovy } from "./kpi";
import { ticketMargin, type CostSources, type JeStorno } from "./margin";
import { datumText } from "../../i18n/format";
import { tr } from "../../i18n/preklad";

/**
 * Záložka „Zakázky v období“: jednotlivé zakázky přijaté nebo vydané
 * v období. Do peněz se počítají jen vydané – ostatní mají částky tlumeně.
 * Na počítači tabulka, na telefonu řádky jako karty.
 */
const STRANKA = 100;
const BEZ_DPH = "bez DPH"; // bez-prekladu: hodnota `Prepocet.stitek`

const datum = (iso: string | null | undefined) => (iso ? datumText(new Date(iso), { day: "numeric", month: "numeric", year: "numeric" }) : "—");

export function TabulkaZakazek({
  zakazkyObdobi,
  vydaneIds,
  costSources,
  jeStorno,
  jeKoncovy,
  nazevStavu,
  barvaStavu,
  prepocet,
  onOpenTicket,
  onCsv,
  uzky,
}: {
  zakazkyObdobi: TicketEx[];
  vydaneIds: Set<string>;
  costSources: CostSources;
  jeStorno: JeStorno;
  jeKoncovy: JeKoncovy;
  nazevStavu: (key: string) => string;
  barvaStavu: (key: string) => string | undefined;
  prepocet: Prepocet;
  onOpenTicket?: (id: string) => void;
  onCsv: () => void;
  uzky: boolean;
}) {
  const [limit, setLimit] = useState(STRANKA);
  const zobrazene = zakazkyObdobi.slice(0, limit);
  const radky = zobrazene.map((t) => {
    const m = ticketMargin(t, costSources, jeStorno(t));
    return { t, ...upravZakazku(m, prepocet), vydano: datumVydani(t, jeKoncovy), vObratu: vydaneIds.has(t.id) };
  });
  const castka = (n: number, ukaz: boolean) => (ukaz ? formatCurrencyRounded(n) : "—");

  return (
    <Card className="st-karta">
      <div className="st-karta__hlava">
        <div style={{ flex: 1, minWidth: 200 }}>
          <h2>{tr("Zakázky v období")}</h2>
          <div className="st-tlumene">
            {[
              tr("{zakazky} přijatých nebo vydaných", { zakazky: zakazky(zakazkyObdobi.length) }),
              tr("do tržeb se počítají jen vydané"),
              prepocet.stitek && (prepocet.stitek === BEZ_DPH ? tr("částky bez DPH") : tr("tržby {stitek}, zisk bez DPH", { stitek: stitekDph(prepocet) ?? "" })),
              onOpenTicket && (uzky ? tr("klepnutím otevřete zakázku") : tr("kliknutím na řádek otevřete zakázku")),
            ].filter(Boolean).join(" · ")}
          </div>
        </div>
        <Button
          data-tour="statistics-export"
          variant="soft"
          size="sm"
          icon={<DownloadIcon size={14} />}
          onClick={onCsv}
          disabled={zakazkyObdobi.length === 0}
          title={tr("Uloží zakázky období jako CSV (oddělovač středník)")}
        >
          {tr("Export CSV")}
        </Button>
      </div>

      {zakazkyObdobi.length === 0 ? (
        <div className="st-tlumene" style={{ padding: "var(--space-4) 0" }}>{tr("Ve vybraném období nejsou žádné zakázky.")}</div>
      ) : uzky ? (
        <div>
          {radky.map(({ t, revenue, margin, vydano, vObratu }) => (
            <button key={t.id} type="button" className="st-radek st-radek--bez" onClick={() => onOpenTicket?.(t.id)} disabled={!onOpenTicket}>
              <div className="st-radek__1">
                <span className="st-tecka" style={{ background: (t.status && barvaStavu(t.status)) || "var(--accent)" }} aria-hidden="true" />
                <span className="st-radek__nazev">{t.deviceLabel || "—"}</span>
                <span className="st-radek__castka" style={{ opacity: vObratu ? 1 : 0.85 }}>{castka(revenue, revenue > 0)}</span>
              </div>
              <div className="st-radek__2">
                <span>{t.code ?? "—"} · {t.customerName || "—"} · {t.status ? nazevStavu(t.status) : "—"}</span>
                <span style={{ opacity: vObratu ? 1 : 0.85 }}>{vydano ? tr("vydáno {den}", { den: datum(vydano) }) : tr("přijato {den}", { den: datum(t.createdAt) }, "zakázka")}{revenue > 0 ? ` · ${tr("zisk {castka}", { castka: formatCurrencyRounded(margin) })}` : ""}</span>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className="st-zakazky-obal">
          <table className="st-tabulka">
            <thead>
              <tr>
                {[tr("Kód"), tr("Přijato"), tr("Vydáno"), tr("Zákazník"), tr("Zařízení", undefined, "jedno"), tr("Stav"), tr("Tržba"), tr("Náklady"), tr("Zisk")].map((h, i) => (
                  <th key={h} scope="col" className={i >= 6 ? "c" : undefined}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {radky.map(({ t, revenue, cost, margin, vydano, vObratu }) => {
                const tlumene = vObratu ? undefined : { opacity: 0.85 };
                const titulek = vObratu ? undefined : tr("Zakázka není vydaná v období – do tržeb se nepočítá.");
                return (
                  <tr
                    key={t.id}
                    role={onOpenTicket ? "button" : undefined}
                    tabIndex={onOpenTicket ? 0 : undefined}
                    onClick={() => onOpenTicket?.(t.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onOpenTicket?.(t.id);
                      }
                    }}
                    title={onOpenTicket ? tr("Otevřít zakázku") : undefined}
                  >
                    <td style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }}>{t.code ?? "—"}</td>
                    <td>{datum(t.createdAt)}</td>
                    <td className={vydano ? undefined : "st-tlumene"}>{datum(vydano)}</td>
                    <td className="n">{t.customerName || "—"}</td>
                    <td className="n">{t.deviceLabel || "—"}</td>
                    <td>
                      {t.status ? (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                          <span className="st-tecka" style={{ background: barvaStavu(t.status) || "var(--accent)" }} aria-hidden="true" />
                          {nazevStavu(t.status)}
                        </span>
                      ) : "—"}
                    </td>
                    <td className="c" style={{ ...tlumene, fontWeight: 600 }} title={titulek}>{castka(revenue, revenue > 0)}</td>
                    <td className="c st-tlumene" style={tlumene} title={titulek}>{castka(cost, cost > 0)}</td>
                    <td className={`c${margin < 0 ? " st-cervena" : ""}`} style={{ ...tlumene, fontWeight: 600 }} title={titulek}>{castka(margin, revenue > 0 || cost > 0)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {zakazkyObdobi.length > limit && (
        <div className="st-vic">
          <Button variant="ghost" size="sm" onClick={() => setLimit((l) => l + STRANKA)}>
            {tr("Zobrazit dalších {dalsich} (z {pocet})", { dalsich: Math.min(STRANKA, zakazkyObdobi.length - limit), pocet: zakazkyObdobi.length })}
          </Button>
        </div>
      )}
    </Card>
  );
}
