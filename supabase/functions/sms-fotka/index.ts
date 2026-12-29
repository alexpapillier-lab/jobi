/**
 * Edge Function: sms-fotka
 *
 * 1. Fotka z příchozí MMS od iPhonu s aplikací Jobi SMS:
 *    { klic, zprava, fotka, poradi, posledni, obraz (base64 JPEG) }
 *    Telefon se prokazuje svým klíčem a smí jen ke zprávě, kterou sám předal
 *    (sms_fotka_priprav). Opakované nahrání téže fotky nic nezdvojí.
 *    Odpověď { stav }: ok | nejde (zůstane v telefonu) | pozdeji | nesparovano.
 * 2. { secret } z databáze (sms_fotky_uklid): smaže soubory z fronty.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { tajnyKlic } from "../_shared/klice.ts";
import { tajemstviSedi } from "../_shared/bezpecnost.ts";
import { overJpeg } from "../_shared/jpeg.ts";

const BUCKET = "sms-fotky";
const MAX_BAJTU = 3 * 1024 * 1024;
const MAX_TELO = Math.ceil(MAX_BAJTU * 1.34) + 2048;
const DAVKA = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const json = (telo: unknown, status = 200) => new Response(JSON.stringify(telo), { status, headers: { "Content-Type": "application/json" } });
const nejde = (duvod: string, status = 400) => json({ stav: "nejde", duvod }, status);
const pozdeji = (kde: string, chyba: unknown) => {
  console.error("[sms-fotka]", kde, chyba);
  return json({ stav: "pozdeji" }, 503);
};

/** Přečte tělo, nejvýš MAX_TELO bajtů; hlavičce Content-Length se nevěří. */
async function nactiTelo(req: Request): Promise<string | null> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_TELO) return null;
  if (!req.body) return "";
  const dekoder = new TextDecoder();
  let text = "", bajtu = 0;
  for await (const kus of req.body) {
    bajtu += kus.length;
    if (bajtu > MAX_TELO) return null;
    text += dekoder.decode(kus, { stream: true });
  }
  return text + dekoder.decode();
}

serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  let telo: Record<string, unknown>;
  try {
    const text = await nactiTelo(req);
    if (text === null) return nejde("velikost", 413);
    const t = JSON.parse(text);
    if (!t || typeof t !== "object") return nejde("vstup");
    telo = t;
  } catch {
    // Přerušený přenos vypadá stejně jako nesmysl: telefon to smí zkusit znovu.
    return json({ stav: "pozdeji" }, 400);
  }
  const svc = createClient(Deno.env.get("SUPABASE_URL")!, tajnyKlic()!, { auth: { persistSession: false } });

  if (typeof telo.secret === "string") {
    const { data: ocekavane, error } = await svc.rpc("automations_cron_secret");
    if (error || !ocekavane) return json({ error: "Nedostupné" }, 503);
    if (!telo.secret || !tajemstviSedi(telo.secret, ocekavane)) return json({ error: "Forbidden" }, 403);
    let smazano = 0;
    for (let kolo = 0; kolo < 20; kolo++) {
      const { data, error: e1 } = await svc.from("sms_fotky_smazat").select("cesta").order("created_at").limit(DAVKA);
      if (e1) return pozdeji("fronta", e1.message);
      const cesty = (data ?? []).map((r) => r.cesta as string);
      if (!cesty.length) break;
      // Neexistující soubor úložiště přeskočí, i ten je „smazaný“.
      const { error: e2 } = await svc.storage.from(BUCKET).remove(cesty);
      if (e2) return pozdeji("mazání", e2.message);
      const { error: e3 } = await svc.from("sms_fotky_smazat").delete().in("cesta", cesty);
      if (e3) return pozdeji("fronta", e3.message);
      smazano += cesty.length;
    }
    return json({ stav: "ok", smazano });
  }

  const { klic, zprava, fotka, obraz } = telo;
  if (typeof klic !== "string" || klic.length < 40) return json({ stav: "nesparovano" }, 401);
  if (typeof zprava !== "string" || !UUID.test(zprava) || typeof fotka !== "string" || !UUID.test(fotka) || typeof obraz !== "string") return nejde("vstup");
  let bajty: Uint8Array;
  try {
    bajty = Uint8Array.from(atob(obraz), (c) => c.charCodeAt(0));
  } catch {
    return nejde("vstup");
  }
  if (bajty.length > MAX_BAJTU) return nejde("velikost", 413);
  const jpeg = overJpeg(bajty);
  if (!jpeg) return nejde("obsah", 415);

  const { data: p, error: e1 } = await svc.rpc("sms_fotka_priprav", {
    p_klic: klic, p_zprava: zprava, p_fotka: fotka, p_poradi: Number.isInteger(telo.poradi) && Math.abs(telo.poradi as number) < 100 ? telo.poradi : 0,
    p_bajtu: jpeg.data.length, p_sirka: jpeg.sirka, p_vyska: jpeg.vyska,
  });
  if (e1?.code === "28000") return json({ stav: "nesparovano" }, 401);
  if (e1) return pozdeji("příprava", e1.message);
  if (p.stav === "nejde") return nejde(p.duvod, 409);
  if (p.stav !== "ok") return json({ stav: "pozdeji", duvod: p.duvod }, 429);

  if (!p.hotovo) {
    const { error: e2 } = await svc.storage.from(BUCKET).upload(p.cesta, jpeg.data, { contentType: "image/jpeg", cacheControl: "86400", upsert: true });
    if (e2) return pozdeji("nahrání", e2.message);
  }
  const { data: hotovo, error: e3 } = await svc.rpc("sms_fotka_dokonci", { p_klic: klic, p_fotka: fotka, p_posledni: telo.posledni === true });
  if (e3) return pozdeji("dokončení", e3.message);
  if (hotovo !== true) {
    // Zprávu mezitím někdo smazal: soubor nesmí zůstat bez majitele.
    await svc.storage.from(BUCKET).remove([p.cesta]);
    return nejde("zprava", 409);
  }
  return json({ stav: "ok" });
});
