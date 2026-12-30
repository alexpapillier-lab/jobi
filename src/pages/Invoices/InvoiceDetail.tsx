import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "../../components/ui";
import { PROVIDER_LABELS, type IntegrationProvider } from "../../lib/integrations";
import { CheckIcon, ChevronDownIcon, DocumentIcon, EditIcon, LinkIcon, MailIcon, TrashIcon, XIcon } from "../../components/icons";
import { OverflowMenu, type OverflowMenuItem } from "../../components/orders/OverflowMenu";
import { formatCurrency } from "../../lib/invoiceMath";
import { zobrazCislo } from "../../lib/invoiceNumbering";
import { zkopirovat } from "../../lib/schranka";
import { pluralZakazky, pocetZakazek } from "../../lib/souhrnnaFaktura";
import { PoslatFakturuSms } from "../../components/orders/PoslatFakturuSms";
import type { StavOdkazuFaktury } from "../../lib/fakturaOdkaz";
import { InvoicePrintMenu } from "./InvoicePrintMenu";
import { KindPill, StatusPill } from "./InvoiceList";
import {
  KIND_LABELS,
  STATUS_LABELS,
  asKind,
  asStatus,
  daysOverdue,
  formatDate,
  formatDateTime,
  pluralDny,
  type Invoice,
  type InvoiceEvent,
  type InvoiceItem,
} from "./types";

/**
 * Detail faktury – boční panel. Hlavička nese číslo, stav, odběratele
 * a částku; akce mají hierarchii: jedna hlavní podle stavu, Tisk, E-mail,
 * a méně časté věci v nabídce „⋯“.
 *
 * Portál do body: <main> má transform kvůli plynulému posouvání, což z něj
 * dělá vztažný rámec pro position: fixed – panel by jinak ležel uvnitř jeho
 * vrstvy a spodní navigace by se přes něj vykreslila.
 */
export function InvoiceDetail({
  invoice: inv,
  jenCteni = false,
  smsEnabled = false,
  odkaz = null,
  onOdkazOdeslan,
  onZrusitOdkaz,
  items,
  stavNacteni = "hotovo",
  events,
  navigace,
  onClose,
  onEdit,
  onPrint,
  onExport,
  onPreview,
  onSend,
  onIssue,
  onMarkPaid,
  onDuplicate,
  onVratitUhradu,
  onCancelInvoice,
  onDelete,
  onOpenTicket,
  related = [],
  onOpenRelated,
  onVystavitDobropis,
  onVyuctovatZalohu,
  exportProviders = [],
  onExportTo,
  exporting = false,
  souhrnZakazky = [],
  onOpenZakazka,
}: {
  invoice: Invoice;
  items: InvoiceItem[];
  /** Položky a historie se teprve čtou, nebo se je nepodařilo přečíst. */
  stavNacteni?: "nacita" | "chyba" | "hotovo";
  events: InvoiceEvent[];
  /** Nový vzhled: pořadí v seznamu a šipky na sousední doklad. Bez ní se lišta neukáže. */
  navigace?: { pozice: number; celkem: number; onPredchozi?: () => void; onDalsi?: () => void };
  onClose: () => void;
  onEdit: () => void;
  onPrint: () => void;
  onExport: () => void;
  onPreview: () => void;
  onSend: () => void;
  /** Člen bez práva fakturovat: jen čtení, tisk a export. */
  jenCteni?: boolean;
  /** Servis má SMS: u vystaveného dokladu se nabídne odkaz v SMS. */
  smsEnabled?: boolean;
  /** Platné odkazy, které už zákazník dostal. */
  odkaz?: StavOdkazuFaktury | null;
  onOdkazOdeslan?: () => void;
  onZrusitOdkaz?: () => void;
  onIssue: () => void;
  onMarkPaid: () => void;
  onDuplicate: () => void;
  /** Vrácení omylem zaznamenané úhrady (jen u zaplaceného dokladu). */
  onVratitUhradu?: () => void;
  onCancelInvoice: () => void;
  onDelete: () => void;
  onOpenTicket?: () => void;
  /** Související doklady: původní faktura / záloha a doklady z tohoto odvozené. */
  related?: Invoice[];
  onOpenRelated?: (inv: Invoice) => void;
  /** Dobropis k vystavené či zaplacené faktuře. */
  onVystavitDobropis?: () => void;
  /** Vyúčtovací faktura k zaplacené záloze. */
  onVyuctovatZalohu?: () => void;
  /** Zapnutá propojení (iDoklad…) – tlačítko „Odeslat do …“. */
  exportProviders?: IntegrationProvider[];
  onExportTo?: (provider: IntegrationProvider) => void;
  exporting?: boolean;
  /** Souhrnná faktura: zakázky, které kryje (z invoice_tickets). */
  souhrnZakazky?: { id: string; code: string | null; castka: number | null }[];
  onOpenZakazka?: (ticketId: string) => void;
}) {
  const status = asStatus(inv.status);
  const kind = asKind(inv);
  const isDraft = status === "draft";
  const awaitingPayment = status === "issued" || status === "sent" || status === "overdue";
  const overdueDays = status === "overdue" ? daysOverdue(inv.due_date) : 0;
  // Zálohu lze vyúčtovat jednou; stornované vyúčtování cestu znovu otevře.
  const maVyuctovani = related.some((r) => r.related_invoice_id === inv.id && asKind(r) === "invoice" && r.status !== "cancelled");

  const menuItems: OverflowMenuItem[] = [];
  if (isDraft && !jenCteni) menuItems.push({ label: "Upravit", icon: <EditIcon size={15} />, onSelect: onEdit });
  // Dobropis bez vazby na fakturu nedává smysl – ten se neduplikuje.
  // Souhrnná faktura se neduplikuje: kopie by nesla tytéž zakázky bez vazby a šly by vyfakturovat dvakrát.
  const souhrnna = souhrnZakazky.length > 0;
  if (kind !== "credit_note" && !souhrnna && !jenCteni) menuItems.push({ label: "Duplikovat", onSelect: onDuplicate });
  if (kind === "invoice" && (awaitingPayment || status === "paid") && onVystavitDobropis && !jenCteni) {
    menuItems.push({ label: "Vystavit dobropis", onSelect: onVystavitDobropis });
  }
  if (onOpenTicket) menuItems.push({ label: "Přejít na zakázku", icon: <LinkIcon size={15} />, onSelect: onOpenTicket });
  if (status === "paid" && onVratitUhradu && !jenCteni) {
    menuItems.push({ label: "Vrátit úhradu", dividerBefore: true, title: "Omylem zaznamenaná úhrada – doklad se vrátí k úhradě", onSelect: onVratitUhradu });
  }
  // Koncept nikdy nebyl vystaven – ten se maže, ne stornuje. Faktura, která už
  // odešla zákazníkovi, se neopravuje stornem, ale dobropisem (hlídá i databáze).
  const odeslana = kind === "invoice" && (!!inv.sent_at || status === "sent");
  if (!isDraft && status !== "cancelled" && status !== "paid" && !odeslana && !jenCteni) {
    menuItems.push({ label: "Stornovat", danger: true, dividerBefore: true, onSelect: onCancelInvoice });
  }
  if (isDraft && !jenCteni) {
    menuItems.push({ label: "Smazat koncept", icon: <TrashIcon size={15} />, danger: true, onSelect: onDelete });
  }

  return createPortal(
    <div style={{ position: "fixed", inset: 0, display: "flex", zIndex: 9990 }}>
      <div style={{ flex: 1, background: "rgba(0,0,0,0.4)" }} onClick={onClose} />
      <div
        role="dialog"
        aria-label={`${KIND_LABELS[kind]} ${zobrazCislo(inv.number)}`}
        className="fa-detail"
        style={{
          width: 520,
          background: "var(--panel)",
          borderLeft: "1px solid var(--border)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {/* Hlavička */}
        <div style={{ padding: "var(--space-5) var(--space-6) var(--space-4)", borderBottom: "1px solid var(--border)", flexShrink: 0 }}>
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "var(--space-3)", marginBottom: "var(--space-2)" }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" }}>
                <h2 style={{ margin: 0, fontSize: "var(--text-xl)", fontWeight: 800, color: "var(--text)" }}>{zobrazCislo(inv.number)}</h2>
                {kind !== "invoice" && <KindPill kind={kind} />}
                <StatusPill status={status} />
              </div>
              <div style={{ marginTop: 4, fontSize: "var(--text-base)", color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {inv.customer_name || "Bez odběratele"}
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
              {navigace && (
                <>
                  {navigace.pozice > 0 && <span className="zaz-panel__poradi" style={{ marginRight: 4 }}>{navigace.pozice} z {navigace.celkem}</span>}
                  <button type="button" className="zaz-panel__tl" aria-label="Předchozí doklad" title="Předchozí doklad" disabled={!navigace.onPredchozi} onClick={navigace.onPredchozi}>
                    <ChevronDownIcon size={16} />
                  </button>
                  <button type="button" className="zaz-panel__tl zaz-panel__tl--dalsi" aria-label="Další doklad" title="Další doklad" disabled={!navigace.onDalsi} onClick={navigace.onDalsi}>
                    <ChevronDownIcon size={16} />
                  </button>
                </>
              )}
              <Button variant="ghost" iconOnly aria-label="Zavřít" title="Zavřít" icon={<XIcon size={16} />} onClick={onClose} />
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "var(--space-3)", flexWrap: "wrap" }}>
            <div style={{ fontSize: "var(--text-2xl)", fontWeight: 800, color: "var(--text)", fontVariantNumeric: "tabular-nums", textDecoration: status === "cancelled" ? "line-through" : undefined }}>
              {formatCurrency(inv.total, inv.currency)}
            </div>
            <div style={{ fontSize: "var(--text-sm)", color: overdueDays > 0 ? "var(--danger-text)" : "var(--muted)", textAlign: "right" }}>
              {status === "paid"
                ? `Zaplaceno ${formatDate(inv.paid_at) || ""}`.trim()
                : `Splatnost ${formatDate(inv.due_date)}`}
            </div>
          </div>

          {!isDraft && status !== "cancelled" && <Prubeh invoice={inv} events={events} />}

          {overdueDays > 0 && (
            <div
              role="status"
              data-testid="faktura-po-splatnosti"
              style={{ marginTop: "var(--space-3)", padding: "var(--space-2) var(--space-3)", borderRadius: "var(--radius-sm)", background: "var(--danger-soft)", color: "var(--text)", fontSize: "var(--text-sm)", lineHeight: 1.45 }}
            >
              <strong style={{ color: "var(--danger-text)" }}>{pluralDny(overdueDays)} po splatnosti.</strong>{" "}
              {posledniOdeslani(events)
                ? `Faktura odešla ${posledniOdeslani(events)}. Pošlete ji znovu, nebo se zákazníkovi ozvěte.`
                : "Faktura zatím nebyla odeslána e-mailem. Pošlete ji zákazníkovi, nebo se mu ozvěte."}{" "}
              Když už zaplatil, zaznamenejte úhradu s datem, kdy platba přišla.
            </div>
          )}

          {/* Akce */}
          <div data-tour="invoices-detail-akce" style={{ display: "flex", gap: "var(--space-2)", marginTop: "var(--space-4)", flexWrap: "wrap", alignItems: "center" }}>
            {isDraft && !jenCteni && (
              <Button variant="primary" icon={<CheckIcon size={16} />} onClick={onIssue}>
                Vystavit
              </Button>
            )}
            {awaitingPayment && !jenCteni && (
              <Button variant="primary" icon={<CheckIcon size={16} />} onClick={onMarkPaid}>
                Označit zaplacenou
              </Button>
            )}
            {kind === "proforma" && status === "paid" && !maVyuctovani && onVyuctovatZalohu && !jenCteni && (
              <Button variant="primary" icon={<DocumentIcon size={16} />} onClick={onVyuctovatZalohu} title="Vytvoří koncept faktury se stejnými položkami a odečtem uhrazené zálohy">
                Vyúčtovat zálohu
              </Button>
            )}
            <InvoicePrintMenu onPrint={onPrint} onExport={onExport} onPreview={onPreview} />
            <Button variant="soft" icon={<MailIcon size={16} />} onClick={onSend} title={isDraft ? "Koncept lze odeslat až po vystavení" : undefined} disabled={isDraft}>
              {inv.sent_at || posledniOdeslani(events) ? "Odeslat znovu" : "Odeslat e-mailem"}
            </Button>
            {smsEnabled && !isDraft && status !== "cancelled" && <PoslatFakturuSms invoiceId={inv.id} popisek="Poslat odkaz v SMS" onOdeslano={onOdkazOdeslan} />}
            {inv.external_provider ? (
              <a
                href={inv.external_url ?? undefined}
                target="_blank"
                rel="noopener"
                title={inv.exported_at ? `Odesláno ${formatDate(inv.exported_at)}` : undefined}
                style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 10px", borderRadius: 8, background: "var(--accent-soft)", color: "var(--accent-citelny, var(--accent))", fontSize: "var(--text-sm)", fontWeight: 600, textDecoration: "none", pointerEvents: inv.external_url ? "auto" : "none" }}
              >
                <CheckIcon size={14} />
                {PROVIDER_LABELS[inv.external_provider as IntegrationProvider] ?? inv.external_provider}
                {inv.external_number ? ` č. ${inv.external_number}` : ""}
              </a>
            ) : kind !== "invoice" ? null : (
              // Do účetnictví se posílají jen běžné faktury; zálohy a dobropisy mají jiné číselné řady a účtování.
              exportProviders.map((p) => (
                <Button
                  key={p}
                  variant="soft"
                  onClick={() => onExportTo?.(p)}
                  disabled={isDraft || exporting}
                  title={isDraft ? "Koncept lze odeslat až po vystavení" : `Vytvoří fakturu v ${PROVIDER_LABELS[p]} včetně odběratele a položek`}
                >
                  {exporting ? "Odesílám…" : `Odeslat do ${PROVIDER_LABELS[p]}`}
                </Button>
              ))
            )}
            {menuItems.length > 0 && <OverflowMenu items={menuItems} />}
          </div>
        </div>

        {/* Obsah */}
        <div style={{ flex: 1, overflow: "auto", padding: "var(--space-4) var(--space-6)" }}>
          {awaitingPayment && kind !== "credit_note" && (
            <DetailSection title="Platba">
              <div data-testid="faktura-platba" style={{ background: "var(--panel-2)", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", padding: "var(--space-2) var(--space-3)" }}>
                <DetailRow label="Částka" value={formatCurrency(inv.total, inv.currency)} />
                <DetailRow label="Účet" value={inv.supplier_bank_account || inv.supplier_iban} />
                {inv.variable_symbol && (
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--space-3)", fontSize: "var(--text-base)", padding: "3px 0" }}>
                    <span style={{ color: "var(--muted)" }}>Variabilní symbol</span>
                    <KopirovatHodnotu hodnota={inv.variable_symbol} />
                  </div>
                )}
                <DetailRow label="Splatnost" value={formatDate(inv.due_date)} />
              </div>
            </DetailSection>
          )}

          {!!odkaz?.platnych && (
            <DetailSection title="Odkaz pro zákazníka">
              <div data-testid="faktura-odkaz" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--space-3)", fontSize: "var(--text-sm)", color: "var(--text)" }}>
                <span>
                  {odkaz.otevrenoAt ? `Naposledy otevřený ${formatDateTime(odkaz.otevrenoAt)}` : "Zákazník ho zatím neotevřel"}
                  <span style={{ display: "block", color: "var(--muted)" }}>Platí do {formatDate(odkaz.platiDo)}</span>
                </span>
                {onZrusitOdkaz && <Button variant="ghost" onClick={onZrusitOdkaz}>Zrušit odkaz</Button>}
              </div>
            </DetailSection>
          )}

          <DetailSection title="Odběratel">
            <DetailRow label="Název" value={inv.customer_name} />
            <DetailRow label="IČO" value={inv.customer_ico} />
            <DetailRow label="DIČ" value={inv.customer_dic} />
            <DetailRow label="Adresa" value={inv.customer_address} />
            <DetailRow label="E-mail" value={inv.customer_email} />
            <DetailRow label="Telefon" value={inv.customer_phone} />
          </DetailSection>

          <DetailSection title="Údaje dokladu">
            <DetailRow label="Datum vystavení" value={formatDate(inv.issue_date)} />
            <DetailRow label="Datum splatnosti" value={formatDate(inv.due_date)} />
            <DetailRow label="DUZP" value={formatDate(inv.taxable_date)} />
            <DetailRow label="Variabilní symbol" value={inv.variable_symbol} />
            <DetailRow label="Měna" value={inv.currency} />
            {inv.zdroj === "auto" && <DetailRow label="Vznikla" value={inv.ticket_id ? "automaticky při změně stavu zakázky" : "automaticky – souhrnná faktura za měsíc"} />}
            {inv.zdroj === "api" && (
              <DetailRow label="Vznikla" value={inv.api_external_id ? `přes API · ${inv.api_external_id}` : "přes API"} />
            )}
          </DetailSection>

          {related.length > 0 && (
            <DetailSection title="Související doklady">
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
                {related.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => onOpenRelated?.(r)}
                    style={{ display: "flex", justifyContent: "space-between", gap: "var(--space-3)", alignItems: "center", padding: "6px 8px", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", background: "var(--panel-2)", color: "var(--text)", cursor: "pointer", textAlign: "left", fontFamily: "inherit", fontSize: "var(--text-sm)" }}
                  >
                    <span style={{ minWidth: 0 }}>
                      <span style={{ fontWeight: 700 }}>{KIND_LABELS[asKind(r)]} {zobrazCislo(r.number)}</span>
                      <span style={{ color: "var(--muted)" }}> · {popisVazby(inv, r)}</span>
                    </span>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-2)", flexShrink: 0 }}>
                      <span style={{ fontVariantNumeric: "tabular-nums", fontWeight: 600 }}>{formatCurrency(r.total, r.currency)}</span>
                      <StatusPill status={r.status} />
                    </span>
                  </button>
                ))}
              </div>
            </DetailSection>
          )}

          {souhrnna && (
            <DetailSection title={`Souhrnná faktura · ${pocetZakazek(souhrnZakazky.length)}`}>
              {status === "cancelled" && (
                <p style={{ margin: "0 0 var(--space-2)", fontSize: "var(--text-sm)", color: "var(--muted)" }}>Doklad je stornovaný – zakázky jdou vyfakturovat znovu.</p>
              )}
              <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-1)" }}>
                {souhrnZakazky.map((z) => (
                  <button
                    key={z.id}
                    type="button"
                    onClick={onOpenZakazka ? () => onOpenZakazka(z.id) : undefined}
                    disabled={!onOpenZakazka}
                    title={z.castka != null ? formatCurrency(z.castka, inv.currency) : undefined}
                    style={{ padding: "3px 8px", border: "1px solid var(--border)", borderRadius: "var(--radius-pill)", background: "var(--panel-2)", color: "var(--text)", cursor: onOpenZakazka ? "pointer" : "default", fontFamily: "inherit", fontSize: "var(--text-sm)", fontWeight: 600 }}
                  >
                    {z.code || "bez čísla"}
                  </button>
                ))}
              </div>
            </DetailSection>
          )}

          <DetailSection title="Položky">
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--text-sm)" }}>
                <thead>
                  <tr style={{ borderBottom: "2px solid var(--border)" }}>
                    <th style={{ ...thStyle, textAlign: "left", paddingLeft: 0 }}>Položka</th>
                    <th style={thStyle}>Množství</th>
                    <th style={thStyle}>Cena / jedn.</th>
                    <th style={thStyle}>DPH</th>
                    <th style={{ ...thStyle, paddingRight: 0 }}>Celkem</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it) => (
                    <tr key={it.id} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "6px 4px 6px 0", color: "var(--text)" }}>{it.name}</td>
                      <td style={numCell}>
                        {new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 3 }).format(it.qty)} {it.unit}
                      </td>
                      <td style={numCell}>{formatCurrency(it.unit_price, inv.currency)}</td>
                      <td style={{ ...numCell, color: "var(--muted)" }}>{it.vat_rate} %</td>
                      <td style={{ ...numCell, paddingRight: 0, fontWeight: 600 }}>{formatCurrency(it.line_total, inv.currency)}</td>
                    </tr>
                  ))}
                  {items.length === 0 && (
                    <tr>
                      <td colSpan={5} style={{ padding: "var(--space-2) 0", color: "var(--muted)" }}>
                        {stavNacteni === "nacita" ? "Načítám…" : stavNacteni === "chyba" ? "Položky se nepodařilo načíst." : "Faktura nemá žádné položky."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </DetailSection>

          <DetailSection title="Souhrn">
            <DetailRow label="Základ" value={formatCurrency(inv.subtotal, inv.currency)} />
            <DetailRow label="DPH" value={formatCurrency(inv.vat_amount, inv.currency)} />
            {inv.rounding !== 0 && <DetailRow label="Zaokrouhlení" value={formatCurrency(inv.rounding, inv.currency)} />}
            <div style={{ borderTop: "2px solid var(--border)", marginTop: 6, paddingTop: 6, display: "flex", justifyContent: "space-between" }}>
              <span style={{ fontWeight: 800, color: "var(--text)", fontSize: "var(--text-base)" }}>Celkem</span>
              <span style={{ fontWeight: 800, fontSize: "var(--text-lg)", color: "var(--text)", fontVariantNumeric: "tabular-nums" }}>{formatCurrency(inv.total, inv.currency)}</span>
            </div>
          </DetailSection>

          {inv.notes && (
            <DetailSection title="Poznámky">
              <p style={{ margin: 0, fontSize: "var(--text-base)", color: "var(--text)", whiteSpace: "pre-wrap" }}>{inv.notes}</p>
            </DetailSection>
          )}
          {inv.internal_note && (
            <DetailSection title="Interní poznámka">
              <p style={{ margin: 0, fontSize: "var(--text-base)", color: "var(--muted)", whiteSpace: "pre-wrap" }}>{inv.internal_note}</p>
            </DetailSection>
          )}

          <DetailSection title="Historie">
            {events.length === 0 ? (
              <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--muted)" }}>{stavNacteni === "nacita" ? "Načítám…" : stavNacteni === "chyba" ? "Historii se nepodařilo načíst." : "Žádné události."}</p>
            ) : (
              <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column" }}>
                {events.map((ev, i) => (
                  <li key={ev.id} style={{ display: "flex", gap: "var(--space-3)", position: "relative", paddingBottom: i === events.length - 1 ? 0 : "var(--space-3)" }}>
                    <span style={{ display: "flex", flexDirection: "column", alignItems: "center", flex: "0 0 auto", width: 10 }}>
                      <span aria-hidden="true" style={{ width: 8, height: 8, marginTop: 5, borderRadius: "50%", background: "var(--accent)", flexShrink: 0 }} />
                      {i < events.length - 1 && <span aria-hidden="true" style={{ flex: 1, width: 1, background: "var(--border)", marginTop: 4 }} />}
                    </span>
                    <span style={{ minWidth: 0, fontSize: "var(--text-sm)" }}>
                      <span style={{ display: "block", color: "var(--text)", fontWeight: 600 }}>{describeEvent(ev)}</span>
                      <span style={{ display: "block", color: "var(--muted)", fontVariantNumeric: "tabular-nums" }}>{formatDateTime(ev.created_at)}</span>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </DetailSection>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ─── Průběh dokladu ──────────────────────────────────────────

/** Kdy a kam doklad naposledy odešel e-mailem („17. 11. 2026 na jana@…“). */
function posledniOdeslani(events: InvoiceEvent[]): string | null {
  const ev = events.find((e) => e.type === "sent");
  if (!ev) return null;
  const p = (ev.payload && typeof ev.payload === "object" && !Array.isArray(ev.payload) ? ev.payload : {}) as Record<string, unknown>;
  return `${formatDate(ev.created_at)}${typeof p.recipient === "string" ? ` na ${p.recipient}` : ""}`;
}

/**
 * Čtyři kroky dokladu: vystaveno → odesláno → splatnost → zaplaceno.
 * Na první pohled je vidět, kde doklad je a co ještě chybí.
 */
function Prubeh({ invoice: inv, events }: { invoice: Invoice; events: InvoiceEvent[] }) {
  const status = asStatus(inv.status);
  const odeslano = inv.sent_at ?? events.find((e) => e.type === "sent" || e.type === "link_sent")?.created_at ?? null;
  const zaplaceno = status === "paid";
  const poSplatnosti = status === "overdue";
  const kroky: { label: string; hotovo: boolean; chyba?: boolean }[] = [
    { label: `Vystaveno ${formatDate(inv.issue_date)}`, hotovo: true },
    { label: odeslano ? `Odesláno ${formatDate(odeslano)}` : "Neodesláno", hotovo: !!odeslano },
    { label: `Splatnost ${formatDate(inv.due_date)}`, hotovo: zaplaceno, chyba: poSplatnosti },
    { label: zaplaceno ? `Zaplaceno ${formatDate(inv.paid_at)}` : "Zaplaceno", hotovo: zaplaceno },
  ];
  return (
    <ol data-testid="faktura-prubeh" aria-label="Průběh dokladu" style={{ listStyle: "none", display: "flex", margin: "var(--space-3) 0 0", padding: 0, gap: 4 }}>
      {kroky.map((k) => (
        <li
          key={k.label}
          style={{
            flex: 1,
            minWidth: 0,
            paddingTop: 6,
            borderTop: `3px solid ${k.chyba ? "var(--danger)" : k.hotovo ? "var(--accent)" : "var(--border)"}`,
            fontSize: "var(--text-xs)",
            fontWeight: 600,
            color: k.chyba ? "var(--danger-text)" : k.hotovo ? "var(--text)" : "var(--muted)",
            textAlign: "center",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {k.label}
        </li>
      ))}
    </ol>
  );
}

/** Hodnota s tlačítkem Kopírovat (variabilní symbol do bankovnictví). */
function KopirovatHodnotu({ hodnota }: { hodnota: string }) {
  const [zkopirovano, setZkopirovano] = useState(false);
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-2)" }}>
      <span style={{ fontWeight: 700, color: "var(--text)", fontVariantNumeric: "tabular-nums" }}>{hodnota}</span>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          void zkopirovat(hodnota).then((ok) => {
            if (!ok) return;
            setZkopirovano(true);
            window.setTimeout(() => setZkopirovano(false), 1500);
          });
        }}
      >
        {zkopirovano ? "Zkopírováno" : "Kopírovat"}
      </Button>
    </span>
  );
}

// ─── Popis události ──────────────────────────────────────────

function describeEvent(ev: InvoiceEvent): string {
  const p = (ev.payload && typeof ev.payload === "object" && !Array.isArray(ev.payload) ? ev.payload : {}) as Record<string, unknown>;
  switch (ev.type) {
    case "created":
      if (typeof p.credit_note_for_number === "string") return `Vytvořeno jako dobropis k faktuře ${p.credit_note_for_number}`;
      if (typeof p.settles_proforma_number === "string") return `Vytvořeno vyúčtováním zálohy ${p.settles_proforma_number}`;
      if (p.souhrnna) return typeof p.zakazek === "number" ? `Vytvořeno jako souhrnná faktura za ${pluralZakazky(p.zakazek)}` : "Vytvořeno jako souhrnná faktura";
      if (p.zdroj === "auto" && typeof p.souhrn === "string") return `Připraveno automaticky jako souhrnná faktura za ${p.souhrn}${typeof p.zakazek === "number" ? ` (${pluralZakazky(p.zakazek)})` : ""}`;
      if (p.zdroj === "auto") return typeof p.zakazka === "string" ? `Vytvořeno automaticky při změně stavu zakázky ${p.zakazka}` : "Vytvořeno automaticky";
      return p.duplicated_from ? "Vytvořeno duplikací" : "Vytvořeno";
    case "updated":
      return "Upraveno";
    case "status_changed": {
      const to = typeof p.to === "string" ? STATUS_LABELS[asStatus(p.to)] : null;
      if (p.to === "paid" && typeof p.pokladna === "string") return `Zaplaceno v Pokladně „${p.pokladna}“`;
      if (p.to === "paid" && typeof p.paid_at === "string") return `Zaplaceno (úhrada ze dne ${formatDate(p.paid_at)})`;
      return to ? `Stav změněn na ${to.toLowerCase()}` : "Stav změněn";
    }
    case "sent":
      return typeof p.recipient === "string" ? `Odesláno na ${p.recipient}` : "Odesláno e-mailem";
    case "link_sent":
      return typeof p.konec_cisla === "string" ? `Odkaz odeslán v SMS na číslo končící ${p.konec_cisla}` : "Odkaz odeslán v SMS";
    case "link_revoked":
      return "Odkaz pro zákazníka zrušen";
    case "payment_reverted": {
      const kdy = typeof p.paid_at === "string" ? ` (zapsaná na ${formatDate(p.paid_at)})` : "";
      return `Úhrada vrácena${kdy}${typeof p.kdo === "string" && p.kdo ? ` · ${p.kdo}` : ""}`;
    }
    case "deleted":
      return "Smazáno";
    default:
      return ev.type;
  }
}

/** Jak související doklad k tomuto patří – z pohledu otevřeného dokladu. */
function popisVazby(inv: Invoice, r: Invoice): string {
  if (r.id === inv.related_invoice_id) return asKind(inv) === "credit_note" ? "původní faktura" : "uhrazená záloha";
  return asKind(r) === "credit_note" ? "dobropis k tomuto dokladu" : "vyúčtování této zálohy";
}

// ─── Drobné části ────────────────────────────────────────────

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div style={{ marginBottom: "var(--space-5)" }}>
      <div style={{ fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: "var(--space-2)" }}>{title}</div>
      {children}
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: "var(--space-3)", fontSize: "var(--text-base)", padding: "3px 0" }}>
      <span style={{ color: "var(--muted)", flexShrink: 0 }}>{label}</span>
      <span style={{ color: "var(--text)", fontWeight: 500, textAlign: "right", minWidth: 0, overflowWrap: "anywhere" }}>{value}</span>
    </div>
  );
}

const thStyle = {
  textAlign: "right" as const,
  padding: "6px 4px",
  color: "var(--muted)",
  fontWeight: 600,
  fontSize: "var(--text-xs)",
  whiteSpace: "nowrap" as const,
};

const numCell = {
  textAlign: "right" as const,
  padding: "6px 4px",
  color: "var(--text)",
  fontVariantNumeric: "tabular-nums" as const,
  whiteSpace: "nowrap" as const,
};
