/**
 * Sklad – zápisy a čtení, které nejdou přes ukládání celého skladu.
 *
 * Příjem, výdej a přesun jdou přes RPC (`sklad_pohyb`, `sklad_presun`,
 * migrace 20270111100000): jedna transakce v databázi, kontrola práva
 * `can_adjust_inventory_quantity` a pobočky na serveru a zápis do historie
 * pohybů s důvodem. Ruční +/− u skladu dál jde přes snímek skladu
 * (Inventory.tsx) – ten umí čekat na síť a dopsat se později.
 *
 * Dál čtení pro detail dílu: historie pohybů, rezervace se zakázkami
 * a spotřeba za posledních 90 dní (z odepsaných rezervací zakázek).
 */

import { fetchAllPages } from "./fetchAllPages";
import { getSupabaseClient } from "./supabaseClient";

export type DuvodPohybu = "rucne" | "prijem" | "vydej" | "presun" | "zakazka" | "objednavka" | "inventura";

export const POPIS_DUVODU: Record<DuvodPohybu, string> = {
  rucne: "Ruční úprava",
  prijem: "Příjem",
  vydej: "Výdej",
  presun: "Přesun",
  zakazka: "Zakázka",
  objednavka: "Objednávka",
  inventura: "Inventura",
};

export type Pohyb = {
  id: string;
  productId: string;
  warehouseId: string | null;
  delta: number;
  quantityAfter: number;
  reason: DuvodPohybu;
  refId: string | null;
  refLabel: string | null;
  note: string | null;
  createdBy: string | null;
  createdAt: string;
};

export type NovyStav = { productId: string; warehouseId: string; quantity: number };

type Vysledek<T> = { data: T; error?: undefined; nedostupne?: undefined } | { data: null; error: string; nedostupne?: boolean };

/** Funkce nebo tabulka na serveru ještě není (klient nasazený před migrací). */
function jeNedostupne(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === "PGRST202" || err.code === "PGRST205" || err.code === "42P01" || err.code === "42883") return true;
  const m = (err.message ?? "").toLowerCase();
  return m.includes("could not find the function") || m.includes("could not find the table") || m.includes("does not exist");
}

export const HLASKA_POHYBY_NEDOSTUPNE = "Tahle funkce bude dostupná po aktualizaci serveru. Zatím upravte počet kusů tlačítky +/− u skladu.";

/** Srozumitelná hláška místo technické chyby z databáze. */
function hlaska(err: { code?: string; message?: string } | null | undefined): string {
  const m = err?.message ?? "";
  if (jeNedostupne(err)) return HLASKA_POHYBY_NEDOSTUPNE;
  if (m.startsWith("Na skladě je jen")) return m + ".";
  if (m.includes("Nemáte oprávnění")) return "Nemáte oprávnění měnit množství na skladě.";
  if (m.includes("jiné pobočce")) return "Sklad patří jiné pobočce, do té nemůžete zapisovat.";
  if (m.includes("jen pro čtení")) return "Servis je jen pro čtení, změnu nejde uložit.";
  if (m.toLowerCase().includes("failed to fetch") || m.toLowerCase().includes("network")) return "Bez připojení k internetu se to neuloží. Zkuste to znovu, až bude síť.";
  return m || "Nepodařilo se uložit.";
}

function stavy(raw: unknown): NovyStav[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((r) => r as { product_id?: string; warehouse_id?: string; quantity?: number | string })
    .filter((r) => typeof r.product_id === "string" && typeof r.warehouse_id === "string")
    .map((r) => ({ productId: r.product_id as string, warehouseId: r.warehouse_id as string, quantity: Number(r.quantity) || 0 }));
}

/** Příjem nebo výdej více dílů v jednom skladu naráz (jedna transakce). */
export async function pohybSkladu(
  warehouseId: string,
  polozky: { productId: string; qty: number }[],
  duvod: "prijem" | "vydej",
  poznamka?: string | null,
): Promise<Vysledek<NovyStav[]>> {
  const supabase = getSupabaseClient();
  if (!supabase) return { data: null, error: "Nepřipojeno k serveru." };
  try {
    const res = await (supabase as any).rpc("sklad_pohyb", {
      p_warehouse_id: warehouseId,
      p_polozky: polozky.map((p) => ({ product_id: p.productId, qty: Math.round(p.qty) })),
      p_duvod: duvod,
      p_poznamka: poznamka?.trim() || null,
    });
    if (res.error) return { data: null, error: hlaska(res.error), nedostupne: jeNedostupne(res.error) };
    return { data: stavy(res.data) };
  } catch (e) {
    return { data: null, error: hlaska({ message: (e as Error)?.message }) };
  }
}

/** Přesun kusů jednoho dílu mezi sklady (jedna transakce). */
export async function presunSkladu(productId: string, zWarehouseId: string, doWarehouseId: string, ks: number): Promise<Vysledek<NovyStav[]>> {
  const supabase = getSupabaseClient();
  if (!supabase) return { data: null, error: "Nepřipojeno k serveru." };
  try {
    const res = await (supabase as any).rpc("sklad_presun", {
      p_product_id: productId,
      p_z_warehouse_id: zWarehouseId,
      p_do_warehouse_id: doWarehouseId,
      p_ks: Math.round(ks),
    });
    if (res.error) return { data: null, error: hlaska(res.error), nedostupne: jeNedostupne(res.error) };
    return { data: stavy(res.data) };
  } catch (e) {
    return { data: null, error: hlaska({ message: (e as Error)?.message }) };
  }
}

/** Posledních `limit` pohybů dílu (nejnovější první). */
export async function nactiPohyby(serviceId: string, productId: string, limit = 30): Promise<Vysledek<Pohyb[]>> {
  const supabase = getSupabaseClient();
  if (!supabase) return { data: [] };
  try {
    const res = await (supabase.from("inventory_movements") as any)
      .select("id, product_id, warehouse_id, delta, quantity_after, reason, ref_id, ref_label, note, created_by, created_at")
      .eq("service_id", serviceId)
      .eq("product_id", productId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit);
    if (res.error) return { data: null, error: hlaska(res.error), nedostupne: jeNedostupne(res.error) };
    return {
      data: ((res.data ?? []) as Record<string, unknown>[]).map((r) => ({
        id: String(r.id),
        productId: String(r.product_id),
        warehouseId: (r.warehouse_id as string | null) ?? null,
        delta: Number(r.delta) || 0,
        quantityAfter: Number(r.quantity_after) || 0,
        reason: ((r.reason as DuvodPohybu) in POPIS_DUVODU ? r.reason : "rucne") as DuvodPohybu,
        refId: (r.ref_id as string | null) ?? null,
        refLabel: (r.ref_label as string | null) ?? null,
        note: (r.note as string | null) ?? null,
        createdBy: (r.created_by as string | null) ?? null,
        createdAt: String(r.created_at),
      })),
    };
  } catch (e) {
    return { data: null, error: hlaska({ message: (e as Error)?.message }) };
  }
}

export type RezervaceDilu = { ticketId: string; kod: string | null; zakaznik: string | null; nazev: string | null; qty: number };

/** Aktivní rezervace dílu i se zakázkami (jen ty, které uživatel smí vidět). */
export async function nactiRezervaceDilu(serviceId: string, productId: string): Promise<Vysledek<RezervaceDilu[]>> {
  const supabase = getSupabaseClient();
  if (!supabase) return { data: [] };
  try {
    const res = await fetchAllPages<{ ticket_id: string | null; qty: number | string }>((od, doo) =>
      (supabase.from("inventory_reservations") as any)
        .select("id, ticket_id, qty")
        .eq("service_id", serviceId)
        .eq("product_id", productId)
        .eq("status", "reserved")
        .order("id")
        .range(od, doo),
    );
    if (res.error) return { data: null, error: hlaska(res.error as { message?: string }) };
    const podleZakazky = new Map<string, number>();
    for (const r of res.data) {
      if (!r.ticket_id) continue;
      podleZakazky.set(r.ticket_id, (podleZakazky.get(r.ticket_id) ?? 0) + (Number(r.qty) || 0));
    }
    const ids = [...podleZakazky.keys()];
    const info = new Map<string, { code: string | null; customer_name: string | null; title: string | null }>();
    for (let i = 0; i < ids.length; i += 200) {
      const t = await (supabase.from("tickets") as any)
        .select("id, code, customer_name, title")
        .in("id", ids.slice(i, i + 200));
      if (!t.error) for (const r of t.data ?? []) info.set(r.id, r);
    }
    return {
      data: ids.map((id) => ({
        ticketId: id,
        kod: info.get(id)?.code ?? null,
        zakaznik: info.get(id)?.customer_name ?? null,
        nazev: info.get(id)?.title ?? null,
        qty: podleZakazky.get(id) ?? 0,
      })),
    };
  } catch (e) {
    return { data: null, error: hlaska({ message: (e as Error)?.message }) };
  }
}

/** Spotřeba dílů za posledních `dni` dní = kusy odepsané na zakázky. */
export async function nactiSpotrebu(serviceId: string, dni = 90): Promise<Map<string, number>> {
  const supabase = getSupabaseClient();
  const out = new Map<string, number>();
  if (!supabase) return out;
  const od = new Date(Date.now() - dni * 24 * 60 * 60 * 1000).toISOString();
  try {
    const res = await fetchAllPages<{ product_id: string; qty: number | string }>((z, k) =>
      (supabase.from("inventory_reservations") as any)
        .select("id, product_id, qty")
        .eq("service_id", serviceId)
        .eq("status", "consumed")
        .gte("updated_at", od)
        .order("id")
        .range(z, k),
    );
    if (res.error) return out;
    for (const r of res.data) out.set(r.product_id, (out.get(r.product_id) ?? 0) + (Number(r.qty) || 0));
  } catch {
    /* spotřeba je jen nápověda – bez ní stránka funguje */
  }
  return out;
}
