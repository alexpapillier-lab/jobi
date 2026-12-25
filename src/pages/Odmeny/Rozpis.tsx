import { useState } from "react";
import { Button } from "../../components/ui";
import { POPIS_STAVU_RUCNI, sloupecKdyOdmeny } from "../../lib/odmeny";
import type { ClenServisu } from "../../hooks/useClenoveServisu";
import { odkaz, pole, popisek, tabulka, td, th } from "./styly";
import { datum, kc, type Prehled } from "./typy";
import type { AkceOdmen } from "./useOdmenyAkce";
import { tr, trD } from "../../i18n/preklad";
import { Tr } from "../../i18n/Tr";

/**
 * Rozpis měsíce: odměny za označené opravy a ruční odměny. `filtr` = id
 * člověka ("" = nepřiřazené), nebo "vse".
 */
export function Rozpis({ data, filtr, ukazatNenabidnute = false, clenove, akce, otevriZakazku, kotvy = false }: {
  data: Prehled;
  filtr: string;
  ukazatNenabidnute?: boolean;
  clenove: ClenServisu[];
  akce: AkceOdmen;
  otevriZakazku: (ticketId: string) => void;
  /** Kotvy průvodce a testů jen v hlavním rozpisu, ne v rozbalení u člověka. */
  kotvy?: boolean;
}) {
  /** Schválená odměna, u které správce právě píše důvod zamítnutí. */
  const [zamitam, setZamitam] = useState<{ id: string; duvod: string } | null>(null);
  const zobrazene = data.radky.filter((r) => (r.nabidnuto || ukazatNenabidnute) && (filtr === "vse" || (r.userId ?? "") === filtr));
  const rucniVMesici = data.rucni.filter((r) => r.stav !== "ceka" && (filtr === "vse" || r.userId === filtr));
  /** Nápověda u data v tabulce: podle čeho se odměna počítá do měsíce. */
  const titulekZapocteno = data.kdy.rezim === "pridani"
    ? tr("Kdy byla oprava přidána na zakázku")
    : data.kdy.rezim === "stav"
      ? tr("Kdy zakázka poprvé dosáhla stavu „{stav}“ (nebo stavu dál)", { stav: data.kdy.stavNazev ?? data.kdy.stav ?? "" })
      : tr("Kdy byla zakázka vydána");

  const maUzavrene = zobrazene.some((r) => r.uzavreno) || rucniVMesici.some((r) => r.uzavreno);
  const popisekDoplatku = <div style={{ ...popisek, fontWeight: 500 }}>{tr("přibylo po výplatě, převede se")}</div>;

  return (
    <>
      {data.admin && maUzavrene && (
        <div data-testid="rozpis-uzavreno" style={{ ...popisek, lineHeight: 1.5 }}>{tr("Vyplacené odměny jsou uzavřené a jejich částky se už nemění. Když je potřebujete upravit, nejdřív zrušte vyplacení tlačítkem Zpět.")}</div>
      )}
      <div style={{ fontWeight: 700, fontSize: 13 }}><Tr t="Za označené opravy <span>– připsané automaticky{x}</span>" span={(o) => <span style={{ ...popisek, fontWeight: 500 }}>{o}</span>} x={data.admin ? tr("; u řádku můžete změnit komu, přepnout Nabídnuto nebo řádek vyřadit") : ""} /></div>
          <div data-tour={kotvy ? "odmeny-radky" : undefined} style={tabulka}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  {[tr("Zakázka"), sloupecKdyOdmeny(data.kdy.rezim), tr("Oprava"), tr("Cena"), tr("Pravidlo"), tr("Komu"), tr("Odměna"), ...(data.admin ? [""] : [])].map((h, i) => (
                    <th key={`${h}-${i}`} style={th}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {zobrazene.map((r) => (
                  <tr key={`${r.ticketId}-${r.polozkaId}`} style={{ opacity: r.vyrazeno || !r.nabidnuto ? 0.5 : 1 }}>
                    <td style={{ ...td, fontWeight: 700 }}>
                      <button type="button" onClick={() => otevriZakazku(r.ticketId)} style={{ ...odkaz, fontSize: 13 }}>{r.kod ?? "—"}</button>
                      <div style={{ ...popisek, fontWeight: 500, maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis" }}>{[r.zakaznik, r.zarizeni].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td style={{ ...td, color: "var(--muted)" }} title={titulekZapocteno}>{r.zapocteno ? datum(r.zapocteno) : "—"}</td>
                    <td style={{ ...td, maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis" }} title={r.oprava}>{r.oprava}</td>
                    <td style={{ ...td, color: "var(--muted)" }}>{kc(r.cena)}</td>
                    <td style={{ ...td, color: "var(--muted)" }}>{r.pravidlo}</td>
                    <td style={td}>
                      {data.admin && !r.uzavreno ? (
                        <select value={r.userId ?? ""} onChange={(e) => void akce.ulozUpravu(r, { userId: e.target.value || null })} style={{ ...pole, padding: "4px 8px" }} aria-label={tr("Komu se odměna připíše")} title={r.prepsano ? tr("Ručně změněno") : r.komu === "technik" ? tr("Přidělený technik") : tr("Kdo opravu přidal")}>
                          <option value="">{tr("— nepřiřazeno —")}</option>
                          {clenove.map((c) => (
                            <option key={c.userId} value={c.userId}>{c.jmeno}</option>
                          ))}
                          {r.userId && !clenove.some((c) => c.userId === r.userId) && <option value={r.userId}>{r.jmeno ?? tr("Bývalý člen")}</option>}
                        </select>
                      ) : (
                        r.jmeno ?? "—"
                      )}
                      {r.prepsano && <span style={{ ...popisek, marginLeft: 6 }} title={tr("Příjemce ručně změněn")}>✎</span>}
                    </td>
                    <td style={{ ...td, fontWeight: 700, textDecoration: r.vyrazeno || !r.nabidnuto ? "line-through" : undefined }}>
                      {kc(r.castka)}
                      {!r.nabidnuto && <span style={{ ...popisek, marginLeft: 6, fontWeight: 500 }}>{tr("nenabídnuto")}</span>}
                      {r.vyrazeno && <span style={{ ...popisek, marginLeft: 6, fontWeight: 500 }}>{tr("vyřazeno")}</span>}
                      {r.doplatek && !r.uzavreno && popisekDoplatku}
                    </td>
                    {data.admin && (
                      <td style={{ ...td, whiteSpace: "nowrap" }}>
                        {r.uzavreno ? <span style={popisek}>{tr("vyplaceno, uzavřeno")}</span> : (<>
                        <Button size="sm" variant="ghost" onClick={() => void akce.ulozUpravu(r, { nabidnuto: !r.nabidnuto })} title={r.nabidnuto ? tr("Zákazník s opravou přišel – odměna nenáleží") : tr("Oprava byla nabídnutá navíc – počítat odměnu")}>{r.nabidnuto ? tr("Nenabídnuto") : tr("Nabídnuto navíc")}</Button>
                        <Button size="sm" variant="ghost" onClick={() => void akce.ulozUpravu(r, { vyrazeno: !r.vyrazeno })}>{r.vyrazeno ? tr("Vrátit", undefined, "odměnu") : tr("Vyřadit")}</Button>
                        </>)}
                      </td>
                    )}
                  </tr>
                ))}
                {zobrazene.length === 0 && (
                  <tr><td colSpan={data.admin ? 8 : 7} style={{ padding: 16, textAlign: "center", color: "var(--muted)" }}>{tr("V tomto měsíci žádná označená oprava.")}</td></tr>
                )}
              </tbody>
            </table>
          </div>

          {rucniVMesici.length > 0 && (
            <div data-tour={kotvy ? "odmeny-rucni" : undefined} style={{ display: "grid", gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 13, marginTop: 4 }}><Tr t="Ruční odměny <span>– schválené se počítají, zamítnuté ne{x}</span>" span={(o) => <span style={{ ...popisek, fontWeight: 500 }}>{o}</span>} x={data.admin ? tr("; schválenou jde ještě zamítnout") : ""} /></div>
              <div style={tabulka}>
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead>
                    <tr>
                      {[tr("Kdo"), tr("Pravidlo"), tr("Odměna"), tr("Poznámka"), tr("Zakázka"), tr("Stav"), tr("Přidal"), ""].map((h, i) => (
                        <th key={`${h}-${i}`} style={th}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rucniVMesici.map((r) => (
                      <tr key={r.id} style={{ opacity: r.stav === "schvaleno" ? 1 : 0.65 }}>
                        <td style={{ ...td, fontWeight: 700 }}>{r.jmeno}</td>
                        <td style={{ ...td, color: "var(--muted)" }}>{r.pravidlo}</td>
                        <td style={{ ...td, fontWeight: 700, textDecoration: r.stav === "zamitnuto" ? "line-through" : undefined }}>
                          {kc(r.castka)}
                          {r.zaklad !== null && <div style={{ ...popisek, fontWeight: 500 }}>{tr("z {castka}", { castka: kc(r.zaklad) })}</div>}
                          {r.doplatek && !r.uzavreno && r.stav === "schvaleno" && popisekDoplatku}
                        </td>
                        <td style={{ ...td, whiteSpace: "normal", minWidth: 180, maxWidth: 320, overflowWrap: "anywhere" }}>{r.poznamka}</td>
                        <td style={td}>
                          {r.ticketId ? (
                            <button type="button" onClick={() => otevriZakazku(r.ticketId!)} style={{ ...odkaz, fontSize: 13 }}>{r.kod ?? tr("Zakázka")}</button>
                          ) : <span style={{ color: "var(--muted)" }}>—</span>}
                          {(r.zakaznik || r.zarizeni) && <div style={{ ...popisek, maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis" }}>{[r.zakaznik, r.zarizeni].filter(Boolean).join(" · ")}</div>}
                        </td>
                        <td style={td}>
                          <span style={{ fontWeight: 600, color: r.stav === "zamitnuto" ? "rgba(239,68,68,0.9)" : "var(--text)" }}>
                            {r.stav === "schvaleno" && r.automaticky ? tr("schváleno automaticky") : trD(POPIS_STAVU_RUCNI[r.stav])}
                          </span>
                          {!r.automaticky && r.schvalilJmeno && <div style={popisek}>{r.schvalilJmeno}{r.schvalenoAt ? ` · ${datum(r.schvalenoAt)}` : ""}</div>}
                          {r.stav === "zamitnuto" && r.duvodZamitnuti && <div style={{ ...popisek, whiteSpace: "normal", maxWidth: 220 }}>{r.duvodZamitnuti}</div>}
                        </td>
                        <td style={{ ...td, color: "var(--muted)" }}>
                          {r.vytvorilJmeno ?? "—"}
                          {r.createdAt ? <div style={popisek}>{datum(r.createdAt)}</div> : null}
                        </td>
                        <td style={{ ...td, whiteSpace: "nowrap" }}>
                          {data.admin && r.stav === "zamitnuto" && <Button size="sm" variant="ghost" onClick={() => void akce.rozhodni(r, "schvaleno")}>{tr("Schválit")}</Button>}
                          {data.admin && r.uzavreno && <span style={popisek}>{tr("vyplaceno, uzavřeno")}</span>}
                          {data.admin && r.stav === "schvaleno" && !r.uzavreno && zamitam?.id !== r.id && <Button size="sm" variant="ghost" onClick={() => setZamitam({ id: r.id, duvod: "" })}>{tr("Zamítnout")}</Button>}
                          {data.admin && !r.uzavreno && <Button size="sm" variant="ghost" onClick={() => void akce.smazRucni(r)}>{tr("Smazat")}</Button>}
                          {data.admin && zamitam?.id === r.id && r.stav === "schvaleno" && (
                            <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                              <input value={zamitam.duvod} onChange={(e) => setZamitam({ id: r.id, duvod: e.target.value })} placeholder={tr("Důvod (nepovinné)")} aria-label={tr("Důvod zamítnutí")} style={{ ...pole, width: 160 }} autoFocus />
                              <Button size="sm" variant="danger" onClick={() => void akce.rozhodni(r, "zamitnuto", zamitam.duvod).then((ok) => { if (ok) setZamitam(null); })}>{tr("Zamítnout")}</Button>
                              <Button size="sm" variant="ghost" onClick={() => setZamitam(null)}>{tr("Zpět")}</Button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
    </>
  );
}
