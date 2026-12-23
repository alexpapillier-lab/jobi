/**
 * Edge Function: admin-lide
 *
 * Pozvání člověka do Jobi adminu e-mailem. Všechno rozhodování a zápis dělá
 * databáze (migrace 20270210100000_admin_lide_pravomoci.sql): funkce se volají
 * klientem s tokenem přihlášeného uživatele, takže projdou jen vlastníkovi
 * (root owner) a každé pozvání – i pokus ne-vlastníka – je v auditu. Tahle funkce navíc jen odešle
 * e-mail s jednorázovým odkazem – kód pozvánky se do prohlížeče nevrací.
 *
 * POST body:
 *   { action: "pozvat", email, jmeno?, pravomoci: string[], sablona? }
 *   { action: "znovu", id }           – nový kód a nový e-mail (starý odkaz přestane platit)
 *   { action: "overeni", kod }        – volá POZVANÝ při přijetí: na pozvaný e-mail odejde
 *                                       šestimístný ověřovací kód (do prohlížeče se nevrací).
 *                                       Přijetí tak dokončí jen ten, kdo do schránky vidí –
 *                                       nezávisle na tom, jestli registrace ověřuje e-mail.
 *
 * Změna pravomocí, odebrání a seznam lidí e-mail nepotřebují – rozhraní je
 * volá přímo jako RPC (admin_clovek_nastav, admin_clovek_odeber, admin_lide_seznam).
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";
import { mfaChybi, odpovedMfa } from "../_shared/pristup.ts";
import { resendFetch } from "../_shared/resend.ts";
import { mailOvereniPozvanky, mailPozvankyDoAdminu } from "../_shared/adminMail.ts";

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

const NEODESLANO = "E-mail s pozvánkou se nepodařilo odeslat. Zkuste u člověka „Poslat znovu“.";
const NENASTAVENO = "Odesílání e-mailů není na serveru nastavené (chybí klíč nebo adresa odesílatele).";

/** Klíč a odesílatel. Bez obojího se neposílá nic – žádná záložní adresa. */
function odesilani(): { klic: string; od: string } | null {
  const klic = Deno.env.get("RESEND_API_KEY")?.trim();
  const od = Deno.env.get("RESEND_FROM_EMAIL")?.trim();
  return klic && od ? { klic, od } : null;
}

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
    const svc = createClient(supabaseUrl, serviceKey);
    const posta = odesilani();

    const posli = (komu: string, mail: { predmet: string; text: string; html: string }, druh: string) =>
      resendFetch({
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${posta!.klic}` },
        body: JSON.stringify({ from: posta!.od, to: [komu], subject: mail.predmet, text: mail.text, html: mail.html }),
      }, { svc, serviceId: null, druh });

    // ── Ověřovací kód při přijetí (volá pozvaný) ──────────────────────────────
    if (action === "overeni") {
      const NEPLATNA = "Pozvánka není platná, vypršela, nebo patří jinému e-mailu.";
      if (typeof body?.kod !== "string" || !/^[0-9a-f]{64}$/.test(body.kod)) return json({ error: NEPLATNA }, 400);
      if (!posta) return json({ error: NENASTAVENO }, 503);
      // Kód vydá databáze jen serveru; do odpovědi se nedostane.
      const { data, error } = await svc.rpc("admin_pozvanka_overeni", { p_kod: body.kod, p_user: userRes.user.id });
      if (error) {
        console.error("[admin-lide] ověření – chyba", error.message);
        return json({ error: "Ověřovací kód se nepodařilo připravit. Zkuste to znovu." }, 500);
      }
      if (data?.ok !== true) {
        if (data?.kod === "uz_ma") return json({ error: "Tenhle účet už do adminu přístup má." }, 400);
        if (data?.kod === "limit") return json({ error: "Kód jsme poslali už několikrát. Zkuste to za hodinu." }, 429);
        return json({ error: NEPLATNA }, 400);
      }
      try {
        const res = await posli(data.email, mailOvereniPozvanky({ overeni: data.overeni, platiMinut: data.platiMinut }), "overeni_admin");
        if (!res.ok) {
          console.error("[admin-lide] ověřovací e-mail neodešel", res.status);
          return json({ error: "Ověřovací kód se nepodařilo odeslat. Zkuste to za chvíli znovu." }, 502);
        }
      } catch (e) {
        console.error("[admin-lide] ověřovací e-mail – výjimka", e instanceof Error ? e.message : String(e));
        return json({ error: "Ověřovací kód se nepodařilo odeslat. Zkuste to za chvíli znovu." }, 502);
      }
      return json({ ok: true, plati_minut: data.platiMinut });
    }

    // ── Pozvání (jen vlastník – rozhoduje databáze, pokus ne-vlastníka je v auditu) ──
    if (action !== "pozvat" && action !== "znovu") return json({ error: `Neznámá akce "${action}".` }, 400);
    // Bez nastaveného odesílatele se pozvánka vůbec nezakládá – žádná záložní adresa.
    if (!posta) return json({ error: `${NENASTAVENO} Pozvánka nevznikla.` }, 503);

    let odp: { data: unknown; error: { message: string; code?: string } | null };
    if (action === "pozvat") {
      odp = await userClient.rpc("admin_clovek_pozvi", {
        p_email: typeof body?.email === "string" ? body.email : "",
        p_jmeno: typeof body?.jmeno === "string" ? body.jmeno : null,
        p_pravomoci: Array.isArray(body?.pravomoci) ? body.pravomoci.filter((p: unknown) => typeof p === "string") : [],
        p_sablona: typeof body?.sablona === "string" ? body.sablona : "vlastni",
      });
    } else {
      if (typeof body?.id !== "string" || !body.id) return json({ error: "Chybí id." }, 400);
      odp = await userClient.rpc("admin_clovek_pozvi_znovu", { p_id: body.id });
    }
    if (odp.error) return json({ error: odp.error.message }, stavChyby(odp.error.code));
    const pozvanka = odp.data as { ok?: boolean; chyba?: string; id: string; email: string; kod: string; platiDo: string; pravomoci?: string[] };
    if (pozvanka?.ok !== true) return json({ error: pozvanka?.chyba ?? "Jen vlastník Jobi adminu." }, 403);

    let odeslano = false;
    let duvod: string | null = null;
    try {
      const mail = mailPozvankyDoAdminu({ kod: pozvanka.kod, pravomoci: pozvanka.pravomoci ?? [], platiDo: pozvanka.platiDo, znovu: action === "znovu" });
      const res = await posli(pozvanka.email, mail, "pozvanka_admin");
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
    const { error: stavErr } = await userClient.rpc("admin_clovek_email_stav", { p_id: pozvanka.id, p_odeslano: odeslano });
    if (stavErr) console.error("[admin-lide] stav e-mailu se nezapsal", stavErr.message);

    // Kód se nevrací: pozvaný ho dostane jen e-mailem na svou adresu.
    return json({ ok: true, id: pozvanka.id, email: pozvanka.email, plati_do: pozvanka.platiDo, email_sent: odeslano, email_error: duvod });
  } catch (err) {
    console.error("[admin-lide] chyba", err instanceof Error ? err.message : String(err));
    return json({ error: "Pozvánku se nepodařilo zpracovat." }, 500);
  }
});
