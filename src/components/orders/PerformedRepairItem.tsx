import { hledac } from "../../lib/bezDiakritiky";
import { useState, useEffect, useRef } from "react";
import { ctiCisloZPole } from "../../lib/ciselnaPole";
import { formatCurrency } from "../../lib/invoiceMath";
import { showToast } from "../Toast";
import { STORAGE_KEYS } from "../../constants/storageKeys";
import { type DevicesData, type InventoryData, safeLoadDevicesData } from "../../lib/catalogStorage";
import { type PerformedRepair } from "./types";
import { technikPrace } from "../../lib/rootOwner";

export function PerformedRepairItem({
  repair,
  onRemove,
  onUpdatePrice,
  onUpdateCosts,
  onUpdateTime,
  onUpdateProducts,
  onUpdateFields,
  devicesData,
  inventoryData,
  odmenaMozna = false,
}: {
  repair: PerformedRepair;
  onRemove: (repairId: string) => void;
  onUpdatePrice: (repairId: string, price: number) => void;
  onUpdateCosts: (repairId: string, costs: number) => void;
  onUpdateTime: (repairId: string, estimatedTime: number) => void;
  onUpdateProducts: (repairId: string, productIds: string[]) => void;
  /** Hodinová práce: hodiny, sazba a technik se ukládají naráz (cena se z nich počítá). */
  onUpdateFields?: (repairId: string, fields: Partial<PerformedRepair>) => void;
  devicesData?: DevicesData;
  inventoryData?: InventoryData;
  /** Na opravu sedí pravidlo odměn – ukázat přepínač „nabídnuto navíc“. */
  odmenaMozna?: boolean;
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
      if (!tise) showToast(`${price === null ? "Cena" : costs === null ? "Náklady" : "Čas"} není číslo – opravte ho a uložte znovu.`, "error");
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
    showToast("Uloženo", "success");
  };

  // Find repair in catalog by ID or by name
  const catalogRepair = repair.repairId 
    ? devicesData?.repairs.find((r) => r.id === repair.repairId)
    : devicesData?.repairs.find((r) => r.name === repair.name);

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
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>Z katalogu</div>
          )}
          {repair.type === "hourly" && (
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
              Hodinová práce · {(repair.hodiny ?? 0).toLocaleString("cs-CZ")} h × {(repair.sazba ?? 0).toLocaleString("cs-CZ")} Kč/h
              {technikPrace(repair) ? ` · ${technikPrace(repair)}` : ""}
            </div>
          )}
          {/* Odměny týmu: prémie je jen za opravu nabídnutou navíc, ne za tu, se kterou zákazník přišel. */}
          {odmenaMozna && onUpdateFields && (
            <button
              type="button"
              onClick={() => onUpdateFields(repair.id, { nabidnuto: !repair.nabidnuto })}
              title={repair.nabidnuto ? "Oprava nabídnutá zákazníkovi navíc – počítá se do odměn. Kliknutím zrušíte." : "Zatím se do odměn nepočítá. Kliknutím označíte jako nabídnutou zákazníkovi navíc – odměna se připíše podle nastavení odměn (výchozí po vydání zakázky)."}
              aria-pressed={!!repair.nabidnuto}
              style={{ marginTop: 4, display: "inline-flex", alignItems: "center", gap: 5, padding: "2px 8px", borderRadius: 999, border: `1px solid ${repair.nabidnuto ? "var(--accent)" : "var(--border)"}`, background: repair.nabidnuto ? "var(--accent-soft)" : "transparent", color: repair.nabidnuto ? "var(--accent)" : "var(--muted)", fontSize: 11, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
            >
              {repair.nabidnuto ? "✓ Nabídnuto navíc" : "Nabídnuto navíc?"}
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
              Upravit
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
            Odstranit
          </button>
        </div>
      </div>
      {isEditing && repair.type === "hourly" ? (
        <HodinovaPraceUprava
          repair={repair}
          onUlozit={(fields) => {
            onUpdateFields?.(repair.id, fields);
            setIsEditing(false);
            showToast("Uloženo", "success");
          }}
          onZrusit={() => setIsEditing(false)}
        />
      ) : isEditing ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {/* Price */}
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, color: "var(--muted)" }}>Cena (Kč):</label>
            <input
              type="text"
              inputMode="decimal"
              aria-label="Cena (Kč)"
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
            <label style={{ fontSize: 12, color: "var(--muted)" }}>Náklady (Kč):</label>
            <input
              type="text"
              inputMode="decimal"
              aria-label="Náklady (Kč)"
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
            <label style={{ fontSize: 12, color: "var(--muted)" }}>Čas (min):</label>
            <input
              type="text"
              inputMode="numeric"
              aria-label="Čas (min)"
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
            <label style={{ fontSize: 12, color: "var(--muted)" }}>Produkty:</label>
            <div style={{ position: "relative" }}>
              <input
                placeholder="Hledat produkt…"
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
                              Modely: {p.modelIds.map((mid) => {
                                const model = devicesData?.models.find((m) => m.id === mid);
                                return model?.name;
                              }).filter(Boolean).join(", ")}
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
                          color: "var(--accent)",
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
            {catalogRepair ? (
              <>
                <button
                  onClick={() => {
                    const h = ulozitProZakazku();
                    if (!h) return;
                    setIsEditing(false);
                    showToast("Uloženo", "success");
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
                  Uložit pouze pro zakázku
                </button>
                <button
                  onClick={() => {
                    const h = ulozitProZakazku();
                    if (!h) return;
                    setIsEditing(false);
                    // Update catalog
                    const currentDevices = safeLoadDevicesData();
                    const updatedDevices = {
                      ...currentDevices,
                      repairs: currentDevices.repairs.map((r) =>
                        r.id === catalogRepair.id
                          ? { ...r, price: h.price, costs: h.costs, estimatedTime: h.time, productIds: selectedProductIds }
                          : r
                      ),
                    };
                    try {
                      localStorage.setItem(STORAGE_KEYS.DEVICES, JSON.stringify(updatedDevices));
                      showToast("Uloženo do katalogu", "success");
                    } catch (_e) {
                      showToast("Chyba při ukládání", "error");
                    }
                  }}
                  style={{
                    padding: "8px 12px",
                    borderRadius: 6,
                    border: "1px solid var(--accent)",
                    background: "var(--accent-soft)",
                    color: "var(--accent)",
                    fontWeight: 700,
                    cursor: "pointer",
                    fontSize: 12,
                    flex: 1,
                  }}
                >
                  Uložit do katalogu
                </button>
              </>
            ) : (
              <button
                onClick={() => {
                  const h = ulozitProZakazku();
                  if (!h) return;
                  setIsEditing(false);
                  showToast("Uloženo", "success");
                }}
                style={{
                  padding: "8px 12px",
                  borderRadius: 6,
                  border: "none",
                  background: "var(--accent)",
                  color: "white",
                  fontWeight: 700,
                  cursor: "pointer",
                  fontSize: 12,
                  flex: 1,
                }}
              >
                Uložit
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
              Zrušit
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>Cena:</span>
            <span style={{ fontWeight: 700, fontSize: 13, color: "var(--text)" }}>
              {repair.price !== undefined ? formatCurrency(repair.price) : "Neuvedeno"}
            </span>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>Náklady:</span>
            <span style={{ fontWeight: 700, fontSize: 13, color: "var(--text)" }}>
              {repair.costs !== undefined ? formatCurrency(repair.costs) : "Neuvedeno"}
            </span>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>Čas:</span>
            <span style={{ fontWeight: 700, fontSize: 13, color: "var(--text)" }}>
              {repair.estimatedTime !== undefined ? `${repair.estimatedTime} min` : "Neuvedeno"}
            </span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>Produkty:</span>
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
              <span style={{ fontSize: 12, color: "var(--muted)" }}>Neuvedeno</span>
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
          Hodiny
          <input type="number" min={0} step={0.25} value={hodiny} onChange={(e) => setHodiny(e.target.value)} style={input} />
        </label>
        <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" }}>
          Sazba (Kč/h)
          <input type="number" min={0} step={10} value={sazba} onChange={(e) => setSazba(e.target.value)} style={input} />
        </label>
        <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" }}>
          Technik
          <input type="text" value={technik} onChange={(e) => setTechnik(e.target.value)} style={input} />
        </label>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 13, color: "var(--muted)" }}>= {formatCurrency(cena)}</span>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            onClick={() => onUlozit({ hodiny: h, sazba: sz, technik: technik.trim() || undefined, price: cena, estimatedTime: Math.round(h * 60) })}
            disabled={!(h > 0 && sz > 0)}
            style={{ padding: "6px 12px", borderRadius: 8, border: "none", background: "var(--accent)", color: "#fff", fontWeight: 700, fontSize: 12, cursor: "pointer" }}
          >
            Uložit
          </button>
          <button type="button" onClick={onZrusit} style={{ padding: "6px 12px", borderRadius: 8, border, background: "transparent", color: "var(--text)", fontSize: 12, cursor: "pointer" }}>
            Zrušit
          </button>
        </div>
      </div>
    </div>
  );
}
