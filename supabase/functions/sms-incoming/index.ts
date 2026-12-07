/**
 * Edge Function: sms-incoming
 * Twilio webhook for incoming SMS. Validates signature, then hands the message to
 * sms_prijmi() in the DB, which is the ONLY place that decides which service gets it:
 * by the (our number, customer phone) binding, never by guessing. Without a binding on
 * a shared number the message is held for the app owner (Owner → SMS).
 * Idempotent by MessageSid (Twilio may deliver the same webhook more than once).
 *
 * Signature: Twilio signs the exact public URL they POST to. Supabase proxy / forwarded headers
 * can differ from SUPABASE_URL — we try several URL candidates (worked before when only one matched).
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { normalizeE164Prichozi } from "../_shared/sms.ts";

const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?>\n<Response></Response>';
const TWIML_HEADERS = { "Content-Type": "text/xml; charset=utf-8" };

/** Normalize Twilio "To" (our number) to match service_phone_numbers.twilio_number */
function normalizeOurNumber(to: string): string {
  return normalizeE164Prichozi(to.trim());
}

function webhookUrlCandidates(req: Request): string[] {
  const out: string[] = [];
  const extra = Deno.env.get("TWILIO_SMS_WEBHOOK_URL")?.replace(/\/$/, "").trim();
  if (extra) {
    out.push(extra);
    out.push(`${extra}/`);
  }
  const base = Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "") ?? "";
  if (base) {
    out.push(`${base}/functions/v1/sms-incoming`);
    out.push(`${base}/functions/v1/sms-incoming/`);
  }
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "")
    .split(",")[0]
    .trim();
  const proto = (req.headers.get("x-forwarded-proto") ?? "https").split(",")[0].trim() || "https";
  if (host && !host.startsWith("127.") && host !== "localhost") {
    out.push(`${proto}://${host}/functions/v1/sms-incoming`);
    out.push(`${proto}://${host}/functions/v1/sms-incoming/`);
  }
  try {
    const u = new URL(req.url);
    if (u.hostname && u.hostname.length > 4 && u.pathname.includes("sms-incoming")) {
      const path = u.pathname.replace(/\/$/, "") || "/functions/v1/sms-incoming";
      out.push(`${u.protocol}//${u.host}${path}`);
    }
  } catch {
    /* ignore */
  }
  return [...new Set(out)];
}

async function validateTwilioSignature(
  authToken: string,
  signature: string,
  url: string,
  params: Record<string, string>
): Promise<boolean> {
  const sortedKeys = Object.keys(params).sort();
  const data = url + sortedKeys.map((k) => k + params[k]).join("");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(authToken),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  const computed = btoa(String.fromCharCode(...new Uint8Array(sig)));
  return stejneRetezce(computed, signature);
}

/** Porovnání v konstantním čase (podpis se nesmí dát hádat po znacích). */
function stejneRetezce(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let rozdil = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) rozdil |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return rozdil === 0;
}

async function signatureValid(
  authToken: string,
  signature: string,
  params: Record<string, string>,
  req: Request
): Promise<boolean> {
  if (!signature) return false;
  for (const url of webhookUrlCandidates(req)) {
    try {
      if (await validateTwilioSignature(authToken, signature, url, params)) return true;
    } catch {
      /* next candidate */
    }
  }
  console.error(
    "[sms-incoming] Twilio signature rejected for all URL candidates. Set TWILIO_SMS_WEBHOOK_URL in Edge secrets to the exact webhook URL from Twilio Console."
  );
  return false;
}

serve(async (req) => {
  if (req.method !== "POST") {
    return new Response(EMPTY_TWIML, { status: 200, headers: TWIML_HEADERS });
  }

  const authToken = Deno.env.get("TWILIO_AUTH_TOKEN");
  if (!authToken) {
    // Bez tokenu nejde ověřit podpis – nic se nezapíše. 503: Twilio to
    // zaloguje jako chybu webhooku (11200), takže výpadek nezapadne.
    console.error("[sms-incoming] TWILIO_AUTH_TOKEN chybí – zpráva se nezpracovala.");
    return new Response("Not configured", { status: 503 });
  }

  let bodyText: string;
  try {
    bodyText = await req.text();
  } catch {
    return new Response(EMPTY_TWIML, { status: 200, headers: TWIML_HEADERS });
  }

  const params: Record<string, string> = {};
  new URLSearchParams(bodyText).forEach((value, key) => {
    params[key] = value;
  });

  const signature = req.headers.get("X-Twilio-Signature") ?? "";
  const valid = await signatureValid(authToken, signature, params, req);
  if (!valid) {
    return new Response("Unauthorized", { status: 403 });
  }

  const toRaw = params.To?.trim() ?? "";
  const from = params.From?.trim();
  const messageBody = params.Body ?? "";
  const messageSid = params.MessageSid?.trim();
  const numMedia = params.NumMedia?.trim();

  if (numMedia && numMedia !== "0") {
    console.log("Incoming SMS has media, NumMedia:", numMedia);
  }

  if (!toRaw || !from) {
    return new Response(EMPTY_TWIML, { status: 200, headers: TWIML_HEADERS });
  }

  if (!messageSid) {
    console.error("[sms-incoming] chybí MessageSid – bez něj nejde zaručit idempotenci, zpráva se nezpracovala.");
    return new Response(EMPTY_TWIML, { status: 200, headers: TWIML_HEADERS });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const svc = createClient(supabaseUrl, serviceKey);

  /* Komu zpráva patří, rozhoduje DB atomicky (vazba → doručit; jinak
     zadržet). Žádný záložní odhad: při chybě se zpráva nezapíše nikomu
     a vrátí se 500, aby to bylo vidět v Twilio logu (11200) i v logu funkce. */
  const { data, error } = await svc.rpc("sms_prijmi", {
    p_sid: messageSid,
    p_to: normalizeOurNumber(toRaw),
    p_from: normalizeE164Prichozi(from),
    p_body: messageBody,
  });
  if (error) {
    console.error("[sms-incoming] sms_prijmi selhalo:", messageSid, error.message);
    // Pojistka: aspoň zadržet pro majitele aplikace – nikdy nedoručovat odhadem.
    const { error: zalohaErr } = await svc.from("sms_neprirazene").upsert({
      message_sid: messageSid,
      twilio_number: normalizeOurNumber(toRaw),
      customer_phone: normalizeE164Prichozi(from),
      body: messageBody,
      duvod: "chyba",
    }, { onConflict: "message_sid", ignoreDuplicates: true });
    if (zalohaErr) {
      console.error("[sms-incoming] ani zadržení se nepovedlo:", messageSid, zalohaErr.message);
      return new Response("Error", { status: 500 });
    }
    // Zpráva je bezpečně uložená mezi zadrženými – pro Twilio je vyřízená.
    return new Response(EMPTY_TWIML, { status: 200, headers: TWIML_HEADERS });
  }
  const vysledek = data as { vysledek?: string; duvod?: string } | null;
  if (vysledek?.vysledek === "zadrzeno") {
    console.warn("[sms-incoming] zpráva zadržena:", messageSid, vysledek.duvod);
  }

  return new Response(EMPTY_TWIML, { status: 200, headers: TWIML_HEADERS });
});
