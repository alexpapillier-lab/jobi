import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";
import { odkazNaPozvanku } from "../_shared/jobiMail.ts";
import { mfaChybi, odpovedMfa } from "../_shared/pristup.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("authorization") ?? req.headers.get("Authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) {
      return new Response(
        JSON.stringify({ error: "Nejste přihlášeni. Přihlaste se a zkuste to znovu.", code: "unauthorized" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    let body: { serviceId?: string; inviteId?: string } = {};
    try {
      const text = await req.text();
      if (text?.trim()) body = JSON.parse(text);
    } catch {
      return new Response(
        JSON.stringify({ error: "Požadavek má neplatný tvar.", code: "bad_request" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { serviceId, inviteId } = body;
    if (!inviteId || !serviceId) {
      return new Response(
        JSON.stringify({ error: "Chybí servis nebo pozvánka.", code: "bad_request" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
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
      return new Response(
        JSON.stringify({ error: "Přihlášení vypršelo. Přihlaste se znovu.", code: "unauthorized" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (mfaChybi(req, user)) return odpovedMfa(corsHeaders);

    const userId = user.id;
    const rootOwnerId = Deno.env.get("ROOT_OWNER_ID")?.trim() || null;
    const isRootOwner = !!rootOwnerId && userId.toLowerCase() === rootOwnerId.toLowerCase();

    // Kód čte jen server (migrace 20261231220000 sloupec token klientům
    // odebrala). Proto se tu nejdřív ověří role a pak se čte service rolí.
    const fetchClient = createClient(supabaseUrl, tajnyKlic()!);
    if (!isRootOwner) {
      const { data: clen } = await fetchClient
        .from("service_memberships")
        .select("role")
        .eq("service_id", serviceId)
        .eq("user_id", userId)
        .maybeSingle();
      if (!clen || (clen.role !== "owner" && clen.role !== "admin")) {
        return new Response(
          JSON.stringify({ error: "Odkaz pozvánky vidí jen vlastník nebo administrátor servisu.", code: "forbidden" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    const { data: row, error: fetchErr } = await fetchClient
      .from("service_invites")
      .select("token, expires_at")
      .eq("id", inviteId)
      .eq("service_id", serviceId)
      .is("accepted_at", null)
      .maybeSingle();

    if (fetchErr) {
      return new Response(
        JSON.stringify({ error: "Odkaz pozvánky se nepodařilo načíst. Zkuste to prosím znovu.", code: "server_error" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!row?.token) {
      return new Response(
        JSON.stringify({ error: "Pozvánka už nečeká – byla přijatá nebo zrušená.", code: "invite_not_found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({
        token: row.token,
        odkaz: odkazNaPozvanku(row.token, false),
        // Propadlý kód nefunguje – aplikace nabídne „Poslat znovu“ místo kopírování.
        platny: new Date(row.expires_at).getTime() > Date.now(),
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("[invite-get-token] exception", error);
    return new Response(
      JSON.stringify({ error: "Odkaz pozvánky se nepodařilo načíst. Zkuste to prosím znovu.", code: "server_error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
