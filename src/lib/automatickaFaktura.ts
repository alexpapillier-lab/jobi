/**
 * Automatická faktura při změně stavu zakázky – klientská část.
 *
 * Rozhoduje a fakturu zakládá server (migrace 20270122100000, edge funkce
 * faktury-automaticky): trigger na tickets zařadí zakázku do fronty, edge
 * funkce složí položky stejnou logikou jako „Vystavit fakturu“ v detailu
 * a SQL funkce pod zámkem zakázky zkontroluje, že zakázka fakturu ještě nemá.
 * Klient tu jen:
 *  - čte a ukládá nastavení (zápis smí jen majitel/správce – RLS),
 *  - po změně stavu „šťouchne“ do edge funkce, aby faktura vznikla hned
 *    (jinak ji do minuty zpracuje plánovač),
 *  - ukazuje výsledek (koncept ke kontrole, přeskočení, chybu).
 * Z faktury se nikdy nic neeviduje (EET) ani neposílá.
 */
import { supabase, supabaseFetch, getSupabaseClient } from "./supabaseClient";
import { textChyby } from "../utils/errorNormalizer";

export type RezimAutoFaktury = "koncept" | "vystavit";

export type NastaveniAutoFaktury = {
  zapnuto: boolean;
  stavKey: string | null;
  rezim: RezimAutoFaktury;
  /** Od kterého dne se faktury vytvářejí (RRRR-MM-DD); null = hned. */
  platneOd: string | null;
  /** Po zaplacení v Pokladně vystavenou fakturu rovnou vytisknout. */
  tiskPoZaplaceni: boolean;
};

export const VYCHOZI_NASTAVENI: NastaveniAutoFaktury = { zapnuto: false, stavKey: null, rezim: "koncept", platneOd: null, tiskPoZaplaceni: false };

export type StavFronty = "ceka" | "zpracovava" | "hotovo" | "preskoceno" | "chyba";

/** Řádek `faktury_auto_zakazky` – výsledek automatické faktury u jedné zakázky. */
export type VysledekAutoFaktury = {
  ticket_id: string;
  stav: StavFronty;
  duvod: string | null;
  zprava: string | null;
  invoice_id: string | null;
  cislo: string | null;
  stav_zakazky?: string | null;
  updated_at?: string | null;
  zpracovano_at?: string | null;
};

export type ChybaSouhrnu = {
  id: string;
  customer_id: string;
  mesic: string;
  zprava: string | null;
  updated_at?: string | null;
};

/** Tabulka ještě není na serveru (migrace nenasazená) – UI se pak jen neukáže. */
export function chybiTabulka(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  if (!e) return false;
  if (e.code === "42P01" || e.code === "PGRST205" || e.code === "42703" || e.code === "PGRST204") return true;
  const m = (e.message ?? "").toLowerCase();
  return m.includes("does not exist") || m.includes("could not find") || m.includes("schema cache");
}

export function nastaveniZRadku(r: { zapnuto?: unknown; stav_key?: unknown; rezim?: unknown; platne_od?: unknown; tisk_po_zaplaceni?: unknown } | null | undefined): NastaveniAutoFaktury {
  if (!r) return { ...VYCHOZI_NASTAVENI };
  return {
    zapnuto: r.zapnuto === true,
    stavKey: typeof r.stav_key === "string" && r.stav_key.trim() ? r.stav_key : null,
    rezim: r.rezim === "vystavit" ? "vystavit" : "koncept",
    platneOd: typeof r.platne_od === "string" && r.platne_od ? r.platne_od : null,
    tiskPoZaplaceni: r.tisk_po_zaplaceni === true,
  };
}

/** Null = nejde zjistit (server bez migrace nebo chyba). */
export async function nactiNastaveni(serviceId: string): Promise<NastaveniAutoFaktury | null> {
  if (!supabase) return null;
  const { data, error } = await (supabase.from("faktury_auto_nastaveni") as any)
    .select("zapnuto, stav_key, rezim, platne_od, tisk_po_zaplaceni")
    .eq("service_id", serviceId)
    .maybeSingle();
  if (error) return null;
  return nastaveniZRadku(data);
}

export async function ulozNastaveni(serviceId: string, n: NastaveniAutoFaktury): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!supabase) return { ok: false, error: "Supabase není k dispozici" };
  if (n.zapnuto && !n.stavKey) return { ok: false, error: "Vyberte stav, při kterém se má faktura vytvořit." };
  const { error } = await (supabase.from("faktury_auto_nastaveni") as any)
    .upsert({ service_id: serviceId, zapnuto: n.zapnuto, stav_key: n.stavKey, rezim: n.rezim, platne_od: n.platneOd, tisk_po_zaplaceni: n.tiskPoZaplaceni }, { onConflict: "service_id" });
  if (error) return { ok: false, error: error.message ?? String(error) };
  return { ok: true };
}

async function zavolej(body: Record<string, unknown>): Promise<{ ok: boolean; data?: any; error?: string; status?: number }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: "Supabase není k dispozici" };
  const { data: sessionData } = await client.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) return { ok: false, error: "Nepřihlášeno" };
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? "";
  try {
    const res = await supabaseFetch(`${url}/functions/v1/faktury-automaticky`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const raw = await res.text();
    let data: any = {};
    try { if (raw) data = JSON.parse(raw); } catch { /* prázdná odpověď */ }
    if (!res.ok) return { ok: false, status: res.status, error: data?.error ?? `HTTP ${res.status}` };
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: textChyby(e) };
  }
}

/**
 * Zpracuje automatickou fakturu zakázky hned (po změně stavu), `znovu`
 * po chybě nebo přeskočení zkusí znovu. Vrací aktuální výsledek, null =
 * zakázka ve frontě není (stav nesouhlasí, automatická faktura vypnutá).
 */
export async function zpracujAutoFakturu(ticketId: string, znovu = false): Promise<{ ok: true; vysledek: VysledekAutoFaktury | null } | { ok: false; error: string }> {
  const r = await zavolej({ ticket_id: ticketId, ...(znovu ? { znovu: true } : {}) });
  if (!r.ok) return { ok: false, error: r.error ?? "Neznámá chyba" };
  const v = r.data?.vysledek;
  return { ok: true, vysledek: v ? ({ ticket_id: ticketId, ...v } as VysledekAutoFaktury) : null };
}

export type VysledekSouhrnu = { customer_id: string; firma_id: string | null; stav: string; cislo?: string | null; invoice_id?: string | null; zprava?: string | null; pocet: number };

/** Připraví koncepty souhrnných faktur za minulý měsíc (jen majitel/správce). */
export async function pripravSouhrnneFaktury(serviceId: string): Promise<{ ok: true; mesic: string; vysledky: VysledekSouhrnu[]; preskoceno?: string } | { ok: false; error: string }> {
  const r = await zavolej({ mode: "souhrny", service_id: serviceId });
  if (!r.ok) return { ok: false, error: r.error ?? "Neznámá chyba" };
  return { ok: true, mesic: r.data?.mesic ?? "", vysledky: Array.isArray(r.data?.vysledky) ? r.data.vysledky : [], preskoceno: r.data?.preskoceno ?? undefined };
}

/** Shrnutí výsledku přípravy souhrnů do jedné věty pro toast. */
export function textVysledkuSouhrnu(vysledky: VysledekSouhrnu[], preskoceno?: string): string {
  if (preskoceno) return `Souhrnné faktury se nepřipravily: ${preskoceno}`;
  const nove = vysledky.filter((v) => v.stav === "hotovo").length;
  const uz = vysledky.filter((v) => v.stav === "existuje").length;
  const chyby = vysledky.filter((v) => v.stav === "chyba").length;
  if (vysledky.length === 0) return "Za minulý měsíc není co souhrnně fakturovat.";
  const casti: string[] = [];
  if (nove) casti.push(`připraveno ${nove} ${nove === 1 ? "koncept" : nove < 5 ? "koncepty" : "konceptů"}`);
  if (uz) casti.push(`${uz} už ${uz === 1 ? "existoval" : "existovaly"}`);
  if (chyby) casti.push(`${chyby} se ${chyby === 1 ? "nepodařil" : "nepodařily"}`);
  return `Souhrnné faktury: ${casti.join(", ")}.`;
}

const POLI_VYSLEDKU = "ticket_id, stav, duvod, zprava, invoice_id, cislo, stav_zakazky, updated_at, zpracovano_at";

export async function nactiVysledekZakazky(ticketId: string): Promise<VysledekAutoFaktury | null> {
  if (!supabase) return null;
  const { data, error } = await (supabase.from("faktury_auto_zakazky") as any)
    .select(POLI_VYSLEDKU)
    .eq("ticket_id", ticketId)
    .maybeSingle();
  if (error || !data) return null;
  return data as VysledekAutoFaktury;
}

/**
 * Výsledek, který už je konečný. Frontu mohl právě rozdělat plánovač na
 * serveru nebo druhá pokladna, pak se na ni chvíli počká.
 */
export async function pockejNaVysledek(ticketId: string, prvni: VysledekAutoFaktury | null): Promise<VysledekAutoFaktury | null> {
  let v = prvni;
  for (let i = 0; i < 8 && v && (v.stav === "ceka" || v.stav === "zpracovava"); i++) {
    await new Promise((r) => setTimeout(r, 1500));
    v = await nactiVysledekZakazky(ticketId);
  }
  return v;
}

/** Zakázky s fakturou vystavenou v okně platby: po zaplacení se už nehlásí jako nová. */
export const vystavenoVOkne = new Set<string>();

/**
 * Vystaví fakturu ještě před platbou (okno platby, karta). Zakázka nemění
 * stav. Opakované volání vrátí tutéž fakturu. Null = server to ještě neumí.
 */
export async function vystavPredPlatbou(ticketId: string): Promise<VysledekAutoFaktury | null> {
  const client = getSupabaseClient();
  if (!client) throw new Error("Supabase není k dispozici");
  const { data, error } = await (client as any).rpc("faktura_auto_pred_platbou", { p_ticket_id: ticketId });
  if (error) {
    if (error.code === "PGRST202") return null;
    throw new Error(textChyby(error));
  }
  if (!data) return null;
  let v = { ticket_id: ticketId, ...data } as VysledekAutoFaktury;
  if (v.stav === "ceka" || v.stav === "zpracovava") {
    const r = await zpracujAutoFakturu(ticketId);
    // Bez odpovědi funkce frontu dodělá plánovač na serveru – počká se na něj.
    if (r.ok && r.vysledek) v = r.vysledek;
    v = (await pockejNaVysledek(ticketId, v)) ?? v;
  }
  if (v.stav === "hotovo") vystavenoVOkne.add(ticketId);
  return v;
}

/**
 * Zakázka se právě zaplatila, ale její automatickou fakturu předtím někdo
 * stornoval: vystaví se nová. Bez stornované faktury neudělá nic, běžnou
 * fakturu dál zakládá změna stavu. Vrací text chyby; platba už je zapsaná.
 */
export async function vystavZnovuPoStornu(serviceId: string, ticketId: string): Promise<string | null> {
  try {
    const v = await nactiVysledekZakazky(ticketId);
    if (v?.stav !== "hotovo" || !v.invoice_id || !supabase) return null;
    const { data } = await (supabase.from("invoices") as any).select("status").eq("id", v.invoice_id).maybeSingle();
    if ((data as { status?: string } | null)?.status !== "cancelled") return null;
    const n = await nactiNastaveni(serviceId);
    if (!n?.zapnuto || n.rezim !== "vystavit") return null;
    const nova = await vystavPredPlatbou(ticketId);
    // „Už má fakturu“ znamená, že ji mezitím vystavil někdo ručně.
    if (!nova || nova.stav === "hotovo" || nova.duvod === "vyfakturovano") return null;
    return nova.stav === "ceka" || nova.stav === "zpracovava" ? "ještě se připravuje, za chvíli bude na stránce Faktury" : nova.zprava ?? "vystavte ji ručně";
  } catch (e) {
    return textChyby(e);
  }
}

/** Nevyřešené chyby servisu – pro upozornění na stránce Faktury. */
export async function nactiChyby(serviceId: string): Promise<{ zakazky: VysledekAutoFaktury[]; souhrny: ChybaSouhrnu[] }> {
  const prazdne = { zakazky: [], souhrny: [] };
  if (!supabase) return prazdne;
  const [z, s] = await Promise.all([
    (supabase.from("faktury_auto_zakazky") as any)
      .select(POLI_VYSLEDKU).eq("service_id", serviceId).eq("stav", "chyba").order("updated_at", { ascending: false }).limit(50),
    (supabase.from("faktury_auto_souhrny") as any)
      .select("id, customer_id, mesic, zprava, updated_at").eq("service_id", serviceId).eq("stav", "chyba").order("updated_at", { ascending: false }).limit(50),
  ]);
  return { zakazky: z.error ? [] : (z.data ?? []), souhrny: s.error ? [] : (s.data ?? []) };
}

/** Text výsledku pro detail a historii zakázky. Null = nic neukazovat. */
export function popisVysledku(v: VysledekAutoFaktury | null | undefined): { text: string; ton: "ok" | "info" | "chyba" } | null {
  if (!v) return null;
  switch (v.stav) {
    case "ceka":
    case "zpracovava":
      return { text: "Automatická faktura se připravuje…", ton: "info" };
    case "hotovo": {
      const cislo = v.cislo ? ` ${v.cislo}` : "";
      const zaver = v.duvod === "koncept" ? " (koncept ke kontrole)" : "";
      return { text: `Automaticky vytvořena faktura${cislo}${zaver}${v.zprava ? ` – ${v.zprava}` : ""}`, ton: "ok" };
    }
    case "preskoceno":
      // Souhrnná faktura i už existující faktura jsou očekávané – ukáže se jen v historii.
      return { text: `Automatická faktura se nevytvořila: ${v.zprava ?? v.duvod ?? "přeskočeno"}`, ton: "info" };
    case "chyba":
      return { text: v.zprava ?? "Automatickou fakturu se nepodařilo vytvořit.", ton: "chyba" };
    default:
      return null;
  }
}

/* ----- Zákazník: souhrnná faktura za měsíc ----- */

/** Null = nejde zjistit (server bez migrace) – přepínač se pak neukáže. */
export async function nactiSouhrnnouMesicne(customerId: string): Promise<boolean | null> {
  if (!supabase) return null;
  try {
    const { data, error } = await (supabase.from("customers") as any)
      .select("souhrnna_faktura_mesicne")
      .eq("id", customerId)
      .maybeSingle();
    if (error || !data) return null;
    return (data as { souhrnna_faktura_mesicne?: boolean | null }).souhrnna_faktura_mesicne === true;
  } catch {
    return null;
  }
}

export async function ulozSouhrnnouMesicne(
  customerId: string,
  serviceId: string,
  hodnota: boolean,
): Promise<{ ok: true; version: number | null } | { ok: false; error: unknown }> {
  if (!supabase) return { ok: false, error: new Error("Supabase není k dispozici") };
  const { data, error } = await (supabase.from("customers") as any)
    .update({ souhrnna_faktura_mesicne: hodnota })
    .eq("id", customerId)
    .eq("service_id", serviceId)
    .select("version")
    .maybeSingle();
  if (error) return { ok: false, error };
  if (!data) return { ok: false, error: new Error("Zákazníka nelze upravit (chybí oprávnění, nebo byl smazán).") };
  const v = (data as { version?: unknown }).version;
  return { ok: true, version: typeof v === "number" ? v : null };
}

/**
 * Řádek historie zakázky z výsledku automatické faktury (titulek + popis).
 * Do ticket_history se nezapisuje – sloučí se při načtení historie, stejně
 * jako přeprava. Čekající zpracování se v historii neukazuje.
 */
export function zaznamHistorie(v: VysledekAutoFaktury | null | undefined): { titulek: string; popis: string | null; kdy: string | null } | null {
  if (!v) return null;
  const kdy = v.zpracovano_at ?? v.updated_at ?? null;
  if (v.stav === "hotovo") {
    const titulek = `Automaticky vytvořena faktura${v.cislo ? ` ${v.cislo}` : ""}`;
    const popis = [v.duvod === "koncept" ? "Koncept ke kontrole – vystavíte ho na stránce Faktury." : "Faktura je vystavená.", v.zprava].filter(Boolean).join(" ");
    return { titulek, popis, kdy };
  }
  if (v.stav === "preskoceno") return { titulek: "Automatická faktura se nevytvořila", popis: v.zprava ?? null, kdy };
  if (v.stav === "chyba") return { titulek: "Automatickou fakturu se nepodařilo vytvořit", popis: v.zprava ?? null, kdy };
  return null;
}
