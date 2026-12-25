import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { resendFetch } from "../_shared/resend.ts";
import { mailObnovyHesla } from "../_shared/jobiMail.ts";
import { tajnyKlic } from "../_shared/klice.ts";

/** Stejná odpověď pro neexistující účet i pro překročený limit – nejde enumerovat. */
const GENERIC_OK_MESSAGE =
  "Pokud účet s tímto e-mailem existuje, přijde vám e-mail s kódem.";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/**
 * Kryptograficky bezpečný kód pro obnovu hesla.
 *
 * Uživatel kód OPISUJE RUČNĚ z e-mailu, proto Crockford base32 – 32 znaků
 * bez zaměnitelných I, L, O, U. Délka 32 dělí 256 beze zbytku, takže modulo
 * nezavádí bias. 10 znaků = 50 bitů entropie (dřív: 12 znaků z Math.random(),
 * tedy predikovatelných).
 */
const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function generateToken(len = 10): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let token = "";
  for (let i = 0; i < len; i++) {
    token += CODE_ALPHABET.charAt(bytes[i] % CODE_ALPHABET.length);
  }
  return token;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const emailRaw = body?.email;
    const emailTrim = typeof emailRaw === "string" ? emailRaw.trim().toLowerCase() : "";
    if (!emailTrim) {
      return new Response(
        JSON.stringify({ error: "Chybí e-mail." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = tajnyKlic()!;
    const svc = createClient(supabaseUrl, serviceKey);

    const { data: userId, error: chybaUctu } = await svc.rpc("get_auth_user_id_by_email", { p_email: emailTrim });
    // Chyba dohledání vypadá stejně jako „účet neexistuje“: uživatel dostane
    // obecnou hlášku a čeká na e-mail, který nikdy nepřijde. Navenek se to
    // nesmí lišit (enumerace účtů), v logu ano.
    if (chybaUctu) console.error("[password-reset-request] dohledání účtu selhalo:", chybaUctu.message);
    if (!userId) {
      return new Response(
        JSON.stringify({ ok: true, message: GENERIC_OK_MESSAGE }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // --- Rate limiting -------------------------------------------------
    // 1 žádost za minutu a max 5 za hodinu na e-mail. Při překročení vracíme
    // stejnou obecnou hlášku jako jindy, aby nešlo enumerovat účty ani zjistit,
    // že je limit aktivní.
    const MIN_INTERVAL_MS = 60 * 1000;
    const WINDOW_MS = 60 * 60 * 1000;
    const MAX_PER_WINDOW = 5;
    const nowMs = Date.now();

    const { data: rl } = await svc
      .from("password_reset_rate_limit")
      .select("window_started_at, request_count, last_request_at")
      .eq("email", emailTrim)
      .maybeSingle();

    let windowStart = nowMs;
    let requestCount = 0;

    if (rl) {
      const lastRequestMs = new Date(rl.last_request_at).getTime();
      const windowStartMs = new Date(rl.window_started_at).getTime();
      const windowStillOpen = nowMs - windowStartMs < WINDOW_MS;

      if (nowMs - lastRequestMs < MIN_INTERVAL_MS) {
        return new Response(
          JSON.stringify({ ok: true, message: GENERIC_OK_MESSAGE }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      if (windowStillOpen && rl.request_count >= MAX_PER_WINDOW) {
        return new Response(
          JSON.stringify({ ok: true, message: GENERIC_OK_MESSAGE }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      windowStart = windowStillOpen ? windowStartMs : nowMs;
      requestCount = windowStillOpen ? rl.request_count : 0;
    }

    const { error: chybaLimitu } = await svc.from("password_reset_rate_limit").upsert({
      email: emailTrim,
      window_started_at: new Date(windowStart).toISOString(),
      request_count: requestCount + 1,
      last_request_at: new Date(nowMs).toISOString(),
    });
    // Neuložený limit znamená, že další žádost projde znovu – rozesílání
    // resetovacích e-mailů bez stropu je právě to, čemu má limit bránit.
    if (chybaLimitu) console.error("[password-reset-request] limit se neuložil:", chybaLimitu.message);
    // --------------------------------------------------------------------

    const token = generateToken();
    const expiresAt = new Date(nowMs + 60 * 60 * 1000).toISOString();
    await svc.from("password_reset_tokens").delete().eq("email", emailTrim);
    const { error: insertErr } = await svc
      .from("password_reset_tokens")
      .insert({ email: emailTrim, token, expires_at: expiresAt });
    if (insertErr) {
      console.error("[password-reset-request] insert token failed", insertErr);
      return new Response(
        JSON.stringify({ error: "Nepodařilo vytvořit kód. Zkuste to znovu." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const resendKey = Deno.env.get("RESEND_API_KEY")?.trim();
    const fromEmail =
      Deno.env.get("RESEND_FROM_EMAIL_PASSWORD_RESET")?.trim() ||
      Deno.env.get("RESEND_FROM_EMAIL")?.trim() ||
      "Jobi <onboarding@resend.dev>";
    if (resendKey) {
      const mail = mailObnovyHesla(token);
      const odeslani = await resendFetch({
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${resendKey}` },
        body: JSON.stringify({
          from: fromEmail,
          to: [emailTrim],
          subject: mail.predmet,
          text: mail.text,
          html: mail.html,
        }),
      }, { svc, serviceId: null, druh: "reset_hesla" });
      // Neodeslaný kód se nesmí tvářit jako odeslaný – člověk by na něj marně čekal.
      if (!odeslani.ok) {
        console.error("[password-reset-request] e-mail neodešel:", odeslani.status);
        // Minutová prodleva se po neúspěchu ruší, jinak by další pokus jen ohlásil „odesláno“. Hodinový strop platí dál.
        const { error: chybaProdlevy } = await svc.from("password_reset_rate_limit")
          .update({ last_request_at: new Date(nowMs - MIN_INTERVAL_MS).toISOString() }).eq("email", emailTrim);
        if (chybaProdlevy) console.error("[password-reset-request] prodleva se nezrušila:", chybaProdlevy.message);
        return new Response(
          JSON.stringify({ error: "E-mail s kódem se teď nepodařilo odeslat. Zkuste to prosím za chvíli znovu." }),
          { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    return new Response(
      JSON.stringify({ ok: true, message: GENERIC_OK_MESSAGE }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (e) {
    console.error("[password-reset-request]", e);
    return new Response(
      JSON.stringify({ error: e instanceof Error ? e.message : "Chyba při odeslání." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
