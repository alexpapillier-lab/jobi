/**
 * Zápis chyby z aplikace, když člověk není (platně) přihlášený.
 *
 * Běžný zápis jde z klienta přímo do `error_logs` pod RLS – a ta bez platného
 * přihlášení nepustí nic. Chyby z přihlašovací obrazovky, z prošlého
 * přihlášení nebo z PINu na sdíleném počítači se proto dřív neukládaly vůbec,
 * a přitom jsou to ty, kvůli kterým se člověk do aplikace nedostane.
 *
 * Funkce je veřejná (verify_jwt = false), proto je přísná:
 *  - kód dostane předponu `anon.`, takže se nedá vydávat za serverovou poruchu
 *    (`edge.`, `zaloha.`, `kvota.`) ani za pád aplikace a hlídač kvůli ní
 *    neposílá e-maily;
 *  - hláška se znovu čistí od osobních údajů a zkracuje, `context` bere jen
 *    pár technických polí z bílé listiny, `user_id` ani `service_id` se
 *    neukládá (bez přihlášení se nedá ověřit);
 *  - limit na volajícího (otisk IP solený dnem) i celkový strop za minutu.
 * Odpověď je vždy 204 – volající z ní nic nepozná a nemá na co reagovat.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { tajnyKlic } from "../_shared/klice.ts";
import { otiskKlienta } from "../_shared/limity.ts";
import { pripravZaznam } from "./zaznam.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Zápisů za minutu z jedné adresy a celkem. */
const LIMIT_NA_KLIENTA = 10;
const LIMIT_CELKEM = 120;

const hotovo = () => new Response(null, { status: 204, headers: corsHeaders });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return hotovo();

  try {
    const text = await req.text();
    if (text.length > 8000) return hotovo();
    const zaznam = pripravZaznam(JSON.parse(text));
    if (!zaznam) return hotovo();

    const svc = createClient(Deno.env.get("SUPABASE_URL")!, tajnyKlic()!);
    const klic = await otiskKlienta(req);
    const [{ data: zaKlienta }, { data: celkem }] = await Promise.all([
      svc.rpc("zapocitej_udalost", { p_kanal: "error-log-anon", p_klic: klic }),
      svc.rpc("zapocitej_udalost", { p_kanal: "error-log-anon", p_klic: "vse" }),
    ]);
    if ((typeof zaKlienta === "number" && zaKlienta > LIMIT_NA_KLIENTA) || (typeof celkem === "number" && celkem > LIMIT_CELKEM)) {
      return hotovo();
    }

    const { error } = await svc.from("error_logs").insert(zaznam);
    if (error) console.error("[error-log-anon] zápis selhal:", error.code);
  } catch {
    // Neplatné tělo nebo výpadek – volající to nijak neřeší.
  }
  return hotovo();
});
