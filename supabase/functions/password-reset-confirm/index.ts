import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { tajnyKlic } from "../_shared/klice.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const emailTrim = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    // Kód je Crockford base32 (velká písmena) a uživatel ho opisuje ručně,
    // proto tolerujeme malá písmena i mezery z kopírování.
    const token =
      typeof body?.token === "string" ? body.token.trim().replace(/\s+/g, "").toUpperCase() : "";
    const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";

    if (!emailTrim || !token) {
      return new Response(
        JSON.stringify({ error: "Chybí e-mail nebo kód." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    // Stejné číslo jako MIN_DELKA_HESLA v src/lib/pravidlaHesla.ts a minimum v Supabase Auth.
    if (newPassword.length < 8) {
      return new Response(
        JSON.stringify({ error: "Heslo musí mít alespoň 8 znaků." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = tajnyKlic()!;
    const svc = createClient(supabaseUrl, serviceKey);

    const now = new Date().toISOString();
    const { data: row, error: selectErr } = await svc
      .from("password_reset_tokens")
      .select("email, token")
      .eq("email", emailTrim)
      .eq("token", token)
      .gt("expires_at", now)
      .maybeSingle();

    // Výpadek není špatný kód – zákazník by zbytečně žádal o nový.
    if (selectErr) {
      console.error("[password-reset-confirm] čtení kódu:", selectErr.message);
      return new Response(
        JSON.stringify({ error: "Kód se teď nepodařilo ověřit. Zkuste to prosím za chvíli znovu." }),
        { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (!row) {
      return new Response(
        JSON.stringify({ error: "Kód je neplatný nebo vypršel. Požádejte znovu o obnovu hesla." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { data: userId, error: rpcErr } = await svc.rpc("get_auth_user_id_by_email", { p_email: emailTrim });
    if (rpcErr || !userId) {
      return new Response(
        JSON.stringify({ error: "Uživatel nebyl nalezen." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { error: updateErr } = await svc.auth.admin.updateUserById(userId, { password: newPassword });
    /* Po změně hesla se odhlásí i ostatní zařízení. Bez toho by ukradená
       relace přežila změnu hesla ještě týden (`jwt_expiry` je 604800 s),
       takže by změna hesla útočníka nevyhodila.
       Pozor: auth.admin.signOut() bere JWT relace, ne id uživatele – dřívější
       volání signOut(userId, "global") vždycky selhalo a nikoho neodhlásilo
       (audit oprávnění, 4. kolo). Relace proto maže databázová funkce
       odhlas_vsechna_zarizeni (jen service_role, migrace 20260927100000). */
    if (!updateErr) {
      const { error: odhlaseniErr } = await svc.rpc("odhlas_vsechna_zarizeni", { p_user_id: userId });
      if (odhlaseniErr) console.error("[password-reset-confirm] odhlášení zařízení selhalo", odhlaseniErr);
    }
    if (updateErr) {
      console.error("[password-reset-confirm] updateUserById failed", updateErr);
      return new Response(
        JSON.stringify({ error: updateErr.message || "Nepodařilo nastavit heslo." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Použitý kód nesmí zůstat platný: při chybě ještě jeden pokus, jinak aspoň záznam v logu.
    const smazKod = () => svc.from("password_reset_tokens").delete().eq("email", emailTrim).eq("token", token);
    const { error: chybaMazani } = await smazKod();
    if (chybaMazani) {
      const { error: podruhe } = await smazKod();
      if (podruhe) console.error("[password-reset-confirm] použitý kód se nesmazal:", podruhe.message);
    }

    return new Response(
      JSON.stringify({ ok: true, message: "Heslo bylo změněno. Můžete se přihlásit." }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (e) {
    console.error("[password-reset-confirm]", e);
    return new Response(
      JSON.stringify({ error: e instanceof Error ? e.message : "Chyba při změně hesla." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
