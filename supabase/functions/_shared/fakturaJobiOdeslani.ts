import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { escapeHtml } from "./html.ts";
import { formatujDatum } from "./penize.ts";
import { htmlFaktury, kc, nadpisFaktury, qrKod, spaydFaktury, zbyvaZaplatit, type Faktura } from "./fakturaJobi.ts";

/**
 * Faktury za Jobi: načtení s položkami, PDF (Cloudflare Browser Rendering)
 * a e-maily (faktura, upomínky). Používají jobi-faktury (ruční odeslání)
 * a jobi-fakturace-automat (fronta z plánovače).
 */

// deno-lint-ignore no-explicit-any
type Svc = SupabaseClient<any, any, any>;

export type DruhEmailu = "faktura" | "upominka_pred" | "upominka_1" | "upominka_5";

/**
 * PDF z HTML přes Cloudflare Browser Rendering.
 * `cekatNaDorovnani`: doklad ze šablony JobiDocs sám hlásí, že doměřil stránku
 * (`html[data-fit="done"]`, stejně jako v document-pdf) – bez čekání by se
 * vytisklo před zmenšením písma u šablon „na jednu stranu“.
 */
export async function pdfZHtml(html: string, volby: { cekatNaDorovnani?: boolean } = {}): Promise<{ ok: true; pdf: Uint8Array<ArrayBuffer> } | { ok: false; chyba: string; status: number }> {
  const ucet = Deno.env.get("CF_ACCOUNT_ID") ?? "";
  const token = Deno.env.get("CF_BROWSER_RENDERING_TOKEN") ?? "";
  if (!ucet || !token) return { ok: false, chyba: "PDF na serveru není nastavené (CF_ACCOUNT_ID / CF_BROWSER_RENDERING_TOKEN).", status: 503 };
  const telo = JSON.stringify({
    html,
    ...(volby.cekatNaDorovnani ? { waitForSelector: { selector: 'html[data-fit="done"]', timeout: 10000 } } : {}),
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

export function base64(bajty: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bajty.length; i += 0x8000) s += String.fromCharCode(...bajty.subarray(i, i + 0x8000));
  return btoa(s);
}

export const nazevSouboru = (f: Faktura) => `${f.druh === "opravna" ? "opravny-doklad" : "faktura"}-jobi-${f.cislo}.pdf`;

/** Faktura s položkami a číslem opravované faktury. */
export async function nactiFakturu(svc: Svc, id: string): Promise<Faktura | null> {
  const { data, error } = await svc.from("jobi_faktury").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const f = data as Faktura & { opravuje_id?: string | null };
  const { data: pol, error: eP } = await svc.from("jobi_faktury_polozky").select("*").eq("faktura_id", id).order("poradi");
  if (eP) throw new Error(eP.message);
  f.polozky = (pol ?? []) as Faktura["polozky"];
  if (f.opravuje_id) {
    const { data: o } = await svc.from("jobi_faktury").select("cislo").eq("id", f.opravuje_id).maybeSingle();
    f.opravuje_cislo = (o as { cislo?: string } | null)?.cislo ?? null;
  }
  return f;
}

function predmet(f: Faktura, druh: DruhEmailu): string {
  const co = `${nadpisFaktury(f).toLowerCase()} ${f.cislo}`;
  switch (druh) {
    case "upominka_pred": return `Připomínka: ${co} je splatná ${formatujDatum(f.splatnost)}`;
    case "upominka_1": return `Faktura ${f.cislo} je po splatnosti`;
    case "upominka_5": return `Upomínka: faktura ${f.cislo} stále není uhrazená`;
    default: return f.druh === "opravna" ? `Opravný doklad ${f.cislo} – Jobi` : `Faktura ${f.cislo} – Jobi`;
  }
}

/** Úvodní věta e-mailu podle druhu. */
function uvod(f: Faktura, druh: DruhEmailu, omezeniOd: string | null): string {
  const komu = f.odberatel?.nazev ? ` (${f.odberatel.nazev})` : "";
  switch (druh) {
    case "upominka_pred":
      return `připomínáme, že faktura ${f.cislo}${komu} je splatná ${formatujDatum(f.splatnost)}. Pokud jste už zaplatili, děkujeme – tento e-mail můžete ignorovat.`;
    case "upominka_1":
      return `faktura ${f.cislo}${komu} byla splatná ${formatujDatum(f.splatnost)} a platbu zatím neevidujeme. Prosíme o úhradu.`;
    case "upominka_5":
      return `faktura ${f.cislo}${komu} je stále po splatnosti.${omezeniOd ? ` Pokud platba nedorazí, od ${formatujDatum(omezeniOd)} bude přístup do Jobi omezen jen na čtení a export dat. Data zůstanou zachovaná.` : " Prosíme o úhradu co nejdříve."}`;
    default:
      if (f.druh === "opravna") return `posíláme opravný doklad ${f.cislo}${komu}. Částka se započte jako kredit, případně ji vrátíme na účet.`;
      if (f.start_po_uhrade && f.druh === "predplatne") return `posíláme fakturu ${f.cislo}${komu} za předplatné Jobi. Předplatné začne platit po úhradě, nejdříve od začátku uvedeného období.`;
      if (f.druh === "doplatek") return `posíláme fakturu ${f.cislo}${komu} – doplatek za změnu předplatného. Nový tarif se zapne hned po úhradě.`;
      return `posíláme fakturu ${f.cislo}${komu}.`;
  }
}

/**
 * Sestaví e-mail k faktuře. omezeniOd: den, od kterého se při nezaplacení
 * omezí přístup (jen navazující předplatné; jinak null).
 */
export function sestavEmail(f: Faktura, druh: DruhEmailu, pdf: Uint8Array, omezeniOd: string | null) {
  const spayd = spaydFaktury(f);
  const qrGif = spayd ? qrKod(spayd).createDataURL(4, 2).replace(/^data:image\/gif;base64,/, "") : null;
  const zbyva = zbyvaZaplatit(f);
  const radky: Array<[string, string]> = f.druh === "opravna"
    ? [["Částka", kc(f.castka)]]
    : [
      [Number(f.uhrazeno ?? 0) > 0 ? "Zbývá uhradit" : "Částka", kc(zbyva)],
      ["Splatnost", formatujDatum(f.splatnost)],
      ["Číslo účtu", f.ucet],
      ["Variabilní symbol", f.vs],
    ];
  const veta = uvod(f, druh, omezeniOd);
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0f172a">
<div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:24px">
<h1 style="font-size:20px;margin:0 0 6px">${escapeHtml(predmet(f, druh))}</h1>
<p style="margin:0 0 18px;color:#475569;font-size:14px">Dobrý den, ${escapeHtml(veta)} Doklad najdete v příloze.</p>
<table style="border-collapse:collapse;width:100%;font-size:14px;margin-bottom:18px">${radky.map(([k, h]) => `<tr><td style="padding:6px 0;color:#64748b">${escapeHtml(k)}</td><td style="padding:6px 0;text-align:right;font-weight:700">${escapeHtml(h)}</td></tr>`).join("")}</table>
${qrGif ? `<div style="text-align:center;margin-bottom:12px"><img src="cid:qr-platba" alt="QR platba" width="180" height="180" style="display:inline-block"><div style="font-size:12px;color:#64748b;margin-top:6px">QR Platba – načtěte v aplikaci banky</div></div>` : ""}
<p style="margin:18px 0 0;font-size:12px;color:#94a3b8">${escapeHtml(f.dodavatel?.nazev ?? "")}, IČO ${escapeHtml(f.dodavatel?.ico ?? "")} · Nejsem plátce DPH. Faktury najdete také v Jobi: Nastavení → Předplatné.</p>
</div></body></html>`;
  const text = [predmet(f, druh), "", `Dobrý den, ${veta}`, "", ...radky.map(([k, h]) => `${k}: ${h}`), "", "Doklad s QR platbou najdete v příloze."].join("\n");
  const attachments: Array<Record<string, string>> = [{ filename: nazevSouboru(f), content: base64(pdf) }];
  if (qrGif) attachments.push({ filename: "qr-platba.gif", content: qrGif, content_id: "qr-platba" });
  return { subject: predmet(f, druh), html, text, attachments };
}
