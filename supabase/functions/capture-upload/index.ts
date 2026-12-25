/**
 * Edge Function: capture-upload
 * Přijímá fotku z mobilní capture stránky (bez auth), validuje token, nahraje do Storage a přidá k zakázce.
 * POST body: { ticketId, token, image: base64 }
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { zamceniServisu, statusZamceni } from "../_shared/pristup.ts";
import { tajnyKlic } from "../_shared/klice.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const BUCKET = "diagnostic-photos";

/**
 * Limity. Funkce běží bez přihlášení, stačí odkaz z QR kódu – bez stropů by
 * kdokoli s odkazem mohl nahrát libovolně velký soubor libovolněkrát a platil
 * by to servis.
 */
const MAX_BAJTU = 8 * 1024 * 1024;
const MAX_FOTEK_NA_TOKEN = 40;
const MAX_ZA_MINUTU = 20;

/**
 * Poznat obrázek podle prvních bajtů. Přípona ani hlavička od klienta nic
 * neznamenají a bucket je veřejný, takže se do něj nemá dostat nic jiného
 * než obrázek.
 */
function typObrazku(b: Uint8Array): string | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  const ascii = (od: number, delka: number) => String.fromCharCode(...b.slice(od, od + delka));
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") return "image/webp";
  if (ascii(4, 4) === "ftyp") {
    const znacka = ascii(8, 4);
    if (znacka.startsWith("hei") || znacka.startsWith("hev") || znacka === "mif1") return "image/heic";
  }
  return null;
}

const PRIPONY: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
};

/** Neplatné id (22P02) je chyba dotazu, ne výpadek – to dál končí jako „nenalezeno“. */
const jeVypadek = (chyba: { code?: string } | null) => !!chyba && chyba.code !== "22P02";

/** Výpadek databáze není „nenalezeno“ ani „nemáte oprávnění“: 503 řekne aplikaci, že to má zkusit znovu. */
function vypadek(chyba: unknown): Response {
  console.error("[capture-upload] databáze:", chyba);
  return new Response(
    JSON.stringify({ error: "Databáze teď neodpovídá. Zkuste to prosím za chvíli znovu." }),
    { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
  );
}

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

  try {
    const body = await req.json();
    const { ticketId, token, image, scope } = body;

    if (!token || !image || typeof image !== "string") {
      return new Response(
        JSON.stringify({ error: "Chybí token nebo obrázek." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = tajnyKlic()!;
    const svc = createClient(supabaseUrl, serviceKey);

    // Validace tokenu: token je unikátní, proto načteme jen podle tokenu + expirace.
    const { data: row, error: tokenErr } = await svc
      .from("capture_tokens")
      .select("id, ticket_id, service_id")
      .eq("token", token)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();

    if (jeVypadek(tokenErr)) return vypadek(tokenErr);
    if (!row) {
      return new Response(
        JSON.stringify({ error: "Neplatný nebo vypršený odkaz. Naskenujte QR kód znovu v aplikaci jobi." }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const isDraftToken = row.ticket_id === null;
    // Odkaz z rozepsaného příjmu (`ticket=draft`) platí i po uložení: převedl se na založenou zakázku.
    const odkazPrijmu = ticketId === "draft";
    if (!isDraftToken && !odkazPrijmu && ticketId !== row.ticket_id) {
      return new Response(
        JSON.stringify({ error: "Neplatný odkaz pro tuto zakázku. Naskenujte QR kód znovu v aplikaci jobi." }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const serviceId = row.service_id;

    const zamceni = await zamceniServisu(svc, serviceId);
    if (zamceni.zamceno) {
      return new Response(
        JSON.stringify({ error: zamceni.duvod }),
        { status: statusZamceni(zamceni), headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Limit se počítá hned po ověření tokenu, ještě před dekódováním – base64
    // desítek megabajtů se nemá vůbec rozbalovat.
    const { data: zaMinutu } = await svc.rpc("zapocitej_udalost", { p_kanal: "capture-upload", p_klic: row.id });
    if (typeof zaMinutu === "number" && zaMinutu > MAX_ZA_MINUTU) {
      return new Response(
        JSON.stringify({ error: "Fotky se posílají moc rychle. Zkuste to za chvíli." }),
        { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json", "Retry-After": "60" } }
      );
    }

    // Base64 je o třetinu delší než data; ověřuje se dřív, než se rozbalí.
    if (image.length > MAX_BAJTU * 1.4) {
      return new Response(
        JSON.stringify({ error: "Fotka je moc velká. Pošlete ji v menším rozlišení." }),
        { status: 413, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Dekódování base64
    let bytes: Uint8Array;
    try {
      const binary = atob(image);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    } catch {
      return new Response(
        JSON.stringify({ error: "Neplatný formát obrázku." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (bytes.length > MAX_BAJTU) {
      return new Response(
        JSON.stringify({ error: "Fotka je moc velká. Pošlete ji v menším rozlišení." }),
        { status: 413, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const mime = typObrazku(bytes);
    if (!mime) {
      return new Response(
        JSON.stringify({ error: "Tohle není obrázek. Podporujeme JPEG, PNG, WebP a HEIC." }),
        { status: 415, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Kolik fotek už z tohohle odkazu přišlo. Jeden příjem zakázky se do
    // desítek fotek vejde; víc znamená, že odkaz někdo zneužívá.
    const { data: dosud } = await svc.rpc("pocet_udalosti", { p_kanal: "capture-upload", p_klic: row.id, p_minut: 60 * 24 * 7 });
    if (typeof dosud === "number" && dosud > MAX_FOTEK_NA_TOKEN) {
      return new Response(
        JSON.stringify({ error: `Z tohoto odkazu už bylo nahráno ${MAX_FOTEK_NA_TOKEN} fotek. Vygenerujte v jobi nový QR kód.` }),
        { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const uuid = crypto.randomUUID();
    const pripona = PRIPONY[mime] ?? "jpg";
    const path = isDraftToken
      ? `${serviceId}/draft/${row.id}/${uuid}.${pripona}`
      : `${serviceId}/${row.ticket_id}/${uuid}.${pripona}`;

    const { error: uploadErr } = await svc.storage
      .from(BUCKET)
      .upload(path, bytes, {
        contentType: mime,
        // Náhodné UUID v cestě znamená neměnný obsah; bez tohohle jde ven
        // no-cache a stejná fotka se stahuje při každém zobrazení znovu.
        cacheControl: "31536000",
        upsert: false,
      });

    if (uploadErr) {
      console.error("[capture-upload] storage error:", uploadErr);
      return new Response(
        JSON.stringify({ error: "Nepodařilo se nahrát obrázek." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { data: urlData } = svc.storage.from(BUCKET).getPublicUrl(path);
    const photoUrl = urlData.publicUrl;

    /* Připojení jedním zápisem v databázi pod zámkem odkazu. Technik posílá
       víc fotek souběžně a kolega mezitím může uložit příjem: fotka pak jde
       rovnou k založené zakázce, ne ke konceptu, který už neexistuje. */
    const { error: updateErr } = await svc.rpc("capture_pridej_fotku", {
      p_token_id: row.id,
      p_url: photoUrl,
      p_pred: odkazPrijmu || scope === "before",
    });

    if (updateErr) {
      console.error("[capture-upload] update error:", updateErr);
      return new Response(
        JSON.stringify({ error: "Fotku se nepodařilo uložit. Zkuste ji poslat znovu." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Token NEmazat – umožnit přidat více fotek v rámci jedné session (do expirace)

    return new Response(
      JSON.stringify({ ok: true }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("[capture-upload] error:", error);
    return new Response(
      JSON.stringify({ error: (error as Error).message || "Nastala neočekávaná chyba." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
