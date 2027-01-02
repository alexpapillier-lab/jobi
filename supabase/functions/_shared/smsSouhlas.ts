/**
 * Souhlasy se SMS: druhy a přesné znění. Sdílí ho aplikace (karta zákazníka,
 * zakázka), portál (podpis zakázkového listu) a webová objednávka – do
 * evidence (`sms_souhlasy.zneni`) se ukládá přesně ten text, který zákazník
 * viděl. Bez `Deno`, ať jde importovat i do aplikace a vitestu.
 */
export const DRUHY_SOUHLASU = ["servisni", "recenze", "marketing"] as const;
export type DruhSouhlasu = (typeof DRUHY_SOUHLASU)[number];

export const NAZEV_DRUHU: Record<DruhSouhlasu, string> = {
  servisni: "Servisní SMS k zakázkám",
  recenze: "Žádosti o hodnocení",
  marketing: "Marketingové SMS",
};

export function zneniSouhlasu(druh: DruhSouhlasu, nazevServisu: string): string {
  const s = (nazevServisu ?? "").trim() || "servisu";
  switch (druh) {
    case "servisni":
      return `Souhlasím se zasíláním servisních SMS k mým zakázkám (stav opravy, vyzvednutí) od ${s}.`;
    case "recenze":
      return `Souhlasím se zasláním SMS se žádostí o hodnocení služeb ${s}.`;
    case "marketing":
      return `Souhlasím se zasíláním obchodních sdělení (nabídky, akce) formou SMS od ${s}.`;
  }
}

export const POPIS_ZPUSOBU: Record<string, string> = {
  prijem_zakazky: "při příjmu zakázky",
  podpis_zakazkoveho_listu: "při elektronickém podpisu zakázkového listu",
  webova_objednavka: "ve webové objednávce",
  karta_zakaznika: "v kartě zákazníka",
  sms_stop: "odpovědí STOP",
  sms_start: "odpovědí START",
};

/** Očistí volbu souhlasů z formuláře / API: jen známé druhy s hodnotou true. */
export function zvoleneSouhlasy(vstup: unknown): DruhSouhlasu[] {
  if (!vstup || typeof vstup !== "object") return [];
  const o = vstup as Record<string, unknown>;
  return DRUHY_SOUHLASU.filter((d) => o[d] === true);
}

/**
 * Je text oficiálním zněním souhlasu daného druhu (s libovolným názvem
 * servisu)? Portál a webový formulář posílají znění, které zákazník viděl;
 * server ho uloží, jen když odpovídá šabloně – nic jiného se jako
 * „souhlas“ zapsat nedá.
 */
export function jePlatneZneni(druh: DruhSouhlasu, text: unknown): text is string {
  if (typeof text !== "string" || text.length > 400) return false;
  const vzor = zneniSouhlasu(druh, "\u0000");
  const [pred, za] = vzor.split("\u0000");
  if (!text.startsWith(pred) || !text.endsWith(za)) return false;
  const nazev = text.slice(pred.length, text.length - za.length);
  return nazev.length >= 1 && nazev.length <= 200 && !/[\n\r]/.test(nazev);
}

/**
 * Smí pravidlo s podmínkou „Poslat i bez zapsaného souhlasu“ zprávu poslat?
 * Jen servisní zpráva k zakázce a jen když o souhlasu není žádný záznam.
 * Kdo SMS odvolal nebo poslal STOP, nedostane ji nikdy. Volající musí navíc
 * ověřit, že zpráva odchází z vlastní SIM servisu, ne ze sdíleného čísla.
 */
export function smiBezSouhlasu(ucel: string, duvod: string | null | undefined): boolean {
  return ucel === "servisni" && duvod === "bez_souhlasu";
}
