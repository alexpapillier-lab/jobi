import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { kodPozvanky } from "../_shared/pozvanka.ts";
import { resendFetch } from "../_shared/resend.ts";
import { mailPozvanky } from "../_shared/jobiMail.ts";
import { zamceniServisu, statusZamceni, mfaChybi, odpovedMfa } from "../_shared/pristup.ts";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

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

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("authorization") ?? req.headers.get("Authorization") ?? "";
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: "Nejste přihlášeni. Přihlaste se a zkuste to znovu." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) {
      return new Response(
        JSON.stringify({ error: "Nejste přihlášeni. Přihlaste se a zkuste to znovu." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = verejnyKlic()!;
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    });
    const { data: userRes, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userRes?.user) {
      return new Response(
        JSON.stringify({ error: "Přihlášení vypršelo. Přihlaste se znovu." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (mfaChybi(req, userRes?.user)) return odpovedMfa(corsHeaders);
    const userId = userRes.user.id;

    const serviceKey = tajnyKlic()!;
    const svc = createClient(supabaseUrl, serviceKey);

    const body = await req.json();
    const { serviceId, email, role, mode = "current", serviceName } = body;

    const modeNorm = (mode || "current").trim().toLowerCase();
    if (modeNorm !== "current" && modeNorm !== "stock") {
      return new Response(
        JSON.stringify({ error: "Neplatný požadavek na pozvánku." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (modeNorm === "current") {
      if (!serviceId) {
        return new Response(
          JSON.stringify({ error: "Chybí servis, do kterého se má pozvat." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      if (!email || !role) {
        return new Response(
          JSON.stringify({ error: "Zadejte e-mail a roli." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    } else {
      const emailTrim = email ? String(email).trim() : "";
      const hasEmail = emailTrim.length > 0;
      if (hasEmail && !role) {
        return new Response(
          JSON.stringify({ error: "Zadejte roli pozvaného." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    let roleNorm: string | null = null;
    if (role) {
      roleNorm = role.trim().toLowerCase();
      if (!["owner", "admin", "member"].includes(roleNorm)) {
        return new Response(
          JSON.stringify({ error: "Neplatná role. Povolené jsou majitel, správce a člen." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    const emailTrim = email ? String(email).trim() : "";
    const hasEmail = emailTrim.length > 0;
    const willCreateInvite = hasEmail && roleNorm !== null;

    let targetServiceId: string;

    if (modeNorm === "stock") {
      const rootOwnerId = Deno.env.get("ROOT_OWNER_ID")?.trim() || null;
      const isRootOwner = !!rootOwnerId && userId.toLowerCase() === rootOwnerId.toLowerCase();

      if (!isRootOwner) {
        return new Response(
          JSON.stringify({ error: "Pouze majitel aplikace může vytvářet nové servisy" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: newService, error: serviceError } = await svc
        .from("services")
        .insert({ name: serviceName?.trim() || "Stock service" })
        .select("id")
        .single();

      if (serviceError || !newService) {
        console.error("[invite_create] service insert failed", serviceError);
        return new Response(
          JSON.stringify({ error: "Servis se nepodařilo vytvořit. Zkuste to prosím znovu." }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      targetServiceId = newService.id;

      // Vždy přidat tvůrce servisu jako ownera (včetně root ownera), aby mohl servis používat (statusy, RLS, Tým/Kontakt v Nastavení).
      const { error: membershipError } = await svc
        .from("service_memberships")
        .upsert(
          { service_id: targetServiceId, user_id: userId, role: "owner" },
          { onConflict: "service_id,user_id" }
        );
      if (membershipError) {
        console.error("[invite_create] membership insert failed", membershipError);
        return new Response(
          JSON.stringify({ error: "Členství se nepodařilo vytvořit. Zkuste to prosím znovu." }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (!willCreateInvite) {
        return new Response(
          JSON.stringify({ service_id: targetServiceId, created_service: true }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    } else {
      if (!serviceId) {
        return new Response(
          JSON.stringify({ error: "Chybí servis, do kterého se má pozvat." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const rootOwnerIdCurrent = Deno.env.get("ROOT_OWNER_ID")?.trim() || null;
      const isRootOwnerCurrent = !!rootOwnerIdCurrent && userId.toLowerCase() === rootOwnerIdCurrent.toLowerCase();

      if (!isRootOwnerCurrent) {
        const { data: membership, error: membershipError } = await svc
          .from("service_memberships")
          .select("role")
          .eq("service_id", serviceId)
          .eq("user_id", userId)
          .single();

        if (membershipError || !membership) {
          return new Response(
            JSON.stringify({ error: "Nejste členem tohoto servisu." }),
            { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        if (membership.role !== "owner" && membership.role !== "admin") {
          return new Response(
            JSON.stringify({ error: "Zvát nové členy může jen majitel nebo správce servisu." }),
            { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        // Ownera smí udělat jen owner (nebo majitel aplikace). Stejné pravidlo
        // má team-update-role; bez něj by si admin poslal pozvánku s rolí
        // owner na vlastní druhý e-mail a obešel tím zákaz povyšování.
        if (roleNorm === "owner" && membership.role !== "owner") {
          return new Response(
            JSON.stringify({ error: "Roli majitele může přidělit jen majitel." }),
            { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      }

      targetServiceId = serviceId;
    }

    // Platné předplatné, servis v limitu tarifu a člen není pozastavený.
    // Majitel aplikace projde (potřebuje servis spravovat i po konci předplatného).
    if (userId.toLowerCase() !== (Deno.env.get("ROOT_OWNER_ID")?.trim().toLowerCase() ?? "")) {
      const zamceni = await zamceniServisu(svc, targetServiceId, userId);
      if (zamceni.zamceno) {
        return new Response(
          JSON.stringify({ error: zamceni.duvod }),
          { status: statusZamceni(zamceni), headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // Pozvánka je jedna na dvojici (servis, e-mail). Čekající pozvánka si kód nechává,
    // jinak by každé další kliknutí na „Pozvat“ zneplatnilo kód z předchozího e-mailu.
    const { data: existujici } = await svc
      .from("service_invites")
      .select("id, token, expires_at, accepted_at")
      .eq("service_id", targetServiceId)
      .eq("email", emailTrim.toLowerCase())
      .maybeSingle();
    const { token: inviteToken } = kodPozvanky(existujici, emailTrim, new Date(), generateToken);
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 14);
    const expiresAtISO = expiresAt.toISOString();

    // Limit členů podle tarifu (Starter je pro jednoho člověka). Hlídá to
    // databáze triggerem na service_invites; tady se to zjistí dřív a vrátí
    // se hláška, kterou jde ukázat v Týmu. Čekající pozvánky se počítají
    // jako obsazené místo – jinak jde limit obejít tím, že se nechají viset.
    // Opakovaná pozvánka na stejný e-mail (upsert níž) nové místo nezabírá.
    {
      const opakovana = existujici;
      if (!opakovana) {
        const [{ data: limitRes }, { data: seatsRes }] = await Promise.all([
          svc.rpc("members_allowed", { p_service_id: targetServiceId }),
          svc.rpc("service_seat_count", { p_service_id: targetServiceId }),
        ]);
        const limit = typeof limitRes === "number" ? limitRes : Number.MAX_SAFE_INTEGER;
        const seats = typeof seatsRes === "number" ? seatsRes : 0;
        if (seats >= limit) {
          return new Response(
            JSON.stringify({
              error: limit <= 1
                ? "Tarif je pro jednoho člena. Další členy umí Business a vyšší."
                : `Tarif umožňuje nejvýš ${limit} členů (včetně čekajících pozvánek). Další členy umí vyšší tarif.`,
              code: "members_limit",
              limit,
              seats,
            }),
            { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      }
    }

    const { data: invite, error: inviteError } = await svc
      .from("service_invites")
      .upsert(
        {
          service_id: targetServiceId,
          email: emailTrim.toLowerCase(),
          role: roleNorm!,
          invited_by: userId,
          token: inviteToken,
          expires_at: expiresAtISO,
          accepted_at: null,
          accepted_by: null,
        },
        { onConflict: "service_id,email" }
      )
      .select()
      .single();

    if (inviteError) {
      console.error("[invite_create] invite insert failed", inviteError);
      // check_violation = trigger na limit členů (souběh dvou pozvánek naráz).
      const limitem = (inviteError as { code?: string }).code === "23514";
      return new Response(
        JSON.stringify(limitem ? { error: inviteError.message, code: "members_limit" } : { error: "Pozvánku se nepodařilo vytvořit. Zkuste to prosím znovu." }),
        { status: limitem ? 409 : 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    let serviceNameForEmail = "Servis";
    const { data: serviceRow } = await svc.from("services").select("name").eq("id", targetServiceId).maybeSingle();
    if (serviceRow?.name) serviceNameForEmail = serviceRow.name;

    let emailSent = false;
    let emailError: string | null = null;
    let emailSkippedReason: string | null = null;

    const resendKey = Deno.env.get("RESEND_API_KEY")?.trim();
    if (!resendKey && emailTrim) {
      emailSkippedReason = "RESEND_API_KEY není nastaven v Supabase (Edge Functions → Secrets)";
    }
    if (resendKey && emailTrim) {
      try {
        let isExistingMember = false;
        try {
          const { data: hasMembership, error } = await svc.rpc("invited_email_has_any_membership", { p_email: emailTrim });
          // Supabase chybu nevyhazuje, vrací ji – bez tohohle by se text
          // pozvánky tiše zvolil špatně (registrace vs. zadání kódu v profilu).
          if (error) console.warn("[invite_create] invited_email_has_any_membership:", error.message);
          isExistingMember = hasMembership === true;
        } catch (e) {
          console.warn("[invite_create] invited_email_has_any_membership RPC failed, using default text", e);
        }
        const mail = mailPozvanky(serviceNameForEmail, inviteToken, isExistingMember);
        const fromEmail = Deno.env.get("RESEND_FROM_EMAIL")?.trim() || "Jobi <onboarding@resend.dev>";
        const res = await resendFetch({
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${resendKey}` },
          body: JSON.stringify({
            from: fromEmail,
            to: [emailTrim],
            subject: mail.predmet,
            text: mail.text,
            html: mail.html,
          }),
        }, { svc, serviceId: targetServiceId, druh: "pozvanka" });
        if (res.ok) emailSent = true;
        else {
          const resBody = await res.text();
          emailError = `Resend ${res.status}: ${resBody.slice(0, 200)}`;
        }
      } catch (e) {
        emailError = e instanceof Error ? e.message : String(e);
      }
    }

    const inviteLink = `jobsheet://invite?token=${inviteToken}`;
    return new Response(
      JSON.stringify({
        invite,
        token: inviteToken,
        inviteLink,
        service_id: targetServiceId,
        role: roleNorm!,
        email_sent: emailSent,
        ...(emailError && { email_error: emailError }),
        ...(emailSkippedReason && { email_skipped_reason: emailSkippedReason }),
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : String(error) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
