import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { resendFetch } from "../_shared/resend.ts";
import { KANAL, PRIJEMCE_VYCHOZI, zpracujKontakt } from "../_shared/kontaktWeb.ts";
import { tajnyKlic } from "../_shared/klice.ts";

/**
 * Konzultační formulář na appjobi.com → e-mail na info@appjobi.com.
 *
 *   POST /functions/v1/kontakt-web  { jmeno, kontakt, servis?, text, web: "" }
 *
 * Bez přihlášení (verify_jwt = false v config.toml), pouští jen požadavky
 * z https://appjobi.com (a z localhostu pro zkoušky). Ochrana: skryté pole,
 * limit 5 zpráv za hodinu z jedné adresy a 50 za den celkem (rate_hits,
 * klíč je solený otisk IP). Do databáze se z obsahu zprávy nic neukládá.
 * Logika a testy: _shared/kontaktWeb.ts, src/lib/kontaktWeb.test.ts.
 *
 * Tajemství: RESEND_API_KEY, RESEND_FROM_EMAIL (stejné jako pozvánky
 * a support-report); příjemce jde změnit přes KONTAKT_WEB_EMAIL.
 */

const svc = createClient(Deno.env.get("SUPABASE_URL")!, tajnyKlic()!);

async function zapocitej(klic: string, minut: number): Promise<number> {
  const { error: chybaZapisu } = await svc.rpc("zapocitej_udalost", { p_kanal: KANAL, p_klic: klic });
  if (chybaZapisu) console.error("[kontakt-web] počítadlo limitu (zápis) selhalo:", chybaZapisu.message);
  const { data, error } = await svc.rpc("pocet_udalosti", { p_kanal: KANAL, p_klic: klic, p_minut: minut });
  if (error) console.error("[kontakt-web] počítadlo limitu selhalo:", error.message);
  return typeof data === "number" ? data : 0;
}

serve((req) =>
  zpracujKontakt(req, {
    odesli: (init) => resendFetch(init, { svc, serviceId: null, druh: "kontakt_web" }),
    zapocitej,
    resendKlic: Deno.env.get("RESEND_API_KEY")?.trim(),
    from: Deno.env.get("RESEND_FROM_EMAIL")?.trim() || "Jobi <onboarding@resend.dev>",
    prijemce: Deno.env.get("KONTAKT_WEB_EMAIL")?.trim() || PRIJEMCE_VYCHOZI,
  })
);
