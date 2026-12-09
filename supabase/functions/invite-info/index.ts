import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { tajnyKlic } from "../_shared/klice.ts";
import { datumCesky } from "../_shared/pozvanka.ts";
import { jmenoZvouciho } from "../_shared/pozvankaOdeslani.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/**
 * Veřejný endpoint pro stránku přijetí pozvánky a předvyplnění registrace.
 * Body: { token }. Vrací { email, serviceName, role, expiresAt, zve, maUcet },
 * když pozvánka existuje, nevypršela a nebyla přijata; jinak { error, code }.
 *
 * Volá se bez přihlášení – kód z pozvánky je tajemství (32 znaků z CSPRNG,
 * 192 bitů), takže hádáním se k cizí pozvánce dostat nejde. Odpověď nese jen
 * to, co pozvaný potřebuje: komu pozvánka patří (doplní e-mail), kam a s jakou
 * rolí vede a jestli má adresa účet (přihlásit, nebo registrovat). Nic
 * o jiných lidech ani servisech, žádná id.
 */
serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ error: "Nepodporovaný požadavek." }),
      { status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const token = typeof body?.token === "string" ? body.token.trim() : "";
    if (!token) {
      return new Response(
        JSON.stringify({ error: "Chybí kód pozvánky.", code: "bad_request" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = tajnyKlic()!;
    const svc = createClient(supabaseUrl, serviceKey);

    const { data: invite, error: inviteErr } = await svc
      .from("service_invites")
      .select("id, service_id, email, role, invited_by, expires_at, accepted_at")
      .eq("token", token)
      .maybeSingle();

    if (inviteErr) {
      return new Response(
        JSON.stringify({ error: "Pozvánku se nepodařilo načíst. Zkuste to prosím znovu." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!invite) {
      return new Response(
        JSON.stringify({ error: "Pozvánka nenalezena. Zkontrolujte kód, nebo požádejte o novou – mohla být zrušená.", code: "invite_not_found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (invite.accepted_at) {
      return new Response(
        JSON.stringify({ error: "Tahle pozvánka už byla použitá. Máte-li účet, stačí se přihlásit.", code: "invite_used" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (invite.expires_at && new Date(invite.expires_at) < new Date()) {
      return new Response(
        JSON.stringify({ error: `Pozvánka vypršela ${datumCesky(invite.expires_at)}. Požádejte toho, kdo vás zval, ať ji pošle znovu.`, code: "invite_expired" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    let serviceName = "";
    const { data: service } = await svc
      .from("services")
      .select("name")
      .eq("id", invite.service_id)
      .maybeSingle();
    if (service?.name) serviceName = service.name;

    const [zve, { data: maUcet }] = await Promise.all([
      invite.invited_by ? jmenoZvouciho(svc, invite.invited_by) : Promise.resolve(null),
      svc.rpc("email_ma_ucet", { p_email: invite.email }),
    ]);

    return new Response(
      JSON.stringify({
        email: invite.email || "",
        serviceName,
        role: invite.role,
        expiresAt: invite.expires_at,
        zve,
        maUcet: maUcet === true,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("[invite-info] exception", err);
    return new Response(
      JSON.stringify({ error: "Pozvánku se nepodařilo načíst. Zkuste to prosím znovu." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
