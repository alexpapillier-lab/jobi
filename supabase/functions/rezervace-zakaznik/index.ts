/**
 * Změna nebo zrušení rezervace zákazníkem (B2).
 *
 * Stránku vidí zákazník na appjobi.com/rezervace/?t=<token> (web/rezervace);
 * odkaz dostal v potvrzení rezervace, v oznámení servisu a v připomínce.
 *
 *   GET  ?t=<token>                           → co a kdy má zarezervováno, jestli jde měnit,
 *                                               otevírací doba pro výběr nového termínu
 *   POST ?t=<token> {akce: "zrusit"}          → zruší rezervaci
 *   POST ?t=<token> {akce: "presunout", termin} → nový termín; rezervace znovu čeká na potvrzení
 *
 * Veřejné (verify_jwt = false), oprávnění = token. Otevření stránky nic
 * nezmění (skenery odkazů GET otevírají samy). Změnit jde jen do termínu
 * (nejpozději hodinu předem), jen v otevírací době mimo svátky a zavřené
 * dny (stejná kontrola jako public-booking) a nejvýš 5×. Změna se zapíše
 * do bookings.historie a servis dostane e-mail; v aplikaci ji uvidí hned
 * (realtime). Odpověď neobsahuje nic z volného textu formuláře kromě
 * zařízení, které zákazník sám napsal.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { tajnyKlic } from "../_shared/klice.ts";
import { otiskKlienta } from "../_shared/limity.ts";
import { resendFetch } from "../_shared/resend.ts";
import { zamceniServisu } from "../_shared/pristup.ts";
import { chybaTerminu, prazskyDenACas, zavreneDny } from "../_shared/rezervaceTermin.ts";
import {
  htmlZmenyServisu,
  kontaktZConfigu,
  muzeZmenit,
  nastaveniZConfigu,
  predmetZmenyServisu,
  ZMENA_NEJPOZDEJI_MIN,
  type ZaznamHistorie,
} from "../_shared/rezervaceServis.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Pokusů o změnu za hodinu z jedné adresy (i neplatných). */
const LIMIT_ZMEN_HOD = 20;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
}

type Radek = {
  id: string;
  service_id: string;
  status: string;
  customer_name: string;
  customer_phone: string;
  device_label: string;
  model_name: string | null;
  repair_name: string | null;
  repair_id: string | null;
  repair_ids: string[] | null;
  preferred_at: string | null;
  preferred_kdykoliv: boolean;
  duration_min: number | null;
  created_at: string;
  historie: ZaznamHistorie[] | null;
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET" && req.method !== "POST") return json({ error: "Nepodporovaná metoda." }, 405);

  const token = (new URL(req.url).searchParams.get("t") ?? "").trim();
  if (!UUID.test(token)) return json({ error: "Odkaz je neplatný nebo neúplný." }, 400);

  const svc = createClient(Deno.env.get("SUPABASE_URL")!, tajnyKlic()!, { auth: { persistSession: false } });

  // Limit z adresy – hádání tokenů i opakované odesílání.
  const klic = await otiskKlienta(req);
  if (req.method === "POST") {
    await svc.rpc("zapocitej_udalost", { p_kanal: "booking-zmena", p_klic: klic });
    const { data: pocet } = await svc.rpc("pocet_udalosti", { p_kanal: "booking-zmena", p_klic: klic, p_minut: 60 });
    if (typeof pocet === "number" && pocet > LIMIT_ZMEN_HOD) return json({ error: "Příliš mnoho pokusů, zkuste to prosím později." }, 429);
  }

  const { data, error } = await svc
    .from("bookings")
    .select("id, service_id, status, customer_name, customer_phone, device_label, model_name, repair_name, repair_id, repair_ids, preferred_at, preferred_kdykoliv, duration_min, created_at, historie")
    .eq("zmena_token", token)
    .maybeSingle();
  if (error) return json({ error: "Něco se nepovedlo. Zkuste to prosím za chvíli znovu." }, 500);
  const r = data as Radek | null;
  if (!r) return json({ error: "Odkaz je neplatný. Rezervaci možná servis mezitím smazal." }, 404);

  const [{ data: servisRow, error: chybaServisu }, { data: nast, error: chybaNastaveni }] = await Promise.all([
    svc.from("services").select("name, active").eq("id", r.service_id).maybeSingle(),
    svc.from("service_settings").select("config").eq("service_id", r.service_id).maybeSingle(),
  ]);
  // Bez nastavení by se nabídla výchozí otevírací doba a šel by vybrat zavřený den.
  if (chybaServisu || chybaNastaveni) return json({ error: "Něco se nepovedlo. Zkuste to prosím za chvíli znovu." }, 500);
  const config = ((nast as { config?: unknown } | null)?.config ?? {}) as Record<string, unknown>;
  const servis = kontaktZConfigu(config, (servisRow as { name?: unknown } | null)?.name);
  const nastaveni = nastaveniZConfigu(config.rezervace);
  const ted = new Date();
  let moznost = muzeZmenit(r, ted, nastaveni.do);
  // Vypnutý nebo zamčený servis: zákazník vidí rezervaci, měnit ji musí telefonem.
  if (moznost.ok && ((servisRow as { active?: boolean } | null)?.active === false || (await zamceniServisu(svc, r.service_id)).zamceno)) {
    moznost = { ok: false, duvod: "Změnu teď prosím domluvte přímo se servisem." };
  }

  if (req.method === "GET") {
    return json({
      servis: { name: servis.name, telefon: servis.telefon, email: servis.email, adresa: servis.adresa },
      rezervace: {
        termin: r.preferred_at,
        // Jen den („Kdykoliv během otevírací doby“) – čas v termínu není skutečný.
        kdykoliv: !!r.preferred_at && r.preferred_kdykoliv,
        stav: r.status,
        zarizeni: r.model_name || r.device_label,
        oprava: r.repair_name && (r.repair_id || (r.repair_ids ?? []).length > 0) ? r.repair_name : null,
      },
      muze: moznost.ok,
      duvod: moznost.ok ? null : moznost.duvod,
      // Pro výběr nového termínu – stejné údaje jako formulář na webu.
      oteviraci: moznost.ok
        ? { dny: nastaveni.dny, od: nastaveni.od, do: nastaveni.do, krokMin: nastaveni.krokMin, zavreno: zavreneDny(nastaveni, prazskyDenACas(ted).datum, 370), nejdrivMin: ZMENA_NEJPOZDEJI_MIN }
        : null,
    });
  }

  if (!moznost.ok) return json({ error: moznost.duvod }, 409);

  let telo: Record<string, unknown>;
  try {
    telo = await req.json();
  } catch {
    return json({ error: "Tělo musí být JSON." }, 400);
  }
  const akce = telo.akce;
  if (akce !== "zrusit" && akce !== "presunout") return json({ error: "Neznámá akce." }, 400);

  let novyTermin: string | null = null;
  if (akce === "presunout") {
    const d = new Date(typeof telo.termin === "string" ? telo.termin.slice(0, 40) : "");
    if (Number.isNaN(d.getTime())) return json({ error: "Vyberte prosím nový termín." }, 400);
    if (d.getTime() - ted.getTime() < ZMENA_NEJPOZDEJI_MIN * 60_000) return json({ error: "Nový termín musí být aspoň hodinu od teď." }, 400);
    if (d.getTime() > ted.getTime() + 366 * 24 * 60 * 60_000) return json({ error: "Termín je příliš daleko." }, 400);
    const mimo = chybaTerminu(d, nastaveni);
    if (mimo) return json({ error: mimo }, 400);
    novyTermin = d.toISOString();
    // Z „kdykoliv“ na konkrétní čas otevření je změna, i když je okamžik stejný.
    if (r.preferred_at && !r.preferred_kdykoliv && new Date(r.preferred_at).getTime() === d.getTime()) return json({ error: "To je stejný termín, jaký už máte." }, 400);
  }

  const zaznam: ZaznamHistorie = { at: ted.toISOString(), kdo: "zakaznik", akce: akce === "zrusit" ? "zrusil" : "presunul", z: r.preferred_at, na: novyTermin, ...(r.preferred_at && r.preferred_kdykoliv ? { z_kdykoliv: true } : {}) };
  const zmena: Record<string, unknown> = { historie: [...(r.historie ?? []), zaznam] };
  if (akce === "zrusit") zmena.status = "cancelled";
  else {
    zmena.preferred_at = novyTermin;
    zmena.preferred_kdykoliv = false;
    // Nový termín musí servis znovu potvrdit; připomínka poběží pro nový termín.
    zmena.status = "new";
    zmena.pripominka_at = null;
  }
  // Podmíněně: servis mohl rezervaci mezitím vyřídit (zakázka, zrušení).
  const { data: upraveno, error: chybaZapisu } = await svc
    .from("bookings")
    .update(zmena)
    .eq("id", r.id)
    .eq("zmena_token", token)
    .in("status", ["new", "confirmed"])
    .select("id");
  if (chybaZapisu) return json({ error: "Změnu se nepodařilo uložit. Zkuste to prosím znovu." }, 500);
  if (!upraveno || upraveno.length === 0) return json({ error: "Rezervaci mezitím vyřídil servis – změnu prosím domluvte telefonicky." }, 409);

  // Servisu e-mailem (best effort – změna je uložená a v aplikaci vidět i bez něj).
  const key = Deno.env.get("RESEND_API_KEY")?.trim();
  if (key && servis.email) {
    try {
      const from = Deno.env.get("RESEND_FROM_EMAIL")?.trim() || "Jobi <onboarding@resend.dev>";
      const odp = await resendFetch({
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [servis.email], subject: predmetZmenyServisu(zaznam, r.customer_name), html: htmlZmenyServisu(zaznam, r) }),
      }, { svc, serviceId: r.service_id, druh: "rezervace" });
      if (!odp.ok) console.warn("[rezervace-zakaznik] e-mail servisu odmítnut", odp.status);
    } catch (e) {
      console.warn("[rezervace-zakaznik] e-mail servisu se neposlal", e);
    }
  }

  return json({ ok: true, termin: novyTermin, stav: zmena.status });
});
