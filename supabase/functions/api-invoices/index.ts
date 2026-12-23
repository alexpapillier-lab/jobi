import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { splatnostDni } from "../_shared/splatnost.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { modulyProRozsah, NAZEV_MODULU, otisk, PREFIX, type Modul, type Rozsah } from "../_shared/tokeny.ts";
import { zamceniServisu, statusZamceni } from "../_shared/pristup.ts";
import { tajnyKlic } from "../_shared/klice.ts";
import { otiskTela } from "../_shared/zapis.ts";
import { pdfZHtml } from "../_shared/fakturaJobiOdeslani.ts";
import { invoiceDocumentData, type FirmaProDoklad, type PolozkaProDoklad } from "../_shared/fakturaDokument.ts";
import { documentsFromConfig, normalizeDocuments, renderDocument, templateFor } from "../_shared/generovane/jobidocs.js";
import {
  adresaFaktury,
  dnesVPraze,
  fakturaProApi,
  kodujKurzor,
  MAX_TELO_BAJTU,
  nazevPdf,
  overFiltr,
  overNovouFakturu,
  overZmenuStavu,
  polozkyDoDb,
  sloupceDodavatele,
  SLOUPCE_FAKTURY,
  soucty,
  udajeDodavatele,
  platceDokladu,
  jeUuid,
  type DruhFaktury,
  type RadekFaktury,
  type RadekFirmy,
  type RadekPobocky,
} from "../_shared/fakturyApi.ts";

/**
 * API na faktury – vystavení, čtení, PDF a změna stavu z externího systému.
 *
 *   POST https://api.appjobi.com/v1/invoices            (invoices:write)
 *     Authorization: Bearer jobi_…, Idempotency-Key: <povinné>
 *     { "external_id", "kind", "status": "draft"|"issued", "customer": {…}, "items": [{…}], … }
 *     → 201 { invoice } | 400 validace | 409 external_id / zakázka už vyfakturovaná | 422 vazba
 *
 *   GET  https://api.appjobi.com/v1/invoices?id=…|number=…|external_id=…   (invoices:read)
 *     → 200 { invoice } včetně položek a QR platby (SPAYD)
 *   GET  https://api.appjobi.com/v1/invoices?status=&kind=&from=&to=&updated_since=&limit=&cursor=
 *     → 200 { invoices: [...], next_cursor }
 *
 *   POST https://api.appjobi.com/v1/invoices/status     (invoices:write)
 *     { "id"|"number"|"external_id", "action": "issue"|"paid"|"cancel", "paid_at"?, "payment_method"? }
 *     → 200 { result: "updated"|"unchanged", invoice } | 404 | 409 stav
 *
 *   GET  https://api.appjobi.com/v1/invoices/pdf?id=…    (invoices:read) → application/pdf
 *   GET  https://api.appjobi.com/v1/invoices/html?id=…   (invoices:read) → tisknutelné HTML
 *
 * Rozsah invoices:write zahrnuje i čtení. Nárok: doplněk API (api_catalog)
 * A Fakturace (invoices) – kontroluje se u každého požadavku, ne jen při
 * vydání tokenu. Zápis dělá jedna SQL funkce api_vystav_fakturu v jedné
 * transakci (číslo z řady, faktura, položky, vazba na zakázku, audit).
 *
 * Nic se neposílá zákazníkovi a nic nevzniká samo: faktura vznikne jen na
 * výslovné volání s tokenem servisu. Výchozí stav nové faktury (koncept /
 * vystavit) určuje servis v Nastavení → Jobi Web a API, parametr `status`
 * ho přebije.
 *
 * PDF: stejná šablona JobiDocs jako tisk v aplikaci (sbalený renderer
 * _shared/generovane/jobidocs.js), převod přes Cloudflare Browser Rendering
 * jako document-pdf. Hotové PDF se uloží do soukromého bucketu faktury-pdf
 * a znovu se dělá jen po změně faktury nebo šablony.
 *
 * Limity: 60 požadavků/min na token, z toho 30 zápisů; nová PDF 10/min
 * a 200/den na servis. Tělo max 256 kB, 100 položek.
 *
 * Dokumentace: docs/API_FAKTURY.md, OpenAPI v public-docs.
 * Logika: _shared/fakturyApi.ts (testy src/lib/fakturyApi.test.ts),
 * databáze: migrace 20270106100000_api_faktury.sql (testy supabase/tests/api_faktury.sql).
 */

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, idempotency-key",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Expose-Headers": "idempotency-replayed, retry-after, content-disposition",
};

const json = (telo: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(telo), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra },
  });

const LIMIT_ZA_MINUTU = 60;
const LIMIT_ZAPISU_ZA_MINUTU = 30;
const LIMIT_PDF_ZA_MINUTU = 10;
const LIMIT_PDF_ZA_DEN = 200;
const BUCKET = "faktury-pdf";
/** Zvýšit při změně výstupu PDF, který se nepozná z faktury ani šablony. */
const VERZE_PDF = "1";

// deno-lint-ignore no-explicit-any
type Svc = SupabaseClient<any, any, any>;
type Token = { id: string; service_id: string; name: string; scopes: string[] | null; revoked_at: string | null };

/** Nastavení servisu potřebné pro fakturu: DPH, údaje firmy, výchozí stav. */
async function nastaveniServisu(svc: Svc, sid: string) {
  const [{ data: s }, { data: ss }] = await Promise.all([
    svc.from("services").select("vat_payer, default_vat_rate").eq("id", sid).maybeSingle(),
    svc.from("service_settings").select("config").eq("service_id", sid).maybeSingle(),
  ]);
  const servis = (s ?? {}) as { vat_payer?: boolean | null; default_vat_rate?: number | string | null };
  const config = ((ss as { config?: Record<string, unknown> } | null)?.config ?? {}) as Record<string, unknown>;
  const platceDph = servis.vat_payer ?? true;
  const sazba = Number(servis.default_vat_rate ?? 21);
  return {
    platceDph,
    vychoziSazba: platceDph ? (Number.isFinite(sazba) ? sazba : 21) : 0,
    vychoziStav: config.apiFakturyVychoziStav === "issued" ? "issued" as const : "draft" as const,
    firma: (config.companyData ?? {}) as FirmaProDoklad,
    splatnostDni: splatnostDni(config),
  };
}

async function nactiFakturu(svc: Svc, sid: string, ref: { id?: string; number?: string; external_id?: string }): Promise<RadekFaktury | null> {
  let q = svc.from("invoices").select(SLOUPCE_FAKTURY).eq("service_id", sid).is("deleted_at", null);
  if (ref.id) q = q.eq("id", ref.id);
  else if (ref.number) q = q.eq("number", ref.number);
  else q = q.eq("api_external_id", ref.external_id!);
  const { data, error } = await q.limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as RadekFaktury | null) ?? null;
}

async function nactiPolozky(svc: Svc, invoiceId: string): Promise<PolozkaProDoklad[]> {
  const { data, error } = await svc.from("invoice_items")
    .select("sort_order, name, qty, unit, unit_price, vat_rate, line_total, unit_price_gross")
    .eq("invoice_id", invoiceId).order("sort_order");
  if (error) throw new Error(error.message);
  return (data ?? []) as PolozkaProDoklad[];
}

/** Číslo zakázky a související faktury pro odpověď. */
async function souvisejici(svc: Svc, sid: string, f: RadekFaktury, platceDph: boolean) {
  const [zak, rel] = await Promise.all([
    f.ticket_id ? svc.from("tickets").select("code").eq("id", f.ticket_id).eq("service_id", sid).maybeSingle() : Promise.resolve({ data: null }),
    f.related_invoice_id ? svc.from("invoices").select("number").eq("id", f.related_invoice_id).eq("service_id", sid).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  return {
    order_code: (zak.data as { code?: string } | null)?.code ?? null,
    related_number: (rel.data as { number?: string } | null)?.number ?? null,
    platceDph,
  };
}

async function detail(svc: Svc, sid: string, f: RadekFaktury, platceDph: boolean) {
  const [polozky, s] = await Promise.all([nactiPolozky(svc, f.id), souvisejici(svc, sid, f, platceDph)]);
  return fakturaProApi(f, polozky, s);
}

/** HTML faktury ze šablony JobiDocs servisu – stejně jako tisk v aplikaci. */
async function htmlFaktury(svc: Svc, sid: string, f: RadekFaktury, nast: Awaited<ReturnType<typeof nastaveniServisu>>, proProhlizec: boolean) {
  const [polozky, { data: ds }, pob, firma, s] = await Promise.all([
    nactiPolozky(svc, f.id),
    svc.from("service_document_settings").select("config, version").eq("service_id", sid).maybeSingle(),
    f.branch_id ? svc.from("branches").select("address_street, address_city, address_zip, phone, email, company_name, ico, dic, bank_account, iban").eq("id", f.branch_id).eq("service_id", sid).maybeSingle() : Promise.resolve({ data: null }),
    f.firma_id ? svc.from("firmy").select("nazev, kod, ico, dic, adresa_ulice, adresa_mesto, adresa_psc, email, telefon, bank_account, iban, swift, zapis_rejstrik, platce_dph").eq("id", f.firma_id).eq("service_id", sid).maybeSingle() : Promise.resolve({ data: null }),
    souvisejici(svc, sid, f, nast.platceDph),
  ]);
  const cd = udajeDodavatele(nast.firma, (pob.data as RadekPobocky | null) ?? null, (firma.data as RadekFirmy | null) ?? null);
  const platce = platceDokladu(nast.platceDph, (firma.data as RadekFirmy | null) ?? null);
  const data = invoiceDocumentData(f, polozky, cd, platce, s.order_code ?? undefined, s.related_number ?? undefined);
  const docs = normalizeDocuments(documentsFromConfig((ds as { config?: unknown } | null)?.config ?? null));
  const html = renderDocument({
    template: templateFor(docs, "faktura"), data, brand: docs.brand, theme: docs.theme,
    options: { mode: "print", browserPrint: proProhlizec },
  });
  return { html, verzeSablony: (ds as { version?: number } | null)?.version ?? 0 };
}

async function sha(text: string): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST" && req.method !== "GET") return json({ error: "Podporováno je GET a POST" }, 405);

  const url = new URL(req.url);
  const cesta = url.pathname.replace(/^.*\/api-invoices/, "").replace(/\/+$/, "");
  const ROUTY: Record<string, string[]> = { "": ["GET", "POST"], "/status": ["POST"], "/pdf": ["GET"], "/html": ["GET"] };
  if (!(cesta in ROUTY)) return json({ error: "Neznámá cesta. Známé: /v1/invoices, /v1/invoices/status, /v1/invoices/pdf, /v1/invoices/html" }, 404);
  if (!ROUTY[cesta].includes(req.method)) return json({ error: `Na téhle cestě je jen ${ROUTY[cesta].join(" a ")}` }, 405);
  const zapis = req.method === "POST";

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token.startsWith(PREFIX)) return json({ error: "Chybí token. Posílá se jako Authorization: Bearer jobi_…" }, 401);

  const svc: Svc = createClient(Deno.env.get("SUPABASE_URL")!, tajnyKlic()!);

  const { data: z } = await svc.from("api_tokens").select("id, service_id, name, scopes, revoked_at")
    .eq("token_hash", await otisk(token)).maybeSingle();
  const zaznam = z as Token | null;
  // Neplatný, odvolaný i token vypnutého servisu vracejí totéž.
  if (!zaznam || zaznam.revoked_at) return json({ error: "Neplatný token" }, 401);
  const { data: servis } = await svc.from("services").select("active").eq("id", zaznam.service_id).maybeSingle();
  if (servis && (servis as { active?: boolean }).active === false) return json({ error: "Neplatný token" }, 401);
  const zamceni = await zamceniServisu(svc, zaznam.service_id);
  if (zamceni.zamceno) return json({ error: zamceni.duvod }, statusZamceni(zamceni));

  // Rozsah: zápis potřebuje invoices:write, čtení stačí kterýkoli z obou.
  const rozsahy = (zaznam.scopes ?? []) as string[];
  const potrebny: Rozsah = zapis ? "invoices:write" : (rozsahy.includes("invoices:read") ? "invoices:read" : "invoices:write");
  if (!rozsahy.includes(potrebny)) return json({ error: `Token nemá rozsah ${zapis ? "invoices:write" : "invoices:read"}` }, 403);
  for (const modul of modulyProRozsah(potrebny) as Modul[]) {
    const { data: ma, error } = await svc.rpc("has_entitlement", { p_service_id: zaznam.service_id, p_module: modul });
    if (error || ma !== true) return json({ error: `${NAZEV_MODULU[modul]} není pro tento servis aktivní.` }, 403);
  }

  // Limity i pro chybné požadavky – jinak by se dalo zkoušet donekonečna.
  const { data: pocet } = await svc.rpc("zapocitej_udalost", { p_kanal: "api-invoices", p_klic: zaznam.id });
  if (typeof pocet === "number" && pocet > LIMIT_ZA_MINUTU) {
    return json({ error: `Překročen limit ${LIMIT_ZA_MINUTU} požadavků za minutu` }, 429, { "Retry-After": "60" });
  }
  if (zapis) {
    const { data: zapisu } = await svc.rpc("zapocitej_udalost", { p_kanal: "api-invoices-zapis", p_klic: zaznam.id });
    if (typeof zapisu === "number" && zapisu > LIMIT_ZAPISU_ZA_MINUTU) {
      return json({ error: `Překročen limit ${LIMIT_ZAPISU_ZA_MINUTU} zápisů za minutu` }, 429, { "Retry-After": "60" });
    }
  }

  const sid = zaznam.service_id;
  const { error: chybaTokenu } = await svc.from("api_tokens").update({ last_used_at: new Date().toISOString() }).eq("id", zaznam.id);
  if (chybaTokenu) console.error("[api-invoices] last_used_at:", chybaTokenu.message);

  try {
    const nast = await nastaveniServisu(svc, sid);

    // ── POST /v1/invoices – nová faktura ──────────────────────────────────
    if (cesta === "" && zapis) {
      const klic = req.headers.get("Idempotency-Key")?.trim() ?? "";
      if (!klic) return json({ error: "Chybí hlavička Idempotency-Key. Vystavení faktury přiděluje číslo z řady – opakování po výpadku sítě nesmí vytvořit druhou fakturu." }, 400);
      if (klic.length > 200) return json({ error: "Idempotency-Key je delší než 200 znaků" }, 400);
      const surove = await req.text();
      if (new TextEncoder().encode(surove).length > MAX_TELO_BAJTU) return json({ error: "Tělo je větší než 256 kB" }, 413);
      let telo: unknown;
      try { telo = JSON.parse(surove); } catch { return json({ error: "Tělo není platný JSON" }, 400); }

      const otiskT = await otiskTela(telo);
      /* Klíč se obsadí dřív, než se faktura vystaví: dvě souběžná volání se
         stejným klíčem se srazí na primárním klíči a fakturu vystaví jen
         jedno. Dřív se klíč jen četl a zapsal až po vystavení. */
      const { error: obsazeno } = await svc.from("api_idempotency").insert({
        service_id: sid, token_id: zaznam.id, klic, otisk_tela: otiskT, odpoved: { zpracovava_se: true },
      });
      if (obsazeno) {
        if (obsazeno.code !== "23505") throw new Error(obsazeno.message);
        const { data: drive } = await svc.from("api_idempotency").select("otisk_tela, odpoved")
          .eq("token_id", zaznam.id).eq("klic", klic).maybeSingle();
        const d = drive as { otisk_tela: string; odpoved: { zpracovava_se?: boolean } } | null;
        if (d && d.otisk_tela !== otiskT) return json({ error: "Idempotency-Key už byl použit s jiným tělem" }, 409);
        if (!d || d.odpoved?.zpracovava_se) {
          return json({ error: "Požadavek se stejným Idempotency-Key se právě zpracovává, nebo nedoběhl. Ověřte přes GET /v1/invoices, zda faktura vznikla; pro nový pokus použijte nový klíč." }, 409, { "Retry-After": "5" });
        }
        return json(d.odpoved, 201, { "Idempotency-Replayed": "true" });
      }
      // Odmítnutý požadavek klíč uvolní (jde opravit a poslat znovu); po vystavení už ne.
      let vystaveno = false;
      // Volání databáze spadlo bez odpovědi: neví se, jestli faktura vznikla – klíč zůstane obsazený.
      let nejisto = false;
      try {

      // Plátcovství se bere z firmy dokladu: firma neplátce má sazbu 0 i v servisu plátce.
      const firmaTela = (telo as { firma_id?: unknown } | null)?.firma_id;
      let platce = nast.platceDph;
      if (platce && jeUuid(firmaTela)) {
        const { data: ft } = await svc.from("firmy").select("platce_dph").eq("id", firmaTela).eq("service_id", sid).maybeSingle();
        platce = platceDokladu(platce, ft as { platce_dph?: boolean | null } | null);
      }
      const { faktura, chyby } = overNovouFakturu(telo, { ...nast, platceDph: platce, vychoziSazba: platce ? nast.vychoziSazba : 0, dnes: dnesVPraze() });
      if (!faktura) return json({ error: "Faktura neprošla kontrolou", errors: chyby }, 400);

      // Dodavatel se zmrazí do faktury jako v aplikaci: firma → pobočka → další firma (IČO).
      const [pob, fir] = await Promise.all([
        faktura.branch_id
          ? svc.from("branches").select("address_street, address_city, address_zip, phone, email, company_name, ico, dic, bank_account, iban").eq("id", faktura.branch_id).eq("service_id", sid).maybeSingle()
          : svc.from("branches").select("address_street, address_city, address_zip, phone, email, company_name, ico, dic, bank_account, iban").eq("service_id", sid).eq("is_default", true).maybeSingle(),
        faktura.firma_id
          ? svc.from("firmy").select("nazev, kod, ico, dic, adresa_ulice, adresa_mesto, adresa_psc, email, telefon, bank_account, iban, swift, zapis_rejstrik, platce_dph").eq("id", faktura.firma_id).eq("service_id", sid).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      const dodavatel = sloupceDodavatele(udajeDodavatele(nast.firma, (pob.data as RadekPobocky | null) ?? null, (fir.data as RadekFirmy | null) ?? null));
      if (faktura.status === "issued" && !dodavatel.supplier_name) {
        return json({ error: "Chybí dodavatel – vyplňte Údaje firmy v Nastavení jobi, nebo fakturu pošlete jako koncept (status: draft)" }, 422);
      }

      const { customer, items, ...hlava } = faktura;
      nejisto = true;
      const { data: v, error: chybaRpc } = await svc.rpc("api_vystav_fakturu", {
        p_service_id: sid,
        p_token_id: zaznam.id,
        p_faktura: {
          ...hlava,
          customer_name: customer.name, customer_ico: customer.ico, customer_dic: customer.dic,
          customer_address: customer.address, customer_email: customer.email, customer_phone: customer.phone,
          ...dodavatel,
          ...soucty(items, faktura.currency),
          token_name: zaznam.name,
        },
        p_polozky: polozkyDoDb(items),
      });
      nejisto = false;
      if (chybaRpc) {
        if (chybaRpc.code === "22023") return json({ error: chybaRpc.message }, 400);
        if (chybaRpc.code === "23514") return json({ error: chybaRpc.message }, 422);
        throw new Error(chybaRpc.message);
      }
      const vysledek = v as { id?: string; number?: string; chyba?: string; zprava?: string };
      if (vysledek.chyba) {
        const status = vysledek.chyba === "vazba" ? 422 : 409;
        return json({ error: vysledek.zprava, code: vysledek.chyba, ...(vysledek.id ? { invoice: { id: vysledek.id, number: vysledek.number } } : {}) }, status);
      }
      vystaveno = true;
      const nova = await nactiFakturu(svc, sid, { id: vysledek.id });
      const odpoved = { invoice: await detail(svc, sid, nova!, nast.platceDph) };
      const { error: chybaKlice } = await svc.from("api_idempotency").update({ odpoved }).eq("token_id", zaznam.id).eq("klic", klic);
      if (chybaKlice) console.error("[api-invoices] idempotenční klíč se neuložil:", chybaKlice.message);
      return json(odpoved, 201);
      } finally {
        if (!vystaveno && !nejisto) {
          const { error: chybaUvolneni } = await svc.from("api_idempotency").delete().eq("token_id", zaznam.id).eq("klic", klic);
          if (chybaUvolneni) console.error("[api-invoices] idempotenční klíč se neuvolnil:", chybaUvolneni.message);
        }
      }
    }

    // ── POST /v1/invoices/status – změna stavu ────────────────────────────
    if (cesta === "/status") {
      const telo = await req.json().catch(() => null);
      const { zmena, chyby } = overZmenuStavu(telo);
      if (!zmena) return json({ error: "Požadavek neprošel kontrolou", errors: chyby }, 400);
      const { data: v, error } = await svc.rpc("api_zmen_stav_faktury", {
        p_service_id: sid, p_token_id: zaznam.id, p_ref: zmena.ref, p_akce: zmena.action,
        p_paid_at: zmena.paid_at, p_payment_method: zmena.payment_method,
      });
      // 23514: pravidlo dokladu v databázi (např. faktura s dobropisem nejde stornovat).
      if (error?.code === "23514") return json({ error: error.message, code: "stav" }, 409);
      if (error) throw new Error(error.message);
      const r = v as { id?: string; vysledek?: string; chyba?: string; zprava?: string };
      if (r.chyba) return json({ error: r.zprava, code: r.chyba }, r.chyba === "nenalezeno" ? 404 : r.chyba === "validace" ? 422 : 409);
      const f = await nactiFakturu(svc, sid, { id: r.id });
      return json({ result: r.vysledek, invoice: await detail(svc, sid, f!, nast.platceDph) });
    }

    // ── GET – detail, PDF, HTML ───────────────────────────────────────────
    const parametry = Object.fromEntries(url.searchParams.entries());
    const maAdresu = ["id", "number", "external_id"].some((k) => url.searchParams.has(k));
    if (cesta === "/pdf" || cesta === "/html" || maAdresu) {
      const chyby: string[] = [];
      const ref = adresaFaktury(parametry, chyby);
      if (!ref) return json({ error: chyby.join("; ") }, 400);
      const f = await nactiFakturu(svc, sid, ref);
      if (!f) return json({ error: "Faktura neexistuje" }, 404);

      if (cesta === "") return json({ invoice: await detail(svc, sid, f, nast.platceDph) });

      const kind = (["invoice", "proforma", "credit_note"].includes(f.kind ?? "") ? f.kind : "invoice") as DruhFaktury;
      const nazev = nazevPdf(kind, f.number);

      if (cesta === "/html") {
        const { html } = await htmlFaktury(svc, sid, f, nast, true);
        return new Response(html, {
          headers: {
            ...cors,
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            // Worker podle téhle hlavičky vrátí text/html (Supabase HTML z funkcí přepisuje na text/plain).
            "X-Jobi-Html": "1",
            // Vlastní izolovaný původ: dokument se nedostane k ničemu na api.appjobi.com.
            "Content-Security-Policy": "sandbox allow-scripts allow-modals; default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }

      // PDF: uložené, dokud se nezmění faktura ani šablona.
      const { data: ds } = await svc.from("service_document_settings").select("version").eq("service_id", sid).maybeSingle();
      const otiskPdf = (await sha(`${f.updated_at ?? f.created_at}|${(ds as { version?: number } | null)?.version ?? 0}|${nast.platceDph}|${VERZE_PDF}`)).slice(0, 16);
      const cestaPdf = `${sid}/${f.id}-${otiskPdf}.pdf`;
      const hlavickyPdf = { ...cors, "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${nazev}"`, "Cache-Control": "no-store" };
      const { data: ulozene } = await svc.storage.from(BUCKET).download(cestaPdf);
      if (ulozene) return new Response(ulozene, { headers: { ...hlavickyPdf, "X-Jobi-Pdf": "stored" } });

      // Nové PDF platí čas prohlížeče v Cloudflare (sdílený s tiskem v aplikaci).
      const { data: zaMinutu } = await svc.rpc("zapocitej_udalost", { p_kanal: "api-invoices-pdf", p_klic: sid });
      const { data: zaDen } = await svc.rpc("pocet_udalosti", { p_kanal: "api-invoices-pdf", p_klic: sid, p_minut: 1440 });
      if ((typeof zaMinutu === "number" && zaMinutu > LIMIT_PDF_ZA_MINUTU) || (typeof zaDen === "number" && zaDen > LIMIT_PDF_ZA_DEN)) {
        return json({ error: `Překročen limit nových PDF (${LIMIT_PDF_ZA_MINUTU}/min, ${LIMIT_PDF_ZA_DEN}/den na servis). Uložená PDF se stahují bez omezení; pro tisk použijte /v1/invoices/html.` }, 429, { "Retry-After": "60" });
      }
      const { html } = await htmlFaktury(svc, sid, f, nast, false);
      const v = await pdfZHtml(html, { cekatNaDorovnani: true });
      if (!v.ok) {
        console.error("[api-invoices] PDF:", v.chyba);
        return json({ error: v.status === 503 ? "PDF na serveru teď není k dispozici – použijte /v1/invoices/html a vytiskněte z prohlížeče." : "PDF se nepodařilo vytvořit, zkuste to znovu.", code: v.status === 503 ? "not_configured" : "pdf_failed" }, v.status === 503 ? 503 : 502);
      }
      const { error: chybaUlozeni } = await svc.storage.from(BUCKET).upload(cestaPdf, v.pdf, { contentType: "application/pdf", upsert: true });
      if (chybaUlozeni) console.error("[api-invoices] uložení PDF:", chybaUlozeni.message);
      else {
        // Starší verze PDF téže faktury pryč.
        const { data: stare } = await svc.storage.from(BUCKET).list(sid, { search: `${f.id}-` });
        const smazat = ((stare ?? []) as { name: string }[]).map((o) => `${sid}/${o.name}`).filter((p) => p !== cestaPdf);
        if (smazat.length) await svc.storage.from(BUCKET).remove(smazat);
      }
      return new Response(v.pdf, { headers: { ...hlavickyPdf, "X-Jobi-Pdf": "generated" } });
    }

    // ── GET /v1/invoices – seznam ─────────────────────────────────────────
    const { filtr, chyby } = overFiltr(url.searchParams);
    if (!filtr) return json({ error: chyby.join("; ") }, 400);
    let q = svc.from("invoices").select(SLOUPCE_FAKTURY).eq("service_id", sid).is("deleted_at", null);
    if (filtr.status) q = q.eq("status", filtr.status);
    if (filtr.kind) q = filtr.kind === "invoice" ? q.or("kind.is.null,kind.eq.invoice") : q.eq("kind", filtr.kind);
    if (filtr.from) q = q.gte("issue_date", filtr.from);
    if (filtr.to) q = q.lte("issue_date", filtr.to);
    if (filtr.updated_since) q = q.gte("updated_at", filtr.updated_since);
    // Stránkování podle (updated_at, id) – stabilní i při souběžných změnách.
    if (filtr.cursor) q = q.or(`updated_at.lt.${filtr.cursor.at},and(updated_at.eq.${filtr.cursor.at},id.lt.${filtr.cursor.id})`);
    const { data, error } = await q.order("updated_at", { ascending: false }).order("id", { ascending: false }).limit(filtr.limit + 1);
    if (error) throw new Error(error.message);
    const radky = (data ?? []) as unknown as RadekFaktury[];
    const dalsi = radky.length > filtr.limit ? radky[filtr.limit - 1] : null;
    const stranka = radky.slice(0, filtr.limit);
    return json({
      invoices: stranka.map((f) => fakturaProApi(f, null, { platceDph: nast.platceDph })),
      next_cursor: dalsi ? kodujKurzor(dalsi.updated_at ?? dalsi.created_at, dalsi.id) : null,
    });
  } catch (e) {
    console.error("[api-invoices]", e instanceof Error ? e.message : e);
    return json({ error: "Interní chyba – zkuste to znovu" }, 500);
  }
});
