/**
 * Edge Function: entitlements-manage
 *
 * Správa nároků servisů na placené moduly. Volat smí majitel aplikace
 * (root owner) a pozvaní lidé z Jobi adminu s pravomocí „trzby“ (čtení)
 * nebo „tarify“ (změny) – tabulka service_entitlements má RLS, která zápis
 * nikomu nepovoluje, takže se sem chodí přes service_role po ověření
 * identity. Stejný vzor jako services-list a error-logs-list.
 *
 * POST body:
 *   { action: "list" }                          – všechny nároky + názvy servisů
 *   { action: "grant", serviceId, module,
 *     validUntil?: string|null, note?: string,
 *     quota?: number|null }                      – udělí nebo obnoví; quota = počet
 *                                                  kusů (pobočky, SMS, členové), null = bez omezení.
 *                                                  Neposlaná pole zůstanou beze změny.
 *   { action: "revoke", serviceId, module }      – zneplatní (nemaže, jen active=false)
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";
import { mfaChybi, odpovedMfa } from "../_shared/pristup.ts";
import { adminSmi, adminZaznam, detailNaroku, kvotaOdmitnuta, narokOdmitnut } from "../_shared/adminPravomoci.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/** Moduly, které lze prodávat. Nový modul se přidá sem. */
const KNOWN_MODULES = [
  "access", "sms", "invoices", "api_catalog", "api_inventory", "branches", "accounting", "consolidated", "motiv_zl", "members",
  "web_formulare", "web_cenik", "rezervace_ceny", "tym", "vice_ico", "pdf_reporty", "web_stranky",
] as const;

/**
 * Moduly, které se prodávají po kusech – u nich má smysl `quota`.
 * `members` = limit aktivních členů (Starter 1). Bez řádku nebo s prázdnou
 * kvótou = bez omezení.
 */
const QUOTA_MODULES = ["branches", "sms", "members"];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = verejnyKlic()!;
    const serviceKey = tajnyKlic()!;

    const authHeader = req.headers.get("Authorization") || req.headers.get("authorization");
    if (!authHeader) return json({ error: "Missing authorization header" }, 401);

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userRes, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userRes?.user) return json({ error: "Unauthorized" }, 401);
    if (mfaChybi(req, userRes?.user)) return odpovedMfa(corsHeaders);

    const rootOwnerId = Deno.env.get("ROOT_OWNER_ID")?.trim() || null;
    const isRootOwner =
      !!rootOwnerId && userRes.user.id.toLowerCase() === rootOwnerId.toLowerCase();
    const body = await req.json().catch(() => ({}));
    const action = typeof body?.action === "string" ? body.action : "list";
    // Vlastník smí vše. Pozvaný z Jobi adminu: čtení s pravomocí „trzby“, změny
    // s pravomocí „tarify“ – rozhoduje databáze (admin_smi), odebrání platí hned.
    if (!isRootOwner && !(await adminSmi(userClient, action === "list" ? "trzby" : "tarify"))) {
      return json({ error: "Forbidden" }, 403);
    }
    const svc = createClient(supabaseUrl, serviceKey);

    if (action === "list") {
      const { data: rows, error } = await svc
        .from("service_entitlements")
        .select("id, service_id, module, active, valid_until, note, quota, zdroj, created_at, updated_at")
        .order("created_at", { ascending: false });
      if (error) return json({ error: error.message }, 500);

      const ids = [...new Set((rows ?? []).map((r) => r.service_id))];
      const names: Record<string, string> = {};
      if (ids.length) {
        const { data: services } = await svc.from("services").select("id, name").in("id", ids);
        for (const s of services ?? []) names[s.id as string] = (s.name as string) ?? "";
      }

      // Předplatné a napojení na fakturaci – ať je v Owner panelu vidět,
      // na čem servis jede, aniž by se muselo chodit do Stripe.
      const billing: Record<string, unknown> = {};
      const { data: billingRows } = await svc
        .from("service_billing")
        .select("service_id, status, plan, branches_quantity, current_period_end, cancel_at_period_end, stripe_customer_id");
      for (const b of billingRows ?? []) {
        // Identifikátor zákazníka u platební brány jen vlastníkovi.
        billing[b.service_id as string] = isRootOwner ? b : { ...b, stripe_customer_id: undefined };
      }

      const integrations: Record<string, string[]> = {};
      const { data: integRows } = await svc
        .from("service_integrations")
        .select("service_id, provider, active, last_error");
      for (const i of integRows ?? []) {
        if (i.active === false) continue;
        const id = i.service_id as string;
        integrations[id] = [...(integrations[id] ?? []), i.provider as string];
      }

      // Kolik poboček servisy opravdu mají – ať je u limitu vidět „3 z 5“.
      const branchCounts: Record<string, number> = {};
      const { data: branchRows } = await svc.from("branches").select("service_id");
      for (const b of branchRows ?? []) {
        const id = b.service_id as string;
        branchCounts[id] = (branchCounts[id] ?? 0) + 1;
      }
      // Aktivní členové (bez skrytých a pozastavených) – vedle limitu členů.
      // Majitel aplikace je v servisech skrytý, takže se nepočítá.
      const memberCounts: Record<string, number> = {};
      const { data: clenRows } = await svc.from("service_memberships").select("service_id").eq("skryty", false).eq("pozastaveno", false);
      for (const c of clenRows ?? []) {
        const id = c.service_id as string;
        memberCounts[id] = (memberCounts[id] ?? 0) + 1;
      }

      return json({
        ok: true,
        modules: KNOWN_MODULES,
        quotaModules: QUOTA_MODULES,
        branchCounts,
        memberCounts,
        billing,
        integrations,
        // Interní poznámka u nároku jen vlastníkovi.
        entitlements: (rows ?? []).map((r) => ({ ...r, note: isRootOwner ? r.note : null, service_name: names[r.service_id] ?? null })),
      });
    }

    const serviceId = typeof body?.serviceId === "string" ? body.serviceId : "";
    const module = typeof body?.module === "string" ? body.module : "";
    if (!serviceId || !module) return json({ error: "Chybí serviceId nebo module." }, 400);
    if (!KNOWN_MODULES.includes(module as (typeof KNOWN_MODULES)[number])) {
      return json({ error: `Neznámý modul "${module}". Známé: ${KNOWN_MODULES.join(", ")}` }, 400);
    }

    // Ověřit, že servis existuje – jinak by šlo založit nárok na překlep.
    const { data: service } = await svc.from("services").select("id").eq("id", serviceId).maybeSingle();
    if (!service) return json({ error: "Servis nenalezen." }, 404);

    if (action !== "grant" && action !== "revoke") return json({ error: `Neznámá akce "${action}".` }, 400);
    const NEZAPSANO = "Změnu se nepodařilo zapsat do záznamu, proto se neprovedla. Zkuste to znovu.";
    if (!isRootOwner) {
      // Přístup do aplikace mění jen vlastník; nikdo si nepřidává moduly ve vlastním servisu.
      const { data: clen, error: clenErr } = await svc.from("service_memberships").select("service_id")
        .eq("service_id", serviceId).eq("user_id", userRes.user.id).limit(1);
      if (clenErr) return json({ error: "Oprávnění se nepodařilo ověřit." }, 500);
      const duvod = narokOdmitnut({ vlastnik: false, modul: module, clenServisu: (clen ?? []).length > 0 });
      if (duvod) return json({ error: duvod }, 403);
    }

    // Kolik servis právě využívá (jen pro kontrolu pozvaného u modulů na kusy).
    const vyuziti = async (): Promise<number | null> => {
      if (module === "members") {
        const { count, error } = await svc.from("service_memberships").select("service_id", { count: "exact", head: true })
          .eq("service_id", serviceId).eq("skryty", false).eq("pozastaveno", false);
        if (error) throw new Error("Využití se nepodařilo zjistit.");
        return count ?? 0;
      }
      if (module === "branches") {
        const { count, error } = await svc.from("branches").select("service_id", { count: "exact", head: true }).eq("service_id", serviceId);
        if (error) throw new Error("Využití se nepodařilo zjistit.");
        return count ?? 0;
      }
      return null;
    };

    if (action === "grant") {
      // Pole, která tělo neposlalo, se nepřepisují – jinak by nastavení počtu
      // poboček smazalo poznámku i platnost, které se nastavovaly zvlášť.
      const { data: existing, error: chybaExisting } = await svc
        .from("service_entitlements")
        .select("valid_until, note, quota, active")
        .eq("service_id", serviceId)
        .eq("module", module)
        .maybeSingle();
      // Bez původních hodnot by zápis smazal platnost, poznámku i limit.
      if (chybaExisting) return json({ error: "Současné nastavení modulu se nepodařilo načíst. Zkuste to znovu." }, 503);

      const validUntil = "validUntil" in (body ?? {})
        ? (typeof body.validUntil === "string" && body.validUntil.trim() ? body.validUntil : null)
        : (existing?.valid_until ?? null);
      // Poznámku pozvaný nevidí, proto ji ani nemění.
      const note = isRootOwner && "note" in (body ?? {})
        ? (typeof body.note === "string" && body.note.trim() ? body.note : null)
        : (existing?.note ?? null);

      let quota: number | null;
      if ("quota" in (body ?? {})) {
        if (body.quota === null || body.quota === "" || body.quota === undefined) {
          quota = null;
        } else {
          const n = Number(body.quota);
          if (!Number.isInteger(n) || n < 1) {
            return json({ error: "Počet musí být celé číslo aspoň 1 (nebo prázdné = bez omezení)." }, 400);
          }
          quota = n;
        }
      } else {
        quota = existing?.quota ?? null;
      }
      if (quota !== null && !QUOTA_MODULES.includes(module)) {
        return json({ error: `Modul "${module}" se nepočítá na kusy.` }, 400);
      }

      // Pozvaný u modulů na kusy nic nesnižuje (počet, platnost, pod současné využití).
      if (!isRootOwner && QUOTA_MODULES.includes(module)) {
        const duvod = kvotaOdmitnuta({ vlastnik: false, kvotovy: true, akce: "grant", nova: quota, novaPlatnost: validUntil, puvodni: existing, vyuziti: await vyuziti() });
        if (duvod) return json({ error: duvod }, 403);
      }
      // Zásah pozvaného se nejdřív zapíše do záznamu pod jeho jménem (včetně platnosti
      // a počtu, před i po); bez záznamu se neprovede. Změny vlastníka zapisuje
      // rozhraní adminu a trigger bezpecnostni_audit.
      if (!isRootOwner && !(await adminZaznam(svc, userRes.user.id, "narok_udelen", {
        serviceId,
        detail: detailNaroku(module, { platnost: validUntil, kvota: quota }, existing),
      }))) return json({ error: NEZAPSANO }, 503);

      const { error } = await svc.from("service_entitlements").upsert(
        {
          service_id: serviceId,
          module,
          active: true,
          valid_until: validUntil,
          note,
          quota,
          // Ručně udělený nárok je individuální výjimka: přepočet z faktur
          // ho nemění, dokud platí.
          zdroj: "rucne",
          updated_at: new Date().toISOString(),
        },
        { onConflict: "service_id,module" }
      );
      if (error) return json({ error: error.message }, 500);
      // Snížený limit členů/poboček pod současný stav servis zamkne, dokud
      // vlastník nevybere aktivní – ať to majitel aplikace hned vidí.
      const { data: vLimitu } = await svc.rpc("servis_v_limitu", { p_service_id: serviceId });
      return json({ ok: true, granted: { serviceId, module, validUntil, quota }, vLimitu: vLimitu !== false });
    }

    if (action === "revoke") {
      if (!isRootOwner) {
        const duvod = kvotaOdmitnuta({ vlastnik: false, kvotovy: QUOTA_MODULES.includes(module), akce: "revoke", nova: null, novaPlatnost: null, puvodni: null, vyuziti: null });
        if (duvod) return json({ error: duvod }, 403);
        const { data: existing } = await svc.from("service_entitlements").select("valid_until, quota, active")
          .eq("service_id", serviceId).eq("module", module).maybeSingle();
        if (!(await adminZaznam(svc, userRes.user.id, "narok_odebran", {
          serviceId,
          detail: detailNaroku(module, null, existing),
        }))) return json({ error: NEZAPSANO }, 503);
      }
      // Záměrně se nemaže – historie, kdo co kdy měl, je k něčemu dobrá.
      const { error } = await svc
        .from("service_entitlements")
        .update({ active: false, updated_at: new Date().toISOString() })
        .eq("service_id", serviceId)
        .eq("module", module);
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true, revoked: { serviceId, module } });
    }

    return json({ error: `Neznámá akce "${action}".` }, 400);
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});
