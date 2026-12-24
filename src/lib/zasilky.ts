/**
 * Zásilky zakázek mezi pobočkami (modul „Přesuny mezi pobočkami“).
 *
 * Servis přijímá na jedné pobočce, opravuje na druhé a vydává zase na
 * první. Místo stavů typu „Posláno do Prahy“ vede aplikace místo zakázky
 * jako druhou osu vedle stavu opravy:
 *
 *   branchId          – pobočka přijetí a výdeje (nemění se)
 *   locationBranchId  – kde zařízení fyzicky je; null = na své pobočce
 *   transitShipmentId – zásilka, ve které právě cestuje
 *
 * Zásilka je krabice s několika zakázkami: koncept → odesláno → převzato.
 * Stavové přechody dělá databáze (RPC zasilka_odeslat / zasilka_prevzit),
 * ať se zakázky z druhé pobočky přehodí i bez práva na ně zapisovat.
 * Schéma: supabase/migrations/20260916120000_zasilky_mezi_pobockami.sql.
 */
import { NIC_SE_NEZMENILO, nicSeNezmenilo } from "./nicSeNezmenilo";
import { bezDiakritiky } from "./bezDiakritiky";
import { supabase } from "./supabaseClient";
import { tr, trN } from "../i18n/preklad";
import { datumText } from "../i18n/format";

export type StavZasilky = "draft" | "sent" | "received" | "cancelled";

export type Zasilka = {
  id: string;
  serviceId: string;
  cislo: number;
  fromBranchId: string;
  toBranchId: string;
  status: StavZasilky;
  carrier: string;
  trackingNumber: string;
  note: string;
  createdBy: string | null;
  createdAt: string;
  sentBy: string | null;
  sentAt: string | null;
  receivedBy: string | null;
  receivedAt: string | null;
  /** Stornovaná zásilka (na cestě zrušená, zakázky se vrátily). */
  cancelledAt: string | null;
  cancelledBy: string | null;
  polozky: ZasilkaPolozka[];
};

export type ZasilkaPolozka = {
  id: string;
  shipmentId: string;
  ticketId: string;
  addedAt: string;
  /** Kdo zakázku do zásilky přidal; chybí u položek před 3. 11. 2026. */
  addedBy: string | null;
  receivedAt: string | null;
  /** Kdo položku převzal; chybí u dílčích převzetí před 3. 11. 2026. */
  receivedBy: string | null;
  note: string;
};

/** Kde zakázka je – z pohledu modulu. */
export type UmisteniZakazky =
  | { druh: "doma" }
  | { druh: "jinde"; branchId: string }
  | { druh: "na_ceste"; doBranchId: string; shipmentId: string };

export function umisteniZakazky(t: { branchId?: string | null; locationBranchId?: string | null; transitShipmentId?: string | null }): UmisteniZakazky {
  if (t.transitShipmentId && t.locationBranchId) return { druh: "na_ceste", doBranchId: t.locationBranchId, shipmentId: t.transitShipmentId };
  if (t.transitShipmentId && t.branchId) return { druh: "na_ceste", doBranchId: t.branchId, shipmentId: t.transitShipmentId };
  if (t.locationBranchId && t.locationBranchId !== t.branchId) return { druh: "jinde", branchId: t.locationBranchId };
  return { druh: "doma" };
}

/**
 * Je zakázka z pohledu aktivní pobočky „mimo“ – v zásilce (odeslané i
 * očekávané) nebo fyzicky na jiné pobočce? Takové zakázky se v běžných
 * seznamech neukazují, ať nepletou mezi tím, co je opravdu na pobočce.
 * Bez aktivní pobočky („Všechny pobočky“) a u zakázek bez pobočky se nic neskrývá.
 */
export function jeMimoPobocku(t: { branchId?: string | null; locationBranchId?: string | null; transitShipmentId?: string | null }, pobockaId: string | null | undefined): boolean {
  if (!pobockaId) return false;
  if (!t.branchId && !t.locationBranchId) return false;
  if (t.transitShipmentId) return true;
  return (t.locationBranchId ?? t.branchId) !== pobockaId;
}

/**
 * Krátký štítek do seznamu: „Praha“ (fyzicky jinde), „Brno → Praha“ (na
 * cestě; `odkud` = pobočka odeslání zásilky), bez známého odkud „→ Praha“;
 * doma nic.
 */
export function stitekUmisteni(u: UmisteniZakazky, nazevPobocky: (id: string) => string, odkud?: (shipmentId: string) => string | null | undefined): string | null {
  if (u.druh === "doma") return null;
  if (u.druh === "na_ceste") {
    const z = odkud?.(u.shipmentId);
    return z ? `${nazevPobocky(z)} → ${nazevPobocky(u.doBranchId)}` : `→ ${nazevPobocky(u.doBranchId)}`;
  }
  return nazevPobocky(u.branchId);
}

/** Delší popis do detailu. */
export function popisUmisteni(u: UmisteniZakazky, nazevPobocky: (id: string) => string, domaci: string): string {
  if (u.druh === "doma") return tr("Na své pobočce ({domaci})", { domaci });
  if (u.druh === "na_ceste") return tr("Na cestě do pobočky {pobocka}", { pobocka: nazevPobocky(u.doBranchId) });
  return tr("Na pobočce {pobocka}", { pobocka: nazevPobocky(u.branchId) });
}

export function stavZasilkyText(s: StavZasilky): string {
  return s === "draft" ? tr("Koncept") : s === "sent" ? tr("Na cestě") : s === "cancelled" ? tr("Stornováno") : tr("Převzato");
}

export function cisloZasilky(z: Pick<Zasilka, "cislo">): string {
  return `Z-${String(z.cislo).padStart(4, "0")}`;
}

export type UdalostZasilky = {
  kdy: string;
  text: string;
  /** Id uživatele, který to udělal; null = neznámo (starší data, DPD). */
  kdo: string | null;
};

/** Co do historie přidává přeprava DPD; autor je u starých záznamů null. */
export type DpdUdalosti = { createdAt: string; createdBy?: string | null; cancelledAt: string | null; cancelledBy?: string | null; deliveredAt: string | null };

/**
 * Historie zásilky od nejstaršího po nejnovější: založení, přidání zakázek, odeslání, každá
 * dávka převzetí (zakázky mohou dorazit postupně), storno a přeprava DPD.
 * Skládá se z toho, co už zásilka nese, nic navíc se neukládá.
 */
/** Co do historie přidává přeprava PPL (stejný tvar jako u DPD). */
export type PplUdalosti = DpdUdalosti;

export function historieZasilky(z: Zasilka, kodZakazky: (ticketId: string) => string | null | undefined, dpd?: DpdUdalosti | null, ppl?: PplUdalosti | null): UdalostZasilky[] {
  const out: UdalostZasilky[] = [];
  if (z.createdAt) out.push({ kdy: z.createdAt, text: tr("Zásilka založena"), kdo: z.createdBy });
  // Přidání zakázek: dávky stejného člověka v rámci jedné minuty („Přidat vše“
  // vkládá po jedné). Odebrání z konceptu se nezaznamenává.
  const pridani = new Map<string, { kdy: string; kdo: string | null; kody: string[] }>();
  for (const p of z.polozky) {
    if (!p.addedAt) continue;
    const klic = `${p.addedAt.slice(0, 16)}|${p.addedBy ?? ""}`;
    const d = pridani.get(klic) ?? { kdy: p.addedAt, kdo: p.addedBy, kody: [] };
    if (p.addedAt < d.kdy) d.kdy = p.addedAt;
    d.kody.push(kodZakazky(p.ticketId) || tr("zakázka"));
    pridani.set(klic, d);
  }
  for (const d of pridani.values()) out.push({ kdy: d.kdy, text: tr("Přidáno: {kody}", { kody: d.kody.join(", ") }), kdo: d.kdo });
  if (z.sentAt) {
    const n = z.polozky.length;
    out.push({ kdy: z.sentAt, text: n > 0 ? trN(n, "Odeslána ({n} zakázka)", "Odeslána ({n} zakázky)", "Odeslána ({n} zakázek)") : tr("Odeslána bez zakázek"), kdo: z.sentBy });
  }
  if (dpd?.createdAt) out.push({ kdy: dpd.createdAt, text: tr("Přeprava DPD objednána"), kdo: dpd.createdBy ?? null });
  if (ppl?.createdAt) out.push({ kdy: ppl.createdAt, text: tr("Přeprava PPL založena (štítek)"), kdo: ppl.createdBy ?? null });

  // Dávky převzetí: položky převzaté ve stejný okamžik stejným člověkem.
  const davky = new Map<string, { kdy: string; kdo: string | null; kody: string[] }>();
  for (const p of z.polozky) {
    if (!p.receivedAt) continue;
    const klic = `${p.receivedAt}|${p.receivedBy ?? ""}`;
    const d = davky.get(klic) ?? { kdy: p.receivedAt, kdo: p.receivedBy, kody: [] };
    d.kody.push(kodZakazky(p.ticketId) || tr("zakázka"));
    davky.set(klic, d);
  }
  for (const d of davky.values()) {
    const posledni = z.status === "received" && z.receivedAt === d.kdy;
    out.push({ kdy: d.kdy, text: posledni ? tr("Převzato: {kody} – zásilka kompletní", { kody: d.kody.join(", ") }) : tr("Převzato: {kody}", { kody: d.kody.join(", ") }), kdo: d.kdo ?? (posledni ? z.receivedBy : null) });
  }
  // Zásilka bez zakázek se přebírá jedním potvrzením.
  if (z.status === "received" && z.receivedAt && z.polozky.length === 0) out.push({ kdy: z.receivedAt, text: tr("Zásilka převzata"), kdo: z.receivedBy });

  if (z.cancelledAt) out.push({ kdy: z.cancelledAt, text: tr("Zásilka stornována"), kdo: z.cancelledBy });
  if (dpd?.deliveredAt) out.push({ kdy: dpd.deliveredAt, text: tr("DPD: balík doručen"), kdo: null });
  if (dpd?.cancelledAt) out.push({ kdy: dpd.cancelledAt, text: tr("Přeprava DPD zrušena"), kdo: dpd.cancelledBy ?? null });
  if (ppl?.deliveredAt) out.push({ kdy: ppl.deliveredAt, text: tr("PPL: zásilka doručena"), kdo: null });
  if (ppl?.cancelledAt) out.push({ kdy: ppl.cancelledAt, text: tr("Přeprava PPL zrušena"), kdo: ppl.cancelledBy ?? null });
  return out.sort((a, b) => a.kdy.localeCompare(b.kdy));
}

/**
 * Co se stalo s jednou zakázkou v zásilce: přidání, odeslání, převzetí
 * (u dílčího převzetí autor té dávky) a storno. Pro kartu „Kde je zakázka“.
 */
export function pohybZakazkyVZasilce(z: Zasilka, ticketId: string): UdalostZasilky[] {
  const p = z.polozky.find((x) => x.ticketId === ticketId);
  if (!p) return [];
  const out: UdalostZasilky[] = [];
  if (p.addedAt) out.push({ kdy: p.addedAt, text: tr("Přidána do zásilky"), kdo: p.addedBy });
  if (z.sentAt) out.push({ kdy: z.sentAt, text: tr("Odeslána"), kdo: z.sentBy });
  if (p.receivedAt) out.push({ kdy: p.receivedAt, text: tr("Převzata"), kdo: p.receivedBy ?? (z.receivedAt === p.receivedAt ? z.receivedBy : null) });
  if (z.cancelledAt) out.push({ kdy: z.cancelledAt, text: tr("Zásilka stornována"), kdo: z.cancelledBy });
  return out.sort((a, b) => a.kdy.localeCompare(b.kdy));
}

/** Řádek historie zakázky o přepravě (zásilka mezi pobočkami, DPD). */
export type UdalostPrepravy = { id: string; kdy: string; titulek: string; popis: string; kdo: string | null };

/** Co z objednávky DPD jde do historie – podmnožina ObjednavkaDpd (lib/prepravaDpd). */
export type DpdProHistorii = {
  id: string;
  shipmentId: string;
  mode: "label" | "courier";
  status: string;
  statusText: string | null;
  pickupDate: string | null;
  parcelNumbers: string[];
  createdAt: string;
  createdBy: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  deliveredAt: string | null;
  trackingAt: string | null;
};

/** Co ze zásilky PPL jde do historie – podmnožina ZasilkaPpl (lib/prepravaPpl). */
export type PplProHistorii = {
  id: string;
  shipmentId: string;
  status: string;
  statusText: string | null;
  shipmentNumbers: string[];
  createdAt: string;
  createdBy: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  deliveredAt: string | null;
  trackingAt: string | null;
};

const datumKratce = (d: string) => datumText(new Date(`${d}T12:00:00`), { day: "numeric", month: "numeric" });

/**
 * Přeprava v historii zakázky: pohyb zakázky v zásilkách (přidání, odeslání,
 * převzetí, storno) a objednávky DPD (objednání, zrušení, doručení a poslední
 * stav ze sledování). Jednotlivé události sledování DPD Jobi neukládá, jen
 * poslední známý stav – víc se ukázat nedá.
 */
export function historiePrepravy(
  ticketId: string,
  zasilky: readonly Zasilka[],
  dpd: readonly DpdProHistorii[],
  nazevPobocky: (id: string) => string,
  ppl: readonly PplProHistorii[] = [],
): UdalostPrepravy[] {
  const out: UdalostPrepravy[] = [];
  for (const z of zasilky) {
    const trasa = `${cisloZasilky(z)} · ${nazevPobocky(z.fromBranchId)} → ${nazevPobocky(z.toBranchId)}`;
    for (const [i, e] of pohybZakazkyVZasilce(z, ticketId).entries()) {
      const titulek =
        e.text === tr("Přidána do zásilky") ? tr("Přidána do zásilky")
        : e.text === tr("Odeslána") ? tr("Odeslána v zásilce")
        : e.text === tr("Převzata") ? tr("Převzata na pobočce {pobocka}", { pobocka: nazevPobocky(z.toBranchId) })
        : e.text;
      out.push({ id: `zasilka:${z.id}:${i}`, kdy: e.kdy, titulek, popis: trasa, kdo: e.kdo });
    }
    for (const o of dpd.filter((x) => x.shipmentId === z.id)) {
      const baliky = o.parcelNumbers.length ? tr(" · balík {cisla}", { cisla: o.parcelNumbers.join(", ") }) : "";
      const objednano = o.mode === "courier" ? (o.pickupDate ? tr("DPD: objednán kurýr na {den}", { den: datumKratce(o.pickupDate) }) : tr("DPD: objednán kurýr")) : tr("DPD: vytvořen štítek");
      out.push({ id: `dpd:${o.id}:objednano`, kdy: o.createdAt, titulek: objednano, popis: `${trasa}${baliky}`, kdo: o.createdBy });
      if (o.cancelledAt) out.push({ id: `dpd:${o.id}:zruseno`, kdy: o.cancelledAt, titulek: tr("DPD: přeprava zrušena"), popis: trasa, kdo: o.cancelledBy });
      if (o.deliveredAt) {
        out.push({ id: `dpd:${o.id}:doruceno`, kdy: o.deliveredAt, titulek: tr("DPD: doručeno"), popis: `${trasa}${baliky}`, kdo: null });
      } else if (o.trackingAt && o.status === "in_transit") {
        out.push({ id: `dpd:${o.id}:sledovani`, kdy: o.trackingAt, titulek: tr("DPD: poslední stav ze sledování"), popis: `${o.statusText ?? tr("na cestě")}${baliky}`, kdo: null });
      }
    }
    // Odmítnuté pokusy (PPL zásilku nepřijalo) se do historie zakázky nepíšou.
    for (const o of ppl.filter((x) => x.shipmentId === z.id && x.status !== "error")) {
      const cisla = o.shipmentNumbers.length ? tr(" · zásilka {cisla}", { cisla: o.shipmentNumbers.join(", ") }) : "";
      out.push({ id: `ppl:${o.id}:zalozeno`, kdy: o.createdAt, titulek: tr("PPL: vytvořen štítek"), popis: `${trasa}${cisla}`, kdo: o.createdBy });
      if (o.cancelledAt) out.push({ id: `ppl:${o.id}:zruseno`, kdy: o.cancelledAt, titulek: tr("PPL: zásilka stornována"), popis: trasa, kdo: o.cancelledBy });
      if (o.deliveredAt) {
        out.push({ id: `ppl:${o.id}:doruceno`, kdy: o.deliveredAt, titulek: tr("PPL: doručeno"), popis: `${trasa}${cisla}`, kdo: null });
      } else if (o.trackingAt && o.status === "in_transit") {
        out.push({ id: `ppl:${o.id}:sledovani`, kdy: o.trackingAt, titulek: tr("PPL: poslední stav ze sledování"), popis: `${o.statusText ?? tr("na cestě")}${cisla}`, kdo: null });
      }
    }
  }
  return out.sort((a, b) => b.kdy.localeCompare(a.kdy));
}

/** Zásilky, ve kterých zakázka kdy byla (i stornované a koncepty). */
export async function nactiZasilkyZakazky(ticketId: string): Promise<Zasilka[]> {
  if (!supabase) return [];
  const { data: polozky, error } = await (supabase.from("ticket_shipment_items") as any).select("shipment_id").eq("ticket_id", ticketId);
  if (error) throw new Error(error.message);
  const ids = [...new Set(((polozky ?? []) as { shipment_id: string }[]).map((p) => p.shipment_id))];
  if (ids.length === 0) return [];
  const { data, error: e2 } = await (supabase.from("ticket_shipments") as any).select(SELECT).in("id", ids);
  if (e2) throw new Error(e2.message);
  return ((data ?? []) as Record<string, unknown>[]).map(mapZasilka);
}

/** Kolik položek zásilky chybí (odeslána, ale nepřevzatá). */
export function nepreveztePolozky(z: Zasilka): ZasilkaPolozka[] {
  return z.status === "draft" || z.status === "cancelled" ? [] : z.polozky.filter((p) => !p.receivedAt);
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

function mapPolozka(r: Record<string, unknown>): ZasilkaPolozka {
  return {
    id: str(r.id),
    shipmentId: str(r.shipment_id),
    ticketId: str(r.ticket_id),
    addedAt: str(r.added_at),
    addedBy: typeof r.added_by === "string" ? r.added_by : null,
    receivedAt: typeof r.received_at === "string" ? r.received_at : null,
    receivedBy: typeof r.received_by === "string" ? r.received_by : null,
    note: str(r.note),
  };
}

export function mapZasilka(r: Record<string, unknown>): Zasilka {
  const polozky = Array.isArray(r.ticket_shipment_items) ? (r.ticket_shipment_items as Record<string, unknown>[]).map(mapPolozka) : [];
  polozky.sort((a, b) => a.addedAt.localeCompare(b.addedAt));
  return {
    id: str(r.id),
    serviceId: str(r.service_id),
    cislo: typeof r.cislo === "number" ? r.cislo : Number(r.cislo) || 0,
    fromBranchId: str(r.from_branch_id),
    toBranchId: str(r.to_branch_id),
    status: r.status === "sent" || r.status === "received" || r.status === "cancelled" ? r.status : "draft",
    carrier: str(r.carrier),
    trackingNumber: str(r.tracking_number),
    note: str(r.note),
    createdBy: typeof r.created_by === "string" ? r.created_by : null,
    createdAt: str(r.created_at),
    sentBy: typeof r.sent_by === "string" ? r.sent_by : null,
    sentAt: typeof r.sent_at === "string" ? r.sent_at : null,
    receivedBy: typeof r.received_by === "string" ? r.received_by : null,
    receivedAt: typeof r.received_at === "string" ? r.received_at : null,
    cancelledAt: typeof r.cancelled_at === "string" ? r.cancelled_at : null,
    cancelledBy: typeof r.cancelled_by === "string" ? r.cancelled_by : null,
    polozky,
  };
}

const SELECT = "id, service_id, cislo, from_branch_id, to_branch_id, status, carrier, tracking_number, note, created_by, created_at, sent_by, sent_at, received_by, received_at, cancelled_at, cancelled_by, ticket_shipment_items(id, shipment_id, ticket_id, added_at, added_by, received_at, received_by, note)";

export async function nactiZasilky(serviceId: string): Promise<Zasilka[]> {
  if (!supabase) return [];
  const { data, error } = await (supabase.from("ticket_shipments") as any)
    .select(SELECT)
    .eq("service_id", serviceId)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(mapZasilka);
}

/** Zásilky na cestě: id zásilky → pobočka, odkud vyjela (štítek „Brno → Praha“ v seznamu). */
export async function nactiOdkudCestuji(serviceId: string): Promise<Map<string, string>> {
  if (!supabase) return new Map();
  const { data, error } = await (supabase.from("ticket_shipments") as any)
    .select("id, from_branch_id")
    .eq("service_id", serviceId)
    .eq("status", "sent")
    .limit(500);
  if (error) throw new Error(error.message);
  return new Map(((data ?? []) as { id: string; from_branch_id: string }[]).map((r) => [r.id, r.from_branch_id]));
}

export async function nactiZasilku(id: string): Promise<Zasilka | null> {
  if (!supabase) return null;
  const { data, error } = await (supabase.from("ticket_shipments") as any).select(SELECT).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? mapZasilka(data as Record<string, unknown>) : null;
}

export async function vytvorZasilku(vstup: { serviceId: string; fromBranchId: string; toBranchId: string; carrier?: string; trackingNumber?: string; note?: string }): Promise<Zasilka> {
  if (!supabase) throw new Error(tr("Supabase není k dispozici"));
  const { data, error } = await (supabase.from("ticket_shipments") as any)
    .insert({
      service_id: vstup.serviceId,
      from_branch_id: vstup.fromBranchId,
      to_branch_id: vstup.toBranchId,
      carrier: vstup.carrier?.trim() || null,
      tracking_number: vstup.trackingNumber?.trim() || null,
      note: vstup.note?.trim() || null,
    })
    .select(SELECT)
    .single();
  if (error) throw new Error(error.message);
  return mapZasilka(data as Record<string, unknown>);
}

export async function ulozHlavickuZasilky(id: string, patch: { carrier?: string; trackingNumber?: string; note?: string }): Promise<void> {
  if (!supabase) throw new Error(tr("Supabase není k dispozici"));
  const row: Record<string, unknown> = {};
  if (patch.carrier !== undefined) row.carrier = patch.carrier.trim() || null;
  if (patch.trackingNumber !== undefined) row.tracking_number = patch.trackingNumber.trim() || null;
  if (patch.note !== undefined) row.note = patch.note.trim() || null;
  const { data, error } = await (supabase.from("ticket_shipments") as any).update(row).eq("id", id).select("id");
  if (error) throw new Error(error.message);
  if (nicSeNezmenilo(data)) throw new Error(NIC_SE_NEZMENILO);
}

export async function pridejDoZasilky(shipmentId: string, ticketId: string): Promise<void> {
  if (!supabase) throw new Error(tr("Supabase není k dispozici"));
  const { error } = await (supabase.from("ticket_shipment_items") as any).insert({ shipment_id: shipmentId, ticket_id: ticketId });
  if (error) {
    if (error.code === "23505") throw new Error(tr("Zakázka už v zásilce je, nebo právě cestuje jinou."));
    throw new Error(error.message);
  }
}

export async function odeberZeZasilky(shipmentId: string, ticketId: string): Promise<void> {
  if (!supabase) throw new Error(tr("Supabase není k dispozici"));
  const { data, error } = await (supabase.from("ticket_shipment_items") as any).delete().eq("shipment_id", shipmentId).eq("ticket_id", ticketId).select("id");
  if (error) throw new Error(error.message);
  if (nicSeNezmenilo(data)) throw new Error(NIC_SE_NEZMENILO);
}

export async function smazKoncept(id: string): Promise<void> {
  if (!supabase) throw new Error(tr("Supabase není k dispozici"));
  const { data, error } = await (supabase.from("ticket_shipments") as any).delete().eq("id", id).eq("status", "draft").select("id");
  if (error) throw new Error(error.message);
  if (nicSeNezmenilo(data)) throw new Error(NIC_SE_NEZMENILO);
}

export async function odesliZasilku(id: string): Promise<void> {
  if (!supabase) throw new Error(tr("Supabase není k dispozici"));
  const { error } = await (supabase as any).rpc("zasilka_odeslat", { p_shipment_id: id });
  if (error) throw new Error(error.message);
}

/**
 * Storno zásilky na cestě: nepřevzaté zakázky se vrátí na pobočku odeslání,
 * zásilka zůstane v přehledu jako stornovaná. Dělá databáze (RPC), stejně
 * jako odeslání a převzetí.
 */
export async function stornujZasilku(id: string): Promise<void> {
  if (!supabase) return;
  const { error } = await (supabase as any).rpc("zasilka_stornovat", { p_shipment_id: id });
  if (error) throw new Error(error.message);
}

export async function prevezmiZasilku(id: string, ticketIds: string[]): Promise<void> {
  if (!supabase) throw new Error(tr("Supabase není k dispozici"));
  const { error } = await (supabase as any).rpc("zasilka_prevzit", { p_shipment_id: id, p_ticket_ids: ticketIds });
  if (error) throw new Error(error.message);
}

/**
 * Přidá víc zakázek do konceptu jedním dotazem (místo N vložení a N
 * obnovení přes realtime). Při kolizi (zakázka mezitím odjela jinou
 * zásilkou) se nevloží nic a vrátí se srozumitelná chyba.
 */
export async function pridejDoZasilkyVice(shipmentId: string, ticketIds: string[]): Promise<void> {
  if (!supabase) throw new Error(tr("Supabase není k dispozici"));
  const ids = [...new Set(ticketIds)];
  if (ids.length === 0) return;
  const { error } = await (supabase.from("ticket_shipment_items") as any).insert(ids.map((ticket_id) => ({ shipment_id: shipmentId, ticket_id })));
  if (error) {
    if (error.code === "23505") throw new Error(tr("Některá zakázka už v zásilce je, nebo právě cestuje jinou. Obnovte stránku a zkuste to znovu."));
    throw new Error(error.message);
  }
}

/** Zakázka, jak ji potřebuje stránka Zásilky (položky, nabídka, protokol). */
export type ZakazkaZasilky = {
  id: string;
  code: string;
  title: string;
  customerName: string;
  serial: string;
  status: string | null;
  branchId: string | null;
  locationBranchId: string | null;
  transitShipmentId: string | null;
};

const SLOUPCE_ZAKAZKY = "id, code, title, customer_name, device_serial, status, branch_id, location_branch_id, transit_shipment_id";

export function mapZakazkaZasilky(r: Record<string, unknown>): ZakazkaZasilky {
  return {
    id: str(r.id),
    code: str(r.code),
    title: str(r.title),
    customerName: str(r.customer_name),
    serial: str(r.device_serial),
    status: typeof r.status === "string" ? r.status : null,
    branchId: typeof r.branch_id === "string" ? r.branch_id : null,
    locationBranchId: typeof r.location_branch_id === "string" ? r.location_branch_id : null,
    transitShipmentId: typeof r.transit_shipment_id === "string" ? r.transit_shipment_id : null,
  };
}

/**
 * Zakázky podle id (položky načtených zásilek), po dávkách, ať URL
 * nepřeteče. Dřív se brala „3000 nejnovějších zakázek servisu“ a položky
 * starších zásilek se tvářily jako „mimo váš přístup“.
 */
export async function nactiZakazkyPodleId(serviceId: string, ids: readonly string[]): Promise<ZakazkaZasilky[]> {
  if (!supabase || ids.length === 0) return [];
  const unikatni = [...new Set(ids)];
  const davky: string[][] = [];
  for (let i = 0; i < unikatni.length; i += 150) davky.push(unikatni.slice(i, i + 150));
  const vysledky = await Promise.all(davky.map(async (d) => {
    const { data, error } = await (supabase!.from("tickets") as any).select(SLOUPCE_ZAKAZKY).eq("service_id", serviceId).in("id", d);
    if (error) throw new Error(error.message);
    return ((data ?? []) as Record<string, unknown>[]).map(mapZakazkaZasilky);
  }));
  return vysledky.flat();
}

/**
 * Zakázky, které jdou do konceptu z dané pobočky: fyzicky tam jsou
 * (umístění = pobočka, nebo bez umístění a pobočka přijetí = ona)
 * a právě necestují. Nejnovější napřed.
 */
export async function nactiZakazkyNaPobocce(serviceId: string, branchId: string, limit = 400): Promise<ZakazkaZasilky[]> {
  if (!supabase) return [];
  const { data, error } = await (supabase.from("tickets") as any)
    .select(SLOUPCE_ZAKAZKY)
    .eq("service_id", serviceId)
    .is("deleted_at", null)
    .is("transit_shipment_id", null)
    .or(`location_branch_id.eq.${branchId},and(location_branch_id.is.null,branch_id.eq.${branchId})`)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(mapZakazkaZasilky);
}

/** Zakázka podle čísla (napsaného nebo naskenovaného), bez ohledu na velikost písmen. */
export async function nactiZakazkuPodleKodu(serviceId: string, kod: string): Promise<ZakazkaZasilky | null> {
  if (!supabase) return null;
  const k = kod.trim().replace(/\s+/g, "");
  if (!k) return null;
  const { data, error } = await (supabase.from("tickets") as any)
    .select(SLOUPCE_ZAKAZKY)
    .eq("service_id", serviceId)
    .is("deleted_at", null)
    .ilike("code", k.replace(/[%_\\]/g, "\\$&"))
    .limit(1);
  if (error) throw new Error(error.message);
  const r = ((data ?? []) as Record<string, unknown>[])[0];
  return r ? mapZakazkaZasilky(r) : null;
}

/** Zakázky z pobočky `domu`, které leží na pobočce `kde` a můžou jet zpátky domů. */
export async function nactiVracejiciSe(serviceId: string, kde: string, domu: string): Promise<ZakazkaZasilky[]> {
  if (!supabase) return [];
  const { data, error } = await (supabase.from("tickets") as any)
    .select(SLOUPCE_ZAKAZKY)
    .eq("service_id", serviceId)
    .is("deleted_at", null)
    .is("transit_shipment_id", null)
    .eq("location_branch_id", kde)
    .eq("branch_id", domu)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(mapZakazkaZasilky);
}

/** Kolik zásilek jede na pobočku (bez pobočky všechny na cestě) – jen počet, bez položek. */
export async function pocetPrichozichZasilek(serviceId: string, branchId: string | null): Promise<number> {
  if (!supabase) return 0;
  let q = (supabase.from("ticket_shipments") as any).select("id", { count: "exact", head: true }).eq("service_id", serviceId).eq("status", "sent");
  if (branchId) q = q.eq("to_branch_id", branchId);
  const { count, error } = await q;
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/**
 * Realtime: cokoli na zásilkách nebo položkách servisu. Vrací odhlášení.
 * `jenHlavicky`: jen tabulka zásilek (stačí na počet zásilek na cestě –
 * kompletní převzetí mění stav zásilky).
 */
export function subscribeZasilky(serviceId: string, onChange: () => void, v: { jenHlavicky?: boolean } = {}): () => void {
  if (!supabase) return () => {};
  let channel = supabase
    .channel(`ticket_shipments:${serviceId}:${v.jenHlavicky ? "h" : "v"}:${Math.random().toString(36).slice(2, 8)}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "ticket_shipments", filter: `service_id=eq.${serviceId}` }, () => onChange());
  if (!v.jenHlavicky) channel = channel.on("postgres_changes", { event: "*", schema: "public", table: "ticket_shipment_items" }, () => onChange());
  channel.subscribe();
  return () => { void supabase!.removeChannel(channel); };
}

/**
 * Otevřený koncept z dané pobočky na druhou – ten, do kterého se přidává
 * z detailu zakázky. Nejnovější, když je jich víc.
 */
export function otevrenyKoncept(zasilky: Zasilka[], fromBranchId: string, toBranchId: string): Zasilka | null {
  return zasilky.find((z) => z.status === "draft" && z.fromBranchId === fromBranchId && z.toBranchId === toBranchId) ?? null;
}

/**
 * Kam se zakázka z místa `odkud` posílá, když má servis právě dvě pobočky:
 * na tu druhou. S více pobočkami si cíl vybírá člověk.
 */
export function druhaPobocka(branches: Array<{ id: string }>, odkud: string): string | null {
  if (branches.length !== 2) return null;
  const jina = branches.find((b) => b.id !== odkud);
  return jina?.id ?? null;
}

/** HTML předávacího protokolu do krabice – tiskne se dialogem prohlížeče. */
// bez-prekladu-od: tištěný předávací protokol
export function htmlProtokolu(z: Zasilka, ctx: {
  nazevPobocky: (id: string) => string;
  zakazky: Array<{ ticketId: string; code: string; device: string; customer: string; serial?: string }>;
  servis?: string;
}): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
  const datum = (iso: string | null) => (iso ? new Date(iso).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
  const radky = ctx.zakazky
    .map((t, i) => `<tr><td>${i + 1}</td><td><b>${esc(t.code)}</b></td><td>${esc(t.device)}${t.serial ? `<br><small>${esc(t.serial)}</small>` : ""}</td><td>${esc(t.customer)}</td><td class="box"></td></tr>`)
    .join("");
  return `<!doctype html><html lang="cs"><head><meta charset="utf-8"><title>Předávací protokol ${esc(cisloZasilky(z))}</title>
<style>
  body{font-family:-apple-system,system-ui,Segoe UI,Roboto,Arial,sans-serif;color:#111;margin:24mm 18mm;font-size:12pt}
  h1{font-size:18pt;margin:0 0 4mm} .meta{color:#444;margin-bottom:8mm;line-height:1.5}
  table{width:100%;border-collapse:collapse;font-size:11pt} th,td{border:1px solid #999;padding:6px 8px;text-align:left;vertical-align:top}
  th{background:#eee} td.box{width:14mm} small{color:#555}
  .podpisy{display:flex;gap:20mm;margin-top:16mm} .podpisy div{flex:1;border-top:1px solid #333;padding-top:3mm;font-size:10pt;color:#444}
  @media print{body{margin:0}}
</style></head><body>
<h1>Předávací protokol ${esc(cisloZasilky(z))}</h1>
<div class="meta">
  ${ctx.servis ? `<div>${esc(ctx.servis)}</div>` : ""}
  <div><b>Z pobočky:</b> ${esc(ctx.nazevPobocky(z.fromBranchId))} &nbsp;→&nbsp; <b>Na pobočku:</b> ${esc(ctx.nazevPobocky(z.toBranchId))}</div>
  <div><b>Odesláno:</b> ${esc(datum(z.sentAt) || "—")}${z.carrier ? ` &nbsp;·&nbsp; <b>Dopravce:</b> ${esc(z.carrier)}` : ""}${z.trackingNumber ? ` &nbsp;·&nbsp; <b>Sledovací číslo:</b> ${esc(z.trackingNumber)}` : ""}</div>
  ${z.note ? `<div><b>Poznámka:</b> ${esc(z.note)}</div>` : ""}
  <div><b>Počet zakázek:</b> ${ctx.zakazky.length}</div>
</div>
<table><thead><tr><th>#</th><th>Zakázka</th><th>Zařízení</th><th>Zákazník</th><th>Převzato</th></tr></thead><tbody>${radky}</tbody></table>
<div class="podpisy"><div>Odeslal (jméno, podpis)</div><div>Převzal (jméno, podpis, datum)</div></div>
</body></html>`;
}
// bez-prekladu-do

// ---------------------------------------------------------------------------
// Nastavení modulu a odvozené věci (postup zakázky, upozornění)

/** Volby modulu (service_settings.config.zasilky_*). */
export type NastaveniZasilek = {
  /** Kroky „Odesláno / Převzato / Zpět“ v Postupu zakázky. */
  postup: boolean;
  /** Rychlý filtr „Přesuny“ v seznamu zakázek. */
  filtr: boolean;
  /** Po kolika dnech bez změny na cizí pobočce zakázka svítí; 0 = vypnuto. */
  upozorneniDni: number;
  /** Zákaznický portál řekne „Zařízení je v opravně“, když je zakázka mimo svou pobočku. */
  portal: boolean;
  /**
   * Stavy, ve kterých zakázka z cizí pobočky „může jet domů“ (nabídka v konceptu).
   * null = servis nevybral, nabízí se všechny (původní chování).
   */
  stavyDomu: string[] | null;
  /**
   * Výchozí dopravce podle trasy, klíč `odkud>kam` (id poboček). Chybějící
   * trasa = automaticky (podle svozu PPL pobočky odeslání).
   */
  dopravceTras: Record<string, "ppl" | "dpd">;
};

/** Klíč trasy v `zasilky_dopravce_tras`. */
export function klicTrasy(odkud: string, kam: string): string {
  return `${odkud}>${kam}`;
}

/** Dopravce nastavený pro trasu; null = automaticky. */
export function dopravceTrasy(n: Pick<NastaveniZasilek, "dopravceTras">, odkud: string, kam: string): "ppl" | "dpd" | null {
  return n.dopravceTras[klicTrasy(odkud, kam)] ?? null;
}

function normalizujDopravceTras(v: unknown): Record<string, "ppl" | "dpd"> {
  const out: Record<string, "ppl" | "dpd"> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, d] of Object.entries(v as Record<string, unknown>)) {
    if (/^[^>]+>[^>]+$/.test(k) && (d === "ppl" || d === "dpd")) out[k] = d;
  }
  return out;
}

/** Seznam stavů z configu; prázdný nebo chybný = null (nevybráno). */
export function normalizujStavyDomu(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  const klice = [...new Set(v.filter((x): x is string => typeof x === "string" && x.trim() !== ""))];
  return klice.length > 0 ? klice : null;
}

export function normalizujNastaveniZasilek(config: Record<string, unknown> | null | undefined): NastaveniZasilek {
  const c = config ?? {};
  const dni = typeof c.zasilky_upozorneni_dni === "number" && Number.isFinite(c.zasilky_upozorneni_dni) ? Math.max(0, Math.floor(c.zasilky_upozorneni_dni)) : 0;
  return {
    postup: c.zasilky_postup !== false,
    filtr: c.zasilky_filtr !== false,
    upozorneniDni: Math.min(365, dni),
    portal: c.zasilky_portal !== false,
    stavyDomu: normalizujStavyDomu(c.zasilky_stavy_domu),
    dopravceTras: normalizujDopravceTras(c.zasilky_dopravce_tras),
  };
}

/**
 * Může zakázka touto zásilkou jet domů? Musí patřit cílové pobočce a, pokud
 * servis stavy vybral, být v jednom z nich. Bez výběru stačí pobočka.
 */
export function muzeJetDomu(
  t: { branchId: string | null; status: string | null },
  cilovaPobockaId: string,
  stavyDomu: string[] | null,
): boolean {
  if (!t.branchId || t.branchId !== cilovaPobockaId) return false;
  if (!stavyDomu) return true;
  return !!t.status && stavyDomu.includes(t.status);
}

/**
 * Nabídka zakázek do konceptu zásilky: „domů“ (zakázky cílové pobočky
 * v povolených stavech, hotové napřed) a ostatní. Zakázky cílové pobočky
 * v jiných stavech spadnou mezi ostatní, aby šly přidat ručně.
 */
export function nabidkaDoKonceptu(
  kandidati: ZakazkaZasilky[],
  opts: {
    vZasilce: Iterable<string>;
    cilovaPobockaId: string;
    hledat: string;
    iHotove: boolean;
    jeHotova: (status: string) => boolean;
    stavyDomu: string[] | null;
  },
): { domu: ZakazkaZasilky[]; ostatni: ZakazkaZasilky[] } {
  const domu: ZakazkaZasilky[] = [];
  const ostatni: ZakazkaZasilky[] = [];
  const uz = new Set(opts.vZasilce);
  const q = bezDiakritiky(opts.hledat.trim());
  for (const t of kandidati) {
    if (uz.has(t.id) || t.transitShipmentId) continue;
    if (q && !bezDiakritiky(`${t.code} ${t.title} ${t.customerName} ${t.serial}`).includes(q)) continue;
    if (muzeJetDomu(t, opts.cilovaPobockaId, opts.stavyDomu)) { domu.push(t); continue; }
    if (!opts.iHotove && t.status && opts.jeHotova(t.status)) continue;
    ostatni.push(t);
  }
  const hotova = (t: ZakazkaZasilky) => Number(!!t.status && opts.jeHotova(t.status));
  domu.sort((a, b) => hotova(b) - hotova(a));
  return { domu, ostatni };
}

/**
 * Kolik dní zakázka leží mimo svou pobočku bez změny; null, když je doma
 * nebo když upozornění není zapnuté / limit nepřekročila.
 * „Bez změny“ = podle updated_at (mění se s každým uložením, i změnou stavu).
 */
export function dniBezZmenyJinde(
  t: { branchId?: string | null; locationBranchId?: string | null; transitShipmentId?: string | null; updatedAt?: string | null },
  limitDni: number,
  ted: Date = new Date(),
): number | null {
  if (limitDni <= 0 || !t.updatedAt) return null;
  if (umisteniZakazky(t).druh === "doma") return null;
  const d = new Date(t.updatedAt);
  if (Number.isNaN(d.getTime())) return null;
  const dni = Math.floor((ted.getTime() - d.getTime()) / 86_400_000);
  return dni >= limitDni ? dni : null;
}

export type KrokPresunu = {
  id: "odeslano" | "prevzato" | "zpet";
  label: string;
  hotovo: boolean;
  poznamka?: string;
  /** Nabídnout tlačítko „Kde je zakázka“ (přidání do zásilky). */
  akce?: boolean;
};

/**
 * Kroky přesunu do Postupu zakázky. Prázdné, dokud zakázka nikam nejela
 * a není v žádném konceptu – zakázka opravená doma žádné kroky nedostane.
 *
 *   predOpravou: „Odesláno do Prahy“, „Převzato v Praze“
 *   poOprave:    „Zpět v Brně“
 */
export function krokyPresunu(
  t: { id: string; branchId?: string | null; locationBranchId?: string | null; transitShipmentId?: string | null },
  historie: Zasilka[],
  nazevPobocky: (id: string) => string,
  hotovaOprava: boolean,
): { predOpravou: KrokPresunu[]; poOprave: KrokPresunu[] } {
  const home = t.branchId ?? null;
  const u = umisteniZakazky(t);
  // Stornovaná zásilka se nepočítá – zakázka se s ní nikam nepřesunula.
  const serazene = historie.filter((z) => z.status !== "cancelled").sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const tam = serazene.find((z) => z.toBranchId !== home) ?? null;
  const zpet = [...serazene].reverse().find((z) => z.toBranchId === home && (!tam || z.createdAt >= tam.createdAt)) ?? null;
  if (!tam && u.druh === "doma") return { predOpravou: [], poOprave: [] };

  const polozka = (z: Zasilka | null) => z?.polozky.find((p) => p.ticketId === t.id) ?? null;
  const ciziId = tam?.toBranchId ?? (u.druh === "jinde" ? u.branchId : u.druh === "na_ceste" ? u.doBranchId : null);
  const cizi = ciziId ? nazevPobocky(ciziId) : tr("jiné pobočky");
  const doma = home ? nazevPobocky(home) : tr("své pobočky");

  const odeslano = !!tam && tam.status !== "draft";
  const prevzato = !!polozka(tam)?.receivedAt || u.druh === "jinde" || (!!zpet && zpet.status !== "draft");
  const zpetPrevzato = !!polozka(zpet)?.receivedAt || (odeslano && u.druh === "doma" && !t.transitShipmentId && !!zpet);

  const predOpravou: KrokPresunu[] = [
    {
      id: "odeslano",
      label: tr("Odesláno do pobočky {cizi}", { cizi }),
      hotovo: odeslano,
      poznamka: !odeslano && tam?.status === "draft" ? tr("V konceptu zásilky {cislo}, čeká na odeslání", { cislo: cisloZasilky(tam) }) : undefined,
    },
    {
      id: "prevzato",
      label: tr("Převzato v pobočce {cizi}", { cizi }),
      hotovo: prevzato,
      poznamka: odeslano && !prevzato ? tr("Na cestě") : undefined,
    },
  ];
  const poOprave: KrokPresunu[] = [
    {
      id: "zpet",
      label: tr("Zpět v pobočce {doma}", { doma }),
      hotovo: zpetPrevzato,
      poznamka: zpetPrevzato
        ? undefined
        : zpet?.status === "draft"
          ? tr("V konceptu zpáteční zásilky {cislo}", { cislo: cisloZasilky(zpet) })
          : zpet?.status === "sent"
            ? tr("Na cestě zpět")
            : prevzato && hotovaOprava
              ? tr("Opraveno – přidejte do zásilky zpět")
              : undefined,
      akce: !zpetPrevzato && !zpet && prevzato && hotovaOprava,
    },
  ];
  return { predOpravou, poOprave };
}
