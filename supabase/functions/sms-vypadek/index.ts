/**
 * Edge Function: sms-vypadek
 *
 * Rozešle e-maily o výpadku iPhonu pro SMS a o jeho konci (migrace
 * 20270304100000). Volá ji jen databáze (_sms_vypadky_posli) s tajemstvím
 * z Vaultu: { secret }. Co a komu poslat, rozhoduje databáze a každý e-mail
 * vydá jen jednomu běhu. Neúspěch se zkusí znovu za 5 minut; Idempotency-Key
 * zaručí, že ani po nejistém výsledku nepřijde e-mail dvakrát.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { tajnyKlic } from "../_shared/klice.ts";
import { tajemstviSedi } from "../_shared/bezpecnost.ts";
import { resendFetch } from "../_shared/resend.ts";
import { zapisChybu } from "../_shared/chyby.ts";
import { mailVypadku, type VypadekDoMailu } from "../_shared/smsVypadekMail.ts";

const json = (telo: unknown, status = 200) => new Response(JSON.stringify(telo), { status, headers: { "Content-Type": "application/json" } });
const POKUSU = 5;

serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const telo = (await req.json().catch(() => null)) as { secret?: unknown } | null;
  const svc = createClient(Deno.env.get("SUPABASE_URL")!, tajnyKlic()!, { auth: { persistSession: false } });
  const { data: ocekavane, error } = await svc.rpc("automations_cron_secret");
  if (error || !ocekavane) return json({ error: "Nedostupné" }, 503);
  if (typeof telo?.secret !== "string" || !telo.secret || !tajemstviSedi(telo.secret, ocekavane)) return json({ error: "Forbidden" }, 403);

  const key = Deno.env.get("RESEND_API_KEY")?.trim();
  if (!key) return json({ error: "Chybí RESEND_API_KEY." }, 500);
  const { data, error: chyba } = await svc.rpc("sms_vypadky_vyzvedni_maily");
  if (chyba) return json({ error: "Nedostupné" }, 503);

  let odeslano = 0, selhalo = 0;
  for (const v of (Array.isArray(data) ? data : []) as VypadekDoMailu[]) {
    let status = 0;
    if (v.prijemci.length > 0) {
      try {
        const m = mailVypadku(v);
        const odp = await resendFetch({
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `sms-vypadek/${v.id}/${v.mail}` },
          body: JSON.stringify({
            from: Deno.env.get("RESEND_FROM_EMAIL")?.trim() || "Jobi <onboarding@resend.dev>",
            to: v.prijemci.slice(0, 50), subject: m.predmet, text: m.text, html: m.html,
          }),
        }, { svc, serviceId: v.service_id, druh: "sms_vypadek" });
        status = odp.status;
        // 409 = tenhle e-mail už Resend jednou přijal (nebo ho právě zpracovává).
        if (!odp.ok && status !== 409) throw new Error(`HTTP ${status}`);
      } catch (e) {
        selhalo++;
        console.error("[sms-vypadek]", v.mail, "pokus", v.pokus, e instanceof Error ? e.message : e);
        if (v.pokus >= POKUSU) await zapisChybu(svc, "sms-vypadek", "email", "E-mail o výpadku iPhonu se nepodařilo odeslat.", { serviceId: v.service_id, detail: { status } });
        continue;
      }
    }
    // Když se zápis nepovede, za 5 minut se e-mail zkusí znovu a Resend ho podle klíče neposílá podruhé.
    const { error: zapis } = await svc.rpc("sms_vypadek_mail_hotovo", { p_id: v.id, p_mail: v.mail });
    if (zapis) console.error("[sms-vypadek] zápis odeslání", zapis.message);
    odeslano++;
  }
  return json({ odeslano, selhalo });
});
