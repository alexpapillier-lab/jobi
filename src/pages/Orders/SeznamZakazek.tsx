/**
 * Seznam zakázek: hlavička, hledání, záložky a filtry, stavy načítání,
 * karty / časová osa / seskupení podle stavu, stránkování, blok aktivních
 * reklamací a prázdný stav.
 *
 * Vyneseno z Orders.tsx beze změny obsahu. Stav i výpočty (filtrování,
 * stránkování, počty) zůstávají v kontejneru a přicházejí jako props; tady
 * jsou jen vykreslovací pomocníci karet, které nikdo jiný nepotřebuje.
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Segmented } from "../../components/ui";
import { TicketCardList, TicketCardGrid, TicketCardCompact, TicketCardCompactExtra, TicketTimeline, TicketStatusGrouped, ClaimStatusGrouped, CombinedStatusGrouped, ClaimCard, type TicketCardData } from "../../components/tickets";
import { PrintMenu, StatusPicker } from "../../components/orders";
import { StatusFilter, type StatusFilterOption } from "../../components/orders/StatusFilter";
import { DalsiFiltry, type MoznostFiltru } from "../../components/orders/DalsiFiltry";
import type { KlicFiltru, VybraneFiltry } from "./dalsiFiltry";
import { OnboardingChecklist } from "../../components/OnboardingChecklist";
import { SectionHeading } from "../../components/SectionHeading";
import { PresenceAvatars } from "../../components/PresenceAvatars";
import { ClockIcon, DocumentIcon, PrintIcon, XIcon } from "../../components/icons";
import type { StatusMeta } from "../../state/StatusesStore";
import type { TicketViewer } from "../../lib/presence";
import type { WarrantyClaimRow } from "./hooks/useWarrantyClaims";
import type { ClaimsSubGroup, GroupKey, TicketEx, UIConfig } from "./typy";
import { inputStyle } from "./styly";
import type { DocMode } from "./tiskZakazky";
import { META_PREVEDENO, STAV_PREVEDENO } from "../../lib/reklamacePrijem";
import { usePoradiZakazek } from "../../lib/poradiZakazek";
import type { RucniPoradiSkupin } from "../../components/tickets/RucniPoradi";
import { TabulkaZakazek, RadekZakazky, RadekReklamace, hustotaTabulky } from "../../components/tickets/TabulkaZakazek";
import { useNovyVzhled } from "../../theme/useNovyVzhled";
import { tr } from "../../i18n/preklad";
import { Tr } from "../../i18n/Tr";

/** Řádek smíšeného seznamu (Vše / Dokončené se zapnutým míšením reklamací). */
export type RadekSeznamu =
  | { type: "ticket"; data: TicketEx; created_at: string }
  | { type: "claim"; data: WarrantyClaimRow; created_at: string };

type Props = {
  activeServiceId: string | null;
  isAdmin: boolean;
  /** Id všech zakázek – pro kartu První kroky. */
  ticketIds: string[];
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  query: string;
  setQuery: React.Dispatch<React.SetStateAction<string>>;
  openNewOrder: () => void;
  onNovaReklamace: () => void;
  activeGroup: GroupKey;
  setActiveGroup: React.Dispatch<React.SetStateAction<GroupKey>>;
  groupCounts: { all: number; active: number; final: number; moje: number; presun: number; termin: number; reklamace: number };
  pridelovaniTechnika: boolean;
  filtrPresunu: boolean;
  activeStatusKey: string | null;
  setActiveStatusKey: React.Dispatch<React.SetStateAction<string | null>>;
  statusFilterOptions: { options: StatusFilterOption[]; total: number };
  /** Rychlý filtr „Dlouho ve stavu (N)“; null = hlídání vypnuté (Nastavení → Průběh zakázky → Dlouho ve stavu). */
  filtrDlouho?: { zapnuto: boolean; pocet: number; prepni: (v: boolean) => void } | null;
  /** Další filtry (Nastavení → Filtry a stránkování → Další filtry zakázek). */
  dalsiFiltry?: {
    filtry: { klic: KlicFiltru; moznosti: MoznostFiltru[] }[];
    vybrane: VybraneFiltry;
    nastav: (klic: KlicFiltru, hodnota: string) => void;
    zrusVse: () => void;
  };
  claimsSubGroup: ClaimsSubGroup;
  setClaimsSubGroup: React.Dispatch<React.SetStateAction<ClaimsSubGroup>>;
  showSecondaryFiltersRow: boolean;
  quickStatuses: StatusMeta[];
  statusesLoading: boolean;
  statusesError: string | null;
  statusesReady: boolean;
  ticketsLoading: boolean;
  ticketsPartial: boolean;
  ticketsError: string | null;
  claimsLoading: boolean;
  claimsError: string | null;
  /** Předvolby seznamu (uiCfg.orders): režim zobrazení, zvýraznění stavu, pořadí skupin. */
  ordersCfg: UIConfig["orders"];
  statuses: StatusMeta[];
  getByKey: (key: string) => StatusMeta | undefined;
  normalizeStatus: (key: string) => string | null;
  statusById: Record<string, string>;
  toCardData: (t: TicketEx) => TicketCardData;
  filtered: TicketEx[];
  combinedList: RadekSeznamu[];
  showClaimsInOrdersList: boolean;
  paginatedTickets: TicketEx[];
  paginatedClaims: WarrantyClaimRow[];
  paginatedCombined: RadekSeznamu[];
  aktivniReklamace: WarrantyClaimRow[];
  pageSize: number;
  listLength: number;
  effectivePageSize: number;
  totalOrdersPages: number;
  ordersPage: number;
  setOrdersPage: React.Dispatch<React.SetStateAction<number>>;
  /** Servis nemá vůbec žádné zakázky / reklamace (prázdný stav bez filtru). */
  zadneZakazky: boolean;
  zadneReklamace: boolean;
  setDetailId: React.Dispatch<React.SetStateAction<string | null>>;
  setDetailClaimId: React.Dispatch<React.SetStateAction<string | null>>;
  setTicketStatus: (ticketId: string, next: string) => Promise<void>;
  setClaimStatus: (claimId: string, next: string) => Promise<void>;
  statusActionsMap: Record<string, string[]>;
  canPrintExport: boolean;
  zajistiPlnouZakazku: (ticketId: string) => Promise<TicketEx | null>;
  openQuickPrintTicketRef: React.MutableRefObject<TicketEx | null>;
  setOpenQuickPrintTicket: React.Dispatch<React.SetStateAction<TicketEx | null>>;
  /** Tisk / PDF dokladu reklamace přímo z karty v seznamu (bez otevření detailu). */
  tiskReklamace: (claimId: string, action: DocMode, docType: "prijemka_reklamace" | "vydejka_reklamace") => void;
  viewersByTicket: Record<string, TicketViewer[]>;
  smsPanelOpen: boolean;
  detailId: string | null;
  smsUnreadByTicketId: Record<string, number>;
};

/** Kolik aktivních reklamací blok pod zakázkami ukáže hned a kolik přidá tlačítko. */
export const AKTIVNI_REKLAMACE_NAPOPRVE = 20;
export const AKTIVNI_REKLAMACE_DALSI = 50;

export function SeznamZakazek({
  activeServiceId,
  isAdmin,
  ticketIds,
  searchInputRef,
  query,
  setQuery,
  openNewOrder,
  onNovaReklamace,
  activeGroup,
  setActiveGroup,
  groupCounts,
  pridelovaniTechnika,
  filtrPresunu,
  activeStatusKey,
  setActiveStatusKey,
  statusFilterOptions,
  filtrDlouho,
  dalsiFiltry,
  claimsSubGroup,
  setClaimsSubGroup,
  showSecondaryFiltersRow,
  quickStatuses,
  statusesLoading,
  statusesError,
  statusesReady,
  ticketsLoading,
  ticketsPartial,
  ticketsError,
  claimsLoading,
  claimsError,
  ordersCfg,
  statuses,
  getByKey,
  normalizeStatus,
  statusById,
  toCardData,
  filtered,
  combinedList,
  showClaimsInOrdersList,
  paginatedTickets,
  paginatedClaims,
  paginatedCombined,
  aktivniReklamace,
  pageSize,
  listLength,
  effectivePageSize,
  totalOrdersPages,
  ordersPage,
  setOrdersPage,
  zadneZakazky,
  zadneReklamace,
  setDetailId,
  setDetailClaimId,
  setTicketStatus,
  setClaimStatus,
  statusActionsMap,
  canPrintExport,
  zajistiPlnouZakazku,
  openQuickPrintTicketRef,
  setOpenQuickPrintTicket,
  tiskReklamace,
  viewersByTicket,
  smsPanelOpen,
  detailId,
  smsUnreadByTicketId,
}: Props) {
  /* Blok „Aktivní reklamace“ ukazuje nejdřív AKTIVNI_REKLAMACE_NAPOPRVE
     nejnovějších, další po tlačítku. Bez stropu se v servisu s tisíci
     neuzavřených reklamací (E2E servis jich měl 2 300) při každém úhozu,
     změně od kolegy i otevření detailu překreslovaly všechny – to byla
     hlavní příčina 0,7 s na úhoz a 6–7 s na otevření detailu (docs/ZATEZ.md,
     oddíl 8). Běžný servis s pár reklamacemi vidí všechny jako dřív. */
  const [aktivnichReklamaciVidet, setAktivnichReklamaciVidet] = useState(AKTIVNI_REKLAMACE_NAPOPRVE);
  useEffect(() => { setAktivnichReklamaciVidet(AKTIVNI_REKLAMACE_NAPOPRVE); }, [activeGroup]);
  const aktivniReklamaceVidet = useMemo(
    () => aktivniReklamace.length > aktivnichReklamaciVidet ? aktivniReklamace.slice(0, aktivnichReklamaciVidet) : aktivniReklamace,
    [aktivniReklamace, aktivnichReklamaciVidet],
  );
  /* Seskupení reklamací podle stavu zná i systémový stav „Převedeno na
     zakázku“ – mezi stavy servisu není, a reklamace by jinak spadly do
     „Bez statusu“. Do přepínačů stavu se schválně nedává. */
  /* Nový vzhled (Nastavení → Rozhraní): Seznam a Kompaktní se kreslí jako
     tabulka se sloupci. Ostatní režimy i celý starý vzhled jdou původní větví. */
  const novyVzhled = useNovyVzhled();
  const tabulka = novyVzhled && (ordersCfg.displayMode === "list" || ordersCfg.displayMode === "compact" || ordersCfg.displayMode === "compact-extra");
  /* Hustota tabulky: „Kompaktní extra“ musí být vždy nižší než „Kompaktní“ a to nižší než „Seznam“. */
  const husta = hustotaTabulky(ordersCfg.displayMode);
  const statusyReklamaci = useMemo(() => [...statuses, META_PREVEDENO], [statuses]);
  /* Ruční pořadí zakázek ve stavech (Nastavení → Rozhraní, jen pro tohoto
     člověka). Zakázka viděná v jiném stavu, než ve kterém má uložené místo,
     se ze seznamu vyhodí – po návratu půjde na konec. */
  const rucniZapnuto = ordersCfg.displayMode === "status-grouped" && ordersCfg.rucniPoradi === true;
  const { poradi: poradiZakazek, presun: presunZakazku, vycisti: vycistiPoradi } = usePoradiZakazek(rucniZapnuto ? activeServiceId : null);
  const rucniPoradi = useMemo<RucniPoradiSkupin | undefined>(
    () => (rucniZapnuto ? { poradi: poradiZakazek, presun: presunZakazku } : undefined),
    [rucniZapnuto, poradiZakazek, presunZakazku],
  );
  useEffect(() => {
    if (!rucniZapnuto) return;
    vycistiPoradi(filtered.map((t) => ({ id: t.id, stav: normalizeStatus((t.status as string) ?? statusById[t.id] ?? "") })));
  }, [rucniZapnuto, filtered, normalizeStatus, statusById, vycistiPoradi]);
  const poradiReklamaci = useMemo(
    () => (ordersCfg.statusGroupedOrder && ordersCfg.statusGroupedOrder.length > 0 ? [...ordersCfg.statusGroupedOrder, STAV_PREVEDENO] : ordersCfg.statusGroupedOrder),
    [ordersCfg.statusGroupedOrder]
  );
  const groupLabel = (label: string, count: number) => (
    <>
      {label}
      <span style={{ marginLeft: 6, fontSize: "var(--text-xs)", color: "var(--muted)", fontWeight: 600 }}>{count}</span>
    </>
  );
  const renderStatusPicker = useCallback((ticketId: string, currentStatus: string | null) => {
    if (currentStatus !== null) {
      return <StatusPicker value={currentStatus} statuses={statuses as any} getByKey={getByKey as any} onChange={(next) => setTicketStatus(ticketId, next)} size="sm" actionsByStatus={statusActionsMap} />;
    }
    return <div style={{ fontSize: 11, padding: "4px 8px", borderRadius: 6, background: "var(--panel-2)", color: "var(--muted)", fontWeight: 600 }}>…</div>;
  }, [statuses, getByKey, setTicketStatus, statusActionsMap]);

  const renderPrintButton = useCallback((t: TicketCardData, small?: boolean) => {
    if (!canPrintExport) return null;
    const sz = small ? 26 : 32;
    return (
      <button
        type="button"
        data-quick-print-trigger-id={t.id}
        /* Z karty se tisknou celé dokumenty – zakázkový list chce adresu, stav
           zařízení i kontrolu po opravě, tedy sloupce, které seznam nečte.
           Dřív se do nabídky posílala jen data karty, takže se tisklo bez nich
           a „Diagnostický protokol" se v nabídce nikdy neobjevil. */
        onClick={(e) => {
          e.stopPropagation();
          if (openQuickPrintTicketRef.current?.id === t.id) { setOpenQuickPrintTicket(null); return; }
          void zajistiPlnouZakazku(t.id).then((plna) => setOpenQuickPrintTicket(plna));
        }}
        title={tr("Tisk")}
        className="zk-tisk"
        style={{ display: "flex", alignItems: "center", justifyContent: "center", width: sz, height: sz, minWidth: sz, minHeight: sz, borderRadius: small ? 6 : 8, border: "1px solid var(--border)", background: "var(--panel)", color: "var(--text)", cursor: "pointer", fontSize: small ? 12 : 14, flexShrink: 0 }}
      ><PrintIcon size={small ? 13 : 15} /></button>
    );
  }, [canPrintExport, setOpenQuickPrintTicket, zajistiPlnouZakazku]);

  /* Reklamace nemá zakázkový ani záruční list – má svoje doklady. Dřív karta
     reklamace dostala stejné tlačítko jako zakázka: id reklamace šlo do
     dotažení zakázky, dotaz skončil PGRST116 a nabídka tisku se neotevřela
     vůbec (odhalil to e2e průzkumník, říjen 2026). */
  const renderClaimPrintButton = useCallback((claimId: string) => {
    if (!canPrintExport) return null;
    // Klik v nabídce (je v portálu) by jinak probublal Reactem až na kartu a otevřel detail.
    return (
      <span style={{ display: "inline-flex" }} onClick={(e) => e.stopPropagation()}>
      <PrintMenu
        size="sm"
        label={null}
        rows={[
          { key: "prijemka_reklamace", label: tr("Přijetí reklamace"), icon: <DocumentIcon size={14} />, onPrint: () => tiskReklamace(claimId, "print", "prijemka_reklamace"), onExport: () => tiskReklamace(claimId, "export", "prijemka_reklamace") },
          { key: "vydejka_reklamace", label: tr("Výdejka reklamace"), icon: <DocumentIcon size={14} />, onPrint: () => tiskReklamace(claimId, "print", "vydejka_reklamace"), onExport: () => tiskReklamace(claimId, "export", "vydejka_reklamace") },
        ]}
      />
      </span>
    );
  }, [canPrintExport, tiskReklamace]);

  const smsUnreadForTicket = (ticketId: string) => {
    if (smsPanelOpen && detailId === ticketId) return 0;
    return smsUnreadByTicketId[ticketId] ?? 0;
  };

  const smsUnreadByTicketIdDisplay = useMemo(() => {
    const o = { ...smsUnreadByTicketId };
    if (smsPanelOpen && detailId) o[detailId] = 0;
    return o;
  }, [smsUnreadByTicketId, smsPanelOpen, detailId]);

  const smsBadge = (ticketId: string) => {
    const n = smsUnreadForTicket(ticketId);
    if (n <= 0) return null;
    return (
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
          zIndex: 1,
        }}
      >
        {n > 99 ? "99+" : n}
      </span>
    );
  };

  const renderTicketCard = (t: TicketEx) => {
    const raw = (t.status as any) ?? statusById[t.id];
    const currentStatus = normalizeStatus(raw);
    const meta = currentStatus !== null ? getByKey(currentStatus) : null;
    const cardData = toCardData(t);
    const mode = ordersCfg.displayMode;
    const onClick = () => { setDetailId(t.id); setDetailClaimId(null); };
    const viewers = viewersByTicket[t.id];
    const statusNode = viewers && viewers.length > 0 ? (
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
        <PresenceAvatars viewers={viewers} size={18} />
        {renderStatusPicker(t.id, currentStatus)}
      </span>
    ) : renderStatusPicker(t.id, currentStatus);
    const metaOrNull = meta ?? null;
    const wrap = (node: React.ReactNode) =>
      smsUnreadForTicket(t.id) > 0 ? (
        <div key={t.id} style={{ position: "relative" }}>
          {smsBadge(t.id)}
          {node}
        </div>
      ) : (
        <React.Fragment key={t.id}>{node}</React.Fragment>
      );

    /* Síla zvýraznění stavu platí pro všechny režimy zobrazení – dřív ji
       znal jen Seznam a v ostatních režimech volba v Nastavení nic nedělala. */
    const zvyrazneni = ordersCfg.zvyrazneniStavu;
    if (tabulka) {
      return <RadekZakazky key={t.id} ticket={cardData} meta={metaOrNull} zvyrazneni={zvyrazneni} onClick={onClick} statusPicker={statusNode} printButton={renderPrintButton(cardData, true)} smsNeprectene={smsUnreadForTicket(t.id)} />;
    }
    switch (mode) {
      case "compact":
        return wrap(<TicketCardCompact ticket={cardData} meta={metaOrNull} onClick={onClick} statusPicker={statusNode} printButton={renderPrintButton(cardData, true)} zvyrazneni={zvyrazneni} />);
      case "compact-extra":
        return wrap(<TicketCardCompactExtra ticket={cardData} meta={metaOrNull} onClick={onClick} statusPicker={statusNode} printButton={renderPrintButton(cardData, true)} zvyrazneni={zvyrazneni} />);
      case "grid":
        return wrap(<TicketCardGrid ticket={cardData} meta={metaOrNull} onClick={onClick} statusPicker={statusNode} printButton={renderPrintButton(cardData, true)} zvyrazneni={zvyrazneni} />);
      case "list":
      default:
        return wrap(<TicketCardList ticket={cardData} meta={metaOrNull} onClick={onClick} statusPicker={statusNode} printButton={renderPrintButton(cardData, true)} zvyrazneni={zvyrazneni} />);
    }
  };

  const renderClaimCard = (c: any, keyPrefix = "") => {
    const rawStatus = (c.status as string | null) ?? "";
    const currentStatus = normalizeStatus(rawStatus);
    const claimMeta = currentStatus !== null ? getByKey(currentStatus) : null;
    const statusColor = claimMeta?.bg || "var(--border)";
    if (tabulka) {
      return (
        <RadekReklamace
          key={`${keyPrefix}${c.id}`}
          claim={c}
          meta={claimMeta ?? null}
          zvyrazneni={ordersCfg.zvyrazneniStavu}
          onClick={() => { setDetailClaimId(c.id); setDetailId(null); }}
          statusPicker={<StatusPicker value={c.status} statuses={statuses as any} getByKey={getByKey as any} onChange={(next) => setClaimStatus(c.id, next)} size="sm" />}
          printButton={renderClaimPrintButton(c.id)}
        />
      );
    }
    return (
      <ClaimCard
        key={`${keyPrefix}${c.id}`}
        claim={c}
        displayMode={ordersCfg.displayMode}
        statusColor={statusColor}
        statusLabel={claimMeta?.label}
        isFinal={claimMeta?.isFinal === true}
        zvyrazneni={ordersCfg.zvyrazneniStavu}
        onClick={() => { setDetailClaimId(c.id); setDetailId(null); }}
        statusPicker={<StatusPicker value={c.status} statuses={statuses as any} getByKey={getByKey as any} onChange={(next) => setClaimStatus(c.id, next)} size="sm" />}
        printButton={renderClaimPrintButton(c.id)}
      />
    );
  };
  const poleHledani = (placeholder: string) => (
    <>
            <input
              ref={searchInputRef}
              data-tour="orders-search"
              aria-label={placeholder}
              placeholder={placeholder}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                // Esc v poli s textem jen vymaže hledání – nesmí dojít ke globální zkratce, která zavírá okna.
                if (e.key === "Escape" && query) {
                  e.preventDefault();
                  e.stopPropagation();
                  setQuery("");
                }
              }}
              style={{ ...inputStyle, width: "100%", paddingRight: query ? 38 : 12 }}
            />
            {query && (
              <button
                type="button"
                aria-label={tr("Vymazat hledání")}
                title={tr("Vymazat hledání (Esc)")}
                onClick={() => {
                  setQuery("");
                  searchInputRef.current?.focus();
                }}
                style={{ position: "absolute", right: 7, top: "50%", transform: "translateY(-50%)", width: 26, height: 26, display: "grid", placeItems: "center", border: "none", borderRadius: 8, background: "var(--panel-2)", color: "var(--muted)", cursor: "pointer" }}
              >
                <XIcon size={14} />
              </button>
            )}
    </>
  );
  return (
    <>
      {/* První kroky nového servisu – jen pro majitele a správce, sám zmizí. */}
      {activeServiceId && isAdmin && (
        <OnboardingChecklist activeServiceId={activeServiceId} ticketIds={ticketIds} />
      )}
      {/* Hlavička a lišta. V novém vzhledu jeden řádek: nadpis, hledání a vpravo
          akce – hlavní je jen Nová zakázka, reklamace je vedlejší tlačítko. */}
      {novyVzhled ? (
        <div className="zk-hlava">
          <div className="zk-hlava__nadpis">{tr("Zakázky")}</div>
          <div className="zk-hlava__hledani">
            {poleHledani(tr("Hledat číslo, zákazníka, zařízení…"))}
          </div>
          <div className="zk-hlava__akce">
            <Button data-tour="orders-new-claim-btn" onClick={onNovaReklamace}>{tr("Nová reklamace")}</Button>
            <Button variant="primary" data-tour="orders-new-btn" onClick={openNewOrder}>{tr("+ Nová zakázka")}</Button>
          </div>
        </div>
      ) : (
      <>
      {/* Header */}
      <div>
        <div style={{ fontSize: 22, fontWeight: 950, color: "var(--text)" }}>{tr("Zakázky")}</div>
      </div>

      {/* Toolbar */}
      <div style={{ display: "flex", justifyContent: "space-between", gap: 16, alignItems: "flex-start", flexWrap: "wrap" }}>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", flex: 1, minWidth: 0 }}>
          <div style={{ position: "relative", width: 360, maxWidth: "100%", minWidth: 0 }}>
            {poleHledani(tr("Vyhledávání…"))}
          </div>
          <Button variant="primary" data-tour="orders-new-btn" onClick={openNewOrder}>
            {tr("+ Nová zakázka")}
          </Button>
          <Button variant="primary"
            data-tour="orders-new-claim-btn"
            onClick={onNovaReklamace}
          >
            {tr("+ Nová reklamace")}
          </Button>
        </div>
      </div>
      </>
      )}

      {/* Group tabs + filtr podle stavu */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
      <div data-tour="orders-groups">
        <Segmented<GroupKey>
          dataTour="orders-filters"
          ariaLabel={tr("Filtr zakázek")}
          value={activeGroup}
          onChange={setActiveGroup}
          options={[
            { value: "all", label: groupLabel(tr("Vše"), groupCounts.all) },
            { value: "active", label: groupLabel(tr("Aktivní"), groupCounts.active) },
            ...(pridelovaniTechnika ? [{ value: "moje" as GroupKey, label: groupLabel(tr("Moje"), groupCounts.moje) }] : []),
            ...(filtrPresunu ? [{ value: "presun" as GroupKey, label: groupLabel(tr("Přesuny"), groupCounts.presun) }] : []),
            // Termíny jen když je co hlásit – servis, který termíny nevyplňuje, záložku nepotřebuje.
            ...(groupCounts.termin > 0 || activeGroup === "termin" ? [{ value: "termin" as GroupKey, label: groupLabel(tr("Termíny"), groupCounts.termin) }] : []),
            { value: "final", label: groupLabel(tr("Dokončené"), groupCounts.final) },
            { value: "reklamace", label: groupLabel(tr("Reklamace", undefined, "zalozka"), groupCounts.reklamace) },
          ]}
        />
      </div>
      {activeGroup !== "reklamace" && (
        <StatusFilter value={activeStatusKey} onChange={setActiveStatusKey} options={statusFilterOptions.options} total={statusFilterOptions.total} />
      )}
      {activeGroup !== "reklamace" && filtrDlouho && (
        <FiltrDlouhoVeStavu zapnuto={filtrDlouho.zapnuto} pocet={filtrDlouho.pocet} onChange={filtrDlouho.prepni} />
      )}
      {activeGroup !== "reklamace" && dalsiFiltry && (
        <DalsiFiltry filtry={dalsiFiltry.filtry} vybrane={dalsiFiltry.vybrane} onChange={dalsiFiltry.nastav} onZrusitVse={dalsiFiltry.zrusVse} />
      )}
      </div>

      {/* Reklamace sub-filter: Aktivní / Final */}
      {activeGroup === "reklamace" && (
          <div data-tour="orders-claims-subfilter" style={{ marginTop: 10 }}>
            <Segmented<ClaimsSubGroup>
              size="sm"
              ariaLabel={tr("Filtr reklamací")}
              value={claimsSubGroup}
              onChange={setClaimsSubGroup}
              options={[
                { value: "all", label: tr("Vše") },
                { value: "active", label: tr("Aktivní") },
                { value: "final", label: tr("Dokončené") },
              ]}
            />
          </div>
      )}

      {/* Secondary quick status filters */}
      {showSecondaryFiltersRow && (
          <Segmented
            dataTour="orders-filters"
            ariaLabel={tr("Filtr stavů")}
            size="sm"
            value={activeStatusKey ?? ""}
            onChange={(key) => setActiveStatusKey(key === "" ? null : key)}
            options={[
              { value: "", label: tr("Všechny stavy") },
              ...quickStatuses.map((st) => ({ value: st.key, label: st.label, title: st.label })),
            ]}
          />
      )}

      {/* Loading/Error states */}
      {statusesLoading && (
        <div style={{ padding: 24, textAlign: "center", color: "var(--muted)" }}>
          {tr("Načítání statusů...")}
        </div>
      )}
      {statusesError && (
        <div style={{ padding: 24, textAlign: "center", color: "rgba(239,68,68,0.9)", background: "rgba(239,68,68,0.1)", borderRadius: 12, border: "1px solid rgba(239,68,68,0.3)" }}>
          {tr("Chyba při načítání statusů: {statusesError}", { statusesError })}
        </div>
      )}
      {ticketsLoading && (
        <div style={{ padding: 24, textAlign: "center", color: "var(--muted)" }}>
          {tr("Načítání zakázek...")}
        </div>
      )}
      {/* Seznam je vidět dřív, než dojedou všechny zakázky. Bez téhle věty by
          se počty u záložek beze slova změnily pod rukama a hledání by chvíli
          tvrdilo, že starší zakázka neexistuje. */}
      {!ticketsLoading && ticketsPartial && (
        <div style={{ padding: "4px 2px 8px", fontSize: "var(--text-xs)", color: "var(--muted)" }}>
          {tr("Načítají se starší zakázky – počty a hledání zatím nemusí být úplné.")}
        </div>
      )}
      {ticketsError && activeGroup !== "reklamace" && (
        <div style={{ padding: 24, textAlign: "center", color: "rgba(239,68,68,0.9)", background: "rgba(239,68,68,0.1)", borderRadius: 12, border: "1px solid rgba(239,68,68,0.3)" }}>
          {ticketsError}
        </div>
      )}
      {claimsLoading && activeGroup === "reklamace" && (
        <div style={{ padding: 24, textAlign: "center", color: "var(--muted)" }}>{tr("Načítání reklamací…")}</div>
      )}
      {claimsError && (
        <div style={{ padding: 24, textAlign: "center", color: "rgba(239,68,68,0.9)", background: "rgba(239,68,68,0.1)", borderRadius: 12, border: "1px solid rgba(239,68,68,0.3)" }}>
          {claimsError}
        </div>
      )}

      {/* List/Grid - only render if statuses are ready and not loading and no error */}
      {statusesReady && (activeGroup === "reklamace" ? !claimsLoading && !claimsError : !ticketsLoading && !ticketsError) && (
      <div data-tour="orders-list" style={{ 
        marginTop: 16, 
        ...(ordersCfg.displayMode === "timeline" || ordersCfg.displayMode === "status-grouped" || tabulka
          ? { minWidth: 0 }
          : {
              display: "grid",
              gridTemplateColumns: ordersCfg.displayMode === "grid" ? "repeat(auto-fill, minmax(min(100%, 280px), 1fr))" : "minmax(min(100%, 260px), 1fr)",
              /* U plné výplně řádky těsně u sebe jako v Zakázkovém listu – mezery
                 mezi sytě barevnými pruhy by rozbily dojem souvislého seznamu. */
              gap: ordersCfg.displayMode === "grid" ? 12
                : ordersCfg.displayMode === "compact-extra" || ordersCfg.zvyrazneniStavu === "plne" ? 2
                : 6,
              minWidth: 0,
            }),
      }}>
        {/* Timeline a seskupení podle stavu: pohledy přes celý kontejner */}
        {activeGroup !== "reklamace" && ordersCfg.displayMode === "timeline" && (
          <TicketTimeline
            tickets={paginatedTickets.map(toCardData)}
            getByKey={getByKey as any}
            normalizeStatus={normalizeStatus}
            onClickDetail={(id) => { setDetailId(id); setDetailClaimId(null); }}
            smsUnreadByTicketId={smsUnreadByTicketIdDisplay}
            zvyrazneni={ordersCfg.zvyrazneniStavu}
          />
        )}
        {activeGroup !== "reklamace" && ordersCfg.displayMode === "status-grouped" && (
          showClaimsInOrdersList ? (
            <CombinedStatusGrouped
              tickets={combinedList.filter((r) => r.type === "ticket").map((r) => toCardData((r as { type: "ticket"; data: TicketEx }).data))}
              claims={combinedList.filter((r) => r.type === "claim").map((r) => (r as { type: "claim"; data: WarrantyClaimRow }).data)}
              statuses={statusyReklamaci as any}
              normalizeStatus={normalizeStatus}
              onClickTicket={(id) => { setDetailId(id); setDetailClaimId(null); }}
              onClickClaim={(id) => { setDetailClaimId(id); setDetailId(null); }}
              statusPickerForTicket={(t, st) => renderStatusPicker(t.id, st)}
              statusPickerForClaim={(c) => <StatusPicker value={c.status ?? ""} statuses={statuses as any} getByKey={getByKey as any} onChange={(next) => setClaimStatus(c.id, next)} size="sm" />}
              printButtonForTicket={(t) => renderPrintButton(t, true)}
              printButtonForClaim={(c) => renderClaimPrintButton(c.id)}
              customOrder={poradiReklamaci}
              smsUnreadByTicketId={smsUnreadByTicketIdDisplay}
              zvyrazneni={ordersCfg.zvyrazneniStavu}
              rucniPoradi={rucniPoradi}
            />
          ) : (
            <TicketStatusGrouped
              tickets={filtered.map(toCardData)}
              statuses={statuses as any}
              normalizeStatus={normalizeStatus}
              onClickDetail={(id) => { setDetailId(id); setDetailClaimId(null); }}
              statusPickerFor={(t, st) => renderStatusPicker(t.id, st)}
              printButtonFor={(t) => renderPrintButton(t, true)}
              customOrder={ordersCfg.statusGroupedOrder}
              smsUnreadByTicketId={smsUnreadByTicketIdDisplay}
              zvyrazneni={ordersCfg.zvyrazneniStavu}
              rucniPoradi={rucniPoradi}
            />
          )
        )}
        {activeGroup === "reklamace" && ordersCfg.displayMode === "status-grouped" && (
          <ClaimStatusGrouped
            claims={paginatedClaims}
            statuses={statusyReklamaci as any}
            normalizeStatus={normalizeStatus}
            onClickDetail={(id) => { setDetailClaimId(id); setDetailId(null); }}
            statusPickerFor={(c) => <StatusPicker value={c.status ?? ""} statuses={statuses as any} getByKey={getByKey as any} onChange={(next) => setClaimStatus(c.id, next)} size="sm" />}
            printButtonFor={(c) => renderClaimPrintButton(c.id)}
            customOrder={poradiReklamaci}
            zvyrazneni={ordersCfg.zvyrazneniStavu}
          />
        )}
        {/* Card-based modes: render individual cards (skip if table/timeline/status-grouped already rendered above) */}
        {(() => {
          const radky = activeGroup === "reklamace" && ordersCfg.displayMode !== "timeline" && ordersCfg.displayMode !== "status-grouped"
          ? paginatedClaims.map((c) => renderClaimCard(c))
          : ordersCfg.displayMode !== "timeline" && ordersCfg.displayMode !== "status-grouped" && showClaimsInOrdersList
            ? paginatedCombined.map((row) =>
                row.type === "claim"
                  ? renderClaimCard(row.data, "claim-")
                  : renderTicketCard(row.data)
              )
          : ordersCfg.displayMode !== "timeline" && ordersCfg.displayMode !== "status-grouped"
            ? paginatedTickets.map((t) => renderTicketCard(t))
            : null;
          return tabulka && radky && radky.length > 0 ? <TabulkaZakazek husty={husta}>{radky}</TabulkaZakazek> : radky;
        })()}

        {/* Seskupení podle stavu stránkuje jen reklamace; zakázky ukazuje po
            skupinách s vlastním „Zobrazit další“ – stránky by tam nic nedělaly. */}
        {pageSize > 0 && listLength > pageSize && !(ordersCfg.displayMode === "status-grouped" && activeGroup !== "reklamace") && (() => {
          const from = ordersPage * effectivePageSize + 1;
          const to = Math.min((ordersPage + 1) * effectivePageSize, listLength);
          const maxPageButtons = 7;
          const showPageNumbers = totalOrdersPages <= maxPageButtons;
          const getPageNumbers = (): number[] => {
            if (totalOrdersPages <= maxPageButtons) {
              return Array.from({ length: totalOrdersPages }, (_, i) => i);
            }
            const cur = ordersPage;
            const last = totalOrdersPages - 1;
            const pages: number[] = [0];
            if (cur > 2) pages.push(-1);
            for (let i = Math.max(1, cur - 1); i <= Math.min(last - 1, cur + 1); i++) {
              if (!pages.includes(i)) pages.push(i);
            }
            if (cur < last - 2) pages.push(-2);
            if (last > 0 && !pages.includes(last)) pages.push(last);
            return pages;
          };
          const pageNumbers = getPageNumbers();
          const btnBase = {
            minWidth: 36,
            height: 36,
            padding: "0 10px",
            borderRadius: 10,
            border: "1px solid var(--border)",
            background: "var(--panel)",
            color: "var(--text)",
            fontWeight: 600,
            fontSize: 13,
            cursor: "pointer" as const,
            transition: "background 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease",
          };
          const btnDisabled = { opacity: 0.45, cursor: "not-allowed" as const };
          return (
            <div
              className="zk-strankovani"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 16,
                marginTop: 20,
                /* Pruh pod stránkováním: plovoucí „+“ a bublina chatu sedí
                   v pravém dolním rohu přesně přes šipky stránek. Takhle se
                   stránkování doscrolluje nad ně. */
                marginBottom: 72,
                padding: "14px 20px",
                background: "var(--panel)",
                border: "1px solid var(--border)",
                borderRadius: 14,
                boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
                flexWrap: "wrap",
              }}
            >
              <span style={{ fontSize: 13, color: "var(--muted)", fontWeight: 500 }}>
                {activeGroup === "reklamace"
                  ? <Tr t="Zobrazeno <strong>{from}–{to}</strong> z {celkem} reklamací" strong={(o) => <strong style={{ color: "var(--text)", fontWeight: 700 }}>{o}</strong>} from={from} to={to} celkem={listLength} />
                  : <Tr t="Zobrazeno <strong>{from}–{to}</strong> z {celkem} zakázek" strong={(o) => <strong style={{ color: "var(--text)", fontWeight: 700 }}>{o}</strong>} from={from} to={to} celkem={listLength} />}
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <button
                  type="button"
                  aria-label={tr("Předchozí stránka")}
                  onClick={() => setOrdersPage((p) => Math.max(0, p - 1))}
                  disabled={ordersPage === 0}
                  style={{
                    ...btnBase,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    ...(ordersPage === 0 ? btnDisabled : {}),
                  }}
                  onMouseEnter={(e) => { if (ordersPage > 0) { e.currentTarget.style.background = "var(--panel-2)"; e.currentTarget.style.borderColor = "var(--accent)"; e.currentTarget.style.boxShadow = "0 0 0 1px var(--accent)"; } }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = "var(--panel)"; e.currentTarget.style.borderColor = "var(--border)"; e.currentTarget.style.boxShadow = "none"; }}
                >
                  ‹
                </button>
                {showPageNumbers ? (
                  pageNumbers.map((p) => {
                    if (p === -1) return <span key="ell-left" style={{ padding: "0 4px", color: "var(--muted)", fontSize: 12 }}>…</span>;
                    if (p === -2) return <span key="ell-right" style={{ padding: "0 4px", color: "var(--muted)", fontSize: 12 }}>…</span>;
                    const isCurrent = p === ordersPage;
                    return (
                      <button
                        key={p}
                        type="button"
                        aria-label={tr("Stránka {p}", { p: p + 1 })}
                        aria-current={isCurrent ? "page" : undefined}
                        onClick={() => setOrdersPage(p)}
                        style={{
                          ...btnBase,
                          background: isCurrent ? "var(--accent)" : "var(--panel)",
                          color: isCurrent ? "var(--accent-fg)" : "var(--text)",
                          borderColor: isCurrent ? "var(--accent)" : "var(--border)",
                          ...(isCurrent ? { boxShadow: "0 2px 8px var(--accent-glow)" } : {}),
                        }}
                        onMouseEnter={(e) => { if (!isCurrent) { e.currentTarget.style.background = "var(--panel-2)"; e.currentTarget.style.borderColor = "var(--accent)"; } }}
                        onMouseLeave={(e) => { if (!isCurrent) { e.currentTarget.style.background = "var(--panel)"; e.currentTarget.style.borderColor = "var(--border)"; } }}
                      >
                        {p + 1}
                      </button>
                    );
                  })
                ) : (
                  <span style={{ fontSize: 13, color: "var(--muted)", minWidth: 72, textAlign: "center", fontWeight: 600 }}>
                    {ordersPage + 1} / {totalOrdersPages}
                  </span>
                )}
                <button
                  type="button"
                  aria-label={tr("Další stránka")}
                  onClick={() => setOrdersPage((p) => Math.min(totalOrdersPages - 1, p + 1))}
                  disabled={ordersPage >= totalOrdersPages - 1}
                  style={{
                    ...btnBase,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    ...(ordersPage >= totalOrdersPages - 1 ? btnDisabled : {}),
                  }}
                  onMouseEnter={(e) => { if (ordersPage < totalOrdersPages - 1) { e.currentTarget.style.background = "var(--panel-2)"; e.currentTarget.style.borderColor = "var(--accent)"; e.currentTarget.style.boxShadow = "0 0 0 1px var(--accent)"; } }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = "var(--panel)"; e.currentTarget.style.borderColor = "var(--border)"; e.currentTarget.style.boxShadow = "none"; }}
                >
                  ›
                </button>
              </div>
            </div>
          );
        })()}

        {/* Aktivní reklamace: v záložce Aktivní vždy pod zakázkami, všechny
            najednou bez ohledu na stránkování. Reklamací bývá pár a nesmí se
            ztratit na třetí stránce mezi zakázkami. */}
        {activeGroup === "active" && aktivniReklamace.length > 0 && (
          <div data-testid="aktivni-reklamace" style={{ gridColumn: "1 / -1", marginTop: 16, minWidth: 0 }}>
            <SectionHeading size="sm">
              {tr("Aktivní reklamace")}
              <span style={{ marginLeft: 6, fontSize: "var(--text-xs)", color: "var(--muted)", fontWeight: 600 }}>{aktivniReklamace.length}</span>
            </SectionHeading>
            {ordersCfg.displayMode === "status-grouped" ? (
              <ClaimStatusGrouped
                claims={aktivniReklamaceVidet}
                statuses={statuses as any}
                normalizeStatus={normalizeStatus}
                onClickDetail={(id) => { setDetailClaimId(id); setDetailId(null); }}
                statusPickerFor={(c) => <StatusPicker value={c.status ?? ""} statuses={statuses as any} getByKey={getByKey as any} onChange={(next) => setClaimStatus(c.id, next)} size="sm" />}
                printButtonFor={(c) => renderClaimPrintButton(c.id)}
                customOrder={ordersCfg.statusGroupedOrder}
                zvyrazneni={ordersCfg.zvyrazneniStavu}
              />
            ) : tabulka ? (
              <TabulkaZakazek husty={husta}>{aktivniReklamaceVidet.map((c) => renderClaimCard(c, "aktivni-"))}</TabulkaZakazek>
            ) : (
              <div style={{
                display: "grid",
                gridTemplateColumns: ordersCfg.displayMode === "grid" ? "repeat(auto-fill, minmax(min(100%, 280px), 1fr))" : "minmax(min(100%, 260px), 1fr)",
                gap: ordersCfg.displayMode === "grid" ? 12
                  : ordersCfg.displayMode === "compact-extra" || ordersCfg.zvyrazneniStavu === "plne" ? 2
                  : 6,
                minWidth: 0,
              }}>
                {aktivniReklamaceVidet.map((c) => renderClaimCard(c, "aktivni-"))}
              </div>
            )}
            {aktivniReklamace.length > aktivniReklamaceVidet.length && (
              <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 10, flexWrap: "wrap" }}>
                <Button
                  variant="soft"
                  data-testid="aktivni-reklamace-dalsi"
                  onClick={() => setAktivnichReklamaciVidet((n) => n + AKTIVNI_REKLAMACE_DALSI)}
                >
                  {tr("Zobrazit další ({pocet})", { pocet: Math.min(AKTIVNI_REKLAMACE_DALSI, aktivniReklamace.length - aktivniReklamaceVidet.length) })}
                </Button>
                <span style={{ fontSize: "var(--text-xs)", color: "var(--muted)" }}>
                  {tr("Zobrazeno {pocet} z {celkem} · všechny jsou i v záložce Reklamace", { pocet: aktivniReklamaceVidet.length, celkem: aktivniReklamace.length })}
                </span>
              </div>
            )}
          </div>
        )}

        {listLength === 0 && (
          <div
            className="zk-prazdno"
            style={{
              padding: 48,
              borderRadius: "var(--radius-lg)",
              border: "1px solid var(--border)",
              background: "var(--panel)",
              backdropFilter: "var(--blur)",
              WebkitBackdropFilter: "var(--blur)",
              boxShadow: "var(--shadow-soft)",
              textAlign: "center",
              color: "var(--muted)",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 12,
            }}
          >
            {/*
              Prázdný seznam má dvě úplně různé příčiny a nový servis potkává tu
              druhou: buď filtr nic nenašel, nebo servis ještě nic nemá. Do teď
              se v obou případech psalo „neodpovídají filtru“ – zákazník první
              den v aplikaci tak četl, že má něco špatně nastaveného, a hledal
              filtr, který nezapnul.
            */}
            {(() => {
              const jeReklamace = activeGroup === "reklamace";
              const nicNeexistuje = jeReklamace ? zadneReklamace : zadneZakazky;
              return (
                <>
                  <div style={{ fontSize: 48, opacity: 0.5 }}>{jeReklamace ? "—" : <DocumentIcon size={48} />}</div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text)" }}>
                    {nicNeexistuje
                      ? jeReklamace
                        ? tr("Zatím žádné reklamace")
                        : tr("Zatím žádné zakázky")
                      : jeReklamace
                        ? tr("Žádné reklamace neodpovídají filtru")
                        : tr("Žádné zakázky neodpovídají filtru")}
                  </div>
                  <div style={{ fontSize: 13, maxWidth: 460 }}>
                    {nicNeexistuje
                      ? jeReklamace
                        ? tr("Reklamaci založíte tlačítkem „+ Nová reklamace“ nahoře – navazuje na už dokončenou zakázku.")
                        : tr("Začněte příjmem prvního zařízení: jméno, telefon a co je rozbité. Číslo zakázky i doklad k tisku vzniknou samy.")
                      : jeReklamace
                        ? tr("Zkuste změnit vyhledávání nebo vytvořte reklamaci")
                        : tr("Zkuste změnit filtry nebo vytvořte novou zakázku")}
                  </div>
                  {!nicNeexistuje && !jeReklamace && query.trim() !== "" && (activeGroup !== "all" || activeStatusKey) && (
                    // Hledá se jen v otevřené záložce: dokončená zakázka v „Aktivních“ jinak vypadá, že neexistuje.
                    <Button variant="primary" onClick={() => { setActiveStatusKey(null); setActiveGroup("all"); }}>{tr("Hledat ve všech zakázkách")}</Button>
                  )}
                  {nicNeexistuje && !jeReklamace && (
                    // Jiný popis než tlačítko v liště schválně: dvě tlačítka se
                    // stejným názvem na jedné obrazovce se nedají rozlišit ani
                    // odečítačkou, ani testem.
                    <Button variant="primary" onClick={openNewOrder}>{tr("Přijmout první zakázku")}</Button>
                  )}
                </>
              );
            })()}
          </div>
        )}
      </div>
      )}
    </>
  );
}

/**
 * Rychlý filtr „Dlouho ve stavu (N)“: jen zakázky, které ve svém stavu leží
 * déle, než servis nastavil (štítek „V tomto stavu N dní“). N = kolik jich
 * je ve zvolené záložce a stavu. Zapomenuté zakázky jsou vidět červeně.
 */
function FiltrDlouhoVeStavu({ zapnuto, pocet, onChange }: { zapnuto: boolean; pocet: number; onChange: (v: boolean) => void }) {
  const varuje = pocet > 0;
  return (
    <button
      type="button"
      data-tour="orders-dlouho-ve-stavu"
      aria-pressed={zapnuto}
      onClick={() => onChange(!zapnuto)}
      title={zapnuto ? tr("Zrušit filtr – ukázat všechny zakázky") : tr("Ukázat jen zakázky, které jsou ve svém stavu déle, než máte nastavené")}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "8px 12px",
        borderRadius: 12,
        border: `1px solid ${zapnuto ? "var(--danger)" : varuje ? "color-mix(in srgb, var(--danger) 45%, var(--border))" : "var(--border)"}`,
        background: zapnuto ? "var(--danger-soft)" : "var(--panel)",
        color: zapnuto || varuje ? "var(--danger-text)" : "var(--muted)",
        fontSize: 13,
        fontWeight: 600,
        cursor: "pointer",
        fontFamily: "inherit",
        whiteSpace: "nowrap",
      }}
    >
      <ClockIcon size={14} />
      <span>{tr("Dlouho ve stavu ({pocet})", { pocet })}</span>
      {zapnuto && <XIcon size={13} />}
    </button>
  );
}
