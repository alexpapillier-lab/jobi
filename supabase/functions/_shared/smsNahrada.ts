/**
 * Záchrana neodeslané SMS z vlastního čísla (iPhone): co smí obsluha se
 * zprávou udělat. Stejné pravidlo používá chat (která tlačítka ukázat)
 * i sms-send (co pustit). Bez Deno API, testuje vitest.
 */

/** Telefon zprávu prokazatelně neodeslal. */
const JISTE_NEODESLANO = new Set(["iphone_offline", "iphone_odpojen", "iphone_odmitnuto", "iphone_stazeno"]);

/**
 * "jiste" = neodešla, jde poslat znovu; "nejiste" = možná odešla, jen po
 * výslovném potvrzení; "fronta" = čeká na telefon, nejdřív stáhnout z fronty;
 * null = není co zachraňovat (odešla, nebo to není zpráva z iPhonu).
 */
export type MoznostNahrady = "jiste" | "nejiste" | "fronta" | null;

export function moznostNahrady(status: string | null | undefined, chybaKod: string | null | undefined): MoznostNahrady {
  if (status === "accepted") return "fronta";
  if (status !== "failed" && status !== "canceled") return null;
  if (chybaKod === "iphone_nejiste") return "nejiste";
  return JISTE_NEODESLANO.has(chybaKod ?? "") ? "jiste" : null;
}

export type CestaNahrady = "iphone" | "jobi";
export type ZadostONahradu = { id: string; cesta: CestaNahrady; potvrzeno: boolean };

/** Žádost o náhradu z těla požadavku; undefined = běžná zpráva, null = neplatná žádost. */
export function zadostONahradu(telo: Record<string, unknown> | null | undefined): ZadostONahradu | null | undefined {
  const n = telo?.nahrada;
  if (n === undefined || n === null) return undefined;
  const { id, cesta, potvrzeno } = n as Record<string, unknown>;
  if (typeof id !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null;
  if (cesta !== "iphone" && cesta !== "jobi") return null;
  return { id: id.toLowerCase(), cesta, potvrzeno: potvrzeno === true };
}

/** Klíč rezervace: jedna neodeslaná zpráva = nejvýš jedna náhrada, ať jde kteroukoli cestou. */
export const klicNahrady = (id: string) => `nahrada:${id}`;

/** Proč náhradu za zprávu v tomhle stavu neposlat (null = poslat). */
export function odmitnutiNahrady(
  z: ZadostONahradu, status: string | null | undefined, chybaKod: string | null | undefined,
): { error: string; code: string } | null {
  switch (moznostNahrady(status, chybaKod)) {
    case "jiste": return null;
    case "nejiste": return z.potvrzeno ? null : { error: "Zpráva možná odešla. Podívejte se do telefonu a odeslání potvrďte.", code: "nejiste_potvrdit" };
    case "fronta": return { error: "Zpráva ještě čeká na telefon. Nejdřív ji stáhněte z fronty.", code: "ceka_ve_fronte" };
    default: return { error: "Tahle zpráva nepotřebuje poslat znovu.", code: "neni_co_nahradit" };
  }
}
