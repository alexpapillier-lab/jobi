import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";
import { mfaChybi, odpovedMfa } from "../_shared/pristup.ts";
import { adminSmi, adminZaznam } from "../_shared/adminPravomoci.ts";

/** Dávky pro .in(): 100 uuid ≈ 3,7 kB v URL, bezpečně pod limitem. */
function poDavkach<T>(pole: readonly T[], velikost = 100): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < pole.length; i += velikost) out.push(pole.slice(i, i + velikost));
  return out;
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = verejnyKlic();
    const serviceKey = tajnyKlic();
    if (!supabaseUrl || !anonKey || !serviceKey) {
      return new Response(
        JSON.stringify({
          error: "Server configuration error",
          code: "missing_env",
          message: "Required environment variables are not set.",
        }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const authHeader = req.headers.get("Authorization") || req.headers.get("authorization");
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: "Missing authorization header" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: userRes, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userRes?.user) {
      return new Response(
        JSON.stringify({ error: "Unauthorized", detail: userErr?.message }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (mfaChybi(req, userRes?.user)) return odpovedMfa(corsHeaders);
    const userId = userRes.user.id;

    const svc = createClient(supabaseUrl, serviceKey);

    const rootOwnerId = Deno.env.get("ROOT_OWNER_ID")?.trim() || null;
    const isRootOwner = !!rootOwnerId && userId.toLowerCase() === rootOwnerId.toLowerCase();

    // Pozvaný člověk z Jobi adminu (pravomoc „servisy“): stejný seznam jako vlastník,
    // ale JEN když si o něj admin výslovně řekne ({ admin: true }). V běžné aplikaci
    // (přepínač servisů) dostane jako každý jiný jen servisy, kde je členem.
    // Kontakt zakladatele jen s pravomocí „kontakty“; rozhoduje databáze (admin_smi).
    let adminNahled = false;
    let adminKontakty = false;
    if (!isRootOwner) {
      const telo = await req.json().catch(() => null);
      if (telo?.admin === true && await adminSmi(userClient, "servisy")) {
        adminNahled = true;
        adminKontakty = await adminSmi(userClient, "kontakty");
        // Čtení kontaktů se zapisuje (jednou denně na člověka); bez záznamu se kontakty nevydají.
        if (adminKontakty && !(await adminZaznam(userClient, "kontakty_zobrazeni", { denne: true }))) adminKontakty = false;
      }
    }

    // Root owner: vrátí všechny servisy v systému (včetně active a member_count)
    if (isRootOwner || adminNahled) {
      const { data: allServices, error: allErr } = await svc
        .from("services")
        .select("id, name, active, created_at");

      if (allErr) {
        return new Response(
          JSON.stringify({ error: `Failed to fetch services: ${allErr.message}` }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const ids = (allServices || []).map((s: { id: string }) => s.id);
      let memberCounts: Record<string, number> = {};
      if (ids.length > 0) {
        // Skrytá členství (majitel aplikace kvůli podpoře) se do počtu lidí
        // v servisu nepočítají – jinak by u každého servisu přibyl člověk,
        // kterého tam nikdo nevidí.
        // Majitel aplikace se nepočítá ani tam, kde má viditelné členství
        // (vlastní dílny) – pro členy servisů je neviditelný.
        // Po dávkách: seznam id v URL (.in) má u stovek servisů přes 10 kB
        // a PostgREST/Kong ho odmítne („URI too long“) – dřív se chyba
        // ignorovala a všude vyšlo 0 lidí.
        const byService: Record<string, number> = {};
        for (const sid of ids) byService[sid] = 0;
        for (const davka of poDavkach(ids)) {
          const { data: counts, error: countsErr } = await svc
            .from("service_memberships")
            .select("service_id")
            .eq("skryty", false)
            .neq("user_id", rootOwnerId ?? "00000000-0000-0000-0000-000000000000")
            .in("service_id", davka);
          if (countsErr) {
            return new Response(
              JSON.stringify({ error: `Failed to count members: ${countsErr.message}` }),
              { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }
          for (const row of counts || []) {
            byService[row.service_id] = (byService[row.service_id] || 0) + 1;
          }
        }
        memberCounts = byService;
      }

      // Vlastník servisu pro admin: přihlašovací e-mail nejstaršího vlastníka
      // (zakladatele). Jen pro majitele aplikace; když se nenačte, seznam
      // servisů funguje dál a e-mail prostě chybí.
      const vlastnikServisu: Record<string, string> = {};
      const emailUctu: Record<string, string> = {};
      try {
        for (const davka of (isRootOwner || adminKontakty ? poDavkach(ids) : [])) {
          const { data: vlastnici, error: vlErr } = await svc
            .from("service_memberships")
            .select("service_id, user_id, created_at")
            .eq("role", "owner")
            .eq("skryty", false)
            .in("service_id", davka)
            .order("created_at", { ascending: true });
          if (vlErr) throw vlErr;
          for (const v of vlastnici || []) {
            if (!vlastnikServisu[v.service_id]) vlastnikServisu[v.service_id] = v.user_id;
          }
        }
        // Po jednom účtu (jako team-list): hromadný výpis účtů selže celý,
        // když má jediný účet v databázi neúplný řádek.
        const hledane = [...new Set(Object.values(vlastnikServisu))];
        await Promise.all(hledane.map(async (uid) => {
          try {
            const { data: u } = await svc.auth.admin.getUserById(uid);
            if (u?.user?.email) emailUctu[uid] = u.user.email;
          } catch (e) {
            console.error("services-list: účet vlastníka se nenačetl", (e as Error)?.message);
          }
        }));
      } catch (e) {
        console.error("services-list: vlastníci se nenačetli", (e as Error)?.message);
      }

      const servicesWithRole = (allServices || []).map((s: { id: string; name?: string; active?: boolean; created_at?: string }) => ({
        service_id: s.id,
        service_name: s.name || "Unnamed service",
        // Pozvaný z adminu není členem servisu – roli nemá.
        role: isRootOwner ? "owner" : null,
        active: s.active !== false,
        member_count: memberCounts[s.id] ?? 0,
        created_at: s.created_at ?? null,
        owner_email: emailUctu[vlastnikServisu[s.id]] ?? null,
      }));

      return new Response(
        JSON.stringify({ services: servicesWithRole }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Ostatní uživatelé: servisy, kde jsou členem (jakákoli role)
    const { data: memberships, error: membersError } = await svc
      .from("service_memberships")
      .select("service_id, role")
      .eq("user_id", userId);

    if (membersError) {
      return new Response(
        JSON.stringify({ error: `Failed to fetch services: ${membersError.message}` }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!memberships || memberships.length === 0) {
      return new Response(
        JSON.stringify({ services: [] }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const serviceIds = memberships.map((m) => m.service_id);
    const servicesRaw: { id: string; name?: string; active?: boolean }[] = [];
    let servicesError: { message: string } | null = null;
    for (const davka of poDavkach(serviceIds)) {
      const { data, error } = await svc.from("services").select("id, name, active").in("id", davka);
      if (error) { servicesError = error; break; }
      servicesRaw.push(...(data || []));
    }

    if (servicesError) {
      return new Response(
        JSON.stringify({ error: `Failed to fetch service names: ${servicesError.message}` }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Pro ne-root: zobrazit jen aktivní servisy (deaktivované skrýt ze seznamu)
    const services = (servicesRaw || []).filter((s: { id: string; name?: string; active?: boolean }) => s.active !== false);

    const servicesWithRole = services.map((s: { id: string; name?: string; active?: boolean }) => {
      const membership = memberships.find((m: { service_id: string; role: string }) => m.service_id === s.id);
      return {
        service_id: s.id,
        service_name: s.name || "Unnamed service",
        role: membership?.role || "member",
      };
    });

    return new Response(
      JSON.stringify({ services: servicesWithRole }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});






