import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { zamceniServisu, statusZamceni, mfaChybi, odpovedMfa } from "../_shared/pristup.ts";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/** Default capabilities when changing role to member with none stored (all allowed). Must match invite-accept and set_member_capabilities whitelist. */
const DEFAULT_MEMBER_CAPABILITIES: Record<string, boolean> = {
  can_manage_tickets_basic: true,
  can_change_ticket_status: true,
  can_delete_tickets: true,
  can_manage_ticket_archive: true,
  can_manage_customers: true,
  can_manage_statuses: true,
  can_manage_documents: true,
  can_print_export: true,
  can_edit_devices: true,
  can_edit_inventory: true,
  can_adjust_inventory_quantity: true,
  can_edit_service_settings: true,
};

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
        JSON.stringify({ error: "Unauthorized", detail: userErr?.message }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (mfaChybi(req, userRes?.user)) return odpovedMfa(corsHeaders);
    const userId = userRes.user.id;

    // Parse request body
    const body = await req.json();
    const { serviceId, userId: targetUserId, role } = body;

    if (!serviceId || !targetUserId || !role) {
      return new Response(
        JSON.stringify({ error: "Missing required fields: serviceId, userId, role" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Normalize role
    const roleNorm = role.trim().toLowerCase();
    if (!["owner", "admin", "member"].includes(roleNorm)) {
      return new Response(
        JSON.stringify({ error: "Invalid role. Must be owner, admin, or member" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Create service client for DB operations
    const serviceKey = tajnyKlic()!;
    const svc = createClient(supabaseUrl, serviceKey);

    const rootOwnerId = Deno.env.get("ROOT_OWNER_ID")?.trim() || null;
    const isRootOwner = !!rootOwnerId && userId.toLowerCase() === rootOwnerId.toLowerCase();

    let callerRole: string | null = null;

    if (!isRootOwner) {
      const { data: callerMembership, error: callerError } = await svc
        .from("service_memberships")
        .select("role")
        .eq("service_id", serviceId)
        .eq("user_id", userId)
        .single();

      if (callerError || !callerMembership) {
        return new Response(
          JSON.stringify({ error: "Caller is not a member of this service" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (callerMembership.role !== "owner" && callerMembership.role !== "admin") {
        return new Response(
          JSON.stringify({ error: "Caller must be owner or admin to update roles" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      callerRole = callerMembership.role;
    }

    // Platné předplatné, servis v limitu tarifu a člen není pozastavený.
    // Majitel aplikace projde (potřebuje servis spravovat i po konci předplatného).
    if (!isRootOwner) {
      const zamceni = await zamceniServisu(svc, serviceId, userId);
      if (zamceni.zamceno) {
        return new Response(
          JSON.stringify({ error: zamceni.duvod }),
          { status: statusZamceni(zamceni), headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // Only owner (or root owner) can promote someone to owner.
    if (roleNorm === "owner" && !isRootOwner && callerRole !== "owner") {
      return new Response(
        JSON.stringify({ error: "Only owner can assign owner role" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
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

    // Check target user's current role
    const { data: targetMembership, error: targetError } = await svc
      .from("service_memberships")
      .select("role, capabilities")
      .eq("service_id", serviceId)
      .eq("user_id", targetUserId)
      .single();

    if (targetError || !targetMembership) {
      return new Response(
        JSON.stringify({ error: "Target user is not a member of this service" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Nad ownerem smí konat jen owner nebo root owner. Bez toho mohl admin
    // ownera degradovat na člena a pak ho team-remove-member odebrat – dvěma
    // kroky by tak obešel pravidlo, že ownera odebrat nelze.
    if (targetMembership.role === "owner" && !isRootOwner && callerRole !== "owner") {
      return new Response(
        JSON.stringify({ error: "Only owner can change another owner's role" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Prevent downgrading last owner
    if (targetMembership.role === "owner" && roleNorm !== "owner") {
      // Count owners
      const { data: owners, error: ownersError } = await svc
        .from("service_memberships")
        .select("user_id")
        .eq("service_id", serviceId)
        .eq("role", "owner");

      if (ownersError || !owners || owners.length <= 1) {
        return new Response(
          JSON.stringify({ error: "Cannot downgrade the last owner" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // Zpět na člena: vrátí se práva, která měl před povýšením. Výchozí (vše povoleno)
    // dostane jen ten, kdo žádná uložená nemá – jinak by degradace práva rozšířila.
    const updatePayload: { role: string; capabilities?: Record<string, boolean> } = { role: roleNorm };
    if (roleNorm === "member") {
      const ulozena = (targetMembership as { capabilities?: Record<string, boolean> | null }).capabilities;
      if (!ulozena || Object.keys(ulozena).length === 0) updatePayload.capabilities = DEFAULT_MEMBER_CAPABILITIES;
    }
    const zmenaRole = svc
      .from("service_memberships")
      .update(updatePayload)
      .eq("service_id", serviceId)
      .eq("user_id", targetUserId);
    // Kdo změnu udělal: trigger bezpečnostního auditu (migrace 20261229100000)
    // u service_role nezná auth.uid(), vezme hlavičku x-jobi-kdo.
    // deno-lint-ignore no-explicit-any
    const sKym = (zmenaRole as any).setHeader?.("x-jobi-kdo", userId) ?? zmenaRole;
    const { error: updateError } = await sKym;

    if (updateError) {
      return new Response(
        JSON.stringify({ error: `Failed to update role: ${updateError.message}` }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ ok: true }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({ error: (error as Error).message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});






