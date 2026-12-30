import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "../../components/ui";
import { supabase } from "../../lib/supabaseClient";
import { formatCurrency } from "../../lib/invoiceMath";
import { kdyPridano, rozdelZapujcky, type NahradniZarizeni, type ZapujckaZarizeni } from "../../lib/zapujcka";
import { datumCasText, datumText } from "../../i18n/format";
import { tr } from "../../i18n/preklad";
import { Tr } from "../../i18n/Tr";

/** Nejvýš tolik zápůjček jednoho zařízení se načte (stovky by nikdo nečetl). */
const MAX_ZAPUJCEK = 200;

/**
 * Zápůjčky jednoho náhradního zařízení: zakázky, kde je
 * tickets.loaner->>'katalogId' = id zařízení.
 *
 * Dotaz jde přímo na tickets pod RLS (technik omezený na pobočky vidí jen
 * své zakázky) a filtruje se na serveru: servis + katalogId. Index navíc
 * není potřeba – service_id je první sloupec idx_tickets_branch, takže
 * Postgres prochází jen zakázky jednoho servisu, a detail se otevírá
 * ručně, jedno zařízení po druhém (viz popis PR).
 */
async function nactiZapujckyZarizeni(serviceId: string, katalogId: string): Promise<ZapujckaZarizeni[]> {
  if (!supabase) return [];
  const { data, error } = await (supabase.from("tickets") as any)
    .select("id,code,customer_name,loaner")
    .eq("service_id", serviceId)
    .is("deleted_at", null)
    .eq("loaner->>katalogId", katalogId)
    .order("created_at", { ascending: false })
    .limit(MAX_ZAPUJCEK);
  if (error) throw new Error(error.message ?? String(error));
  return (Array.isArray(data) ? data : [])
    .filter((r: any) => r?.loaner && typeof r.loaner === "object")
    .map((r: any) => ({
      ticketId: String(r.id),
      code: (r.code ?? null) as string | null,
      zakaznik: (typeof r.customer_name === "string" && r.customer_name.trim()) || null,
      zapujcka: r.loaner,
    }));
}

const datum = (d: string | null | undefined) => {
  if (!d) return "—";
  const x = new Date(d);
  return Number.isNaN(x.getTime()) ? d : datumText(x, { day: "numeric", month: "numeric", year: "numeric" });
};
const cas = (d: Date) => datumCasText(d, { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Otevře zakázku v Zakázkách (stejně jako zmínka v chatu nebo stránka Dnes). */
function otevriZakazku(ticketId: string) {
  window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders", openTicketId: ticketId } }));
}

/**
 * Detail náhradního zařízení (Nastavení → Doplňkové služby → Náhradní zařízení,
 * klik na zařízení): úprava údajů, aktuální stav, historie zápůjček
 * a historie zařízení (přidání, přesuny mezi pobočkami).
 */
export function NahradniZarizeniDetail({
  zarizeni,
  serviceId,
  pobocky,
  branches,
  nazevPobocky,
  jmenoClena,
  upravy,
  onUlozit,
  onPresun,
  onSmazat,
  onClose,
}: {
  zarizeni: NahradniZarizeni;
  serviceId: string;
  pobocky: boolean;
  branches: { id: string; name: string }[];
  nazevPobocky: (id: string | undefined) => string;
  jmenoClena: (userId: string | null | undefined) => string | null;
  /** Dokud není seznam ze serveru, nesmí se nic ukládat. */
  upravy: boolean;
  onUlozit: (zmena: Partial<NahradniZarizeni>) => void;
  onPresun: (branchId: string | undefined) => void;
  onSmazat: () => void;
  onClose: () => void;
}) {
  const [zapujcky, setZapujcky] = useState<ZapujckaZarizeni[] | null>(null);
  const [chyba, setChyba] = useState<string | null>(null);

  useEffect(() => {
    // Rodič detail klíčuje id zařízení – pro jiné zařízení je to nová instance.
    let zruseno = false;
    nactiZapujckyZarizeni(serviceId, zarizeni.id)
      .then((r) => { if (!zruseno) setZapujcky(r); })
      .catch((e) => {
        console.error("[NahradniZarizeni] historie zápůjček", e);
        if (!zruseno) setChyba(tr("Historii zápůjček se nepodařilo načíst."));
      });
    return () => { zruseno = true; };
  }, [serviceId, zarizeni.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Pole se ukládají při opuštění; zavřením okna by se poslední úprava ztratila.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  /** Kdo: jméno současného člena, jinak přezdívka uložená při akci, jinak „—“. */
  const kdo = (id: string | undefined, jmeno: string | undefined) => jmenoClena(id) ?? jmeno ?? (id ? tr("kolega") : "—");
  const { aktualni, historie } = rozdelZapujcky(zapujcky ?? []);
  const kodZakazky = (z: ZapujckaZarizeni) => (
    <button
      type="button"
      onClick={() => {
        // Detail je v portálu nad celou aplikací – v Zakázkách by zůstal ležet přes detail zakázky.
        onClose();
        otevriZakazku(z.ticketId);
      }}
      style={{ background: "none", border: "none", padding: 0, color: "var(--accent-pismo, var(--accent))", fontWeight: 700, cursor: "pointer", font: "inherit", textDecoration: "underline" }}
    >
      {z.code ?? tr("zakázka")}
    </button>
  );

  const input: React.CSSProperties = { width: "100%" };
  const stitek: React.CSSProperties = { display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" };
  const nadpis: React.CSSProperties = { fontWeight: 800, fontSize: 13, margin: "18px 0 8px" };
  const bunka: React.CSSProperties = { padding: "6px 8px", borderBottom: "1px solid var(--border)", textAlign: "left", verticalAlign: "top" };

  const zaznamy = [...(zarizeni.historie ?? [])].reverse();
  const pridanoBezHistorie = !zarizeni.historie?.some((h) => h.akce === "pridano") ? kdyPridano(zarizeni) : null;

  return createPortal(
    <div
      role="dialog"
      aria-label={tr("Náhradní zařízení – {nazev}", { nazev: zarizeni.nazev })}
      data-testid="nahradni-detail"
      style={{ position: "fixed", inset: 0, zIndex: 10000, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(0,0,0,0.4)", padding: 24 }}
      onClick={onClose}
    >
      <div
        style={{ background: "var(--panel)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", boxShadow: "var(--shadow-soft)", maxWidth: 760, width: "100%", maxHeight: "85vh", overflow: "hidden", display: "flex", flexDirection: "column", color: "var(--text)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ padding: "16px 20px", borderBottom: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <div style={{ fontWeight: 950, fontSize: 16 }}>{zarizeni.nazev}</div>
          <Button variant="soft" size="sm" onClick={onClose}>{tr("Zavřít")}</Button>
        </div>
        <div style={{ padding: "8px 20px 20px", overflowY: "auto", flex: 1, fontSize: 13 }}>
          {/* ── Aktuální stav ── */}
          <div style={nadpis}>{tr("Aktuální stav")}</div>
          <div data-testid="nahradni-stav">
            {chyba ? (
              <span style={{ color: "var(--danger-text, #dc2626)" }}>{chyba}</span>
            ) : zapujcky === null ? (
              <span style={{ color: "var(--muted)" }}>{tr("Načítám…")}</span>
            ) : aktualni ? (
              <span>
                <Tr t="<strong>Půjčeno</strong> v zakázce {kod}" strong={(o) => <strong>{o}</strong>} kod={kodZakazky(aktualni)} />
                {aktualni.zakaznik ? <> · {aktualni.zakaznik}</> : null}
                {tr(" · od ")}{datum(aktualni.zapujcka.pujceno)}
              </span>
            ) : (
              <strong>{tr("Volné")}</strong>
            )}
          </div>

          {/* ── Údaje ── */}
          <div style={nadpis}>{tr("Údaje")}</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))", gap: 8 }}>
            <label style={stitek}>
              {tr("Zařízení", undefined, "jedno")}
              <input className="ui-input ui-input--sm" type="text" defaultValue={zarizeni.nazev} aria-label={tr("Zařízení", undefined, "jedno")} disabled={!upravy} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== zarizeni.nazev) onUlozit({ nazev: v }); }} style={input} />
            </label>
            <label style={stitek}>
              {tr("Sériové číslo / IMEI")}
              <input className="ui-input ui-input--sm" type="text" defaultValue={zarizeni.seriove ?? ""} aria-label={tr("Sériové číslo")} disabled={!upravy} onBlur={(e) => { const v = e.target.value.trim() || undefined; if (v !== zarizeni.seriove) onUlozit({ seriove: v }); }} style={input} />
            </label>
            <label style={stitek}>
              {tr("Příslušenství")}
              <input className="ui-input ui-input--sm" type="text" defaultValue={zarizeni.prislusenstvi ?? ""} aria-label={tr("Příslušenství")} disabled={!upravy} onBlur={(e) => { const v = e.target.value.trim() || undefined; if (v !== zarizeni.prislusenstvi) onUlozit({ prislusenstvi: v }); }} style={input} />
            </label>
            <label style={stitek}>
              {tr("Kauce Kč")}
              <input className="ui-input ui-input--sm" type="number" min={0} step={100} defaultValue={zarizeni.kauce ?? ""} aria-label={tr("Kauce")} disabled={!upravy} onBlur={(e) => { const n = Number(e.target.value); const v = n > 0 ? n : undefined; if (v !== zarizeni.kauce) onUlozit({ kauce: v }); }} style={input} />
            </label>
            {pobocky && (
              <label style={stitek}>
                {tr("Pobočka")}
                <select className="ui-input ui-input--sm" value={zarizeni.branchId ?? ""} aria-label={tr("Pobočka – {nazev}", { nazev: zarizeni.nazev })} disabled={!upravy} onChange={(e) => { const id = e.target.value || undefined; if (id !== zarizeni.branchId) onPresun(id); }} style={input}>
                  <option value="">{tr("Společné")}</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </label>
            )}
          </div>

          {/* ── Historie zápůjček ── */}
          <div style={nadpis}>{tr("Historie zápůjček")}</div>
          {zapujcky !== null && historie.length === 0 && !chyba && (
            <div style={{ color: "var(--muted)" }}>{tr("Zařízení zatím nikdo nepůjčil.")}</div>
          )}
          {historie.length > 0 && (
            <div style={{ overflowX: "auto" }}>
              <table data-testid="nahradni-zapujcky" style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
                <thead>
                  <tr style={{ color: "var(--muted)" }}>
                    <th style={bunka}>{tr("Zakázka")}</th>
                    <th style={bunka}>{tr("Zákazník")}</th>
                    <th style={bunka}>{tr("Půjčeno")}</th>
                    <th style={bunka}>{tr("Půjčil")}</th>
                    <th style={bunka}>{tr("Vráceno")}</th>
                    <th style={bunka}>{tr("Převzal zpět")}</th>
                    <th style={bunka}>{tr("Kauce")}</th>
                  </tr>
                </thead>
                <tbody>
                  {historie.map((z) => (
                    <tr key={z.ticketId} data-testid="nahradni-zapujcka">
                      <td style={bunka}>{kodZakazky(z)}</td>
                      <td style={bunka}>{z.zakaznik ?? "—"}</td>
                      <td style={bunka}>{datum(z.zapujcka.pujceno)}</td>
                      <td style={bunka}>{kdo(z.zapujcka.pujcil, z.zapujcka.pujcilJmeno)}</td>
                      <td style={bunka}>{z.zapujcka.vraceno ? datum(z.zapujcka.vraceno) : <span style={{ color: "var(--accent-pismo, var(--accent))", fontWeight: 700 }}>{tr("u zákazníka")}</span>}</td>
                      <td style={bunka}>{z.zapujcka.vraceno ? kdo(z.zapujcka.prevzal, z.zapujcka.prevzalJmeno) : "—"}</td>
                      <td style={bunka}>{z.zapujcka.kauce ? formatCurrency(z.zapujcka.kauce) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* ── Historie zařízení ── */}
          <div style={nadpis}>{tr("Historie zařízení")}</div>
          <ul data-testid="nahradni-historie-zarizeni" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>
            {zaznamy.map((h, i) => {
              const d = new Date(h.kdy);
              const kdoTo = jmenoClena(h.kdo) ?? h.jmeno ?? (h.kdo ? tr("kolega") : null);
              return (
                <li key={`${h.kdy}-${i}`}>
                  {h.akce === "pridano" ? tr("Přidáno") : tr("Přesun")} {Number.isNaN(d.getTime()) ? h.kdy : cas(d)}
                  {kdoTo ? ` · ${kdoTo}` : ""}
                  {pobocky || h.akce === "presun" ? ` → ${nazevPobocky(h.branchId)}` : ""}
                </li>
              );
            })}
            {pridanoBezHistorie && <li>{tr("Přidáno {kdy}", { kdy: cas(pridanoBezHistorie) })}</li>}
            {zaznamy.length === 0 && !pridanoBezHistorie && <li style={{ color: "var(--muted)" }}>{tr("Bez záznamů.")}</li>}
          </ul>

          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 20 }}>
            <Button size="sm" variant="ghost" disabled={!upravy} onClick={onSmazat}>{tr("Smazat zařízení")}</Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
