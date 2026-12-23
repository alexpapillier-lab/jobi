/**
 * Export vystavené faktury do fakturační aplikace (iDoklad, Fakturoid).
 *
 * POST { service_id, invoice_id, provider }         → založí doklad, zapíše stopu do invoices
 * POST { service_id, provider, action: "test" }     → jen ověří přihlašovací údaje
 *
 * iDoklad API v3: token přes client credentials (identity.idoklad.cz), pak
 * /Contacts (odběratel podle IČO nebo názvu), /IssuedInvoices/Default (výchozí
 * číselná řada, způsob platby, měna) a POST /IssuedInvoices. Tajemství leží
 * v service_integrations, sem se dostane jen přes service role.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { duvodNeexportuFirmy, lzeExportovat, radkyProExport, sazbaIdokladu } from "../_shared/ucetnictvi.ts";
import { zamceniServisu, statusZamceni, mfaChybi, odpovedMfa } from "../_shared/pristup.ts";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const IDOKLAD_TOKEN_URL = "https://identity.idoklad.cz/server/v2/connect/token";
const IDOKLAD_API = "https://api.idoklad.cz/v3";
const FAKTUROID_API = "https://app.fakturoid.cz/api/v3";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

type InvoiceRow = {
  id: string; service_id: string; number: string; variable_symbol: string | null; status: string;
  issue_date: string; due_date: string; taxable_date: string | null; currency: string;
  customer_name: string | null; customer_ico: string | null; customer_dic: string | null;
  customer_address: string | null; customer_email: string | null; customer_phone: string | null;
  notes: string | null; external_provider: string | null; external_id: string | null; external_number: string | null; external_url: string | null;
  kind: string | null; rounding: number | null; firma_id: string | null;
};
type ItemRow = { name: string; qty: number; unit: string; unit_price: number; vat_rate: number; sort_order: number };

class IdokladError extends Error {}

async function idokladToken(cfg: Record<string, unknown>): Promise<string> {
  const clientId = typeof cfg.client_id === "string" ? cfg.client_id.trim() : "";
  const clientSecret = typeof cfg.client_secret === "string" ? cfg.client_secret.trim() : "";
  if (!clientId || !clientSecret) throw new IdokladError("Chybí Client ID nebo Client Secret.");
  const form = new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret, scope: "idoklad_api" });
  if (typeof cfg.application_id === "string" && cfg.application_id.trim()) form.set("application_id", cfg.application_id.trim());
  const res = await fetch(IDOKLAD_TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form });
  const text = await res.text();
  if (!res.ok) {
    let detail = text;
    try { const j = JSON.parse(text); detail = j.error_description ?? j.error ?? text; } catch { /* text */ }
    throw new IdokladError(`iDoklad odmítl přihlášení (${res.status}): ${detail}`.slice(0, 300));
  }
  const data = JSON.parse(text) as { access_token?: string };
  if (!data.access_token) throw new IdokladError("iDoklad nevrátil přístupový token.");
  return data.access_token;
}

async function idoklad<T>(token: string, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${IDOKLAD_API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json", "X-App": "Jobi" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
  if (!res.ok) {
    const msg = parsed?.Message ?? parsed?.message ?? parsed?.ErrorMessage ?? text;
    const detail = parsed?.ModelState ? " " + JSON.stringify(parsed.ModelState).slice(0, 400) : "";
    throw new IdokladError(`iDoklad ${method} ${path} → ${res.status}: ${String(msg).slice(0, 300)}${detail}`);
  }
  // v3 obaluje odpověď do { Data, Status, Message } – u seznamů Data.Items
  return (parsed && typeof parsed === "object" && "Data" in parsed ? parsed.Data : parsed) as T;
}

function splitName(name: string): { first: string; last: string } {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return { first: "", last: name.trim() };
  return { first: parts.slice(0, -1).join(" "), last: parts[parts.length - 1] };
}

function parseAddress(addr: string | null): { street: string; city: string; zip: string } {
  if (!addr) return { street: "", city: "", zip: "" };
  const parts = addr.split(",").map((p) => p.trim()).filter(Boolean);
  const street = parts[0] ?? "";
  const rest = parts.slice(1).join(" ");
  const m = rest.match(/(\d{3}\s?\d{2})/);
  const zip = m ? m[1] : "";
  const city = rest.replace(zip, "").replace(/\s+/g, " ").trim();
  return { street, city, zip };
}

async function findOrCreateContact(token: string, inv: InvoiceRow): Promise<number> {
  const ico = (inv.customer_ico ?? "").replace(/\s/g, "");
  const name = (inv.customer_name ?? "").trim() || "Zákazník";
  const list = async (filter: string) =>
    idoklad<{ Items?: Array<{ Id: number }> }>(token, "GET", `/Contacts?filter=${encodeURIComponent(filter)}&pageSize=5`);
  if (ico) {
    const r = await list(`IdentificationNumber~eq~${ico}`);
    if (r?.Items?.[0]?.Id) return r.Items[0].Id;
  }
  if (!ico) {
    const r = await list(`CompanyName~eq~${name}`);
    if (r?.Items?.[0]?.Id) return r.Items[0].Id;
  }
  // Země: CZ (fallback 2 = Česko v iDokladu, když by číselník nešel načíst)
  let countryId = 2;
  try {
    const c = await idoklad<{ Items?: Array<{ Id: number }> }>(token, "GET", `/Countries?filter=${encodeURIComponent("Code~eq~CZ")}&pageSize=1`);
    if (c?.Items?.[0]?.Id) countryId = c.Items[0].Id;
  } catch { /* fallback */ }
  const addr = parseAddress(inv.customer_address);
  const isCompany = !!ico || /s\.r\.o\.|a\.s\.|spol\.|z\.s\.|s\.p\./i.test(name);
  const person = isCompany ? { first: "", last: "" } : splitName(name);
  const created = await idoklad<{ Id: number }>(token, "POST", "/Contacts", {
    CompanyName: name,
    Firstname: person.first || null,
    Surname: person.last || null,
    IdentificationNumber: ico || null,
    VatIdentificationNumber: (inv.customer_dic ?? "").replace(/\s/g, "") || null,
    Email: inv.customer_email || null,
    Mobile: inv.customer_phone || null,
    Street: addr.street || null,
    City: addr.city || null,
    PostalCode: addr.zip || null,
    CountryId: countryId,
  });
  if (!created?.Id) throw new IdokladError("iDoklad nevrátil id nového kontaktu.");
  return created.Id;
}

function dateOnly(d: string | null | undefined, fallback: string): string {
  const v = (d ?? fallback).slice(0, 10);
  return `${v}T00:00:00`;
}

async function exportToIdoklad(token: string, inv: InvoiceRow, items: ItemRow[]): Promise<{ id: string; number: string; url: string | null }> {
  const partnerId = await findOrCreateContact(token, inv);
  const def = await idoklad<Record<string, unknown>>(token, "GET", "/IssuedInvoices/Default");
  const today = new Date().toISOString().slice(0, 10);
  const payload: Record<string, unknown> = {
    ...def,
    PartnerId: partnerId,
    DateOfIssue: dateOnly(inv.issue_date, today),
    DateOfTaxing: dateOnly(inv.taxable_date ?? inv.issue_date, today),
    DateOfMaturity: dateOnly(inv.due_date, today),
    Description: `Faktura ${inv.number}`,
    VariableSymbol: inv.variable_symbol ?? inv.number.replace(/\D/g, "").slice(-10) ?? null,
    Note: inv.notes || null,
    OrderNumber: inv.number,
    IsEet: false,
    IsIncomeTax: typeof def.IsIncomeTax === "boolean" ? def.IsIncomeTax : true,
    // Zaokrouhlení jde ven jako vlastní řádek, jinak by doklad v účetnictví
    // zněl na jinou částku než ten, který dostal zákazník.
    Items: radkyProExport(items, Number(inv.rounding) || 0)
      .map((it) => ({
        Name: it.name.slice(0, 200),
        Amount: Number(it.qty) || 1,
        Unit: (it.unit || "ks").slice(0, 20),
        UnitPrice: Number(it.unit_price) || 0,
        PriceType: 1, // bez DPH – Jobi drží jednotkové ceny bez DPH
        VatRateType: sazbaIdokladu(Number(it.vat_rate) || 0),
        DiscountPercentage: 0,
        IsTaxMovement: false,
        ItemType: 0,
      })),
  };
  // Pole z Default, která POST nezná, iDoklad ignoruje; Items z Default nahrazujeme.
  delete payload.Id;
  delete payload.DocumentNumber;
  const created = await idoklad<{ Id: number; DocumentNumber?: string }>(token, "POST", "/IssuedInvoices", payload);
  if (!created?.Id) throw new IdokladError("iDoklad doklad nevrátil.");
  return { id: String(created.Id), number: created.DocumentNumber ?? "", url: null };
}

// ---------------------------------------------------------------------------
// Fakturoid (API v3)
//
// Token: client credentials, Basic auth, platí 2 hodiny a neobnovuje se –
// bereme si ho pro každý export znovu. Fakturoid vyžaduje hlavičku
// User-Agent s kontaktním e-mailem, jinak odpoví 400.

function fakturoidUA(cfg: Record<string, unknown>): string {
  const mail = typeof cfg.contact_email === "string" && cfg.contact_email.trim() ? cfg.contact_email.trim() : "info@appjobi.com";
  return `Jobi (${mail})`;
}

async function fakturoidToken(cfg: Record<string, unknown>): Promise<string> {
  const clientId = typeof cfg.client_id === "string" ? cfg.client_id.trim() : "";
  const clientSecret = typeof cfg.client_secret === "string" ? cfg.client_secret.trim() : "";
  if (!clientId || !clientSecret) throw new IdokladError("Chybí Client ID nebo Client Secret.");
  const basic = btoa(`${clientId}:${clientSecret}`);
  const res = await fetch(`${FAKTUROID_API}/oauth/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": fakturoidUA(cfg),
    },
    body: JSON.stringify({ grant_type: "client_credentials" }),
  });
  const text = await res.text();
  if (!res.ok) {
    let detail = text;
    try { const j = JSON.parse(text); detail = j.error_description ?? j.error ?? text; } catch { /* text */ }
    throw new IdokladError(`Fakturoid odmítl přihlášení (${res.status}): ${String(detail).slice(0, 200)}`);
  }
  const data = JSON.parse(text) as { access_token?: string };
  if (!data.access_token) throw new IdokladError("Fakturoid nevrátil přístupový token.");
  return data.access_token;
}

async function fakturoid<T>(token: string, cfg: Record<string, unknown>, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const slug = typeof cfg.slug === "string" ? cfg.slug.trim() : "";
  if (!slug) throw new IdokladError("Chybí název účtu (slug) z adresy ve Fakturoidu.");
  const res = await fetch(`${FAKTUROID_API}/accounts/${encodeURIComponent(slug)}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": fakturoidUA(cfg),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
  if (!res.ok) {
    if (res.status === 404) throw new IdokladError(`Fakturoid nezná účet „${slug}“ nebo cestu ${path} (404). Zkontrolujte název účtu z adresy app.fakturoid.cz/<účet>.`);
    const msg = parsed ? JSON.stringify(parsed).slice(0, 300) : text.slice(0, 200);
    throw new IdokladError(`Fakturoid ${method} ${path} → ${res.status}: ${msg}`);
  }
  return parsed as T;
}

async function fakturoidSubject(token: string, cfg: Record<string, unknown>, inv: InvoiceRow): Promise<number> {
  const ico = (inv.customer_ico ?? "").replace(/\s/g, "");
  const name = (inv.customer_name ?? "").trim() || "Zákazník";
  const dotaz = ico || name;
  try {
    const found = await fakturoid<Array<{ id: number; registration_no?: string | null; name?: string }>>(
      token, cfg, "GET", `/subjects/search.json?query=${encodeURIComponent(dotaz)}`,
    );
    if (Array.isArray(found) && found.length > 0) {
      const presne = ico ? found.find((f) => (f.registration_no ?? "").replace(/\s/g, "") === ico) : found.find((f) => (f.name ?? "").trim() === name);
      if (presne) return presne.id;
    }
  } catch {
    // Hledání není povinné – když selže, kontakt se prostě založí.
  }
  const addr = parseAddress(inv.customer_address);
  const created = await fakturoid<{ id: number }>(token, cfg, "POST", "/subjects.json", {
    name,
    registration_no: ico || null,
    vat_no: (inv.customer_dic ?? "").replace(/\s/g, "") || null,
    email: inv.customer_email || null,
    phone: inv.customer_phone || null,
    street: addr.street || null,
    city: addr.city || null,
    zip: addr.zip.replace(/\s/g, "") || null,
    country: "CZ",
  });
  if (!created?.id) throw new IdokladError("Fakturoid nevrátil id nového kontaktu.");
  return created.id;
}

function dnyDoSplatnosti(issue: string, due: string): number {
  const a = new Date(issue.slice(0, 10)).getTime();
  const b = new Date(due.slice(0, 10)).getTime();
  const d = Math.round((b - a) / 86_400_000);
  return Number.isFinite(d) && d >= 0 ? d : 14;
}

async function exportToFakturoid(cfg: Record<string, unknown>, inv: InvoiceRow, items: ItemRow[]): Promise<{ id: string; number: string; url: string | null }> {
  const token = await fakturoidToken(cfg);
  const subjectId = await fakturoidSubject(token, cfg, inv);
  const today = new Date().toISOString().slice(0, 10);
  const issued = (inv.issue_date ?? today).slice(0, 10);
  const created = await fakturoid<{ id: number; number?: string; public_html_url?: string; html_url?: string }>(
    token, cfg, "POST", "/invoices.json",
    {
      subject_id: subjectId,
      issued_on: issued,
      due: dnyDoSplatnosti(issued, inv.due_date ?? issued),
      taxable_fulfillment_due: (inv.taxable_date ?? issued).slice(0, 10),
      order_number: inv.number,
      variable_symbol: inv.variable_symbol ?? undefined,
      note: inv.notes || undefined,
      currency: inv.currency || "CZK",
      // Jobi drží jednotkové ceny bez DPH.
      vat_price_mode: "without_vat",
      lines: radkyProExport(items, Number(inv.rounding) || 0).map((it) => ({
        name: it.name.slice(0, 200),
        quantity: String(Number(it.qty) || 1),
        unit_name: (it.unit || "ks").slice(0, 20),
        unit_price: String(Number(it.unit_price) || 0),
        vat_rate: String(Number(it.vat_rate) || 0),
      })),
    },
  );
  if (!created?.id) throw new IdokladError("Fakturoid doklad nevrátil.");
  return { id: String(created.id), number: created.number ?? "", url: created.public_html_url ?? created.html_url ?? null };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const authHeader = req.headers.get("authorization") ?? req.headers.get("Authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ error: "Missing authorization header" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = verejnyKlic()!;
    const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
    const { data: userRes, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userRes?.user) return json({ error: "Unauthorized", detail: userErr?.message }, 401);
    if (mfaChybi(req, userRes?.user)) return odpovedMfa(corsHeaders);
    const userId = userRes.user.id;

    const svc: SupabaseClient = createClient(supabaseUrl, tajnyKlic()!);
    const body = await req.json().catch(() => ({}));
    const { service_id, invoice_id, provider = "idoklad", action } = body as { service_id?: string; invoice_id?: string; provider?: string; action?: string };
    if (!service_id) return json({ error: "Chybí service_id" }, 400);
    if (provider !== "idoklad" && provider !== "fakturoid") {
      return json({ error: `Propojení „${provider}“ zatím není podporované.` }, 400);
    }

    const { data: membership } = await svc.from("service_memberships").select("role").eq("service_id", service_id).eq("user_id", userId).maybeSingle();
    if (!membership) return json({ error: "Nejste členem tohoto servisu." }, 403);

    const zamceni = await zamceniServisu(svc, service_id, userId);
    if (zamceni.zamceno) return json({ error: zamceni.duvod }, statusZamceni(zamceni));

    // Napojení na účetnictví je placený modul. Členství nestačí – schování
    // modulu v aplikaci obejde každý, kdo tuhle funkci zavolá přímo, a servis
    // bez předplatného by exportoval dál.
    const { data: maUcetnictvi, error: chybaNaroku } = await svc.rpc("has_entitlement", {
      p_service_id: service_id,
      p_module: "accounting",
    });
    if (chybaNaroku || maUcetnictvi !== true) {
      return json({
        error: "Napojení na účetnictví není pro tento servis aktivní.",
        detail: chybaNaroku?.message ?? "Chybí platný nárok na modul accounting.",
      }, 403);
    }

    const { data: integ } = await svc.from("service_integrations").select("config, active").eq("service_id", service_id).eq("provider", provider).maybeSingle();
    const jmenoSluzby = provider === "fakturoid" ? "Fakturoid" : "iDoklad";
    if (!integ || integ.active === false) return json({ error: `${jmenoSluzby} není pro tento servis propojený. Nastavení → Fakturace a DPH.` }, 400);
    const cfg = (integ.config ?? {}) as Record<string, unknown>;

    const markError = async (msg: string) => {
      await svc.from("service_integrations").update({ last_error: msg.slice(0, 500) }).eq("service_id", service_id).eq("provider", provider);
    };

    if (action === "test") {
      try {
        if (provider === "fakturoid") {
          const t = await fakturoidToken(cfg);
          await fakturoid(t, cfg, "GET", "/subjects.json?page=1");
        } else {
          const t = await idokladToken(cfg);
          await idoklad(t, "GET", "/IssuedInvoices/Default");
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await markError(msg);
        return json({ ok: false, error: msg }, 400);
      }
      await svc.from("service_integrations").update({ last_ok_at: new Date().toISOString(), last_error: null }).eq("service_id", service_id).eq("provider", provider);
      return json({ ok: true });
    }

    if (!invoice_id) return json({ error: "Chybí invoice_id" }, 400);
    const { data: inv } = await svc.from("invoices").select("*").eq("id", invoice_id).eq("service_id", service_id).is("deleted_at", null).maybeSingle();
    if (!inv) return json({ error: "Faktura nenalezena." }, 404);
    const invoice = inv as InvoiceRow;
    if (invoice.status === "draft") return json({ error: "Koncept nejde odeslat – fakturu nejdřív vystavte." }, 400);
    if (invoice.status === "cancelled") return json({ error: "Stornovanou fakturu do účetnictví neposílám." }, 400);
    // iDoklad dostává částky bez měny – faktura v eurech by tam vyšla v korunách.
    if (provider !== "fakturoid" && (invoice.currency || "CZK") !== "CZK") {
      return json({ error: `Fakturu v měně ${invoice.currency} do iDokladu poslat neumím – vyšla by v korunách. Vystavte ji přímo v iDokladu.` }, 400);
    }
    /* Dobropis a zálohová faktura ven nejdou: dobropis má záporná množství
       a záloha není zdanitelné plnění, takže by v účetnictví vznikla běžná
       vydaná faktura ve špatné řadě. Aplikace tlačítko skrývá, ale funkci
       lze zavolat i přímo. */
    if (!lzeExportovat(invoice.kind)) {
      return json({ error: "Do účetnictví se posílají jen běžné faktury; dobropis a zálohovou fakturu vystavte přímo tam." }, 400);
    }
    if (invoice.external_provider) {
      return json({ ok: true, already: true, external_id: invoice.external_id, external_number: invoice.external_number, external_url: invoice.external_url });
    }
    /* Propojení je jedno na servis a patří hlavní firmě. Faktura další firmy
       (víc IČO v servisu) by se založila v účetnictví hlavní firmy pod jejím
       IČO – místo toho ji nepošleme a řekneme proč. Už odeslané (větev výše)
       se nemění. */
    if (invoice.firma_id) {
      const { data: firma } = await svc.from("firmy").select("nazev").eq("id", invoice.firma_id).eq("service_id", service_id).maybeSingle();
      return json({ ok: false, error: duvodNeexportuFirmy(invoice.firma_id, (firma as { nazev?: string } | null)?.nazev, jmenoSluzby) }, 400);
    }
    const { data: items } = await svc.from("invoice_items").select("name, qty, unit, unit_price, vat_rate, sort_order").eq("invoice_id", invoice_id).order("sort_order");
    if (!items || items.length === 0) return json({ error: "Faktura nemá žádné položky." }, 400);

    /* Zámek proti dvojímu odeslání (dvojklik, dvě zařízení): fakturu si
       funkce nejdřív zabere jedním podmíněným zápisem, a teprve ten, komu
       se to povedlo, ji pošle. Zábor bez výsledku starší než 10 minut je
       pokus, který nedoběhl – ten jde zopakovat. */
    const zaborOd = new Date().toISOString();
    const { data: zabrano, error: zaborErr } = await svc.from("invoices")
      .update({ external_provider: provider, exported_at: zaborOd })
      .eq("id", invoice_id)
      .or(`external_provider.is.null,and(external_id.is.null,exported_at.lt.${new Date(Date.now() - 10 * 60_000).toISOString()})`)
      .select("id");
    if (zaborErr) return json({ ok: false, error: zaborErr.message }, 500);
    if (!zabrano || zabrano.length === 0) {
      const { data: ted } = await svc.from("invoices").select("external_id, external_number, external_url").eq("id", invoice_id).maybeSingle();
      const t = (ted ?? {}) as { external_id?: string | null; external_number?: string | null; external_url?: string | null };
      if (t.external_id) return json({ ok: true, already: true, external_id: t.external_id, external_number: t.external_number, external_url: t.external_url });
      return json({ ok: false, error: "Faktura se právě odesílá z jiného okna. Zkuste to za chvíli znovu." }, 409);
    }
    const uvolni = () => svc.from("invoices").update({ external_provider: null, exported_at: null }).eq("id", invoice_id).is("external_id", null);

    try {
      const out = provider === "fakturoid"
        ? await exportToFakturoid(cfg, invoice, items as ItemRow[])
        : await exportToIdoklad(await idokladToken(cfg), invoice, items as ItemRow[]);
      const exportedAt = new Date().toISOString();
      const { error: zapisErr } = await svc.from("invoices").update({
        external_provider: provider, external_id: out.id, external_number: out.number || null, external_url: out.url, exported_at: exportedAt,
      }).eq("id", invoice_id);
      // Doklad v účetnictví už je; zábor zůstane, aby se neposlal podruhé.
      if (zapisErr) console.error("[invoice-export] výsledek se neuložil:", invoice_id, out.id, zapisErr.message);
      await svc.from("invoice_events").insert({ invoice_id, type: "exported", payload: { provider, external_id: out.id, external_number: out.number }, created_by: userId }).then(() => {}, () => {});
      await svc.from("service_integrations").update({ last_ok_at: exportedAt, last_error: null }).eq("service_id", service_id).eq("provider", provider);
      return json({ ok: true, external_id: out.id, external_number: out.number, external_url: out.url });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await uvolni();
      await markError(msg);
      return json({ ok: false, error: msg }, 400);
    }
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
