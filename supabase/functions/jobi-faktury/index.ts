import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { htmlFaktury, type Faktura } from "../_shared/fakturaJobi.ts";
import { nactiFakturu, nazevSouboru, pdfZHtml, sestavEmail } from "../_shared/fakturaJobiOdeslani.ts";
import { resendFetch } from "../_shared/resend.ts";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";
import { mfaChybi, odpovedMfa } from "../_shared/pristup.ts";

/**
 * Faktury za předplatné jobi (majitel aplikace → servis).
 *
 *   POST { action: "pdf", fakturaId }       → application/pdf
 *        – majitel aplikace, nebo vlastník/admin servisu, kterému faktura patří
 *   POST { action: "odeslat", fakturaId, email? }  → { ok, email }
 *        – jen majitel aplikace; PDF v příloze, QR platba v těle e-mailu,
 *          faktura přejde do stavu „odeslaná“
 *
 * Fakturu vystavuje databáze (_jobi_faktura_vloz) a údaje na ní jsou
 * zmrazené v řádku jobi_faktury – tady se z nich jen skládá dokument.
 * PDF dělá Cloudflare Browser Rendering stejně jako document-pdf.
 * Automatické odesílání z fronty (faktury, upomínky): jobi-fakturace-automat.
 */

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Expose-Headers": "content-disposition",
};

const json = (telo: unknown, status = 200) =>
  new Response(JSON.stringify(telo), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" } });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Podporováno je jen POST" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const hlavicka = req.headers.get("Authorization") ?? req.headers.get("authorization");
    if (!hlavicka) return json({ error: "Chybí přihlášení" }, 401);
    const uzivatel = createClient(url, verejnyKlic()!, { global: { headers: { Authorization: hlavicka } } });
    const { data: kdo } = await uzivatel.auth.getUser();
    if (!kdo?.user) return json({ error: "Nepřihlášený" }, 401);
    if (mfaChybi(req, kdo?.user)) return odpovedMfa(cors);
    const { data: jeRoot } = await uzivatel.rpc("je_root_owner");
    const majitel = jeRoot === true;

    const telo = await req.json().catch(() => ({})) as { action?: string; fakturaId?: string; email?: string; serviceId?: string; tarif?: string; pobocky?: number; sms?: number; rocne?: boolean; doplnky?: unknown };
    const akce = telo.action ?? "";
    const svc = createClient(url, tajnyKlic()!);

    // Servis si vybral tarif (konec zkušební doby): zapsat žádost pod jeho
    // přihlášením (oprávnění hlídá databáze) a dát vědět majiteli aplikace,
    // ať vystaví první fakturu – servis je do té doby zamčený.
    if (akce === "zadost") {
      const serviceId = typeof telo.serviceId === "string" ? telo.serviceId : "";
      const tarif = typeof telo.tarif === "string" ? telo.tarif : "";
      const email = typeof telo.email === "string" ? telo.email.trim() : "";
      if (!serviceId || !tarif) return json({ error: "Chybí servis nebo tarif." }, 400);
      const pobocky = Math.max(0, Math.floor(Number(telo.pobocky) || 0));
      const sms = Math.max(0, Math.floor(Number(telo.sms) || 0));
      // Doplňky: starý klient je neposílá → null = beze změny (ověřuje a
      // normalizuje databáze, nedostupný doplněk vrátí chybu).
      const doplnky = Array.isArray(telo.doplnky)
        ? [...new Set((telo.doplnky as unknown[]).filter((d): d is string => typeof d === "string").slice(0, 10))]
        : null;
      // Závazná objednávka: databáze rozhodne, jestli platí hned, po doplatku,
      // od dalšího období, nebo jde jen o žádost (individuální podmínky,
      // automat neběží naostro). Majitel dostane e-mail jen u žádosti.
      const { data: vysledek, error: eZ } = await uzivatel.rpc("jobi_predplatne_objednat", { p_service_id: serviceId, p_tarif: tarif, p_email: email || null, p_pobocky: pobocky, p_sms: sms, p_rocne: telo.rocne === true, p_doplnky: doplnky ?? [] });
      if (eZ) return json({ error: eZ.message }, 400);
      const plan = (vysledek as { plan?: string } | null)?.plan ?? "zadost";
      if (plan !== "zadost") return json({ ok: true, ...(vysledek as Record<string, unknown>) });
      try {
        const key = Deno.env.get("RESEND_API_KEY")?.trim();
        const from = Deno.env.get("RESEND_FROM_EMAIL")?.trim() || "Jobi <onboarding@resend.dev>";
        const { data: nast } = await svc.from("jobi_fakturace").select("kopie_email").maybeSingle();
        let komu = ((nast as { kopie_email?: string | null } | null)?.kopie_email ?? "").trim();
        const rootId = Deno.env.get("ROOT_OWNER_ID")?.trim();
        if (!komu && rootId) komu = (await svc.auth.admin.getUserById(rootId)).data?.user?.email ?? "";
        const { data: s } = await svc.from("services").select("name").eq("id", serviceId).maybeSingle();
        const nazev = (s as { name?: string } | null)?.name ?? "servis";
        const tarifNazev = tarif.charAt(0).toUpperCase() + tarif.slice(1);
        const { data: p } = await svc.from("platby_nastaveni").select("tarif, pobocky_navic, sms_balicky, doplnky, doplnky_zdarma, cena_mesicne").eq("service_id", serviceId).maybeSingle();
        const radek = p as { tarif: string | null; pobocky_navic: number; sms_balicky: number; doplnky: string[] | null; doplnky_zdarma: string[] | null; cena_mesicne: number | null } | null;
        const ulozeneDoplnky = radek?.doplnky ?? [];
        // Individuální cena zůstává (jobi_predplatne_pozadat) – majitel ji v e-mailu uvidí a rozhodne.
        const { data: cenik } = radek?.tarif
          ? await svc.rpc("jobi_predplatne_cena", { p_tarif: radek.tarif, p_pobocky: radek.pobocky_navic, p_sms: radek.sms_balicky, p_doplnky: radek.doplnky ?? [], p_zdarma: radek.doplnky_zdarma ?? [] })
          : { data: null };
        const individualni = radek?.cena_mesicne != null && cenik != null && Number(cenik) !== Number(radek.cena_mesicne);
        const NAZVY: Record<string, string> = { web: "Jobi Web", ucetni: "účetní integrace", api: "API a webhooky" };
        if (key && komu) {
          await resendFetch({
            method: "POST",
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              from,
              to: [komu],
              subject: `${nazev} žádá o tarif ${tarifNazev}`,
              text: `Servis ${nazev} si vybral tarif ${tarifNazev}${pobocky ? `, pobočky navíc: ${pobocky}` : ""}${sms ? `, SMS balíčky: ${sms}` : ""}${ulozeneDoplnky.length ? `, doplňky: ${ulozeneDoplnky.map((d) => NAZVY[d] ?? d).join(", ")}` : ""}, platba ${telo.rocne === true ? "ročně" : "měsíčně"}.${individualni ? `\nPOZOR: servis má individuální cenu ${radek!.cena_mesicne} Kč/měs., ta zůstala. Podle ceníku by to bylo ${cenik} Kč/měs. Přepočet schválíte v Owner → Faktury za Jobi.` : ""}\nFaktury na: ${email || "(e-mail z údajů firmy)"}\nPožádal: ${kdo.user.email ?? kdo.user.id}\n\nVystavte první fakturu v jobi: Nastavení → Owner → Faktury za Jobi.`,
            }),
          }, { svc, serviceId, druh: "zadost_tarif" });
        }
      } catch (e) {
        console.error("[jobi-faktury] upozornění na žádost:", e);
      }
      return json({ ok: true, plan });
    }

    const fakturaId = typeof telo.fakturaId === "string" ? telo.fakturaId : "";
    if (!fakturaId) return json({ error: "Chybí fakturaId" }, 400);

    const f: Faktura | null = await nactiFakturu(svc, fakturaId);
    if (!f) return json({ error: "Faktura neexistuje" }, 404);

    if (!majitel) {
      if (akce !== "pdf" || !f.service_id) return json({ error: "Jen majitel aplikace." }, 403);
      const { data: cl } = await svc.from("service_memberships").select("role")
        .eq("service_id", f.service_id).eq("user_id", kdo.user.id).maybeSingle();
      if (!cl || !["owner", "admin"].includes((cl as { role: string }).role)) return json({ error: "Faktura patří jinému servisu." }, 403);
      if (f.stav === "stornovana") return json({ error: "Faktura je stornovaná." }, 404);
    }

    if (akce === "pdf") {
      const v = await pdfZHtml(htmlFaktury(f));
      if (!v.ok) return json({ error: v.chyba }, v.status);
      return new Response(v.pdf, {
        status: 200,
        headers: { ...cors, "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${nazevSouboru(f)}"`, "Cache-Control": "no-store" },
      });
    }

    if (akce === "odeslat") {
      if (f.stav === "stornovana") return json({ error: "Stornovaná faktura se neposílá." }, 400);
      const prijemce = (typeof telo.email === "string" && telo.email.trim()) || f.email || "";
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(prijemce)) return json({ error: "Servis nemá e-mail pro faktury – doplňte ho." }, 400);
      const key = Deno.env.get("RESEND_API_KEY")?.trim();
      if (!key) return json({ error: "Chybí RESEND_API_KEY v secrets edge funkcí." }, 500);
      const from = Deno.env.get("RESEND_FROM_EMAIL")?.trim() || "Jobi <onboarding@resend.dev>";

      const v = await pdfZHtml(htmlFaktury(f));
      if (!v.ok) return json({ error: v.chyba }, v.status);

      const { data: nast } = await svc.from("jobi_fakturace").select("kopie_email").maybeSingle();
      const kopie = ((nast as { kopie_email?: string | null } | null)?.kopie_email ?? "").trim();
      const mail = sestavEmail(f, "faktura", v.pdf, null);

      const odpoved = await resendFetch({
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from,
          to: [prijemce],
          ...(kopie ? { bcc: [kopie], reply_to: kopie } : {}),
          subject: mail.subject,
          html: mail.html,
          text: mail.text,
          attachments: mail.attachments,
        }),
      }, { svc, serviceId: f.service_id ?? null, druh: "faktura_jobi" });
      if (!odpoved.ok) {
        const t = await odpoved.text().catch(() => "");
        return json({ error: `Odeslání e-mailu selhalo (${odpoved.status}): ${t.slice(0, 300)}` }, 502);
      }
      const zmena: Record<string, unknown> = { odeslano_at: new Date().toISOString(), odeslano_na: prijemce };
      if (f.stav === "vystavena") zmena.stav = "odeslana";
      const { error: eU } = await svc.from("jobi_faktury").update(zmena).eq("id", f.id);
      if (eU) throw new Error(eU.message);
      // Ruční odeslání = automat už fakturu znovu neposílá (fronta e-mailů).
      await svc.from("jobi_faktury_emaily").upsert(
        { faktura_id: f.id, druh: "faktura", stav: "odeslano", odeslano_at: zmena.odeslano_at, prijemce },
        { onConflict: "faktura_id,druh" },
      );
      return json({ ok: true, email: prijemce });
    }

    return json({ error: `Neznámá akce "${akce}".` }, 400);
  } catch (e) {
    console.error("[jobi-faktury]", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
