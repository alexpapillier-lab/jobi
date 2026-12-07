import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { escapeHtml } from "../_shared/html.ts";
import { formatujDatum } from "../_shared/penize.ts";
import { htmlFaktury, kc, qrKod, spaydFaktury, type Faktura } from "../_shared/fakturaJobi.ts";
import { resendFetch } from "../_shared/resend.ts";

/**
 * Faktury za předplatné Jobi (majitel aplikace → servis).
 *
 *   POST { action: "pdf", fakturaId }       → application/pdf
 *        – majitel aplikace, nebo vlastník/admin servisu, kterému faktura patří
 *   POST { action: "odeslat", fakturaId, email? }  → { ok, email }
 *        – jen majitel aplikace; PDF v příloze, QR platba v těle e-mailu,
 *          faktura přejde do stavu „odeslaná“
 *
 * Fakturu vystavuje databáze (jobi_faktura_vystav) a údaje na ní jsou
 * zmrazené v řádku jobi_faktury – tady se z nich jen skládá dokument.
 * PDF dělá Cloudflare Browser Rendering stejně jako document-pdf.
 */

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Expose-Headers": "content-disposition",
};

const json = (telo: unknown, status = 200) =>
  new Response(JSON.stringify(telo), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" } });

async function pdfZHtml(html: string): Promise<{ ok: true; pdf: Uint8Array<ArrayBuffer> } | { ok: false; chyba: string; status: number }> {
  const ucet = Deno.env.get("CF_ACCOUNT_ID") ?? "";
  const token = Deno.env.get("CF_BROWSER_RENDERING_TOKEN") ?? "";
  if (!ucet || !token) return { ok: false, chyba: "PDF na serveru není nastavené (CF_ACCOUNT_ID / CF_BROWSER_RENDERING_TOKEN).", status: 503 };
  const telo = JSON.stringify({
    html,
    gotoOptions: { waitUntil: "load", timeout: 20000 },
    pdfOptions: { format: "a4", printBackground: true, preferCSSPageSize: true },
  });
  const zacatek = Date.now();
  for (let pokus = 1; pokus <= 4; pokus++) {
    let r: Response;
    try {
      r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ucet}/browser-rendering/pdf`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: telo,
        signal: AbortSignal.timeout(40000),
      });
    } catch (e) {
      return { ok: false, chyba: `Převod na PDF se nezdařil: ${String(e).slice(0, 200)}`, status: 502 };
    }
    // Cloudflare Free: 1 požadavek za 10 s na účet – při hromadném odesílání počkat.
    if (r.status === 429 && pokus < 4) {
      const za = Number(r.headers.get("retry-after"));
      const cekej = Math.min(10_000, Number.isFinite(za) && za > 0 ? za * 1000 : 4000);
      await r.body?.cancel().catch(() => {});
      if (Date.now() - zacatek + cekej > 30_000) return { ok: false, chyba: "PDF teď nejde vytvořit (limit Cloudflare). Zkuste to za chvíli.", status: 503 };
      await new Promise((res) => setTimeout(res, cekej));
      continue;
    }
    const typ = r.headers.get("content-type") ?? "";
    if (!r.ok || !typ.includes("application/pdf")) {
      const text = await r.text().catch(() => "");
      let zprava = text.slice(0, 300);
      try {
        const j = JSON.parse(text) as { errors?: Array<{ message?: string }> };
        if (j?.errors?.[0]?.message) zprava = j.errors[0].message;
      } catch { /* není JSON */ }
      return { ok: false, chyba: `Převod na PDF se nezdařil (${r.status}): ${zprava}`, status: 502 };
    }
    return { ok: true, pdf: new Uint8Array(await r.arrayBuffer()) };
  }
  return { ok: false, chyba: "Převod na PDF se nezdařil.", status: 502 };
}

function base64(bajty: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bajty.length; i += 0x8000) s += String.fromCharCode(...bajty.subarray(i, i + 0x8000));
  return btoa(s);
}

const nazevSouboru = (f: Faktura) => `faktura-jobi-${f.cislo}.pdf`;

function obdobiText(obdobi: string, mesicu = 1): string {
  const m = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];
  const [r, mm] = obdobi.split("-").map(Number);
  const od = `${m[(mm || 1) - 1]} ${r}`;
  if (mesicu <= 1) return od;
  const konec = (mm || 1) - 1 + mesicu - 1;
  return `${od} až ${m[konec % 12]} ${r + Math.floor(konec / 12)}`;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Podporováno je jen POST" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const hlavicka = req.headers.get("Authorization") ?? req.headers.get("authorization");
    if (!hlavicka) return json({ error: "Chybí přihlášení" }, 401);
    const uzivatel = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: hlavicka } } });
    const { data: kdo } = await uzivatel.auth.getUser();
    if (!kdo?.user) return json({ error: "Nepřihlášený" }, 401);
    const { data: jeRoot } = await uzivatel.rpc("je_root_owner");
    const majitel = jeRoot === true;

    const telo = await req.json().catch(() => ({})) as { action?: string; fakturaId?: string; email?: string; serviceId?: string; tarif?: string; pobocky?: number; sms?: number; rocne?: boolean; doplnky?: unknown };
    const akce = telo.action ?? "";
    const svc = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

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
      const { error: eZ } = await uzivatel.rpc("jobi_predplatne_pozadat", { p_service_id: serviceId, p_tarif: tarif, p_email: email || null, p_pobocky: pobocky, p_sms: sms, p_rocne: telo.rocne === true, p_doplnky: doplnky });
      if (eZ) return json({ error: eZ.message }, 400);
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
              text: `Servis ${nazev} si vybral tarif ${tarifNazev}${pobocky ? `, pobočky navíc: ${pobocky}` : ""}${sms ? `, SMS balíčky: ${sms}` : ""}${ulozeneDoplnky.length ? `, doplňky: ${ulozeneDoplnky.map((d) => NAZVY[d] ?? d).join(", ")}` : ""}, platba ${telo.rocne === true ? "ročně" : "měsíčně"}.${individualni ? `\nPOZOR: servis má individuální cenu ${radek!.cena_mesicne} Kč/měs., ta zůstala. Podle ceníku by to bylo ${cenik} Kč/měs. Přepočet schválíte v Owner → Faktury za Jobi.` : ""}\nFaktury na: ${email || "(e-mail z údajů firmy)"}\nPožádal: ${kdo.user.email ?? kdo.user.id}\n\nVystavte první fakturu v Jobi: Nastavení → Owner → Faktury za Jobi.`,
            }),
          });
        }
      } catch (e) {
        console.error("[jobi-faktury] upozornění na žádost:", e);
      }
      return json({ ok: true });
    }

    const fakturaId = typeof telo.fakturaId === "string" ? telo.fakturaId : "";
    if (!fakturaId) return json({ error: "Chybí fakturaId" }, 400);

    const { data: radek, error: eF } = await svc.from("jobi_faktury").select("*").eq("id", fakturaId).maybeSingle();
    if (eF) throw new Error(eF.message);
    if (!radek) return json({ error: "Faktura neexistuje" }, 404);
    const f = radek as Faktura;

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

      const spayd = spaydFaktury(f);
      const qrGif = spayd ? qrKod(spayd).createDataURL(4, 2).replace(/^data:image\/gif;base64,/, "") : null;
      const mesic = obdobiText(f.obdobi, f.mesicu ?? 1);
      const radky: Array<[string, string]> = [
        ["Částka", kc(f.castka)],
        ["Splatnost", formatujDatum(f.splatnost)],
        ["Číslo účtu", f.ucet],
        ["Variabilní symbol", f.vs],
      ];
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0f172a">
<div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:24px">
<h1 style="font-size:20px;margin:0 0 6px">Faktura ${escapeHtml(f.cislo)}</h1>
<p style="margin:0 0 18px;color:#475569;font-size:14px">Předplatné Jobi za ${escapeHtml(mesic)} – ${escapeHtml(f.odberatel?.nazev ?? "")}. Fakturu najdete v příloze.</p>
<table style="border-collapse:collapse;width:100%;font-size:14px;margin-bottom:18px">${radky.map(([k, h]) => `<tr><td style="padding:6px 0;color:#64748b">${escapeHtml(k)}</td><td style="padding:6px 0;text-align:right;font-weight:700">${escapeHtml(h)}</td></tr>`).join("")}</table>
${qrGif ? `<div style="text-align:center;margin-bottom:12px"><img src="cid:qr-platba" alt="QR platba" width="180" height="180" style="display:inline-block"><div style="font-size:12px;color:#64748b;margin-top:6px">QR Platba – načtěte v aplikaci banky</div></div>` : ""}
<p style="margin:18px 0 0;font-size:12px;color:#94a3b8">${escapeHtml(f.dodavatel?.nazev ?? "")}, IČO ${escapeHtml(f.dodavatel?.ico ?? "")} · Nejsem plátce DPH.</p>
</div></body></html>`;

      const text = [
        `Faktura ${f.cislo} – předplatné Jobi za ${mesic}`,
        "",
        ...radky.map(([k, h]) => `${k}: ${h}`),
        "",
        "Fakturu s QR platbou najdete v příloze.",
      ].join("\n");

      const attachments: Array<Record<string, string>> = [{ filename: nazevSouboru(f), content: base64(v.pdf) }];
      if (qrGif) attachments.push({ filename: "qr-platba.gif", content: qrGif, content_id: "qr-platba" });

      const odpoved = await resendFetch({
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from,
          to: [prijemce],
          ...(kopie ? { bcc: [kopie], reply_to: kopie } : {}),
          subject: `Faktura ${f.cislo} – předplatné Jobi (${mesic})`,
          html,
          text,
          attachments,
        }),
      });
      if (!odpoved.ok) {
        const t = await odpoved.text().catch(() => "");
        return json({ error: `Odeslání e-mailu selhalo (${odpoved.status}): ${t.slice(0, 300)}` }, 502);
      }
      const zmena: Record<string, unknown> = { odeslano_at: new Date().toISOString(), odeslano_na: prijemce };
      if (f.stav === "vystavena") zmena.stav = "odeslana";
      const { error: eU } = await svc.from("jobi_faktury").update(zmena).eq("id", f.id);
      if (eU) throw new Error(eU.message);
      return json({ ok: true, email: prijemce });
    }

    return json({ error: `Neznámá akce "${akce}".` }, 400);
  } catch (e) {
    console.error("[jobi-faktury]", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
