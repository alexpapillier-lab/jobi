/**
 * Přijetí pozvánky do servisu.
 *
 * Jen přihlášený uživatel a jen e-mailem, na který pozvánka šla – e-mail se
 * bere z ověřené relace, ne z požadavku. Samotné přijetí dělá jedna funkce
 * v databázi (`prijmi_pozvanku`) se zámkem řádku: dvě kliknutí naráz dřív
 * skončila chybou „Členství se nepodařilo vytvořit“, i když se člověk přidal.
 *
 * Odpověď: `{ ok, serviceId, serviceName, role, uzClen }`, při chybě
 * `{ error, code }` s českou větou. Kódy: invite_not_found, invite_used,
 * invite_expired, email_mismatch, members_limit, unauthorized, bad_request,
 * server_error. Aplikace podle kódu pozná, jestli má smysl zkoušet znovu.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";
import { datumCesky } from "../_shared/pozvanka.ts";
import { oznamPrijeti } from "../_shared/pozvankaOdeslani.ts";
import { mfaChybi, odpovedMfa } from "../_shared/pristup.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/** Default capabilities for new members: all allowed (admin can turn off later). Must match whitelist in set_member_capabilities RPC. */
const DEFAULT_MEMBER_CAPABILITIES: Record<string, boolean> = {
  can_manage_tickets_basic: true,
  can_change_ticket_status: true,
  can_delete_tickets: true,
  can_manage_ticket_archive: true,
  can_manage_customers: true,
  can_manage_statuses: true,
  can_manage_documents: true,
  can_print_export: true,
  can_edit_devices: true,
  can_edit_inventory: true,
  can_adjust_inventory_quantity: true,
  can_edit_service_settings: true,
  can_view_statistics: true,
};

function odpoved(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    let body: Record<string, unknown> = {};
    try {
      const text = await req.text();
      if (text.trim()) body = JSON.parse(text);
    } catch {
      return odpoved({ error: "Požadavek má neplatný tvar.", code: "bad_request" }, 400);
    }

    const authHeader = req.headers.get("authorization") ?? "";
    if (!authHeader.replace(/^Bearer\s+/i, "").trim()) {
      return odpoved({ error: "Pro přijetí pozvánky se nejdřív přihlaste.", code: "unauthorized" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const userClient = createClient(supabaseUrl, verejnyKlic()!, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) {
      return odpoved({ error: "Přihlášení vypršelo. Přihlaste se znovu.", code: "unauthorized" }, 401);
    }
    if (mfaChybi(req, userData?.user)) return odpovedMfa(corsHeaders);
    const user = userData.user;

    const token = typeof body.token === "string" ? body.token.trim() : "";
    if (!token) return odpoved({ error: "Chybí kód pozvánky.", code: "bad_request" }, 400);

    const svc = createClient(supabaseUrl, tajnyKlic()!);
    const { data: v, error: rpcErr } = await svc.rpc("prijmi_pozvanku", {
      p_token: token,
      p_user_id: user.id,
      p_email: user.email ?? "",
      p_capabilities: DEFAULT_MEMBER_CAPABILITIES,
    });

    if (rpcErr) {
      // check_violation = limit tarifu (trigger members_enforce_quota).
      if ((rpcErr as { code?: string }).code === "23514") {
        return odpoved({
          error: "Servis má plný tarif, takže se do něj teď nikdo další nepřidá. Dejte vědět tomu, kdo vás zval.",
          code: "members_limit",
        }, 409);
      }
      console.error("[invite-accept] prijmi_pozvanku", rpcErr.message);
      return odpoved({ error: "Pozvánku se nepodařilo přijmout. Zkuste to prosím znovu.", code: "server_error" }, 500);
    }

    const r = (v ?? {}) as Record<string, unknown>;
    if (r.ok !== true) {
      switch (r.code) {
        case "invite_used":
          return odpoved({ error: "Tahle pozvánka už byla použitá. Pokud se potřebujete přidat, požádejte o novou.", code: "invite_used" }, 400);
        case "invite_expired":
          return odpoved({
            error: `Pozvánka vypršela${typeof r.expires_at === "string" ? ` ${datumCesky(r.expires_at)}` : ""}. Požádejte toho, kdo vás zval, ať ji pošle znovu.`,
            code: "invite_expired",
          }, 400);
        case "email_mismatch":
          return odpoved({
            error: `Pozvánka je pro ${String(r.email ?? "jiný e-mail")}, ale jste přihlášeni jako ${user.email ?? "jiný účet"}. Odhlaste se a přihlaste se (nebo zaregistrujte) adresou z pozvánky.`,
            code: "email_mismatch",
            invite_email: r.email ?? null,
          }, 403);
        default:
          return odpoved({ error: "Pozvánka nenalezena. Mohla být zrušená – požádejte o novou.", code: "invite_not_found" }, 404);
      }
    }

    const serviceId = String(r.service_id);
    const { data: servis } = await svc.from("services").select("name").eq("id", serviceId).maybeSingle();

    // Zvoucímu dáme vědět jen při skutečném přidání, ne při dvojkliku.
    if (r.uz_clen !== true) {
      const { data: profil } = await svc.from("profiles").select("nickname").eq("id", user.id).maybeSingle();
      const kdo = (typeof profil?.nickname === "string" && profil.nickname.trim()) || user.email || "Nový člen";
      await oznamPrijeti(svc, {
        serviceId,
        zvalUserId: typeof r.invited_by === "string" ? r.invited_by : null,
        kdo,
        role: String(r.role ?? "member"),
      });
    }

    return odpoved({
      ok: true,
      serviceId,
      serviceName: servis?.name ?? "",
      role: r.role ?? null,
      uzClen: r.uz_clen === true,
    });
  } catch (error) {
    /* Ven jde jen obecná hláška. Zásobník volání prozrazuje cesty k souborům
       a vnitřní strukturu, a tuhle funkci volá kdokoli s odkazem z pozvánky.
       Podrobnosti zůstávají v logu funkce. */
    console.error("[invite-accept] výjimka", error instanceof Error ? error.message : String(error));
    return odpoved({ error: "Pozvánku se nepodařilo přijmout. Zkuste to prosím znovu.", code: "server_error" }, 500);
  }
});
