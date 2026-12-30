/**
 * Edge Function: sms-budik
 *
 * Probudí iPhone s aplikací Jobi SMS, aby si vyzvedl SMS z fronty. Volá ji jen
 * databáze (_sms_brana_probud) s tajemstvím z Vaultu: { secret, brana_id, druh, budik }.
 * budik = řádek měření (sms_brana_buzeni); zapíše se k němu odpověď Applu a jde i
 * do oznámení. Bez něj, nebo když se zápis nepovede, se budí stejně.
 * Právě odpojený telefon už v databázi není, proto { secret, druh: "odpojeno",
 * push_token, push_vyvoj }: tiché probuzení, aby aplikace smazala čísla zákazníků.
 *
 * Tajemství funkce: APNS_KEY_P8 (obsah souboru .p8), APNS_KEY_ID, APNS_TEAM_ID.
 * Bez nich nic neposílá; SMS počká ve frontě na otevření aplikace.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { tajnyKlic } from "../_shared/klice.ts";
import { tajemstviSedi } from "../_shared/bezpecnost.ts";
import { posliApns, prukazApns, type DruhBudiku } from "../_shared/apns.ts";

const json = (telo: unknown, status = 200) => new Response(JSON.stringify(telo), { status, headers: { "Content-Type": "application/json" } });
const DRUHY: DruhBudiku[] = ["sms", "upominka", "kontrola"];
let prukaz: { text: string; kdy: number } | null = null;

serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const telo = (await req.json().catch(() => null)) as { secret?: unknown; brana_id?: unknown; druh?: unknown; budik?: unknown; push_token?: unknown; push_vyvoj?: unknown } | null;
  const svc = createClient(Deno.env.get("SUPABASE_URL")!, tajnyKlic()!, { auth: { persistSession: false } });
  const { data: ocekavane, error } = await svc.rpc("automations_cron_secret");
  if (error || !ocekavane) return json({ error: "Nedostupné" }, 503);
  if (typeof telo?.secret !== "string" || !telo.secret || !tajemstviSedi(telo.secret, ocekavane)) return json({ error: "Forbidden" }, 403);
  const odpojeny = telo.druh === "odpojeno" && typeof telo.push_token === "string" && /^[0-9a-f]{32,200}$/.test(telo.push_token)
    ? { push_token: telo.push_token, push_vyvoj: telo.push_vyvoj === true, rezim: "server" } : null;
  const druh = odpojeny ? "kontrola" : DRUHY.find((d) => d === telo.druh);
  if (!druh || (!odpojeny && typeof telo.brana_id !== "string")) return json({ error: "Neplatný vstup" }, 400);

  const budik = !odpojeny && typeof telo.budik === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(telo.budik) ? telo.budik : null;
  const zmer = async (http: number | null, apnsId: string | null, duvod: string | null) => {
    if (!budik) return;
    try {
      const { error: e } = await svc.rpc("sms_brana_buzeni_apple", { p_budik: budik, p_http: http, p_apns_id: apnsId, p_duvod: duvod });
      if (e) console.warn("[sms-budik] měření:", e.message);
    } catch (e) {
      console.warn("[sms-budik] měření:", e instanceof Error ? e.message : e);
    }
  };

  const p8 = Deno.env.get("APNS_KEY_P8"), klicId = Deno.env.get("APNS_KEY_ID"), tymId = Deno.env.get("APNS_TEAM_ID");
  if (!p8 || !klicId || !tymId) {
    console.warn("[sms-budik] chybí klíč pro oznámení Applu");
    await zmer(null, null, "neni_klic");
    return json({ stav: "neni_klic" });
  }
  const { data: b, error: chyba } = odpojeny ? { data: odpojeny, error: null } : await svc.from("sms_brany").select("push_token, push_vyvoj, rezim").eq("id", telo.brana_id).maybeSingle();
  if (chyba) return json({ error: "Nedostupné" }, 503);
  if (!b?.push_token || b.rezim !== "server") {
    await zmer(null, null, "nebudi_se");
    return json({ stav: "nebudi_se" });
  }

  try {
    if (!prukaz || Date.now() - prukaz.kdy > 40 * 60_000) prukaz = { text: await prukazApns({ p8, klicId, tymId }), kdy: Date.now() };
    const v = await posliApns({ token: b.push_token, vyvoj: b.push_vyvoj, prukaz: prukaz.text, druh, budik });
    if (v.stav === "neplatny_token" && !odpojeny) await svc.rpc("sms_brana_zahod_token", { p_brana: telo.brana_id, p_token: b.push_token });
    await zmer(v.http, v.apnsId, v.stav === "ok" ? null : v.duvod);
    if (v.stav !== "ok") console.error("[sms-budik]", druh, v.stav, v.stav === "chyba" ? `${v.http} ${v.duvod}` : "");
    return json({ stav: v.stav });
  } catch (e) {
    console.error("[sms-budik]", e instanceof Error ? e.message : e);
    await zmer(null, null, "bez_odpovedi");
    return json({ stav: "chyba" }, 502);
  }
});
