/**
 * Kurz ČNB pro aplikaci: { mena: "USD", datum?: "2026-12-05" } → { mena, kurz, platnost }.
 *
 * Bez `datum` dnešní lístek. S `datum` lístek platný k tomu dni: ČNB pro
 * víkend a svátek vrací poslední vyhlášený lístek před ním (`platnost` je pak
 * den vyhlášení, ne požadovaný den – klient ho ukládá jako datum kurzu).
 * Budoucí den odmítne: API by jinak tiše vrátilo poslední známý kurz.
 *
 * Kurzovní lístek ČNB (api.cnb.cz) neposílá CORS hlavičky, prohlížeč ho
 * napřímo nenačte – proto tahle funkce. `kurz` je cena jedné jednotky měny
 * v Kč (ČNB u některých měn uvádí kurz za 100 jednotek, tady se přepočte).
 * Volá ji přihlášený uživatel (brána ověří JWT); nic nečte ani nezapisuje
 * v databázi.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const body = (await req.json().catch(() => ({}))) as { mena?: unknown; datum?: unknown };
    const mena = typeof body.mena === "string" ? body.mena.trim().toUpperCase() : "";
    if (!/^[A-Z]{3}$/.test(mena)) return json({ error: "Neplatná měna." }, 400);
    const datum = typeof body.datum === "string" && body.datum ? body.datum : null;
    if (datum !== null) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(datum) || Number.isNaN(Date.parse(`${datum}T12:00:00Z`))) return json({ error: "Neplatné datum." }, 400);
      const dnesPraha = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague" }).format(new Date());
      if (datum > dnesPraha) return json({ error: "Kurz pro budoucí den ČNB ještě nevyhlásila." }, 400);
      if (datum < "1991-01-01") return json({ error: "Tak starý kurz ČNB API nemá." }, 400);
    }
    if (mena === "CZK") return json({ mena, kurz: 1, platnost: datum });

    const url = `https://api.cnb.cz/cnbapi/exrates/daily?lang=EN${datum ? `&date=${datum}` : ""}`;
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) return json({ error: `ČNB odpověděla ${res.status}.` }, 502);
    const data = (await res.json()) as { rates?: Array<{ currencyCode?: string; rate?: number; amount?: number; validFor?: string }> };
    const r = (data.rates ?? []).find((x) => x.currencyCode === mena);
    if (!r || typeof r.rate !== "number" || !r.amount) return json({ error: `Kurz ${mena} v lístku ČNB není.` }, 404);
    return json({ mena, kurz: r.rate / r.amount, platnost: r.validFor ?? null });
  } catch (e) {
    console.error("[kurz-cnb]", e);
    return json({ error: "Kurz se nepodařilo načíst." }, 500);
  }
});
