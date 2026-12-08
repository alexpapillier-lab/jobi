import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { zapisChybu } from "../_shared/chyby.ts";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";
import { mfaChybi, odpovedMfa } from "../_shared/pristup.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Default statuses (same as in StatusesStore)
const DEFAULT_STATUSES = [
  { key: "received", label: "Přijato", bg: "#3b82f6", fg: "#ffffff", isFinal: false },
  { key: "diagnosis", label: "Diagnostika", bg: "#8b5cf6", fg: "#ffffff", isFinal: false },
  { key: "repair", label: "Oprava", bg: "#f59e0b", fg: "#ffffff", isFinal: false },
  { key: "testing", label: "Testování", bg: "#10b981", fg: "#ffffff", isFinal: false },
  { key: "ready", label: "Připraveno", bg: "#06b6d4", fg: "#ffffff", isFinal: false },
  { key: "completed", label: "Dokončeno", bg: "#059669", fg: "#ffffff", isFinal: true },
  { key: "cancelled", label: "Zrušeno", bg: "#6b7280", fg: "#ffffff", isFinal: true },
];

serve(async (req) => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    // Get authorization header
    const authHeader = req.headers.get("Authorization") || req.headers.get("authorization");
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: "Missing authorization header" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Create user client with anon key and Authorization header
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = verejnyKlic()!;
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: userRes, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userRes?.user) {
      return new Response(
        JSON.stringify({ error: "Unauthorized" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (mfaChybi(req, userRes?.user)) return odpovedMfa(corsHeaders);
    const userId = userRes.user.id;

    // Parse request body
    const body = await req.json();
    const { serviceId } = body;

    if (!serviceId) {
      return new Response(
        JSON.stringify({ error: "Missing required field: serviceId" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Verify user is a member of this service (or root owner – může mít servisy vytvořené před opravou, kdy se tvůrce nepřidával do service_memberships)
    const { data: membership, error: membershipErr } = await userClient
      .from("service_memberships")
      .select("role")
      .eq("service_id", serviceId)
      .eq("user_id", userId)
      .maybeSingle();

    const rootOwnerId = Deno.env.get("ROOT_OWNER_ID")?.trim() || null;
    const isRootOwner = !!rootOwnerId && userId.toLowerCase() === rootOwnerId.toLowerCase();
    const isMember = !membershipErr && !!membership;

    if (!isMember && !isRootOwner) {
      return new Response(
        JSON.stringify({ error: "Not a member of this service" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Create service client for admin operations (bypasses RLS)
    const serviceKey = tajnyKlic()!;
    const adminClient = createClient(supabaseUrl, serviceKey);

    /*
     * Servis musí existovat. 7. 12. 2026 vrátila funkce 500: aplikace při
     * startu vzala activeServiceId z localStorage (servis mezitím smazaný,
     * např. úklidem E2E) dřív, než ho ověřila proti seznamu servisů. Root
     * owner prošel kontrolou členství, stavy pro neexistující servis
     * nenašel a insert spadl na cizím klíči. Teď 404 a nic se nevkládá.
     */
    const { data: servis, error: servisErr } = await adminClient
      .from("services")
      .select("id")
      .eq("id", serviceId)
      .maybeSingle();
    if (servisErr) {
      await zapisChybu(adminClient, "statuses-init-defaults", "servis", "Nepodařilo se ověřit servis.", { userId, detail: { kod: servisErr.code } });
      return new Response(
        JSON.stringify({ error: "Failed to check service" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (!servis) {
      return new Response(
        JSON.stringify({ error: "Service not found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Check if statuses already exist
    const { data: existing, error: checkError } = await adminClient
      .from("service_statuses")
      .select("key")
      .eq("service_id", serviceId)
      .limit(1);

    if (checkError) {
      await zapisChybu(adminClient, "statuses-init-defaults", "cteni", "Nepodařilo se přečíst stavy servisu.", { serviceId, userId, detail: { kod: checkError.code } });
      return new Response(
        JSON.stringify({ error: "Failed to check existing statuses" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (existing && existing.length > 0) {
      return new Response(
        JSON.stringify({ ok: true, message: "Statuses already exist", count: existing.length }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Insert default statuses
    const toInsert = DEFAULT_STATUSES.map((s, idx) => ({
      service_id: serviceId,
      key: s.key,
      label: s.label,
      bg: s.bg || null,
      fg: s.fg || null,
      is_final: s.isFinal,
      order_index: idx,
    }));

    // Dva klienti nad čerstvým servisem (dvě záložky) projdou kontrolou
    // „už tam jsou?“ oba. Upsert s ignorováním duplicit pak druhému nevrátí
    // 500 na unikátním klíči (service_id, key), ale prostě nic nevloží.
    const { data: inserted, error: insertError } = await adminClient
      .from("service_statuses")
      .upsert(toInsert, { onConflict: "service_id,key", ignoreDuplicates: true })
      .select("key, label");

    if (insertError) {
      await zapisChybu(adminClient, "statuses-init-defaults", "vlozeni", "Nepodařilo se založit výchozí stavy.", { serviceId, userId, detail: { kod: insertError.code } });
      return new Response(
        JSON.stringify({ error: "Failed to create default statuses" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Root owner bez členství (starý servis): doplnit do service_memberships, ať v Nastavení vidí Tým/Kontakt
    if (isRootOwner && !isMember) {
      await adminClient
        .from("service_memberships")
        .upsert(
          { service_id: serviceId, user_id: userId, role: "owner" },
          { onConflict: "service_id,user_id" }
        );
    }

    return new Response(
      JSON.stringify({ ok: true, count: inserted?.length || 0, statuses: inserted }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("[statuses-init-defaults] exception", error instanceof Error ? error.name : "unknown");
    return new Response(
      JSON.stringify({ error: "Internal error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
