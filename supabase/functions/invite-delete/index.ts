import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { clenJePozastaveny, mfaChybi, odpovedMfa } from "../_shared/pristup.ts";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";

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
    // Parse request body safely
    let body: any = null;
    try {
      const text = await req.text();
      
      if (!text || text.trim() === "") {
        return new Response(
          JSON.stringify({ error: "Požadavek je prázdný.", code: "bad_request" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      
      body = JSON.parse(text);
    } catch (e) {
      console.error("[invite-delete] invalid json", e);
      return new Response(
        JSON.stringify({ error: "Požadavek má neplatný tvar.", code: "bad_request" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Get authorization header
    const authHeader = req.headers.get("authorization") ?? req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: "Nejste přihlášeni. Přihlaste se a zkuste to znovu.", code: "unauthorized" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Create user client with anon key and Authorization header (for auth checks via RLS)
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = verejnyKlic()!;
    const serviceKey = tajnyKlic()!;

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    // Verify user is authenticated
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) {
      return new Response(
        JSON.stringify({ error: "Přihlášení vypršelo. Přihlaste se znovu.", code: "unauthorized" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (mfaChybi(req, userData?.user)) return odpovedMfa(corsHeaders);
    const userId = userData.user.id;

    // Extract from body
    const { inviteId, serviceId } = body;
    if (!inviteId || !serviceId) {
      return new Response(
        JSON.stringify({ error: "Chybí servis nebo pozvánka.", code: "bad_request" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const rootOwnerId = Deno.env.get("ROOT_OWNER_ID")?.trim() || null;
    const isRootOwner = !!rootOwnerId && userId.toLowerCase() === rootOwnerId.toLowerCase();

    if (!isRootOwner) {
      // Check if user is admin/owner of the service
      const { data: membership, error: membershipErr } = await userClient
        .from("service_memberships")
        .select("role")
        .eq("service_id", serviceId)
        .eq("user_id", userId)
        .maybeSingle();

      if (membershipErr || !membership) {
        return new Response(
          JSON.stringify({ error: "Nejste členem tohoto servisu.", code: "forbidden" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const userRole = membership.role;
      if (userRole !== "owner" && userRole !== "admin") {
        return new Response(
          JSON.stringify({ error: "Pozvánky ruší jen vlastník nebo administrátor servisu.", code: "forbidden" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // Verify invite exists and belongs to this service
    const adminClient = createClient(supabaseUrl, serviceKey);

    // Pozastavený člen (servis nad limitem tarifu) tým nespravuje. Předplatné se
    // tu neověřuje: zrušit pozvánku / odebrat člena pomáhá servisu do limitu.
    if (await clenJePozastaveny(adminClient, serviceId, userId)) {
      return new Response(
        JSON.stringify({ error: "Váš účet je v tomto servisu pozastavený." }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    const { data: invite, error: inviteErr } = await adminClient
      .from("service_invites")
      .select("id, service_id, email")
      .eq("id", inviteId)
      .eq("service_id", serviceId)
      .is("accepted_at", null)
      .maybeSingle();

    if (inviteErr) {
      return new Response(
        JSON.stringify({ error: "Pozvánku se nepodařilo zrušit. Zkuste to prosím znovu.", code: "server_error" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!invite) {
      return new Response(
        JSON.stringify({ error: "Pozvánka už neexistuje – mohla být mezitím přijatá nebo zrušená.", code: "invite_not_found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Delete invite using admin client (bypasses RLS)
    const { data: deleted, error: delErr } = await adminClient
      .from("service_invites")
      .delete()
      .eq("id", inviteId)
      .eq("service_id", serviceId)
      // Mezitím přijatá pozvánka zůstane – je to záznam o tom, kdo koho přizval.
      .is("accepted_at", null)
      .select("id");

    if (delErr) {
      console.error("[invite-delete] delete error", delErr);
      return new Response(
        JSON.stringify({ error: "Pozvánku se nepodařilo zrušit. Zkuste to prosím znovu.", code: "server_error" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!deleted || deleted.length === 0) {
      return new Response(
        JSON.stringify({ error: "Pozvánka už neexistuje – mohla být mezitím přijatá nebo zrušená.", code: "invite_not_found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    console.log("[invite-delete] success", { inviteId, serviceId, deletedBy: userId });

    return new Response(
      JSON.stringify({ ok: true, deleted: deleted[0] }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("[invite-delete] exception", error);
    return new Response(
      JSON.stringify({ error: "Pozvánku se nepodařilo zrušit. Zkuste to prosím znovu.", code: "server_error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});

