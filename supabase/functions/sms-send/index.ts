/**
 * Edge Function: sms-send
 * Send an SMS via Twilio. Caller must be a member of the service.
 * POST body: { service_id, to (E.164), body, ticket_id?, idempotency_key? }
 * idempotency_key: stejný při opakování téhož odeslání → zpráva neodejde dvakrát.
 * nahrada { id, cesta: "iphone" | "jobi", potvrzeno? }: místo `to` a `body` pošle znovu
 * neodeslanou zprávu z iPhonu (smsNahrada.ts). Platí všechny kontroly běžné zprávy.
 *
 * Píše-li se z aplikace Jobi SMS, je volajícím spárovaný iPhone, ne uživatel:
 * { klic_brany, konverzace | zakazka, body, idempotency_key }. Servis, příjemce
 * i zakázku vrátí databáze (sms_app_prijemce: zapnutý přepínač, servis a pobočka
 * telefonu); co by poslal telefon, se nebere. Zbytek kontrol je společný.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { HLASKA_IPHONE_NESPAROVANY, SMS_MAX_BODY_LENGTH, cisloProOdeslani, dokonciRezervaciSms, jeOdhlaseniTwilio, normalizeE164, odesliSms, odmitnutiVazbou, poOdmitnutiTwilia, rezervujSms, vazbaProOdeslani, rozborSms, hlaskaPrilisDlouha, jePrvniZprava, smsNastaveniServisu, HLASKA_ODHLASENO, hlaskaPredvolby, povolenaPredvolba, predvolbySms, type SmsKlient, type SmsRpc } from "../_shared/sms.ts";
import { zamceniServisu, statusZamceni, mfaChybi, odpovedMfa } from "../_shared/pristup.ts";
import { zapisChybu } from "../_shared/chyby.ts";
import { urlDorucenek } from "../_shared/smsDorucenky.ts";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";
import { klicNahrady, odmitnutiNahrady, zadostONahradu } from "../_shared/smsNahrada.ts";
import { prijemceTelefonu, type KlientPrijemce } from "../_shared/smsTelefon.ts";
import { HLASKA_CIZI_POBOCKA, smiPsatKZakazce, zakazkyKOvereni, type KlientUzivatele, type KlientZakazek } from "../_shared/smsPristupZakazky.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ error: "Method not allowed" }),
      { status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const jsonHeaders = { ...corsHeaders, "Content-Type": "application/json" };

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = verejnyKlic()!;
    const serviceKey = tajnyKlic()!;
    const body = await req.json().catch(() => ({}));

    let serviceId = body?.service_id?.trim?.();
    let to = body?.to?.trim?.();
    let messageBody = body?.body;
    let ticketId = body?.ticket_id?.trim?.() || null;
    let customerName =
      typeof body?.customer_name === "string" ? body.customer_name.trim().slice(0, 200) || null : null;

    // Kdo píše: přihlášený uživatel, nebo spárovaný telefon (pak je uzivatel null).
    let uzivatel: { id: string; klient: SupabaseClient } | null = null;
    let pobockaTelefonu: string | null = null;
    if (body?.klic_brany !== undefined) {
      const p = await prijemceTelefonu(createClient(supabaseUrl, serviceKey) as unknown as KlientPrijemce, body);
      if (!p.ok) return new Response(JSON.stringify(p.telo), { status: p.status, headers: jsonHeaders });
      ({ serviceId, to, ticketId, customerName, pobocka: pobockaTelefonu } = p);
    } else {
      const authHeader = req.headers.get("Authorization") ?? req.headers.get("authorization") ?? "";
      if (!authHeader.startsWith("Bearer ")) {
        return new Response(
          JSON.stringify({ error: "Missing or invalid authorization header" }),
          { status: 401, headers: jsonHeaders }
        );
      }
      const token = authHeader.replace(/^Bearer\s+/i, "").trim();
      const userClient = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false },
      });
      const { data: userRes, error: userErr } = await userClient.auth.getUser();
      if (userErr || !userRes?.user) {
        return new Response(
          JSON.stringify({ error: "Unauthorized", detail: userErr?.message }),
          { status: 401, headers: jsonHeaders }
        );
      }
      if (mfaChybi(req, userRes?.user)) return odpovedMfa(corsHeaders);
      uzivatel = { id: userRes.user.id, klient: userClient };
    }
    const userId = uzivatel?.id;

    // Náhrada neodeslané zprávy: text, příjemce i zakázka se berou z databáze,
    // a to klientem uživatele – cizí servis ani cizí pobočka zprávu nenajdou.
    const nahrada = uzivatel ? zadostONahradu(body) : undefined;
    if (nahrada === null || (nahrada && !serviceId)) {
      return new Response(JSON.stringify({ error: "Invalid field: nahrada" }), { status: 400, headers: jsonHeaders });
    }
    if (nahrada && uzivatel) {
      const { data: puvodni, error: puvodniErr } = await uzivatel.klient
        .from("sms_messages")
        .select("body, status, chyba_kod, sms_conversations!inner(service_id, customer_phone, ticket_id)")
        .eq("id", nahrada.id)
        .eq("direction", "outbound")
        .eq("sms_conversations.service_id", serviceId)
        .maybeSingle();
      if (puvodniErr) {
        return new Response(JSON.stringify({ error: "Zprávu teď nejde odeslat. Zkuste to prosím za chvíli." }), { status: 503, headers: jsonHeaders });
      }
      if (!puvodni) {
        return new Response(JSON.stringify({ error: "Původní zpráva neexistuje, nebo k ní nemáte přístup.", code: "nenalezeno" }), { status: 404, headers: jsonHeaders });
      }
      const nejde = odmitnutiNahrady(nahrada, puvodni.status, puvodni.chyba_kod);
      if (nejde) return new Response(JSON.stringify(nejde), { status: 409, headers: jsonHeaders });
      const konverzace = puvodni.sms_conversations as unknown as { customer_phone: string; ticket_id: string | null };
      to = konverzace.customer_phone;
      messageBody = puvodni.body;
      ticketId = konverzace.ticket_id;
    }

    if (!serviceId || !to) {
      return new Response(
        JSON.stringify({ error: "Missing required fields: service_id, to" }),
        { status: 400, headers: jsonHeaders }
      );
    }
    if (messageBody == null || typeof messageBody !== "string") {
      return new Response(
        JSON.stringify({ error: "Missing or invalid field: body" }),
        { status: 400, headers: jsonHeaders }
      );
    }
    if (messageBody.length > SMS_MAX_BODY_LENGTH) {
      return new Response(
        JSON.stringify({ error: `Zpráva je příliš dlouhá (nejvýš ${SMS_MAX_BODY_LENGTH} znaků).` }),
        { status: 400, headers: jsonHeaders }
      );
    }

    to = normalizeE164(to);

    const svc = createClient(supabaseUrl, serviceKey);

    // Check membership the same way the client does: can the user see service_phone_numbers for this service?
    // (RLS on service_phone_numbers requires membership, so this is consistent with the app.)
    // Telefon svůj servis už prokázal klíčem, u něj jde jen o to, jestli má servis číslo.
    const { data: hlavniCislo, error: phoneErr } = await (uzivatel?.klient ?? svc)
      .from("service_phone_numbers")
      .select("id")
      .eq("service_id", serviceId)
      .eq("active", true)
      .maybeSingle();

    if (phoneErr || !hlavniCislo) {
      return new Response(
        JSON.stringify({
          error: "SMS nejsou v tomto servisu zapnuté, nebo k němu nemáte přístup.",
        }),
        { status: 403, headers: jsonHeaders }
      );
    }

    // Jen povolené předvolby (výchozí +420 a +421) – nález S7.
    const predvolby = await predvolbySms(svc as unknown as SmsRpc, serviceId);
    if (!povolenaPredvolba(to, predvolby)) {
      return new Response(
        JSON.stringify({ error: hlaskaPredvolby(predvolby), code: "predvolba" }),
        { status: 400, headers: jsonHeaders },
      );
    }

    // Ukázková zakázka z Prvních kroků: SMS se k ní nikdy neposílá (ani na
    // ručně zadané číslo). Databáze to hlídá i u konverzace, tady se to ale
    // zastaví dřív, než se rezervuje kvóta nebo cokoli odejde.
    if (ticketId) {
      const { data: ukazka } = await svc.from("tickets").select("id").eq("id", ticketId).eq("ukazka", true).maybeSingle();
      if (ukazka) {
        return new Response(
          JSON.stringify({ error: "Ukázková zakázka – SMS se k ní neposílají.", code: "ukazka" }),
          { status: 409, headers: jsonHeaders }
        );
      }
    }

    // Pobočka: člen omezený na pobočky smí psát jen k zakázkám, které vidí
    // (stejné pravidlo jako RLS zakázek). Ověřuje se zakázka z požadavku
    // i ta, ke které už je konverzace s tímhle číslem – jinak by šlo psát do
    // vlákna cizí pobočky jen podle telefonu. Před rezervací kvóty, ať
    // odmítnutí nic nestojí. Majitel, admin a zakázky bez pobočky jako dřív.
    // Telefonu zakázku i konverzaci ověřila databáze podle jeho pobočky (sms_app_prijemce).
    if (uzivatel) {
      const { data: konv, error: konvErr } = await svc
        .from("sms_conversations")
        .select("ticket_id")
        .eq("service_id", serviceId)
        .eq("customer_phone", to)
        .maybeSingle();
      if (konvErr) {
        return new Response(JSON.stringify({ error: "Zprávu teď nejde odeslat: nepodařilo se ověřit přístup k zakázce. Zkuste to prosím za chvíli." }), { status: 503, headers: jsonHeaders });
      }
      for (const t of zakazkyKOvereni(ticketId, (konv as { ticket_id?: string | null } | null)?.ticket_id ?? null)) {
        const pristup = await smiPsatKZakazce(svc as unknown as KlientZakazek, uzivatel.klient as unknown as KlientUzivatele, serviceId, t);
        if (pristup === "chyba") {
          return new Response(JSON.stringify({ error: "Zprávu teď nejde odeslat: nepodařilo se ověřit přístup k zakázce. Zkuste to prosím za chvíli." }), { status: 503, headers: jsonHeaders });
        }
        if (pristup === "ne") {
          return new Response(JSON.stringify({ error: HLASKA_CIZI_POBOCKA, code: "pobocka" }), { status: 403, headers: jsonHeaders });
        }
      }
    }

    // Nárok na modul SMS. Kontrola členství výš nestačí – schování modulu
    // v UI obejde každý, kdo si otevře vývojářské nástroje a zavolá tuhle
    // funkci přímo. Placený modul se proto ověřuje tady, na serveru.
    // Vypnutý servis neodesílá nic – edge funkce běží pod service_role, takže
    // databázová hradba z 11. 9. na ni neplatí.
    // Navíc: bez platného přístupu (konec předplatného, servis nad limitem
    // tarifu, pozastavený člen) se neposílá ani s ručním nárokem na SMS.
    const zamceni = await zamceniServisu(svc, serviceId, userId);
    if (zamceni.zamceno) {
      const duvod = zamceni.duvod === "Servis je vypnutý." ? "Servis je dočasně vypnutý, zprávy z něj neodcházejí." : zamceni.duvod;
      return new Response(JSON.stringify({ error: duvod }), { status: statusZamceni(zamceni), headers: jsonHeaders });
    }

    const { data: hasSms, error: entErr } = await svc.rpc("has_entitlement", {
      p_service_id: serviceId,
      p_module: "sms",
    });
    if (entErr || hasSms !== true) {
      return new Response(
        JSON.stringify({
          error: "Modul SMS není pro tento servis aktivní.",
          detail: entErr?.message ?? "Chybí platný nárok na modul sms.",
        }),
        { status: 403, headers: jsonHeaders }
      );
    }

    // Číslo podle pobočky zakázky; odpověď z čísla, na které zákazník psal.
    let odesilatel = await cisloProOdeslani(svc as unknown as SmsRpc, serviceId, { telefon: to, ticketId, odpoved: true });
    if (nahrada?.cesta === "jobi") {
      // Hlavní číslo Jobi, nebo to, které servis měl před přepnutím na iPhone.
      const { data: cisloJobi, error: cisloErr } = await svc.rpc("sms_cislo_jobi", { p_service_id: serviceId });
      if (!cisloErr && !cisloJobi) {
        return new Response(JSON.stringify({ error: "Servis nemá číslo jobi, ze kterého by zpráva mohla odejít.", code: "bez_cisla_jobi" }), { status: 409, headers: jsonHeaders });
      }
      odesilatel = cisloErr ? "chyba" : { cislo: cisloJobi as string, druh: "twilio" };
    } else if (nahrada && odesilatel && odesilatel !== "chyba" && odesilatel.druh !== "iphone") {
      // „Poslat znovu“ slibuje vlastní číslo; na číslo Jobi se nikdy nepřepne samo.
      return new Response(JSON.stringify({ error: HLASKA_IPHONE_NESPAROVANY, code: "iphone_nesparovany" }), { status: 409, headers: jsonHeaders });
    }
    if (odesilatel === "chyba" || !odesilatel) {
      await zapisChybu(svc, "sms-send", "cislo", "Nepodařilo se vybrat číslo pro odeslání.", { serviceId, userId: userId });
      return new Response(JSON.stringify({ error: "Zprávu teď nejde odeslat. Zkuste to prosím za chvíli." }), { status: 503, headers: jsonHeaders });
    }

    const accountSid = Deno.env.get("TWILIO_ACCOUNT_SID");
    const authToken = Deno.env.get("TWILIO_AUTH_TOKEN");
    const iphone = odesilatel.druh === "iphone";
    if (!iphone && (!accountSid || !authToken)) {
      await zapisChybu(svc, "sms-send", "konfigurace", "Chybí přístup k Twiliu (secrets).", { serviceId, userId: userId });
      return new Response(
        JSON.stringify({ error: "Odesílání SMS teď není dostupné, ozvěte se podpoře jobi." }),
        { status: 503, headers: jsonHeaders }
      );
    }

    /* Balíček SMS: atomická rezervace pod zámkem servisu (sms_rezervuj).
       Dřív se spotřeba jen přečetla a dvě souběžná odeslání (chat
       + automatizace) prošla obě nad strop.

       Idempotence: klient posílá `idempotency_key` (stejný při opakování
       téhož odeslání). Opakovaný požadavek pak zprávu znovu neodešle.
       Starší klient klíč neposílá – chová se jako dřív (každý požadavek
       je nové odeslání), jen už nepřetáhne strop. */
    // Sdílené číslo platformy: zpráva musí říct, který servis píše, a první
    // zpráva zákazníkovi i jak se odhlásit. Segmenty až z výsledného textu.
    // Podpis a dovětek jde u servisních zpráv vypnout/upravit (Nastavení → SMS).
    const [{ nazev: nazevServisu, doplnky }, prvniZprava] = await Promise.all([
      smsNastaveniServisu(svc, serviceId),
      jePrvniZprava(svc, serviceId, to),
    ]);
    const rozbor = rozborSms(messageBody, nazevServisu, prvniZprava, { doplnky, ucel: "servisni", diakritika: iphone });
    if (rozbor.prilisDlouha) {
      // Nezkracuje se – obsluha musí text upravit sama.
      return new Response(
        JSON.stringify({ error: hlaskaPrilisDlouha(rozbor), code: "prilis_dlouha", znaku: rozbor.znaku, segmentu: rozbor.segmentu }),
        { status: 400, headers: jsonHeaders },
      );
    }

    // Komunikační preference zákazníka (sms_souhlasy). Ruční zpráva z chatu
    // je servisní a potřebuje výslovný souhlas; bez něj (nebo po odvolání,
    // ne po STOP) jen přímá odpověď na zprávu, kterou zákazník sám poslal
    // za posledních 24 h. Chyba ověření = neposílat.
    const { data: smi, error: smiErr } = await svc.rpc("sms_smi_poslat", {
      p_service: serviceId, p_telefon: to, p_ucel: "servisni", p_odpoved: true,
    });
    if (smiErr || !smi) {
      await zapisChybu(svc, "sms-send", "souhlas", "Komunikační preference se nepodařilo ověřit.", { serviceId, userId: userId, detail: { kod: smiErr?.code } });
      return new Response(JSON.stringify({ error: "Zprávu teď nejde odeslat: nepodařilo se ověřit souhlas zákazníka. Zkuste to prosím za chvíli." }), { status: 503, headers: jsonHeaders });
    }
    if ((smi as { smi?: boolean }).smi !== true) {
      const duvod = (smi as { duvod?: string }).duvod === "bez_souhlasu" ? "bez_souhlasu" : "odvolano";
      return new Response(
        JSON.stringify({
          error: duvod === "bez_souhlasu"
            ? "Zákazník nemá zaznamenaný souhlas se servisními SMS. Zaznamenejte ho (příjem zakázky, karta zákazníka) nebo odpovídejte jen na jeho vlastní zprávu do 24 h."
            : "Zákazník servisní SMS odvolal. Zprávu lze poslat jen jako odpověď na jeho vlastní zprávu (do 24 h), po STOP vůbec.",
          code: duvod,
        }),
        { status: 409, headers: jsonHeaders },
      );
    }

    const textProOdeslani = rozbor.text;
    const potreba = rozbor.segmentu;
    const klicKlienta = typeof body?.idempotency_key === "string" && /^[A-Za-z0-9_-]{8,100}$/.test(body.idempotency_key)
      ? body.idempotency_key
      : null;
    const klic = nahrada ? klicNahrady(nahrada.id) : `chat:${klicKlienta ?? crypto.randomUUID()}`;
    const rezervace = await rezervujSms(svc as unknown as SmsKlient & SmsRpc, serviceId, potreba, klic, "chat", undefined, iphone);
    if (rezervace.vysledek === "chyba") {
      // Rozbité počítadlo neznamená „posílej“ (fail closed).
      await zapisChybu(svc, "sms-send", "rezervace", "Rezervace balíčku SMS selhala.", { serviceId, userId: userId });
      return new Response(
        JSON.stringify({ error: "Zprávu teď nejde odeslat: nepodařilo se ověřit balíček SMS. Zkuste to prosím za chvíli." }),
        { status: 503, headers: jsonHeaders },
      );
    }
    if (rezervace.vysledek === "pojistka") {
      // Vypínač nebo strop platformy (Owner → Provoz → Pojistky). Zastavení je
      // zapsané v pojistky_udalosti a hlídá ho alerts-check.
      return new Response(
        JSON.stringify({ error: rezervace.zprava, code: "pojistka", duvod: rezervace.duvod }),
        { status: 429, headers: jsonHeaders },
      );
    }
    if (rezervace.vysledek === "bez_naroku") {
      return new Response(JSON.stringify({ error: "Modul SMS není pro tento servis aktivní." }), { status: 403, headers: jsonHeaders });
    }
    if (rezervace.vysledek === "vycerpano") {
      return new Response(
        JSON.stringify({ error: rezervace.zprava, quota_exceeded: true, used: rezervace.spotrebovano, limit: rezervace.limit }),
        { status: 402, headers: jsonHeaders },
      );
    }
    if (rezervace.vysledek === "uz_odeslano") {
      // Opakovaný požadavek: zpráva už odešla, vrátí se původní výsledek.
      const { data: puvodni } = await svc.from("sms_messages").select("id, conversation_id").eq("sms_rezervace_id", rezervace.id).maybeSingle();
      return new Response(
        JSON.stringify({ message_id: puvodni?.id ?? null, conversation_id: puvodni?.conversation_id ?? null, twilio_sid: rezervace.twilio_sid ?? null, opakovani: true }),
        { status: 200, headers: jsonHeaders },
      );
    }
    if (rezervace.vysledek === "probiha") {
      return new Response(JSON.stringify({ error: "Tahle zpráva se právě odesílá." }), { status: 409, headers: jsonHeaders });
    }
    if (rezervace.vysledek === "nejiste") {
      return new Response(
        JSON.stringify({ error: "U předchozího pokusu o odeslání není jisté, jestli zpráva odešla. Znovu ji neposíláme, aby zákazník nedostal dvě – zkontrolujte chat." }),
        { status: 409, headers: jsonHeaders },
      );
    }
    const rezervaceId = rezervace.id;

    /* Sdílené číslo: smí tenhle servis psát na tenhle telefon? Telefon, který
       má vazbu na jiný servis, se nikdy nepřevezme – odpovědi by šly jinam.
       Hláška nic neprozradí o druhém servisu (code kolize_cisla). */
    const vazba = await vazbaProOdeslani(svc as unknown as SmsRpc, serviceId, odesilatel.cislo, to);
    const zamitnuti = odmitnutiVazbou(vazba);
    if (zamitnuti) {
      await dokonciRezervaciSms(svc, rezervaceId, "uvolneno", null, `Vazba čísla: ${zamitnuti.code}`);
      if (zamitnuti.status >= 500) {
        await zapisChybu(svc, "sms-send", "vazba", "Ověření vazby sdíleného čísla selhalo.", { serviceId, userId: userId, detail: { status: zamitnuti.status } });
      }
      return new Response(JSON.stringify({ error: zamitnuti.error, code: zamitnuti.code }), { status: zamitnuti.status, headers: jsonHeaders });
    }

    // Find or create conversation
    let conversationId: string;
    const { data: existingConv } = await svc
      .from("sms_conversations")
      .select("id")
      .eq("service_id", serviceId)
      .eq("customer_phone", to)
      .maybeSingle();

    if (existingConv) {
      conversationId = existingConv.id;
      const updates: Record<string, unknown> = {};
      if (ticketId) updates.ticket_id = ticketId;
      if (customerName) {
        const { data: cn } = await svc.from("sms_conversations").select("customer_name").eq("id", conversationId).maybeSingle();
        if (cn && !(cn as { customer_name?: string }).customer_name?.trim()) {
          updates.customer_name = customerName;
        }
      }
      if (Object.keys(updates).length > 0) {
        await svc.from("sms_conversations").update(updates).eq("id", conversationId);
      }
    } else {
      const { data: newConv, error: insertConvErr } = await svc
        .from("sms_conversations")
        .insert({
          service_id: serviceId,
          customer_phone: to,
          ticket_id: ticketId,
          customer_name: customerName,
        })
        .select("id")
        .single();
      if (insertConvErr || !newConv) {
        // Nic neodešlo – kvóta se vrací, nová vazba se ruší.
        await dokonciRezervaciSms(svc, rezervaceId, "uvolneno", null, "Konverzaci se nepodařilo založit.");
        await poOdmitnutiTwilia(svc as unknown as SmsRpc, serviceId, odesilatel.cislo, to, vazba, null);
        await zapisChybu(svc, "sms-send", "konverzace", "Konverzaci se nepodařilo založit.", { serviceId, userId: userId, detail: { kod: insertConvErr?.code } });
        return new Response(
          JSON.stringify({ error: "Zpráva neodešla: konverzaci se nepodařilo založit. Zkuste to prosím znovu." }),
          { status: 500, headers: jsonHeaders }
        );
      }
      conversationId = newConv.id;
    }

    // Doručenky: Twilio bude hlásit sent / delivered / undelivered do sms-status.
    const statusCallback = urlDorucenek({ zUrl: Deno.env.get("TWILIO_STATUS_CALLBACK_URL"), supabaseUrl });
    const odeslani = await odesliSms(svc as unknown as SmsRpc, odesilatel.druh, { serviceId, rezervaceId, accountSid, authToken, from: odesilatel.cislo, to, body: textProOdeslani, statusCallback });

    if (odeslani.vysledek === "nejiste") {
      // Zpráva mohla odejít: kvóta zůstává započítaná a stejný klíč ji znovu nepošle.
      await dokonciRezervaciSms(svc, rezervaceId, "nejiste", null, odeslani.chyba);
      await zapisChybu(svc, "sms-send", "twilio_nejiste", iphone ? "Fronta pro iPhone neodpověděla." : "Twilio neodpověděl včas.", { serviceId, userId: userId });
      return new Response(
        JSON.stringify({ error: "Odeslání se nepodařilo potvrdit včas. Zpráva možná odešla – neposílejte ji hned znovu, zkontrolujte chat.", detail: odeslani.chyba, uncertain: true }),
        { status: 504, headers: jsonHeaders },
      );
    }

    if (odeslani.vysledek === "odmitnuto") {
      // Twilio zprávu jistě nepřijal – kvóta se vrací.
      await dokonciRezervaciSms(svc, rezervaceId, "uvolneno", null, `Twilio ${odeslani.httpStatus}: ${odeslani.zprava}`);
      const code = odeslani.code;
      await poOdmitnutiTwilia(svc as unknown as SmsRpc, serviceId, odesilatel.cislo, to, vazba, code);
      if (jeOdhlaseniTwilio(code)) {
        return new Response(JSON.stringify({ error: HLASKA_ODHLASENO, code: "odhlaseno" }), { status: 409, headers: jsonHeaders });
      }
      if (code === "iphone_nesparovany") {
        return new Response(JSON.stringify({ error: odeslani.zprava, code }), { status: 409, headers: jsonHeaders });
      }
      if (code === 21211) {
        return new Response(
          JSON.stringify({ error: "Telefonní číslo není platné.", code }),
          { status: 400, headers: jsonHeaders }
        );
      }
      // Odhlášení (409) a neplatné číslo (400) jsou běžný provoz, tohle už ne.
      await zapisChybu(svc, "sms-send", "twilio", "Twilio zprávu odmítl.", { serviceId, userId: userId, detail: { status: odeslani.httpStatus, kod: typeof code === "number" ? code : undefined } });
      // Text od Twilia je anglicky a pro správce – zůstává u rezervace a v logu, obsluze stačí kód.
      console.error("[sms-send] Twilio odmítl:", odeslani.httpStatus, code ?? "bez kódu");
      return new Response(
        JSON.stringify({
          error: `Operátor zprávu odmítl${typeof code === "number" ? ` (kód ${code})` : ""}. Zkontrolujte číslo zákazníka nebo mu zavolejte.`,
          code,
        }),
        { status: 502, headers: jsonHeaders }
      );
    }

    const twilioSid = odeslani.sid;
    await dokonciRezervaciSms(svc, rezervaceId, "odeslano", twilioSid);

    const { data: msgRow, error: msgErr } = await svc
      .from("sms_messages")
      .insert({
        conversation_id: conversationId,
        direction: "outbound",
        body: textProOdeslani,
        twilio_sid: twilioSid,
        status: odeslani.status,
        sms_rezervace_id: rezervaceId,
        // Kdo a ke které zakázce; u telefonu jen pobočka, člověka neznáme.
        zakazka_id: ticketId,
        ...(uzivatel ? { poslal: uzivatel.id, poslal_jak: "clovek" } : { poslal_jak: "telefon", poslal_telefon: pobockaTelefonu }),
        ...(nahrada ? { nahrazuje_id: nahrada.id } : {}),
      })
      // status: doručenka mohla přijít dřív než zápis (trigger ji převezme).
      .select("id, status")
      .single();

    if (msgErr) {
      await zapisChybu(svc, "sms-send", "ulozeni", "SMS odešla, ale neuložila se do chatu.", { serviceId, userId: userId, detail: { kod: msgErr.code } });
      return new Response(
        JSON.stringify({
          // `odeslano`: klient text nevrátí do pole, jinak by ho obsluha poslala podruhé.
          error: "SMS zákazníkovi odešla, jen se neuložila do chatu. Neposílejte ji znovu.",
          odeslano: true,
          twilio_sid: twilioSid,
        }),
        { status: 500, headers: jsonHeaders }
      );
    }

    return new Response(
      JSON.stringify({
        message_id: msgRow.id,
        conversation_id: conversationId,
        twilio_sid: twilioSid,
        status: msgRow.status ?? odeslani.status,
      }),
      { status: 200, headers: jsonHeaders }
    );
  } catch (e) {
    console.error("[sms-send]", e);
    await zapisChybu(
      createClient(Deno.env.get("SUPABASE_URL")!, tajnyKlic()!),
      "sms-send", "vyjimka", "Neočekávaná chyba při odesílání SMS.",
      { detail: { kod: e instanceof Error ? e.name : undefined } },
    );
    return new Response(
      JSON.stringify({ error: "Internal error" }),
      { status: 500, headers: jsonHeaders }
    );
  }
});
