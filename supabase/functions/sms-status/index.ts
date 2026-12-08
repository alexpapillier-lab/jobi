/**
 * Edge Function: sms-status
 * Doručenky SMS – Twilio sem posílá změny stavu odchozí zprávy (StatusCallback,
 * nastavuje ho `odesliPresTwilio` v sms-send a automations-run).
 *
 * 1. Ověří podpis `X-Twilio-Signature` (sdílené _shared/twilioPodpis.ts, stejně
 *    jako sms-incoming). Bez platného podpisu se nic nezapíše (403).
 * 2. Stav zapíše DB funkce `sms_dorucenka()`: podle MessageSid najde
 *    `sms_messages.twilio_sid` a stav posune jen DOPŘEDU (pozdě doručené
 *    `sent` nepřepíše `delivered`). Když řádek zprávy ještě neexistuje
 *    (doručenka předběhla zápis), odloží se a převezme ji trigger při insertu.
 *    Opakovaný webhook nic nezmění – idempotentní.
 * 3. Odpoví rychle 204; nic se nevolá ven.
 *
 * verify_jwt = false (Twilio JWT nemá) – v supabase/config.toml.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { kandidatiUrl, parametryFormulare, podpisTwilioPlati } from "../_shared/twilioPodpis.ts";
import { dorucenkaZParametru } from "../_shared/smsDorucenky.ts";
import { tajnyKlic } from "../_shared/klice.ts";

serve(async (req) => {
  if (req.method !== "POST") return new Response(null, { status: 204 });

  const authToken = Deno.env.get("TWILIO_AUTH_TOKEN");
  if (!authToken) {
    console.error("[sms-status] TWILIO_AUTH_TOKEN chybí – doručenka se nezpracovala.");
    return new Response("Not configured", { status: 503 });
  }

  let telo: string;
  try {
    telo = await req.text();
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  const params = parametryFormulare(telo);

  const urls = kandidatiUrl(req, "sms-status", {
    zUrl: Deno.env.get("TWILIO_STATUS_CALLBACK_URL"),
    supabaseUrl: Deno.env.get("SUPABASE_URL"),
  });
  if (!(await podpisTwilioPlati(authToken, req.headers.get("X-Twilio-Signature") ?? "", urls, params))) {
    console.error("[sms-status] podpis Twilia nesedí na žádnou URL – doručenka odmítnuta.");
    return new Response("Unauthorized", { status: 403 });
  }

  const dorucenka = dorucenkaZParametru(params);
  if (!dorucenka) {
    // Neznámý stav / chybějící SID: nic k zápisu, ale pro Twilio vyřízeno.
    return new Response(null, { status: 204 });
  }

  const svc = createClient(Deno.env.get("SUPABASE_URL")!, tajnyKlic()!, {
    auth: { persistSession: false },
  });
  const { error } = await svc.rpc("sms_dorucenka", {
    p_sid: dorucenka.sid,
    p_status: dorucenka.status,
    p_chyba_kod: dorucenka.chybaKod,
  });
  if (error) {
    // 500: Twilio to zaloguje (11200), výpadek tak nezapadne.
    console.error("[sms-status] sms_dorucenka selhalo:", dorucenka.sid, dorucenka.status, error.message);
    return new Response("Error", { status: 500 });
  }
  return new Response(null, { status: 204 });
});
