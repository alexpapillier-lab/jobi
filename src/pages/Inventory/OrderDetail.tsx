import { PoleCastky } from "../../components/ui/PoleCastky";
import { hledac } from "../../lib/bezDiakritiky";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Label, Pill } from "../../components/ui";
import { MailIcon, PlusIcon, TrashIcon } from "../../components/icons";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { InventoryDialog } from "./InventoryDialog";
import { showToast } from "../../components/Toast";
import { reportError } from "../../lib/reportError";
import type { Product, Warehouse } from "../../lib/inventoryDb";
import { vychoziSklad } from "../../lib/inventoryDb";
import {
  deleteOrder, loadTicketCodes, receiveOrder, textObjednavky, updateItems, updateOrder,
  type OrderItemInput, type PurchaseOrder, type PurchaseOrderStatus, type Supplier,
} from "../../lib/purchaseOrders";
import { zkopirovat } from "../../lib/schranka";
import { tr, trD, trText } from "../../i18n/preklad";
import { datumText, ksText } from "../../i18n/format";

const formatKc = new Intl.NumberFormat("cs-CZ", { style: "currency", currency: "CZK", maximumFractionDigits: 0 }); // bez-prekladu: měna servisu

export const STAV_OBJEDNAVKY: Record<PurchaseOrderStatus, { popisek: string; barva?: string }> = {
  draft: { popisek: trText("Návrh") },
  ordered: { popisek: trText("Objednáno"), barva: "var(--info-text)" },
  received: { popisek: trText("Přijato"), barva: "var(--success-text)" },
  cancelled: { popisek: trText("Zrušeno"), barva: "var(--danger-text)" },
};

export function StavPill({ status }: { status: PurchaseOrderStatus }) {
  const s = STAV_OBJEDNAVKY[status];
  return (
    <Pill color={s.barva} dot>
      {trD(s.popisek)}
    </Pill>
  );
}

export function formatDatum(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return datumText(d, { day: "numeric", month: "numeric", year: "numeric" });
}

/* `ticketId` se musí nést s sebou: položky se ukládají jako celý seznam a
   bez něj by úprava množství smazala, pro kterou zakázku díl je. */
type LokalniPolozka = { id: string; productId: string; qty: string; unitPrice: string; receivedQty: number; ticketId: string | null };

function zPolozek(order: PurchaseOrder): LokalniPolozka[] {
  return order.items.map((it) => ({
    id: it.id,
    productId: it.productId,
    qty: String(it.qty),
    unitPrice: it.unitPrice === null ? "" : String(it.unitPrice),
    receivedQty: it.receivedQty,
    ticketId: it.ticketId,
  }));
}

function naVstup(items: LokalniPolozka[]): OrderItemInput[] {
  return items.map((it) => {
    const cena = it.unitPrice.trim() === "" ? null : parseFloat(it.unitPrice);
    return {
      id: it.id,
      productId: it.productId,
      qty: parseInt(it.qty, 10) || 0,
      unitPrice: cena === null || !Number.isFinite(cena) ? null : cena,
      receivedQty: it.receivedQty,
      ticketId: it.ticketId,
    };
  });
}

/** Otevře zakázku v Zakázkách (App poslouchá `openTicketId`). */
function otevritZakazku(ticketId: string) {
  window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders", openTicketId: ticketId } }));
}

function uuid() {
  return typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random()}`;
}

/**
 * Detail objednávky. Položky se v návrhu upravují přímo v tabulce a
 * ukládají při opuštění pole; přechody stavu jsou tlačítka dole podle
 * stavu. Přijetí na sklad jde přes RPC v databázi, aby zásoba a stav
 * objednávky změnily najednou.
 */
export function OrderDetail({
  order,
  suppliers,
  products,
  warehouses,
  onClose,
  onChanged,
  onReceived,
}: {
  order: PurchaseOrder;
  suppliers: Supplier[];
  products: Product[];
  warehouses: Warehouse[];
  onClose: () => void;
  /** Po každé změně – rodič přenačte objednávky. */
  onChanged: () => Promise<void>;
  /** Po přijetí na sklad – rodič přenačte i zásobu. */
  onReceived: () => Promise<void>;
}) {
  const [items, setItems] = useState<LokalniPolozka[]>(() => zPolozek(order));
  /** Položky, jak byly naposledy v databázi – proti nim se pozná, co se změnilo. */
  const videl = useRef(order.items);
  const [note, setNote] = useState(order.note ?? "");
  const [expectedAt, setExpectedAt] = useState(order.expectedAt ? order.expectedAt.slice(0, 10) : "");
  const [hledani, setHledani] = useState("");
  const [skladId, setSkladId] = useState<string>("");
  const [potvrditPrijem, setPotvrditPrijem] = useState(false);
  const [potvrditZruseni, setPotvrditZruseni] = useState(false);
  const [potvrditSmazani, setPotvrditSmazani] = useState(false);
  const [pracuje, setPracuje] = useState(false);

  const supplier = suppliers.find((s) => s.id === order.supplierId) ?? null;
  const produktPodleId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  /* Kódy zakázek k položkám objednaným ze zakázky – sklad má vidět, komu
     díl patří. Klíč z id, ať se nenačítá znovu při každém přenačtení položek. */
  const zakazkyIds = useMemo(() => Array.from(new Set(order.items.map((it) => it.ticketId).filter((x): x is string => !!x))).sort().join(","), [order.items]);
  const [kodyZakazek, setKodyZakazek] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    if (!zakazkyIds) return;
    let zruseno = false;
    void loadTicketCodes(zakazkyIds.split(",")).then((m) => {
      if (!zruseno) setKodyZakazek(m);
    });
    return () => {
      zruseno = true;
    };
  }, [zakazkyIds]);
  const navrh = order.status === "draft";
  const objednano = order.status === "ordered";
  const jenCteni = !navrh && !objednano;

  const celkem = items.reduce((a, it) => {
    const q = parseInt(it.qty, 10) || 0;
    const c = parseFloat(it.unitPrice);
    return a + q * (Number.isFinite(c) ? c : 0);
  }, 0);

  const chyba = (kod: string, e: string | undefined, text: string) =>
    reportError({ code: `inventory.po.${kod}`, error: e, userMessage: `${text}: ${e ?? tr("neznámá chyba")}`, source: "OrderDetail" });

  const ulozitPolozky = async (nove: LokalniPolozka[]) => {
    const r = await updateItems(order.id, naVstup(nove), videl.current);
    if (r.error && !r.nedostupne) {
      chyba("items_failed", r.error, tr("Položky se nepodařilo uložit"));
      /*
       * Zpátky na to, co je v databázi.
       *
       * Položky se ukládají jako celý seznam (smazat a vložit znovu), takže
       * je nejde zařadit do fronty neuložených změn – opakování by je
       * zdvojilo. Zůstat na obrazovce ale nesmí: hláška o chybě za chvíli
       * zmizí a člověk objednávku zavře s tím, že díl v ní je. Radši ať
       * řádek zmizí hned a je vidět, že se přidání nepovedlo.
       */
      setItems(zPolozek(order));
      await onChanged();
      return false;
    }
    if (!r.error) {
      // Řádky, které mezitím přibyly odjinud, se ukážou; rozepsaná pole zůstanou.
      const znama = new Set(videl.current.map((it) => it.id));
      videl.current = r.data;
      setItems((prev) => {
        const mam = new Set(prev.map((it) => it.id));
        const nova = zPolozek({ ...order, items: r.data }).filter((it) => !mam.has(it.id) && !znama.has(it.id) && !nove.some((x) => x.id === it.id));
        return nova.length > 0 ? [...prev, ...nova] : prev;
      });
    }
    await onChanged();
    return true;
  };

  const zmenitPolozku = (id: string, patch: Partial<LokalniPolozka>) =>
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));

  const odebrat = async (id: string) => {
    const nove = items.filter((it) => it.id !== id);
    setItems(nove);
    await ulozitPolozky(nove);
  };

  const pridatProdukt = async (p: Product) => {
    const existujici = items.find((it) => it.productId === p.id);
    const nove = existujici
      ? items.map((it) => (it.id === existujici.id ? { ...it, qty: String((parseInt(it.qty, 10) || 0) + 1) } : it))
      : [...items, { id: uuid(), productId: p.id, qty: "1", unitPrice: p.purchasePrice == null ? "" : String(p.purchasePrice), receivedQty: 0, ticketId: null }];
    setItems(nove);
    setHledani("");
    await ulozitPolozky(nove);
  };

  const ulozitPoznamku = async () => {
    if ((order.note ?? "") === note.trim()) return;
    const r = await updateOrder(order, { note });
    if (r.error && !r.nedostupne) chyba("note_failed", r.error, tr("Poznámku se nepodařilo uložit"));
    else await onChanged();
  };

  const ulozitTermin = async (hodnota: string) => {
    setExpectedAt(hodnota);
    const r = await updateOrder(order, { expectedAt: hodnota ? new Date(`${hodnota}T12:00:00`).toISOString() : null });
    if (r.error && !r.nedostupne) chyba("expected_failed", r.error, tr("Termín se nepodařilo uložit"));
    else await onChanged();
  };

  const oznacitObjednano = async () => {
    const platne = items.filter((it) => (parseInt(it.qty, 10) || 0) > 0);
    if (platne.length === 0) {
      showToast(tr("Objednávka nemá žádnou položku"), "error");
      return;
    }
    setPracuje(true);
    const ok = await ulozitPolozky(items);
    if (!ok) {
      setPracuje(false);
      return;
    }
    const r = await updateOrder(order, { status: "ordered" });
    setPracuje(false);
    if (r.error) {
      chyba("order_failed", r.error, tr("Objednávku se nepodařilo označit"));
      await onChanged();
      return;
    }
    showToast(tr("Objednávka {number} označena jako objednaná", { number: order.number }), "success");
    await onChanged();
  };

  const zrusit = async () => {
    const r = await updateOrder(order, { status: "cancelled" });
    if (r.error) {
      chyba("cancel_failed", r.error, tr("Objednávku se nepodařilo zrušit"));
      await onChanged();
      return;
    }
    showToast(tr("Objednávka {number} zrušena", { number: order.number }), "success");
    setPotvrditZruseni(false);
    await onChanged();
  };

  const smazat = async () => {
    const r = await deleteOrder(order);
    if (r.error) {
      chyba("delete_failed", r.error, tr("Návrh se nepodařilo smazat"));
      return;
    }
    showToast(tr("Návrh objednávky smazán"), "success");
    setPotvrditSmazani(false);
    onClose();
    await onChanged();
  };

  const prijmout = async () => {
    const cil = skladId || vychoziSklad(warehouses);
    if (!cil) {
      showToast(tr("Servis nemá žádný sklad"), "error");
      return;
    }
    const r = await receiveOrder(order.id, cil);
    if (r.error || !r.data) {
      chyba("receive_failed", r.error, tr("Přijetí na sklad se nepodařilo"));
      return;
    }
    const kusy = order.items.reduce((a, it) => a + Math.max(0, it.qty - it.receivedQty), 0);
    const sklad = warehouses.find((w) => w.id === cil)?.name ?? "";
    showToast(warehouses.length > 1 ? tr("Přijato {ks} do skladu {sklad}", { ks: ksText(kusy), sklad }) : tr("Přijato {ks}", { ks: ksText(kusy) }), "success");
    setPotvrditPrijem(false);
    await onReceived();
  };

  const text = () =>
    textObjednavky(
      { number: order.number, note: note.trim() || null, items: naVstup(items).filter((it) => it.qty > 0) },
      supplier,
      produktPodleId,
    );

  const kopirovat = async () => {
    try {
      if (!(await zkopirovat(text()))) throw new Error(tr("Zápis do schránky se nepovedl"));
      showToast(tr("Objednávka zkopírována do schránky"), "success");
    } catch (e) {
      reportError({ code: "inventory.po.clipboard_failed", error: e, userMessage: tr("Do schránky se nepodařilo zapsat"), source: "OrderDetail" });
    }
  };

  // bez-prekladu: předmět i text e-mailu čte dodavatel, řídí se zemí servisu
  const predmet = `Objednávka ${order.number}`;
  const mailto = supplier?.email
    ? `mailto:${encodeURIComponent(supplier.email)}?subject=${encodeURIComponent(predmet)}&body=${encodeURIComponent(text())}`
    : null;

  const hledane = hledani.trim();
  const sedi = hledac(hledane);
  const nalezene = hledane
    ? products
        .filter((p) => sedi(p.name, p.sku, p.supplierSku))
        .slice(0, 8)
    : [];

  const bunka: React.CSSProperties = { padding: "6px var(--space-2)", fontSize: "var(--text-sm)", color: "var(--text)", verticalAlign: "middle" };
  const hlavicka: React.CSSProperties = { ...bunka, fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.04em", textAlign: "left", borderBottom: "1px solid var(--border)" };
  const uzkyVstup: React.CSSProperties = { width: 84, padding: "4px var(--space-2)", textAlign: "right", fontSize: "var(--text-sm)" };

  return (
    <InventoryDialog
      open
      onClose={onClose}
      width={760}
      title={
        <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" }}>
          <span>{tr("Objednávka {number}", { number: order.number })}</span>
          <StavPill status={order.status} />
        </span>
      }
      subtitle={
        supplier
          ? [supplier.name, supplier.email, supplier.phone].filter(Boolean).join(" · ")
          : tr("Bez dodavatele – produktům přiřaďte dodavatele v editoru, ať se objednávka dá poslat.")
      }
    >
      <div style={{ display: "grid", gap: "var(--space-4)" }}>
        <div style={{ display: "flex", gap: "var(--space-4)", flexWrap: "wrap", fontSize: "var(--text-sm)", color: "var(--muted)" }}>
          <span>{tr("Vytvořeno {createdAt}", { createdAt: formatDatum(order.createdAt) })}</span>
          {order.orderedAt && <span>{tr("Objednáno {orderedAt}", { orderedAt: formatDatum(order.orderedAt) })}</span>}
          {order.receivedAt && <span>{tr("Přijato {receivedAt}", { receivedAt: formatDatum(order.receivedAt) })}</span>}
          {!jenCteni ? (
            <label style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-2)" }}>
              <span>{tr("Očekáváno")}</span>
              <input
                type="date"
                className="ui-input"
                value={expectedAt}
                onChange={(e) => void ulozitTermin(e.target.value)}
                style={{ width: "auto", padding: "4px var(--space-2)", fontSize: "var(--text-sm)" }}
              />
            </label>
          ) : (
            order.expectedAt && <span>{tr("Očekáváno {expectedAt}", { expectedAt: formatDatum(order.expectedAt) })}</span>
          )}
        </div>

        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={hlavicka}>{tr("Produkt")}</th>
                <th style={{ ...hlavicka, textAlign: "right" }}>{objednano ? tr("Přijato / ks") : tr("Množství")}</th>
                <th style={{ ...hlavicka, textAlign: "right" }}>{tr("Cena / ks")}</th>
                <th style={{ ...hlavicka, textAlign: "right" }}>{tr("Celkem")}</th>
                {navrh && <th style={hlavicka} aria-label={tr("Akce")} />}
              </tr>
            </thead>
            <tbody>
              {items.length === 0 && (
                <tr>
                  <td colSpan={navrh ? 5 : 4} style={{ ...bunka, color: "var(--muted)", textAlign: "center", padding: "var(--space-4)" }}>
                    {tr("Objednávka zatím nemá položky. Přidejte produkt níže.")}
                  </td>
                </tr>
              )}
              {items.map((it) => {
                const p = produktPodleId.get(it.productId);
                const q = parseInt(it.qty, 10) || 0;
                const c = parseFloat(it.unitPrice);
                const radek = q * (Number.isFinite(c) ? c : 0);
                return (
                  <tr key={it.id} style={{ borderBottom: "1px solid var(--border)" }}>
                    <td style={bunka}>
                      <div style={{ fontWeight: 700 }}>{p?.name ?? tr("Neznámý produkt")}</div>
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)" }}>
                        {p?.supplierSku ? tr("Kód u dodavatele: {supplierSku}", { supplierSku: p.supplierSku }) : p?.sku ? tr("SKU: {sku}", { sku: p.sku }) : tr("Bez kódu")}
                        {p ? ` · ${tr("skladem {ks}", { ks: ksText(p.stock) })}` : ""}
                      </div>
                      {it.ticketId && (
                        <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)" }}>
                          {tr("Pro zakázku")}{" "}
                          <button
                            type="button"
                            onClick={() => otevritZakazku(it.ticketId as string)}
                            title={tr("Otevřít zakázku")}
                            style={{ background: "none", border: "none", padding: 0, color: "var(--accent)", fontWeight: 700, cursor: "pointer", fontSize: "inherit", fontFamily: "inherit" }}
                          >
                            {kodyZakazek.get(it.ticketId) ?? "…"}
                          </button>
                        </div>
                      )}
                    </td>
                    <td style={{ ...bunka, textAlign: "right", whiteSpace: "nowrap" }}>
                      {navrh ? (
                        <input
                          type="number"
                          min={0}
                          className="ui-input"
                          aria-label={tr("Množství")}
                          value={it.qty}
                          onChange={(e) => zmenitPolozku(it.id, { qty: e.target.value })}
                          onBlur={() => void ulozitPolozky(items)}
                          style={uzkyVstup}
                        />
                      ) : objednano ? (
                        `${it.receivedQty} / ${ksText(q)}`
                      ) : (
                        ksText(q)
                      )}
                    </td>
                    <td style={{ ...bunka, textAlign: "right", whiteSpace: "nowrap" }}>
                      {navrh ? (
                        <PoleCastky nezaporna
                          className="ui-input"
                          aria-label={tr("Cena za kus")}
                          placeholder="—"
                          value={it.unitPrice}
                          onChange={(e) => zmenitPolozku(it.id, { unitPrice: e.target.value })}
                          onBlur={() => void ulozitPolozky(items)}
                          style={uzkyVstup}
                        />
                      ) : Number.isFinite(c) ? (
                        formatKc.format(c)
                      ) : (
                        "—"
                      )}
                    </td>
                    <td style={{ ...bunka, textAlign: "right", whiteSpace: "nowrap", fontWeight: 700 }}>{formatKc.format(radek)}</td>
                    {navrh && (
                      <td style={{ ...bunka, textAlign: "right" }}>
                        <Button variant="ghost" size="sm" iconOnly aria-label={tr("Odebrat položku")} title={tr("Odebrat")} icon={<TrashIcon size={14} />} onClick={() => void odebrat(it.id)} />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={navrh ? 3 : 3} style={{ ...bunka, textAlign: "right", color: "var(--muted)" }}>
                  {tr("Celkem bez DPH")}
                </td>
                <td style={{ ...bunka, textAlign: "right", fontWeight: 900, whiteSpace: "nowrap" }}>{formatKc.format(celkem)}</td>
                {navrh && <td />}
              </tr>
            </tfoot>
          </table>
        </div>

        {navrh && (
          <div style={{ position: "relative" }}>
            <Label>{tr("Přidat produkt")}</Label>
            <input
              className="ui-input"
              placeholder={tr("Hledat produkt podle názvu, SKU nebo kódu u dodavatele…")}
              value={hledani}
              onChange={(e) => setHledani(e.target.value)}
              style={{ marginTop: "var(--space-1)" }}
            />
            {nalezene.length > 0 && (
              <div
                style={{
                  position: "absolute",
                  left: 0,
                  right: 0,
                  zIndex: 20,
                  marginTop: 4,
                  background: "var(--panel)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius-sm)",
                  boxShadow: "var(--shadow-soft)",
                  maxHeight: 240,
                  overflowY: "auto",
                }}
              >
                {nalezene.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="ui-menu-item ui-menu-item--between"
                    onClick={() => void pridatProdukt(p)}
                  >
                    <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>
                      <span style={{ fontWeight: 700 }}>{p.name}</span>
                      {p.supplierSku && <span style={{ color: "var(--muted)", marginLeft: 6, fontSize: "var(--text-xs)" }}>{p.supplierSku}</span>}
                    </span>
                    <span style={{ color: "var(--muted)", fontSize: "var(--text-xs)", whiteSpace: "nowrap" }}>
                      {tr("skladem {ks}", { ks: ksText(p.stock) })}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {hledane && nalezene.length === 0 && (
              <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", marginTop: "var(--space-1)" }}>{tr("Žádný produkt neodpovídá hledání.")}</div>
            )}
          </div>
        )}

        <div>
          <Label>{tr("Poznámka")}</Label>
          <textarea
            className="ui-input"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onBlur={() => void ulozitPoznamku()}
            disabled={jenCteni}
            placeholder={tr("Např. dodat do pátku, fakturovat na IČO…")}
            style={{ marginTop: "var(--space-1)", minHeight: 56, resize: "vertical" }}
          />
        </div>

        {objednano && warehouses.length > 1 && (
          <div>
            <Label>{tr("Přijmout do skladu")}</Label>
            <select className="ui-input" value={skladId} onChange={(e) => setSkladId(e.target.value)} style={{ marginTop: "var(--space-1)" }}>
              <option value="">{tr("Výchozí ({name})", { name: warehouses.find((w) => w.isDefault)?.name ?? warehouses[0]?.name ?? "" })}</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>
        )}

        <div data-tour="objednavka-akce" style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap", justifyContent: "flex-end", borderTop: "1px solid var(--border)", paddingTop: "var(--space-3)" }}>
          {navrh && (
            <Button variant="danger" onClick={() => setPotvrditSmazani(true)} style={{ marginRight: "auto" }}>
              {tr("Smazat návrh")}
            </Button>
          )}
          {objednano && (
            <Button variant="danger" onClick={() => setPotvrditZruseni(true)} style={{ marginRight: "auto" }}>
              {tr("Zrušit objednávku")}
            </Button>
          )}
          {!jenCteni && (
            <Button variant="soft" onClick={() => void kopirovat()} disabled={items.length === 0}>
              {tr("Kopírovat objednávku")}
            </Button>
          )}
          {!jenCteni && mailto && (
            <Button variant="soft" icon={<MailIcon size={14} />} onClick={() => window.open(mailto, "_self")} disabled={items.length === 0}>
              {tr("Poslat e-mailem")}
            </Button>
          )}
          {navrh && (
            <Button variant="primary" onClick={() => void oznacitObjednano()} disabled={pracuje || items.length === 0}>
              {tr("Označit jako objednáno")}
            </Button>
          )}
          {objednano && (
            <Button variant="primary" icon={<PlusIcon size={14} />} onClick={() => setPotvrditPrijem(true)}>
              {tr("Přijmout na sklad")}
            </Button>
          )}
          {jenCteni && (
            <Button variant="soft" onClick={onClose}>
              {tr("Zavřít")}
            </Button>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={potvrditPrijem}
        title={tr("Přijmout objednávku na sklad?")}
        message={tr("Kusy z objednávky {number} se přičtou do skladu „{name}“ a objednávka se označí jako přijatá.", { number: order.number, name: warehouses.find((w) => w.id === (skladId || vychoziSklad(warehouses)))?.name ?? "" })}
        confirmLabel={tr("Přijmout")}
        cancelLabel={tr("Zrušit")}
        onConfirm={prijmout}
        onCancel={() => setPotvrditPrijem(false)}
      />
      <ConfirmDialog
        open={potvrditZruseni}
        title={tr("Zrušit objednávku?")}
        message={tr("Objednávka {number} se označí jako zrušená. Na sklad se nic nepřičte.", { number: order.number })}
        confirmLabel={tr("Zrušit objednávku")}
        cancelLabel={tr("Zpět")}
        variant="danger"
        onConfirm={zrusit}
        onCancel={() => setPotvrditZruseni(false)}
      />
      <ConfirmDialog
        open={potvrditSmazani}
        title={tr("Smazat návrh?")}
        message={tr("Návrh {number} i s položkami se odstraní.", { number: order.number })}
        confirmLabel={tr("Smazat")}
        cancelLabel={tr("Zrušit")}
        variant="danger"
        onConfirm={smazat}
        onCancel={() => setPotvrditSmazani(false)}
      />
    </InventoryDialog>
  );
}
