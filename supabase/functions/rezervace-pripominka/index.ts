/**
 * Připomínka rezervace den před termínem (B3).
 *
 * Volá ji jen plánovač: pg_cron → rezervace_pripominka_tick() → pg_net,
 * POST { secret } s tajemstvím z Vaultu (rezervace_pripominka_cron_secret).
 *
 * Bere potvrzené rezervace servisů, které mají v Nastavení → Online
 * rezervace zapnutou připomínku, s termínem zítra (od 9:00 pražského času,
 * viz jeCasPripominky). Každou si nejdřív „zabere“ podmíněným updatem
 * pripominka_at (is null) – souběžný nebo opakovaný běh ji tak nepošle
 * podruhé. Výsledek se zapíše do bookings.oznameni (akce „pripomenuto“),
 * takže servis u rezervace vidí, jestli a kudy připomínka odešla.
 *
 *  - E-mail: resendFetch s pojistkou servisu (druh „rezervace“), bez
 *    volného textu z formuláře, s odkazem na změnu / zrušení termínu.
 *  - SMS: jen když servis zapnul i SMS, má modul SMS a aktivní číslo
 *    a zákazník má souhlas se servisními SMS. Stejné pořadí kontrol jako
 *    automatizace: předvolba → souhlas → balíček (rezervace kvóty) →
 *    vazba čísla → Twilio.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { tajnyKlic } from "../_shared/klice.ts";
import { resendFetch } from "../_shared/resend.ts";
import { zamceniServisu } from "../_shared/pristup.ts";
import { urlDorucenek } from "../_shared/smsDorucenky.ts";
import {
  dokonciRezervaciSms,
  hlaskaPredvolby,
  jeOdhlaseniTwilio,
  jePrvniZprava,
  normalizeE164,
  odesliSms,
  odmitnutiVazbou,
  poOdmitnutiTwilia,
  povolenaPredvolba,
  predvolbySms,
  rezervujSms,
  rozborSms,
  doplnkySmsZConfigu,
  type DoplnkySms,
  textProSms,
  vazbaProOdeslani,
  type SmsKlient,
  type SmsRpc,
} from "../_shared/sms.ts";
import type { KontaktServisu } from "../_shared/bookingMail.ts";
import type { StavKanalu, ZaznamOznameni } from "../_shared/rezervaceOznameni.ts";
import {
  htmlPripominky,
  jeCasPripominky,
  kontaktZConfigu,
  muzeZmenit,
  nastaveniZConfigu,
  odkazZmeny,
  predmetPripominky,
  smsPripominky,
  type NastaveniRezervaci,
  type ZaznamHistorie,
} from "../_shared/rezervaceServis.ts";

const json = (telo: unknown, status = 200) => new Response(JSON.stringify(telo), { status, headers: { "Content-Type": "application/json" } });
/** Na jeden běh – zbytek vezme příští hodina. */
const MAX_NA_BEH = 200;

async function overitTajemstvi(svc: SupabaseClient, secret: string): Promise<boolean> {
  const { data } = await svc.rpc("rezervace_pripominka_cron_secret");
  const ocekavane = typeof data === "string" ? data : "";
  if (!ocekavane || secret.length !== ocekavane.length) return false;
  let rozdil = 0;
  for (let i = 0; i < secret.length; i++) rozdil |= secret.charCodeAt(i) ^ ocekavane.charCodeAt(i);
  return rozdil === 0;
}

type Radek = {
  id: string;
  service_id: string;
  status: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  model_name: string | null;
  repair_name: string | null;
  repair_id: string | null;
  repair_ids: string[] | null;
  preferred_at: string;
  preferred_kdykoliv: boolean;
  created_at: string;
  zmena_token: string | null;
  historie: ZaznamHistorie[] | null;
  oznameni: ZaznamOznameni[] | null;
};

type Servis = { nastaveni: NastaveniRezervaci; kontakt: KontaktServisu; nazevSms: string; smsDoplnky: DoplnkySms; zamceno: boolean; sms: { cislo: string; druh?: string } | null | undefined };

/** SMS připomínka – vrací stav kanálu a případnou hlášku pro obsluhu. */
async function posliSms(svc: SupabaseClient, serviceId: string, servis: Servis, r: Radek): Promise<[StavKanalu, string | null]> {
  // Nárok na modul a aktivní číslo (jednou na servis za běh).
  if (servis.sms === undefined) {
    const { data: narok } = await svc.rpc("has_entitlement", { p_service_id: serviceId, p_module: "sms" });
    if (narok !== true) servis.sms = null;
    else {
      const { data } = await svc.from("service_phone_numbers").select("twilio_number, druh").eq("service_id", serviceId).eq("active", true).maybeSingle();
      const cislo = (data as { twilio_number?: string } | null)?.twilio_number;
      servis.sms = cislo ? { cislo, druh: (data as { druh?: string }).druh } : null;
    }
  }
  if (!servis.sms) return ["nedostupne", "SMS neodešla: servis nemá aktivní modul SMS s číslem."];
  const accountSid = Deno.env.get("TWILIO_ACCOUNT_SID");
  const authToken = Deno.env.get("TWILIO_AUTH_TOKEN");
  if (servis.sms.druh !== "iphone" && (!accountSid || !authToken)) return ["nedostupne", "SMS neodešla: odesílání SMS není nastavené."];
  if (!r.customer_phone) return ["bez_kontaktu", null];

  const to = normalizeE164(r.customer_phone);
  const predvolby = await predvolbySms(svc as unknown as SmsRpc, serviceId);
  if (!povolenaPredvolba(to, predvolby)) return ["nedostupne", `SMS neodešla: ${hlaskaPredvolby(predvolby)}`];
  const { data: smi, error: smiErr } = await svc.rpc("sms_smi_poslat", { p_service: serviceId, p_telefon: to, p_ucel: "servisni", p_odpoved: false });
  if (smiErr || !smi) return ["chyba", "SMS neodešla: souhlas zákazníka se nepodařilo ověřit."];
  if ((smi as { smi?: boolean }).smi !== true) return ["bez_souhlasu", "SMS neodešla: zákazník nemá souhlas se servisními SMS."];

  const rozbor = rozborSms(textProSms(smsPripominky(servis.kontakt, r.preferred_at, r.preferred_kdykoliv)), servis.nazevSms, await jePrvniZprava(svc, serviceId, to), { doplnky: servis.smsDoplnky, ucel: "servisni" });
  if (rozbor.prilisDlouha) return ["chyba", "SMS neodešla: text je příliš dlouhý."];
  // Klíč podle rezervace a termínu – opakovaný běh stejnou připomínku nezaplatí
  // dvakrát, ale po přesunu na jiný den nová připomínka odejde.
  const rez = await rezervujSms(svc as unknown as SmsKlient & SmsRpc, serviceId, rozbor.segmentu, `rez-pripominka-${r.id.replace(/-/g, "")}-${new Date(r.preferred_at).getTime()}`, "automatizace");
  if (rez.vysledek === "chyba") return ["chyba", "SMS neodešla: balíček SMS se nepodařilo ověřit."];
  if (rez.vysledek === "vycerpano") return ["nedostupne", `SMS neodešla: ${rez.zprava}`];
  if (rez.vysledek === "pojistka") return ["nedostupne", `SMS neodešla: ${rez.zprava}`];
  if (rez.vysledek === "bez_naroku") return ["nedostupne", "SMS neodešla: servis nemá modul SMS."];
  if (rez.vysledek !== "rezervovano") return ["nedostupne", "SMS se už odesílá."];
  const rezervaceId = rez.id;

  // Sdílené číslo: telefon s vazbou na jiný servis se nepřebírá.
  const vazba = await vazbaProOdeslani(svc as unknown as SmsRpc, serviceId, servis.sms.cislo, to);
  const zamitnuti = odmitnutiVazbou(vazba);
  if (zamitnuti) {
    await dokonciRezervaciSms(svc as unknown as SmsRpc, rezervaceId, "uvolneno", null, `Vazba čísla: ${zamitnuti.code}`);
    return ["nedostupne", `SMS neodešla: ${zamitnuti.error}`];
  }

  // Konverzace, ať je připomínka vidět v SMS chatu servisu.
  let conversationId: string | null = null;
  const { data: konv } = await svc.from("sms_conversations").select("id").eq("service_id", serviceId).eq("customer_phone", to).maybeSingle();
  if (konv) conversationId = (konv as { id: string }).id;
  else {
    const { data: nova, error } = await svc.from("sms_conversations")
      .insert({ service_id: serviceId, customer_phone: to, customer_name: r.customer_name?.trim().slice(0, 200) || null })
      .select("id").single();
    if (error || !nova) {
      await dokonciRezervaciSms(svc as unknown as SmsRpc, rezervaceId, "uvolneno", null, "Konverzaci se nepodařilo založit.");
      await poOdmitnutiTwilia(svc as unknown as SmsRpc, serviceId, servis.sms.cislo, to, vazba, null);
      return ["chyba", "SMS neodešla: konverzaci se nepodařilo založit."];
    }
    conversationId = (nova as { id: string }).id;
  }

  const statusCallback = urlDorucenek({ zUrl: Deno.env.get("TWILIO_STATUS_CALLBACK_URL"), supabaseUrl: Deno.env.get("SUPABASE_URL") });
  const odeslani = await odesliSms(svc as unknown as SmsRpc, servis.sms.druh, { serviceId, rezervaceId, accountSid, authToken, from: servis.sms.cislo, to, body: rozbor.text, statusCallback });
  if (odeslani.vysledek === "nejiste") {
    // Mohla odejít – neopakuje se, kvóta zůstává započítaná.
    await dokonciRezervaciSms(svc as unknown as SmsRpc, rezervaceId, "nejiste", null, odeslani.chyba);
    return ["odeslano", "SMS možná odešla (operátor neodpověděl včas)."];
  }
  if (odeslani.vysledek === "odmitnuto") {
    await dokonciRezervaciSms(svc as unknown as SmsRpc, rezervaceId, "uvolneno", null, `Twilio ${odeslani.httpStatus}: ${odeslani.zprava}`);
    await poOdmitnutiTwilia(svc as unknown as SmsRpc, serviceId, servis.sms.cislo, to, vazba, odeslani.code);
    return [jeOdhlaseniTwilio(odeslani.code) ? "bez_souhlasu" : "chyba", "SMS neodešla: operátor ji odmítl."];
  }
  await dokonciRezervaciSms(svc as unknown as SmsRpc, rezervaceId, "odeslano", odeslani.sid);
  await svc.from("sms_messages").insert({
    conversation_id: conversationId, direction: "outbound", body: rozbor.text, twilio_sid: odeslani.sid, status: odeslani.status, sms_rezervace_id: rezervaceId,
  });
  return ["odeslano", null];
}

serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Podporováno je jen POST" }, 405);
  const svc = createClient(Deno.env.get("SUPABASE_URL")!, tajnyKlic()!, { auth: { persistSession: false } });
  let telo: Record<string, unknown> = {};
  try {
    telo = await req.json();
  } catch { /* prázdné tělo = neověřeno */ }
  if (typeof telo.secret !== "string" || !telo.secret || !(await overitTajemstvi(svc, telo.secret))) return json({ error: "Unauthorized" }, 401);

  const ted = new Date();
  // Jen servisy se zapnutou připomínkou: rezervace těch ostatních se nikdy
  // nezaberou a při větším počtu by zaplnily celý běh každou hodinu znovu.
  const { data: zapnute, error: nastErr } = await svc
    .from("service_settings")
    .select("service_id")
    .eq("config->rezervace->>zapnuto", "true")
    .eq("config->rezervace->>pripominka", "true");
  if (nastErr) {
    console.error("[rezervace-pripominka] nastavení", nastErr.message);
    return json({ error: "Načtení nastavení selhalo" }, 500);
  }
  const servisyId = (zapnute ?? []).map((z: { service_id: string }) => z.service_id);
  if (servisyId.length === 0) return json({ ok: true, odeslano: 0, preskoceno: 0 });

  const { data, error } = await svc
    .from("bookings")
    .select("id, service_id, status, customer_name, customer_phone, customer_email, model_name, repair_name, repair_id, repair_ids, preferred_at, preferred_kdykoliv, created_at, zmena_token, historie, oznameni")
    .eq("status", "confirmed")
    .in("service_id", servisyId)
    .is("pripominka_at", null)
    .gte("preferred_at", new Date(ted.getTime() + 3 * 60 * 60_000).toISOString())
    .lte("preferred_at", new Date(ted.getTime() + 48 * 60 * 60_000).toISOString())
    .order("preferred_at")
    .limit(MAX_NA_BEH);
  if (error) {
    console.error("[rezervace-pripominka] načtení", error.message);
    return json({ error: "Načtení rezervací selhalo" }, 500);
  }

  const servisy = new Map<string, Servis>();
  const vysledek = { odeslano: 0, preskoceno: 0 };
  for (const r of (data ?? []) as Radek[]) {
    if (!jeCasPripominky(r.preferred_at, ted)) { vysledek.preskoceno++; continue; }
    let servis = servisy.get(r.service_id);
    if (!servis) {
      const [{ data: s }, { data: nast }, zamceni] = await Promise.all([
        svc.from("services").select("name, active").eq("id", r.service_id).maybeSingle(),
        svc.from("service_settings").select("config").eq("service_id", r.service_id).maybeSingle(),
        zamceniServisu(svc, r.service_id),
      ]);
      const config = ((nast as { config?: unknown } | null)?.config ?? {}) as Record<string, unknown>;
      const kontakt = kontaktZConfigu(config, (s as { name?: unknown } | null)?.name);
      servis = {
        nastaveni: nastaveniZConfigu(config.rezervace),
        kontakt,
        nazevSms: kontakt.name ?? "Servis",
        smsDoplnky: doplnkySmsZConfigu(config),
        zamceno: zamceni.zamceno || (s as { active?: boolean } | null)?.active === false,
        sms: undefined,
      };
      servisy.set(r.service_id, servis);
    }
    // Servis připomínky nemá zapnuté (nebo rezervace vypnul) – nezabírat, ať platí, když je zapne.
    if (!servis.nastaveni.zapnuto || !servis.nastaveni.pripominka || servis.zamceno) { vysledek.preskoceno++; continue; }

    // Zabrat rezervaci – jen jeden běh ji zpracuje.
    const { data: zabrano } = await svc.from("bookings").update({ pripominka_at: ted.toISOString() })
      .eq("id", r.id).eq("status", "confirmed").is("pripominka_at", null).eq("preferred_at", r.preferred_at).select("id");
    if (!zabrano || zabrano.length === 0) { vysledek.preskoceno++; continue; }

    const poznamky: string[] = [];
    // E-mail
    let email: StavKanalu = "bez_kontaktu";
    const adresa = r.customer_email?.trim() ?? "";
    if (adresa && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adresa)) {
      const key = Deno.env.get("RESEND_API_KEY")?.trim();
      if (!key) {
        email = "nedostupne";
        poznamky.push("E-mail neodešel: odesílání e-mailů není nastavené.");
      } else {
        const odkaz = r.zmena_token && muzeZmenit(r, ted, servis.nastaveni.do).ok ? odkazZmeny(r.zmena_token) : null;
        try {
          const from = Deno.env.get("RESEND_FROM_EMAIL")?.trim() || "Jobi <onboarding@resend.dev>";
          const odp = await resendFetch({
            method: "POST",
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              from,
              to: [adresa],
              reply_to: servis.kontakt.email ?? undefined,
              subject: predmetPripominky(servis.kontakt),
              html: htmlPripominky(servis.kontakt, { ...r, oprava_z_ceniku: !!r.repair_id || (r.repair_ids ?? []).length > 0 }, odkaz),
            }),
          }, { svc, serviceId: r.service_id, druh: "rezervace" });
          email = odp.ok ? "odeslano" : "chyba";
          if (!odp.ok) poznamky.push(odp.status === 429 ? "E-mail neodešel: denní pojistka e-mailů servisu." : "E-mail se nepodařilo odeslat.");
        } catch {
          email = "chyba";
          poznamky.push("E-mail se nepodařilo odeslat.");
        }
      }
    }
    // SMS
    let sms: StavKanalu = "nepozadano";
    if (servis.nastaveni.pripominkaSms) {
      try {
        const [stav, pozn] = await posliSms(svc, r.service_id, servis, r);
        sms = stav;
        if (pozn) poznamky.push(pozn);
      } catch (e) {
        console.error("[rezervace-pripominka] SMS", r.id, e);
        sms = "chyba";
        poznamky.push("SMS se nepodařilo odeslat.");
      }
    }
    if (email === "odeslano" || sms === "odeslano") vysledek.odeslano++;
    const zaznam: ZaznamOznameni = { akce: "pripomenuto", at: ted.toISOString(), termin: r.preferred_at, email, sms, ...(poznamky.length ? { pozn: poznamky.join(" ") } : {}) };
    await svc.from("bookings").update({ oznameni: [...(r.oznameni ?? []), zaznam] }).eq("id", r.id);
  }
  return json({ ok: true, ...vysledek });
});
