/**
 * Přeprava PPL ze Zásilek (přesuny zakázek mezi pobočkami) – vedle DPD.
 *
 * Akce (přihlášený člen servisu, token v Authorization):
 *   { action: "create", shipmentId, parcels, note? } → založí zásilku u PPL a vrátí štítek (base64)
 *   { action: "label",  shipmentId }   → PDF štítek (base64); dokud ho PPL připravuje, 409
 *   { action: "track",  shipmentId }   → dotáhne dávku a stav ze sledování
 *   { action: "cancel", shipmentId }   → storno u PPL (jen před převzetím)
 * Z cronu (preprava_ppl_tick, tajemství z Vaultu):
 *   { secret, action: "track_all" }    → projde rozjeté zásilky
 *
 * Svoz se neobjednává: účet PPL má pravidelný svoz na registrované adrese
 * (příznak pobočky ppl_svoz); odjinud se balík podá na výdejním místě.
 *
 * Kdo smí: zasilka_dpd_smi (stejné pravidlo jako u DPD – člen servisu, servis
 * smí pracovat, pobočka odeslání nebo cíle). Přeprava musí mít servis zapnutou
 * v preprava_ppl (zapíná majitel aplikace) a client secret ve Vaultu.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { zamceniServisu, statusZamceni } from "../_shared/pristup.ts";
import { coChybiPobocce } from "../_shared/dpd.ts";
import {
  adresaPobockyPpl,
  cestaStitku,
  idDavky,
  PPL_BASE,
  PPL_SCOPE,
  predaniTextPpl,
  referencePpl,
  stavVsechBaliku,
  stavZeSledovani,
  teloDavky,
  textChybyPpl,
  vysledekDavky,
} from "../_shared/ppl.ts";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

type Svc = SupabaseClient<any, any, any>;
type Ucet = { clientId: string; secret: string; produkt: string };
type Radek = Record<string, any>;

class Chyba extends Error {
  constructor(message: string, public status = 400, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

const SLOUPCE = "id, service_id, shipment_id, parcels, produkt, reference, batch_id, shipment_numbers, status, status_text, last_error, delivered_at, tracking_at, created_by, created_at, cancelled_by, cancelled_at";
const ZIVE = ["pending", "created", "in_transit"];

// ── Přihlášení: token na 30 min, cache v paměti isolate (PPL: max 12 tokenů/min) ──
const tokeny = new Map<string, { token: string; exp: number }>();
const rozjednane = new Map<string, Promise<string>>();

async function token(ucet: Ucet): Promise<string> {
  const klic = ucet.clientId;
  const c = tokeny.get(klic);
  if (c && c.exp > Date.now() + 60_000) return c.token;
  const bezi = rozjednane.get(klic);
  if (bezi) return bezi;
  const p = (async () => {
    const r = await fetch(`${PPL_BASE}/login/getAccessToken`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: ucet.clientId, client_secret: ucet.secret, scope: PPL_SCOPE }),
    });
    const t = await r.text();
    if (!r.ok) {
      // Tělo chyby přihlášení neukazujeme celé (nic tajného v něm být nemá, ale ani k ničemu není).
      const kod = /invalid_client/.test(t) ? "neplatné client_id nebo secret" : r.status === 429 ? "příliš mnoho přihlášení za minutu" : `HTTP ${r.status}`;
      throw new Chyba(`Přihlášení do PPL selhalo (${kod}). Zkontrolujte přístup PPL v nastavení přepravy.`, 502);
    }
    const d = JSON.parse(t);
    if (typeof d?.access_token !== "string") throw new Chyba("PPL nevrátilo přístupový token.", 502);
    tokeny.set(klic, { token: d.access_token, exp: Date.now() + (Number(d.expires_in) || 1800) * 1000 });
    return d.access_token as string;
  })();
  rozjednane.set(klic, p);
  try { return await p; } finally { rozjednane.delete(klic); }
}

async function ppl(ucet: Ucet, path: string, init: { method?: string; body?: unknown; accept?: string } = {}) {
  const r = await fetch(`${PPL_BASE}${path}`, {
    method: init.method ?? "GET",
    headers: {
      Accept: init.accept ?? "application/json",
      // Texty událostí sledování česky.
      "Accept-Language": "cs-CZ",
      Authorization: `Bearer ${await token(ucet)}`,
      ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (r.status === 401) tokeny.delete(ucet.clientId);
  return r;
}

async function pplJson(ucet: Ucet, path: string, init: { method?: string; body?: unknown } = {}) {
  const r = await ppl(ucet, path, init);
  const text = await r.text().catch(() => "");
  let data: unknown = null;
  try { data = text ? JSON.parse(text.replace(/^﻿/, "")) : null; } catch { data = text; }
  return { ok: r.ok, status: r.status, data, location: r.headers.get("Location") };
}

function base64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function overitTajemstvi(svc: Svc, secret: string): Promise<boolean> {
  const { data } = await svc.rpc("preprava_ppl_cron_secret");
  const ocekavane = typeof data === "string" ? data : "";
  if (!ocekavane || secret.length !== ocekavane.length) return false;
  let rozdil = 0;
  for (let i = 0; i < secret.length; i++) rozdil |= secret.charCodeAt(i) ^ ocekavane.charCodeAt(i);
  return rozdil === 0;
}

async function ucetPpl(svc: Svc, serviceId: string): Promise<Ucet> {
  const { data: n } = await svc.from("preprava_ppl").select("zapnuto, client_id, produkt").eq("service_id", serviceId).maybeSingle();
  if (!n?.zapnuto) throw new Chyba("Přeprava PPL není pro tento servis zapnutá.", 403);
  if (!n.client_id) throw new Chyba("V nastavení přepravy chybí client_id PPL.", 400);
  const { data: secret } = await svc.rpc("preprava_ppl_secret", { p_service_id: serviceId });
  if (typeof secret !== "string" || !secret) throw new Chyba("V nastavení přepravy chybí client secret PPL.", 400);
  return { clientId: String(n.client_id), secret, produkt: String(n.produkt || "PRIV") };
}

async function zivaZasilka(svc: Svc, shipmentId: string): Promise<Radek | null> {
  const { data, error } = await svc.from("ticket_shipment_ppl").select(SLOUPCE).in("status", [...ZIVE, "delivered"]).eq("shipment_id", shipmentId).maybeSingle();
  if (error) throw new Chyba("Přepravu PPL se nepodařilo načíst. Zkuste to prosím znovu.", 503);
  return data as Radek | null;
}

async function uloz(svc: Svc, id: string, patch: Record<string, unknown>): Promise<Radek> {
  const { data, error } = await svc.from("ticket_shipment_ppl").update(patch).eq("id", id).select(SLOUPCE).single();
  if (error) throw new Chyba(`Zásilku PPL se nepodařilo uložit: ${error.message}`, 500);
  return data as Radek;
}

/**
 * Dotáhne dávku: čísla zásilek, stav importu a štítek. Z „pending“ udělá
 * „created“, jakmile má PPL čísla zásilek; štítek se stáhne a uloží, když
 * ho PPL už nabízí. Vrací nový řádek a štítek (base64), pokud se právě stáhl.
 */
async function obnovitDavku(svc: Svc, ucet: Ucet, o: Radek): Promise<{ o: Radek; label: string | null }> {
  if (!o.batch_id || !["pending", "created"].includes(o.status)) return { o, label: null };
  const b = await pplJson(ucet, `/shipment/batch/${encodeURIComponent(o.batch_id)}`);
  if (!b.ok) {
    return { o: await uloz(svc, o.id, { last_error: `Stav dávky PPL – ${textChybyPpl(b.status, b.data)}` }), label: null };
  }
  const v = vysledekDavky(b.data);
  if (v.stav === "error") {
    if (o.status !== "pending") return { o, label: null };
    return { o: await uloz(svc, o.id, { status: "error", last_error: `PPL zásilku odmítlo – ${v.chyba}` }), label: null };
  }
  const patch: Record<string, unknown> = { last_error: null };
  if (v.cisla.length) patch.shipment_numbers = v.cisla;
  let label: string | null = null;
  if (v.stav === "complete") {
    if (o.status === "pending") patch.status = "created";
    const cesta = cestaStitku(v.labelUrl);
    if (cesta) {
      const lr = await ppl(ucet, cesta, { accept: "application/pdf" });
      if (lr.ok) { label = base64(await lr.arrayBuffer()); patch.label_pdf = label; }
      else patch.last_error = `Štítek PPL – HTTP ${lr.status}`;
    } else if (v.labelUrl) {
      patch.last_error = "PPL vrátilo odkaz na štítek mimo své API – nestahuje se.";
    }
  }
  return { o: await uloz(svc, o.id, patch), label };
}

// ── create ──────────────────────────────────────────────────────────────────
async function vytvorit(svc: Svc, uid: string, body: Record<string, unknown>) {
  const shipmentId = String(body.shipmentId ?? "");
  const { data: z } = await svc.from("ticket_shipments").select("id, service_id, cislo, status, note, from_branch_id, to_branch_id").eq("id", shipmentId).maybeSingle();
  if (!z) throw new Chyba("Zásilka nenalezena.", 404);
  if (z.status !== "draft" && z.status !== "sent") throw new Chyba("Přepravu jde objednat jen ke konceptu nebo k odeslané zásilce.");
  if (await zivaZasilka(svc, z.id)) throw new Chyba("Zásilka už má založenou přepravu PPL.", 409);
  const { data: dpd, error: chybaDpd } = await svc.from("ticket_shipment_dpd").select("id").eq("shipment_id", z.id).neq("status", "cancelled").limit(1);
  // Neověřeno není „nic objednaného“ – vznikla by druhá placená přeprava.
  if (chybaDpd) throw new Chyba("Nepodařilo se ověřit, jestli zásilka už nemá objednanou přepravu. Zkuste to prosím znovu.", 503);
  if ((dpd ?? []).length > 0) throw new Chyba("Zásilka už má objednanou přepravu DPD – nejdřív ji zrušte.", 409);
  const zamceni = await zamceniServisu(svc, z.service_id, uid);
  if (zamceni.zamceno) throw new Chyba(zamceni.duvod, statusZamceni(zamceni));

  const baliku = Math.min(Math.max(Number.parseInt(String(body.parcels ?? "1"), 10) || 1, 1), 20);
  const ucet = await ucetPpl(svc, z.service_id);
  const [{ data: pobocky }, { data: servis }] = await Promise.all([
    svc.from("branches").select("id, name, company_name, address_street, address_city, address_zip, phone, email, ppl_svoz").eq("service_id", z.service_id),
    svc.from("services").select("name").eq("id", z.service_id).maybeSingle(),
  ]);
  const pob = (id: string) => (pobocky ?? []).find((b: any) => b.id === id);
  const z1 = pob(z.from_branch_id), z2 = pob(z.to_branch_id);
  if (!z1 || !z2) throw new Chyba("Pobočka zásilky nenalezena.", 404);
  const nazev = String(servis?.name ?? "");
  const odesilatel = adresaPobockyPpl(z1, nazev);
  const prijemce = adresaPobockyPpl(z2, nazev);
  for (const [b, a] of [[z1, odesilatel], [z2, prijemce]] as const) {
    if (!a) throw new Chyba(`Pobočce ${b.name} chybí ${coChybiPobocce(b).join(", ")} (Nastavení → Firma → Pobočky).`);
  }

  // Přihlášení ověřit dřív, než vznikne řádek.
  await token(ucet);
  const reference = referencePpl(z.cislo);
  const poznamka = typeof body.note === "string" ? body.note : (z.note ?? "");
  const { data: novy, error: chybaVlozeni } = await svc.from("ticket_shipment_ppl").insert({
    service_id: z.service_id,
    shipment_id: z.id,
    parcels: baliku,
    produkt: ucet.produkt,
    reference,
    status: "pending",
    // Pokyn k předání podle svozu pobočky odeslání; stav „zpracovává“ ukáže aplikace.
    status_text: predaniTextPpl(!!z1.ppl_svoz),
    created_by: uid,
  }).select(SLOUPCE).single();
  if (chybaVlozeni || !novy) throw new Chyba(chybaVlozeni?.code === "23505" ? "Zásilka už má založenou přepravu PPL." : `Zásilku se nepodařilo uložit: ${chybaVlozeni?.message}`, chybaVlozeni?.code === "23505" ? 409 : 500);

  let sb: Awaited<ReturnType<typeof pplJson>>;
  try {
    sb = await pplJson(ucet, "/shipment/batch", {
      method: "POST",
      body: teloDavky({ reference, produkt: ucet.produkt, baliku, poznamka, odesilatel: odesilatel!, prijemce: prijemce! }),
    });
  } catch (e) {
    // Bez toho by řádek zůstal navždy „zpracovává se“ a nešel ani zrušit.
    const text = `Spojení s PPL se přerušilo. Než to zkusíte znovu, ověřte v PPL, jestli zásilka ${reference} nevznikla.`;
    console.error("[zasilka-ppl] dávka:", e);
    await uloz(svc, novy.id, { status: "error", last_error: text, status_text: null });
    throw new Chyba(text, 502);
  }
  const batchId = sb.ok ? idDavky(sb.location) : null;
  if (!batchId) {
    const text = sb.ok ? "PPL nevrátilo číslo dávky." : textChybyPpl(sb.status, sb.data);
    await uloz(svc, novy.id, { status: "error", last_error: text, status_text: null });
    throw new Chyba(`PPL zásilku nepřijalo – ${text}`, 502);
  }
  let o = await uloz(svc, novy.id, { batch_id: batchId });

  // Zpracování dávky je asynchronní – pár pokusů o číslo zásilky a štítek.
  let label: string | null = null;
  for (let i = 0; i < 4 && o.status === "pending"; i++) {
    await new Promise((r) => setTimeout(r, i === 0 ? 1500 : 2000));
    const v = await obnovitDavku(svc, ucet, o);
    o = v.o;
    label = v.label ?? label;
  }
  if (o.status === "error") throw new Chyba(o.last_error ?? "PPL zásilku odmítlo.", 502);
  if (o.shipment_numbers?.length) {
    await svc.from("ticket_shipments").update({ carrier: "PPL", tracking_number: o.shipment_numbers.join(", ") }).eq("id", z.id);
  } else {
    await svc.from("ticket_shipments").update({ carrier: "PPL" }).eq("id", z.id);
  }
  return json({
    ok: true,
    objednavka: o,
    labelBase64: label,
    varovani: o.status === "pending" || !label ? "PPL zásilku ještě zpracovává – štítek stáhněte za chvíli přes Tisk štítku." : null,
  });
}

// ── label ───────────────────────────────────────────────────────────────────
async function stitek(svc: Svc, shipmentId: string) {
  const { data } = await svc.from("ticket_shipment_ppl").select(`${SLOUPCE}, label_pdf`).eq("shipment_id", shipmentId).in("status", [...ZIVE, "delivered"]).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!data) throw new Chyba("K zásilce není založená přeprava PPL.", 404);
  if (data.label_pdf) return json({ ok: true, labelBase64: data.label_pdf });
  if (!["pending", "created"].includes(data.status)) throw new Chyba("Štítek k zásilce není uložený.", 404);
  const ucet = await ucetPpl(svc, data.service_id);
  const { o, label } = await obnovitDavku(svc, ucet, data);
  await pripsatCisla(svc, o);
  if (label) return json({ ok: true, labelBase64: label });
  if (o.status === "error") throw new Chyba(o.last_error ?? "PPL zásilku odmítlo.", 502);
  throw new Chyba("PPL štítek ještě připravuje – zkuste to za chvíli.", 409, { code: "ppl_stitek_pripravuje" });
}

async function pripsatCisla(svc: Svc, o: Radek) {
  if (o.shipment_numbers?.length) {
    await svc.from("ticket_shipments").update({ carrier: "PPL", tracking_number: o.shipment_numbers.join(", ") }).eq("id", o.shipment_id);
  }
}

// ── track ───────────────────────────────────────────────────────────────────
async function sledovat(svc: Svc, o: Radek, ucet?: Ucet): Promise<Radek> {
  const u = ucet ?? (await ucetPpl(svc, o.service_id));
  if (o.status === "pending") {
    o = (await obnovitDavku(svc, u, o)).o;
    await pripsatCisla(svc, o);
    if (o.status !== "created") return o;
  }
  const cisla: string[] = o.shipment_numbers ?? [];
  if (!cisla.length || !["created", "in_transit"].includes(o.status)) return o;
  const q = `${cisla.map((n) => `ShipmentNumbers=${encodeURIComponent(n)}`).join("&")}&Limit=50&Offset=0`;
  const t = await pplJson(u, `/shipment?${q}`);
  const patch: Record<string, unknown> = { tracking_at: new Date().toISOString() };
  if (t.ok) {
    const zaznamy = Array.isArray(t.data) ? t.data : ((t.data as { items?: unknown[] } | null)?.items ?? []);
    const s = stavVsechBaliku(zaznamy.map((x) => stavZeSledovani([x])), cisla.length) ?? { status: null, text: null, at: null };
    if (s.text && s.status !== "created") patch.status_text = s.text;
    if (s.status === "delivered") { patch.status = "delivered"; patch.delivered_at = s.at || new Date().toISOString(); }
    else if (s.status === "in_transit") patch.status = "in_transit";
    else if (s.status === "cancelled") { patch.status = "cancelled"; patch.cancelled_at = new Date().toISOString(); patch.status_text = "Zásilku stornovalo PPL."; }
  } else if (t.status !== 404) {
    throw new Chyba(`PPL sledování – ${textChybyPpl(t.status, t.data)}`, 502);
  }
  return await uloz(svc, o.id, patch);
}

async function sledovatVse(svc: Svc) {
  // Nejdéle nesledované první a bez starých nepodaných štítků – jinak by při
  // víc než 200 řádcích zabíraly místo zásilkám, které jsou opravdu na cestě.
  const hranice = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const { data, error } = await svc.from("ticket_shipment_ppl").select(SLOUPCE)
    .in("status", ZIVE)
    .or(`status.eq.in_transit,created_at.gte.${hranice}`)
    .order("tracking_at", { ascending: true, nullsFirst: true })
    .limit(200);
  if (error) throw new Chyba(`Zásilky PPL se nepodařilo načíst: ${error.message}`, 500);
  const ucty = new Map<string, Ucet | null>();
  let hotovo = 0, doruceno = 0;
  const chyby: string[] = [];
  for (const o of (data ?? []) as Radek[]) {
    // Štítek bez pohybu víc než 30 dní už se sledovat nemusí (nepodaný).
    if (o.status !== "in_transit" && Date.now() - new Date(o.created_at).getTime() > 30 * 86_400_000) continue;
    try {
      if (!ucty.has(o.service_id)) ucty.set(o.service_id, await ucetPpl(svc, o.service_id).catch(() => null));
      const ucet = ucty.get(o.service_id);
      if (!ucet) continue;
      const nove = await sledovat(svc, o, ucet);
      hotovo++;
      if (nove.status === "delivered" && o.status !== "delivered") doruceno++;
      // PPL: nejméně 40 ms mezi požadavky.
      await new Promise((r) => setTimeout(r, 50));
    } catch (e) {
      chyby.push(`${o.id}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200));
    }
  }
  return json({ ok: true, sledovano: hotovo, doruceno, chyby });
}

// ── cancel ──────────────────────────────────────────────────────────────────
async function zrusit(svc: Svc, uid: string, shipmentId: string) {
  let o = await zivaZasilka(svc, shipmentId);
  if (!o) throw new Chyba("K zásilce není založená přeprava PPL.", 404);
  if (o.status === "delivered") throw new Chyba("Zásilka je už doručená – přepravu nejde zrušit.");
  if (o.status === "in_transit") throw new Chyba("PPL už zásilku převzalo – zrušení řešte s PPL.");
  // Založení se přerušilo dřív, než PPL vrátilo číslo dávky: není na co se ptát.
  if (o.status === "pending" && !o.batch_id && Date.now() - new Date(o.created_at).getTime() > 2 * 60_000) {
    const varovani = `Založení u PPL se nedokončilo. Ověřte v PPL, jestli zásilka ${o.reference ?? ""} nevznikla.`.replace("  ", " ");
    const zrusene = await uloz(svc, o.id, { status: "cancelled", cancelled_at: new Date().toISOString(), cancelled_by: uid, status_text: varovani });
    return json({ ok: true, objednavka: zrusene, varovani });
  }
  const ucet = await ucetPpl(svc, o.service_id);
  if (o.status === "pending") o = (await obnovitDavku(svc, ucet, o)).o;
  if (o.status === "error") return json({ ok: true, objednavka: o, varovani: null });
  const cisla: string[] = o.shipment_numbers ?? [];
  if (!cisla.length) throw new Chyba("PPL zásilku ještě zpracovává a nemá číslo – zrušte ji za chvíli.", 409);
  const chyby: string[] = [];
  for (const n of cisla) {
    const c = await pplJson(ucet, `/shipment/${encodeURIComponent(n)}/cancel`, { method: "POST" });
    if (!c.ok) chyby.push(`${n}: ${textChybyPpl(c.status, c.data)}`);
  }
  if (chyby.length) {
    await uloz(svc, o.id, { last_error: `Storno – ${chyby.join("; ")}`.slice(0, 600) });
    throw new Chyba(`PPL storno odmítlo – ${chyby.join("; ")}`.slice(0, 600), 502);
  }
  const ulozeno = await uloz(svc, o.id, { status: "cancelled", cancelled_at: new Date().toISOString(), cancelled_by: uid, last_error: null, status_text: "Zásilka u PPL stornována." });
  await svc.from("ticket_shipments").update({ tracking_number: null }).eq("id", shipmentId);
  return json({ ok: true, objednavka: ulozeno, varovani: null });
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const svc: Svc = createClient(supabaseUrl, tajnyKlic()!);
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

    if (typeof body.secret === "string" && body.secret) {
      if (!(await overitTajemstvi(svc, body.secret))) return json({ error: "Unauthorized" }, 401);
      if (body.action === "track_all") return await sledovatVse(svc);
      return json({ error: "Neznámá akce" }, 400);
    }

    const authHeader = req.headers.get("Authorization") ?? req.headers.get("authorization");
    if (!authHeader) return json({ error: "Unauthorized" }, 401);
    const userClient = createClient(supabaseUrl, verejnyKlic()!, { global: { headers: { Authorization: authHeader } } });
    const shipmentId = String(body.shipmentId ?? "");
    if (!shipmentId) return json({ error: "Chybí zásilka." }, 400);
    // Stejné pravidlo jako u DPD (název funkce je historický).
    const { data: smi, error: chybaSmi } = await userClient.rpc("zasilka_dpd_smi", { p_shipment_id: shipmentId });
    if (chybaSmi || !smi?.user_id) return json({ error: chybaSmi?.message ?? "Nemáte oprávnění." }, chybaSmi?.code === "P0002" ? 404 : 403);
    const uid = String(smi.user_id);

    switch (body.action) {
      case "create": return await vytvorit(svc, uid, body);
      case "label": return await stitek(svc, shipmentId);
      case "track": {
        const o = await zivaZasilka(svc, shipmentId);
        if (!o) throw new Chyba("K zásilce není založená přeprava PPL.", 404);
        return json({ ok: true, objednavka: await sledovat(svc, o) });
      }
      case "cancel": return await zrusit(svc, uid, shipmentId);
      default: return json({ error: "Neznámá akce" }, 400);
    }
  } catch (e) {
    if (e instanceof Chyba) return json({ error: e.message, ...e.extra }, e.status);
    console.error("[zasilka-ppl]", e instanceof Error ? e.message : String(e));
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
