import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { adresyEmbedu, cenikSkript } from "../_shared/embedy.ts";

/**
 * Hotový kousek JavaScriptu, který vykreslí ceník na cizí web.
 *
 *   <div id="jobi-cenik"></div>
 *   <script src="https://api.appjobi.com/v1/embed.js?service=<slug>"></script>
 *
 * Smysl celého API je ceník na stránce. Bez tohohle by si každý servis
 * musel na to psát vlastní frontend, případně za to platit webaři.
 *
 * Skript nic nesbírá, nikam nic neposílá a nepoužívá cookies – jen si
 * stáhne veřejný JSON a vykreslí výběr typu zařízení → model → opravy
 * s cenou (s hledáním). Vzhled, barvy a napojení na formulář objednávky
 * popisuje _shared/embedy.ts.
 *
 * Zadání: docs/ZADANI_API.md, kapitola 6.
 */

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

serve((req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  const url = new URL(req.url);
  const slug = (url.searchParams.get("service")?.trim().toLowerCase() ?? "").slice(0, 80);
  // Na produkci napevno vlastní doména, ne adresa, na které dorazil požadavek:
  // skript se vkládá na cizí weby a má chodit přes Cloudflare Worker, kde je
  // cache a limity. Lokálně a v testech přímo na public-catalog.

  // Hodnoty jdou do skriptu přes JSON.stringify (v cenikSkript), ať se z nich nedá vylomit.
  const skript = cenikSkript(slug, adresyEmbedu(Deno.env.get("SUPABASE_URL") ?? "").katalogVerejny);

  return new Response(skript, {
    headers: {
      ...cors,
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
});
