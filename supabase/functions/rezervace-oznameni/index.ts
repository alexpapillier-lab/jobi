import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { resendFetch } from "../_shared/resend.ts";
import { mfaChybi, odpovedMfa, statusZamceni, zamceniServisu } from "../_shared/pristup.ts";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";
import { zapisChybu } from "../_shared/chyby.ts";
import type { KontaktServisu } from "../_shared/bookingMail.ts";
import { kontaktZConfigu, muzeZmenit, nastaveniZConfigu, odkazZmeny, type ZaznamHistorie } from "../_shared/rezervaceServis.ts";
import {
  htmlOznameni,
  jeAkceOznameni,
  jeOpakovani,
  MAX_OZNAMENI_NA_REZERVACI,
  predmetOznameni,
  smsOznameni,
  stavSediKAkci,
  type StavKanalu,
  type ZaznamOznameni,
} from "../_shared/rezervaceOznameni.ts";

/**
 * Edge Function: rezervace-oznameni
 *
 * Servis potvrdil, přesunul nebo zrušil rezervaci z webu → dát vědět
 * zákazníkovi. Stav rezervace mění aplikace sama (RLS, podmíněný UPDATE);
 * tahle funkce jen pošle oznámení podle šablony a zapíše do
 * `bookings.oznameni`, co a kudy odešlo, aby to servis viděl.
 *
 *   POST { booking_id, akce: "potvrzeno" | "presunuto" | "zruseno", email?: boolean, sms?: boolean }
 *
 * - Text se od klienta nebere (šablony v _shared/rezervaceOznameni.ts, bez
 *   volného textu z veřejného formuláře).
 * - E-mail jde přes resendFetch (pojistka a počítadlo e-mailů, druh „rezervace“).
 * - SMS jde přes sms-send s tokenem uživatele: ten hlídá modul SMS,
 *   souhlas zákazníka (sms_smi_poslat), balíček, vazbu sdíleného čísla
 *   a idempotenci. Tady se nic z toho neobchází.
 * - Oznámení musí sedět ke stavu rezervace (potvrzená / zrušená / otevřená),
 *   dvojklik do 2 minut se neposílá znovu, na rezervaci nejvýš 10 oznámení.
 */

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (telo: unknown, status = 200) =>
  new Response(JSON.stringify(telo), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" } });

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Rezervace = {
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
  preferred_at: string | null;
  preferred_kdykoliv: boolean;
  oznameni: ZaznamOznameni[] | null;
  zmena_token: string | null;
  created_at: string;
  historie: ZaznamHistorie[] | null;
};

// deno-lint-ignore no-explicit-any
async function kontaktServisu(svc: any, serviceId: string): Promise<{ servis: KontaktServisu; zavira: string }> {
  const [{ data: servis }, { data: nast }] = await Promise.all([
    svc.from("services").select("name").eq("id", serviceId).maybeSingle(),
    svc.from("service_settings").select("config").eq("service_id", serviceId).maybeSingle(),
  ]);
  const config = ((nast as { config?: unknown } | null)?.config ?? {}) as Record<string, unknown>;
  return { servis: kontaktZConfigu(config, (servis as { name?: unknown } | null)?.name), zavira: nastaveniZConfigu(config.rezervace).do };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Podporováno je jen POST" }, 405);

  const authHeader = req.headers.get("authorization") ?? req.headers.get("Authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) return json({ error: "Chybí přihlášení" }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = verejnyKlic()!;
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });
  const { data: userRes, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userRes?.user) return json({ error: "Nepřihlášený uživatel" }, 401);
  if (mfaChybi(req, userRes.user)) return odpovedMfa(cors);
  const userId = userRes.user.id;
  const svc = createClient(supabaseUrl, tajnyKlic()!);

  const telo = await req.json().catch(() => ({})) as Record<string, unknown>;
  const bookingId = typeof telo.booking_id === "string" ? telo.booking_id.trim() : "";
  const akce = telo.akce;
  const chceEmail = telo.email !== false;
  const chceSms = telo.sms === true;
  if (!uuid.test(bookingId) || !jeAkceOznameni(akce)) return json({ error: "Chybí rezervace nebo druh oznámení" }, 400);

  const { data: radek, error: chybaCteni } = await svc
    .from("bookings")
    .select("id, service_id, status, customer_name, customer_phone, customer_email, model_name, repair_name, repair_id, repair_ids, preferred_at, preferred_kdykoliv, oznameni, zmena_token, created_at, historie")
    .eq("id", bookingId)
    .maybeSingle();
  if (chybaCteni) return json({ error: "Rezervaci se nepodařilo načíst" }, 500);
  const r = radek as Rezervace | null;
  // Cizí rezervace vrací totéž co neexistující – nic se neprozradí.
  const { data: clen } = r
    ? await svc.from("service_memberships").select("role").eq("service_id", r.service_id).eq("user_id", userId).maybeSingle()
    : { data: null };
  if (!r || !clen) return json({ error: "Rezervace nenalezena" }, 404);

  const zamceni = await zamceniServisu(svc, r.service_id, userId);
  if (zamceni.zamceno) return json({ error: zamceni.duvod }, statusZamceni(zamceni));

  if (!stavSediKAkci(akce, r.status)) {
    return json({ error: "Rezervace mezitím změnila stav – oznámení se neposlalo.", code: "jiny_stav" }, 409);
  }
  const historie = Array.isArray(r.oznameni) ? r.oznameni : [];
  const ted = new Date();
  if (jeOpakovani(historie, akce, r.preferred_at, ted)) {
    return json({ ok: true, opakovani: true, zaznam: historie[historie.length - 1] });
  }
  if (historie.length >= MAX_OZNAMENI_NA_REZERVACI) {
    return json({ error: "Zákazník už k této rezervaci dostal 10 oznámení. Další mu dejte vědět telefonicky.", code: "strop" }, 429);
  }

  const { servis, zavira } = await kontaktServisu(svc, r.service_id);
  const data = {
    preferred_at: r.preferred_at,
    preferred_kdykoliv: r.preferred_kdykoliv,
    model_name: r.model_name,
    repair_name: r.repair_name,
    oprava_z_ceniku: !!r.repair_id || (Array.isArray(r.repair_ids) && r.repair_ids.length > 0),
  };
  // Odkaz pro zákazníka (změna / zrušení) jen tam, kde ještě platí.
  const odkaz = r.zmena_token && muzeZmenit(r, new Date(), zavira).ok ? odkazZmeny(r.zmena_token) : null;
  const poznamky: string[] = [];

  // ── E-mail ─────────────────────────────────────────────────────────────
  let email: StavKanalu = "nepozadano";
  if (chceEmail) {
    const adresa = (r.customer_email ?? "").trim();
    const key = Deno.env.get("RESEND_API_KEY")?.trim();
    if (!adresa || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adresa)) {
      email = "bez_kontaktu";
    } else if (!userRes.user.email_confirmed_at) {
      // Stejně jako u faktur: neověřený účet nesmí rozesílat poštu.
      email = "nedostupne";
      poznamky.push("E-mail neodešel: nejdřív ověřte e-mail svého účtu.");
    } else if (!key) {
      email = "nedostupne";
      poznamky.push("E-mail neodešel: odesílání e-mailů není nastavené.");
    } else {
      try {
        const odp = await resendFetch({
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            from: Deno.env.get("RESEND_FROM_EMAIL")?.trim() || "Jobi <onboarding@resend.dev>",
            to: [adresa],
            reply_to: servis.email ?? undefined,
            subject: predmetOznameni(akce, servis),
            html: htmlOznameni(akce, servis, data, odkaz),
          }),
        }, { svc, serviceId: r.service_id, druh: "rezervace" });
        if (odp.ok) {
          email = "odeslano";
        } else {
          email = "chyba";
          const t = await odp.json().catch(() => null) as { error?: string } | null;
          poznamky.push(odp.status === 429 && t?.error ? t.error : "E-mail se nepodařilo odeslat.");
          if (odp.status >= 500 || odp.status === 401 || odp.status === 403) {
            await zapisChybu(svc, "rezervace-oznameni", "email", "Resend odmítl oznámení o rezervaci.", { serviceId: r.service_id, userId, detail: { status: odp.status } });
          }
        }
      } catch {
        email = "chyba";
        poznamky.push("E-mail se nepodařilo odeslat.");
      }
    }
  }

  // ── SMS (přes sms-send, se všemi jeho pojistkami) ──────────────────────
  let sms: StavKanalu = "nepozadano";
  if (chceSms) {
    if (!r.customer_phone || r.customer_phone.replace(/\D/g, "").length < 9) {
      sms = "bez_kontaktu";
    } else {
      try {
        const odp = await fetch(`${supabaseUrl}/functions/v1/sms-send`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, apikey: anonKey, "Content-Type": "application/json" },
          body: JSON.stringify({
            service_id: r.service_id,
            to: r.customer_phone,
            body: smsOznameni(akce, servis, data),
            customer_name: r.customer_name,
            // Stejné oznámení (akce + termín + pořadí) se neodešle dvakrát.
            idempotency_key: `rez-${r.id.replace(/-/g, "")}-${akce}-${historie.length}`,
          }),
        });
        const t = await odp.json().catch(() => null) as { error?: string; code?: string; odeslano?: boolean } | null;
        // `odeslano` i při chybě: zpráva odešla, jen se neuložila do chatu.
        if (odp.ok || t?.odeslano) sms = "odeslano";
        else if (odp.status === 409 && (t?.code === "bez_souhlasu" || t?.code === "odvolano")) {
          sms = "bez_souhlasu";
          poznamky.push("SMS neodešla: zákazník nemá souhlas se servisními SMS.");
        } else if (odp.status === 403 || odp.status === 402 || odp.status === 429) {
          sms = "nedostupne";
          poznamky.push(t?.error ? `SMS neodešla: ${t.error}` : "SMS teď nejde odeslat.");
        } else {
          sms = "chyba";
          poznamky.push(t?.error ? `SMS neodešla: ${t.error}` : "SMS se nepodařilo odeslat.");
        }
      } catch {
        sms = "chyba";
        poznamky.push("SMS se nepodařilo odeslat.");
      }
    }
  }

  const zaznam: ZaznamOznameni = {
    akce,
    at: ted.toISOString(),
    termin: r.preferred_at,
    email,
    sms,
    ...(poznamky.length > 0 ? { pozn: poznamky.join(" ").slice(0, 300) } : {}),
  };
  // Zapisuje se i neúspěch – servis pak vidí, že zákazník nic nedostal.
  const { error: chybaZapisu } = await svc.from("bookings").update({ oznameni: [...historie, zaznam] }).eq("id", r.id);
  if (chybaZapisu) console.error("[rezervace-oznameni] zápis historie", chybaZapisu.message);

  return json({ ok: email === "odeslano" || sms === "odeslano", zaznam });
});
