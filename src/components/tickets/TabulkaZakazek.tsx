import React from "react";
import { type TicketCardData, computeFinalPrice, korunami, formatCZDate } from "./types";
import { TicketStitky } from "./fields";
import { promenneOvladani, promenneRadku, stylStavu, type ZvyrazneniStavu } from "../../lib/zvyrazneniStavu";
import { tr } from "../../i18n/preklad";

/**
 * Seznam zakázek v novém vzhledu: tabulka se sloupci.
 *
 * Starý řádek skládá údaje za sebe, jak se vejdou, takže cena, zákazník
 * i stav jsou u každé zakázky jinde a oko musí každý řádek číst znovu.
 * Tady má každý údaj svůj sloupec: číslo, zařízení se závadou, zákazník,
 * štítky, cena a stav jsou pod sebou a dají se přejet pohledem shora dolů.
 *
 * Vykresluje se jen se zapnutým novým vzhledem (Nastavení → Rozhraní)
 * v režimech Seznam a Kompaktní. Síla zvýraznění stavu platí stejně jako
 * ve starém řádku – barvy počítá tatáž funkce `stylStavu`, včetně plné
 * výplně. Styly jsou v `styles/kalibr-zakazky.css`.
 */

type MetaStavu = { bg?: string; label?: string; isFinal?: boolean } | null;

type RadekProps = {
  /** Id zakázky do `data-zakazka-id` – podle něj okno zakázky pozná sousední řádky. */
  zakazkaId?: string;
  kod: string;
  datum?: string | null;
  /** Odznak za číslem (reklamace, nepřečtené SMS). */
  zaKodem?: React.ReactNode;
  /** Odznak před názvem zařízení – do úzkého sloupce s číslem se nevejde. */
  predNazvem?: React.ReactNode;
  zarizeni?: string | null;
  zavada?: string | null;
  zakaznik?: string | null;
  stitky?: React.ReactNode;
  cena?: number;
  meta: MetaStavu;
  zvyrazneni?: ZvyrazneniStavu;
  /** Kompaktní režim: jeden řádek textu místo dvou. */
  husty?: boolean;
  onClick: () => void;
  statusPicker: React.ReactNode;
  printButton?: React.ReactNode;
};

/**
 * Hustota tabulky podle zvoleného zobrazení zakázek. Pořadí výšek řádku musí
 * platit vždy: „Kompaktní extra“ < „Kompaktní“ < „Seznam“ (hlídá
 * TabulkaZakazek.test.tsx a e2e/zakazky-hustota.spec.ts).
 */
export type HustotaTabulky = false | true | "extra";
export function hustotaTabulky(zobrazeni: string): HustotaTabulky {
  return zobrazeni === "compact-extra" ? "extra" : zobrazeni === "compact";
}

export function TabulkaZakazek({ husty, children }: { husty?: HustotaTabulky; children: React.ReactNode }) {
  return (
    <div className="zk-tabulka" data-husty={husty === "extra" ? "extra" : husty ? "" : undefined} role="table" aria-label={tr("Zakázky")}>
      <div className="zk-tabulka__hlavicka" role="row">
        <span role="columnheader">{tr("Číslo")}</span>
        <span role="columnheader">{husty === "extra" ? tr("Zařízení") : tr("Zařízení a závada")}</span>
        <span role="columnheader">{tr("Zákazník")}</span>
        <span role="columnheader" className="zk-tabulka__cena">{tr("Cena")}</span>
        <span role="columnheader">{tr("Stav")}</span>
      </div>
      {children}
    </div>
  );
}

export function RadekTabulky({ kod, datum, zaKodem, predNazvem, zarizeni, zavada, zakaznik, stitky, cena = 0, meta, zvyrazneni = "jemne", onClick, statusPicker, printButton, zakazkaId }: RadekProps) {
  const stav = stylStavu(meta?.bg, zvyrazneni, meta?.isFinal);
  const barva = meta?.bg || "var(--border)";
  return (
    <div
      className="zk-radek"
      role="row"
      tabIndex={0}
      data-plna={stav.plnaVyplne ? "" : undefined}
      data-zakazka-id={zakazkaId}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(); }
      }}
      style={{
        ...promenneRadku(stav),
        ["--zk-stav" as string]: barva,
        /* Bez zvýraznění zůstává řádek neutrální; barvu stavu nese jen proužek. */
        background: zvyrazneni === "zadne" ? undefined : stav.pozadi,
        color: stav.barvaPisma,
      } as React.CSSProperties}
    >
      <span className="zk-radek__kod" role="cell">
        <span className="zk-radek__cislo">{kod}{zaKodem}</span>
        {datum && <span className="zk-radek__datum">{formatCZDate(datum)}</span>}
      </span>
      <span className="zk-radek__zarizeni" role="cell">
        <span className="zk-radek__nazev">{predNazvem}{zarizeni || "—"}</span>
        {zavada && <span className="zk-radek__zavada">{zavada}</span>}
      </span>
      <span className="zk-radek__zakaznik" role="cell">
        <span className="zk-radek__jmeno">{zakaznik || "—"}</span>
        {stitky && <span className="zk-radek__stitky">{stitky}</span>}
      </span>
      <span className="zk-radek__cena" role="cell">{cena > 0 ? korunami(cena) : ""}</span>
      <span
        className="zk-radek__ovladani"
        role="cell"
        style={promenneOvladani(stav) as React.CSSProperties}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {statusPicker}
        {printButton}
      </span>
    </div>
  );
}

/** Odznak nepřečtených SMS hned za číslem zakázky. */
export function OdznakSms({ pocet }: { pocet: number }) {
  if (pocet <= 0) return null;
  return <span className="zk-odznak-sms" title={tr("Nepřečtené SMS: {pocet}", { pocet })}>{pocet > 99 ? "99+" : pocet}</span>;
}

export function RadekZakazky({ ticket: t, smsNeprectene = 0, ...rest }: {
  ticket: TicketCardData;
  smsNeprectene?: number;
} & Pick<RadekProps, "meta" | "zvyrazneni" | "onClick" | "statusPicker" | "printButton">) {
  const stitky = <TicketStitky t={t} />;
  const maStitky = Boolean(t.technik || t.pobocka || t.umisteni || t.faktura || t.vratitZapujcku || t.termin || t.veStavuDni != null);
  return (
    <RadekTabulky
      kod={t.code}
      datum={t.createdAt}
      zaKodem={<OdznakSms pocet={smsNeprectene} />}
      zarizeni={t.deviceLabel}
      zavada={t.requestedRepair || t.issueShort}
      zakaznik={t.customerName}
      stitky={maStitky ? stitky : undefined}
      cena={computeFinalPrice(t)}
      zakazkaId={t.id}
      {...rest}
    />
  );
}

export function RadekReklamace({ claim: c, ...rest }: {
  claim: { code: string; created_at?: string; device_label?: string; customer_name?: string | null; notes?: string | null };
} & Pick<RadekProps, "meta" | "zvyrazneni" | "onClick" | "statusPicker" | "printButton">) {
  return (
    <RadekTabulky
      kod={c.code}
      datum={c.created_at}
      predNazvem={<span className="zk-odznak-reklamace">{tr("Reklamace")}</span>}
      zarizeni={c.device_label}
      zavada={c.notes ? c.notes.slice(0, 120) : null}
      zakaznik={c.customer_name}
      {...rest}
    />
  );
}
