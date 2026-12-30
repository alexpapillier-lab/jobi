import { PoleCastky } from "../ui/PoleCastky";
import { hledac } from "../../lib/bezDiakritiky";
import { useState, useEffect, useRef } from "react";
import { ctiCisloZPole } from "../../lib/ciselnaPole";
import { formatCurrency } from "../../lib/invoiceMath";
import { showToast } from "../Toast";
import { type DevicesData, type InventoryData } from "../../lib/catalogStorage";
import { type PerformedRepair } from "./types";
import { technikPrace } from "../../lib/rootOwner";
import { tr } from "../../i18n/preklad";
import { cisloText, kcText } from "../../i18n/format";

export function PerformedRepairItem({
  repair,
  onRemove,
  onUpdatePrice,
  onUpdateCosts,
  onUpdateTime,
  onUpdateProducts,
  onUpdateFields,
  onUlozDoCeniku,
  devicesData,
  inventoryData,
  odmenaMozna = false,
  opravyZarizeni,
}: {
  repair: PerformedRepair;
  onRemove: (repairId: string) => void;
  onUpdatePrice: (repairId: string, price: number) => void;
  onUpdateCosts: (repairId: string, costs: number) => void;
  onUpdateTime: (repairId: string, estimatedTime: number) => void;
  onUpdateProducts: (repairId: string, productIds: string[]) => void;
  /** Hodinová práce: hodiny, sazba a technik se ukládají naráz (cena se z nich počítá). */
  onUpdateFields?: (repairId: string, fields: Partial<PerformedRepair>) => void;
  /** Zapíše hodnoty i do ceníku servisu (databáze). Bez něj se nabídne jen uložení na zakázku. */
  onUlozDoCeniku?: (catalogId: string, h: { price: number; costs?: number; estimatedTime: number; productIds?: string[] }) => void;
  devicesData?: DevicesData;
  inventoryData?: InventoryData;
  /** Na opravu sedí pravidlo odměn – ukázat přepínač „nabídnuto navíc“. */
  odmenaMozna?: boolean;
  /** Opravy z ceníku pro zařízení této zakázky – ručně napsaná oprava se podle názvu hledá jen v nich. */
  opravyZarizeni?: ReadonlyArray<{ id: string; name: string }>;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [priceValue, setPriceValue] = useState(String(repair.price || 0));
  const [costsValue, setCostsValue] = useState(String(repair.costs || 0));
  const [timeValue, setTimeValue] = useState(String(repair.estimatedTime || 0));
  const [productSearch, setProductSearch] = useState("");
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>(repair.productIds || []);

  useEffect(() => {
    if (!isEditing) {
      setPriceValue(String(repair.price || 0));
      setCostsValue(String(repair.costs || 0));
      setTimeValue(String(repair.estimatedTime || 0));
      setSelectedProductIds(repair.productIds || []);
    }
  }, [repair.price, repair.costs, repair.estimatedTime, repair.productIds, isEditing]);

  /**
   * Hodnoty z polí úprav uloží k zakázce. Nepochopenou částku neuloží
   * (dřív se z ní stala 0 Kč) – ohlásí ji a úprava zůstane otevřená.
   */
  const ulozitProZakazku = (tise = false): { price: number; costs: number; time: number } | null => {
    const price = ctiCisloZPole(priceValue);
    const costs = ctiCisloZPole(costsValue);
    const time = ctiCisloZPole(timeValue);
    if (price === null || costs === null || time === null) {
      if (!tise) showToast(price === null ? tr("Cena není číslo – opravte ho a uložte znovu.") : costs === null ? tr("Náklady není číslo – opravte ho a uložte znovu.") : tr("Čas není číslo – opravte ho a uložte znovu."), "error");
      return null;
    }
    const cas = Math.round(time);
    if (price !== (repair.price || 0)) onUpdatePrice(repair.id, price);
    if (costs !== (repair.costs || 0)) onUpdateCosts(repair.id, costs);
    if (cas !== (repair.estimatedTime || 0)) onUpdateTime(repair.id, cas);
    if (selectedProductIds.join("|") !== (repair.productIds || []).join("|")) onUpdateProducts(repair.id, selectedProductIds);
    return { price, costs, time: cas };
  };

  /* Rozepsaná úprava se neztratí: zavřený detail (komponenta zmizí) uloží,
     co je v polích, stejně jako tlačítko „Uložit pouze pro zakázku“. Dřív
     změněná cena bez kliknutí na Uložit tiše zmizela. */
  const ulozitRef = useRef<{ edituje: boolean; uloz: () => void }>({ edituje: false, uloz: () => {} });
  useEffect(() => {
    ulozitRef.current = { edituje: isEditing, uloz: () => { ulozitProZakazku(true); } };
  });
  useEffect(() => () => {
    if (ulozitRef.current.edituje) ulozitRef.current.uloz();
  }, []);

  /** Enter v poli = Uložit pouze pro zakázku. */
  const naEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (!ulozitProZakazku()) return;
    setIsEditing(false);
    showToast(tr("Uloženo"), "success");
  };

  /* Podle názvu jen mezi opravami téhož zařízení: „Výměna displeje“ je u každého
     modelu a „Uložit i do ceníku“ by přepsalo cenu u prvního, který se najde. */
  const idZCeniku = repair.repairId ?? opravyZarizeni?.find((r) => r.name === repair.name)?.id;
  const catalogRepair = idZCeniku ? devicesData?.repairs.find((r) => r.id === idZCeniku) : undefined;

  // Get available products for autocomplete
  const availableProducts = inventoryData?.products || [];

  const border = "1px solid var(--border)";

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        padding: 10,
        borderRadius: 10,
        background: "var(--panel-2)",
        border,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 700, fontSize: 13, color: "var(--text)" }}>{repair.name}</div>
          {repair.type === "selected" && (
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>{tr("Z katalogu")}</div>
          )}
          {repair.type === "hourly" && (
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
              {tr("Hodinová práce · {hodiny} h × {sazba}/h", { hodiny: cisloText(repair.hodiny ?? 0), sazba: kcText(repair.sazba ?? 0) })}{technikPrace(repair) ? ` · ${technikPrace(repair)}` : ""}
            </div>
          )}
          {/* Odměny týmu: prémie je jen za opravu nabídnutou navíc, ne za tu, se kterou zákazník přišel. */}
          {odmenaMozna && onUpdateFields && (
            <button
              type="button"
              onClick={() => onUpdateFields(repair.id, { nabidnuto: !repair.nabidnuto })}
              title={repair.nabidnuto ? tr("Oprava nabídnutá zákazníkovi navíc – počítá se do odměn. Kliknutím zrušíte.") : tr("Zatím se do odměn nepočítá. Kliknutím označíte jako nabídnutou zákazníkovi navíc – odměna se připíše podle nastavení odměn (výchozí po vydání zakázky).")}
              aria-pressed={!!repair.nabidnuto}
              style={{ marginTop: 4, display: "inline-flex", alignItems: "center", gap: 5, padding: "2px 8px", borderRadius: 999, border: `1px solid ${repair.nabidnuto ? "var(--accent)" : "var(--border)"}`, background: repair.nabidnuto ? "var(--accent-soft)" : "transparent", color: repair.nabidnuto ? "var(--accent-citelny, var(--accent))" : "var(--muted)", fontSize: 11, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
            >
              {repair.nabidnuto ? tr("✓ Nabídnuto navíc") : tr("Nabídnuto navíc?")}
            </button>
          )}
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          {!isEditing && (
            <button
              onClick={() => setIsEditing(true)}
              style={{
                padding: "6px 10px",
                borderRadius: 8,
                border,
                background: "var(--panel)",
                color: "var(--text)",
                fontWeight: 700,
                cursor: "pointer",
                fontSize: 12,
              }}
            >
              {tr("Upravit")}
            </button>
          )}
          <button
            onClick={() => onRemove(repair.id)}
            style={{
              padding: "6px 10px",
              borderRadius: 8,
              border,
              background: "var(--panel)",
              color: "var(--text)",
              fontWeight: 700,
              cursor: "pointer",
              fontSize: 12,
            }}
          >
            {tr("Odstranit")}
          </button>
        </div>
      </div>
      {isEditing && repair.type === "hourly" ? (
        <HodinovaPraceUprava
          repair={repair}
          onUlozit={(fields) => {
            onUpdateFields?.(repair.id, fields);
            setIsEditing(false);
            showToast(tr("Uloženo"), "success");
          }}
          onZrusit={() => setIsEditing(false)}
        />
      ) : isEditing ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {/* Price */}
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, color: "var(--muted)" }}>{tr("Cena (Kč):")}</label>
            <input
              type="text"
              inputMode="decimal"
              aria-label={tr("Cena (Kč)")}
              onKeyDown={naEnter}
              value={priceValue}
              onChange={(e) => setPriceValue(e.target.value)}
              style={{
                padding: "8px 10px",
                borderRadius: 6,
                border,
                background: "var(--panel)",
                color: "var(--text)",
                fontSize: 13,
              }}
            />
          </div>

          {/* Costs */}
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, color: "var(--muted)" }}>{tr("Náklady (Kč):")}</label>
            <input
              type="text"
              inputMode="decimal"
              aria-label={tr("Náklady (Kč)")}
              onKeyDown={naEnter}
              value={costsValue}
              onChange={(e) => setCostsValue(e.target.value)}
              style={{
                padding: "8px 10px",
                borderRadius: 6,
                border,
                background: "var(--panel)",
                color: "var(--text)",
                fontSize: 13,
              }}
            />
          </div>

          {/* Time */}
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, color: "var(--muted)" }}>{tr("Čas (min):")}</label>
            <input
              type="text"
              inputMode="numeric"
              aria-label={tr("Čas (min)")}
              onKeyDown={naEnter}
              value={timeValue}
              onChange={(e) => setTimeValue(e.target.value)}
              style={{
                padding: "8px 10px",
                borderRadius: 6,
                border,
                background: "var(--panel)",
                color: "var(--text)",
                fontSize: 13,
              }}
            />
          </div>

          {/* Products */}
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, color: "var(--muted)" }}>{tr("Produkty:")}</label>
            <div style={{ position: "relative" }}>
              <input
                placeholder={tr("Hledat produkt…")}
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  border,
                  background: "var(--panel)",
                  color: "var(--text)",
                  fontSize: 13,
                  width: "100%",
                }}
              />
              {productSearch && (
                <div style={{ position: "absolute", top: "100%", left: 0, right: 0, zIndex: 1000, background: "var(--panel)", border, borderRadius: 8, marginTop: 4, maxHeight: 200, overflowY: "auto" }}>
                  {availableProducts
                    .filter((p) =>
                      hledac(productSearch)(p.name) &&
                      !selectedProductIds.includes(p.id)
                    )
                    .slice(0, 10)
                    .map((p) => (
                      <div
                        key={p.id}
                        onClick={() => {
                          setSelectedProductIds((prev) => [...prev, p.id]);
                          setProductSearch("");
                        }}
                        style={{
                          padding: "8px 12px",
                          cursor: "pointer",
                          fontSize: 13,
                          borderBottom: border,
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.background = "var(--accent-soft)";
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = "transparent";
                        }}
                      >
                        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                          <div style={{ fontWeight: 600 }}>{p.name} {p.sku && `(${p.sku})`}</div>
                          {p.modelIds.length > 0 && (
                            <div style={{ fontSize: 11, color: "var(--muted)" }}>
                              {tr("Modely: {modely}", { modely: p.modelIds.map((mid) => {
                                const model = devicesData?.models.find((m) => m.id === mid);
                                return model?.name;
                              }).filter(Boolean).join(", ") })}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </div>
            {selectedProductIds.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {selectedProductIds.map((pid) => {
                  const product = availableProducts.find((p) => p.id === pid);
                  if (!product) return null;
                  return (
                    <div
                      key={pid}
                      style={{
                        padding: "4px 10px",
                        background: "var(--accent-soft)",
                        borderRadius: 6,
                        fontSize: 12,
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      <span>{product.name}</span>
                      <button
                        onClick={() => {
                          setSelectedProductIds((prev) => prev.filter((id) => id !== pid));
                        }}
                        style={{
                          background: "none",
                          border: "none",
                          color: "var(--accent-pismo, var(--accent))",
                          cursor: "pointer",
                          fontSize: 14,
                          padding: 0,
                          width: 16,
                          height: 16,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        ×
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Action buttons */}
          <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
            {catalogRepair && onUlozDoCeniku ? (
              <>
                <button
                  onClick={() => {
                    const h = ulozitProZakazku();
                    if (!h) return;
                    setIsEditing(false);
                    showToast(tr("Uloženo"), "success");
                  }}
                  style={{
                    padding: "8px 12px",
                    borderRadius: 6,
                    border,
                    background: "var(--panel)",
                    color: "var(--text)",
                    fontWeight: 700,
                    cursor: "pointer",
                    fontSize: 12,
                    flex: 1,
                  }}
                >
                  {tr("Uložit pouze pro zakázku")}
                </button>
                <button
                  onClick={() => {
                    const h = ulozitProZakazku();
                    if (!h) return;
                    setIsEditing(false);
                    onUlozDoCeniku?.(catalogRepair.id, { price: h.price ?? catalogRepair.price, costs: h.costs, estimatedTime: h.time ?? catalogRepair.estimatedTime, productIds: selectedProductIds });
                  }}
                  style={{
                    padding: "8px 12px",
                    borderRadius: 6,
                    border: "1px solid var(--accent)",
                    background: "var(--accent-soft)",
                    color: "var(--accent-citelny, var(--accent))",
                    fontWeight: 700,
                    cursor: "pointer",
                    fontSize: 12,
                    flex: 1,
                  }}
                >
                  {tr("Uložit i do ceníku")}
                </button>
              </>
            ) : (
              <button
                onClick={() => {
                  const h = ulozitProZakazku();
                  if (!h) return;
                  setIsEditing(false);
                  showToast(tr("Uloženo"), "success");
                }}
                style={{
                  padding: "8px 12px",
                  borderRadius: 6,
                  border: "none",
                  background: "var(--accent)",
                  color: "var(--accent-fg)",
                  fontWeight: 700,
                  cursor: "pointer",
                  fontSize: 12,
                  flex: 1,
                }}
              >
                {tr("Uložit")}
              </button>
            )}
            <button
              onClick={() => {
                setIsEditing(false);
                setPriceValue(String(repair.price || 0));
                setCostsValue(String(repair.costs || 0));
                setTimeValue(String(repair.estimatedTime || 0));
                setSelectedProductIds(repair.productIds || []);
                setProductSearch("");
              }}
              style={{
                padding: "8px 12px",
                borderRadius: 6,
                border,
                background: "var(--panel)",
                color: "var(--text)",
                fontWeight: 700,
                cursor: "pointer",
                fontSize: 12,
              }}
            >
              {tr("Zrušit")}
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>{tr("Cena:")}</span>
            <span style={{ fontWeight: 700, fontSize: 13, color: "var(--text)" }}>
              {repair.price !== undefined ? formatCurrency(repair.price) : tr("Neuvedeno")}
            </span>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>{tr("Náklady:")}</span>
            <span style={{ fontWeight: 700, fontSize: 13, color: "var(--text)" }}>
              {repair.costs !== undefined ? formatCurrency(repair.costs) : tr("Neuvedeno")}
            </span>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>{tr("Čas:")}</span>
            <span style={{ fontWeight: 700, fontSize: 13, color: "var(--text)" }}>
              {repair.estimatedTime !== undefined ? tr("{estimatedTime} min", { estimatedTime: repair.estimatedTime }) : tr("Neuvedeno")}
            </span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>{tr("Produkty:")}</span>
            {selectedProductIds.length > 0 ? (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {selectedProductIds.map((pid) => {
                  const product = availableProducts.find((p) => p.id === pid);
                  return product ? (
                    <span key={pid} style={{ fontSize: 12, color: "var(--text)" }}>
                      {product.name}
                    </span>
                  ) : null;
                })}
              </div>
            ) : (
              <span style={{ fontSize: 12, color: "var(--muted)" }}>{tr("Neuvedeno")}</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ========================
// PerformedRepairAdder Component
// ========================

/** Úprava hodinové práce: hodiny, sazba, technik; cena a čas se dopočítají. */
function HodinovaPraceUprava({
  repair,
  onUlozit,
  onZrusit,
}: {
  repair: PerformedRepair;
  onUlozit: (fields: Partial<PerformedRepair>) => void;
  onZrusit: () => void;
}) {
  const [hodiny, setHodiny] = useState(String(repair.hodiny ?? 1));
  const [sazba, setSazba] = useState(String(repair.sazba ?? 0));
  const [technik, setTechnik] = useState(repair.technik ?? "");
  const h = parseFloat(hodiny.replace(",", ".")) || 0;
  const sz = parseFloat(sazba.replace(",", ".")) || 0;
  const cena = Math.round(h * sz * 100) / 100;
  const border = "1px solid var(--border)";
  const input: React.CSSProperties = { padding: "8px 10px", borderRadius: 8, border, background: "var(--panel)", color: "var(--text)", fontSize: 13, fontFamily: "inherit", width: "100%" };
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 120px), 1fr))", gap: 8 }}>
        <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" }}>
          {tr("Hodiny")}
          <PoleCastky nezaporna value={hodiny} onChange={(e) => setHodiny(e.target.value)} style={input} />
        </label>
        <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" }}>
          {tr("Sazba (Kč/h)")}
          <PoleCastky nezaporna value={sazba} onChange={(e) => setSazba(e.target.value)} style={input} />
        </label>
        <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" }}>
          {tr("Technik")}
          <input type="text" value={technik} onChange={(e) => setTechnik(e.target.value)} style={input} />
        </label>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 13, color: "var(--muted)" }}>= {formatCurrency(cena)}</span>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            onClick={() => onUlozit({
              hodiny: h,
              sazba: sz,
              technik: technik.trim() || undefined,
              // Účet patří ke jménu: po přepsání technika by se práce ve statistikách dál počítala původnímu.
              ...(technik.trim() !== (repair.technik ?? "").trim() ? { technikUserId: undefined } : {}),
              price: cena,
              estimatedTime: Math.round(h * 60),
            })}
            disabled={!(h > 0 && sz > 0)}
            style={{ padding: "6px 12px", borderRadius: 8, border: "none", background: "var(--accent)", color: "var(--accent-fg)", fontWeight: 700, fontSize: 12, cursor: "pointer" }}
          >
            {tr("Uložit")}
          </button>
          <button type="button" onClick={onZrusit} style={{ padding: "6px 12px", borderRadius: 8, border, background: "transparent", color: "var(--text)", fontSize: 12, cursor: "pointer" }}>
            {tr("Zrušit")}
          </button>
        </div>
      </div>
    </div>
  );
}
