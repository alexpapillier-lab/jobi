import { PoleCastky } from "../ui/PoleCastky";
import { useState } from "react";
import { RepairPicker } from "./RepairPicker";
import { XIcon } from "../icons";
import type { QuoteItem } from "../../lib/portal";
import type { DeviceRepair } from "../../lib/catalogStorage";
import { castkaSlevy, konecnaCena, korunami, type TypSlevy } from "../../lib/slevaZakazky";
import { tr } from "../../i18n/preklad";

/**
 * Rozpis cenové nabídky.
 *
 * Nabídka byla dřív jedna částka a zákazník u ní neviděl, za co platí.
 * Tady se skládá z ceníku (opravy k danému zařízení) nebo ručně, ceny jdou
 * u každé položky přepsat – ceníková cena je návrh, ne dogma.
 *
 * Součet se nikde neukládá zvlášť, počítá se z položek; volající ho posílá
 * do `quote_amount`, ze kterého čte portál, SMS i faktura.
 */
export function soucetPolozek(items: QuoteItem[]): number {
  return items.reduce((sum, i) => sum + (Number(i.price) || 0), 0);
}

/** Řádek slevy mezi položkami a celkovou cenou. */
export function RadekSlevy({ sleva }: { sleva: number }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: "var(--text-sm)", color: "var(--muted)" }}>
      <span>{tr("Sleva")}</span>
      <span style={{ whiteSpace: "nowrap" }}>−{korunami(sleva)}</span>
    </div>
  );
}

function noveId(): string {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function QuoteBuilder({
  items,
  onChange,
  availableRepairs = [],
  slevaTyp = null,
  slevaHodnota,
}: {
  items: QuoteItem[];
  onChange: (items: QuoteItem[]) => void;
  availableRepairs?: DeviceRepair[];
  /** Sleva zakázky: zákazník má schvalovat cenu, kterou opravdu zaplatí. */
  slevaTyp?: TypSlevy;
  slevaHodnota?: number;
}) {
  const soucet = soucetPolozek(items);
  const sleva = castkaSlevy(soucet, slevaTyp, slevaHodnota);
  const [vybranaOprava, setVybranaOprava] = useState("");
  const [rucniNazev, setRucniNazev] = useState("");
  const [rucniCena, setRucniCena] = useState("");

  const border = "1px solid var(--border)";
  const vstup = {
    padding: "8px 10px",
    borderRadius: 8,
    border,
    background: "var(--panel)",
    color: "var(--text)",
    fontSize: 13,
    fontFamily: "inherit",
    minWidth: 0,
  } as const;

  const pridatZCeniku = (repairId: string) => {
    const r = availableRepairs.find((x) => x.id === repairId);
    if (!r) return;
    onChange([
      ...items,
      {
        id: noveId(),
        name: r.name,
        price: r.price || 0,
        costs: r.costs,
        estimatedTime: r.estimatedTime,
        productIds: r.productIds,
        repairId: r.id,
        type: "selected",
      },
    ]);
    setVybranaOprava("");
  };

  const pridatRucne = () => {
    const nazev = rucniNazev.trim();
    if (!nazev) return;
    const cena = Number(rucniCena.replace(/\s/g, "").replace(",", "."));
    onChange([...items, { id: noveId(), name: nazev, price: Number.isFinite(cena) ? cena : 0, type: "manual" }]);
    setRucniNazev("");
    setRucniCena("");
  };

  const upravit = (id: string, zmena: Partial<QuoteItem>) => {
    onChange(items.map((i) => (i.id === id ? { ...i, ...zmena } : i)));
  };

  return (
    <div style={{ display: "grid", gap: 10 }}>
      {items.length > 0 && (
        <div style={{ display: "grid", gap: 6 }}>
          {items.map((polozka) => (
            <div
              key={polozka.id}
              style={{
                // Na úzké kartě spadne cena pod název, jinak z něj na telefonu zbylo pár písmen.
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "flex-end",
                gap: 8,
                alignItems: "center",
              }}
            >
              <input
                type="text"
                value={polozka.name}
                onChange={(e) => upravit(polozka.id, { name: e.target.value })}
                aria-label={tr("Název položky")}
                title={polozka.name}
                style={{ ...vstup, flex: "1 1 180px", minWidth: 0 }}
              />
              <PoleCastky
                value={polozka.price ?? 0}
                onChange={(e) => upravit(polozka.id, { price: Number(e.target.value) || 0 })}
                aria-label={tr("Cena položky {name}", { name: polozka.name })}
                style={{ ...vstup, textAlign: "right", flex: "0 0 110px", width: 110, minWidth: 0 }}
              />
              <button
                type="button"
                onClick={() => onChange(items.filter((i) => i.id !== polozka.id))}
                aria-label={tr("Odebrat {name}", { name: polozka.name })}
                title={tr("Odebrat položku")}
                style={{
                  flexShrink: 0,
                  width: 28,
                  height: 28,
                  display: "grid",
                  placeItems: "center",
                  borderRadius: 8,
                  border,
                  background: "var(--panel-2)",
                  color: "var(--muted)",
                  cursor: "pointer",
                }}
              >
                <XIcon size={13} />
              </button>
            </div>
          ))}
          {sleva > 0 && <RadekSlevy sleva={sleva} />}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              paddingTop: 6,
              borderTop: border,
              fontSize: 13,
              fontWeight: 800,
              color: "var(--text)",
            }}
          >
            <span>{tr("Celkem")}</span>
            <span>{korunami(konecnaCena(soucet, slevaTyp, slevaHodnota))}</span>
          </div>
        </div>
      )}

      {availableRepairs.length > 0 && (
        <RepairPicker
          value={vybranaOprava}
          repairs={availableRepairs.map((r) => ({ id: r.id, name: r.name, price: r.price || 0 }))}
          placeholder={tr("Přidat z ceníku…")}
          onChange={pridatZCeniku}
        />
      )}

      {/*
        Dřív to byl grid „1fr 110px auto". Na telefonu měla cena napevno
        110 px a tlačítko svou šířku, takže na název položky zbylo 86 px –
        míň než na cenu, přitom se do něj píše text.

        Flex se zalomením se řídí skutečně dostupnou šířkou, ne šířkou okna:
        na úzké kartě spadne cena s tlačítkem pod název, na široké zůstanou
        všechny tři na jednom řádku. Rozhodovat to podle useIsNarrow by
        nešlo – na tabletu je okno úzké, ale karta má místa dost.
      */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <input
          type="text"
          value={rucniNazev}
          onChange={(e) => setRucniNazev(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              pridatRucne();
            }
          }}
          placeholder={tr("Vlastní položka")}
          aria-label={tr("Název vlastní položky")}
          style={{ ...vstup, flex: "1 1 160px", minWidth: 0 }}
        />
        <PoleCastky
          value={rucniCena}
          onChange={(e) => setRucniCena(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              pridatRucne();
            }
          }}
          placeholder={tr("Kč")}
          aria-label={tr("Cena vlastní položky")}
          style={{ ...vstup, textAlign: "right", flex: "1 1 110px", minWidth: 0, maxWidth: 160 }}
        />
        <button
          type="button"
          onClick={pridatRucne}
          disabled={!rucniNazev.trim()}
          style={{
            padding: "8px 14px",
            borderRadius: 8,
            border,
            background: rucniNazev.trim() ? "var(--panel-2)" : "var(--panel)",
            color: rucniNazev.trim() ? "var(--text)" : "var(--muted)",
            fontSize: 13,
            fontWeight: 700,
            cursor: rucniNazev.trim() ? "pointer" : "not-allowed",
            whiteSpace: "nowrap",
          }}
        >
          {tr("Přidat")}
        </button>
      </div>
    </div>
  );
}
