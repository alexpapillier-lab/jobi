/**
 * Edge Function: admin-lide
 *
 * Pozvání člověka do Jobi adminu e-mailem. Všechno rozhodování a zápis dělá
 * databáze (migrace 20270210100000_admin_lide_pravomoci.sql): funkce se volají
 * klientem s tokenem přihlášeného uživatele, takže projdou jen vlastníkovi
 * (root owner) a každé pozvání je v auditu. Tahle funkce navíc jen odešle
 * e-mail s jednorázovým odkazem – kód pozvánky se do prohlížeče nevrací.
 *
 * POST body:
 *   { action: "pozvat", email, jmeno?, pravomoci: string[], sablona? }
 *   { action: "znovu", id }           – nový kód a nový e-mail (starý odkaz přestane platit)
 *
 * Změna pravomocí, odebrání a seznam lidí e-mail nepotřebují – rozhraní je
 * volá přímo jako RPC (admin_clovek_nastav, admin_clovek_odeber, admin_lide_seznam).
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";
import { mfaChybi, odpovedMfa } from "../_shared/pristup.ts";
import { resendFetch } from "../_shared/resend.ts";
import { mailPozvankyDoAdminu } from "../_shared/adminMail.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

/** Chyba z databáze → stav HTTP. 42501 = nesmí, 22023/23505 = špatný vstup. */
function stavChyby(kod: string | undefined): number {
  if (kod === "42501") return 403;
  if (kod === "22023" || kod === "23505") return 400;
  return 500;
}

const ODESILATEL_VYCHOZI = "Jobi <onboarding@resend.dev>";
const NEODESLANO = "E-mail s pozvánkou se nepodařilo odeslat. Zkuste u člověka „Poslat znovu“.";

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Jen POST." }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = verejnyKlic();
    const serviceKey = tajnyKlic();
    if (!supabaseUrl || !anonKey || !serviceKey) return json({ error: "Server configuration error" }, 500);

    const authHeader = req.headers.get("Authorization") || req.headers.get("authorization");
    if (!authHeader) return json({ error: "Missing authorization header" }, 401);
    const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: userRes, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userRes?.user) return json({ error: "Unauthorized" }, 401);
    if (mfaChybi(req, userRes.user)) return odpovedMfa(corsHeaders);

    const body = await req.json().catch(() => ({}));
    const action = typeof body?.action === "string" ? body.action : "";

    // Jen vlastník – rozhoduje databáze (je_root_owner uvnitř RPC, chyba 42501).
    let pozvanka: { id: string; email: string; kod: string; platiDo: string };
    let pravomoci: string[] = [];
    if (action === "pozvat") {
      const { data, error } = await userClient.rpc("admin_clovek_pozvi", {
        p_email: typeof body?.email === "string" ? body.email : "",
        p_jmeno: typeof body?.jmeno === "string" ? body.jmeno : null,
        p_pravomoci: Array.isArray(body?.pravomoci) ? body.pravomoci.filter((p: unknown) => typeof p === "string") : [],
        p_sablona: typeof body?.sablona === "string" ? body.sablona : "vlastni",
      });
      if (error) return json({ error: error.message }, stavChyby(error.code));
      pozvanka = data;
    } else if (action === "znovu") {
      if (typeof body?.id !== "string" || !body.id) return json({ error: "Chybí id." }, 400);
      const { data, error } = await userClient.rpc("admin_clovek_pozvi_znovu", { p_id: body.id });
      if (error) return json({ error: error.message }, stavChyby(error.code));
      pozvanka = data;
    } else {
      return json({ error: `Neznámá akce "${action}".` }, 400);
    }

    // Pravomoci do e-mailu (po normalizaci v databázi).
    const { data: lide } = await userClient.rpc("admin_lide_seznam");
    const radek = (Array.isArray(lide) ? lide : []).find((l: { id?: string }) => l?.id === pozvanka.id);
    pravomoci = Array.isArray(radek?.pravomoci) ? radek.pravomoci : [];

    let odeslano = false;
    let duvod: string | null = null;
    const klic = Deno.env.get("RESEND_API_KEY")?.trim();
    if (!klic) {
      duvod = "Odesílání e-mailů není na serveru nastavené, pozvánka neodešla.";
    } else {
      try {
        const mail = mailPozvankyDoAdminu({ kod: pozvanka.kod, pravomoci, platiDo: pozvanka.platiDo, znovu: action === "znovu" });
        const svc = createClient(supabaseUrl, serviceKey);
        const res = await resendFetch({
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${klic}` },
          body: JSON.stringify({
            from: Deno.env.get("RESEND_FROM_EMAIL")?.trim() || ODESILATEL_VYCHOZI,
            to: [pozvanka.email],
            subject: mail.predmet,
            text: mail.text,
            html: mail.html,
          }),
        }, { svc, serviceId: null, druh: "pozvanka_admin" });
        if (res.ok) {
          odeslano = true;
        } else {
          console.error("[admin-lide] e-mail neodešel", res.status);
          duvod = res.status === 429 ? "Odesílání e-mailů je teď omezené. Zkuste za chvíli „Poslat znovu“." : NEODESLANO;
        }
      } catch (e) {
        console.error("[admin-lide] e-mail – výjimka", e instanceof Error ? e.message : String(e));
        duvod = NEODESLANO;
      }
    }
    const { error: stavErr } = await userClient.rpc("admin_clovek_email_stav", { p_id: pozvanka.id, p_odeslano: odeslano });
    if (stavErr) console.error("[admin-lide] stav e-mailu se nezapsal", stavErr.message);

    // Kód se nevrací: pozvaný ho dostane jen e-mailem na svou adresu.
    return json({ ok: true, id: pozvanka.id, email: pozvanka.email, plati_do: pozvanka.platiDo, email_sent: odeslano, email_error: duvod });
  } catch (err) {
    console.error("[admin-lide] chyba", err instanceof Error ? err.message : String(err));
    return json({ error: "Pozvánku se nepodařilo zpracovat." }, 500);
  }
});
