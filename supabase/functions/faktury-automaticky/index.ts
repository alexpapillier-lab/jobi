/**
 * Edge Function: faktury-automaticky
 *
 * Automatická faktura při změně stavu zakázky a měsíční koncepty souhrnných
 * faktur (migrace 20270122100000_automaticka_faktura.sql).
 *
 * O tom, ŽE faktura vznikne, rozhoduje databáze: trigger na tickets zařadí
 * zakázku do fronty faktury_auto_zakazky a SQL funkce faktura_auto_vytvor
 * pod zámkem zakázky zkontroluje pravidla (storno, reklamace, 0 Kč, souhrnný
 * zákazník, zakázka už s fakturou) a fakturu zapíše v jedné transakci.
 * Tahle funkce jen SLOŽÍ položky a hlavičku sdíleným kódem aplikace
 * (_shared/fakturyAutomaticky.ts → fakturaZeZakazky.ts, invoiceMath.ts),
 * aby automatická faktura vypadala stejně jako ruční „Vystavit fakturu“.
 *
 * Vstupy (POST JSON):
 *   1) { mode: "fronta", secret }        – pg_cron každou minutu (faktury_auto_tick),
 *                                          jen když ve frontě něco čeká.
 *   2) { mode: "souhrny-vse", secret }   – pg_cron 1. den v měsíci: koncepty
 *                                          souhrnných faktur za minulý měsíc.
 *   3) { ticket_id, znovu? }  + JWT      – aplikace hned po změně stavu (ať se
 *                                          nečeká na cron), „Zkusit znovu“ u chyby.
 *   4) { mode: "souhrny", service_id } + JWT majitele/správce – tlačítko
 *                                          „Připravit souhrnné faktury“ ve Fakturách.
 *
 * Faktura sama nic neeviduje ani neodesílá (EET eviduje platbu v pokladně);
 * existující platby zakázky jen propojí SQL funkce faktura_auto_propoj_platby.
 *
 * Nasazuje se s --no-verify-jwt (plánované volání JWT nemá); uživatelské
 * volání si JWT ověřuje samo.
 */
import { splatnostDni } from "../_shared/splatnost.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";
import { mfaChybi, odpovedMfa, zamceniServisu } from "../_shared/pristup.ts";
import { zapisChybu } from "../_shared/chyby.ts";
import { jeStornoStav } from "../_shared/stornoStav.ts";
import type { FirmaProDoklad } from "../_shared/fakturaDokument.ts";
import type { RadekFirmy, RadekPobocky } from "../_shared/fakturyApi.ts";
import { mesicVPraze, minulyMesicVPraze } from "../_shared/fakturaZeZakazky.ts";
import {
  dphServisu,
  jmenoTechnikaS,
  slozFakturuZakazky,
  slozSouhrnyZakaznika,
  SLOUPCE_ZAKAZKY_FAKTURY,
  SLOUPCE_ZAKAZNIKA,
  type KartaZakaznika,
  type KontextFaktury,
  type ZakazkaProFakturu,
} from "../_shared/fakturyAutomaticky.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (telo: unknown, status = 200) =>
  new Response(JSON.stringify(telo), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

// deno-lint-ignore no-explicit-any
type Svc = SupabaseClient<any, any, any>;

const JE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POBOCKA_SLOUPCE = "address_street, address_city, address_zip, phone, email, company_name, ico, dic, bank_account, iban";
/** Řádků na jeden dotaz – strop rozhraní databáze (max_rows) je 1 000. */
const STRANKA = 1000;
const FIRMA_SLOUPCE = "nazev, kod, ico, dic, adresa_ulice, adresa_mesto, adresa_psc, email, telefon, bank_account, iban, swift, zapis_rejstrik, platce_dph";
/** Kolik řádků fronty na jedno plánované volání (všechny servisy dohromady). */
const MAX_FRONTA = 40;

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function tajemstviSedi(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// ── Kontext servisu (DPH, firma, pobočky, firmy) ─────────────────────────────

type KontextServisu = {
  dph: ReturnType<typeof dphServisu>;
  firmaServisu: FirmaProDoklad;
  pobocky: Map<string, RadekPobocky>;
  vychoziPobocka: { id: string | null; radek: RadekPobocky | null };
  firmy: Map<string, RadekFirmy>;
  jmenoTechnika: ReturnType<typeof jmenoTechnikaS>;
  splatnostDni: number;
};

let rootOwner: string | null | undefined;
async function nactiRootOwnera(svc: Svc): Promise<string | null> {
  if (rootOwner !== undefined) return rootOwner;
  const env = Deno.env.get("ROOT_OWNER_ID")?.trim();
  if (env) return (rootOwner = env);
  const { data } = await svc.rpc("root_owner_id");
  return (rootOwner = typeof data === "string" ? data : null);
}

async function nactiKontext(svc: Svc, sid: string): Promise<KontextServisu> {
  const [servis, nastaveni, pobocky, firmy, root] = await Promise.all([
    svc.from("services").select("vat_payer, default_vat_rate, prices_include_vat").eq("id", sid).maybeSingle(),
    svc.from("service_settings").select("config").eq("service_id", sid).maybeSingle(),
    svc.from("branches").select(`id, is_default, ${POBOCKA_SLOUPCE}`).eq("service_id", sid),
    svc.from("firmy").select(`id, ${FIRMA_SLOUPCE}`).eq("service_id", sid),
    nactiRootOwnera(svc),
  ]);
  for (const r of [servis, nastaveni, pobocky, firmy]) if (r.error) throw new Error(r.error.message);
  const config = ((nastaveni.data as { config?: Record<string, unknown> } | null)?.config ?? {}) as Record<string, unknown>;
  const mapaPobocek = new Map<string, RadekPobocky>();
  let vychozi: { id: string | null; radek: RadekPobocky | null } = { id: null, radek: null };
  for (const p of (pobocky.data ?? []) as Array<RadekPobocky & { id: string; is_default?: boolean }>) {
    mapaPobocek.set(p.id, p);
    if (p.is_default) vychozi = { id: p.id, radek: p };
  }
  const mapaFirem = new Map<string, RadekFirmy>();
  for (const f of (firmy.data ?? []) as Array<RadekFirmy & { id: string }>) mapaFirem.set(f.id, f);
  return {
    dph: dphServisu(servis.data as Parameters<typeof dphServisu>[0]),
    firmaServisu: (config.companyData ?? {}) as FirmaProDoklad,
    pobocky: mapaPobocek,
    vychoziPobocka: vychozi,
    firmy: mapaFirem,
    jmenoTechnika: jmenoTechnikaS(root),
    splatnostDni: splatnostDni(config),
  };
}

function kontextFaktury(k: KontextServisu, branchId: string | null, firmaId: string | null): KontextFaktury {
  const firma = firmaId ? k.firmy.get(firmaId) ?? null : null;
  return {
    // Firma neplátce má sazbu 0 i v servisu plátce (platceDokladu).
    dph: firma?.platce_dph === false ? { ...k.dph, sazba: 0 } : k.dph,
    firmaServisu: k.firmaServisu,
    pobocka: (branchId && k.pobocky.get(branchId)) || k.vychoziPobocka.radek,
    firma,
    jmenoTechnika: k.jmenoTechnika,
    splatnostDni: k.splatnostDni,
  };
}

// ── Zakázka z fronty ─────────────────────────────────────────────────────────

type RadekFronty = { ticket_id: string; service_id: string };

async function zpracujZakazku(svc: Svc, radek: RadekFronty, kontexty: Map<string, KontextServisu>): Promise<void> {
  const vysledek = (stav: string, duvod: string, zprava: string) =>
    svc.rpc("faktura_auto_vysledek", { p_ticket_id: radek.ticket_id, p_stav: stav, p_duvod: duvod, p_zprava: zprava });
  try {
    const zamceni = await zamceniServisu(svc, radek.service_id);
    if (zamceni.zamceno && zamceni.chyba) throw new Error(zamceni.duvod);
    if (zamceni.zamceno) {
      await vysledek("preskoceno", "zamceno", `Servis je jen pro čtení – ${zamceni.duvod}`);
      return;
    }
    const { data: z, error: chZ } = await svc.from("tickets").select(SLOUPCE_ZAKAZKY_FAKTURY).eq("id", radek.ticket_id).maybeSingle();
    if (chZ) throw new Error(chZ.message);
    if (!z) {
      await vysledek("preskoceno", "smazana", "Zakázka neexistuje.");
      return;
    }
    const zakazka = z as unknown as ZakazkaProFakturu;
    let karta: KartaZakaznika | null = null;
    if (zakazka.customer_id) {
      const { data, error } = await svc.from("customers").select(SLOUPCE_ZAKAZNIKA).eq("id", zakazka.customer_id).eq("service_id", radek.service_id).maybeSingle();
      if (error) throw new Error(error.message);
      karta = (data as KartaZakaznika | null) ?? null;
    }
    let k = kontexty.get(radek.service_id);
    if (!k) {
      k = await nactiKontext(svc, radek.service_id);
      kontexty.set(radek.service_id, k);
    }
    const slozena = slozFakturuZakazky(zakazka, karta, kontextFaktury(k, zakazka.branch_id, zakazka.firma_id ?? null));
    const { error } = await svc.rpc("faktura_auto_vytvor", {
      p_ticket_id: radek.ticket_id,
      p_faktura: slozena.faktura,
      p_polozky: slozena.polozky,
    });
    if (error) throw new Error(error.message);
  } catch (e) {
    console.error("[faktury-automaticky] zakázka", radek.ticket_id, errMsg(e));
    await zapisChybu(svc, "faktury-automaticky", "zakazka", "Automatickou fakturu se nepodařilo vytvořit.", { serviceId: radek.service_id, detail: { kod: e instanceof Error ? e.name : "chyba" } });
    // Chyba se neopakuje potichu dokola: uživatel ji uvidí u zakázky a ve Fakturách
    // a může zkusit znovu (tlačítko → { ticket_id, znovu: true }).
    await vysledek("chyba", "chyba", `Fakturu se nepodařilo vytvořit: ${errMsg(e).slice(0, 300)}`);
  }
}

async function zpracujFrontu(svc: Svc, ticketId: string | null): Promise<number> {
  const { data, error } = await svc.rpc("faktura_auto_vezmi", { p_limit: ticketId ? 1 : MAX_FRONTA, p_ticket_id: ticketId });
  if (error) throw new Error(error.message);
  const radky = (data ?? []) as RadekFronty[];
  const kontexty = new Map<string, KontextServisu>();
  for (const r of radky) await zpracujZakazku(svc, r, kontexty);
  return radky.length;
}

// ── Souhrnné faktury za měsíc ────────────────────────────────────────────────

type VysledekSouhrnu = { customer_id: string; firma_id: string | null; stav: string; cislo?: string | null; invoice_id?: string | null; zprava?: string | null; pocet: number };

async function souhrnyServisu(svc: Svc, sid: string, rok: number, mesic: number): Promise<{ mesic: string; vysledky: VysledekSouhrnu[]; preskoceno?: string }> {
  const m = mesicVPraze(rok, mesic);
  const { data: modul } = await svc.rpc("has_entitlement", { p_service_id: sid, p_module: "invoices" });
  if (modul !== true) return { mesic: m.klic, vysledky: [], preskoceno: "Servis nemá zapnutou Fakturaci." };
  const zamceni = await zamceniServisu(svc, sid);
  if (zamceni.zamceno) return { mesic: m.klic, vysledky: [], preskoceno: zamceni.duvod };

  const zakaznici: KartaZakaznika[] = [];
  for (let od0 = 0; ; od0 += STRANKA) {
    const { data: karty, error: chK } = await svc.from("customers").select(SLOUPCE_ZAKAZNIKA).eq("service_id", sid).eq("souhrnna_faktura_mesicne", true).order("id").range(od0, od0 + STRANKA - 1);
    if (chK) throw new Error(chK.message);
    zakaznici.push(...((karty ?? []) as unknown as KartaZakaznika[]));
    if ((karty ?? []).length < STRANKA) break;
  }
  if (zakaznici.length === 0) return { mesic: m.klic, vysledky: [] };

  const [stavy, k] = await Promise.all([
    svc.from("service_statuses").select("key, label, is_final").eq("service_id", sid),
    nactiKontext(svc, sid),
  ]);
  if (stavy.error) throw new Error(stavy.error.message);
  const mapaStavu = new Map(((stavy.data ?? []) as Array<{ key: string; label: string | null; is_final: boolean }>).map((s) => [s.key, s]));
  const jeKoncovy = (s: string) => !!mapaStavu.get(s)?.is_final;
  const jeStorno = (s: string) => jeStornoStav(s, mapaStavu.get(s)?.label ?? null);

  // Zakázky souhrnných zákazníků (karta nebo IČO) změněné od začátku měsíce.
  const ids = zakaznici.map((c) => c.id);
  const ica = [...new Set(zakaznici.map((c) => (c.ico ?? "").replace(/\s+/g, "")).filter(Boolean))];
  const od = m.obdobi.start.toISOString();
  const zakazky: ZakazkaProFakturu[] = [];
  const maZakazku = new Set<string>();
  /* Zakázky podle IČO hledá databáze bez mezer (zakazky_ids_podle_ico): IČO
     zapsané u zakázky jako „123 45 678“ přesné porovnání textu minulo
     a zakázka ze souhrnu tiše vypadla. */
  let idsPodleIco: string[] = [];
  if (ica.length > 0) {
    const { data, error } = await svc.rpc("zakazky_ids_podle_ico", { p_service_id: sid, p_ica: ica, p_od: od });
    if (error) throw new Error(error.message);
    idsPodleIco = ((data ?? []) as Array<string | { id: string }>).map((r) => (typeof r === "string" ? r : r.id));
  }
  for (const [pole, hodnoty] of [["customer_id", ids], ["id", idsPodleIco]] as const) {
    for (let i = 0; i < hodnoty.length; i += 100) {
      /* Po stránkách: rozhraní databáze vrací nejvýš 1 000 řádků na dotaz,
         ať je limit v dotazu jakýkoli. Bez stránkování zbytek chyběl. */
      for (let od0 = 0; ; od0 += STRANKA) {
        const { data, error } = await svc.from("tickets").select(SLOUPCE_ZAKAZKY_FAKTURY)
          .eq("service_id", sid).is("deleted_at", null).eq("ukazka", false)
          .in(pole, hodnoty.slice(i, i + 100))
          .or(`completed_at.gte.${od},updated_at.gte.${od}`)
          .order("id").range(od0, od0 + STRANKA - 1);
        if (error) throw new Error(error.message);
        const radky = (data ?? []) as unknown as ZakazkaProFakturu[];
        for (const z of radky) if (!maZakazku.has(z.id)) { maZakazku.add(z.id); zakazky.push(z); }
        if (radky.length < STRANKA) break;
      }
    }
  }

  // Zakázky už na nestornované faktuře – stejně jako dialog souhrnné faktury.
  const vyfakturovano = new Map<string, string>();
  const ticketIds = zakazky.map((z) => z.id);
  for (let i = 0; i < ticketIds.length; i += 200) {
    const { data, error } = await svc.from("invoice_tickets").select("ticket_id, invoices(number)").eq("aktivni", true).in("ticket_id", ticketIds.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as Array<{ ticket_id: string; invoices?: { number?: string | null } | Array<{ number?: string | null }> | null }>) {
      const f = Array.isArray(r.invoices) ? r.invoices[0] : r.invoices;
      vyfakturovano.set(r.ticket_id, (f?.number ?? "").trim() || "koncept");
    }
  }

  const vysledky: VysledekSouhrnu[] = [];
  for (const karta of zakaznici) {
    const souhrny = slozSouhrnyZakaznika(zakazky, karta, {
      obdobi: m.obdobi,
      popisObdobi: m.popis,
      jeKoncovy,
      jeStorno,
      vyfakturovano,
      kontext: (firmaId) => kontextFaktury(k, k.vychoziPobocka.id, firmaId),
    });
    for (const s of souhrny) {
      const { data, error } = await svc.rpc("faktura_auto_souhrn_vytvor", {
        p_service_id: sid,
        p_customer_id: karta.id,
        p_firma_id: s.firmaId,
        p_mesic: m.klic,
        p_faktura: { ...s.slozena.faktura, branch_id: k.vychoziPobocka.id },
        p_polozky: s.slozena.polozky,
        p_vazby: s.vazby,
      });
      const v = (data ?? {}) as { stav?: string; cislo?: string; invoice_id?: string; zprava?: string };
      if (error) {
        await zapisChybu(svc, "faktury-automaticky", "souhrn", "Souhrnnou fakturu se nepodařilo připravit.", { serviceId: sid, detail: { kod: error.code ?? "rpc" } });
      }
      vysledky.push({
        customer_id: karta.id, firma_id: s.firmaId, pocet: s.vazby.length,
        stav: error ? "chyba" : v.stav ?? "chyba", cislo: v.cislo ?? null, invoice_id: v.invoice_id ?? null,
        zprava: error ? error.message : v.zprava ?? null,
      });
      // Zakázky z hotové faktury už nejsou kandidáti pro další firmu/kartu se stejným IČO.
      if (!error && (v.stav === "hotovo" || v.stav === "existuje")) for (const vz of s.vazby) vyfakturovano.set(vz.ticket_id, v.cislo ?? "koncept");
    }
  }
  return { mesic: m.klic, vysledky };
}

// ── Vstupy ───────────────────────────────────────────────────────────────────

async function overTajemstvi(svc: Svc, body: Record<string, unknown>): Promise<Response | null> {
  const secret = typeof body.secret === "string" ? body.secret : "";
  const { data: expected, error } = await svc.rpc("automations_cron_secret");
  if (error || typeof expected !== "string" || !expected) return json({ error: "Plánovač není nastaven" }, 503);
  if (!secret || !tajemstviSedi(secret, expected)) return json({ error: "Forbidden" }, 403);
  return null;
}

async function uzivatel(req: Request): Promise<{ klient: Svc; userId: string } | Response> {
  const hlavicka = req.headers.get("Authorization") ?? "";
  if (!hlavicka.startsWith("Bearer ")) return json({ error: "Chybí přihlášení" }, 401);
  const token = hlavicka.replace(/^Bearer\s+/i, "").trim();
  const klient = createClient(Deno.env.get("SUPABASE_URL")!, verejnyKlic()!, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  }) as Svc;
  const { data, error } = await klient.auth.getUser();
  if (error || !data?.user) return json({ error: "Neplatné přihlášení" }, 401);
  if (mfaChybi(req, data.user)) return odpovedMfa(cors);
  return { klient, userId: data.user.id };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const svc = createClient(Deno.env.get("SUPABASE_URL")!, tajnyKlic()!, { auth: { persistSession: false } }) as Svc;
  try {
    const body = ((await req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;

    if (body.mode === "fronta") {
      const odmitnuti = await overTajemstvi(svc, body);
      if (odmitnuti) return odmitnuti;
      return json({ ok: true, zpracovano: await zpracujFrontu(svc, null) });
    }

    if (body.mode === "souhrny-vse") {
      const odmitnuti = await overTajemstvi(svc, body);
      if (odmitnuti) return odmitnuti;
      const servisySet = new Set<string>();
      for (let od0 = 0; ; od0 += STRANKA) {
        const { data, error } = await svc.from("customers").select("service_id").eq("souhrnna_faktura_mesicne", true).order("id").range(od0, od0 + STRANKA - 1);
        if (error) throw new Error(error.message);
        for (const r of (data ?? []) as Array<{ service_id: string }>) servisySet.add(r.service_id);
        if ((data ?? []).length < STRANKA) break;
      }
      const servisy = [...servisySet];
      const { rok, mesic } = minulyMesicVPraze();
      let pripraveno = 0;
      for (const sid of servisy) {
        try {
          const r = await souhrnyServisu(svc, sid, rok, mesic);
          pripraveno += r.vysledky.filter((v) => v.stav === "hotovo").length;
        } catch (e) {
          console.error("[faktury-automaticky] souhrny servisu", sid, errMsg(e));
          await zapisChybu(svc, "faktury-automaticky", "souhrny", "Souhrnné faktury servisu se nepodařilo připravit.");
        }
      }
      return json({ ok: true, servisu: servisy.length, pripraveno });
    }

    const u = await uzivatel(req);
    if (u instanceof Response) return u;

    if (body.mode === "souhrny") {
      const sid = typeof body.service_id === "string" ? body.service_id : "";
      if (!JE_UUID.test(sid)) return json({ error: "Chybí service_id" }, 400);
      const { data: smi, error } = await u.klient.rpc("is_owner_or_admin", { _service_id: sid });
      if (error || smi !== true) return json({ error: "Souhrnné faktury připravuje majitel nebo správce servisu." }, 403);
      const { rok, mesic } = minulyMesicVPraze();
      return json({ ok: true, ...(await souhrnyServisu(svc, sid, rok, mesic)) });
    }

    const ticketId = typeof body.ticket_id === "string" ? body.ticket_id : "";
    if (!JE_UUID.test(ticketId)) return json({ error: "Chybí ticket_id" }, 400);
    // Pod RLS uživatele: zakázku vidí jen člen servisu (a jen ze svých poboček).
    const { data: viditelna, error: chV } = await u.klient.from("tickets").select("id, service_id").eq("id", ticketId).maybeSingle();
    if (chV || !viditelna) return json({ error: "Zakázka nenalezena" }, 404);
    const sid = (viditelna as { service_id: string }).service_id;

    if (body.znovu === true) {
      const { data: modul } = await svc.rpc("has_entitlement", { p_service_id: sid, p_module: "invoices" });
      if (modul !== true) return json({ error: "Servis nemá zapnutou Fakturaci." }, 403);
      // Zpět do fronty jen přeskočené nebo chybné; hotové nikdy.
      const { error } = await svc.from("faktury_auto_zakazky")
        .update({ stav: "ceka", pokusu: 0, duvod: null, zprava: null, zamceno_at: null, updated_at: new Date().toISOString() })
        .eq("ticket_id", ticketId).eq("service_id", sid).in("stav", ["chyba", "preskoceno"]);
      if (error) throw new Error(error.message);
    }

    await zpracujFrontu(svc, ticketId);
    const { data: stav } = await svc.from("faktury_auto_zakazky")
      .select("stav, duvod, zprava, invoice_id, cislo").eq("ticket_id", ticketId).eq("service_id", sid).maybeSingle();
    return json({ ok: true, vysledek: stav ?? null });
  } catch (e) {
    console.error("[faktury-automaticky]", errMsg(e));
    await zapisChybu(svc, "faktury-automaticky", "vyjimka", "Neočekávaná chyba automatické faktury.", { detail: { kod: e instanceof Error ? e.name : "chyba" } });
    return json({ error: "Interní chyba", detail: errMsg(e) }, 500);
  }
});
