/**
 * Zakázky s dílem na cestě: na zakázku je objednaný díl, který ještě nepřišel
 * (pravidlo zakazkySDilemNaCeste v lib/dnes.ts). Sdílí stránka Dnes (sekce
 * Čeká na díl) a filtr Čeká na díl v seznamu zakázek.
 *
 * Vyhodí chybu dotazu – objednávky nemusí být na serveru zapnuté nebo je
 * člen nesmí číst; volající pak počítá s prázdnou množinou.
 */
import { zakazkySDilemNaCeste, type PolozkaObjednavkyDnes } from "./dnes";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tabulky skladu nejsou ve vygenerovaných typech
type Klient = { from: (tabulka: string) => any };

export async function nactiZakazkySDilemNaCeste(client: Klient, serviceId: string): Promise<Set<string>> {
  const obj = await client.from("inventory_purchase_orders")
    .select("id,status")
    .eq("service_id", serviceId)
    .in("status", ["draft", "ordered"]);
  if (obj.error) throw obj.error;
  const stavObjednavky = new Map<string, string>(((obj.data ?? []) as Array<{ id: string; status: string }>).map((o) => [o.id, o.status]));
  if (stavObjednavky.size === 0) return new Set();
  const pol = await client.from("inventory_purchase_order_items")
    .select("order_id,ticket_id,qty,received_qty")
    .in("order_id", [...stavObjednavky.keys()])
    .not("ticket_id", "is", null);
  if (pol.error) throw pol.error;
  const polozky: PolozkaObjednavkyDnes[] = ((pol.data ?? []) as Array<Record<string, unknown>>).map((p) => ({
    ticketId: typeof p.ticket_id === "string" ? p.ticket_id : null,
    qty: Number(p.qty) || 0,
    receivedQty: Number(p.received_qty) || 0,
    orderStatus: stavObjednavky.get(String(p.order_id)) ?? "",
  }));
  return zakazkySDilemNaCeste(polozky);
}
