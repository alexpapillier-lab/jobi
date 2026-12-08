import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { htmlFaktury, zbyvaZaplatit } from "../_shared/fakturaJobi.ts";
import { type DruhEmailu, nactiFakturu, pdfZHtml, sestavEmail } from "../_shared/fakturaJobiOdeslani.ts";
import { resendFetch } from "../_shared/resend.ts";
import { tajnyKlic } from "../_shared/klice.ts";

/**
 * Automatická fakturace Jobi – odeslání fronty e-mailů (faktury a upomínky).
 *
 * Volá ji plánovač (pg_cron → jobi_fakturace_cron → sem, tajemství z Vaultu
 * platby_cron_secret v těle). Faktury a upomínky zakládá databáze
 * (jobi_fakturace_tik); tady se jen převezmou z fronty jobi_faktury_emaily,
 * složí PDF a odešlou. Převzetí je zamčené (skip locked + zámek na 10 min),
 * takže souběžné volání nic neodešle dvakrát. Neúspěch se zapíše a plánovač
 * to zkusí znovu (nejvýš 5 pokusů, pak hlášení v Owner panelu).
 *
 * Bezpečné testování: JOBI_FAKTURY_EMAIL_PRESMEROVAT=adresa pošle všechno
 * jen na tu adresu (předmět s [TEST]). Testovací domény (.test, example.com…)
 * resendFetch neodesílá vůbec.
 */

const json = (telo: unknown, status = 200) =>
  new Response(JSON.stringify(telo), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });

const LIMIT_MS = 50_000;

function stejne(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function plusDny(den: string, dni: number): string {
  const d = new Date(`${den}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dni);
  return d.toISOString().slice(0, 10);
}

serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Podporováno je jen POST" }, 405);
  const zacatek = Date.now();
  try {
    const svc = createClient(Deno.env.get("SUPABASE_URL")!, tajnyKlic()!);
    const telo = await req.json().catch(() => ({})) as { secret?: string };
    const { data: ocekavane } = await svc.rpc("platby_cron_secret");
    if (!stejne(String(telo.secret ?? ""), String(ocekavane ?? ""))) return json({ error: "Neplatné tajemství" }, 401);

    const { data: nast } = await svc.from("jobi_fakturace").select("automat, kopie_email, tolerance_nezaplaceni_dni").maybeSingle();
    const n = nast as { automat?: string; kopie_email?: string | null; tolerance_nezaplaceni_dni?: number } | null;
    if (n?.automat !== "ostry") return json({ ok: true, preskoceno: "automat není v ostrém režimu" });

    const key = Deno.env.get("RESEND_API_KEY")?.trim();
    if (!key) return json({ error: "Chybí RESEND_API_KEY" }, 500);
    const from = Deno.env.get("RESEND_FROM_EMAIL")?.trim() || "Jobi <onboarding@resend.dev>";
    const presmerovat = Deno.env.get("JOBI_FAKTURY_EMAIL_PRESMEROVAT")?.trim() || "";
    const kopie = (n?.kopie_email ?? "").trim();
    const tolerance = Number(n?.tolerance_nezaplaceni_dni ?? 7);

    let odeslano = 0;
    let chyby = 0;
    while (Date.now() - zacatek < LIMIT_MS) {
      const { data: davka, error: eD } = await svc.rpc("jobi_emaily_prevezmi", { p_limit: 5 });
      if (eD) throw new Error(eD.message);
      const radky = (davka ?? []) as Array<{ id: string; fakturaId: string; druh: DruhEmailu; pokus: number }>;
      if (radky.length === 0) break;
      for (const r of radky) {
        const vysledek = async (ok: boolean, prijemce: string | null, chyba: string | null) => {
          const { error } = await svc.rpc("jobi_email_vysledek", { p_id: r.id, p_ok: ok, p_prijemce: prijemce, p_chyba: chyba });
          if (error) console.error("[jobi-fakturace-automat] výsledek:", error.message);
        };
        try {
          const f = await nactiFakturu(svc, r.fakturaId);
          if (!f || f.stav === "stornovana" || !f.email) {
            await svc.from("jobi_faktury_emaily").update({ stav: "preskoceno", zamceno_do: null }).eq("id", r.id);
            continue;
          }
          if (r.druh !== "faktura" && zbyvaZaplatit(f) <= 0) {
            await svc.from("jobi_faktury_emaily").update({ stav: "preskoceno", zamceno_do: null }).eq("id", r.id);
            continue;
          }
          if (Date.now() - zacatek > LIMIT_MS) {
            await vysledek(false, null, "Nestihlo se v tomto běhu – zkusí se znovu.");
            continue;
          }
          const pdf = await pdfZHtml(htmlFaktury(f));
          if (!pdf.ok) {
            await vysledek(false, null, pdf.chyba);
            chyby++;
            continue;
          }
          // Omezení přístupu hrozí jen u navazujícího předplatného (ochranná lhůta).
          const omezeniOd = f.druh === "predplatne" && !f.start_po_uhrade ? plusDny(f.splatnost, 1 + tolerance) : null;
          const mail = sestavEmail(f, r.druh, pdf.pdf, omezeniOd);
          const prijemce = presmerovat || f.email;
          const odpoved = await resendFetch({
            method: "POST",
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `jobi-faktura-${r.id}-${r.pokus}` },
            body: JSON.stringify({
              from,
              to: [prijemce],
              ...(kopie && !presmerovat && r.druh === "faktura" ? { bcc: [kopie], reply_to: kopie } : kopie ? { reply_to: kopie } : {}),
              subject: presmerovat ? `[TEST → ${f.email}] ${mail.subject}` : mail.subject,
              html: mail.html,
              text: mail.text,
              attachments: mail.attachments,
            }),
          }, { svc, serviceId: f.service_id ?? null, druh: "faktura_jobi" });
          if (!odpoved.ok) {
            const t = await odpoved.text().catch(() => "");
            await vysledek(false, prijemce, `Resend ${odpoved.status}: ${t.slice(0, 300)}`);
            chyby++;
            continue;
          }
          await vysledek(true, prijemce, null);
          odeslano++;
        } catch (e) {
          await vysledek(false, null, e instanceof Error ? e.message : String(e));
          chyby++;
        }
      }
    }
    return json({ ok: true, odeslano, chyby });
  } catch (e) {
    console.error("[jobi-fakturace-automat]", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
