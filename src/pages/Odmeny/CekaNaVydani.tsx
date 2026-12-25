import { useState } from "react";
import { Button } from "../../components/ui";
import { kdyPripiseOdmenu, type CekajiciOdmena } from "../../lib/odmeny";
import { odkaz, pole, popisek, tabulka, td, th } from "./styly";
import { kc, type Prehled } from "./typy";
import type { AkceOdmen } from "./useOdmenyAkce";
import { tr } from "../../i18n/preklad";

/**
 * Označené opravy, které se ještě nezapočetly (nevydaná zakázka). Připíšou se
 * samy; správce je může zamítnout. Platné nahoře, zamítnuté pod nimi.
 */
export function CekaNaVydani({ data, polozky, akce, otevriZakazku }: {
  data: Prehled;
  polozky: CekajiciOdmena[];
  akce: AkceOdmen;
  otevriZakazku: (ticketId: string) => void;
}) {
  /** Položka, u které správce právě píše důvod zamítnutí („ticketId:polozkaId“). */
  const [zamitamCekajici, setZamitamCekajici] = useState<{ klic: string; duvod: string } | null>(null);
  const serazene = [...polozky].sort((a, b) => Number(!!a.vyrazeno) - Number(!!b.vyrazeno));
  /** Zamítat jde jen se serverem, který zamítnuté čekající vrací (migrace 20261023190000) – jinak by položka zmizela a nešla vrátit. */
  const jdeZamitat = data.admin && polozky.some((c) => c.vyrazeno !== null);
  const zamitni = (c: CekajiciOdmena, vyrazeno: boolean, duvod?: string) =>
    void akce.zamitniCekajici(c, vyrazeno, duvod).then((ok) => { if (ok) setZamitamCekajici(null); });

  return (
    <>
      <div style={{ ...popisek, lineHeight: 1.5 }}>
        {tr("Připíšou se samy {kdy} – do měsíce, kdy se to stane. Ručně je nepřidávejte, byly by dvakrát.", { kdy: kdyPripiseOdmenu(data.kdy.rezim, data.kdy.stavNazev) })}
        {jdeZamitat ? ` ${tr("Když odměna platit nemá, zamítněte ji – po vydání se nezapočte. Vrátit to jde kdykoli.")}` : ""}
      </div>
          <div style={tabulka}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  {[tr("Zakázka"), tr("Stav teď"), tr("Oprava"), tr("Pravidlo"), ...(data.admin ? [tr("Komu")] : []), tr("Odměna"), ...(jdeZamitat ? [""] : [])].map((h, i) => (
                    <th key={`${h}-${i}`} style={th}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {serazene.map((c) => {
                  const klic = `${c.ticketId}:${c.polozkaId}`;
                  return (
                  <tr key={`${c.ticketId}-${c.polozkaId}`} data-testid="ceka-radek" data-zamitnuto={c.vyrazeno ? "ano" : undefined} style={{ opacity: c.vyrazeno ? 0.6 : 1 }}>
                    <td style={{ ...td, fontWeight: 700 }}>
                      <button type="button" onClick={() => otevriZakazku(c.ticketId)} style={{ ...odkaz, fontSize: 13 }}>{c.kod ?? tr("Zakázka")}</button>
                      <div style={{ ...popisek, fontWeight: 500, maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis" }}>{[c.zakaznik, c.zarizeni].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td style={{ ...td, color: "var(--muted)" }}>{c.stavNazev ?? c.stav ?? "—"}</td>
                    <td style={{ ...td, maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis" }} title={c.oprava}>{c.oprava}</td>
                    <td style={{ ...td, color: "var(--muted)" }}>{c.pravidlo}</td>
                    {data.admin && <td style={td}>{c.jmeno ?? tr("Nepřiřazeno")}</td>}
                    <td style={{ ...td, fontWeight: 700, textDecoration: c.vyrazeno ? "line-through" : undefined }}>{kc(c.castka)}</td>
                    {jdeZamitat && (
                      <td style={{ ...td, whiteSpace: "nowrap" }}>
                        {c.vyrazeno ? (
                          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                            <span style={{ fontWeight: 600, color: "rgba(239,68,68,0.9)" }} title={c.poznamka ?? undefined}>
                              {tr("Zamítnuto", undefined, "odměna")}{c.poznamka ? ` · ${c.poznamka}` : ""}
                            </span>
                            <Button size="sm" variant="ghost" onClick={() => zamitni(c, false)}>{tr("Vrátit", undefined, "odměnu")}</Button>
                          </div>
                        ) : zamitamCekajici?.klic === klic ? (
                          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                            <input value={zamitamCekajici.duvod} onChange={(e) => setZamitamCekajici({ klic, duvod: e.target.value })} placeholder={tr("Důvod (nepovinné)")} aria-label={tr("Důvod zamítnutí")} style={{ ...pole, width: 160 }} autoFocus />
                            <Button size="sm" variant="danger" onClick={() => zamitni(c, true, zamitamCekajici.duvod)}>{tr("Zamítnout")}</Button>
                            <Button size="sm" variant="ghost" onClick={() => setZamitamCekajici(null)}>{tr("Zpět")}</Button>
                          </div>
                        ) : (
                          <Button size="sm" variant="soft" onClick={() => setZamitamCekajici({ klic, duvod: "" })} title={tr("Odměna za tuhle opravu platit nemá – po vydání se nezapočte")}>{tr("Zamítnout")}</Button>
                        )}
                      </td>
                    )}
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
    </>
  );
}
