import React, { useMemo } from "react";
import { useIsNarrow } from "../../hooks/useIsNarrow";
import { RadekMobil } from "./RadekMobil";
import type { StatusMeta } from "../../state/StatusesStore";
import { type TicketCardData, computeFinalPrice, korunami } from "./types";
import { TicketCode, TicketCustomer, TicketDate, TicketDevice, TicketStitky } from "./fields";
import { WrenchIcon } from "./icons";
import { seraditSkupinu, useTahRadku, type RucniPoradiSkupin } from "./RucniPoradi";
import { DalsiVeSkupine, useLimitSkupin } from "./limitSkupin";
import { promenneOvladani, promenneRadku, stylStavu, type StylStavu, type ZvyrazneniStavu } from "../../lib/zvyrazneniStavu";
import { tr } from "../../i18n/preklad";

type Props = {
  tickets: TicketCardData[];
  statuses: StatusMeta[];
  normalizeStatus: (raw: any) => string | null;
  onClickDetail: (id: string) => void;
  statusPickerFor: (ticket: TicketCardData, currentStatus: string | null) => React.ReactNode;
  printButtonFor: (ticket: TicketCardData) => React.ReactNode;
  customOrder?: string[];
  smsUnreadByTicketId?: Record<string, number>;
  /** Jak výrazně se propíše barva stavu do řádku. */
  zvyrazneni?: ZvyrazneniStavu;
  /** Ruční pořadí uvnitř stavů (Nastavení → Rozhraní); bez něj výchozí řazení. */
  rucniPoradi?: RucniPoradiSkupin;
};

const smsBadge = (n: number) =>
  n > 0 ? (
    <span style={{ marginLeft: 6, minWidth: 18, height: 18, borderRadius: 9, background: "var(--danger-strong)", color: "#fff", fontSize: "var(--text-xs)", fontWeight: 700, display: "inline-flex", alignItems: "center", justifyContent: "center", padding: "0 5px" }}>
      {n > 99 ? "99+" : n}
    </span>
  ) : null;

function GroupedCard({
  ticket: t,
  statusColor,
  stav,
  currentStatus: _currentStatus,
  onClickDetail,
  statusPicker,
  printButton,
  smsUnread = 0,
}: {
  ticket: TicketCardData;
  statusColor: string;
  stav: StylStavu;
  currentStatus: string | null;
  onClickDetail: (id: string) => void;
  statusPicker: React.ReactNode;
  printButton: React.ReactNode;
  smsUnread?: number;
}) {
  const finalPrice = computeFinalPrice(t);
  const uzke = useIsNarrow();
  if (uzke) {
    return (
      <RadekMobil
        zakazkaId={t.id}
        onClick={() => onClickDetail(t.id)}
        styl={{ ...promenneRadku(stav), border: `1px solid ${stav.ramecek}`, background: stav.pozadi, color: stav.barvaPisma }}
        kod={<TicketCode code={t.code} dense>{smsBadge(smsUnread)}</TicketCode>}
        datum={<TicketDate value={t.createdAt} />}
        cena={finalPrice > 0 ? (
          <span style={{ fontSize: 13, fontWeight: 800, color: stav.plnaVyplne ? "var(--text)" : statusColor, whiteSpace: "nowrap" }}>{korunami(finalPrice)}</span>
        ) : null}
        zarizeni={<span style={{ fontWeight: 700, fontSize: "var(--text-sm)", color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.deviceLabel || "—"}</span>}
        info={
          <>
            {/* Jméno má přednost před popisem opravy – ten se ořízne první. */}
            <span style={{ display: "inline-flex", flexShrink: 0, maxWidth: "55%", minWidth: 0, overflow: "hidden" }}>
              <TicketCustomer name={t.customerName} />
            </span>
            <TicketStitky t={t} />
            {(t.requestedRepair || t.issueShort) && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4, minWidth: 0, overflow: "hidden" }}>
                <WrenchIcon size={10} color="var(--muted)" />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.requestedRepair || t.issueShort}</span>
              </span>
            )}
          </>
        }
        ovladani={
          <>
            <div style={{ ...promenneOvladani(stav), minWidth: 0 }}>{statusPicker}</div>
            <div style={promenneOvladani(stav)}>{printButton}</div>
          </>
        }
      />
    );
  }
  return (
    <div
      className="zk-karta"
      data-zakazka-id={t.id}
      onClick={() => onClickDetail(t.id)}
      style={{
        ...promenneRadku(stav),
        padding: "8px 12px",
        borderRadius: 8,
        border: `1px solid ${stav.ramecek}`,
        background: stav.pozadi,
        color: stav.barvaPisma,
        cursor: "pointer",
        transition: "transform 0.1s ease, box-shadow 0.1s ease",
        display: "flex",
        alignItems: "center",
        /* Bez zalomení řádek nesmrštitelnými prvky (kód, datum, stav, tisk)
           přeteče přes okraj – na telefonu o víc než sto pixelů. */
        flexWrap: "wrap",
        gap: 10,
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.transform = "translateX(3px)";
        e.currentTarget.style.boxShadow = `0 2px 8px ${statusColor}12`;
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.transform = "translateX(0)";
        e.currentTarget.style.boxShadow = "none";
      }}
    >
      <TicketCode code={t.code} dense>{smsBadge(smsUnread)}</TicketCode>
      <TicketDate value={t.createdAt} />
      <div style={{ display: "flex", alignItems: "center", gap: 4, minWidth: 0, overflow: "hidden" }}>
        <TicketDevice label={t.deviceLabel} dense iconColor={statusColor} />
      </div>
      <TicketCustomer name={t.customerName} />
      <TicketStitky t={t} />
      {(t.requestedRepair || t.issueShort) && (
        <div style={{ display: "flex", alignItems: "center", gap: 4, flex: 1, minWidth: 0, overflow: "hidden" }}>
          <WrenchIcon size={10} color="var(--muted)" />
          <span style={{ fontSize: "var(--text-xs)", color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.requestedRepair || t.issueShort}</span>
        </div>
      )}
      {finalPrice > 0 && (
        <span style={{ fontSize: 12, fontWeight: 700, color: stav.plnaVyplne ? "var(--text)" : statusColor, whiteSpace: "nowrap", flexShrink: 0 }}>
          {korunami(finalPrice)}
        </span>
      )}
      <div style={{ ...promenneOvladani(stav), display: "flex", alignItems: "center", gap: 4, flexShrink: 0, marginLeft: "auto" }} onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
        {statusPicker}
        {printButton}
      </div>
    </div>
  );
}

export function TicketStatusGrouped({ tickets, statuses, normalizeStatus, onClickDetail, statusPickerFor, printButtonFor, customOrder, smsUnreadByTicketId = {}, zvyrazneni = "jemne", rucniPoradi }: Props) {
  const obal = useTahRadku(rucniPoradi);
  const { limit, pridej } = useLimitSkupin();
  const groups = useMemo(() => {
    const result: { status: StatusMeta; tickets: TicketCardData[] }[] = [];
    const unassigned: TicketCardData[] = [];

    const orderedStatuses = customOrder && customOrder.length > 0
      ? customOrder
          .map((key) => statuses.find((s) => s.key === key))
          .filter((s): s is StatusMeta => !!s)
      : statuses;

    for (const s of orderedStatuses) {
      const matching = tickets.filter((t) => normalizeStatus(t.status) === s.key);
      if (matching.length > 0) {
        result.push({ status: s, tickets: seraditSkupinu(rucniPoradi, s.key, matching.map((t) => ({ ...t, createdMs: new Date(t.createdAt || 0).getTime() || 0 }))) });
      }
    }

    for (const t of tickets) {
      const st = normalizeStatus(t.status);
      if (st === null || !orderedStatuses.some((s) => s.key === st)) {
        unassigned.push(t);
      }
    }

    if (unassigned.length > 0) {
      result.unshift({
        status: { key: "__unassigned__", label: tr("Bez statusu"), bg: "var(--muted)", isFinal: false },
        tickets: unassigned,
      });
    }

    return result;
  }, [tickets, statuses, normalizeStatus, customOrder, rucniPoradi]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {groups.map(({ status, tickets: groupTickets }) => {
        const color = status.bg || "var(--muted)";
        const stav = stylStavu(status.bg, zvyrazneni, status.isFinal);
        const ids = groupTickets.map((t) => t.id);
        return (
          <div key={status.key}>
            {/* Status section header */}
            <div style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "8px 14px",
              borderRadius: 10,
              background: `${color}10`,
              border: `1px solid ${color}20`,
              marginBottom: 8,
            }}>
              <div style={{ width: 10, height: 10, borderRadius: 5, background: color, boxShadow: `0 0 6px ${color}50` }} />
              <span style={{ fontWeight: 800, fontSize: 14, color: "var(--text)" }}>{status.label}</span>
              <span style={{
                fontSize: 11, fontWeight: 700, color: "var(--text)",
                padding: "2px 8px", borderRadius: 6,
                background: `${color}38`,
              }}>
                {groupTickets.length}
              </span>
            </div>

            {/* Tickets in this group */}
            <div style={{ display: "flex", flexDirection: "column", gap: 4, paddingLeft: 6, borderLeft: `3px solid ${color}25` }}>
              {groupTickets.slice(0, limit(status.key)).map((t, index) => {
                const currentStatus = normalizeStatus(t.status);
                return obal(status.key, ids, index,
                  <GroupedCard
                    key={t.id}
                    ticket={t}
                    statusColor={color}
                    stav={stav}
                    currentStatus={currentStatus}
                    onClickDetail={onClickDetail}
                    statusPicker={statusPickerFor(t, currentStatus)}
                    printButton={printButtonFor(t)}
                    smsUnread={smsUnreadByTicketId[t.id] ?? 0}
                  />,
                );
              })}
              <DalsiVeSkupine zobrazeno={Math.min(limit(status.key), groupTickets.length)} celkem={groupTickets.length} onDalsi={() => pridej(status.key)} />
            </div>
          </div>
        );
      })}
      {groups.length === 0 && (
        <div style={{ padding: 24, textAlign: "center", color: "var(--muted)" }}>{tr("Žádné zakázky")}</div>
      )}
    </div>
  );
}
