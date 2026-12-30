/**
 * Hlavička detailu zakázky / reklamace: číslo, stav (pilulka = přepínač),
 * kolegové v detailu, pobočka, zákazník a telefon, tlačítka (Upravit / Uložit,
 * tisk, SMS, faktura, další akce) a zavření.
 * Vyneseno z Orders.tsx beze změny obsahu.
 */
import { PoslatFakturuSms } from "../../components/orders/PoslatFakturuSms";
import { ZamekFirmyStitek } from "./ZamekFirmyStitek";
import type React from "react";
import { VyberFirmy } from "../../components/orders/VyberFirmy";
import { platceDokladu, type Firma } from "../../lib/firmy";
import { Button } from "../../components/ui";
import { StatusPicker, PrintMenu, OverflowMenu } from "../../components/orders";
import { CopyButton } from "../../components/CopyButton";
import { PresenceAvatars } from "../../components/PresenceAvatars";
import { ChatIcon, CheckIcon, ChevronDownIcon, CoinsIcon, DeviceIcon, DocumentIcon, EditIcon, HistoryIcon, InboxIcon, LinkIcon, PhoneIcon, PinIcon, SaveIcon, SearchIcon, TrashIcon } from "../../components/icons";
import { formatCZ } from "../../components/tickets";
import { TicketDniVeStavu } from "../../components/tickets/fields";
import { dniVeStavu, type NastaveniDniVeStavu } from "../../lib/dniVeStavu";
import { showToast } from "../../components/Toast";
import { sazbaProNovouPolozku, type ServiceVat } from "../../hooks/useServiceVat";
import type { StatusMeta } from "../../state/StatusesStore";
import type { TicketViewer } from "../../lib/presence";
import { casHodiny, popisKolegu, type PritomnostVDetailu } from "../../lib/editaceZamek";
import type { Branch } from "../../lib/branches";
import type { WarrantyClaimRow } from "./hooks/useWarrantyClaims";
import type { OrdersProps, TicketEx } from "./typy";
import { formatPhoneNumber } from "./formatovani";
import { META_PREVEDENO, STAV_PREVEDENO } from "../../lib/reklamacePrijem";
import {
  type DocMode,
  exportTicketToPDF,
  printTicket,
  exportDiagnosticProtocolToPDF,
  printDiagnosticProtocol,
  printZapujcku,
  exportZapujckuToPDF,
  exportWarrantyToPDF,
  printWarranty,
} from "./tiskZakazky";
import { opravyZJsonu, polozkyFakturyZeZakazky } from "../../lib/souhrnnaFaktura";
import type { AutoFakturaDetailu } from "./hooks/useAutomatickaFaktura";
import { AutoFakturaUpozorneni } from "./AutoFakturaUpozorneni";
import type { NastaveniPokladny } from "../../lib/pokladna";
import { ZaplatitZakazku } from "./ZaplatitZakazku";
import { tr } from "../../i18n/preklad";

type Props = {
  isNarrow: boolean;
  activeServiceId: string | null;
  /** Pokladna zapnutá a povolená členovi → v hlavičce je tlačítko „Zaplatit“. */
  pokladna?: NastaveniPokladny | null;
  dopisCenu: (ticketId: string) => Promise<void>;
  detailedClaim: WarrantyClaimRow | undefined;
  /** Otevřená zakázka tak, jak ji zná seznam – číslo umí i bez dotažení. */
  otevrenaZeSeznamu: TicketEx | undefined;
  detailedTicket: TicketEx | undefined;
  isEditing: boolean;
  isEditingClaim: boolean;
  statuses: StatusMeta[];
  getByKey: (key: string) => StatusMeta | undefined;
  isFinal: (key: string) => boolean;
  normalizeStatus: (key: string) => string | null;
  statusById: Record<string, string>;
  statusActionsMap: Record<string, string[]>;
  setTicketStatus: (ticketId: string, next: string) => Promise<void>;
  setClaimStatus: (claimId: string, next: string) => Promise<void>;
  /** Nastavení → Průběh zakázky → Dlouho ve stavu: štítek „V tomto stavu N dní“ vedle stavu. */
  nastaveniDniVeStavu?: NastaveniDniVeStavu;
  ticketViewers: TicketViewer[];
  /** Kdo další má tenhle detail otevřený / upravuje (useEditaceZakazky). */
  kolegoveVDetailu: PritomnostVDetailu[];
  hasBranches: boolean;
  branchById: (id: string | null | undefined) => Branch | null;
  setMoveBranchOpen: React.Dispatch<React.SetStateAction<boolean>>;
  /** Další firmy servisu; prázdné = výběr firmy se neukáže. */
  firmy: Firma[];
  nazevHlavniFirmy: string;
  onZmenaFirmy: (druh: "zakazka" | "reklamace", id: string, firmaId: string | null) => void;
  /** Servis má zapnutá pravidla přiřazení firmy – zakázka nabídne „Podle pravidel“. */
  pravidlaFiremZapnuta?: boolean;
  onFirmaPodlePravidel?: (ticketId: string) => void;
  onOpenCustomer?: (customerId: string) => void;
  saveClaimChanges: () => Promise<boolean>;
  setIsEditingClaim: React.Dispatch<React.SetStateAction<boolean>>;
  setEditedClaim: React.Dispatch<React.SetStateAction<Partial<WarrantyClaimRow>>>;
  startEditingClaim: () => void;
  canPrintExport: boolean;
  runClaimDocument: (action: DocMode, docType?: "prijemka_reklamace" | "vydejka_reklamace") => Promise<void>;
  /** Diagnostický protokol reklamace (tiskne diagnostiku napojené zakázky). */
  tiskDiagnostikyReklamace: (action: DocMode) => Promise<void>;
  setDetailId: React.Dispatch<React.SetStateAction<string | null>>;
  setDetailClaimId: React.Dispatch<React.SetStateAction<string | null>>;
  setClaimHistoryModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setDeleteClaimId: React.Dispatch<React.SetStateAction<string | null>>;
  setDeleteClaimDialogOpen: React.Dispatch<React.SetStateAction<boolean>>;
  saveTicketChanges: () => Promise<boolean>;
  setIsEditing: React.Dispatch<React.SetStateAction<boolean>>;
  setEditedTicket: React.Dispatch<React.SetStateAction<Partial<TicketEx>>>;
  startEditing: () => void;
  smsAvailable: boolean;
  smsPanelOpen: boolean;
  setSmsPanelOpen: React.Dispatch<React.SetStateAction<boolean>>;
  smsUnreadCount: number;
  onCreateInvoice?: OrdersProps["onCreateInvoice"];
  onOpenInvoice?: OrdersProps["onOpenInvoice"];
  invoiceIdByTicketId: Record<string, string>;
  /** Výsledek automatické faktury u otevřené zakázky (koncept ke kontrole, chyba). */
  autoFaktura?: AutoFakturaDetailu | null;
  onAutoFakturuZnovu?: (ticketId: string) => Promise<void>;
  dph: ServiceVat;
  setTicketHistoryModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  /** Otevře okno Nová reklamace předvyplněné touto zakázkou. */
  onNovaReklamaceZeZakazky: (ticket: TicketEx) => void;
  /** „Není to reklamace → založit zakázku“; bez propu (bez práva, uzavřená, převedená) se tlačítko neukáže. */
  onPrevestNaZakazku?: () => void;
  chatZapnuty: boolean;
  setDeleteTicketId: React.Dispatch<React.SetStateAction<string | null>>;
  setDeleteDialogOpen: React.Dispatch<React.SetStateAction<boolean>>;
  handleCloseDetail: () => Promise<void>;
  /** Nový vzhled: pořadí v seznamu a přechod na sousední zakázku bez zavírání okna. */
  navigace?: { pozice: number; celkem: number; onPredchozi?: () => void; onDalsi?: () => void };
};

export function DetailHlavicka({
  isNarrow,
  activeServiceId,
  pokladna = null,
  dopisCenu,
  detailedClaim,
  otevrenaZeSeznamu,
  detailedTicket,
  isEditing,
  isEditingClaim,
  statuses,
  getByKey,
  isFinal,
  normalizeStatus,
  statusById,
  statusActionsMap,
  setTicketStatus,
  setClaimStatus,
  nastaveniDniVeStavu,
  ticketViewers,
  kolegoveVDetailu,
  hasBranches,
  branchById,
  setMoveBranchOpen,
  firmy,
  nazevHlavniFirmy,
  onZmenaFirmy,
  pravidlaFiremZapnuta = false,
  onFirmaPodlePravidel,
  onOpenCustomer,
  saveClaimChanges,
  setIsEditingClaim,
  setEditedClaim,
  startEditingClaim,
  canPrintExport,
  runClaimDocument,
  tiskDiagnostikyReklamace,
  setDetailId,
  setDetailClaimId,
  setClaimHistoryModalOpen,
  setDeleteClaimId,
  setDeleteClaimDialogOpen,
  saveTicketChanges,
  setIsEditing,
  setEditedTicket,
  startEditing,
  smsAvailable,
  smsPanelOpen,
  setSmsPanelOpen,
  smsUnreadCount,
  onCreateInvoice,
  onOpenInvoice,
  invoiceIdByTicketId,
  autoFaktura,
  onAutoFakturuZnovu,
  dph,
  setTicketHistoryModalOpen,
  onNovaReklamaceZeZakazky,
  onPrevestNaZakazku,
  chatZapnuty,
  setDeleteTicketId,
  setDeleteDialogOpen,
  handleCloseDetail,
  navigace,
}: Props) {
  /* Ukázková zakázka z Prvních kroků: SMS, platba ani faktura se u ní
     nenabízí – databáze by je stejně odmítla (tickets.ukazka). */
  const ukazka = !detailedClaim && !!(detailedTicket?.ukazka ?? otevrenaZeSeznamu?.ukazka);
  /* Na mobilu je řada tlačítek posuvná: „…“ (historie, smazání) zůstává u kraje, jinak o ní nikdo neví. */
  const pripnutaNabidka: React.CSSProperties = isNarrow
    ? { position: "sticky", right: 0, flex: "0 0 auto", marginLeft: "auto", paddingLeft: 6, background: "var(--panel)" }
    : { display: "contents" };
  return (
    <div style={{ flex: "0 0 auto", display: "flex", flexDirection: isNarrow ? "column" : "row", justifyContent: "space-between", gap: isNarrow ? 4 : 12, alignItems: isNarrow ? "stretch" : "flex-start", zIndex: 5, background: "var(--panel)", padding: isNarrow ? "14px 14px 8px" : "18px 18px 12px", borderBottom: "1px solid var(--border)" }}>
      {/* Základ 340 px: dlouhý název vlevo jinak vytlačil poslední tlačítko „…“ samotné na další řádek. */}
      <div style={{ minWidth: 0, flex: isNarrow ? undefined : "1 1 340px", paddingRight: isNarrow ? 0 : 12 }}>
        {/* Zalamovat: stav, firma, pobočka a kolegové se jinak v úzkém detailu
            vysunou přes tlačítka vpravo (štítek firmy překrýval „Upravit“). */}
        <div style={{ fontWeight: 950, fontSize: 18, color: "var(--text)", display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, /* Místo pro křížek a šipky – jen u prvního řádku, jméno pod ním má celou šířku. */ paddingRight: isNarrow ? (navigace ? 120 : 44) : 0 }}>
          {/* Číslo zakázky umí i řádek seznamu, takže v hlavičce nebliká pomlčka,
              než se dotáhne zbytek sloupců. */}
          {detailedClaim ? detailedClaim.code : (otevrenaZeSeznamu?.code ?? "—")}
          <CopyButton value={detailedClaim ? detailedClaim.code : otevrenaZeSeznamu?.code} label={detailedClaim ? tr("číslo reklamace") : tr("číslo zakázky")} size={14} />
          {detailedClaim && <span style={{ fontSize: 12, padding: "4px 10px", borderRadius: 8, background: "linear-gradient(180deg, rgba(20,184,166,0.4) 0%, rgba(15,118,110,0.3) 100%)", color: "var(--reklamace-text-silny)", fontWeight: 800, border: "1px solid rgba(13,148,136,0.5)", boxShadow: "0 1px 3px rgba(0,0,0,0.08)" }}>{tr("Reklamace")}</span>}
          {ukazka && (
            <span
              title={tr("Ukázková zakázka na vyzkoušení. Nic se z ní neodešle (SMS, e-mail), nezapočítá do statistik ani nevyfakturuje. Smažete ji v Prvních krocích.")}
              style={{ fontSize: 12, padding: "4px 10px", borderRadius: 8, background: "var(--panel-2, rgba(234,179,8,0.15))", color: "var(--text)", fontWeight: 800, border: "1px dashed var(--border)" }}
            >
              {tr("Ukázka")}
            </span>
          )}
          {/* Stav přímo v hlavičce – pilulka je zároveň přepínač stavu. */}
          {detailedClaim && !isEditingClaim && (
            detailedClaim.converted_ticket_id || detailedClaim.status === STAV_PREVEDENO ? (
              // Převedená reklamace je uzavřená napořád – stav se nepřepíná.
              <span data-tour="reklamace-stav" title={tr("Reklamace se převedla na zakázku; stav už nejde měnit.")} style={{ display: "inline-flex", alignItems: "center", padding: "4px 10px", borderRadius: 999, fontSize: 12, fontWeight: 700, background: META_PREVEDENO.bg, color: META_PREVEDENO.fg }}>
                {META_PREVEDENO.label}
              </span>
            ) : (
              <span data-tour="reklamace-stav" onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} style={{ display: "inline-flex" }}>
                <StatusPicker value={detailedClaim.status ?? ""} statuses={statuses as any} getByKey={getByKey as any} onChange={(next) => setClaimStatus(detailedClaim.id, next)} size="sm" actionsByStatus={statusActionsMap} />
              </span>
            )
          )}
          {!detailedClaim && detailedTicket && !isEditing && (() => {
            const detailStatus = normalizeStatus((detailedTicket.status as any) ?? statusById[detailedTicket.id]);
            if (detailStatus === null) return null;
            return (
              <span data-tour="detail-stav" onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <StatusPicker value={detailStatus} statuses={statuses as any} getByKey={getByKey as any} onChange={(next) => setTicketStatus(detailedTicket.id, next)} size="sm" actionsByStatus={statusActionsMap} />
                {isFinal(detailStatus) && <span title={tr("Dokončená zakázka")} style={{ display: "inline-flex", color: "var(--accent-pismo, var(--accent))" }}><CheckIcon size={14} /></span>}
                {nastaveniDniVeStavu && <TicketDniVeStavu dni={dniVeStavu({ status: detailStatus, statusChangedAt: detailedTicket.statusChangedAt }, nastaveniDniVeStavu)} />}
              </span>
            );
          })()}
          {!detailedClaim && (() => {
            /* Bubliny (kdo má zakázku otevřenou, presence servisu) a štítek
               „Otevřeno / Upravuje“ (presence detailu, useEditaceZakazky).
               Bez kolegů se nic nevykreslí – průvodce pak ukáže kartu bez
               zvýraznění. */
            const stitek = popisKolegu(kolegoveVDetailu);
            if (ticketViewers.length === 0 && !stitek) return null;
            return (
              <span data-tour="detail-kolega" style={{ marginLeft: 4, display: "inline-flex", alignItems: "center", gap: 6 }}>
                {ticketViewers.length > 0 && <PresenceAvatars viewers={ticketViewers} />}
                {stitek && (
                  <span
                    role="status"
                    title={kolegoveVDetailu
                      .map((k) => {
                        const cas = casHodiny(k.od);
                        if (k.upravuje) return cas ? tr("{jmeno}: upravuje od {cas}", { jmeno: k.jmeno, cas }) : tr("{jmeno}: upravuje", { jmeno: k.jmeno });
                        return cas ? tr("{jmeno}: má otevřeno od {cas}", { jmeno: k.jmeno, cas }) : tr("{jmeno}: má otevřeno", { jmeno: k.jmeno });
                      })
                      .join("\n")}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      padding: "3px 8px",
                      borderRadius: 999,
                      fontSize: 11,
                      fontWeight: 700,
                      whiteSpace: "nowrap",
                      border: `1px solid ${stitek.upravuje ? "var(--warning)" : "var(--border)"}`,
                      background: stitek.upravuje ? "var(--warning-soft)" : "var(--panel-2)",
                      color: stitek.upravuje ? "var(--warning-text)" : "var(--muted)",
                    }}
                  >
                    {stitek.text}
                  </span>
                )}
              </span>
            );
          })()}
          {(detailedClaim || detailedTicket) && (
            <VyberFirmy
              jakoStitek
              firmy={firmy}
              nazevHlavni={nazevHlavniFirmy}
              ariaLabel={detailedClaim ? tr("Firma reklamace") : tr("Firma zakázky")}
              hodnota={detailedClaim ? (detailedClaim as { firma_id?: string | null }).firma_id : detailedTicket?.firmaId}
              onZmena={(firmaId) => {
                if (detailedClaim) onZmenaFirmy("reklamace", detailedClaim.id, firmaId);
                else if (detailedTicket) onZmenaFirmy("zakazka", detailedTicket.id, firmaId);
              }}
              auto={!detailedClaim && detailedTicket && pravidlaFiremZapnuta && onFirmaPodlePravidel ? {
                jeVybrana: !detailedTicket.firmaRucne,
                onVyber: () => onFirmaPodlePravidel(detailedTicket.id),
                popis: detailedTicket.firmaId ? (firmy.find((f) => f.id === detailedTicket.firmaId)?.nazev ?? tr("jiná firma")) : (nazevHlavniFirmy || tr("hlavní firma")),
              } : undefined}
            />
          )}
          {(() => {
            const fid = detailedClaim ? (detailedClaim as { firma_id?: string | null }).firma_id : detailedTicket?.firmaId;
            const f = fid ? firmy.find((x) => x.id === fid) : null;
            return f && !f.ico.trim() ? (
              <span role="alert" data-testid="firma-bez-ico-detail" title={tr("Firma nemá vyplněné IČO (Nastavení → Firmy) – na zakázkovém listu, faktuře i v portálu bude chybět.")}
                style={{ display: "inline-flex", alignItems: "center", padding: "2px 8px", borderRadius: 999, fontSize: 11, fontWeight: 700, border: "1px solid var(--danger)", color: "var(--danger-text)" }}>
                {tr("Firma bez IČO")}
              </span>
            ) : null;
          })()}
          {!detailedClaim && detailedTicket && firmy.length > 0 && (
            <ZamekFirmyStitek ticketId={detailedTicket.id} firmaId={detailedTicket.firmaId} firmy={firmy} nazevHlavni={nazevHlavniFirmy} />
          )}
          {!detailedClaim && detailedTicket && hasBranches && (() => {
            const b = branchById(detailedTicket.branchId);
            return (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setMoveBranchOpen(true); }}
                title={tr("Pobočka zakázky – kliknutím přesunout")}
                style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "3px 8px", borderRadius: 999, border: "1px solid var(--border)", background: "var(--panel-2)", color: "var(--muted)", fontSize: 11, fontWeight: 600, cursor: "pointer" }}
              >
                <PinIcon size={11} />
                {b?.name ?? tr("Bez pobočky")}
              </button>
            );
          })()}
        </div>
        <div style={{ color: "var(--muted)", marginTop: 4, fontSize: isNarrow ? 14 : undefined }}>
          {detailedClaim ? (
            <>{detailedClaim.customer_name ?? "—"} · {formatCZ(detailedClaim.created_at)}</>
          ) : detailedTicket ? (
            <>
              <span
                onClick={() => {
                  const customerId = detailedTicket.customerId;
                  if (customerId && onOpenCustomer) {
                    onOpenCustomer(customerId);
                  }
                }}
                style={{
                  cursor: detailedTicket.customerId ? "pointer" : "default",
                  color: "var(--muted)",
                }}
                title={detailedTicket.customerId ? tr("Otevřít profil zákazníka") : undefined}
                onMouseEnter={(e) => {
                  if (detailedTicket.customerId) {
                    e.currentTarget.style.color = "var(--text)";
                  }
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.color = "var(--muted)";
                }}
              >
                {detailedTicket.customerName || tr("Bez jména")}
              </span>
              {" · "}
              {formatCZ(detailedTicket.createdAt)}
            </>
          ) : (
            "—"
          )}
        </div>
        {/* Telefon v hlavičce, ať je po ruce i po odscrollování ke komentářům. */}
        {(() => {
          const tel = detailedClaim ? detailedClaim.customer_phone : detailedTicket?.customerPhone;
          if (!tel) return null;
          return (
            <div style={{ marginTop: 2, display: "flex", alignItems: "center", gap: 6, color: "var(--muted)", fontSize: 13 }}>
              <PhoneIcon size={13} />
              <a href={`tel:${tel.replace(/\s/g, "")}`} style={{ color: "var(--text)", fontWeight: 600, textDecoration: "none" }}>
                {formatPhoneNumber(tel)}
              </a>
              <CopyButton value={tel} label={tr("telefon")} />
            </div>
          );
        })()}
        {detailedTicket && !detailedClaim && autoFaktura && (
          <AutoFakturaUpozorneni
            ticketId={detailedTicket.id}
            autoFaktura={autoFaktura}
            onOpenInvoice={onOpenInvoice}
            onZkusitZnovu={onAutoFakturuZnovu}
          />
        )}
      </div>

      <div style={{ display: "flex", gap: isNarrow ? 6 : 10, alignItems: "center", /* Na mobilu se tlačítka nesmí lámat pod sebe – sloupec sežral šířku a název zakázky se zmáčkl na pár znaků. Radši jedna řada, kterou lze posunout. */ flexWrap: isNarrow ? "nowrap" : "wrap", overflowX: isNarrow ? "auto" : "visible", paddingRight: isNarrow ? 0 : navigace ? 200 : 70, paddingBottom: isNarrow ? 2 : 0, /* Posuvná řada ořízne i odznak, který z tlačítka SMS přečnívá nahoru. */ paddingTop: isNarrow ? 8 : 0 }}>
        {detailedClaim ? (
          isEditingClaim ? (
            <>
              <Button variant="primary" onClick={() => saveClaimChanges().then((ok) => ok && showToast(tr("Změny uloženy"), "success"))} title={tr("Uložit změny")} icon={<SaveIcon size={16} />}>
                {tr("Uložit")}
              </Button>
              <Button variant="soft" onClick={() => { setIsEditingClaim(false); setEditedClaim({}); }} title={tr("Zrušit úpravy")}>{tr("Zrušit")}</Button>
            </>
          ) : (
            <>
              <Button variant="primary" onClick={startEditingClaim} title={tr("Upravit reklamaci")} icon={<EditIcon size={16} />}>
                {tr("Upravit")}
              </Button>
              {canPrintExport && (
                <PrintMenu
                  dataTour="reklamace-tisk"
                  rows={[
                    {
                      key: "prijemka_reklamace",
                      label: tr("Přijetí reklamace"),
                      icon: <DocumentIcon size={14} />,
                      onPrint: () => runClaimDocument("print"),
                      onExport: () => runClaimDocument("export"),
                    },
                    {
                      key: "vydejka_reklamace",
                      label: tr("Výdejka reklamace"),
                      icon: <DocumentIcon size={14} />,
                      onPrint: () => runClaimDocument("print", "vydejka_reklamace"),
                      onExport: () => runClaimDocument("export", "vydejka_reklamace"),
                    },
                    // Diagnostika reklamace žije na napojené zakázce – bez ní není co tisknout.
                    ...(detailedClaim.source_ticket_id
                      ? [{
                          key: "diagnostic",
                          label: tr("Diagnostický protokol"),
                          icon: <DocumentIcon size={14} />,
                          onPrint: () => { void tiskDiagnostikyReklamace("print"); },
                          onExport: () => { void tiskDiagnostikyReklamace("export"); },
                        }]
                      : []),
                  ]}
                />
              )}
              {detailedClaim.source_ticket_id && (
                <Button
                  variant="soft"
                  onClick={() => { setDetailId(detailedClaim.source_ticket_id!); setDetailClaimId(null); }}
                  title={tr("Otevřít původní zakázku")}
                  icon={<LinkIcon size={14} />}
                >
                  {tr("Otevřít zakázku")}
                </Button>
              )}
              {onPrevestNaZakazku && (
                <Button
                  variant="soft"
                  onClick={onPrevestNaZakazku}
                  title={tr("Zjistilo se, že nejde o reklamaci: založí se z ní běžná zakázka (Přijato) a reklamace se uzavře.")}
                  data-tour="reklamace-prevest"
                  icon={<InboxIcon size={14} />}
                >
                  {tr("Není to reklamace")}
                </Button>
              )}
              <span style={pripnutaNabidka}>
              <OverflowMenu
                ariaLabel={tr("Další akce")}
                items={[
                  { label: tr("Historie"), icon: <HistoryIcon size={14} />, onSelect: () => setClaimHistoryModalOpen(true) },
                  ...(onPrevestNaZakazku ? [{ label: tr("Není to reklamace → založit zakázku"), icon: <InboxIcon size={14} />, onSelect: onPrevestNaZakazku }] : []),
                  {
                    label: tr("Smazat reklamaci"),
                    icon: <TrashIcon size={14} />,
                    danger: true,
                    dividerBefore: true,
                    onSelect: () => { setDeleteClaimId(detailedClaim.id); setDeleteClaimDialogOpen(true); },
                  },
                ]}
              />
              </span>
            </>
          )
        ) : isEditing ? (
          <>
            <Button variant="primary" onClick={saveTicketChanges} title={tr("Uložit změny")} icon={<SaveIcon size={16} />}>
              {tr("Uložit")}
            </Button>
            <Button
              variant="soft"
              onClick={() => {
                setIsEditing(false);
                setEditedTicket({});
              }}
              title={tr("Zrušit úpravy")}
            >
              {tr("Zrušit")}
            </Button>
          </>
        ) : (
          <>
            <Button variant="primary" onClick={startEditing} title={tr("Upravit zakázku")} data-tour="detail-upravit" icon={<EditIcon size={16} />}>
              {tr("Upravit")}
            </Button>

            {detailedTicket && !ukazka && pokladna && activeServiceId && (
              <ZaplatitZakazku
                // Každá zakázka má vlastní – pozdní odpověď ani otevřené okno platby nesmí přejít na další.
                key={detailedTicket.id}
                ticketId={detailedTicket.id}
                serviceId={activeServiceId}
                branchId={detailedTicket.branchId ?? null}
                stav={detailedTicket.status ?? null}
                verze={JSON.stringify([detailedTicket.performedRepairs, detailedTicket.discountType, detailedTicket.discountValue, detailedTicket.version])}
                nastaveni={pokladna}
                dopisCenu={dopisCenu}
              />
            )}

            {detailedTicket && canPrintExport && (
              <PrintMenu
                dataTour="detail-tisk"
                rows={[
                  {
                    key: "ticket",
                    label: tr("Zakázkový list"),
                    icon: <DocumentIcon size={14} />,
                    onPrint: () => { printTicket(detailedTicket, activeServiceId); },
                    onExport: () => { exportTicketToPDF(detailedTicket, activeServiceId); },
                  },
                  ...((detailedTicket.diagnosticText || (detailedTicket.diagnosticPhotos && detailedTicket.diagnosticPhotos.length > 0))
                    ? [{
                        key: "diagnostic",
                        label: tr("Diagnostický protokol"),
                        icon: <SearchIcon size={14} />,
                        onPrint: () => { printDiagnosticProtocol(detailedTicket, activeServiceId); },
                        onExport: () => { exportDiagnosticProtocolToPDF(detailedTicket, activeServiceId); },
                      }]
                    : []),
                  {
                    key: "warranty",
                    label: tr("Záruční list"),
                    icon: <DocumentIcon size={14} />,
                    onPrint: () => { printWarranty(detailedTicket, activeServiceId); },
                    onExport: () => { exportWarrantyToPDF(detailedTicket, activeServiceId); },
                  },
                  ...(detailedTicket.loaner
                    ? [{
                        key: "zapujcka",
                        label: tr("Smlouva o zápůjčce"),
                        icon: <DeviceIcon size={14} />,
                        onPrint: () => { printZapujcku(detailedTicket, activeServiceId); },
                        onExport: () => { exportZapujckuToPDF(detailedTicket, activeServiceId); },
                      }]
                    : []),
                ]}
              />
            )}

            {detailedTicket && !ukazka && smsAvailable && (
              <Button variant="soft"
                onClick={() => { setSmsPanelOpen(true); }} style={{ position: "relative" }}
                title={tr("SMS chat se zákazníkem")}
                data-tour="detail-sms"
                icon={<ChatIcon size={16} />}
              >
                {tr("SMS")}
                {smsUnreadCount > 0 && !smsPanelOpen && (
                  <span
                    style={{
                      position: "absolute",
                      top: -8,
                      right: -8,
                      minWidth: 20,
                      height: 20,
                      borderRadius: "50%",
                      background: "var(--danger-strong)",
                      color: "#fff",
                      fontSize: 11,
                      fontWeight: 700,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      padding: "0 6px",
                    }}
                  >
                    {smsUnreadCount > 99 ? "99+" : smsUnreadCount}
                  </span>
                )}
              </Button>
            )}

            {detailedTicket && !ukazka && (onCreateInvoice || onOpenInvoice) && (() => {
              const existingInvoiceId = invoiceIdByTicketId[detailedTicket.id];
              // Koncept z automatické faktury čeká na kontrolu – tlačítko to řekne.
              const autoKoncept = !!autoFaktura && autoFaktura.vysledek.invoice_id === existingInvoiceId && autoFaktura.stavFaktury === "draft";
              return existingInvoiceId && onOpenInvoice ? (
                <>
                <Button
                  key="open-invoice"
                  variant={autoKoncept ? "primary" : "soft"}
                  onClick={() => onOpenInvoice(existingInvoiceId)}
                  title={autoKoncept ? tr("Automaticky připravený koncept – zkontrolujte ho a vystavte") : tr("Otevřít fakturu k této zakázce")}
                  icon={<CoinsIcon size={14} />}
                >
                  {autoKoncept ? tr("Zkontrolovat a vystavit fakturu") : tr("Přejít na fakturu")}
                </Button>
                {smsAvailable && !autoKoncept && <PoslatFakturuSms invoiceId={existingInvoiceId} popisek={tr("Faktura v SMS")} />}
                </>
              ) : onCreateInvoice ? (
                <span id="detail-vystavit-fakturu" style={{ display: "contents" }}>
                <Button data-tour="detail-vystavit-fakturu" variant="soft"
                  key="create-invoice"
                  onClick={() => {
                    const t = detailedTicket;
                    // Položky, ceny a sleva ze sdíleného výpočtu – stejně jako
                    // automatická faktura při změně stavu (faktury-automaticky).
                    const items = polozkyFakturyZeZakazky({
                      deviceLabel: t.deviceLabel ?? null,
                      opravy: opravyZJsonu(t.performedRepairs ?? []),
                      discountType: t.discountType ?? null,
                      discountValue: t.discountValue ?? null,
                      // Firma zakázky, která není plátce, má sazbu 0 i v servisu plátce.
                    }, { sazba: platceDokladu(dph.vatPayer, t.firmaId ? firmy.find((f) => f.id === t.firmaId) ?? null : null) ? sazbaProNovouPolozku(dph) : 0, cenySDph: dph.pricesIncludeVat });
                    onCreateInvoice({
                      ticketId: t.id,
                      customerId: t.customerId || undefined,
                      odberatelZakazky: {
                        customer_name: t.customerName ?? null,
                        customer_company: t.customerCompany ?? null,
                        customer_ico: t.customerIco ?? null,
                        customer_email: t.customerEmail ?? null,
                        customer_phone: t.customerPhone ?? null,
                        customer_address_street: t.customerAddressStreet ?? null,
                        customer_address_city: t.customerAddressCity ?? null,
                        customer_address_zip: t.customerAddressZip ?? null,
                      },
                      branchId: t.branchId ?? null,
                      firmaId: t.firmaId ?? null,
                      items: items.length > 0 ? items : undefined,
                    });
                  }}
                  title={tr("Vytvořit fakturu z této zakázky")}
                  icon={<CoinsIcon size={14} />}
                >
                  {tr("Vystavit fakturu")}
                </Button>
                </span>
              ) : null;
            })()}

            {detailedTicket && (
              <span style={pripnutaNabidka}>
              <OverflowMenu
                ariaLabel={tr("Další akce")}
                items={[
                  { label: tr("Historie"), icon: <HistoryIcon size={14} />, onSelect: () => setTicketHistoryModalOpen(true) },
                  {
                    label: tr("Založit reklamaci z této zakázky"),
                    icon: <InboxIcon size={14} />,
                    onSelect: () => onNovaReklamaceZeZakazky(detailedTicket),
                  },
                  ...(hasBranches ? [{ label: tr("Přesunout na pobočku…"), icon: <PinIcon size={14} />, onSelect: () => setMoveBranchOpen(true) }] : []),
                  // Karta zakázky do chatu místo opisování čísla – nejčastější důvod, proč si lidé v servisu píšou.
                  ...(chatZapnuty ? [{
                    label: tr("Sdílet do chatu"),
                    icon: <ChatIcon size={14} />,
                    onSelect: () => {
                      const kod = detailedTicket.code || "";
                      window.dispatchEvent(new CustomEvent("jobi:chat-otevrit", {
                        detail: {
                          text: `#${kod} – ${detailedTicket.deviceLabel || tr("zakázka")}, ${detailedTicket.customerName || ""} `,
                          zminka: { typ: "zakazka", id: detailedTicket.id, popis: kod },
                        },
                      }));
                    },
                  }] : []),
                  {
                    label: tr("Smazat zakázku"),
                    icon: <TrashIcon size={14} />,
                    danger: true,
                    dividerBefore: true,
                    onSelect: () => {
                      setDeleteTicketId(detailedTicket.id);
                      setDeleteDialogOpen(true);
                    },
                  },
                ]}
              />
              </span>
            )}
          </>
        )}
      </div>

      {navigace && (
        <div className="zak-okno__poradi">
          <span className="zaz-panel__poradi">{tr("{pozice} z {celkem}", { pozice: navigace.pozice, celkem: navigace.celkem })}</span>
          <button type="button" className="zaz-panel__tl" aria-label={tr("Předchozí zakázka")} title={tr("Předchozí zakázka v seznamu")} disabled={!navigace.onPredchozi} onClick={navigace.onPredchozi}>
            <ChevronDownIcon size={16} />
          </button>
          <button type="button" className="zaz-panel__tl zaz-panel__tl--dalsi" aria-label={tr("Další zakázka")} title={tr("Další zakázka v seznamu")} disabled={!navigace.onDalsi} onClick={navigace.onDalsi}>
            <ChevronDownIcon size={16} />
          </button>
        </div>
      )}
      {/* Close button - uvnitř náhledu, s odsazením aby nezasahoval mimo */}
      <Button variant="soft"
        onClick={handleCloseDetail} style={{ position: "absolute", top: 10, right: 10, zIndex: 2 }}
        aria-label={tr("Zavřít")}
      >
        ×
      </Button>
    </div>
  );
}
