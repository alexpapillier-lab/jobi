/**
 * Odeslání e-mailu přes Resend – náhrada za `fetch("https://api.resend.com/emails", init)`.
 *
 * Navíc jen jedno: na testovací adresy se nic neposílá. Doména `.test`,
 * `.example`, `.invalid`, `.localhost` (RFC 2606) a example.com/net/org
 * nikdy nedoručí, takže každý takový e-mail (noční E2E testy, zkoušky)
 * ukrojil z denního stropu Resendu (Free 100/den) a jako nedoručený
 * zhoršoval pověst odesílatele – skutečné e-maily pak častěji padají do spamu.
 *
 * Testovací příjemci se z `to`/`cc`/`bcc` vyřadí; když nezbude nikdo,
 * Resend se nevolá a vrátí se 200 s `{ id: null, skipped: "test" }`
 * (volající to bere jako odeslané – pro testy je to správně).
 *
 * Pojistka (migrace 20261229100000): před odesláním se zavolá
 * `email_rezervuj` – vypínač e-mailů a denní/minutové stropy za platformu
 * i za servis (Owner → Provoz → Pojistky). Zastavený e-mail se neodešle,
 * vrátí se 429 `{ error, pojistka }` a zastavení je v `pojistky_udalosti`.
 * Když pojistku nejde ověřit (chyba RPC), e-mail se neodešle (fail closed) –
 * kromě druhu `poplach` (e-mail majiteli z alerts-check): ten jde vždy,
 * jinak by se o rozbité databázi nikdo nedozvěděl.
 */

const RESEND_URL = "https://api.resend.com/emails";

const TESTOVACI_KONCOVKY = [".test", ".example", ".invalid", ".localhost"];
const TESTOVACI_DOMENY = new Set(["example.com", "example.net", "example.org"]);

/** Adresa, na kterou se nikdy nedoručí (testy, ukázky). Vstup může být i „Jméno <adresa>“. */
export function jeTestovaciEmail(adresa: string | null | undefined): boolean {
  const s = String(adresa ?? "").trim().toLowerCase();
  const v = s.match(/<([^>]+)>/)?.[1] ?? s;
  const at = v.lastIndexOf("@");
  if (at < 0) return false;
  const domena = v.slice(at + 1).replace(/\.$/, "");
  return TESTOVACI_DOMENY.has(domena) || TESTOVACI_KONCOVKY.some((k) => domena === k.slice(1) || domena.endsWith(k));
}

function bezTestovacich(v: unknown): unknown {
  if (typeof v === "string") return jeTestovaciEmail(v) ? [] : [v];
  if (Array.isArray(v)) return v.filter((x) => typeof x !== "string" || !jeTestovaciEmail(x));
  return v;
}

const pocet = (v: unknown) => (Array.isArray(v) ? v.length : v ? 1 : 0);

/** Klient Supabase se service_role – stačí mu `rpc`. */
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type PojistkaKlient = { rpc: (fn: string, args?: Record<string, unknown>) => any };

export type PojistkaEmailu = {
  svc: PojistkaKlient;
  /** Servis, za který e-mail odchází; null = platforma (pozvánka, web, faktura jobi…). */
  serviceId: string | null;
  /** Druh e-mailu do počítadla (a–z, _). `poplach` pojistka nezastaví. */
  druh: string;
};

function odpovedJson(data: unknown, status: number): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

/** Projde e-mail pojistkou? `null` = ano, jinak odpověď, kterou vrátit volajícímu. */
export async function zkontrolujPojistkuEmailu(p: PojistkaEmailu, prijemcu: number): Promise<Response | null> {
  let vysledek: { data: unknown; error: unknown };
  try {
    vysledek = await p.svc.rpc("email_rezervuj", { p_service_id: p.serviceId, p_druh: p.druh, p_prijemcu: Math.max(1, prijemcu) });
  } catch (e) {
    vysledek = { data: null, error: e };
  }
  if (vysledek.error) {
    console.error("[resend] pojistka e-mailů nejde ověřit:", p.druh, (vysledek.error as { message?: string })?.message ?? vysledek.error);
    if (p.druh === "poplach") return null;
    return odpovedJson({ error: "E-mail teď nejde odeslat: nepodařilo se ověřit limit odesílání.", pojistka: "chyba" }, 503);
  }
  const d = (vysledek.data ?? {}) as { ok?: boolean; duvod?: string };
  if (d.ok === true) return null;
  const duvod = typeof d.duvod === "string" ? d.duvod : "vypnuto";
  console.warn("[resend] pojistka zastavila e-mail:", p.druh, duvod);
  return odpovedJson({ error: "Odesílání e-mailů je teď omezené. Zkuste to prosím později.", pojistka: duvod }, 429);
}

export async function resendFetch(init: RequestInit, pojistka: PojistkaEmailu): Promise<Response> {
  let telo: Record<string, unknown> | null = null;
  try {
    telo = typeof init.body === "string" ? JSON.parse(init.body) : null;
  } catch {
    telo = null;
  }
  if (!telo) {
    const zastaveno = await zkontrolujPojistkuEmailu(pojistka, 1);
    return zastaveno ?? fetch(RESEND_URL, init);
  }

  const to = bezTestovacich(telo.to);
  const cc = telo.cc === undefined ? undefined : bezTestovacich(telo.cc);
  const bcc = telo.bcc === undefined ? undefined : bezTestovacich(telo.bcc);
  if (pocet(to) + pocet(cc) + pocet(bcc) === 0) {
    console.log("[resend] testovací adresa – e-mail se neposílá:", JSON.stringify(telo.to));
    return new Response(JSON.stringify({ id: null, skipped: "test" }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  const zastaveno = await zkontrolujPojistkuEmailu(pojistka, pocet(to) + pocet(cc) + pocet(bcc));
  if (zastaveno) return zastaveno;
  const upravene: Record<string, unknown> = { ...telo, to };
  if (cc !== undefined) upravene.cc = cc;
  if (bcc !== undefined) upravene.bcc = bcc;
  // Resend chce v `to` aspoň jednoho – zbyl-li příjemce jen v cc/bcc, posune se.
  if (pocet(to) === 0) {
    const nahradni = (Array.isArray(cc) && cc.length ? cc : bcc) as string[];
    upravene.to = [nahradni[0]];
  }
  return fetch(RESEND_URL, { ...init, body: JSON.stringify(upravene) });
}
