/**
 * Edge Function: sms-provision
 * Přidělí servisu místo na sdíleném SMS čísle Jobi. Jen vlastník/admin servisu.
 * POST body: { service_id: string, forwarding_number?: string }
 *
 * Přidělení dělá DB (sms_pridel_cislo) pod zámkem poolu:
 *   1. Servis už číslo má → vrátí ho.
 *   2. Nejplnější číslo z poolu (sms_cisla) pod kapacitou (Owner → SMS, výchozí 20).
 *   3. Jinak 409 „bez kapacity“. Čísla se NIKDY nekupují automaticky (ani česká,
 *      ani zahraniční) – další číslo přidává majitel aplikace ručně do sms_cisla.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { zamceniServisu, statusZamceni, mfaChybi, odpovedMfa } from "../_shared/pristup.ts";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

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

  const jsonHeaders = { ...corsHeaders, "Content-Type": "application/json" };

  try {
    const authHeader = req.headers.get("Authorization") ?? req.headers.get("authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) {
      return new Response(
        JSON.stringify({ error: "Missing or invalid authorization header" }),
        { status: 401, headers: jsonHeaders }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = verejnyKlic()!;
    const serviceKey = tajnyKlic()!;
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    });
    const { data: userRes, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userRes?.user) {
      return new Response(
        JSON.stringify({ error: "Unauthorized", detail: userErr?.message }),
        { status: 401, headers: jsonHeaders }
      );
    }
    if (mfaChybi(req, userRes?.user)) return odpovedMfa(corsHeaders);
    const userId = userRes.user.id;

    const body = await req.json().catch(() => ({}));
    const serviceId = body?.service_id?.trim?.();
    const forwardingNumber = body?.forwarding_number?.trim?.() || null;

    if (!serviceId) {
      return new Response(
        JSON.stringify({ error: "Missing required field: service_id" }),
        { status: 400, headers: jsonHeaders }
      );
    }

    const svc = createClient(supabaseUrl, serviceKey);

    // Authorize: caller must be owner or admin of the service
    const { data: membership, error: memErr } = await svc
      .from("service_memberships")
      .select("role")
      .eq("service_id", serviceId)
      .eq("user_id", userId)
      .single();

    if (memErr || !membership) {
      return new Response(
        JSON.stringify({ error: "Not a member of this service" }),
        { status: 403, headers: jsonHeaders }
      );
    }
    if (membership.role !== "owner" && membership.role !== "admin") {
      return new Response(
        JSON.stringify({ error: "Only owner or admin can provision SMS" }),
        { status: 403, headers: jsonHeaders }
      );
    }

    // Platné předplatné (přístup, zapnutý servis, v limitu tarifu).
    const zamceni = await zamceniServisu(svc, serviceId, userId);
    if (zamceni.zamceno) {
      return new Response(JSON.stringify({ error: zamceni.duvod }), { status: statusZamceni(zamceni), headers: jsonHeaders });
    }

    // Nárok na modul SMS. Zřízení čísla stojí peníze u Twilia, takže tady
    // je kontrola dvojnásob na místě – bez ní by si vlastník kteréhokoli
    // servisu mohl nechat zřídit číslo, aniž by modul měl zaplacený.
    const { data: hasSms, error: entErr } = await svc.rpc("has_entitlement", {
      p_service_id: serviceId,
      p_module: "sms",
    });
    if (entErr || hasSms !== true) {
      return new Response(
        JSON.stringify({
          error: "Modul SMS není pro tento servis aktivní.",
          detail: entErr?.message ?? "Chybí platný nárok na modul sms.",
        }),
        { status: 403, headers: jsonHeaders }
      );
    }

    const { data: prideleni, error: prErr } = await svc.rpc("sms_pridel_cislo", { p_service: serviceId });
    const vysledek = prideleni as { stav?: string; twilio_number?: string; obsazeno?: number; kapacita?: number } | null;
    if (prErr || !vysledek?.stav) {
      console.error("[sms-provision] přidělení čísla:", serviceId, prErr?.message);
      return new Response(JSON.stringify({ error: "Číslo se teď nepodařilo přidělit. Zkuste to prosím za chvíli." }), { status: 500, headers: jsonHeaders });
    }
    if (vysledek.stav === "bez_kapacity") {
      // Žádný nákup: majitel aplikace dostane upozornění z alerts-check
      // (Owner → SMS ukazuje obsazenost) a číslo přidá ručně.
      console.warn("[sms-provision] pool SMS čísel je plný, servis:", serviceId);
      return new Response(
        JSON.stringify({ error: "SMS teď nejde zapnout: sdílené číslo jobi je plně obsazené. Ozvěte se prosím podpoře jobi.", code: "bez_kapacity" }),
        { status: 409, headers: jsonHeaders },
      );
    }

    if (vysledek.stav === "ok" && forwardingNumber) {
      const { error: chybaPresmerovani } = await svc.from("service_phone_numbers").update({ forwarding_number: forwardingNumber }).eq("service_id", serviceId);
      if (chybaPresmerovani) console.error("[sms-provision] přesměrování hovorů se neuložilo:", serviceId, chybaPresmerovani.message);
    }

    return new Response(
      JSON.stringify({
        twilio_number: vysledek.twilio_number,
        service_id: serviceId,
        country_code: "CZ",
        shared: true,
        already_existed: vysledek.stav === "existuje",
      }),
      { status: 200, headers: jsonHeaders },
    );
  } catch (e) {
    return new Response(
      JSON.stringify({ error: "Internal error", detail: String(e) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
