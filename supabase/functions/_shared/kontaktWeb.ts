/**
 * Konzultační formulář na appjobi.com („Napište, co potřebujete“).
 *
 * Čistá logika edge funkce kontakt-web: kontrola polí, složení e-mailu,
 * CORS a limity. Funkce sama (kontakt-web/index.ts) jen dodá Resend,
 * počítadlo a prostředí, takže se to dá testovat z vitestu
 * (src/lib/kontaktWeb.test.ts) bez Dena a bez odesílání.
 *
 * Co se s údaji děje: zpráva odejde e-mailem na info@appjobi.com a nikam
 * jinam. Nic se neukládá do databáze; pro limit se počítá jen solený otisk
 * IP (stejně jako u public-order-form, viz _shared/limity.ts).
 */

import { otiskKlienta } from "./limity.ts";

export const KANAL = "kontakt-web";
export const PRIJEMCE_VYCHOZI = "info@appjobi.com";
export const PREDMET_PREFIX = "[web Jobi]";

/** Celé tělo požadavku – víc nikdo poctivý neposílá (pole mají dohromady pod 2,5 kB). */
export const MAX_TELO_BAJTU = 16 * 1024;
export const LIMITY_POLI = { jmeno: 120, kontakt: 160, servis: 160, text: 2000 } as const;
export const MIN_POLI = { jmeno: 2, kontakt: 5, text: 10 } as const;

/** Zpráv z jedné adresy za hodinu. */
export const LIMIT_NA_KLIENTA_HOD = 5;
/** Zpráv celkem za den – ať formulář nevyčerpá denní strop Resendu ostatním e-mailům. */
export const LIMIT_CELKEM_DEN = 50;

const POVOLENE_PUVODY = new Set(["https://appjobi.com"]);
const LOKALNI_PUVOD = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/;

export function povolenyPuvod(origin: string | null): boolean {
  if (!origin) return false;
  return POVOLENE_PUVODY.has(origin) || LOKALNI_PUVOD.test(origin);
}

export function corsHlavicky(origin: string | null): Record<string, string> {
  const h: Record<string, string> = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
  if (origin && povolenyPuvod(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

export type Zprava = { jmeno: string; kontakt: string; servis: string; text: string; email: string | null };

const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/;

/** Odstraní řídicí znaky (kromě konce řádku a tabulátoru v textu). */
function cisty(v: unknown, max: number, viceradek = false): string {
  const s = typeof v === "string" ? v : "";
  const bez = viceradek
    ? // eslint-disable-next-line no-control-regex -- právě řídicí znaky se mají odstranit
      s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "")
    : // eslint-disable-next-line no-control-regex -- v jednořádkovém poli ani konec řádku
      s.replace(/[\u0000-\u001F\u007F]/g, " ");
  return bez.trim().slice(0, max);
}

/**
 * Ověří tělo z formuláře. Vrací text chyby (pro návštěvníka), „robot“
 * pro vyplněnou past, nebo hotovou zprávu.
 */
export function overZpravu(telo: unknown): Zprava | "robot" | string {
  if (!telo || typeof telo !== "object" || Array.isArray(telo)) return "Neplatný požadavek.";
  const t = telo as Record<string, unknown>;
  if (typeof t.web === "string" && t.web.trim() !== "") return "robot";

  const jmeno = cisty(t.jmeno, LIMITY_POLI.jmeno);
  const kontakt = cisty(t.kontakt, LIMITY_POLI.kontakt);
  const servis = cisty(t.servis, LIMITY_POLI.servis);
  const text = cisty(t.text, LIMITY_POLI.text, true);

  if (jmeno.length < MIN_POLI.jmeno) return "Vyplňte prosím jméno.";
  if (kontakt.length < MIN_POLI.kontakt) return "Vyplňte e-mail nebo telefon, ať vám můžeme odpovědět.";
  if (text.length < MIN_POLI.text) return "Popište prosím aspoň jednou větou, co potřebujete.";

  const email = EMAIL.test(kontakt) ? kontakt : null;
  return { jmeno, kontakt, servis, text, email };
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] ?? c));
}

/** Tělo požadavku na Resend (bez klíče). */
export function slozEmail(z: Zprava, from: string, prijemce: string): Record<string, unknown> {
  const radky: [string, string][] = [
    ["Jméno", z.jmeno],
    ["Kontakt", z.kontakt],
    ["Servis", z.servis || "—"],
  ];
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:14px;line-height:1.6;color:#111">
<p style="margin:0 0 12px"><strong>Zpráva z formuláře na appjobi.com</strong></p>
<div style="white-space:pre-wrap;padding:12px 14px;background:#f6f7fb;border-radius:8px">${esc(z.text)}</div>
<table style="margin-top:16px;border-collapse:collapse;font-size:13px">
${radky.map(([k, v]) => `<tr><td style="padding:3px 12px 3px 0;color:#666">${esc(k)}</td><td style="padding:3px 0">${esc(v)}</td></tr>`).join("\n")}
</table>
${z.email ? "" : `<p style="margin:16px 0 0;font-size:12px;color:#666">Kontakt není e-mail – odpověď tlačítkem „Odpovědět“ nedojde, ozvěte se na uvedený kontakt.</p>`}
</div>`;
  const text = `${z.text}\n\nJméno: ${z.jmeno}\nKontakt: ${z.kontakt}${z.servis ? `\nServis: ${z.servis}` : ""}\n`;
  const predmetJmeno = z.servis ? `${z.jmeno}, ${z.servis}` : z.jmeno;
  return {
    from,
    to: [prijemce],
    ...(z.email ? { reply_to: [z.email] } : {}),
    subject: `${PREDMET_PREFIX} Úprava Jobi na míru – ${predmetJmeno}`.slice(0, 200),
    html,
    text,
  };
}

export type Zavislosti = {
  /** Odeslání přes Resend; v ostré funkci resendFetch z _shared/resend.ts. */
  odesli: (init: RequestInit) => Promise<Response>;
  /** Započítá událost pod klíčem a vrátí součet za posledních N minut. */
  zapocitej: (klic: string, minut: number) => Promise<number>;
  resendKlic: string | undefined;
  from: string;
  prijemce: string;
};

function json(data: unknown, status: number, cors: Record<string, string>, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra },
  });
}

export async function zpracujKontakt(req: Request, z: Zavislosti): Promise<Response> {
  const origin = req.headers.get("Origin");
  const cors = corsHlavicky(origin);

  if (req.method === "OPTIONS") {
    return new Response(null, { status: povolenyPuvod(origin) ? 204 : 403, headers: cors });
  }
  if (req.method !== "POST") return json({ error: "Metoda není povolená." }, 405, cors, { Allow: "POST, OPTIONS" });
  // Formulář je jen pro appjobi.com. Prohlížeč Origin u POST posílá vždy;
  // bez něj (curl, roboti) nebo z cizího webu se nic neodešle.
  if (!povolenyPuvod(origin)) return json({ error: "Nepovolený původ." }, 403, cors);

  const typ = req.headers.get("Content-Type") ?? "";
  if (!/^application\/json\b/i.test(typ)) return json({ error: "Očekává se JSON." }, 415, cors);
  const delka = Number(req.headers.get("Content-Length") ?? "0");
  if (delka > MAX_TELO_BAJTU) return json({ error: "Zpráva je příliš dlouhá." }, 413, cors);

  let surove: string;
  try {
    surove = await req.text();
  } catch {
    return json({ error: "Neplatný požadavek." }, 400, cors);
  }
  if (new TextEncoder().encode(surove).length > MAX_TELO_BAJTU) return json({ error: "Zpráva je příliš dlouhá." }, 413, cors);
  let telo: unknown;
  try {
    telo = JSON.parse(surove);
  } catch {
    return json({ error: "Neplatný požadavek." }, 400, cors);
  }

  // Limit se počítá i pro požadavky, které skončí chybou nebo v pasti –
  // jinak by šlo posílat nesmysly donekonečna.
  const klic = await otiskKlienta(req);
  const [zaKlienta, celkem] = await Promise.all([z.zapocitej(klic, 60), z.zapocitej("vse", 24 * 60)]);
  if (zaKlienta > LIMIT_NA_KLIENTA_HOD || celkem > LIMIT_CELKEM_DEN) {
    return json(
      { error: "Zpráv přišlo příliš mnoho najednou. Zkuste to prosím později, nebo napište přímo na info@appjobi.com." },
      429,
      cors,
      { "Retry-After": "3600" },
    );
  }

  const v = overZpravu(telo);
  // Vyplněná past na roboty: tvářit se jako úspěch, nic neposílat.
  if (v === "robot") return json({ ok: true }, 200, cors);
  if (typeof v === "string") return json({ error: v }, 400, cors);

  if (!z.resendKlic) {
    console.error("[kontakt-web] chybí RESEND_API_KEY");
    return json({ error: "Odesílání teď nefunguje." }, 503, cors);
  }

  let res: Response;
  try {
    res = await z.odesli({
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${z.resendKlic}` },
      body: JSON.stringify(slozEmail(v, z.from, z.prijemce)),
    });
  } catch (e) {
    console.error("[kontakt-web] Resend nedostupný:", e instanceof Error ? e.message : String(e));
    return json({ error: "Odesílání teď nefunguje." }, 502, cors);
  }
  if (!res.ok) {
    // Text odpovědi Resendu do logu ano (bez obsahu zprávy), návštěvníkovi ne.
    console.error("[kontakt-web] Resend odmítl:", res.status, (await res.text().catch(() => "")).slice(0, 300));
    return json({ error: "Odesílání teď nefunguje." }, 502, cors);
  }
  return json({ ok: true }, 200, cors);
}
