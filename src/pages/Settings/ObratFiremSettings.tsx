import { useCallback, useEffect, useState } from "react";
import { Button, Card } from "../../components/ui";
import { SectionHeading } from "../../components/SectionHeading";
import { showToast } from "../../components/Toast";
import { formatCurrency } from "../../lib/invoiceMath";
import { HLAVNI, KLIC_OBRATU_MIMO, LIMIT_DPH, LIMIT_DPH_IHNED, nactiObratFirem, normalizujObratMimo, stavLimitu, type Firma, type ObratFirmy } from "../../lib/firmy";
import { nactiServiceConfig, ulozZmenuCasti } from "../../lib/serviceSettingsSync";
import { tr, trD, trN, trText } from "../../i18n/preklad";

const kc = (n: number) => formatCurrency(n, "CZK");
const BARVY = ["var(--accent)", "var(--warning)", "var(--warning)", "var(--danger)", "var(--danger)"];
const TEXTY = ["", trText("nad 70 % limitu"), trText("nad 85 % limitu"), trText("nad 95 % limitu"), trText("přes limit")];

/**
 * Obrat firem za kalendářní rok a jak blízko je každá limitu plátce DPH.
 * Obrat z Jobi (vydané zakázky + faktury bez zakázky, firmy_obrat) + obrat
 * mimo Jobi, který se zadá ručně (e-shop, jiná činnost). Jen orientačně.
 */
export function ObratFiremSettings({ activeServiceId, firmy, nazevHlavni }: { activeServiceId: string; firmy: Firma[]; nazevHlavni: string }) {
  const letos = new Date().getFullYear();
  const [rok, setRok] = useState(letos);
  const [obraty, setObraty] = useState<ObratFirmy[] | null>(null);
  const [chyba, setChyba] = useState<string | null>(null);
  const [mimo, setMimo] = useState<Record<string, Record<string, number>>>({});
  const [mimoOk, setMimoOk] = useState(false);
  const [upravy, setUpravy] = useState<Record<string, string>>({});
  const [ukladam, setUkladam] = useState(false);

  const nacti = useCallback(() => {
    setObraty(null);
    setChyba(null);
    void nactiObratFirem(activeServiceId, rok).then((r) => { setObraty(r.obraty); if (r.error) setChyba(r.error); });
  }, [activeServiceId, rok]);

  useEffect(() => { nacti(); }, [nacti]);
  useEffect(() => {
    let zruseno = false;
    void nactiServiceConfig(activeServiceId).then((r) => {
      if (zruseno) return;
      setMimoOk(r.stav !== "chyba");
      setMimo(normalizujObratMimo(r.stav === "ok" ? r.config[KLIC_OBRATU_MIMO] : null));
    });
    return () => { zruseno = true; };
  }, [activeServiceId]);
  useEffect(() => { setUpravy({}); }, [rok]);

  const radky = [{ klic: HLAVNI, nazev: nazevHlavni || tr("Hlavní firma") }, ...firmy.filter((f) => !f.archivovana || obraty?.some((o) => o.klic === f.id)).map((f) => ({ klic: f.id, nazev: f.nazev }))];

  const ulozMimo = async () => {
    const dalsi = JSON.parse(JSON.stringify(mimo)) as Record<string, Record<string, number>>;
    for (const [klic, text] of Object.entries(upravy)) {
      const n = Number(text.replace(/\s/g, "").replace(",", "."));
      if (!text.trim()) { if (dalsi[klic]) delete dalsi[klic][String(rok)]; continue; }
      if (!Number.isFinite(n) || n < 0) { showToast(tr("Obrat mimo jobi musí být kladné číslo."), "error"); return; }
      (dalsi[klic] ??= {})[String(rok)] = Math.round(n * 100) / 100;
    }
    setUkladam(true);
    const r = await ulozZmenuCasti(activeServiceId, KLIC_OBRATU_MIMO, mimo, dalsi);
    setUkladam(false);
    if (r.error) { showToast(tr("Uložení selhalo: {error}", { error: r.error }), "error"); return; }
    setMimo(r.hodnota ? normalizujObratMimo(r.hodnota) : dalsi);
    setUpravy({});
    showToast(tr("Obrat mimo jobi uložen."), "success");
  };

  const th: React.CSSProperties = { padding: "8px 10px", borderBottom: "1px solid var(--border)", fontSize: 12, color: "var(--muted)", fontWeight: 700, textAlign: "right", whiteSpace: "nowrap" };
  const td: React.CSSProperties = { padding: "8px 10px", borderBottom: "1px solid var(--border)", fontSize: 13, textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" };

  return (
    <Card data-tour="firmy-obrat">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "flex-start" }}>
        <div style={{ minWidth: 0, flex: "1 1 320px" }}>
          <SectionHeading size="sm">{tr("Obrat a limit plátce DPH")}</SectionHeading>
          <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", marginTop: "calc(-1 * var(--space-2))", lineHeight: 1.5 }}>
            {tr("Obrat za kalendářní rok: vydané zakázky a faktury bez zakázky v jobi, plus to, co firma utržila jinde (doplňte ručně). Limit je {limit} za rok (plátcem od 1. 1. dalšího roku); nad {limitIhned} se firma stává plátcem hned. Jen orientačně – přesný obrat a registraci ověřte s účetní.", { limit: kc(LIMIT_DPH), limitIhned: kc(LIMIT_DPH_IHNED) })}
          </div>
        </div>
        <select className="ui-input" aria-label={tr("Rok obratu")} value={rok} onChange={(e) => setRok(Number(e.target.value))} style={{ width: "auto", padding: "6px 10px", fontSize: 13 }}>
          {[letos + 1, letos, letos - 1].map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </div>

      {chyba && <div style={{ color: "var(--danger-text)", fontSize: "var(--text-sm)", marginTop: 12 }}>{tr("Obrat se nepodařilo načíst: {chyba}", { chyba })}</div>}
      {!obraty && !chyba && <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", marginTop: 12 }}>{tr("Načítání…")}</div>}

      {obraty && (
        <div style={{ overflowX: "auto", marginTop: 12 }}>
          <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 560 }}>
            <thead>
              <tr>
                <th style={{ ...th, textAlign: "left" }}>{tr("Firma")}</th>
                <th style={th}>{tr("V jobi")}</th>
                <th style={th}>{tr("Mimo jobi")}</th>
                <th style={th}>{tr("Celkem")}</th>
                <th style={{ ...th, textAlign: "left", width: "32%" }}>{tr("Limit {limit}", { limit: kc(LIMIT_DPH) })}</th>
              </tr>
            </thead>
            <tbody>
              {radky.map(({ klic, nazev }) => {
                const o = obraty.find((x) => x.klic === klic);
                const jobi = o?.obratJobi ?? 0;
                const ulozeneMimo = mimo[klic]?.[String(rok)] ?? 0;
                const text = upravy[klic] ?? (ulozeneMimo ? String(ulozeneMimo) : "");
                const mimoCislo = Number((upravy[klic] ?? String(ulozeneMimo)).replace(/\s/g, "").replace(",", ".")) || 0;
                const celkem = jobi + mimoCislo;
                const s = stavLimitu(celkem);
                return (
                  <tr key={klic} data-testid="obrat-firmy">
                    <td style={{ ...td, textAlign: "left", fontWeight: 700 }}>
                      {nazev}
                      {o && <div style={{ fontSize: 11, color: "var(--muted)", fontWeight: 500 }}>{[trN(o.zakazek, "{n} zakázka", "{n} zakázky", "{n} zakázek"), ...(o.faktur ? [trN(o.faktur, "{n} faktura", "{n} faktury", "{n} faktur")] : [])].join(" · ")}</div>}
                    </td>
                    <td style={td}>{kc(jobi)}</td>
                    <td style={td}>
                      <input
                        className="ui-input"
                        inputMode="decimal"
                        aria-label={tr("Obrat mimo jobi – {nazev}", { nazev })}
                        value={text}
                        placeholder="0"
                        disabled={!mimoOk}
                        onChange={(e) => setUpravy((u) => ({ ...u, [klic]: e.target.value }))}
                        style={{ width: 110, padding: "4px 8px", fontSize: 13, textAlign: "right" }}
                      />
                    </td>
                    <td style={{ ...td, fontWeight: 800 }}>{kc(celkem)}</td>
                    <td style={{ ...td, textAlign: "left" }}>
                      <div style={{ height: 8, borderRadius: 4, background: "var(--panel-2)", border: "1px solid var(--border)", overflow: "hidden" }}>
                        <div style={{ width: `${Math.min(100, s.podil * 100)}%`, height: "100%", background: BARVY[s.uroven] }} />
                      </div>
                      <div style={{ fontSize: 11, marginTop: 3, color: s.uroven >= 3 ? "var(--danger-text)" : s.uroven > 0 ? "var(--warning-text)" : "var(--muted)" }}>
                        {[tr("{procento} %", { procento: Math.round(s.podil * 100) }), ...(TEXTY[s.uroven] ? [trD(TEXTY[s.uroven])] : []), tr("zbývá {castka}", { castka: kc(s.zbyva) })].join(" · ")}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {Object.keys(upravy).length > 0 && (
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 10 }}>
              <Button size="sm" variant="ghost" onClick={() => setUpravy({})} disabled={ukladam}>{tr("Zahodit")}</Button>
              <Button size="sm" variant="primary" onClick={() => void ulozMimo()} disabled={ukladam}>{ukladam ? tr("Ukládám…") : tr("Uložit obrat mimo jobi")}</Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
