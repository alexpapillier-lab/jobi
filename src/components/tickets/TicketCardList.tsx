import React from "react";
import { type TicketCardData, computeFinalPrice, korunami } from "./types";
import { TicketCode, TicketDate, TicketDevice, TicketCustomer, TicketRepair, MetaSeparator, TicketPobocka, TicketTechnik, TicketUmisteni, TicketFaktura, TicketZapujcka, TicketTermin, TicketDniVeStavu } from "./fields";
import { promenneOvladani, promenneRadku, stylStavu, type ZvyrazneniStavu } from "../../lib/zvyrazneniStavu";

type Props = {
  ticket: TicketCardData;
  meta: { bg?: string; label?: string; isFinal?: boolean } | null;
  onClick: () => void;
  statusPicker: React.ReactNode;
  printButton?: React.ReactNode;
  /** Jak výrazně se propíše barva stavu do řádku. */
  zvyrazneni?: ZvyrazneniStavu;
};

export function TicketCardList({ ticket: t, meta, onClick, statusPicker, printButton, zvyrazneni = "jemne" }: Props) {
  const bg = meta?.bg || "var(--border)";
  const finalPrice = computeFinalPrice(t);
  /* Barva stavu se dřív propsala jen do 4px proužku a orámování na 19 %,
     takže se stav dal přečíst až z odznaku na pravém okraji. */
  const stav = stylStavu(meta?.bg, zvyrazneni, meta?.isFinal);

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
        padding: 0,
        borderRadius: 10,
        border: `1px solid ${stav.ramecek}`,
        background: stav.pozadi,
        cursor: "pointer",
        boxShadow: "0 1px 2px rgba(0,0,0,0.03)",
        transition: "transform 0.12s ease, box-shadow 0.12s ease, border-color 0.12s ease",
        color: stav.barvaPisma,
        position: "relative",
        overflow: "hidden",
        display: "flex",
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.transform = "translateY(-1px)";
        e.currentTarget.style.boxShadow = `0 4px 14px ${bg}14`;
        e.currentTarget.style.borderColor = stav.ramecek;
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.transform = "translateY(0)";
        e.currentTarget.style.boxShadow = "0 1px 2px rgba(0,0,0,0.03)";
        e.currentTarget.style.borderColor = stav.ramecek;
      }}
    >
      <div style={{ width: stav.sirkaProuzku, background: bg, flexShrink: 0, borderRadius: "10px 0 0 10px" }} />

      {/*
        Jeden řádek na zakázku.

        Dřív to byly dva: na prvním kód, datum, zařízení a zákazník,
        na druhém oprava a cena. Mezi jménem zákazníka a stavem přitom
        zůstávalo několik set pixelů prázdna, zatímco oprava kvůli tomu
        zabírala celou další výšku řádku.

        Teď oprava sedí v tom volném středu a roztahuje se podle místa;
        když se nevejde, zkrátí se třemi tečkami. Na velké obrazovce se
        tím vejde zhruba dvakrát tolik zakázek.
      */}
      {/*
        flexWrap kvůli úzkým obrazovkám: řádek má kvůli nesmrštitelným
        prvkům minimum kolem 586 px, takže se na telefonu neveešel a ořízl
        se – přetečení je skryté, takže se k obsahu nedalo ani doscrollovat.
        Na širokém displeji se nic nemění, zalomí se to teprve když to jinak
        nejde.
      */}
      <div style={{ flex: 1, minWidth: 0, padding: "var(--space-2) var(--space-3)", display: "flex", alignItems: "center", gap: "var(--space-2)", minHeight: 24, flexWrap: "wrap" }}>
        <TicketCode code={t.code} />
        <TicketDate value={t.createdAt} />
        <MetaSeparator />
        <TicketDevice label={t.deviceLabel} />
        <TicketCustomer name={t.customerName} />
        <TicketTechnik name={t.technik} />
        <TicketPobocka label={t.pobocka} /><TicketUmisteni label={t.umisteni} varovani={t.umisteniVaruje} /><TicketFaktura cislo={t.faktura} /><TicketZapujcka nazev={t.vratitZapujcku} /><TicketTermin stav={t.termin} /><TicketDniVeStavu dni={t.veStavuDni} />

        {/* Volný střed: oprava se roztáhne podle dostupného místa */}
        <div style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", overflow: "hidden" }}>
          <TicketRepair text={t.requestedRepair || t.issueShort} />
        </div>

        {/*
          Cena je barvou textu, ne stavu. Dřív používala barvu stavu (bg),
          jenže stavové barvy mají na světlém pozadí kontrast jen 2,1–3,5:1
          – měřeno v jobi-interni:docs/AUDIT_UI_2026-09.md. Na tečku u stavu stačí,
          na částku ne. Navíc cena se stavem nesouvisí.
        */}
        {finalPrice > 0 && (
          <span style={{ fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--text)", whiteSpace: "nowrap", flexShrink: 0 }}>
            {korunami(finalPrice)}
          </span>
        )}
        <div style={{ ...promenneOvladani(stav), display: "flex", alignItems: "center", gap: "var(--space-1)", flexShrink: 0, marginLeft: "auto" }} onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
          {statusPicker}
          {printButton}
        </div>
      </div>
    </div>
  );
}
