import React from "react";
import { type TicketCardData, computeFinalPrice, korunami } from "./types";
import { TicketCode, TicketDate, TicketPobocka, TicketTechnik, TicketUmisteni, TicketFaktura, TicketZapujcka, TicketTermin, TicketDniVeStavu } from "./fields";
import { DeviceIcon, WrenchIcon } from "./icons";
import { promenneOvladani, promenneRadku, stylStavu, type ZvyrazneniStavu } from "../../lib/zvyrazneniStavu";

type Props = {
  ticket: TicketCardData;
  meta: { bg?: string; label?: string; isFinal?: boolean } | null;
  onClick: () => void;
  statusPicker: React.ReactNode;
  printButton?: React.ReactNode;
  /** Jak výrazně se propíše barva stavu do karty. */
  zvyrazneni?: ZvyrazneniStavu;
};

export function TicketCardGrid({ ticket: t, meta, onClick, statusPicker, printButton, zvyrazneni = "jemne" }: Props) {
  const bg = meta?.bg || "var(--border)";
  const finalPrice = computeFinalPrice(t);
  const stav = stylStavu(meta?.bg, zvyrazneni, meta?.isFinal);
  /* Mřížka má vlastní barevnou hlavičku; u „jemné“ a „žádné“ zůstává jen ta.
     U „výrazné“ se vyplní celá karta. */
  const hlavicka = stav.plnaVyplne
    ? { background: "rgba(0,0,0,0.12)", borderBottom: `1px solid ${stav.ramecek}` }
    : { background: `linear-gradient(135deg, ${bg}15, ${bg}06)`, borderBottom: `1px solid ${bg}18` };

  return (
    <div
      className="zk-karta"
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(); }
      }}
      data-zakazka-id={t.id}
      onClick={onClick}
      style={{
        ...promenneRadku(stav),
        textAlign: "left",
        borderRadius: 14,
        border: `1px solid ${stav.ramecek}`,
        background: stav.pozadi,
        cursor: "pointer",
        boxShadow: "0 1px 4px rgba(0,0,0,0.04)",
        transition: "transform 0.15s ease, box-shadow 0.15s ease",
        color: stav.barvaPisma,
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.transform = "translateY(-2px)";
        e.currentTarget.style.boxShadow = `0 8px 24px ${bg}14`;
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.transform = "translateY(0)";
        e.currentTarget.style.boxShadow = "0 1px 4px rgba(0,0,0,0.04)";
      }}
    >
      {/* Status color header */}
      <div style={{
        padding: "8px 12px",
        ...hlavicka,
        display: "flex",
        alignItems: "center",
        gap: 6,
        minWidth: 0,
      }}>
        <TicketCode code={t.code} dense />
        <TicketDate value={t.createdAt} />
      </div>

      <div style={{ padding: "10px 12px", display: "flex", flexDirection: "column", gap: 8, flex: 1, minWidth: 0 }}>
        {/* Device + customer */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 22, height: 22, borderRadius: 6, background: "var(--accent-soft)", color: "var(--accent-citelny, var(--accent))", flexShrink: 0 }}>
            <DeviceIcon size={12} color="currentColor" />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.deviceLabel || "—"}</div>
            <div style={{ fontWeight: 500, fontSize: "var(--text-xs)", color: "var(--muted)", display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>{t.customerName || "—"}<TicketTechnik name={t.technik} /><TicketPobocka label={t.pobocka} /><TicketUmisteni label={t.umisteni} varovani={t.umisteniVaruje} /><TicketFaktura cislo={t.faktura} /><TicketZapujcka nazev={t.vratitZapujcku} /><TicketTermin stav={t.termin} /><TicketDniVeStavu dni={t.veStavuDni} /></div>
          </div>
        </div>

        {/* Repair */}
        {(t.requestedRepair || t.issueShort) && (
          <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11, fontWeight: 600, color: "var(--text)", minWidth: 0 }}>
            <WrenchIcon size={10} color="var(--muted)" />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>{t.requestedRepair || t.issueShort}</span>
          </div>
        )}

        <div style={{ flex: 1 }} />

        {/*
          Patička: stav, tisk a cena. Stav s tiskem dřív seděly v hlavičce
          vedle kódu a data – karta má 280 px a dlouhý název stavu („Napsat
          zákazníkovi“) vytlačil tlačítko tisku za okraj, kde ho overflow
          hidden uřízl. Tady mají celou šířku karty a ovládání je na jednom
          místě ve všech režimech zobrazení.
        */}
        <div
          style={{ display: "flex", alignItems: "center", gap: 6, paddingTop: 8, borderTop: "1px solid var(--border)", minWidth: 0, flexWrap: "wrap" }}
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div style={{ ...promenneOvladani(stav), display: "flex", alignItems: "center", gap: 4, minWidth: 0 }}>
            {statusPicker}
            {printButton}
          </div>
          {finalPrice > 0 && (
            <span style={{ marginLeft: "auto", fontWeight: 700, color: "var(--text)", fontSize: 12, whiteSpace: "nowrap" }}>{korunami(finalPrice)}</span>
          )}
        </div>
      </div>
    </div>
  );
}
