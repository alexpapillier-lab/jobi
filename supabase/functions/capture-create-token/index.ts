/**
 * Edge Function: capture-create-token
 * Vytvoří jednorázový token pro QR kód – Jobi ho volá při zobrazení tlačítka "Vyfotit z telefonu".
 * Vyžaduje auth + oprávnění k zakázce.
 * POST body: { ticketId } nebo { draft: true, serviceId, token? } – `token` je
 * dřívější odkaz stejného konceptu: jen se mu prodlouží platnost, aby fotky
 * nafocené na první i druhé otevření QR zůstaly pohromadě.
 * Vrací: { token, url } – url je plná adresa pro capture stránku
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { zamceniServisu, statusZamceni, mfaChybiPodleId, odpovedMfa } from "../_shared/pristup.ts";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const CAPTURE_BASE_URL = "https://capture.appjobi.com";
const TOKEN_EXPIRY_MINUTES = 15;

/**
 * Kryptograficky bezpečný token.
 * Abeceda má 64 znaků (URL-safe), takže 256 % 64 == 0 a modulo nezavádí bias.
 */
function generateToken(len = 32): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let token = "";
  for (let i = 0; i < len; i++) {
    token += chars.charAt(bytes[i] % chars.length);
  }
  return token;
}

/** Neplatné id (22P02) je chyba dotazu, ne výpadek – to dál končí jako „nenalezeno“. */
const jeVypadek = (chyba: { code?: string } | null) => !!chyba && chyba.code !== "22P02";

/** Výpadek databáze není „nenalezeno“ ani „nemáte oprávnění“: 503 řekne aplikaci, že to má zkusit znovu. */
function vypadek(chyba: unknown): Response {
  console.error("[capture-create-token] databáze:", chyba);
  return new Response(
    JSON.stringify({ error: "Databáze teď neodpovídá. Zkuste to prosím za chvíli znovu." }),
    { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
  );
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ error: "Method not allowed" }),
      { status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  try {
    const authHeader = req.headers.get("authorization") ?? req.headers.get("Authorization") ?? "";
    const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!jwt) {
      return new Response(
        JSON.stringify({ error: "Missing authorization" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = verejnyKlic()!;
    const userClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } });

    // getClaims() podporuje ES256 (asymetrické JWT), getUser() v Edge může selhat
    const { data: claimsData, error: claimsErr } = await userClient.auth.getClaims(jwt);
    if (claimsErr || !claimsData?.claims?.sub) {
      console.error("[capture-create-token] getClaims failed:", claimsErr?.message ?? "no sub");
      return new Response(
        JSON.stringify({ error: "Unauthorized", detail: claimsErr?.message }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    const userId = claimsData.claims.sub as string;

    const body = await req.json();
    const ticketId = body?.ticketId;
    const isBefore = body?.isBefore === true;
    const isDraft = body?.draft === true || body?.draft === "true" || (!!body?.serviceId && !ticketId);
    const serviceIdParam = body?.serviceId;

    const serviceKey = tajnyKlic()!;
    const svc = createClient(supabaseUrl, serviceKey);
    // Dvoufázové ověření: getClaims() faktory nevrací, zjistí se přes admin API.
    if (await mfaChybiPodleId(svc, userId, claimsData.claims.aal)) return odpovedMfa(corsHeaders);

    let serviceId: string;

    if (isDraft) {
      if (!serviceIdParam) {
        return new Response(
          JSON.stringify({ error: "Missing serviceId for draft" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      const { data: membership, error: clenErr } = await svc
        .from("service_memberships")
        .select("role")
        .eq("service_id", serviceIdParam)
        .eq("user_id", userId)
        .maybeSingle();
      if (jeVypadek(clenErr)) return vypadek(clenErr);
      if (!membership) {
        return new Response(
          JSON.stringify({ error: "Nemáte oprávnění k tomuto servisu" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      serviceId = serviceIdParam;
    } else {
      if (!ticketId) {
        return new Response(
          JSON.stringify({ error: "Missing ticketId" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      const { data: ticket, error: ticketErr } = await svc
        .from("tickets")
        .select("id, service_id, branch_id, location_branch_id")
        .eq("id", ticketId)
        .is("deleted_at", null)
        .maybeSingle();

      if (jeVypadek(ticketErr)) return vypadek(ticketErr);
      if (!ticket) {
        return new Response(
          JSON.stringify({ error: "Zakázka nenalezena" }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: membership, error: clenErr } = await svc
        .from("service_memberships")
        .select("role")
        .eq("service_id", ticket.service_id)
        .eq("user_id", userId)
        .maybeSingle();

      if (jeVypadek(clenErr)) return vypadek(clenErr);
      if (!membership) {
        return new Response(
          JSON.stringify({ error: "Nemáte oprávnění k této zakázce" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      // Servisní klíč obchází RLS, takže pobočku (i místo, kde zařízení leží)
      // je nutné ověřit tady – jinak člen omezený na pobočku nafotí zakázku
      // cizí pobočky (audit oprávnění, 4. kolo).
      let chybaPobocky: unknown = null;
      const pobockaSmi = async (branchId: string | null) => {
        const { data, error } = await svc.rpc("pobocka_povolena_pro", {
          p_user_id: userId,
          p_service_id: ticket.service_id,
          p_branch_id: branchId,
        });
        if (error) chybaPobocky = error;
        return data === true;
      };
      const povoleno = (await pobockaSmi(ticket.branch_id ?? null)) ||
        (!!ticket.location_branch_id && (await pobockaSmi(ticket.location_branch_id)));
      if (!povoleno && chybaPobocky) return vypadek(chybaPobocky);
      if (!povoleno) {
        return new Response(
          JSON.stringify({ error: "Zakázka patří jiné pobočce" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      serviceId = ticket.service_id;
    }

    {
      // Platné předplatné, servis v limitu a člen není pozastavený.
      const zamceni = await zamceniServisu(svc, serviceId, userId);
      if (zamceni.zamceno) {
        return new Response(JSON.stringify({ error: zamceni.duvod }), { status: statusZamceni(zamceni), headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
    }

    const expiresAt = new Date(Date.now() + TOKEN_EXPIRY_MINUTES * 60 * 1000).toISOString();

    let token = "";
    if (isDraft && typeof body?.token === "string" && body.token) {
      const { data: drivejsi, error: prodlouzeniErr } = await svc
        .from("capture_tokens")
        .update({ expires_at: expiresAt })
        .eq("token", body.token)
        .eq("service_id", serviceId)
        .is("ticket_id", null)
        .select("token")
        .maybeSingle();
      // Nový odkaz by osiřel fotky na tom dřívějším – radši chyba a zkusit znovu.
      if (prodlouzeniErr) {
        console.error("[capture-create-token] prodloužení:", prodlouzeniErr);
        return new Response(
          JSON.stringify({ error: "Nepodařilo se vytvořit odkaz" }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      if (drivejsi?.token) token = drivejsi.token as string;
    }
    const novy = !token;
    if (novy) token = generateToken();

    const insertPayload: { token: string; ticket_id: string | null; service_id: string; expires_at: string } = {
      token,
      ticket_id: isDraft ? null : ticketId,
      service_id: serviceId,
      expires_at: expiresAt,
    };

    const { error: insertErr } = novy ? await svc.from("capture_tokens").insert(insertPayload) : { error: null };

    if (insertErr) {
      console.error("[capture-create-token] insert error:", insertErr);
      return new Response(
        JSON.stringify({ error: "Nepodařilo se vytvořit odkaz" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const captureBase = Deno.env.get("CAPTURE_BASE_URL") || CAPTURE_BASE_URL;
    const ticketParam = isDraft ? "draft" : ticketId;
    const base = `${captureBase.replace(/\/$/, "")}/?ticket=${encodeURIComponent(ticketParam)}&token=${encodeURIComponent(token)}`;
    const url = isBefore || isDraft ? `${base}&scope=before` : base;

    return new Response(
      JSON.stringify({ token, url }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("[capture-create-token] error:", error);
    return new Response(
      JSON.stringify({ error: (error as Error).message || "Nastala chyba." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
