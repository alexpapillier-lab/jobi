/**
 * Edge Function: service-create
 *
 * Založení vlastního servisu po registraci. Do teď mohl servis vytvořit jen
 * majitel aplikace (invite_create v režimu „stock“), takže se nový zákazník
 * po registraci díval na prázdnou aplikaci a čekal, až mu servis někdo
 * založí. Tahle funkce to umožní jemu samotnému – stane se jeho majitelem.
 *
 * POST { name, obory? } → { service_id, sablona }
 *
 * `obory` (E1, docs/ONBOARDING_A_OBOROVE_SABLONY.md): vybrané obory servisu.
 * Šablona přednastaví stavy, typy zařízení a pole, typy úkonů, kontroly a
 * seznamy při příjmu. Když se šablona nepovede, servis se i tak založí
 * (výchozí stavy pak doplní statuses-init-defaults jako dosud) – zakládání
 * se kvůli přednastavení nikdy neruší.
 *
 * Omezení: jeden uživatel si založí nejvýš MAX_SERVICES servisů. Není to
 * bezpečnostní hranice, jen zábrana proti tomu, aby jeden účet nadělal
 * stovky prázdných servisů.
 *
 * Frekvence: nejvýš jeden servis za 10 minut na uživatele
 * (_shared/limitUzivatele.ts). Spolu se service-delete-own by jinak šlo
 * zakládat a mazat servisy ve smyčce. Nad limitem 429 s českou hláškou.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { naplanujZmeny, normalizujVyberOboru } from "../_shared/obory.ts";
import { normalizujIco } from "../_shared/ares.ts";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";
import { zapocitejLimity, LIMITY_ZALOZENI_SERVISU } from "../_shared/limitUzivatele.ts";
import { mfaChybi, odpovedMfa } from "../_shared/pristup.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MAX_SERVICES = 3;

/** Zkušební období nového servisu. */
const TRIAL_DAYS = 30;
/**
 * Co je ve zkušebním období zapnuté. `access` = smí se v aplikaci pracovat;
 * po vypršení si servis musí vybrat plán, nic nezůstává zdarma napořád.
 * SMS ne – posílají se za peníze a chtějí přidělené číslo.
 */
// Stejně jako jobi_zkusebni_moduly(): vše kromě SMS a souhrnných statistik.
const TRIAL_MODULES = [
  "access", "invoices", "accounting", "branches", "api_catalog", "api_inventory",
  "web_formulare", "web_cenik", "rezervace_ceny", "tym", "vice_ico", "pdf_reporty",
];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("authorization") ?? req.headers.get("Authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ error: "Chybí přihlášení." }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = verejnyKlic()!;
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    });
    const { data: userRes, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userRes?.user) return json({ error: "Neplatné přihlášení.", detail: userErr?.message }, 401);
    if (mfaChybi(req, userRes?.user)) return odpovedMfa(corsHeaders);
    const userId = userRes.user.id;

    const body = await req.json().catch(() => ({}));
    const nazev = typeof body?.name === "string" ? body.name.trim() : "";
    if (!nazev) return json({ error: "Zadejte název servisu." }, 400);
    if (nazev.length > 80) return json({ error: "Název servisu je příliš dlouhý." }, 400);
    // Starší klient obory neposílá – pak se chová jako dřív (bez šablony).
    const obory = normalizujVyberOboru(body?.obory);
    // Nepovinné údaje firmy (z ARES nebo ručně, E4). Neplatné IČO se zahodí, zakládání to nezastaví.
    const f = body?.firma && typeof body.firma === "object" ? body.firma as Record<string, unknown> : {};
    const kratce = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
    const ico = normalizujIco(kratce(f.ico, 12));
    const firma: Record<string, string> = ico
      ? Object.fromEntries(Object.entries({
          ico,
          dic: kratce(f.dic, 14),
          addressStreet: kratce(f.addressStreet, 120),
          addressCity: kratce(f.addressCity, 80),
          addressZip: kratce(f.addressZip, 10),
        }).filter(([, v]) => v))
      : {};

    const svc = createClient(supabaseUrl, tajnyKlic()!);

    const { count, error: countErr } = await svc
      .from("service_memberships")
      .select("service_id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("role", "owner");
    if (countErr) return json({ error: `Nepodařilo se ověřit stávající servisy: ${countErr.message}` }, 500);
    if ((count ?? 0) >= MAX_SERVICES) {
      const kolik = count ?? 0;
      const slovo = kolik === 1 ? "servis" : kolik < 5 ? "servisy" : "servisů";
      return json({ error: `Máte už ${kolik} ${slovo}. Další vám na požádání založíme.` }, 403);
    }

    // Až po všech kontrolách, které servis odmítnou z jiného důvodu –
    // odmítnuté zakládání nemá uživateli zablokovat dalších 10 minut.
    const limit = await zapocitejLimity(svc, userId, "service-create", LIMITY_ZALOZENI_SERVISU);
    if (!limit.ok) {
      return new Response(JSON.stringify({ error: limit.error }), {
        status: limit.status,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
          ...(limit.retryAfter ? { "Retry-After": String(limit.retryAfter) } : {}),
        },
      });
    }

    const { data: novy, error: serviceErr } = await svc
      .from("services")
      .insert({ name: nazev })
      .select("id")
      .single();
    if (serviceErr || !novy) return json({ error: `Servis se nepodařilo založit: ${serviceErr?.message ?? "neznámá chyba"}` }, 500);

    const { error: membershipErr } = await svc
      .from("service_memberships")
      .upsert({ service_id: novy.id, user_id: userId, role: "owner" }, { onConflict: "service_id,user_id" });
    if (membershipErr) {
      // Servis bez majitele by nikdo neviděl ani nesmazal – radši uklidit.
      await svc.from("services").delete().eq("id", novy.id);
      return json({ error: `Přiřazení majitele selhalo: ${membershipErr.message}` }, 500);
    }

    // Zkušební období: celá aplikace na 30 dní, pak si servis vybere plán.
    const konecZkusebni = new Date(Date.now() + TRIAL_DAYS * 86_400_000).toISOString();
    const { error: narokyErr } = await svc
      .from("service_entitlements")
      .insert(TRIAL_MODULES.map((module) => ({
        service_id: novy.id,
        module,
        active: true,
        valid_until: konecZkusebni,
        note: `Zkušební období ${TRIAL_DAYS} dní`,
        zdroj: "zkusebni",
      })));
    if (narokyErr) {
      // Servis bez nároků je servis, do kterého se nedá vstoupit – majitel by
      // byl hned po registraci zamčený a ještě by mu ten servis počítal do
      // limitu. Radši uklidit a nechat ho zkusit to znovu.
      await svc.from("services").delete().eq("id", novy.id);
      return json({ error: `Zkušební období se nepodařilo zapnout: ${narokyErr.message}` }, 500);
    }

    // Konec zkušebního období zvlášť: přepočet nároků z faktur podle něj
    // pozná, že objednávka ve zkušební době nemá zkušební moduly zkrátit.
    const { error: zkusErr } = await svc.from("services").update({ zkusebni_do: konecZkusebni }).eq("id", novy.id);
    if (zkusErr) console.error("[service-create] zkusebni_do:", zkusErr.message);

    // Název servisu rovnou i do firemních údajů, ať se objeví na dokumentech
    // dřív, než je majitel doplní celé. Tohle si majitel doplní i sám, takže
    // se kvůli tomu zakládání neruší – jen ať je chyba vidět v logu.
    let config: Record<string, unknown> = { companyData: { name: nazev, ...firma } };
    let sablona: { obory: string[]; stavy: number; ok: boolean } = { obory, stavy: 0, ok: true };
    try {
      const plan = naplanujZmeny({ klicoveStavu: [], config }, obory);
      config = { ...config, ...plan.config };
      if (plan.noveStavy.length > 0) {
        // Stavy oboru místo výchozích; statuses-init-defaults pak nic nepřidá.
        const { error: stavyErr } = await svc.from("service_statuses").upsert(
          plan.noveStavy.map((s) => ({
            service_id: novy.id, key: s.key, label: s.label, bg: s.bg, fg: s.fg, is_final: s.isFinal, order_index: s.orderIndex,
          })),
          { onConflict: "service_id,key", ignoreDuplicates: true },
        );
        if (stavyErr) {
          console.error("[service-create] stavy oboru:", stavyErr.message);
          sablona = { ...sablona, ok: false };
        } else sablona = { ...sablona, stavy: plan.noveStavy.length };
      }
    } catch (e) {
      console.error("[service-create] šablona oboru:", e instanceof Error ? e.message : String(e));
      config = { companyData: { name: nazev, ...firma } };
      sablona = { ...sablona, ok: false };
    }

    const { error: nastaveniErr } = await svc
      .from("service_settings")
      .upsert({ service_id: novy.id, config }, { onConflict: "service_id" });
    if (nastaveniErr) {
      console.error("[service-create] nastavení se nezaložilo:", nastaveniErr.message);
      sablona = { ...sablona, ok: false };
    }

    return json({ ok: true, service_id: novy.id, trial_ends_at: konecZkusebni, sablona });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
