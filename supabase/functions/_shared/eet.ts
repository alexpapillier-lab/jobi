/**
 * EET 2.0 – datová zpráva evidované tržby (rozhraní v4.1).
 *
 * Podle oficiální dokumentace Finanční správy (eet.gov.cz → Pro vývojáře):
 *   „Formát a struktura údajů o evidované tržbě a popis datového rozhraní“ v1.2,
 *   EETXMLSchema.xsd a EETServiceSOAP.wsdl verze 4.1,
 *   „Popis položek datové zprávy s příklady jejich vyplnění“ v1.0.
 *
 * Zpráva je SOAP 1.1 s podpisem WS-Security: podepisuje se jen <soap:Body>
 * (exclusive C14N, SHA-256, RSA-SHA256), certifikát poplatníka je
 * v BinarySecurityToken. Klientský TLS certifikát se nepoužívá.
 *
 * Kanonizace: Body i SignedInfo skládáme rovnou v kanonickém tvaru
 * (exc-c14n: deklarace jmenných prostorů na prvním elementu, který je
 * používá, atributy seřazené, prázdné elementy jako párové značky, žádné
 * mezery mezi elementy). Stejný text se vloží do obálky, takže otisk
 * spočítaný z něj odpovídá tomu, co spočítá server.
 *
 * Bez Deno API (jen WebCrypto a fetch), aby šel testovat z vitest.
 */

export const EET_NS = "http://fs.gov.cz/eet/schema/v4";
export const EET_SOAP_ACTION = "http://fs.gov.cz/eet/OdeslaniTrzby";
export const EET_URL = {
  playground: "https://pg.trzbyeet.gov.cz/eet/services/EETServiceSOAP/v4",
  produkce: "https://trzbyeet.gov.cz/eet/services/EETServiceSOAP/v4",
} as const;
export type EetProstredi = keyof typeof EET_URL;

/** Mezní doba odezvy (§ 19 ZoET: nejméně 2 s). */
export const EET_TIMEOUT_MS = 5000;
/** Celá zpráva včetně obálky smí mít nejvýš 12 kB (kritická kontrola 5). */
export const EET_MAX_BAJTU = 12 * 1024;

const SOAP_NS = "http://schemas.xmlsoap.org/soap/envelope/";
const WSU_NS = "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd";
const WSSE_NS = "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd";
const DS_NS = "http://www.w3.org/2000/09/xmldsig#";
const C14N = "http://www.w3.org/2001/10/xml-exc-c14n#";
const RSA_SHA256 = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256";
const SHA256 = "http://www.w3.org/2001/04/xmlenc#sha256";
const X509V3 = "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-x509-token-profile-1.0#X509v3";
const BASE64BIN = "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary";

// ── Formáty položek (masky z technické specifikace) ─────────────────────────
export const RE_EIC = /^CZ[0-9]{8,10}$/;

/**
 * EIČ do hlášek a přehledů. U fyzické osoby je EIČ „CZ“ + rodné číslo, proto
 * se z delšího čísla ukazují jen poslední tři číslice; EIČ firmy (CZ + 8
 * číslic = IČO, veřejný údaj) zůstává celé.
 */
export function eicProZobrazeni(eic: string | null | undefined): string {
  const s = String(eic ?? "").replace(/\s/g, "").toUpperCase();
  const m = /^CZ([0-9]+)$/.exec(s);
  if (!m || m[1].length <= 8) return s;
  return `CZ${"•".repeat(m[1].length - 3)}${m[1].slice(-3)}`;
}
export const RE_ID_JEDNOTKY = /^[1-9][0-9]{0,8}$/;
export const RE_ID_POKL = /^[0-9a-zA-Z.,:;/#\-_ ]{1,20}$/;
export const RE_PORAD_CIS = /^[0-9a-zA-Z.,:;/#\-_ ]{1,25}$/;
export const RE_CASTKA = /^((0|-?[1-9]\d{0,7})\.\d\d|-0\.(0[1-9]|[1-9]\d))$/;
export const RE_POK = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}-[0-9a-fA-F]{2}$/;
const RE_CAS = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(Z|[+-]\d\d:\d\d)$/;
const RE_UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/;

/**
 * Částka ve tvaru EET: dvě desetinná místa, tečka, bez vedoucích nul, bez „-0.00“.
 * Počítá v haléřích, ať 0.1 + 0.2 nedá 0.30000000000000004.
 */
export function formatCastka(castka: number): string {
  if (!Number.isFinite(castka)) throw new Error("Částka není číslo.");
  const halere = Math.round(castka * 100);
  if (Math.abs(halere) >= 10_000_000_000) throw new Error("Částka je mimo rozsah EET (±100 mil. Kč).");
  if (halere === 0) return "0.00";
  const abs = Math.abs(halere);
  const text = `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
  return halere < 0 ? `-${text}` : text;
}

/**
 * Datum a čas v české časové zóně s posunem (+01:00 zimní, +02:00 letní čas),
 * přesně na sekundy: 2027-01-09T04:25:28+01:00.
 */
export function formatCasCz(d: Date): string {
  const casti = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Prague",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const v = (t: string) => casti.find((p) => p.type === t)?.value ?? "00";
  const mistni = Date.UTC(Number(v("year")), Number(v("month")) - 1, Number(v("day")), Number(v("hour")), Number(v("minute")), Number(v("second")));
  const posunMin = Math.round((mistni - Math.floor(d.getTime() / 1000) * 1000) / 60000);
  const znak = posunMin < 0 ? "-" : "+";
  const a = Math.abs(posunMin);
  const posun = `${znak}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
  return `${v("year")}-${v("month")}-${v("day")}T${v("hour")}:${v("minute")}:${v("second")}${posun}`;
}

// ── Data zprávy ─────────────────────────────────────────────────────────────
export type EetData = {
  eicPopl: string;
  idJednotky: string;
  idPokl: string;
  poradCis: string;
  /** Už naformátováno (formatCasCz) – při opakování musí zůstat stejné. */
  datTrzby: string;
  /** Už naformátováno (formatCastka). */
  celkTrzba: string;
};

export type EetHlavicka = {
  uuidZpravy: string;
  datOdesl: string;
  prvniZaslani: boolean;
  overeni?: boolean;
};

/** Chyby ve Data, které by server odmítl (kritické) nebo označil varováním. Prázdné pole = v pořádku. */
export function zkontrolujData(d: EetData): string[] {
  const chyby: string[] = [];
  if (!RE_EIC.test(d.eicPopl)) chyby.push("EIČ musí mít tvar CZ a 8–10 číslic.");
  if (!RE_ID_JEDNOTKY.test(d.idJednotky)) chyby.push("Číslo evidenční jednotky musí být celé číslo 1–999999999.");
  if (!RE_ID_POKL.test(d.idPokl)) chyby.push("Označení pokladního zařízení má nepovolené znaky nebo délku.");
  if (!RE_PORAD_CIS.test(d.poradCis)) chyby.push("Pořadové číslo tržby má nepovolené znaky nebo délku.");
  if (!RE_CAS.test(d.datTrzby)) chyby.push("Datum a čas tržby nemá tvar podle specifikace.");
  if (!RE_CASTKA.test(d.celkTrzba)) chyby.push("Částka nemá tvar podle specifikace.");
  return chyby;
}

/**
 * Propustná kontrola 5: číslo jednotky přidělené v DIS+ má aspoň dvě číslice
 * a končí 1–4. Jiné číslo server přijme, ale vrátí varování 6.
 */
export function jednotkaVypadaPlatne(id: string): boolean {
  return /^[1-9][0-9]{0,7}[1-4]$/.test(id);
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;").replace(/\t/g, "&#x9;").replace(/\n/g, "&#xA;").replace(/\r/g, "&#xD;");

/** Atributy v kanonickém pořadí (bez jmenného prostoru → podle názvu). */
function atributy(a: Record<string, string | undefined>): string {
  return Object.keys(a)
    .filter((k) => a[k] !== undefined)
    .sort()
    .map((k) => ` ${k}="${esc(a[k] as string)}"`)
    .join("");
}

/** <soap:Body> v kanonickém tvaru exc-c14n (bez InclusiveNamespaces). */
export function kanonickeBody(h: EetHlavicka, d: EetData, bodyId: string): string {
  const hl = atributy({
    uuid_zpravy: h.uuidZpravy,
    dat_odesl: h.datOdesl,
    prvni_zaslani: h.prvniZaslani ? "true" : "false",
    overeni: h.overeni ? "true" : undefined,
  });
  const data = atributy({
    eic_popl: d.eicPopl,
    id_jednotky: d.idJednotky,
    id_pokl: d.idPokl,
    porad_cis: d.poradCis,
    dat_trzby: d.datTrzby,
    celk_trzba: d.celkTrzba,
  });
  return `<soap:Body xmlns:soap="${SOAP_NS}" xmlns:wsu="${WSU_NS}" wsu:Id="${bodyId}">`
    + `<eet:Trzba xmlns:eet="${EET_NS}">`
    + `<eet:Hlavicka${hl}></eet:Hlavicka>`
    + `<eet:Data${data}></eet:Data>`
    + `</eet:Trzba></soap:Body>`;
}

/** <ds:SignedInfo> v kanonickém tvaru. */
export function kanonickeSignedInfo(bodyId: string, digestB64: string): string {
  return `<ds:SignedInfo xmlns:ds="${DS_NS}">`
    + `<ds:CanonicalizationMethod Algorithm="${C14N}"></ds:CanonicalizationMethod>`
    + `<ds:SignatureMethod Algorithm="${RSA_SHA256}"></ds:SignatureMethod>`
    + `<ds:Reference URI="#${bodyId}">`
    + `<ds:Transforms><ds:Transform Algorithm="${C14N}"></ds:Transform></ds:Transforms>`
    + `<ds:DigestMethod Algorithm="${SHA256}"></ds:DigestMethod>`
    + `<ds:DigestValue>${digestB64}</ds:DigestValue>`
    + `</ds:Reference></ds:SignedInfo>`;
}

export function bajtyNaBase64(b: ArrayBuffer | Uint8Array): string {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

export function base64NaBajty(b64: string): Uint8Array {
  const s = atob(b64.replace(/\s+/g, ""));
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}

const utf8 = (s: string) => new TextEncoder().encode(s);

/** Soukromý klíč PKCS#8 (DER) → CryptoKey pro RSA-SHA256. */
export function importujKlic(pkcs8: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey("pkcs8", pkcs8 as BufferSource, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
}

export function noveUuid(): string {
  return crypto.randomUUID();
}

/** Podepsaná SOAP zpráva připravená k odeslání. */
export async function sestavZpravu(h: EetHlavicka, d: EetData, podpis: { certDerB64: string; klic: CryptoKey }): Promise<string> {
  const chyby = zkontrolujData(d);
  if (!RE_UUID.test(h.uuidZpravy)) chyby.push("UUID zprávy nemá správný tvar.");
  if (!RE_CAS.test(h.datOdesl)) chyby.push("Datum odeslání nemá správný tvar.");
  if (chyby.length) throw new Error(chyby.join(" "));

  const id = h.uuidZpravy.replace(/-/g, "");
  const bodyId = `B-${id}`;
  const certId = `X509-${id}`;
  const body = kanonickeBody(h, d, bodyId);
  const digest = bajtyNaBase64(await crypto.subtle.digest("SHA-256", utf8(body)));
  const signedInfo = kanonickeSignedInfo(bodyId, digest);
  const podpisB64 = bajtyNaBase64(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", podpis.klic, utf8(signedInfo)));

  const xml = `<?xml version="1.0" encoding="UTF-8"?>`
    + `<soap:Envelope xmlns:soap="${SOAP_NS}">`
    + `<soap:Header>`
    + `<wsse:Security xmlns:wsse="${WSSE_NS}" xmlns:wsu="${WSU_NS}" soap:mustUnderstand="1">`
    + `<wsse:BinarySecurityToken EncodingType="${BASE64BIN}" ValueType="${X509V3}" wsu:Id="${certId}">${podpis.certDerB64}</wsse:BinarySecurityToken>`
    + `<ds:Signature xmlns:ds="${DS_NS}">`
    + signedInfo
    + `<ds:SignatureValue>${podpisB64}</ds:SignatureValue>`
    + `<ds:KeyInfo><wsse:SecurityTokenReference><wsse:Reference URI="#${certId}" ValueType="${X509V3}"/></wsse:SecurityTokenReference></ds:KeyInfo>`
    + `</ds:Signature>`
    + `</wsse:Security>`
    + `</soap:Header>`
    + body
    + `</soap:Envelope>`;
  if (utf8(xml).length > EET_MAX_BAJTU) throw new Error("Datová zpráva je větší než 12 kB.");
  return xml;
}

// ── Odpověď ─────────────────────────────────────────────────────────────────
export type EetVarovani = { kod: number; text: string };
export type EetOdpoved =
  | { typ: "potvrzeni"; pok: string; test: boolean; datPrij: string | null; uuidZpravy: string | null; varovani: EetVarovani[] }
  | { typ: "chyba"; kod: number; text: string; test: boolean; datOdmit: string | null; uuidZpravy: string | null; varovani: EetVarovani[] };

function atribut(tag: string, nazev: string): string | null {
  const m = new RegExp(`\\s${nazev}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag);
  return m ? (m[2] ?? m[3] ?? "") : null;
}

const bezMezer = (s: string) => s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/\s+/g, " ").trim();
const jeTrue = (v: string | null) => v === "true" || v === "1";

/**
 * Rozebere odpověď systému EET (potvrzení s POK, nebo chyba). Prefix
 * jmenného prostoru je libovolný. Neznámý tvar (HTML stránka, SOAP Fault…)
 * = null – volající to bere jako dočasnou chybu a zkusí to znovu.
 */
export function rozeberOdpoved(xml: string): EetOdpoved | null {
  const el = (nazev: string) => new RegExp(`<(?:[A-Za-z_][\\w.-]*:)?${nazev}\\b([^>]*?)(/>|>([\\s\\S]*?)</(?:[A-Za-z_][\\w.-]*:)?${nazev}>)`, "g");
  const hlavicka = el("Hlavicka").exec(xml);
  const hlAttr = hlavicka?.[1] ?? "";
  const varovani: EetVarovani[] = [];
  for (const m of xml.matchAll(el("Varovani"))) {
    const kod = Number(atribut(m[1], "kod_varov"));
    if (Number.isFinite(kod)) varovani.push({ kod, text: bezMezer(m[3] ?? "") });
  }
  const potvrzeni = el("Potvrzeni").exec(xml);
  if (potvrzeni) {
    const pok = atribut(potvrzeni[1], "pok");
    if (!pok || !RE_POK.test(pok)) return null;
    return {
      typ: "potvrzeni",
      pok,
      test: jeTrue(atribut(potvrzeni[1], "test")),
      datPrij: atribut(hlAttr, "dat_prij"),
      uuidZpravy: atribut(hlAttr, "uuid_zpravy"),
      varovani,
    };
  }
  const chyba = el("Chyba").exec(xml);
  if (chyba) {
    const kod = Number(atribut(chyba[1], "kod"));
    if (!Number.isFinite(kod)) return null;
    return {
      typ: "chyba",
      kod,
      text: bezMezer(chyba[3] ?? ""),
      test: jeTrue(atribut(chyba[1], "test")),
      datOdmit: atribut(hlAttr, "dat_odmit"),
      uuidZpravy: atribut(hlAttr, "uuid_zpravy"),
      varovani,
    };
  }
  return null;
}

/**
 * Co s chybou dál:
 *  - „znovu“: dočasná (kód −1 a záporné, výpadek, timeout) – poslat znovu s prvni_zaslani=false,
 *  - „oprava“: kritická (2–8 a další kladné) – zpráva by neprošla ani podruhé, potřebuje zásah
 *    (certifikát, EIČ, nastavení),
 *  - kód 0 = ověřovací mód prošel (nic se neeviduje).
 */
export function povahaChyby(kod: number): "znovu" | "oprava" | "overeno" {
  if (kod === 0) return "overeno";
  if (kod < 0) return "znovu";
  return "oprava";
}

/** Lidský text chyby pro obsluhu (texty EET jsou bez diakritiky). */
export function textChyby(kod: number, text?: string): string {
  const znamy: Record<number, string> = {
    [-1]: "Dočasná chyba na straně finanční správy, zkusíme to znovu.",
    2: "Kódování zprávy není platné.",
    3: "Zpráva neodpovídá schématu EET.",
    4: "Neplatný podpis – zkontrolujte certifikát EET.",
    6: "EIČ firmy má chybný tvar.",
    7: "Zpráva je příliš velká.",
    8: "Zpráva nebyla zpracována kvůli technické chybě nebo chybě dat.",
  };
  return znamy[kod] ?? (kod < 0 ? "Dočasná chyba na straně finanční správy, zkusíme to znovu." : `Chyba EET ${kod}${text ? `: ${text}` : ""}`);
}

export type VysledekOdeslani =
  | { ok: true; odpoved: EetOdpoved; http: number; transakce: string | null; ms: number }
  | { ok: false; duvod: "timeout" | "sit" | "neznama_odpoved"; detail: string; http: number | null; transakce: string | null; ms: number };

/** Odešle zprávu a počká nejvýš `timeoutMs`. Nikdy nevyhazuje – vrací výsledek. */
export async function odeslatZpravu(url: string, xml: string, timeoutMs = EET_TIMEOUT_MS, f: typeof fetch = fetch): Promise<VysledekOdeslani> {
  const start = Date.now();
  const ctrl = new AbortController();
  const casovac = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await f(url, {
      method: "POST",
      headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: `"${EET_SOAP_ACTION}"` },
      body: xml,
      signal: ctrl.signal,
    });
    const text = await res.text();
    const transakce = res.headers.get("X-Global-Transaction-Id");
    const odpoved = rozeberOdpoved(text);
    if (!odpoved) return { ok: false, duvod: "neznama_odpoved", detail: `HTTP ${res.status}: ${bezMezer(text).slice(0, 200)}`, http: res.status, transakce, ms: Date.now() - start };
    return { ok: true, odpoved, http: res.status, transakce, ms: Date.now() - start };
  } catch (e) {
    const timeout = ctrl.signal.aborted;
    return { ok: false, duvod: timeout ? "timeout" : "sit", detail: timeout ? `Bez odpovědi do ${timeoutMs / 1000} s.` : String((e as Error)?.message ?? e).slice(0, 200), http: null, transakce: null, ms: Date.now() - start };
  } finally {
    clearTimeout(casovac);
  }
}

// ── Pravidla: co se eviduje ─────────────────────────────────────────────────
/**
 * Zrcadlo pravidla v databázi (public.eet_ma_evidovat): stejná pravidla
 * ukazuje aplikace obsluze ještě před zaplacením. Kontaktní platba (§ 5, § 6
 * ZoET): hotovost vždy, karta na provozovně (terminál), převod jen když ho
 * zákazník zadal na provozovně (QR u pultu). Dálkový převod a dobírka přes
 * poštovní službu převedená na účet se neevidují.
 */
export type PohybProEet = {
  smer: "prijem" | "vydej";
  druh: string;
  zpusob: "cash" | "card" | "transfer";
  kategorie?: string | null;
  /** Ruční volba obsluhy: true = evidovat, false = neevidovat, null = podle pravidla. */
  eetEvidovat?: boolean | null;
};

export function maSeEvidovat(p: PohybProEet, o: { dyskoEvidovat?: boolean } = {}): boolean {
  if (p.smer !== "prijem") return false;
  if (!["zakazka", "zaloha", "faktura", "prijem"].includes(p.druh)) return false;
  if (p.eetEvidovat === false) return false;
  // Dýško zaměstnanců se neeviduje nikdy – ani když je zaplacené převodem „na provozovně“.
  if (p.druh === "prijem" && (p.kategorie ?? "").trim().toLowerCase() === "dýško" && !o.dyskoEvidovat) return false;
  if (p.zpusob === "transfer") return p.eetEvidovat === true;
  return true;
}
