/**
 * Ruční „Poslat znovu“ u čekající pozvánky (Nastavení → Tým).
 *
 * Pošle e-mail znovu a prodlouží platnost o 14 dní. Kód zůstává stejný,
 * takže odkaz z prvního e-mailu (nebo poslaný jinou cestou) dál funguje.
 * Propadlá pozvánka dostane nový kód – starý už stejně neplatí – a znovu
 * zabere místo v tarifu, proto se u ní limit kontroluje.
 *
 * Automaticky se nic nepřipomíná: tahle funkce běží jen po kliknutí správce.
 * Stejnou pozvánku jde poslat nejvýš jednou za 2 minuty (dvojklik, omyl).
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";
import { zamceniServisu, statusZamceni, mfaChybi, odpovedMfa } from "../_shared/pristup.ts";
import { kodPozvanky, konecPlatnosti } from "../_shared/pozvanka.ts";
import { posliPozvanku } from "../_shared/pozvankaOdeslani.ts";
import { odkazNaPozvanku } from "../_shared/jobiMail.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const ODSTUP_MS = 2 * 60_000;

function odpoved(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

function generateToken(len = 32): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let token = "";
  for (let i = 0; i < len; i++) token += chars.charAt(bytes[i] % chars.length);
  return token;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return odpoved({ error: "Nepodporovaný požadavek." }, 405);

  try {
    const authHeader = req.headers.get("authorization") ?? "";
    const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!jwt) return odpoved({ error: "Nejste přihlášeni. Přihlaste se a zkuste to znovu.", code: "unauthorized" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const userClient = createClient(supabaseUrl, verejnyKlic()!, {
      global: { headers: { Authorization: `Bearer ${jwt}` } },
      auth: { persistSession: false },
    });
    const { data: userRes, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userRes?.user) return odpoved({ error: "Přihlášení vypršelo. Přihlaste se znovu.", code: "unauthorized" }, 401);
    if (mfaChybi(req, userRes?.user)) return odpovedMfa(corsHeaders);
    const userId = userRes.user.id;

    const body = await req.json().catch(() => ({}));
    const serviceId = typeof body?.serviceId === "string" ? body.serviceId : "";
    const inviteId = typeof body?.inviteId === "string" ? body.inviteId : "";
    if (!serviceId || !inviteId) return odpoved({ error: "Chybí servis nebo pozvánka.", code: "bad_request" }, 400);

    const svc = createClient(supabaseUrl, tajnyKlic()!);
    const rootOwnerId = Deno.env.get("ROOT_OWNER_ID")?.trim().toLowerCase() ?? "";
    const jeRoot = !!rootOwnerId && userId.toLowerCase() === rootOwnerId;

    if (!jeRoot) {
      const { data: clen } = await svc
        .from("service_memberships")
        .select("role")
        .eq("service_id", serviceId)
        .eq("user_id", userId)
        .maybeSingle();
      if (!clen) return odpoved({ error: "Nejste členem tohoto servisu.", code: "forbidden" }, 403);
      if (clen.role !== "owner" && clen.role !== "admin") {
        return odpoved({ error: "Pozvánky spravuje jen vlastník nebo administrátor servisu.", code: "forbidden" }, 403);
      }
      const zamceni = await zamceniServisu(svc, serviceId, userId);
      if (zamceni.zamceno) return odpoved({ error: zamceni.duvod, code: "locked" }, statusZamceni(zamceni));
    }

    const { data: inv } = await svc
      .from("service_invites")
      .select("id, service_id, email, role, token, expires_at, accepted_at, email_odeslan_at")
      .eq("id", inviteId)
      .eq("service_id", serviceId)
      .maybeSingle();
    if (!inv || inv.accepted_at) {
      return odpoved({ error: "Pozvánka už nečeká – byla přijatá nebo zrušená. Obnovte seznam.", code: "invite_not_found" }, 404);
    }

    const ted = new Date();
    if (inv.email_odeslan_at && ted.getTime() - new Date(inv.email_odeslan_at).getTime() < ODSTUP_MS) {
      return odpoved({ error: "Pozvánka odešla před chvílí. Znovu ji jde poslat za dvě minuty.", code: "too_soon" }, 429);
    }

    const { token: kod, zachovany } = kodPozvanky(inv, inv.email, ted, generateToken);

    // Propadlá pozvánka místo nezabírala – obnovením ho zase zabere.
    if (!zachovany) {
      const [{ data: limitRes }, { data: seatsRes }] = await Promise.all([
        svc.rpc("members_allowed", { p_service_id: serviceId }),
        svc.rpc("service_seat_count", { p_service_id: serviceId }),
      ]);
      const limit = typeof limitRes === "number" ? limitRes : Number.MAX_SAFE_INTEGER;
      const seats = typeof seatsRes === "number" ? seatsRes : 0;
      if (seats >= limit) {
        return odpoved({
          error: `Tarif je plný (${seats} / ${limit} včetně čekajících pozvánek). Propadlou pozvánku obnovíte, až se uvolní místo.`,
          code: "members_limit",
        }, 409);
      }
    }

    const platiDo = konecPlatnosti(ted).toISOString();
    const { error: updErr } = await svc
      .from("service_invites")
      .update({ token: kod, expires_at: platiDo, invited_by: userId })
      .eq("id", inv.id)
      .is("accepted_at", null);
    if (updErr) {
      console.error("[invite-resend] update", updErr.message);
      return odpoved({ error: "Pozvánku se nepodařilo obnovit. Zkuste to prosím znovu.", code: "server_error" }, 500);
    }

    const odeslani = await posliPozvanku(svc, {
      inviteId: inv.id,
      serviceId,
      email: inv.email,
      kod,
      role: inv.role,
      platiDo,
      zveUserId: userId,
      znovu: true,
    });

    return odpoved({
      ok: true,
      expires_at: platiDo,
      novy_kod: !zachovany,
      odkaz: odkazNaPozvanku(kod, false),
      email_sent: odeslani.odeslano,
      ...(odeslani.duvod && { email_skipped_reason: odeslani.duvod }),
    });
  } catch (e) {
    console.error("[invite-resend] výjimka", e instanceof Error ? e.message : String(e));
    return odpoved({ error: "Pozvánku se nepodařilo poslat. Zkuste to prosím znovu.", code: "server_error" }, 500);
  }
});
