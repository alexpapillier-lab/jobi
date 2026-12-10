import { useState } from "react";
import { Button, Card } from "../../components/ui";
import { DownloadIcon } from "../../components/icons";
import type { Postreh } from "./coSeZmenilo";
import { celeCislo, cislo, dny, formatCurrencyRounded, zakazky } from "./format";
import type { Kpis } from "./kpi";
import type { MarginRow } from "./margin";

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
        <h2>{porovnani ? `Co se změnilo ${porovnani}` : "Na co se podívat"}</h2>
      </div>
      {postrehy.length === 0 ? (
        <div className="st-tlumene">
          {porovnani ? "Žádná výrazná změna – opravy, marže i pobočky drží zhruba stejně." : "Zapněte porovnání a uvidíte, co roste a co klesá."}
        </div>
      ) : (
        <div>
          {postrehy.map((p, i) => (
            <div key={i} className={`st-postreh st-postreh--${p.typ}`}>
              <span className="st-postreh__ikona" aria-hidden="true">{IKONA[p.typ]}</span>
              <div>
                {p.oprava ? (
                  <button type="button" className="st-odkaz" onClick={() => onOprava(p.oprava!)} title="Zúžit statistiky na tuto opravu">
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
                      {p.akce === "cenik" ? "Otevřít ceník ›" : "Otevřít sklad ›"}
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
        <h2>Rozpracované zakázky</h2>
        <span className="st-tlumene">
          {celeCislo(pocet)}
          {nacenenych > 0 && ` · naceněno ${formatCurrencyRounded(naceneno)}`}
        </span>
      </div>
      {chyba ? (
        <div className="st-tlumene">Rozpad podle stavů se nepodařilo načíst: {chyba}</div>
      ) : nacitam && stavy.length === 0 ? (
        <div className="st-tlumene">Načítám rozpracované zakázky…</div>
      ) : celkem === 0 ? (
        <div className="st-tlumene">Žádná rozpracovaná zakázka – všechno je vydané.</div>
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
                {s.stare > 0 && <span className="st-stitek" title={`Ve stavu ${s.label} déle než ${STARE_DNY} dní`}>{s.stare} déle než {STARE_DNY} dní</span>}
                <b style={{ fontVariantNumeric: "tabular-nums" }}>{celeCislo(s.count)}</b>
              </summary>
              <div style={{ paddingBottom: 6 }}>
                {s.zakazky.map((z) => (
                  <button key={z.id} type="button" className="st-zakazka" onClick={() => onOtevrit?.(z.id)} disabled={!onOtevrit}>
                    <code>{z.code ?? "—"}</code>
                    <span>{z.title}</span>
                    <small>{z.dni < 1 ? "dnes" : `${dny(Math.floor(z.dni))} ve stavu`}</small>
                  </button>
                ))}
                {s.count > s.zakazky.length && (
                  <div className="st-tlumene" style={{ paddingLeft: 17, fontSize: "var(--text-xs)" }}>
                    a dalších {celeCislo(s.count - s.zakazky.length)} na stránce Zakázky
                  </div>
                )}
              </div>
            </details>
          ))}
          <div className="st-tlumene" style={{ marginTop: 6, fontSize: "var(--text-xs)" }}>
            Bez ohledu na období. Rozbalte stav a klepnutím otevřete zakázku.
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
        <div className="st-tlumene">Ve vybraném období nejsou žádné vydané zakázky.</div>
      ) : (
        <div className="st-pobocky">
          {serazene.map((r) => {
            const p = predMapa?.get(r.key);
            const zmena = p && p.revenue > 0 ? ((r.revenue - p.revenue) / p.revenue) * 100 : null;
            return (
              <div key={r.key} className="st-pobocka">
                <div className="st-pobocka__1">
                  <b>{r.name}</b>
                  {zmena !== null && Math.abs(zmena) >= 0.5 && (
                    <span className={`st-zmena ${zmena > 0 ? "st-zmena--dobra" : "st-zmena--spatna"}`}>
                      {zmena > 0 ? "▲ +" : "▼ −"}
                      {cislo(Math.abs(zmena), Math.abs(zmena) < 10 ? 1 : 0)} %
                    </span>
                  )}
                </div>
                <div className="st-pobocka__v">{formatCurrencyRounded(r.revenue)}</div>
                <div className="st-pobocka__s">
                  zisk {formatCurrencyRounded(r.margin)} · {r.noCostData ? "bez nákladů" : `marže ${cislo(r.marginPct, 0)} %`} · {zakazky(r.count)}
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
        <h2>Kde se ztrácí marže</h2>
      </div>
      <div>
        <div className="st-ztrata">
          <span className="st-tlumene">Opravy s marží pod {NIZKA_MARZE} %</span>
          <b>
            {nizke.length === 0 ? "žádné" : (
              <>
                {nizke.slice(0, 2).map((r, i) => (
                  <span key={r.key}>
                    {i > 0 && ", "}
                    <button type="button" className="st-odkaz" onClick={() => onOprava(r.name)}>{r.name}</button> {cislo(r.marginPct, 0)} %
                  </span>
                ))}
                {nizke.length > 2 && ` a ${nizke.length - 2} další`}
              </>
            )}
          </b>
        </div>
        <div className="st-ztrata">
          <span className="st-tlumene">Slevy</span>
          <b>{formatCurrencyRounded(kpi.totalDiscounts)}{podilSlev >= 0.5 && <span className="st-tlumene" style={{ fontWeight: 500 }}> · {cislo(podilSlev, podilSlev < 10 ? 1 : 0)} % z ceny</span>}</b>
        </div>
        <div className="st-ztrata">
          <span className="st-tlumene">Opravy bez nákladů</span>
          {kpi.entriesWithoutCost > 0 ? (
            <button type="button" className="st-odkaz st-cervena" onClick={() => onPrejdi("devices")}>{celeCislo(kpi.entriesWithoutCost)} – doplnit v ceníku ›</button>
          ) : (
            <b>žádné</b>
          )}
        </div>
        <div className="st-ztrata">
          <span className="st-tlumene">Díly bez nákupní ceny</span>
          {kpi.entriesMissingPurchasePrice > 0 ? (
            <button type="button" className="st-odkaz" onClick={() => onPrejdi("inventory")}>{celeCislo(kpi.entriesMissingPurchasePrice)} – doplnit ve skladu ›</button>
          ) : (
            <b>žádné</b>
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
        {bezi ? "Připravuji…" : "Export"}
      </Button>
      {otevreno && (
        <>
          <div className="st-zavoj" onClick={() => setOtevreno(false)} aria-hidden="true" />
          <div className="st-menu" role="menu" aria-label="Export statistik" onKeyDown={(e) => { if (e.key === "Escape") setOtevreno(false); }}>
            <button type="button" role="menuitem" onClick={() => zvol("csv")} autoFocus>
              Zakázky období (CSV pro Excel)
              <small>jednotlivé zakázky s tržbou, náklady a ziskem – pro účetní</small>
            </button>
            <button type="button" role="menuitem" onClick={() => zvol("md")}>
              Přehled pro AI (text)
              <small>všechna čísla období anonymně, k vložení do ChatGPT či Claude</small>
            </button>
            <button type="button" role="menuitem" onClick={() => zvol("json")}>
              Přehled pro AI (JSON)
              <small>totéž pro nástroje, které si data načtou samy</small>
            </button>
          </div>
        </>
      )}
    </span>
  );
}
