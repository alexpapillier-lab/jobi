import { useState } from "react";
import { Button, Card } from "../../components/ui";
import { DownloadIcon } from "../../components/icons";
import type { Postreh } from "./coSeZmenilo";
import { celeCislo, dny, formatCurrencyRounded, procenta, zakazky } from "./format";
import type { Kpis } from "./kpi";
import { nazevRadku, type MarginRow } from "./margin";
import { tr } from "../../i18n/preklad";
import { Tr } from "../../i18n/Tr";

// ========================
// Co se změnilo
// ========================

const IKONA: Record<Postreh["typ"], string> = { up: "▲", down: "▼", warn: "!" };

export function CoSeZmenilo({
  postrehy,
  porovnani,
  onOprava,
  onPrejdi,
}: {
  postrehy: Postreh[];
  porovnani: string | null;
  onOprava: (nazev: string) => void;
  onPrejdi: (stranka: "devices" | "inventory") => void;
}) {
  return (
    <Card className="st-karta" data-tour="statistics-zmeny">
      <div className="st-karta__hlava">
        <h2>{porovnani ? tr("Co se změnilo {porovnani}", { porovnani }) : tr("Na co se podívat")}</h2>
      </div>
      {postrehy.length === 0 ? (
        <div className="st-tlumene">
          {porovnani ? tr("Žádná výrazná změna – opravy, marže i pobočky drží zhruba stejně.") : tr("Zapněte porovnání a uvidíte, co roste a co klesá.")}
        </div>
      ) : (
        <div>
          {postrehy.map((p, i) => (
            <div key={i} className={`st-postreh st-postreh--${p.typ}`}>
              <span className="st-postreh__ikona" aria-hidden="true">{IKONA[p.typ]}</span>
              <div>
                {p.oprava ? (
                  <button type="button" className="st-odkaz" onClick={() => onOprava(p.oprava!)} title={tr("Zúžit statistiky na tuto opravu")}>
                    {p.nadpis}
                  </button>
                ) : (
                  <b>{p.nadpis}</b>
                )}{" "}
                – {p.text}
                {p.akce && (
                  <>
                    {" "}
                    <button type="button" className="st-odkaz" onClick={() => onPrejdi(p.akce === "cenik" ? "devices" : "inventory")}>
                      {p.akce === "cenik" ? tr("Otevřít ceník ›") : tr("Otevřít sklad ›")}
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

// ========================
// Rozpracované zakázky
// ========================

export type RozpracovanyStav = {
  key: string;
  label: string;
  color?: string;
  count: number;
  /** Ve stavu déle než STARE_DNY. */
  stare: number;
  /** Nejdéle ležící zakázky (pro rozbalení). */
  zakazky: Array<{ id: string; code: string | null; title: string; dni: number }>;
};

export const STARE_DNY = 7;

export function Rozpracovane({
  pocet,
  naceneno,
  nacenenych,
  stavy,
  nacitam,
  chyba,
  onOtevrit,
}: {
  pocet: number;
  naceneno: number;
  nacenenych: number;
  stavy: RozpracovanyStav[];
  nacitam: boolean;
  chyba: string | null;
  onOtevrit?: (ticketId: string) => void;
}) {
  const celkem = stavy.reduce((a, s) => a + s.count, 0);
  return (
    <Card className="st-karta" data-tour="statistics-stavy">
      <div className="st-karta__hlava">
        <h2>{tr("Rozpracované zakázky")}</h2>
        <span className="st-tlumene">
          {celeCislo(pocet)}
          {nacenenych > 0 && ` · ${tr("naceněno {castka}", { castka: formatCurrencyRounded(naceneno) })}`}
        </span>
      </div>
      {chyba ? (
        <div className="st-tlumene">{tr("Rozpad podle stavů se nepodařilo načíst: {chyba}", { chyba })}</div>
      ) : nacitam && stavy.length === 0 ? (
        <div className="st-tlumene">{tr("Načítám rozpracované zakázky…")}</div>
      ) : celkem === 0 ? (
        <div className="st-tlumene">{tr("Žádná rozpracovaná zakázka – všechno je vydané.")}</div>
      ) : (
        <>
          <div className="st-skladba" aria-hidden="true">
            {stavy.map((s) => (
              <i key={s.key} style={{ width: `${(s.count / celkem) * 100}%`, background: s.color || "var(--accent)" }} />
            ))}
          </div>
          {stavy.map((s) => (
            <details key={s.key} className="st-stav">
              <summary>
                <span className="st-tecka" style={{ background: s.color || "var(--accent)" }} aria-hidden="true" />
                <span className="st-stav__nazev">{s.label}</span>
                {s.stare > 0 && <span className="st-stitek" title={tr("Ve stavu {stav} déle než {dni} dní", { stav: s.label, dni: STARE_DNY })}>{tr("{pocet} déle než {dni} dní", { pocet: s.stare, dni: STARE_DNY })}</span>}
                <b style={{ fontVariantNumeric: "tabular-nums" }}>{celeCislo(s.count)}</b>
              </summary>
              <div style={{ paddingBottom: 6 }}>
                {s.zakazky.map((z) => (
                  <button key={z.id} type="button" className="st-zakazka" onClick={() => onOtevrit?.(z.id)} disabled={!onOtevrit}>
                    <code>{z.code ?? "—"}</code>
                    <span>{z.title}</span>
                    <small>{z.dni < 1 ? tr("dnes") : tr("{dny} ve stavu", { dny: dny(Math.floor(z.dni)) })}</small>
                  </button>
                ))}
                {s.count > s.zakazky.length && (
                  <div className="st-tlumene" style={{ paddingLeft: 17, fontSize: "var(--text-xs)" }}>
                    {tr("a dalších {pocet} na stránce Zakázky", { pocet: celeCislo(s.count - s.zakazky.length) })}
                  </div>
                )}
              </div>
            </details>
          ))}
          <div className="st-tlumene" style={{ marginTop: 6, fontSize: "var(--text-xs)" }}>
            {tr("Bez ohledu na období. Rozbalte stav a klepnutím otevřete zakázku.")}
          </div>
        </>
      )}
    </Card>
  );
}

// ========================
// Pobočky / servisy vedle sebe
// ========================

export function Pobocky({
  nadpis,
  radky,
  pred,
  porovnani,
}: {
  nadpis: string;
  radky: MarginRow[];
  pred: MarginRow[] | null;
  porovnani: string | null;
}) {
  const predMapa = pred ? new Map(pred.map((r) => [r.key, r])) : null;
  const max = Math.max(1, ...radky.map((r) => r.revenue));
  const serazene = [...radky].sort((a, b) => b.revenue - a.revenue);
  return (
    <Card className="st-karta" data-tour="statistics-pobocky">
      <div className="st-karta__hlava">
        <h2>{nadpis}</h2>
        {porovnani && <span className="st-tlumene">{porovnani}</span>}
      </div>
      {serazene.length === 0 ? (
        <div className="st-tlumene">{tr("Ve vybraném období nejsou žádné vydané zakázky.")}</div>
      ) : (
        <div className="st-pobocky">
          {serazene.map((r) => {
            const p = predMapa?.get(r.key);
            const zmena = p && p.revenue > 0 ? ((r.revenue - p.revenue) / p.revenue) * 100 : null;
            return (
              <div key={r.key} className="st-pobocka">
                <div className="st-pobocka__1">
                  <b>{nazevRadku(r.name)}</b>
                  {zmena !== null && Math.abs(zmena) >= 0.5 && (
                    <span className={`st-zmena ${zmena > 0 ? "st-zmena--dobra" : "st-zmena--spatna"}`}>
                      {zmena > 0 ? "▲ +" : "▼ −"}
                      {procenta(Math.abs(zmena), Math.abs(zmena) < 10 ? 1 : 0)}
                    </span>
                  )}
                </div>
                <div className="st-pobocka__v">{formatCurrencyRounded(r.revenue)}</div>
                <div className="st-pobocka__s">
                  {[tr("zisk {castka}", { castka: formatCurrencyRounded(r.margin) }), r.noCostData ? tr("bez nákladů") : tr("marže {procent}", { procent: procenta(r.marginPct) }), zakazky(r.count)].join(" · ")}
                </div>
                <span className="st-pruh st-pruh--modry" aria-hidden="true"><i style={{ width: `${(r.revenue / max) * 100}%` }} /></span>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

// ========================
// Kde se ztrácí marže
// ========================

const NIZKA_MARZE = 50;

export function KdeSeZtraciMarze({
  opravy,
  kpi,
  onPrejdi,
  onOprava,
}: {
  opravy: MarginRow[];
  kpi: Kpis;
  onPrejdi: (stranka: "devices" | "inventory") => void;
  onOprava: (nazev: string) => void;
}) {
  const nizke = opravy
    .filter((r) => !r.noCostData && r.revenue > 0 && r.marginPct < NIZKA_MARZE)
    .sort((a, b) => a.marginPct - b.marginPct);
  const podilSlev = kpi.totalRevenue + kpi.totalDiscounts > 0 ? (kpi.totalDiscounts / (kpi.totalRevenue + kpi.totalDiscounts)) * 100 : 0;
  return (
    <Card className="st-karta" data-tour="statistics-ztraty">
      <div className="st-karta__hlava">
        <h2>{tr("Kde se ztrácí marže")}</h2>
      </div>
      <div>
        <div className="st-ztrata">
          <span className="st-tlumene">{tr("Opravy s marží pod {hranice} %", { hranice: NIZKA_MARZE })}</span>
          <b>
            {nizke.length === 0 ? tr("žádné") : (
              <>
                {nizke.slice(0, 2).map((r, i) => (
                  <span key={r.key}>
                    {i > 0 && ", "}
                    <button type="button" className="st-odkaz" onClick={() => onOprava(r.name)}>{r.name}</button> {procenta(r.marginPct)}
                  </span>
                ))}
                {nizke.length > 2 && tr(" a {pocet} další", { pocet: nizke.length - 2 })}
              </>
            )}
          </b>
        </div>
        <div className="st-ztrata">
          <span className="st-tlumene">{tr("Slevy")}</span>
          <b>{formatCurrencyRounded(kpi.totalDiscounts)}{podilSlev >= 0.5 && <span className="st-tlumene" style={{ fontWeight: 500 }}> · {tr("{procent} z ceny", { procent: procenta(podilSlev, podilSlev < 10 ? 1 : 0) })}</span>}</b>
        </div>
        <div className="st-ztrata">
          <span className="st-tlumene">{tr("Opravy bez nákladů")}</span>
          {kpi.entriesWithoutCost > 0 ? (
            <button type="button" className="st-odkaz st-cervena" onClick={() => onPrejdi("devices")}>{tr("{pocet} – doplnit v ceníku ›", { pocet: celeCislo(kpi.entriesWithoutCost) })}</button>
          ) : (
            <b>{tr("žádné")}</b>
          )}
        </div>
        <div className="st-ztrata">
          <span className="st-tlumene">{tr("Díly bez nákupní ceny")}</span>
          {kpi.entriesMissingPurchasePrice > 0 ? (
            <button type="button" className="st-odkaz" onClick={() => onPrejdi("inventory")}>{tr("{pocet} – doplnit ve skladu ›", { pocet: celeCislo(kpi.entriesMissingPurchasePrice) })}</button>
          ) : (
            <b>{tr("žádné")}</b>
          )}
        </div>
      </div>
    </Card>
  );
}

// ========================
// Export
// ========================

export type DruhExportu = "csv" | "md" | "json";

export function ExportMenu({ onExport, bezi, zakazano }: { onExport: (d: DruhExportu) => void; bezi: DruhExportu | null; zakazano: boolean }) {
  const [otevreno, setOtevreno] = useState(false);
  const zvol = (d: DruhExportu) => {
    setOtevreno(false);
    onExport(d);
  };
  return (
    <span className="st-export" data-tour="statistics-export-ai">
      <Button
        variant="soft"
        size="sm"
        icon={<DownloadIcon size={14} />}
        onClick={() => setOtevreno((v) => !v)}
        disabled={zakazano || bezi !== null}
        aria-haspopup="menu"
        aria-expanded={otevreno}
      >
        {bezi ? tr("Připravuji…") : tr("Export")}
      </Button>
      {otevreno && (
        <>
          <div className="st-zavoj" onClick={() => setOtevreno(false)} aria-hidden="true" />
          <div className="st-menu" role="menu" aria-label={tr("Export statistik")} onKeyDown={(e) => { if (e.key === "Escape") setOtevreno(false); }}>
            <button type="button" role="menuitem" onClick={() => zvol("csv")} autoFocus>
              <Tr t="Zakázky období (CSV pro Excel)<small>jednotlivé zakázky s tržbou, náklady a ziskem – pro účetní</small>" small={(o) => <small>{o}</small>} />
            </button>
            <button type="button" role="menuitem" onClick={() => zvol("md")}>
              <Tr t="Přehled pro AI (text)<small>všechna čísla období anonymně, k vložení do ChatGPT či Claude</small>" small={(o) => <small>{o}</small>} />
            </button>
            <button type="button" role="menuitem" onClick={() => zvol("json")}>
              <Tr t="Přehled pro AI (JSON)<small>totéž pro nástroje, které si data načtou samy</small>" small={(o) => <small>{o}</small>} />
            </button>
          </div>
        </>
      )}
    </span>
  );
}
