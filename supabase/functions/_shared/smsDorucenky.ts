/**
 * Doručenky SMS (stavové webhooky Twilia).
 *
 * Při odeslání se Twiliu předá `StatusCallback` na edge funkci `sms-status`.
 * Twilio pak posílá změny stavu zprávy: queued → sent → delivered, případně
 * undelivered / failed. Do `sms_messages.status` je zapisuje databázová funkce
 * `sms_dorucenka()` (migrace 20261218100000_sms_dorucenky.sql), která
 * hlídá, že stav nejde zpátky – webhooky chodí v libovolném pořadí.
 *
 * Pořadí stavů je tady i v SQL (`sms_stav_poradi`); test hlídá, že sedí.
 *
 * Soubor importuje i aplikace (popisky v chatu) a vitest – nesmí sáhnout
 * na `Deno`.
 */

/** Twilio stavy odchozí zprávy a jejich pořadí. Vyšší číslo = dál v životě zprávy. */
export const PORADI_STAVU: Readonly<Record<string, number>> = {
  accepted: 1,
  scheduled: 1,
  queued: 2,
  sending: 3,
  sent: 4,
  // Konečné stavy. Mezi sebou se nepřepisují (stejné pořadí).
  delivered: 5,
  undelivered: 5,
  failed: 5,
  canceled: 5,
  // „read“ existuje jen u WhatsApp/RCS, ale kdyby přišel, je až po doručení.
  read: 6,
};

/** Pořadí stavu; neznámý / prázdný stav = 0 (cokoli známého ho přepíše). */
export function poradiStavu(status: string | null | undefined): number {
  return PORADI_STAVU[(status ?? "").trim().toLowerCase()] ?? 0;
}

/** Smí nový stav přepsat dosavadní? Jen když je v životě zprávy dál. */
export function smiPrepsatStav(dosavadni: string | null | undefined, novy: string | null | undefined): boolean {
  const n = poradiStavu(novy);
  return n > 0 && n > poradiStavu(dosavadni);
}

export type Dorucenka = { sid: string; status: string; chybaKod: string | null };

/**
 * Doručenka z parametrů webhooku. `null` = nic k zápisu (chybí SID nebo
 * neznámý stav) – funkce přesto odpoví 2xx, aby Twilio nehlásilo chybu.
 */
export function dorucenkaZParametru(p: Record<string, string | undefined>): Dorucenka | null {
  const sid = (p.MessageSid ?? p.SmsSid ?? "").trim();
  const status = (p.MessageStatus ?? p.SmsStatus ?? "").trim().toLowerCase();
  if (!/^(SM|MM)[0-9a-fA-F]{32}$/.test(sid)) return null;
  if (!poradiStavu(status)) return null;
  const kod = (p.ErrorCode ?? "").trim();
  return { sid, status, chybaKod: /^\d{1,6}$/.test(kod) && kod !== "0" ? kod : null };
}

/**
 * URL pro `StatusCallback`. Přednost má `TWILIO_STATUS_CALLBACK_URL`
 * (Edge secret), jinak `${SUPABASE_URL}/functions/v1/sms-status`.
 * Lokální adresa (http, localhost, kong) se nepředává – Twilio by na ni
 * nedosáhlo a každá zpráva by v jeho logu skončila chybou 11200.
 */
export function urlDorucenek(env: { zUrl?: string | null; supabaseUrl?: string | null }): string | null {
  const explicitni = env.zUrl?.trim().replace(/\/$/, "");
  const url = explicitni || (env.supabaseUrl?.trim() ? `${env.supabaseUrl.trim().replace(/\/$/, "")}/functions/v1/sms-status` : "");
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return null;
    if (u.hostname === "localhost" || u.hostname === "kong" || u.hostname.startsWith("127.") || u.hostname.endsWith(".local")) return null;
    return url;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Zobrazení v chatu
// ---------------------------------------------------------------------------

export type DruhStavu = "ceka" | "odeslano" | "doruceno" | "nedoruceno" | "zruseno";

export type PopisStavu = {
  druh: DruhStavu;
  /** Krátký text pod bublinou. */
  text: string;
  /** Delší vysvětlení (tooltip, u nedoručené i viditelně). */
  vysvetleni: string;
};

/** Twilio kódy chyb doručení, se kterými se v Česku reálně setkáme. */
const VYSVETLENI_CHYB: Readonly<Record<string, string>> = {
  "30001": "Twilio zprávu nestihlo odeslat (přetížená fronta). Zkuste ji poslat znovu.",
  "30002": "Účet SMS je pozastavený. Ozvěte se prosím podpoře Jobi.",
  "30003": "Telefon zákazníka byl nedostupný (vypnutý nebo bez signálu) a operátor zprávu přestal doručovat.",
  "30004": "Doručení zablokoval operátor nebo zákazník (blokování SMS).",
  "30005": "Číslo neexistuje nebo už není aktivní. Ověřte telefon zákazníka.",
  "30006": "Na číslo nejde poslat SMS (pevná linka nebo nedostupný operátor).",
  "30007": "Operátor zprávu odfiltroval jako nevyžádanou.",
  "30008": "Operátor nesdělil důvod nedoručení.",
  "iphone_offline": "Telefon v servisu zprávu do dvou hodin nevyzvedl (vypnutý, bez internetu nebo zavřená aplikace Jobi SMS). Neodešla, pošlete ji znovu.",
  "iphone_odpojen": "Telefon v servisu byl odpojen dřív, než zprávu odeslal. Pošlete ji znovu.",
  "iphone_odmitnuto": "Telefon v servisu zprávu neodeslal. Zkontrolujte signál, SIM kartu a číslo zákazníka.",
  "iphone_nejiste": "Telefon v servisu odeslání nepotvrdil. Než zprávu pošlete znovu, podívejte se do něj, ať ji zákazník nedostane dvakrát.",
  "21610": "Zákazník si SMS z čísla Jobi odhlásil (STOP).",
};

export function vysvetleniChyby(kod: string | null | undefined): string {
  const k = (kod ?? "").trim();
  if (k && VYSVETLENI_CHYB[k]) return VYSVETLENI_CHYB[k];
  return k ? `Operátor zprávu nedoručil (kód ${k}).` : "Operátor zprávu nedoručil.";
}

/**
 * Popis stavu odchozí zprávy pro chat. Neznámý stav a starší zprávy bez
 * doručenky (zůstaly `queued`) se ukazují jako „Odesláno“ – Twilio je přijal.
 */
export function popisStavuSms(status: string | null | undefined, chybaKod?: string | null): PopisStavu {
  const s = (status ?? "").trim().toLowerCase();
  switch (s) {
    case "delivered":
    case "read":
      return { druh: "doruceno", text: "Doručeno", vysvetleni: "Operátor potvrdil doručení do telefonu zákazníka." };
    case "undelivered":
    case "failed":
      return { druh: "nedoruceno", text: "Nedoručeno", vysvetleni: vysvetleniChyby(chybaKod) };
    case "canceled":
      return { druh: "zruseno", text: "Zrušeno", vysvetleni: "Odeslání bylo zrušeno, zpráva neodešla." };
    case "accepted":
      return { druh: "ceka", text: "Čeká na telefon", vysvetleni: "Zprávu odešle telefon v servisu, jakmile si ji vyzvedne." };
    case "sent":
      return { druh: "odeslano", text: "Odesláno", vysvetleni: "Předáno operátorovi, čeká se na potvrzení doručení." };
    default:
      return { druh: "odeslano", text: "Odesláno", vysvetleni: "Zprávu převzala SMS brána. Potvrzení doručení zatím nepřišlo." };
  }
}
