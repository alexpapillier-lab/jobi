import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { zamceniServisu, statusZamceni, mfaChybi, odpovedMfa } from "../_shared/pristup.ts";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const ALLOWED_KEYS = [
  "can_manage_tickets_basic",
  "can_change_ticket_status",
  "can_delete_tickets",
  "can_manage_ticket_archive",
  "can_manage_customers",
  "can_manage_statuses",
  "can_manage_documents",
  "can_print_export",
  "can_edit_devices",
  "can_edit_inventory",
  "can_adjust_inventory_quantity",
  // Omezení, ne oprávnění: člen vidí a mění jen záznamy své domovské pobočky.
  "branch_only",
  "can_edit_service_settings",
  "can_view_statistics",
  "can_use_pokladna",
  "can_manage_invoices",
];

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization") ?? req.headers.get("authorization");
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: "Missing authorization header" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = verejnyKlic()!;
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user }, error: userErr } = await userClient.auth.getUser();
    if (userErr || !user) {
      return new Response(
        JSON.stringify({ error: "Unauthorized", detail: userErr?.message }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (mfaChybi(req, user)) return odpovedMfa(corsHeaders);

    const body = await req.json().catch(() => ({}));
    const { serviceId, userId: targetUserId, capabilities } = body;
    if (!serviceId || !targetUserId || capabilities === undefined) {
      return new Response(
        JSON.stringify({ error: "Missing required fields: serviceId, userId, capabilities" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Oprávnění má owner nebo admin servisu (nebo root owner pro libovolný servis)
    const serviceKey = tajnyKlic()!;
    const svc = createClient(supabaseUrl, serviceKey);
    const rootOwnerId = Deno.env.get("ROOT_OWNER_ID")?.trim() || null;
    const isRootOwner = !!rootOwnerId && user.id.toLowerCase() === rootOwnerId.toLowerCase();

    // Platné předplatné, servis v limitu tarifu a člen není pozastavený.
    // Majitel aplikace projde (potřebuje servis spravovat i po konci předplatného).
    if (!isRootOwner) {
      const zamceni = await zamceniServisu(svc, serviceId, user.id);
      if (zamceni.zamceno) {
        return new Response(
          JSON.stringify({ error: zamceni.duvod }),
          { status: statusZamceni(zamceni), headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    if (!isRootOwner) {
      const { data: callerMembership, error: callerErr } = await svc
        .from("service_memberships")
        .select("role")
        .eq("service_id", serviceId)
        .eq("user_id", user.id)
        .single();

      if (callerErr || !callerMembership) {
        return new Response(
          JSON.stringify({ error: "Nejste členem tohoto servisu" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      if (callerMembership.role !== "owner" && callerMembership.role !== "admin") {
        return new Response(
          JSON.stringify({ error: "Změna oprávnění člena je jen pro ownera nebo admina" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    const filtered: Record<string, boolean> = {};
    for (const key of Object.keys(capabilities)) {
      if (ALLOWED_KEYS.includes(key) && typeof capabilities[key] === "boolean") {
        filtered[key] = capabilities[key];
      }
    }

    // Majitel aplikace je pro členy servisu neviditelný: jeho členství se
    // tváří, že neexistuje (jinak by šlo podle id z dat poznat, že tam je,
    // a správce by mu mohl měnit roli nebo práva).
    if (!isRootOwner && rootOwnerId && String(targetUserId).toLowerCase() === rootOwnerId.toLowerCase()) {
      return new Response(
        JSON.stringify({ error: "Target user is not a member of this service" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { data: targetRow, error: fetchErr } = await svc
      .from("service_memberships")
      .select("role, capabilities")
      .eq("service_id", serviceId)
      .eq("user_id", targetUserId)
      .single();

    if (fetchErr || !targetRow) {
      return new Response(
        JSON.stringify({ error: "Target user is not a member of this service" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (targetRow.role === "owner") {
      return new Response(
        JSON.stringify({ error: "Cannot change capabilities of owner" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Přidat oprávnění smí jen servis s nárokem tym (Business, Enterprise),
    // odebrat jde vždy. Stejné pravidlo hlídá databáze (_brana_opravneni) pro
    // RPC set_member_capabilities; tady zapisuje service_role, proto i v kódu.
    if (!isRootOwner) {
      const stare = (targetRow.capabilities ?? {}) as Record<string, unknown>;
      const pridava = Object.entries(filtered).some(([k, v]) => v === true && stare[k] !== true);
      if (pridava) {
        const { data: maTym } = await svc.rpc("has_entitlement", { p_service_id: serviceId, p_module: "tym" });
        if (maTym !== true) {
          return new Response(
            JSON.stringify({ error: "Pokročilá oprávnění jsou součástí tarifu Business a Enterprise.", code: "modul" }),
            { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      }
    }

    const { error: updateErr } = await svc
      .from("service_memberships")
      .update({ capabilities: filtered })
      .eq("service_id", serviceId)
      .eq("user_id", targetUserId);

    if (updateErr) {
      return new Response(
        JSON.stringify({ error: `Failed to update capabilities: ${updateErr.message}` }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ ok: true }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : String(error) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
