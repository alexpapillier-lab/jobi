import { useState } from "react";
import { Button } from "../../components/ui";
import { POPIS_STAVU_RUCNI, sloupecKdyOdmeny } from "../../lib/odmeny";
import { tr } from "../../i18n/preklad";
import type { ClenServisu } from "../../hooks/useClenoveServisu";
import { odkaz, pole, popisek, tabulka, td, th } from "./styly";
import { datum, kc, type Prehled } from "./typy";
import type { AkceOdmen } from "./useOdmenyAkce";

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
    ? "Kdy byla oprava přidána na zakázku"
    : data.kdy.rezim === "stav"
      ? `Kdy zakázka poprvé dosáhla stavu „${data.kdy.stavNazev ?? data.kdy.stav ?? ""}“ (nebo stavu dál)`
      : "Kdy byla zakázka vydána";

  const maUzavrene = zobrazene.some((r) => r.uzavreno) || rucniVMesici.some((r) => r.uzavreno);
  const popisekDoplatku = <div style={{ ...popisek, fontWeight: 500 }}>{tr("přibylo po výplatě, převede se")}</div>;

  return (
    <>
      {data.admin && maUzavrene && (
        <div data-testid="rozpis-uzavreno" style={{ ...popisek, lineHeight: 1.5 }}>{tr("Vyplacené odměny jsou uzavřené a jejich částky se už nemění. Když je potřebujete upravit, nejdřív zrušte vyplacení tlačítkem Zpět.")}</div>
      )}
      <div style={{ fontWeight: 700, fontSize: 13 }}>Za označené opravy <span style={{ ...popisek, fontWeight: 500 }}>– připsané automaticky{data.admin ? "; u řádku můžete změnit komu, přepnout Nabídnuto nebo řádek vyřadit" : ""}</span></div>
          <div data-tour={kotvy ? "odmeny-radky" : undefined} style={tabulka}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  {["Zakázka", sloupecKdyOdmeny(data.kdy.rezim), "Oprava", "Cena", "Pravidlo", "Komu", "Odměna", ...(data.admin ? [""] : [])].map((h, i) => (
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
                        <select value={r.userId ?? ""} onChange={(e) => void akce.ulozUpravu(r, { userId: e.target.value || null })} style={{ ...pole, padding: "4px 8px" }} aria-label="Komu se odměna připíše" title={r.prepsano ? "Ručně změněno" : r.komu === "technik" ? "Přidělený technik" : "Kdo opravu přidal"}>
                          <option value="">— nepřiřazeno —</option>
                          {clenove.map((c) => (
                            <option key={c.userId} value={c.userId}>{c.jmeno}</option>
                          ))}
                          {r.userId && !clenove.some((c) => c.userId === r.userId) && <option value={r.userId}>{r.jmeno ?? "Bývalý člen"}</option>}
                        </select>
                      ) : (
                        r.jmeno ?? "—"
                      )}
                      {r.prepsano && <span style={{ ...popisek, marginLeft: 6 }} title="Příjemce ručně změněn">✎</span>}
                    </td>
                    <td style={{ ...td, fontWeight: 700, textDecoration: r.vyrazeno || !r.nabidnuto ? "line-through" : undefined }}>
                      {kc(r.castka)}
                      {!r.nabidnuto && <span style={{ ...popisek, marginLeft: 6, fontWeight: 500 }}>nenabídnuto</span>}
                      {r.vyrazeno && <span style={{ ...popisek, marginLeft: 6, fontWeight: 500 }}>vyřazeno</span>}
                      {r.doplatek && !r.uzavreno && popisekDoplatku}
                    </td>
                    {data.admin && (
                      <td style={{ ...td, whiteSpace: "nowrap" }}>
                        {r.uzavreno ? <span style={popisek}>{tr("vyplaceno, uzavřeno")}</span> : (<>
                        <Button size="sm" variant="ghost" onClick={() => void akce.ulozUpravu(r, { nabidnuto: !r.nabidnuto })} title={r.nabidnuto ? "Zákazník s opravou přišel – odměna nenáleží" : "Oprava byla nabídnutá navíc – počítat odměnu"}>{r.nabidnuto ? "Nenabídnuto" : "Nabídnuto navíc"}</Button>
                        <Button size="sm" variant="ghost" onClick={() => void akce.ulozUpravu(r, { vyrazeno: !r.vyrazeno })}>{r.vyrazeno ? "Vrátit" : "Vyřadit"}</Button>
                        </>)}
                      </td>
                    )}
                  </tr>
                ))}
                {zobrazene.length === 0 && (
                  <tr><td colSpan={data.admin ? 8 : 7} style={{ padding: 16, textAlign: "center", color: "var(--muted)" }}>V tomto měsíci žádná označená oprava.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          {rucniVMesici.length > 0 && (
            <div data-tour={kotvy ? "odmeny-rucni" : undefined} style={{ display: "grid", gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 13, marginTop: 4 }}>Ruční odměny <span style={{ ...popisek, fontWeight: 500 }}>– schválené se počítají, zamítnuté ne{data.admin ? "; schválenou jde ještě zamítnout" : ""}</span></div>
              <div style={tabulka}>
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead>
                    <tr>
                      {["Kdo", "Pravidlo", "Odměna", "Poznámka", "Zakázka", "Stav", "Přidal", ""].map((h, i) => (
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
                          {r.zaklad !== null && <div style={{ ...popisek, fontWeight: 500 }}>z {kc(r.zaklad)}</div>}
                          {r.doplatek && !r.uzavreno && r.stav === "schvaleno" && popisekDoplatku}
                        </td>
                        <td style={{ ...td, whiteSpace: "normal", minWidth: 180, maxWidth: 320, overflowWrap: "anywhere" }}>{r.poznamka}</td>
                        <td style={td}>
                          {r.ticketId ? (
                            <button type="button" onClick={() => otevriZakazku(r.ticketId!)} style={{ ...odkaz, fontSize: 13 }}>{r.kod ?? "Zakázka"}</button>
                          ) : <span style={{ color: "var(--muted)" }}>—</span>}
                          {(r.zakaznik || r.zarizeni) && <div style={{ ...popisek, maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis" }}>{[r.zakaznik, r.zarizeni].filter(Boolean).join(" · ")}</div>}
                        </td>
                        <td style={td}>
                          <span style={{ fontWeight: 600, color: r.stav === "zamitnuto" ? "rgba(239,68,68,0.9)" : "var(--text)" }}>
                            {r.stav === "schvaleno" && r.automaticky ? "schváleno automaticky" : POPIS_STAVU_RUCNI[r.stav]}
                          </span>
                          {!r.automaticky && r.schvalilJmeno && <div style={popisek}>{r.schvalilJmeno}{r.schvalenoAt ? ` · ${datum(r.schvalenoAt)}` : ""}</div>}
                          {r.stav === "zamitnuto" && r.duvodZamitnuti && <div style={{ ...popisek, whiteSpace: "normal", maxWidth: 220 }}>{r.duvodZamitnuti}</div>}
                        </td>
                        <td style={{ ...td, color: "var(--muted)" }}>
                          {r.vytvorilJmeno ?? "—"}
                          {r.createdAt ? <div style={popisek}>{datum(r.createdAt)}</div> : null}
                        </td>
                        <td style={{ ...td, whiteSpace: "nowrap" }}>
                          {data.admin && r.stav === "zamitnuto" && <Button size="sm" variant="ghost" onClick={() => void akce.rozhodni(r, "schvaleno")}>Schválit</Button>}
                          {data.admin && r.uzavreno && <span style={popisek}>{tr("vyplaceno, uzavřeno")}</span>}
                          {data.admin && r.stav === "schvaleno" && !r.uzavreno && zamitam?.id !== r.id && <Button size="sm" variant="ghost" onClick={() => setZamitam({ id: r.id, duvod: "" })}>Zamítnout</Button>}
                          {data.admin && !r.uzavreno && <Button size="sm" variant="ghost" onClick={() => void akce.smazRucni(r)}>Smazat</Button>}
                          {data.admin && zamitam?.id === r.id && r.stav === "schvaleno" && (
                            <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                              <input value={zamitam.duvod} onChange={(e) => setZamitam({ id: r.id, duvod: e.target.value })} placeholder="Důvod (nepovinné)" aria-label="Důvod zamítnutí" style={{ ...pole, width: 160 }} autoFocus />
                              <Button size="sm" variant="danger" onClick={() => void akce.rozhodni(r, "zamitnuto", zamitam.duvod).then((ok) => { if (ok) setZamitam(null); })}>Zamítnout</Button>
                              <Button size="sm" variant="ghost" onClick={() => setZamitam(null)}>Zpět</Button>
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
