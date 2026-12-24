/**
 * PPL CPL API (myAPI2) – čistá logika pro přepravu mezi pobočkami (Zásilky).
 *
 * Tady jen to, co jde testovat bez sítě; volání PPL dělá edge funkce
 * zasilka-ppl.
 *
 * Jak PPL funguje:
 *   – OAuth2 client_credentials na /login/getAccessToken (scope myapi2),
 *     token platí 30 min, PPL povolí nejvýš 12 tokenů za minutu → cache;
 *   – vytvoření zásilky je asynchronní: POST /shipment/batch vrátí 201
 *     a v hlavičce Location id dávky; GET /shipment/batch/{id} pak vrací
 *     items[].shipmentNumber, importState (Accepted|InProcess|Complete|Error)
 *     a odkazy na štítek (completeLabel.labelUrls[] nebo items[].labelUrl);
 *   – štítek se stahuje jako PDF s Bearer tokenem;
 *   – API bere jen ASCII (jména, ulice i poznámka bez diakritiky);
 *   – svoz se přes API neobjednává: účet má pravidelný svoz na registrované
 *     adrese (v Jobi příznak pobočky ppl_svoz), jinak se balík podá
 *     na výdejním místě PPL;
 *   – storno jen do převzetí: POST /shipment/{číslo}/cancel.
 * Testovací prostředí api-dev s ostrými údaji nefunguje (invalid_client),
 * proto ho Jobi nenabízí.
 */

import { coChybiPobocce, rozdelUlici, telefonProDpd, type PobockaProDpd } from "./dpd.ts";

export const PPL_BASE = "https://api.dhl.com/ecs/ppl/myapi2";
export const PPL_SCOPE = "myapi2";

/** Text jen v tisknutelném ASCII (PPL diakritiku odmítá): „Žluté Pole“ → „Zlute Pole“. */
export function ascii(s: string | null | undefined): string {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    // Znaky, které se rozkladem nezbaví diakritiky.
    .replace(/[łŁđĐøØßæÆœŒ]/g, (c) => ({ ł: "l", Ł: "L", đ: "d", Đ: "D", ø: "o", Ø: "O", ß: "ss", æ: "ae", Æ: "AE", œ: "oe", Œ: "OE" } as Record<string, string>)[c] ?? "")
    .replace(/[\u2018\u2019\u201A]/g, "'")
    .replace(/[\u201C\u201D\u201E]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\s\u00A0]+/g, " ")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/ {2,}/g, " ")
    .trim();
}

export type AdresaPpl = {
  name: string;
  name2?: string;
  street: string;
  city: string;
  zipCode: string;
  country: "CZ";
  phone: string;
  email?: string;
};

/**
 * Adresa pobočky pro PPL; null = chybí něco, bez čeho PPL zásilku nevezme
 * (stejné požadavky jako u DPD, viz coChybiPobocce). Název = firma pobočky,
 * jinak název servisu; do name2 název servisu, jinak pobočky (co se od name
 * liší). Kontaktní osoba se jako jméno nepoužívá.
 */
export function adresaPobockyPpl(b: PobockaProDpd, nazevServisu: string): AdresaPpl | null {
  if (coChybiPobocce(b).length > 0) return null;
  const ulice = rozdelUlici(b.address_street ?? "");
  const telefon = telefonProDpd(b.phone)!;
  const name = ascii(b.company_name?.trim() || nazevServisu.trim() || b.name).slice(0, 50);
  const name2 = [nazevServisu, b.name].map((x) => ascii(x).slice(0, 50)).find((x) => x && x.toLowerCase() !== name.toLowerCase()) ?? "";
  const email = b.email?.trim();
  return {
    name,
    ...(name2 ? { name2 } : {}),
    street: ascii(`${ulice.street} ${ulice.houseNumber}`).slice(0, 60),
    city: ascii(b.address_city).slice(0, 50),
    zipCode: String(b.address_zip ?? "").replace(/\s/g, ""),
    country: "CZ",
    phone: telefon.slice(0, 30),
    ...(email && /^[\x21-\x7E]+@[\x21-\x7E]+$/.test(email) ? { email: email.slice(0, 50) } : {}),
  };
}

/** Reference zásilky (referenceId) – jen ASCII, jedinečná i při opakovaném založení. */
export function referencePpl(cisloZasilky: number | string, ted: Date = new Date()): string {
  return `JOBI-Z${String(cisloZasilky).padStart(4, "0")}-${ted.getTime().toString(36).toUpperCase()}`;
}

/** Tělo POST /shipment/batch: jedna zásilka, víc balíků jako shipmentSet, štítek A4. */
export function teloDavky(p: {
  reference: string;
  produkt: string;
  baliku: number;
  poznamka?: string | null;
  odesilatel: AdresaPpl;
  prijemce: AdresaPpl;
}) {
  const baliku = Math.min(Math.max(Math.trunc(p.baliku) || 1, 1), 20);
  const poznamka = ascii(p.poznamka).slice(0, 200);
  return {
    labelSettings: {
      format: "Pdf",
      completeLabelSettings: { isCompleteLabelRequested: true, pageSize: "A4", position: 1 },
    },
    shipments: [{
      referenceId: p.reference,
      productType: p.produkt,
      ...(poznamka ? { note: poznamka } : {}),
      sender: p.odesilatel,
      recipient: p.prijemce,
      ...(baliku > 1 ? { shipmentSet: { numberOfShipments: baliku } } : {}),
    }],
  };
}

/** Id dávky z hlavičky Location (…/shipment/batch/{id}). */
export function idDavky(location: string | null | undefined): string | null {
  const seg = String(location ?? "").split("?")[0].split("/").filter(Boolean).pop();
  return seg && /^[A-Za-z0-9._-]+$/.test(seg) ? seg : null;
}

export type VysledekDavky = {
  /** pending = PPL dávku ještě zpracovává; complete = čísla i štítek; error = odmítnuto. */
  stav: "pending" | "complete" | "error";
  cisla: string[];
  /** Odkaz na celý štítek (všechny balíky), jinak první štítek položky. */
  labelUrl: string | null;
  chyba: string | null;
};

/** Odpověď GET /shipment/batch/{id} → stav, čísla zásilek, štítek, chyby. */
export function vysledekDavky(data: unknown): VysledekDavky {
  const d = (data ?? {}) as Record<string, any>;
  const items = (Array.isArray(d.items) ? d.items : []) as Record<string, any>[];
  const cisla = [...new Set(items.map((i) => i?.shipmentNumber).filter((x): x is string => typeof x === "string" && x !== ""))];
  const chyby = items
    .filter((i) => String(i?.importState ?? "").toLowerCase() === "error")
    .map((i) => [i?.errorCode, i?.errorMessage].filter(Boolean).join(": ") || "chyba bez popisu");
  const labelUrl = (Array.isArray(d.completeLabel?.labelUrls) ? d.completeLabel.labelUrls[0] : null)
    ?? items.find((i) => typeof i?.labelUrl === "string" && i.labelUrl)?.labelUrl
    ?? null;
  if (chyby.length > 0) return { stav: "error", cisla, labelUrl: null, chyba: chyby.join("; ").slice(0, 600) };
  const hotovo = items.length > 0 && items.every((i) => String(i?.importState ?? "").toLowerCase() === "complete");
  return { stav: hotovo && cisla.length > 0 ? "complete" : "pending", cisla, labelUrl: typeof labelUrl === "string" ? labelUrl : null, chyba: null };
}

/**
 * Cesta štítku vůči PPL_BASE. Token se smí poslat jen na API PPL: odkaz
 * odjinud (nebo mimo /ecs/ppl/myapi2) vrací null a nestahuje se.
 */
export function cestaStitku(url: string | null | undefined): string | null {
  if (!url) return null;
  const base = new URL(PPL_BASE);
  // Relativní cesta „/shipment/…“ je vůči PPL_BASE.
  const absolutni = /^\/(?!\/)/.test(url) && !url.startsWith(`${base.pathname}/`) ? `${PPL_BASE}${url}` : url;
  let u: URL;
  try { u = new URL(absolutni, `${PPL_BASE}/`); } catch { return null; }
  if (u.protocol !== "https:" || u.host !== base.host) return null;
  if (!u.pathname.startsWith(`${base.pathname}/`)) return null;
  return `${u.pathname.slice(base.pathname.length)}${u.search}`;
}

export type StavPpl = "created" | "in_transit" | "delivered" | "cancelled";

/**
 * Stav ze sledování (GET /shipment?ShipmentNumbers=…): shipmentState a poslední
 * událost trackAndTrace. Bez pohybu (Active / None) zůstává „created“.
 */
export function stavZeSledovani(data: unknown): { status: StavPpl | null; text: string | null; at: string | null } {
  const s = (Array.isArray(data) ? data[0] : (data as any)?.items?.[0] ?? null) as Record<string, any> | null;
  if (!s) return { status: null, text: null, at: null };
  const stav = String(s.shipmentState ?? "").trim();
  const tt = s.trackAndTrace;
  const udalosti = (Array.isArray(tt?.events) ? tt.events : Array.isArray(tt) ? tt : []) as Record<string, any>[];
  const posledni = [...udalosti].sort((a, b) => String(a?.eventDate ?? "").localeCompare(String(b?.eventDate ?? ""))).pop() ?? null;
  const nazevUdalosti = posledni ? String(posledni.name ?? posledni.eventName ?? posledni.code ?? "").trim() : "";
  const text = [stav, nazevUdalosti].filter(Boolean).join(" · ") || null;
  const at = posledni?.eventDate ? String(posledni.eventDate) : null;
  const k = stav.toLowerCase();
  let status: StavPpl | null;
  // PPL vrací i víc příznaků najednou („Undelivered, DataShipment, Active“).
  // Doručeno je jen stav začínající „Delivered“; storno „Canceled“ / „Deleted.Cancelled“.
  const priznaky = k.split(/[,;]\s*/).map((x) => x.trim()).filter(Boolean);
  const bezPohybu = new Set(["none", "active", "undefined", "created", "datashipment", "undelivered"]);
  // Samotné „Undelivered“ je nezdařený pokus o doručení (na cestě), s Active/DataShipment jen data.
  if (priznaky.length === 0 || (priznaky.every((x) => bezPohybu.has(x)) && priznaky.some((x) => x !== "undelivered"))) status = "created";
  else if (/cancel/.test(k)) status = "cancelled";
  else if (/^delivered/.test(k)) status = "delivered";
  else status = "in_transit";
  return { status, text, at };
}

/**
 * Stav celé zásilky z několika balíků. „Doručeno“ až když dorazily všechny –
 * dřív rozhodl první balík a ztráta druhého se nepoznala.
 */
export function stavVsechBaliku<T extends { status: string | null; text: string | null; at: string | null }>(baliky: T[], pocet: number): T | null {
  const zive = baliky.filter((b) => b.status !== null && b.status !== "cancelled");
  if (zive.length === 0) return baliky.find((b) => b.status === "cancelled") ?? baliky[0] ?? null;
  // Storno části zásilky: čeká se jen na zbylé balíky.
  const ocekavano = Math.max(zive.length, pocet - (baliky.length - zive.length));
  const dorucene = zive.filter((b) => b.status === "delivered");
  if (dorucene.length === ocekavano) return [...dorucene].sort((a, b) => String(a.at ?? "").localeCompare(String(b.at ?? ""))).pop()!;
  const naCeste = zive.find((b) => b.status !== "delivered" && b.status !== "created") ?? zive.find((b) => b.status !== "delivered");
  if (dorucene.length === 0) return naCeste ?? zive[0];
  return { ...(naCeste ?? dorucene[0]), status: "in_transit", at: null, text: `Doručeno ${dorucene.length} z ${ocekavano} balíků` };
}

/** Chyba z odpovědi PPL lidsky (JSON s errors / detail / title, jinak text). */
export function textChybyPpl(status: number, data: unknown): string {
  if (typeof data === "string") return (data.trim() || `HTTP ${status}`).slice(0, 400);
  const d = (data ?? {}) as Record<string, any>;
  const zErrors = d.errors && typeof d.errors === "object"
    ? Object.entries(d.errors as Record<string, unknown>).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : String(v)}`).join("; ")
    : "";
  const t = [d.title || d.error_description || d.error || d.message, d.detail, zErrors].filter(Boolean).join(" – ");
  return (t || `HTTP ${status}`).slice(0, 400);
}

/** Odkaz na veřejné sledování zásilky PPL. */
export function odkazSledovaniPpl(cislo: string): string {
  return `https://www.ppl.cz/vyhledat-zasilku?shipmentId=${encodeURIComponent(cislo)}`;
}

/** Co s balíkem udělat po založení – podle toho, jestli má pobočka odeslání svoz PPL. */
export function predaniTextPpl(pobockaMaSvoz: boolean): string {
  return pobockaMaSvoz
    ? "Štítek nalepte na krabici, balík vezme pravidelný svoz PPL."
    : "Pobočka nemá pravidelný svoz PPL – balík se štítkem podejte na výdejním místě PPL (ParcelShop/ParcelBox).";
}
