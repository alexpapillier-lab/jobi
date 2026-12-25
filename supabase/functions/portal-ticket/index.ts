/**
 * Edge Function: portal-ticket
 * Zákaznický portál – veřejná stránka web/z/?t=<token> ji volá bez přihlášení.
 * Token je jediné oprávnění: tickets.portal_token (zakládá RPC ensure_portal_token z Jobi).
 *
 * GET  ?t=<token>                          → stav zakázky pro zákazníka
 * POST { t, action, note?, signature? }    → approve | reject | sign | pickup
 *
 * Nasazuje se s --no-verify-jwt. Vrací jen to, co zákazník smí vidět –
 * žádný telefon, e-mail, kód zařízení, IMEI, interní poznámky ani nákupní ceny.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { klientskaIp, otiskKlienta } from "../_shared/limity.ts";
import { PLATNOST_PORTAL_S, podepsFotku, podepsFotky } from "../_shared/podepsaneFotky.ts";
import { zamceniServisu } from "../_shared/pristup.ts";
import { DRUHY_SOUHLASU, jePlatneZneni } from "../_shared/smsSouhlas.ts";
import { normalizeE164 } from "../_shared/sms.ts";

// Bez generovaných typů DB: `SupabaseClient` bez generik má rpc() s parametry `undefined`.
// deno-lint-ignore no-explicit-any
type Svc = SupabaseClient<any, any, any>;
import {
  deviceLabel,
  kontaktPoVyprseni,
  nabidkaPropadla,
  nabidkaSeZmenila,
  odkazVyprsel,
  otiskAkce,
  predmetRozhodnuti,
  sestavPayload,
  smiVydatZakazku,
  TICKET_COLUMNS,
  TICKET_COLUMNS_ZAKLAD,
  type FirmaRow,
  type PobockaRow,
  type StavRow,
  type TicketRow,
  type ZdrojeServisu,
  udajeServisu,
} from "../_shared/portalPayload.ts";
import { tajnyKlic } from "../_shared/klice.ts";
import { resendFetch } from "../_shared/resend.ts";
import { mailUpozorneniHtml, predmetUpozorneni, prijemceUpozorneni, type UdalostUpozorneni } from "../_shared/portalUpozorneni.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const BUCKET = "diagnostic-photos";
const MAX_SIGNATURE_BYTES = 300 * 1024;
const OPENED_EVENT_INTERVAL_MS = 30 * 60 * 1000;
const RATE_LIMIT_PER_MIN = 60;

// ---------------------------------------------------------------------------
// Odpovědi

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

const neplatnyOdkaz = () => json({ error: "Odkaz není platný." }, 404);

// ---------------------------------------------------------------------------
// Limity.
//
// Per token to hlídá paměť instance – rychlé, ale instance ji nesdílejí a
// hlavně to nechrání před hádáním tokenů: každý pokus má jiný token, takže
// se limit na token nikdy nespustí. Proto je k tomu ještě trvalý limit na
// otisk volajícího, který se počítá v databázi a platí napříč instancemi.

const LIMIT_NA_KLIENTA_CTENI = 120;
const LIMIT_NA_KLIENTA_AKCE = 30;

const limity = new Map<string, { od: number; pocet: number }>();

function prekrocenLimit(token: string): boolean {
  const now = Date.now();
  const z = limity.get(token);
  if (!z || now - z.od > 60_000) {
    limity.set(token, { od: now, pocet: 1 });
    // úklid, ať mapa neroste donekonečna
    if (limity.size > 5000) {
      for (const [k, v] of limity) if (now - v.od > 60_000) limity.delete(k);
    }
    return false;
  }
  z.pocet += 1;
  return z.pocet > RATE_LIMIT_PER_MIN;
}

/** Trvalý limit na volajícího. IP se neukládá, jen otisk solený dnem. */
async function prekrocenLimitKlienta(
  svc: Svc,
  req: Request,
  strop: number,
): Promise<boolean> {
  try {
    const klic = await otiskKlienta(req);
    const { data, error } = await svc.rpc("zapocitej_udalost", { p_kanal: "portal-ticket", p_klic: klic });
    if (error) console.error("[portal-ticket] počítadlo limitu selhalo:", error.message);
    return typeof data === "number" && data > strop;
  } catch {
    // Když počítadlo selže, portál se kvůli tomu nezavře – zákazník by přišel
    // o jedinou cestu, jak se k zakázce dostat.
    return false;
  }
}

// ---------------------------------------------------------------------------
// Načtení zakázky podle tokenu

/**
 * E-mail servisu o rozhodnutí zákazníka – jen když si ho servis zapnul
 * (Nastavení → Zákaznický portál). Best effort: rozhodnutí je uložené
 * a zákazník nesmí dostat chybu kvůli poště. Jde přes resendFetch, tedy
 * přes pojistky odesílání (vypínač, denní/minutové stropy za servis);
 * každé rozhodnutí jde zapsat jen jednou, takže e-mailů není víc než akcí.
 */
async function upozornitServis(svc: Svc, ticket: TicketRow, udalost: UdalostUpozorneni, poznamka: string | null): Promise<void> {
  try {
    const key = Deno.env.get("RESEND_API_KEY")?.trim();
    if (!key) return;
    const z = await nactiZdrojeServisu(svc, ticket);
    const komu = prijemceUpozorneni(z.config, udajeServisu(z).email);
    if (!komu) return;
    const castka = ticket.quote_amount === null || ticket.quote_amount === undefined ? null : Number(ticket.quote_amount);
    const zarizeni = deviceLabel(ticket) || null;
    const mail = { udalost, kod: ticket.code, zarizeni, castka: Number.isFinite(castka) ? castka : null, poznamka };
    const from = Deno.env.get("RESEND_FROM_EMAIL")?.trim() || "Jobi <onboarding@resend.dev>";
    const odp = await resendFetch({
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [komu], subject: predmetUpozorneni(mail), html: mailUpozorneniHtml(mail) }),
    }, { svc, serviceId: ticket.service_id, druh: "portal_upozorneni" });
    if (!odp.ok) console.warn("[portal-ticket] upozornění servisu odmítnuto", odp.status);
  } catch (e) {
    console.warn("[portal-ticket] upozornění servisu se neposlalo", e instanceof Error ? e.message : e);
  }
}

/**
 * Souhlasy se SMS zaškrtnuté při elektronickém podpisu převzetí
 * (`sms_souhlasy: { servisni: "<znění>", … }`). Ukládá se jen oficiální
 * znění (jePlatneZneni) s dokladem: zakázka, čas podpisu, IP a prohlížeč.
 * Chyba souhlas nezapíše, ale podpis nevrací – ten už platí.
 */
async function zapisSouhlasyPodpisu(
  svc: Svc,
  ticket: TicketRow,
  body: Record<string, unknown>,
  signedAt: string,
  meta: { ip: string | null; userAgent: string | null },
): Promise<void> {
  const volba = body.sms_souhlasy;
  if (!volba || typeof volba !== "object") return;
  const { data: t } = await svc.from("tickets").select("customer_phone").eq("id", ticket.id).maybeSingle();
  const telefon = typeof t?.customer_phone === "string" && t.customer_phone.trim() ? normalizeE164(t.customer_phone) : null;
  if (!telefon || !/^\+[0-9]{8,15}$/.test(telefon)) return;
  for (const druh of DRUHY_SOUHLASU) {
    const zneni = (volba as Record<string, unknown>)[druh];
    if (!jePlatneZneni(druh, zneni)) continue;
    const { error } = await svc.rpc("sms_souhlas_zapis", {
      p_service: ticket.service_id, p_telefon: telefon, p_druh: druh, p_udelen: true,
      p_zpusob: "podpis_zakazkoveho_listu", p_zneni: zneni,
      p_doklad: { ticket_id: ticket.id, signed_at: signedAt, ip: meta.ip, user_agent: meta.userAgent },
    });
    if (error) console.error("[portal-ticket] souhlas se SMS:", error.code);
  }
}

/**
 * Zakázka k tokenu: `ok` = smí se vydat, `vyprsel` = existuje, servis běží,
 * ale odkazu vypršela platnost (GET pak vrátí 410 jen s kontaktem na servis),
 * `null` = neznámý nebo zneplatněný token, zakázka v koši, vypnutý servis –
 * na to všechno stejné „Odkaz není platný.“, aby se nedalo zjišťovat, co
 * existuje. Akce zákazníka (`loadTicket`) berou jen `ok`.
 */
const VypadekDatabaze = class extends Error {};

type Nacteni = { stav: "ok" | "vyprsel"; ticket: TicketRow } | null;

async function loadTicket(svc: Svc, token: string): Promise<TicketRow | null> {
  const r = await nactiZakazku(svc, token);
  return r?.stav === "ok" ? r.ticket : null;
}

async function nactiZakazku(svc: Svc, token: string): Promise<Nacteni> {
  let { data, error } = await svc
    .from("tickets")
    .select(TICKET_COLUMNS)
    .eq("portal_token", token)
    .is("deleted_at", null)
    .maybeSingle();
  if (error && /portal_token_expires_at|location_branch_id|transit_shipment_id|firma_id|device_type|device_fields|status_changed_at/.test(error.message ?? "")) {
    // Migrace s platností odkazu ještě není nasazená. Bez tohohle ústupu by
    // funkce nasazená dřív než migrace přestala vydávat cokoli a zákazník
    // by neměl jinou cestu ke své zakázce.
    ({ data, error } = await svc
      .from("tickets")
      .select(TICKET_COLUMNS_ZAKLAD)
      .eq("portal_token", token)
      .is("deleted_at", null)
      .maybeSingle());
  }
  if (error) {
    // Výpadek databáze není neplatný odkaz: zákazník by si odkaz smazal.
    console.error("[portal-ticket] ticket lookup error:", error);
    throw new VypadekDatabaze();
  }
  const t = (data as TicketRow | null) ?? null;
  if (!t) return null;
  // `active` se čte zvlášť: `tickets` a `services` spojit jedním selectem sice
  // jde, ale zakázku potřebujeme i tehdy, když dotaz na servis selže.
  // `undefined` = nezjištěno, o vydání pak rozhoduje `smiVydatZakazku`.
  const { data: servis, error: servisErr } = await svc
    .from("services")
    .select("active")
    .eq("id", t.service_id)
    .maybeSingle();
  if (servisErr) console.error("[portal-ticket] service lookup error:", servisErr);
  const aktivni = servis ? ((servis as { active?: boolean }).active ?? null) : null;
  if (smiVydatZakazku(t, aktivni)) return { stav: "ok", ticket: t };
  if (aktivni !== false && odkazVyprsel(t)) return { stav: "vyprsel", ticket: t };
  return null;
}

// ---------------------------------------------------------------------------
// Sestavení odpovědi pro zákazníka
//
// Co se do odpovědi smí dostat, rozhoduje `_shared/portalPayload.ts`; tady
// se jen dotahují řádky z databáze. Díky tomu hlídá obsah odpovědi vitest
// nad stejným kódem (src/lib/portalPayload.test.ts).

const POBOCKA_SLOUPCE =
  "name, phone, email, address_street, address_city, address_zip, opening_hours, is_default, company_name, ico, bank_account, iban";

/** Nastavení, název, pobočka a firma zakázky – z toho se skládá název a kontakt servisu. */
async function nactiZdrojeServisu(svc: Svc, t: TicketRow, znovu = true): Promise<ZdrojeServisu> {
  const [settingsRes, serviceRes, branchRes, firmaRes, firmyRes] = await Promise.all([
    svc.from("service_settings").select("config").eq("service_id", t.service_id).maybeSingle(),
    svc.from("services").select("name").eq("id", t.service_id).maybeSingle(),
    // Pobočka zakázky: její adresa, telefon a e-mail mají v portálu přednost před firemními.
    t.branch_id
      ? svc.from("branches").select(POBOCKA_SLOUPCE).eq("id", t.branch_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    // Firma zakázky (víc IČO v servisu): název, IČO, sídlo a účet pro QR platbu.
    t.firma_id
      ? svc.from("firmy").select("nazev, bank_account, iban, ico, dic, adresa_ulice, adresa_mesto, adresa_psc").eq("id", t.firma_id).eq("service_id", t.service_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    // Má servis další firmy? Pak portál ukáže IČO a sídlo i u hlavní firmy.
    t.firma_id
      ? Promise.resolve({ count: 1, error: null })
      : svc.from("firmy").select("id", { count: "exact", head: true }).eq("service_id", t.service_id),
  ]);
  // Nenačtená firma nebo pobočka by zákazníkovi ukázala QR platbu na účet jiné firmy.
  const chyba = [settingsRes, serviceRes, branchRes, firmaRes, firmyRes].find((r) => r.error)?.error;
  if (chyba) {
    if (znovu) return nactiZdrojeServisu(svc, t, false);
    console.error("[portal-ticket] údaje servisu:", chyba);
    throw new VypadekDatabaze();
  }
  return {
    config: (settingsRes.data?.config ?? {}) as Record<string, unknown>,
    nazevServisu: (serviceRes.data?.name ?? null) as string | null,
    pobocka: (branchRes?.data ?? null) as PobockaRow,
    firma: (firmaRes?.data ?? null) as FirmaRow,
    viceFirem: (firmyRes?.count ?? 0) > 0,
  };
}

const nactiStav = (svc: Svc, t: TicketRow) =>
  svc
    .from("service_statuses")
    .select("key, label, bg, fg, is_final")
    .eq("service_id", t.service_id)
    .eq("key", t.status)
    .maybeSingle();

async function buildPayload(svc: Svc, t: TicketRow) {
  const [statusRes, zdroje, fakturyRes] = await Promise.all([
    nactiStav(svc, t),
    nactiZdrojeServisu(svc, t),
    svc.from("invoice_tickets").select("invoices!inner(id)").eq("ticket_id", t.id).eq("aktivni", true)
      .eq("invoices.kind", "invoice").eq("invoices.status", "paid").is("invoices.deleted_at", null).limit(1),
  ]);
  // Nezjištěná úhrada nesmí nabídnout zaplacení už zaplacené zakázky.
  if (fakturyRes.error) {
    console.error("[portal-ticket] faktury zakázky:", fakturyRes.error);
    throw new VypadekDatabaze();
  }

  const payload = sestavPayload({ ...zdroje, zaplaceno: (fakturyRes.data ?? []).length > 0, ticket: t, stav: (statusRes.data ?? null) as StavRow });

  /* Odkazy na fotky a podpis se podepisují až tady, na poslední chvíli.
     V databázi je uložený veřejný tvar URL, ale ten nic nevydá – bucket je
     neveřejný. Kdyby se posílal ven tak, jak je, zákazník by v portálu viděl
     prázdná místa. A kdyby se posílal veřejný odkaz do veřejného bucketu (jak
     to bylo dřív), měl by ho natrvalo: fotky jeho zařízení by šly stáhnout
     i dlouho po tom, co portálový token vyprší, a mohl by je přeposlat komukoli.
     Podepsaný odkaz platí hodinu a portál si ho při obnově dat vyzvedne znovu. */
  const [photos, photosBefore, intakeSignatureUrl] = await Promise.all([
    podepsFotky(svc, payload.ticket.photos ?? [], PLATNOST_PORTAL_S),
    podepsFotky(svc, payload.ticket.photosBefore ?? [], PLATNOST_PORTAL_S),
    podepsFotku(svc, payload.ticket.intakeSignatureUrl, PLATNOST_PORTAL_S),
  ]);
  return { ...payload, ticket: { ...payload.ticket, photos, photosBefore, intakeSignatureUrl } };
}

// ---------------------------------------------------------------------------
// Události

async function insertEvent(svc: Svc, t: TicketRow, type: string, meta: Record<string, unknown> | null) {
  const { error } = await svc.from("ticket_portal_events").insert({
    ticket_id: t.id,
    service_id: t.service_id,
    type,
    meta,
  });
  if (error) console.error(`[portal-ticket] event ${type} insert error:`, error);
}

/** Otevření: portal_last_opened_at vždy, událost 'opened' nejvýš jednou za 30 minut. */
async function recordOpened(svc: Svc, t: TicketRow) {
  const nowIso = new Date().toISOString();
  const { error: updErr } = await svc.from("tickets").update({ portal_last_opened_at: nowIso }).eq("id", t.id);
  if (updErr) console.error("[portal-ticket] portal_last_opened_at update error:", updErr);

  const { data: last } = await svc
    .from("ticket_portal_events")
    .select("created_at")
    .eq("ticket_id", t.id)
    .eq("type", "opened")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const lastMs = last?.created_at ? new Date(last.created_at as string).getTime() : 0;
  if (Date.now() - lastMs >= OPENED_EVENT_INTERVAL_MS) {
    await insertEvent(svc, t, "opened", null);
  }
}

// ---------------------------------------------------------------------------
// Podpis: PNG data URL → Storage

function decodePngDataUrl(signature: unknown): Uint8Array | null {
  if (typeof signature !== "string") return null;
  const m = signature.match(/^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/);
  if (!m) return null;
  const b64 = m[1].replace(/\s/g, "");
  // base64 je ~4/3 velikosti – hrubá pojistka před dekódováním
  if (b64.length > MAX_SIGNATURE_BYTES * 1.4) return null;
  try {
    const binary = atob(b64);
    if (binary.length > MAX_SIGNATURE_BYTES) return null;
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    // PNG signatura
    if (bytes.length < 8 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
      return null;
    }
    return bytes;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Handler

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "GET" && req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = tajnyKlic()!;
    const svc = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

    // ----- GET -------------------------------------------------------------
    if (req.method === "GET") {
      // Limit na volajícího se počítá PŘED kontrolou tvaru tokenu. Kdyby se
      // počítal až za ní, stačilo by posílat prázdné nebo přes 64 znaků dlouhé
      // `t` a požadavky by se nezapočítávaly vůbec – přesně to, čemu se má
      // počítadlo bránit (viz komentář u `zapocitej_udalost`).
      if (await prekrocenLimitKlienta(svc, req, LIMIT_NA_KLIENTA_CTENI)) {
        return json({ error: "Příliš mnoho požadavků, zkuste to za chvíli." }, 429);
      }
      const url = new URL(req.url);
      const token = (url.searchParams.get("t") ?? "").trim();
      if (!token || token.length > 64) return neplatnyOdkaz();
      if (prekrocenLimit(token)) return json({ error: "Příliš mnoho požadavků, zkuste to za chvíli." }, 429);

      const nacteni = await nactiZakazku(svc, token);
      if (!nacteni) return neplatnyOdkaz();
      if (nacteni.stav === "vyprsel") {
        // Jen kontakt na servis (kontaktPoVyprseni); otevření se nezapisuje.
        return json(kontaktPoVyprseni(await nactiZdrojeServisu(svc, nacteni.ticket)), 410);
      }
      const ticket = nacteni.ticket;

      await recordOpened(svc, ticket);
      return json(await buildPayload(svc, ticket));
    }

    // ----- POST ------------------------------------------------------------
    // Započítat se musí dřív, než se tělo vůbec přečte. Rozbitý JSON dřív
    // končil na 400 ještě před počítadlem, takže se dal limit obejít
    // posíláním nesmyslů – a každý takový požadavek se přitom celý načetl
    // do paměti (brána pouští megabajty).
    if (await prekrocenLimitKlienta(svc, req, LIMIT_NA_KLIENTA_AKCE)) {
      return json({ error: "Příliš mnoho požadavků, zkuste to za chvíli." }, 429);
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return json({ error: "Neplatný požadavek." }, 400);
    }

    const token = typeof body?.t === "string" ? body.t.trim() : "";
    if (!token || token.length > 64) return neplatnyOdkaz();
    if (prekrocenLimit(token)) return json({ error: "Příliš mnoho požadavků, zkuste to za chvíli." }, 429);

    const action = typeof body?.action === "string" ? body.action : "";
    if (!["approve", "reject", "sign", "pickup"].includes(action)) {
      return json({ error: "Neznámá akce." }, 400);
    }

    const ticket = await loadTicket(svc, token);
    if (!ticket) return neplatnyOdkaz();

    /* Zápisy zákazníka (schválení, podpis, vyzvednutí) jen u servisu
       s platným přístupem. Čtení zakázky (GET) zůstává – zákazník vidí stav
       své opravy i po konci předplatného servisu. Limit členů/poboček
       zákazníka neomezuje. */
    const zamceni = await zamceniServisu(svc, ticket.service_id, undefined, { bezLimitu: true });
    if (zamceni.zamceno) {
      return json({ error: zamceni.chyba ? "Teď to nejde ověřit, zkuste to prosím za chvíli." : "Servis teď změny přes portál nepřijímá. Ozvěte se mu prosím přímo." }, zamceni.chyba ? 503 : 403);
    }

    /*
     * Poznámka se dřív mlčky ořízla na 2 000 znaků. Zákazník, který do ní
     * napsal víc (nebo tam něco omylem vložil), tak dostal „uloženo“ nad
     * textem, který servis nikdy neuvidí celý. Radši rovnou chyba – a půl
     * megabajtu se stejně nemá nikam ukládat.
     */
    if (typeof body.note === "string" && body.note.trim().length > 2000) {
      return json({ error: "Poznámka je příliš dlouhá (nejvýš 2 000 znaků)." }, 400);
    }
    const note = typeof body.note === "string" ? body.note.trim() || null : null;
    // `otiskAkce` je jediné místo, kde otisk vzniká – ořezává User-Agent
    // (hlavička chodí od klienta a brána pustí i kilobajty) a je pokrytá
    // testem. Dřív se meta skládala tady ručně a při přesunu pomocných
    // funkcí do _shared zůstalo volání `clientIp`, které už neexistovalo:
    // každé schválení, zamítnutí, podpis i vyzvednutí spadlo na 500.
    const meta = otiskAkce(klientskaIp(req), req.headers.get("user-agent"), note);

    if (action === "approve" || action === "reject") {
      if (ticket.quote_status !== "sent") {
        return json({ error: "Nabídka už není k rozhodnutí." }, 409);
      }
      const [stavRes, zdroje] = await Promise.all([nactiStav(svc, ticket), nactiZdrojeServisu(svc, ticket)]);
      if (nabidkaPropadla(zdroje.config, (stavRes.data ?? null) as StavRow, ticket.quote_status)) {
        return json({ error: "Zakázka už je uzavřená, nabídka neplatí. S dotazem se prosím ozvěte servisu." }, 409);
      }
      // Zákazník rozhoduje o tom, co viděl. Když servis mezitím poslal jinou
      // nabídku, nesmí se jeho „Potvrdit“ připsat té nové (viz nabidkaSeZmenila).
      if (nabidkaSeZmenila(ticket, { quoteAmount: body.quoteAmount, quoteSentAt: body.quoteSentAt })) {
        return json({ error: "Servis mezitím nabídku změnil. Zkontrolujte ji prosím a rozhodněte znovu." }, 409);
      }
      const metaRozhodnuti = { ...meta, ...predmetRozhodnuti(ticket) };
      const nextStatus = action === "approve" ? "approved" : "rejected";
      // `.select("id")` je tu podstatné: podmíněný UPDATE, který nechytil
      // žádný řádek, vrací error === null. Bez kontroly počtu řádků by portál
      // zákazníkovi odpověděl „ok“, přestože se nic neuložilo – a zapsal by
      // událost o rozhodnutí, které v zakázce není. Při dvojím odeslání
      // (přeposlaný odkaz, dvojklik) by tak vznikly quote_approved
      // i quote_rejected zároveň.
      let zapis = svc
        .from("tickets")
        .update({
          quote_status: nextStatus,
          quote_decided_at: new Date().toISOString(),
          quote_decision_meta: metaRozhodnuti,
        })
        .eq("id", ticket.id)
        .eq("quote_status", "sent"); // ochrana před dvojklikem / souběhem
      // Ochrana před souběhem s novou nabídkou: mezi načtením zakázky a
      // tímhle zápisem ji servis mohl vyměnit.
      if (ticket.quote_amount !== null && ticket.quote_amount !== undefined) {
        zapis = zapis.eq("quote_amount", ticket.quote_amount);
      }
      const { data: updated, error: updErr } = await zapis.select("id");
      if (updErr) {
        console.error("[portal-ticket] quote update error:", updErr);
        return json({ error: "Nepodařilo se uložit rozhodnutí." }, 500);
      }
      if (!updated || updated.length === 0) {
        // Mezitím rozhodl někdo jiný (nebo druhé odeslání téhož kliknutí).
        return json({ error: "Nabídka už není k rozhodnutí." }, 409);
      }
      await insertEvent(svc, ticket, action === "approve" ? "quote_approved" : "quote_rejected", metaRozhodnuti);
      await upozornitServis(svc, ticket, action === "approve" ? "quote_approved" : "quote_rejected", note);
    } else if (action === "sign") {
      if (ticket.intake_signed_at) {
        return json({ error: "Převzetí už bylo podepsáno." }, 409);
      }
      const bytes = decodePngDataUrl(body.signature);
      if (!bytes) {
        return json({ error: "Podpis musí být PNG do 300 kB." }, 400);
      }

      // Nejdřív rezervace, teprve pak nahrávání. Kdyby se nahrávalo první,
      // souběžný druhý pokus by nechal v úložišti soubor, na který se
      // v zakázce nikdo neodkáže – podpis zákazníka ležící bez vazby.
      const signedAt = new Date().toISOString();
      const { data: reserved, error: resErr } = await svc
        .from("tickets")
        .update({ intake_signed_at: signedAt })
        .eq("id", ticket.id)
        .is("intake_signed_at", null)
        .select("id");
      if (resErr) {
        console.error("[portal-ticket] signature reserve error:", resErr);
        return json({ error: "Nepodařilo se uložit podpis." }, 500);
      }
      if (!reserved || reserved.length === 0) {
        return json({ error: "Převzetí už bylo podepsáno." }, 409);
      }

      // Rezervaci uvolníme jen tehdy, když je pořád naše – jinak bychom
      // smazali podpis, který mezitím uložil někdo jiný.
      const uvolniRezervaci = async () => {
        const { error } = await svc
          .from("tickets")
          .update({ intake_signed_at: null })
          .eq("id", ticket.id)
          .eq("intake_signed_at", signedAt);
        if (error) console.error("[portal-ticket] signature reserve rollback error:", error);
      };

      const path = `signatures/${ticket.id}-${Date.now()}.png`;
      const { error: uploadErr } = await svc.storage
        .from(BUCKET)
        // Podpis se už nemění, ať se netahá při každém otevření portálu znovu.
        .upload(path, bytes, { contentType: "image/png", cacheControl: "31536000", upsert: false });
      if (uploadErr) {
        console.error("[portal-ticket] signature upload error:", uploadErr);
        await uvolniRezervaci();
        return json({ error: "Nepodařilo se uložit podpis." }, 500);
      }
      const { data: urlData } = svc.storage.from(BUCKET).getPublicUrl(path);
      const { data: linked, error: updErr } = await svc
        .from("tickets")
        .update({ intake_signature_url: urlData.publicUrl })
        .eq("id", ticket.id)
        .eq("intake_signed_at", signedAt)
        .select("id");
      if (updErr || !linked || linked.length === 0) {
        if (updErr) console.error("[portal-ticket] signature update error:", updErr);
        // Nahraný soubor by jinak zůstal v úložišti osiřelý.
        const { error: rmErr } = await svc.storage.from(BUCKET).remove([path]);
        if (rmErr) console.error("[portal-ticket] signature cleanup error:", rmErr);
        await uvolniRezervaci();
        return json({ error: "Nepodařilo se uložit podpis." }, 500);
      }
      // Do události se odkaz na podpis neukládá. Byla by to druhá kopie téhož
      // odkazu v databázi, která se navíc dostane do exportu dat – a podpis
      // zákazníka je osobní údaj, který stačí mít na jednom místě (sloupec
      // intake_signature_url).
      await insertEvent(svc, ticket, "signed", meta);
      await zapisSouhlasyPodpisu(svc, ticket, body, signedAt, meta);
      await upozornitServis(svc, ticket, "signed", null);
    } else if (action === "pickup") {
      // Bez pojistky by opakované odeslání založilo druhé potvrzení převzetí
      // a servis by v historii viděl dvě různá vyzvednutí téhož zařízení.
      const { data: jizPotvrzeno, error: pickupErr } = await svc
        .from("ticket_portal_events")
        .select("id")
        .eq("ticket_id", ticket.id)
        .eq("type", "pickup_confirmed")
        .limit(1);
      if (pickupErr) {
        console.error("[portal-ticket] pickup lookup error:", pickupErr);
        return json({ error: "Nepodařilo se uložit potvrzení." }, 500);
      }
      if (jizPotvrzeno && jizPotvrzeno.length > 0) {
        return json({ error: "Převzetí už bylo potvrzeno." }, 409);
      }
      await insertEvent(svc, ticket, "pickup_confirmed", meta);
    }

    // Akce už je zapsaná – výpadek při čtení z ní nesmí udělat chybu.
    const fresh = (await loadTicket(svc, token).catch(() => null)) ?? ticket;
    try {
      return json(await buildPayload(svc, fresh));
    } catch (e) {
      if (!(e instanceof VypadekDatabaze)) throw e;
      return json({ error: "Vaše volba je uložená, jen se teď nepodařilo načíst stránku. Obnovte ji prosím za chvíli." }, 503);
    }
  } catch (error) {
    // Text výjimky ven nepatří. Portál je otevřený komukoli s odkazem a
    // hlášky jako „clientIp is not defined“ nebo chyba z databáze prozradí
    // cizímu člověku vnitřek aplikace i názvy sloupců. Do logu se zapíše
    // všechno, zákazník dostane jednu větu.
    console.error("[portal-ticket] error:", error);
    if (error instanceof VypadekDatabaze) return json({ error: "Zakázku se teď nepodařilo načíst, zkuste to prosím za chvíli." }, 503);
    return json({ error: "Nastala chyba, zkuste to prosím znovu." }, 500);
  }
});
