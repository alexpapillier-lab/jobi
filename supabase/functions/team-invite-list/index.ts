import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";
import { mfaChybi, odpovedMfa } from "../_shared/pristup.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("authorization") ?? req.headers.get("Authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const hasAuth = !!token;

    if (!authHeader) {
      console.error("[team-invite-list] Missing authorization header");
      return new Response(
        JSON.stringify({ error: "Nejste přihlášeni.", code: "unauthorized" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (!token) {
      console.error("[team-invite-list] Invalid authorization header format");
      return new Response(
        JSON.stringify({ error: "Nejste přihlášeni.", code: "unauthorized" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = verejnyKlic()!;
    const supabase = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    });

    const { data: { user }, error: userErr } = await supabase.auth.getUser();
    if (userErr || !user) {
      console.error("[team-invite-list] getUser failed:", { hasAuth, tokenLen: token.length, error: userErr?.message, code: userErr?.code });
      return new Response(
        JSON.stringify({ error: "Přihlášení vypršelo. Přihlaste se znovu.", code: "unauthorized" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (mfaChybi(req, user)) return odpovedMfa(corsHeaders);

    const body = await req.json().catch(() => ({}));
    const { serviceId } = body;
    if (!serviceId) {
      return new Response(
        JSON.stringify({ error: "Chybí servis.", code: "bad_request" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const rootOwnerId = Deno.env.get("ROOT_OWNER_ID")?.trim() || null;
    const isRootOwner = !!rootOwnerId && user.id.toLowerCase() === rootOwnerId.toLowerCase();

    if (!isRootOwner) {
      const { data: membership, error: membershipError } = await supabase
        .from("service_memberships")
        .select("service_id, role")
        .eq("service_id", serviceId)
        .eq("user_id", user.id)
        .single();

      if (membershipError || !membership) {
        return new Response(
          JSON.stringify({ error: "Nejste členem tohoto servisu.", code: "forbidden" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (membership.role !== "owner" && membership.role !== "admin") {
        return new Response(
          JSON.stringify({ error: "Pozvánky vidí jen vlastník nebo administrátor servisu.", code: "forbidden" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    const invitesClient = isRootOwner
      ? createClient(supabaseUrl, tajnyKlic()!)
      : supabase;
    const { data: invites, error: invitesError } = await invitesClient
      .from("service_invites")
      .select("id, email, role, created_at, expires_at, invited_by, email_stav, email_odeslan_at, pocet_odeslani")
      .eq("service_id", serviceId)
      .is("accepted_at", null)
      .order("created_at", { ascending: false });

    if (invitesError) {
      return new Response(
        JSON.stringify({ error: "Pozvánky se nepodařilo načíst.", code: "server_error" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ invites: invites ?? [] }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({ error: "Pozvánky se nepodařilo načíst.", code: "server_error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
