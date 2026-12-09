import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { kodPozvanky } from "../_shared/pozvanka.ts";
import { jeEmail, konecPlatnosti, normalizujEmail } from "../_shared/pozvanka.ts";
import { posliPozvanku } from "../_shared/pozvankaOdeslani.ts";
import { odkazNaPozvanku } from "../_shared/jobiMail.ts";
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
      if (!["owner", "admin", "member"].includes(roleNorm as string)) {
        return new Response(
          JSON.stringify({ error: "Neplatná role. Povolené jsou majitel, správce a člen." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // E-mail se ukládá a porovnává malými písmeny (sloupec je citext, ale
    // odpověď, odkaz i porovnání v invite-accept mají sedět s uloženou podobou).
    const emailTrim = normalizujEmail(email);
    const hasEmail = emailTrim.length > 0;
    if (hasEmail && !jeEmail(emailTrim)) {
      return new Response(
        JSON.stringify({ error: "Tohle nevypadá jako e-mailová adresa. Zkontrolujte ji prosím.", code: "bad_email" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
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

    // Kdo už v servisu je, toho zvát nejde – pozvánka by zabrala místo
    // v tarifu a přijetí by nic neudělalo.
    {
      const { data: uzJeClen, error: clenErr } = await svc.rpc("pozvany_je_clenem", { p_service_id: targetServiceId, p_email: emailTrim });
      if (clenErr) console.warn("[invite_create] pozvany_je_clenem:", clenErr.message);
      if (uzJeClen === true) {
        return new Response(
          JSON.stringify({ error: `${emailTrim} už je členem tohoto servisu. Roli nebo oprávnění změníte přímo v seznamu členů.`, code: "uz_clen" }),
          { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // Pozvánka je jedna na dvojici (servis, e-mail). Čekající pozvánka si kód nechává,
    // jinak by každé další kliknutí na „Pozvat“ zneplatnilo kód z předchozího e-mailu.
    const ted = new Date();
    const { data: existujici } = await svc
      .from("service_invites")
      .select("id, token, expires_at, accepted_at")
      .eq("service_id", targetServiceId)
      .eq("email", emailTrim)
      .maybeSingle();
    const { token: inviteToken, zachovany: opakovana } = kodPozvanky(existujici, emailTrim, ted, generateToken);
    const expiresAtISO = konecPlatnosti(ted).toISOString();

    // Limit členů podle tarifu (Starter je pro jednoho člověka). Hlídá to
    // databáze triggerem na service_invites; tady se to zjistí dřív a vrátí
    // se hláška, kterou jde ukázat v Týmu. Čekající pozvánky se počítají
    // jako obsazené místo – jinak jde limit obejít tím, že se nechají viset.
    // Zdarma je jen opakovaná pozvánka, která pořád čeká – propadlá nebo
    // přijatá (člen mezitím odebraný) místo nezabírá a obnovuje se jako nová.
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

    const { data: invite, error: inviteError } = await svc
      .from("service_invites")
      .upsert(
        {
          service_id: targetServiceId,
          email: emailTrim,
          role: roleNorm!,
          invited_by: userId,
          token: inviteToken,
          expires_at: expiresAtISO,
          accepted_at: null,
          accepted_by: null,
          // Nová / obnovená pozvánka začíná bez historie odeslání.
          ...(opakovana ? {} : { email_stav: null, email_odeslan_at: null, pocet_odeslani: 0 }),
        },
        { onConflict: "service_id,email" }
      )
      .select("id, service_id, email, role, created_at, expires_at")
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

    const odeslani = await posliPozvanku(svc, {
      inviteId: invite.id,
      serviceId: targetServiceId,
      email: emailTrim,
      kod: inviteToken,
      role: roleNorm!,
      platiDo: expiresAtISO,
      zveUserId: userId,
      znovu: opakovana,
    });

    return new Response(
      JSON.stringify({
        invite: { ...invite, email_stav: odeslani.odeslano ? "odeslano" : "neodeslano" },
        token: inviteToken,
        // Odkaz, který jde poslat jinou cestou (WhatsApp, SMS), když e-mail neodešel.
        odkaz: odkazNaPozvanku(inviteToken, false),
        inviteLink: odkazNaPozvanku(inviteToken, false),
        service_id: targetServiceId,
        role: roleNorm!,
        // Pozvánka na tenhle e-mail už čekala – poslali jsme ji znovu se stejným kódem.
        opakovana,
        email_sent: odeslani.odeslano,
        ...(odeslani.duvod && { email_skipped_reason: odeslani.duvod, email_error: odeslani.duvod }),
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("[invite_create] výjimka", error instanceof Error ? error.message : String(error));
    return new Response(
      JSON.stringify({ error: "Pozvánku se nepodařilo vytvořit. Zkuste to prosím znovu." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
