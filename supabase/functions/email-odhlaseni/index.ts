/**
 * Odhlášení z marketingových e-mailů (připomínky servisu, E5).
 *
 * Odkaz v patičce e-mailu nese jednorázový token připomínky
 * (pripominky_servisu.odhlaseni_token). GET jen ukáže potvrzení – skenery
 * odkazů v poštovních schránkách GET otevírají samy a nesmí nikoho odhlásit.
 * Odhlásí až POST: tlačítko na stránce, nebo „one-click“ z poštovního
 * klienta (RFC 8058, List-Unsubscribe-Post).
 *
 * Odhlášení se zapíše do evidence souhlasů (sms_souhlasy, kanál email,
 * způsob email_odhlaseni) pro servis a adresu, na kterou e-mail odešel.
 * Veřejné (verify_jwt = false); bez platného tokenu nic nezapíše.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { escapeHtml } from "../_shared/html.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function stranka(nadpis: string, obsah: string, status = 200): Response {
  const html = `<!DOCTYPE html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(nadpis)}</title></head>
<body style="margin:0;padding:40px 16px;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Arial,sans-serif;background:#f9fafb;color:#374151">
<div style="max-width:460px;margin:0 auto;background:#fff;border-radius:12px;padding:28px 24px;line-height:1.6">
<h1 style="font-size:20px;margin:0 0 12px">${escapeHtml(nadpis)}</h1>${obsah}</div></body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
}

serve(async (req) => {
  const url = new URL(req.url);
  const token = (url.searchParams.get("t") ?? "").trim();
  if (!UUID.test(token)) return stranka("Neplatný odkaz", "<p>Odkaz pro odhlášení je neplatný nebo neúplný.</p>", 400);

  const svc = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: p, error } = await svc
    .from("pripominky_servisu")
    .select("id, service_id, kanal, odeslano_na")
    .eq("odhlaseni_token", token)
    .maybeSingle();
  if (error) return stranka("Něco se nepovedlo", "<p>Zkuste to prosím za chvíli znovu.</p>", 500);
  const radek = p as { id: string; service_id: string; kanal: string; odeslano_na: string | null } | null;
  if (!radek || radek.kanal !== "email" || !radek.odeslano_na) {
    return stranka("Neplatný odkaz", "<p>Odkaz pro odhlášení je neplatný.</p>", 404);
  }

  const { data: servis } = await svc.from("services").select("name").eq("id", radek.service_id).maybeSingle();
  const nazev = escapeHtml(String((servis as { name?: string } | null)?.name ?? "servisu"));

  if (req.method === "GET") {
    return stranka(
      "Odhlášení z připomínek",
      `<p>Opravdu už nechcete od ${nazev} dostávat připomínky servisu a další obchodní sdělení e-mailem na adresu <b>${escapeHtml(radek.odeslano_na)}</b>?</p>
<form method="post" action="?t=${encodeURIComponent(token)}"><button type="submit" style="padding:10px 18px;border-radius:999px;border:none;background:#111827;color:#fff;font-size:14px;cursor:pointer">Odhlásit</button></form>`,
    );
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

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
    return stranka("Něco se nepovedlo", "<p>Odhlášení se nepodařilo uložit. Zkuste to prosím za chvíli znovu.</p>", 500);
  }
  // Čekající e-mailové připomínky na tuto adresu se tím zastaví samy:
  // souhlas se ověřuje těsně před každým odesláním.
  return stranka("Odhlášeno", `<p>Hotovo. Od ${nazev} už vám e-mailem nepřijdou připomínky servisu ani jiná obchodní sdělení.</p>`);
});
