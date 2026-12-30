import { useCallback, useEffect, useState } from "react";
import { Button } from "../ui";
import { showToast } from "../Toast";
import { reportError } from "../../lib/reportError";
import { useClenoveServisu } from "../../hooks/useClenoveServisu";
import {
  cisloZasilky,
  druhaPobocka,
  nactiZasilky,
  otevrenyKoncept,
  pohybZakazkyVZasilce,
  popisUmisteni,
  pridejDoZasilky,
  subscribeZasilky,
  umisteniZakazky,
  vytvorZasilku,
  type Zasilka,
} from "../../lib/zasilky";
import { tr, trN } from "../../i18n/preklad";
import { datumCasText } from "../../i18n/format";

/**
 * Karta „Kde je zakázka“ v detailu (modul Přesuny mezi pobočkami).
 *
 * Ukáže, kde zařízení fyzicky je, historii zásilek, ve kterých cestovalo,
 * a jedno tlačítko: přidat do otevřeného konceptu zásilky z tohoto místa
 * na druhou pobočku (koncept se založí, když žádný není). Odeslání
 * a převzetí se dělá na stránce Zásilky, kde je celá krabice pohromadě.
 */
export function KdeJeZakazka({
  ticket,
  serviceId,
  branches,
  nazevPobocky,
  onOtevritZasilky,
  onHistorie,
  dniBezZmeny,
}: {
  ticket: { id: string; code?: string | null; branchId?: string | null; locationBranchId?: string | null; transitShipmentId?: string | null };
  serviceId: string;
  branches: Array<{ id: string; name: string }>;
  nazevPobocky: (id: string) => string;
  /** Otevře stránku Zásilky; s id rovnou tu zásilku. */
  onOtevritZasilky: (shipmentId?: string) => void;
  /** Načtená historie zásilek zakázky – rodič z ní skládá kroky v Postupu zakázky. */
  onHistorie?: (historie: Zasilka[]) => void;
  /** Leží mimo pobočku tolik dní bez změny (Nastavení → Přesuny mezi pobočkami); null = v pořádku. */
  dniBezZmeny?: number | null;
}) {
  const [historie, setHistorie] = useState<Zasilka[]>([]);
  const [koncepty, setKoncepty] = useState<Zasilka[]>([]);
  const [cil, setCil] = useState<string>("");
  const [zauzlovano, setZauzlovano] = useState(false);
  const { jmeno } = useClenoveServisu(serviceId, true);

  const u = umisteniZakazky(ticket);
  const domaci = ticket.branchId ? nazevPobocky(ticket.branchId) : "—";
  /** Odkud by zakázka teď odjížděla: kde fyzicky je. */
  const odkud = u.druh === "jinde" ? u.branchId : (ticket.branchId ?? null);

  const nacti = useCallback(async () => {
    try {
      // Jeden dotaz: zásilky servisu i s položkami. Historie zakázky jsou ty,
      // ve kterých je mezi položkami; koncepty pro „přidat do zásilky“ taky.
      const vsechny = await nactiZasilky(serviceId);
      const rows = vsechny
        .filter((z) => z.polozky.some((p) => p.ticketId === ticket.id))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      setHistorie(rows);
      onHistorie?.(rows);
      setKoncepty(vsechny.filter((z) => z.status === "draft"));
    } catch (error) {
      reportError({ code: "zasilky.ticket_history_failed", error, source: "KdeJeZakazka", serviceId, context: { ticketId: ticket.id } });
    }
    // onHistorie se nemění záměrně – rodič ji předává jako inline funkci.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serviceId, ticket.id]);

  useEffect(() => {
    void nacti();
    return subscribeZasilky(serviceId, () => void nacti());
  }, [nacti, serviceId]);

  useEffect(() => {
    if (!odkud) return;
    setCil(druhaPobocka(branches, odkud) ?? branches.find((b) => b.id !== odkud)?.id ?? "");
  }, [branches, odkud]);

  const koncept = odkud && cil ? otevrenyKoncept(koncepty, odkud, cil) : null;

  const pridat = async () => {
    if (!odkud || !cil || zauzlovano) return;
    setZauzlovano(true);
    try {
      const z = koncept ?? (await vytvorZasilku({ serviceId, fromBranchId: odkud, toBranchId: cil }));
      await pridejDoZasilky(z.id, ticket.id);
      showToast(tr("Přidáno do zásilky {cislo} ({odkud} → {cil}). Odešlete ji na stránce Zásilky.", { cislo: cisloZasilky(z), odkud: nazevPobocky(odkud), cil: nazevPobocky(cil) }), "success");
      await nacti();
    } catch (error) {
      reportError({ code: "zasilky.add_failed", error, userMessage: error instanceof Error ? error.message : tr("Nepodařilo se přidat do zásilky."), source: "KdeJeZakazka", serviceId, context: { ticketId: ticket.id } });
    } finally {
      setZauzlovano(false);
    }
  };

  const vKonceptu = historie.find((z) => z.status === "draft");
  const datum = (iso: string | null) => (iso ? datumCasText(new Date(iso), { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
  const muted: React.CSSProperties = { fontSize: 12, color: "var(--muted)" };
  const odkaz: React.CSSProperties = { background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--accent-pismo, var(--accent))", fontWeight: 700, fontFamily: "inherit", fontSize: "inherit" };

  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span
          style={{
            display: "inline-block", padding: "3px 10px", borderRadius: 999, fontSize: 12, fontWeight: 800,
            background: u.druh === "doma" ? "var(--success-soft)" : "var(--warning-soft)",
            color: u.druh === "doma" ? "var(--success-text)" : "var(--warning-text)",
          }}
        >
          {popisUmisteni(u, nazevPobocky, domaci)}
        </span>
        {u.druh === "na_ceste" && (
          <span style={muted}>
            {(() => {
              const z = historie.find((x) => x.id === u.shipmentId);
              return (
                <>
                  {tr("zásilka")}{" "}
                  <button type="button" onClick={() => onOtevritZasilky(u.shipmentId)} style={odkaz}>{z ? cisloZasilky(z) : tr("otevřít")}</button>
                  {" "}{tr("· převezme se na stránce Zásilky")}
                </>
              );
            })()}
          </span>
        )}
        {u.druh !== "doma" && ticket.branchId && <span style={muted}>{tr("Přijato a vydá se: {domaci}", { domaci })}</span>}
      </div>
      {dniBezZmeny ? (
        <div style={{ fontSize: 13, fontWeight: 700, color: "var(--danger-text)", background: "var(--danger-soft)", borderRadius: 8, padding: "6px 10px" }}>
          {trN(
            dniBezZmeny,
            "Zakázka je mimo svou pobočku už {n} den bez změny. Zkontrolujte, jestli se na ní pracuje, nebo ji pošlete zpět.",
            "Zakázka je mimo svou pobočku už {n} dny bez změny. Zkontrolujte, jestli se na ní pracuje, nebo ji pošlete zpět.",
            "Zakázka je mimo svou pobočku už {n} dní bez změny. Zkontrolujte, jestli se na ní pracuje, nebo ji pošlete zpět.",
          )}
        </div>
      ) : null}

      {u.druh !== "na_ceste" && odkud && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {vKonceptu ? (
            <span style={muted}>{tr("V konceptu zásilky {cislo} ({odkud} → {kam}), čeká na odeslání.", { cislo: cisloZasilky(vKonceptu), odkud: nazevPobocky(vKonceptu.fromBranchId), kam: nazevPobocky(vKonceptu.toBranchId) })}</span>
          ) : (
            <>
              {branches.length > 2 && (
                <select className="ui-input" aria-label={tr("Cílová pobočka")} value={cil} onChange={(e) => setCil(e.target.value)} style={{ width: "auto" }}>
                  {branches.filter((b) => b.id !== odkud).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              )}
              <Button data-tour="detail-pridat-do-zasilky" size="sm" variant="soft" onClick={() => void pridat()} disabled={zauzlovano || !cil}>
                {cil ? tr("Přidat do zásilky do pobočky {cil}", { cil: nazevPobocky(cil) }) : tr("Přidat do zásilky")}
              </Button>
              {koncept && <span style={muted}>{tr("přidá se do otevřeného konceptu {cislo}", { cislo: cisloZasilky(koncept) })}</span>}
            </>
          )}
          <Button size="sm" variant="ghost" onClick={() => onOtevritZasilky(vKonceptu?.id)}>{vKonceptu ? tr("Otevřít {cislo}", { cislo: cisloZasilky(vKonceptu) }) : tr("Otevřít Zásilky")}</Button>
        </div>
      )}

      {historie.length > 0 && (
        <div style={{ display: "grid", gap: 4, paddingTop: 8, borderTop: "1px solid var(--border)" }}>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--muted)" }}>{tr("Zásilky")}</div>
          {historie.map((z) => (
            <div key={z.id} style={{ display: "grid", gap: 2 }}>
              <div style={{ display: "flex", gap: 8, alignItems: "baseline", fontSize: 13, flexWrap: "wrap" }}>
                <button type="button" onClick={() => onOtevritZasilky(z.id)} style={odkaz} title={tr("Otevřít zásilku")}>{cisloZasilky(z)}</button>
                <span>{nazevPobocky(z.fromBranchId)} → {nazevPobocky(z.toBranchId)}</span>
                <span style={muted}>
                  {z.status === "draft" ? tr("koncept") : z.status === "sent" ? tr("odesláno {sentAt}", { sentAt: datum(z.sentAt) }) : z.status === "cancelled" ? tr("stornováno {cancelledAt}", { cancelledAt: datum(z.cancelledAt) }) : tr("převzato {receivedAt}", { receivedAt: datum(z.receivedAt) })}
                  {z.trackingNumber ? ` · ${z.trackingNumber}` : ""}
                </span>
              </div>
              {pohybZakazkyVZasilce(z, ticket.id).map((e, i) => (
                <div key={`${e.kdy}-${i}`} style={{ ...muted, paddingLeft: 12 }}>
                  {datum(e.kdy)} · {e.text}{e.kdo ? ` · ${jmeno(e.kdo) ?? tr("člen týmu")}` : ""}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
