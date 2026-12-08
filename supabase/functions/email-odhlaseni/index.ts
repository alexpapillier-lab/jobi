/**
 * Odhlášení z marketingových e-mailů (připomínky servisu, E5).
 *
 * Stránku vidí zákazník na appjobi.com/odhlaseni/?t=<token> (web/odhlaseni).
 * Supabase na své doméně HTML z edge funkcí nezobrazí (přepíše na text),
 * proto tahle funkce vrací jen JSON:
 *
 *   GET  ?t=<token>  → { servis, email }   nic nezapíše (skenery odkazů GET
 *                                            otevírají samy a nesmí nikoho odhlásit)
 *   POST ?t=<token>  → { ok: true }        zapíše odvolání souhlasu
 *
 * POST sem posílá i poštovní klient „jedním kliknutím“ (RFC 8058,
 * hlavička List-Unsubscribe míří přímo sem).
 *
 * Odhlášení se zapíše do evidence souhlasů (sms_souhlasy, kanál email,
 * způsob email_odhlaseni) pro servis a adresu, na kterou e-mail odešel.
 * Veřejné (verify_jwt = false); bez platného tokenu nic nezapíše.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { tajnyKlic } from "../_shared/klice.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET" && req.method !== "POST") return json({ error: "Nepodporovaná metoda." }, 405);

  const token = (new URL(req.url).searchParams.get("t") ?? "").trim();
  if (!UUID.test(token)) return json({ error: "Odkaz pro odhlášení je neplatný nebo neúplný." }, 400);

  const svc = createClient(Deno.env.get("SUPABASE_URL")!, tajnyKlic()!, { auth: { persistSession: false } });
  const { data: p, error } = await svc
    .from("pripominky_servisu")
    .select("id, service_id, kanal, odeslano_na")
    .eq("odhlaseni_token", token)
    .maybeSingle();
  if (error) return json({ error: "Něco se nepovedlo. Zkuste to prosím za chvíli znovu." }, 500);
  const radek = p as { id: string; service_id: string; kanal: string; odeslano_na: string | null } | null;
  if (!radek || radek.kanal !== "email" || !radek.odeslano_na) {
    return json({ error: "Odkaz pro odhlášení je neplatný." }, 404);
  }

  const { data: servis } = await svc.from("services").select("name").eq("id", radek.service_id).maybeSingle();
  const nazev = String((servis as { name?: string } | null)?.name ?? "servis");

  if (req.method === "GET") return json({ servis: nazev, email: radek.odeslano_na });

  const { error: zapisErr } = await svc.rpc("email_souhlas_zapis", {
    p_service: radek.service_id,
    p_email: radek.odeslano_na,
    p_udelen: false,
    p_zpusob: "email_odhlaseni",
    p_zneni: null,
    p_doklad: { pripominka_id: radek.id, ip: req.headers.get("x-forwarded-for") ?? null, prohlizec: (req.headers.get("user-agent") ?? "").slice(0, 300) },
  });
  if (zapisErr) {
    console.error("[email-odhlaseni]", zapisErr.message);
    return json({ error: "Odhlášení se nepodařilo uložit. Zkuste to prosím za chvíli znovu." }, 500);
  }
  // Čekající e-mailové připomínky na tuto adresu se tím zastaví samy:
  // souhlas se ověřuje těsně před každým odesláním.
  return json({ ok: true, servis: nazev });
});
