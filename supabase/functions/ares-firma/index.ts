/**
 * Edge Function: ares-firma
 *
 * GET ?ico=12345678 → { firma: { ico, nazev, dic, addressStreet, addressCity, addressZip } }
 *
 * Nepovinné doplnění údajů firmy z ARES při registraci (E4). Jen pro
 * přihlášené – není to otevřená proxy. ARES je zdarma a bez klíče; když
 * neodpovídá, vrátí se srozumitelná chyba a údaje se vyplní ručně.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { ARES_URL, normalizujIco, prevedAres } from "../_shared/ares.ts";
import { verejnyKlic } from "../_shared/klice.ts";
import { mfaChybi, odpovedMfa } from "../_shared/pristup.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ error: "Chybí přihlášení." }, 401);
    const userClient = createClient(Deno.env.get("SUPABASE_URL")!, verejnyKlic()!, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    });
    const { data: u, error: uErr } = await userClient.auth.getUser();
    if (uErr || !u?.user) return json({ error: "Neplatné přihlášení." }, 401);
    if (mfaChybi(req, u?.user)) return odpovedMfa(corsHeaders);

    const ico = normalizujIco(new URL(req.url).searchParams.get("ico") ?? "");
    if (!ico) return json({ error: "IČO musí mít 8 číslic a platnou kontrolní číslici." }, 400);

    const ctrl = new AbortController();
    const casovac = setTimeout(() => ctrl.abort(), 6000);
    let res: Response;
    try {
      res = await fetch(ARES_URL + ico, { headers: { accept: "application/json" }, signal: ctrl.signal });
    } catch {
      return json({ error: "ARES teď neodpovídá. Údaje vyplňte ručně, nebo to zkuste později." }, 502);
    } finally {
      clearTimeout(casovac);
    }
    if (res.status === 404) return json({ error: "Firma s tímto IČO v ARES není." }, 404);
    if (!res.ok) return json({ error: "ARES teď neodpovídá. Údaje vyplňte ručně, nebo to zkuste později." }, 502);
    const firma = prevedAres(await res.json().catch(() => null));
    if (!firma) return json({ error: "Odpověď ARES se nepodařilo přečíst. Údaje vyplňte ručně." }, 502);
    return json({ firma });
  } catch (e) {
    console.error("[ares-firma]", e instanceof Error ? e.name : "chyba");
    return json({ error: "Údaje z ARES se nepodařilo načíst." }, 500);
  }
});
