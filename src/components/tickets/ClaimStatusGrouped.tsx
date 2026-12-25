import { RadekReklamaceSkupiny } from "./RadekReklamaceSkupiny";
import React, { useMemo } from "react";
import type { StatusMeta } from "../../state/StatusesStore";
import { stylStavu, type ZvyrazneniStavu } from "../../lib/zvyrazneniStavu";
import { tr } from "../../i18n/preklad";

type ClaimLike = {
  id: string;
  code: string;
  status: string | null;
  created_at?: string | null;
  device_label?: string | null;
  customer_name?: string | null;
  notes?: string | null;
};

type Props = {
  claims: ClaimLike[];
  statuses: StatusMeta[];
  normalizeStatus: (raw: any) => string | null;
  onClickDetail: (id: string) => void;
  statusPickerFor: (claim: ClaimLike) => React.ReactNode;
  printButtonFor: (claim: ClaimLike) => React.ReactNode;
  customOrder?: string[];
  /** Jak výrazně se propíše barva stavu do řádku. */
  zvyrazneni?: ZvyrazneniStavu;
};

export function ClaimStatusGrouped({ claims, statuses, normalizeStatus, onClickDetail, statusPickerFor, printButtonFor, customOrder, zvyrazneni = "jemne" }: Props) {
  const groups = useMemo(() => {
    const result: { status: StatusMeta; claims: ClaimLike[] }[] = [];
    const unassigned: ClaimLike[] = [];

    const orderedStatuses = customOrder && customOrder.length > 0
      ? customOrder
          .map((key) => statuses.find((s) => s.key === key))
          .filter((s): s is StatusMeta => !!s)
      : statuses;

    for (const s of orderedStatuses) {
      const matching = claims.filter((c) => normalizeStatus(c.status) === s.key);
      if (matching.length > 0) {
        result.push({ status: s, claims: matching });
      }
    }

    for (const c of claims) {
      const st = normalizeStatus(c.status);
      if (st === null || !orderedStatuses.some((s) => s.key === st)) {
        unassigned.push(c);
      }
    }

    if (unassigned.length > 0) {
      result.unshift({
        status: { key: "__unassigned__", label: tr("Bez statusu"), bg: "var(--muted)", isFinal: false },
        claims: unassigned,
      });
    }

    return result;
  }, [claims, statuses, normalizeStatus, customOrder]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {groups.map(({ status, claims: groupClaims }) => {
        const color = status.bg || "var(--muted)";
        const stav = stylStavu(status.bg, zvyrazneni, status.isFinal);
        return (
          <div key={status.key}>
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
                {groupClaims.length}
              </span>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 4, paddingLeft: 6, borderLeft: `3px solid ${color}25` }}>
              {groupClaims.map((c) => (
                <RadekReklamaceSkupiny
                  key={c.id}
                  claim={c}
                  statusColor={color}
                  stav={stav}
                  onClickDetail={onClickDetail}
                  statusPicker={statusPickerFor(c)}
                  printButton={printButtonFor(c)}
                />
              ))}
            </div>
          </div>
        );
      })}
      {groups.length === 0 && (
        <div style={{ padding: 24, textAlign: "center", color: "var(--muted)" }}>{tr("Žádné reklamace")}</div>
      )}
    </div>
  );
}
