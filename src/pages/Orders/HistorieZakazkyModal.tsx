/**
 * Modál „Historie zakázky“ – záznamy z ticket_history s rozbalitelným
 * rozdílem změn. Vyneseno z Orders.tsx beze změny obsahu.
 */
import type React from "react";
import { createPortal } from "react-dom";
import { Button } from "../../components/ui";
import { DUVODY_STORNA } from "../../components/orders/StornoDialog";
import { nazevPredani } from "../../lib/handoffOptions";
import { formatCZ } from "../../components/tickets";
import { formatCurrency } from "../../lib/invoiceMath";
import { getCachedBranch } from "../../lib/branches";
import type { StatusMeta } from "../../state/StatusesStore";
import { formatDatumZaruky } from "../../lib/zarukaOpravy";
import { popisAutoraSms, type AutorSms } from "../../lib/smsAutor";
import { tr, trD, trN } from "../../i18n/preklad";

/** Jeden řádek historie (zakázky i reklamace) s doplněnou přezdívkou autora. */
export type ZaznamHistorie = { id: string; action: string; changed_by: string | null; created_at: string; details: Record<string, unknown>; nickname: string | null };

/** Důvod se ukládá česky z nabídky storna; na obrazovku jde přeložený. */
const duvodStorna = (duvod: string): string => ((DUVODY_STORNA as readonly string[]).includes(duvod) ? trD(duvod) : duvod);

type Props = {
  entries: ZaznamHistorie[];
  loading: boolean;
  error: string | null;
  expandedId: string | null;
  setExpandedId: React.Dispatch<React.SetStateAction<string | null>>;
  onClose: () => void;
  getByKey: (key: string) => StatusMeta | undefined;
  activeServiceId: string | null;
  /** Jméno člena servisu podle id (useClenoveServisu().jmeno). */
  jmenoClena: (userId: string | null | undefined) => string | null;
};

export function HistorieZakazkyModal({ entries, loading, error, expandedId, setExpandedId, onClose, getByKey, activeServiceId, jmenoClena }: Props) {
  return createPortal(
    <div
      role="dialog"
      aria-label={tr("Historie zakázky")}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 10000,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "rgba(0,0,0,0.4)",
        padding: 24,
      }}
      onClick={onClose}
    >
      <div
        style={{
          background: "var(--panel)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius-lg)",
          boxShadow: "var(--shadow-soft)",
          maxWidth: 480,
          width: "100%",
          maxHeight: "80vh",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          color: "var(--text)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ padding: "16px 20px", borderBottom: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontWeight: 950, fontSize: 16 }}>{tr("Historie zakázky")}</div>
          <Button variant="soft" size="sm" onClick={onClose}>{tr("Zavřít")}</Button>
        </div>
        <div style={{ padding: 16, overflowY: "auto", flex: 1 }}>
          {loading && <div style={{ color: "var(--muted)", padding: 12 }}>{tr("Načítám…")}</div>}
          {error && <div style={{ color: "var(--danger-text)", padding: 12 }}>{error}</div>}
          {!loading && !error && entries.length === 0 && (
            <div style={{ color: "var(--muted)", padding: 12 }}>{tr("Žádné záznamy v historii. Historie se vytváří po uložení zakázky na server.")}</div>
          )}
          {!loading && !error && entries.length > 0 && (() => {
            const FIELD_LABELS: Record<string, string> = {
              title: tr("Zakázka / zařízení"),
              status: tr("Stav"),
              notes: tr("Popis"),
              estimated_price: tr("Předpokládaná cena"),
              performed_repairs: tr("Provedené opravy"),
              diagnostic_text: tr("Diagnostika"),
              customer_name: tr("Zákazník"),
              customer_phone: tr("Telefon"),
              customer_email: tr("E-mail"),
              device_label: tr("Zařízení", undefined, "jedno"),
              discount: tr("Sleva"),
              device_condition: tr("Stav zařízení"),
              device_note: tr("Poznámka k zařízení"),
              device_accessories: tr("Příslušenství"),
              device_brand: tr("Značka"),
              device_model: tr("Model"),
              device_serial: tr("Sériové číslo"),
              device_imei: tr("IMEI"),
              device_passcode: tr("Kód zařízení"),
              customer_company: tr("Firma"),
              customer_ico: tr("IČO"),
              customer_info: tr("Poznámka k zákazníkovi"),
              customer_address_street: tr("Ulice"),
              customer_address_city: tr("Město"),
              customer_address_zip: tr("PSČ"),
              customer_address_country: tr("Země"),
              customer_id: tr("Zákazník v adresáři"),
              external_id: tr("Externí číslo"),
              handoff_method: tr("Převzetí"),
              handback_method: tr("Předání"),
              diagnostic_photos: tr("Fotky diagnostiky"),
              diagnostic_photos_before: tr("Fotky při příjmu"),
              transit_shipment_id: tr("Zásilka"),
              location_branch_id: tr("Kde zakázka je"),
              intake_consent: tr("Souhlas s podmínkami"),
              find_my_off: tr("Najít (Find My) vypnuto"),
              expected_completion_at: tr("Předpokládané dokončení"),
              completed_at: tr("Dokončeno"),
              warranty_until: tr("Záruka na opravu do"),
              branch_id: tr("Pobočka"),
              assigned_to: tr("Technik"),
              test_checklist: tr("Kontrola po opravě"),
              loaner: tr("Náhradní zařízení"),
              quote_items: tr("Cenová nabídka"),
              quote_status: tr("Stav nabídky"),
              quote_amount: tr("Částka nabídky"),
              quote_sent_at: tr("Nabídka odeslána"),
              quote_decided_at: tr("Nabídka rozhodnuta"),
              quote_decision_meta: tr("Rozhodnutí o nabídce"),
              intake_signed_at: tr("Podpis převzetí"),
              intake_signature_url: tr("Podpis převzetí (obrázek)"),
            };
            const formatHistoryVal = (key: string, val: unknown): string => {
              if (val === null || val === undefined) return "—";
              // V databázi je stav anglický klíč ("received"). Zbytek aplikace
              // ho překládá přes getByKey; historie ho vypisovala surový, takže
              // uživatel četl "received → ready" místo "Přijato → Připraveno".
              if (key === "status") return getByKey(String(val))?.label ?? String(val);
              if (key === "estimated_price" && typeof val === "number") return `${val} Kč`; // bez-prekladu: měna servisu
              if (key === "performed_repairs" && Array.isArray(val)) {
                return val.map((r: { name?: string; price?: number }) => `${r?.name ?? "—"}${typeof r?.price === "number" ? ` (${formatCurrency(r.price)})` : ""}`).join(", ") || "—";
              }
              if (key === "discount" && val && typeof val === "object" && !Array.isArray(val)) {
                const o = val as { type?: string | null; value?: number | null };
                if (!o.type || typeof o.value !== "number") return tr("bez slevy");
                return o.type === "percentage" ? `${o.value} %` : formatCurrency(o.value);
              }
              if ((key === "diagnostic_photos" || key === "diagnostic_photos_before") && Array.isArray(val)) return trN(val.length, "{n} fotka", "{n} fotky", "{n} fotek");
              if (key === "transit_shipment_id") return val ? tr("na cestě") : tr("nepřepravuje se");
              if (key === "location_branch_id") return val ? getCachedBranch(activeServiceId ?? undefined, String(val))?.name ?? tr("jiná pobočka") : tr("na své pobočce");
              if (key === "intake_consent") return val ? tr("odsouhlaseno") : "—";
              if (key === "find_my_off") return val === true ? tr("ano") : val === false ? tr("ne") : "—";
              // Strukturované sloupce: krátké shrnutí místo JSON.
              if (key === "test_checklist" && val && typeof val === "object") {
                const k = val as { sablonaNazev?: string; polozky?: Array<{ stav?: string | null }> };
                const p = k.polozky ?? [];
                const hodnoty = { nazev: k.sablonaNazev ?? tr("kontrola"), hotovo: p.filter((x) => x.stav).length, celkem: p.length };
                return p.some((x) => x.stav === "chyba") ? tr("{nazev}: ověřeno {hotovo} z {celkem} (s chybou)", hodnoty) : tr("{nazev}: ověřeno {hotovo} z {celkem}", hodnoty);
              }
              if (key === "loaner" && val && typeof val === "object") {
                const z = val as { nazev?: string; vraceno?: string | null };
                return `${z.nazev ?? "—"}${z.vraceno ? tr(" (vráceno)") : tr(" (u zákazníka)")}`;
              }
              if (key === "quote_items" && Array.isArray(val)) return trN(val.length, "{n} položka", "{n} položky", "{n} položek");
              if (key === "quote_status") return ({ none: tr("bez nabídky"), draft: tr("koncept"), sent: tr("odeslána"), approved: tr("schválena"), rejected: tr("zamítnuta") } as Record<string, string>)[String(val)] ?? String(val);
              if (key === "quote_amount" && typeof val === "number") return formatCurrency(val);
              if ((key === "handoff_method" || key === "handback_method") && typeof val === "string") return nazevPredani(val);
              if (key === "branch_id") return getCachedBranch(activeServiceId ?? undefined, String(val))?.name ?? tr("jiná pobočka");
              if (key === "assigned_to") return val ? jmenoClena(String(val)) ?? tr("kolega") : tr("nikdo");
              if (key === "intake_signature_url") return tr("podepsáno");
              if (key === "warranty_until" && typeof val === "string") return formatDatumZaruky(val) || val;
              if ((key === "expected_completion_at" || key === "completed_at" || key === "quote_sent_at" || key === "quote_decided_at" || key === "intake_signed_at") && typeof val === "string") return formatCZ(val);
              if (Array.isArray(val)) return trN(val.length, "{n} položka", "{n} položky", "{n} položek");
              if (typeof val === "object") return JSON.stringify(val).slice(0, 80);
              return String(val);
            };
            const getHistoryChanges = (details: Record<string, unknown>): Array<{ label: string; oldVal: string; newVal: string }> => {
              const out: Array<{ label: string; oldVal: string; newVal: string }> = [];
              const changes = details?.changes as Record<string, { old?: unknown; new?: unknown }> | undefined;
              if (changes && typeof changes === "object") {
                for (const [field, v] of Object.entries(changes)) {
                  if (!v || typeof v !== "object") continue;
                  // Čas změny stavu doplňuje databáze sama a je u záznamu vidět.
                  if (field === "status_changed_at") continue;
                  const label = FIELD_LABELS[field] ?? field;
                  if (field === "discount") {
                    const oldD = v.old as { type?: string; value?: number } | undefined;
                    const newD = v.new as { type?: string; value?: number } | undefined;
                    out.push({
                      label,
                      oldVal: oldD ? formatHistoryVal("discount", oldD) : "—",
                      newVal: newD ? formatHistoryVal("discount", newD) : "—",
                    });
                  } else {
                    out.push({
                      label,
                      oldVal: formatHistoryVal(field, v.old),
                      newVal: formatHistoryVal(field, v.new),
                    });
                  }
                }
              } else if (details?.status_old !== undefined || details?.title_old !== undefined) {
                if (details.status_old !== undefined && details.status_new !== undefined) {
                  out.push({
                    label: tr("Stav"),
                    oldVal: formatHistoryVal("status", details.status_old),
                    newVal: formatHistoryVal("status", details.status_new),
                  });
                }
                if (details.title_old !== undefined && details.title_new !== undefined) {
                  out.push({ label: tr("Zakázka / zařízení"), oldVal: String(details.title_old), newVal: String(details.title_new) });
                }
              }
              return out;
            };
            return (
              <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {entries.map((e) => {
                  const detail = (e.details ?? {}) as Record<string, unknown>;
                  const preprava = e.action === "preprava";
                  // Přeprava a automatická faktura nesou vlastní titulek a popis.
                  const vlastni = preprava || e.action === "automaticka_faktura" || e.action === "sms";
                  const actionLabel = vlastni ? String(detail.titulek ?? tr("Přeprava")) : e.action === "created" ? tr("Vytvořena") : e.action === "updated" ? tr("Upravena") : e.action === "deleted" ? tr("Smazána") : e.action === "restored" ? tr("Obnovena") : e.action === "cancel_reason" ? tr("Důvod storna") : e.action === "warranty_claim_created" ? tr("Založena reklamace") : e.action === "created_from_warranty_claim" ? tr("Vzniklo z reklamace") : e.action;
                  // Doručení a stav ze sledování nemají autora – zapsalo je DPD.
                  const who = e.nickname || (e.action === "sms" && (detail.autor as AutorSms).poslal_jak !== "clovek" && popisAutoraSms(detail.autor as AutorSms, {}, null)) || (e.changed_by ? tr("Kolega bez přezdívky") : preprava ? (String(detail.titulek ?? "").startsWith("DPD") ? tr("DPD") : "—") : tr("Systém"));
                  const changes = e.action === "updated" && e.details ? getHistoryChanges(e.details) : [];
                  const statusChange = changes.find((c) => c.label === tr("Stav"));
                  // Co se upravilo, je vidět hned – bez rozbalování „Detail změn“.
                  const zmenenaPole = [...new Set(changes.map((c) => c.label).filter((l) => l !== tr("Stav")))];
                  const isExpanded = expandedId === e.id;
                  return (
                    <li key={e.id} style={{ padding: "10px 0", borderBottom: "1px solid var(--border)", fontSize: 13 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                        <div>
                          <div style={{ fontWeight: 700 }}>
                            {actionLabel}
                            {statusChange && (
                              <span style={{ fontWeight: 600, color: "var(--muted)", marginLeft: 6 }}>
                                {tr("· Stav: {oldVal} → {newVal}", { oldVal: statusChange.oldVal, newVal: statusChange.newVal })}
                              </span>
                            )}
                          </div>
                          {zmenenaPole.length > 0 && (
                            <div style={{ marginTop: 2 }}>{zmenenaPole.join(", ")}</div>
                          )}
                          {vlastni && detail.popis ? <div style={{ marginTop: 2 }}>{String(detail.popis)}</div> : null}
                          <div style={{ color: "var(--muted)", marginTop: 2 }}>{formatCZ(e.created_at)} · {who}</div>
                          {(e.action === "warranty_claim_created" || e.action === "created_from_warranty_claim") && (e.details as Record<string, unknown>)?.warranty_claim_code != null && (
                            <div style={{ marginTop: 4 }}>{tr("Reklamace {warranty_claim_code}", { warranty_claim_code: String((e.details as Record<string, unknown>).warranty_claim_code) })}</div>
                          )}
                          {e.action === "cancel_reason" && (
                            <div style={{ marginTop: 4 }}>
                              {duvodStorna(String((e.details as Record<string, unknown>)?.duvod ?? ""))}
                              {(e.details as Record<string, unknown>)?.poznamka ? ` – ${String((e.details as Record<string, unknown>).poznamka)}` : ""}
                            </div>
                          )}
                          {e.action === "updated" && changes.length === 0 && (
                            // Starší záznamy vznikly před migrací s plným diffem, takže
                            // co se změnilo, se nikam neuložilo. Bez téhle věty vidí
                            // uživatel jen „Upravena" a nemá jak zjistit proč.
                            <div style={{ color: "var(--muted)", marginTop: 2, fontSize: 12, fontStyle: "italic" }}>
                              {tr("Podrobnosti u tohoto záznamu nejsou – zaznamenávají se až u novějších změn.")}
                            </div>
                          )}
                        </div>
                        {changes.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setExpandedId(isExpanded ? null : e.id)}
                            style={{
                              padding: "4px 8px",
                              border: "1px solid var(--border)",
                              borderRadius: 6,
                              background: "var(--bg)",
                              color: "var(--accent-citelny, var(--accent))",
                              fontSize: 11,
                              fontWeight: 600,
                              cursor: "pointer",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {isExpanded ? tr("Skrýt detail") : tr("Detail změn")}
                          </button>
                        )}
                      </div>
                      {isExpanded && changes.length > 0 && (
                        <div style={{ marginTop: 10, padding: "10px 12px", background: "var(--bg)", borderRadius: 8, border: "1px solid var(--border)" }}>
                          {changes.map((c, i) => (
                            <div key={i} style={{ marginBottom: i < changes.length - 1 ? 8 : 0, fontSize: 12 }}>
                              <div style={{ fontWeight: 600, color: "var(--text)", marginBottom: 2 }}>{c.label}</div>
                              <div style={{ color: "var(--muted)", display: "flex", flexWrap: "wrap", gap: "4px 8px" }}>
                                <span>{c.oldVal}</span>
                                <span style={{ color: "var(--text)" }}>→</span>
                                <span>{c.newVal}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            );
          })()}
        </div>
      </div>
    </div>,
    document.body
  );
}
