import React from "react";
import { useIsNarrow } from "../../hooks/useIsNarrow";
import { RadekMobil } from "./RadekMobil";
import { WrenchIcon } from "./icons";
import { TicketCode, TicketCustomer, TicketDate, TicketDevice } from "./fields";
import { promenneOvladani, promenneRadku, type StylStavu } from "../../lib/zvyrazneniStavu";
import { tr } from "../../i18n/preklad";

export type ReklamaceRadku = {
  id: string;
  code: string;
  created_at?: string | null;
  device_label?: string | null;
  customer_name?: string | null;
  notes?: string | null;
};

/** Odznak, podle kterého se reklamace v seznamu pozná od zakázky. */
function OdznakReklamace({ plna }: { plna: boolean }) {
  return (
    <span
      style={{
        fontSize: "var(--text-xs)", fontWeight: 700, color: plna ? "currentColor" : "var(--reklamace-text)",
        background: "color-mix(in srgb, currentColor 10%, transparent)",
        border: "1px solid color-mix(in srgb, currentColor 35%, transparent)",
        borderRadius: 999, padding: "0 7px", whiteSpace: "nowrap", flexShrink: 0,
      }}
    >
      {tr("Reklamace")}
    </span>
  );
}

/**
 * Řádek reklamace v pohledech seskupených podle stavu.
 *
 * Skládá se ze stejných polí a ve stejném pořadí jako řádek zakázky
 * (kód, datum, zařízení, zákazník, štítek, popis, ovládání) – dřív měla
 * reklamace vlastní řádek s jiným formátem data a jménem odsunutým
 * doprava, takže mezi zakázkami vypadala jako rozházená.
 */
export function RadekReklamaceSkupiny({
  claim,
  statusColor,
  stav,
  onClickDetail,
  statusPicker,
  printButton,
}: {
  claim: ReklamaceRadku;
  statusColor: string;
  stav: StylStavu;
  onClickDetail: (id: string) => void;
  statusPicker: React.ReactNode;
  printButton: React.ReactNode;
}) {
  const uzke = useIsNarrow();
  const popis = claim.notes?.trim() || "";
  if (uzke) {
    return (
      <RadekMobil
        onClick={() => onClickDetail(claim.id)}
        styl={{ ...promenneRadku(stav), border: `1px solid ${stav.ramecek}`, background: stav.pozadi, color: stav.barvaPisma }}
        kod={<TicketCode code={claim.code} dense />}
        datum={claim.created_at ? <TicketDate value={claim.created_at} /> : null}
        cena={null}
        zarizeni={<span style={{ fontWeight: 700, fontSize: "var(--text-sm)", color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{claim.device_label || "—"}</span>}
        info={
          <>
            <span style={{ display: "inline-flex", flexShrink: 0, maxWidth: "55%", minWidth: 0, overflow: "hidden" }}>
              <TicketCustomer name={claim.customer_name || "—"} />
            </span>
            <OdznakReklamace plna={stav.plnaVyplne} />
            {popis && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4, minWidth: 0, overflow: "hidden" }}>
                <WrenchIcon size={10} color="var(--muted)" />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{popis}</span>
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
      onClick={() => onClickDetail(claim.id)}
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
      <TicketCode code={claim.code} dense />
      {claim.created_at && <TicketDate value={claim.created_at} />}
      <div style={{ display: "flex", alignItems: "center", gap: 4, minWidth: 0, overflow: "hidden" }}>
        <TicketDevice label={claim.device_label || "—"} dense iconColor={statusColor} />
      </div>
      <TicketCustomer name={claim.customer_name || "—"} />
      <OdznakReklamace plna={stav.plnaVyplne} />
      <div style={{ display: "flex", alignItems: "center", gap: 4, flex: 1, minWidth: 0, overflow: "hidden" }}>
        {popis && (
          <>
            <WrenchIcon size={10} color="var(--muted)" />
            <span style={{ fontSize: "var(--text-xs)", color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{popis}</span>
          </>
        )}
      </div>
      <div style={{ ...promenneOvladani(stav), display: "flex", alignItems: "center", gap: 4, flexShrink: 0, marginLeft: "auto" }} onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
        {statusPicker}
        {printButton}
      </div>
    </div>
  );
}
