/**
 * Přehled zásilek na stránce Zásilky: filtry, hledání, skupiny podle
 * směru, úkoly nahoře a odkazy na veřejné sledování dopravců.
 * Čisté funkce bez databáze – testy v zasilkyPrehled.test.ts.
 */
import { cisloZasilky, nepreveztePolozky, type Zasilka } from "./zasilky";
import { tr, trD, trText } from "../i18n/preklad";

const VLASTNI_SVOZ = trText("Vlastní svoz");
/** Dopravci v nabídce; jinak se píše vlastní název. Ukládá se česky, ať ho kolegové i předávací protokol mají stejný. */
// bez-prekladu: vlastní jména dopravců
export const DOPRAVCI = ["PPL", "Zásilkovna", "Česká pošta", "DPD", "GLS", VLASTNI_SVOZ] as const;

/** Dopravce na obrazovce: jména firem zůstávají, „Vlastní svoz“ se překládá. */
export function nazevDopravce(carrier: string): string {
  return carrier.toLowerCase() === VLASTNI_SVOZ.toLowerCase() ? trD(VLASTNI_SVOZ) : carrier;
}

const bezMezer = (s: string) => s.replace(/\s+/g, "");
const normal = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/**
 * Odkaz na veřejné sledování zásilky u dopravce. Jen odkaz na stránku
 * dopravce – Jobi s ním nijak nekomunikuje. Neznámý dopravce = null.
 */
export function odkazSledovani(carrier: string, tracking: string): string | null {
  const cislo = bezMezer(tracking);
  if (!cislo) return null;
  const c = normal(carrier);
  const e = encodeURIComponent;
  if (c === "ppl" || c.startsWith("ppl ")) return `https://www.ppl.cz/vyhledat-zasilku?shipmentId=${e(cislo)}`;
  if (c.includes("zasilkovna") || c.includes("packeta")) return `https://tracking.packeta.com/cs/?id=${e(cislo.replace(/^z/i, ""))}`;
  if (c.includes("ceska posta") || c === "posta" || c === "cp") return `https://www.postaonline.cz/trackandtrace/-/zasilka/cislo?parcelNumbers=${e(cislo)}`;
  if (c === "dpd" || c.startsWith("dpd ")) return `https://tracking.dpd.de/status/cs_CZ/parcel/${e(cislo)}`;
  if (c === "gls" || c.startsWith("gls ")) return `https://gls-group.com/CZ/cs/sledovani-zasilek?match=${e(cislo)}`;
  return null;
}

export type SmerZasilky = "k_nam" | "od_nas" | "jinde";

/** Směr vůči vybrané pobočce; bez vybrané pobočky („Všechny pobočky“) null. */
export function smerZasilky(z: Pick<Zasilka, "fromBranchId" | "toBranchId">, mojePobocka: string | null): SmerZasilky | null {
  if (!mojePobocka) return null;
  if (z.toBranchId === mojePobocka) return "k_nam";
  if (z.fromBranchId === mojePobocka) return "od_nas";
  return "jinde";
}

export function prubehPrevzeti(z: Zasilka): { prevzato: number; celkem: number } {
  const celkem = z.polozky.length;
  return { prevzato: celkem - nepreveztePolozky(z).length, celkem };
}

/** Na cestě, něco už převzaté a něco ne – krabice dorazila neúplná. */
export function chybiPriPrevzeti(z: Zasilka): boolean {
  if (z.status !== "sent") return false;
  const { prevzato, celkem } = prubehPrevzeti(z);
  return prevzato > 0 && prevzato < celkem;
}

export type FiltrStavu = "aktivni" | "draft" | "sent" | "received" | "cancelled";
export type FiltrSmeru = "vse" | "k_nam" | "od_nas";

export type InfoZakazky = { code: string; title: string; customerName: string; serial: string };

/**
 * Hledání v zásilce: číslo zásilky (Z-0012, 12), sledovací číslo, dopravce,
 * poznámka, pobočky a zakázky v ní (číslo, zařízení, zákazník, IMEI).
 */
export function zasilkaOdpovida(z: Zasilka, dotaz: string, zakazka: (ticketId: string) => InfoZakazky | undefined, nazevPobocky: (id: string) => string): boolean {
  const q = normal(dotaz);
  if (!q) return true;
  const cislo = cisloZasilky(z).toLowerCase();
  if (cislo.includes(q) || String(z.cislo) === q.replace(/^z-?0*/, "")) return true;
  const qBez = bezMezer(q);
  if (qBez && bezMezer(normal(z.trackingNumber)).includes(qBez)) return true;
  const texty = [z.carrier, z.note, nazevPobocky(z.fromBranchId), nazevPobocky(z.toBranchId)];
  for (const p of z.polozky) {
    const t = zakazka(p.ticketId);
    if (t) texty.push(t.code, t.title, t.customerName, t.serial);
  }
  return texty.some((s) => s && normal(s).includes(q));
}

export function filtrujZasilky(
  zasilky: readonly Zasilka[],
  f: { stav: FiltrStavu; smer: FiltrSmeru; trasa: string; dotaz: string; mojePobocka: string | null },
  zakazka: (ticketId: string) => InfoZakazky | undefined,
  nazevPobocky: (id: string) => string,
): Zasilka[] {
  return zasilky.filter((z) => {
    if (f.stav === "aktivni" ? z.status !== "draft" && z.status !== "sent" : z.status !== f.stav) return false;
    if (f.smer !== "vse" && smerZasilky(z, f.mojePobocka) !== f.smer) return false;
    if (f.trasa && `${z.fromBranchId}>${z.toBranchId}` !== f.trasa) return false;
    return zasilkaOdpovida(z, f.dotaz, zakazka, nazevPobocky);
  });
}

export type SkupinaZasilek = { klic: string; nazev: string; zasilky: Zasilka[] };

/**
 * Skupiny seznamu: nejdřív co čeká na nás (převzít), pak odeslané od nás,
 * koncepty a nakonec zbytek. Bez vybrané pobočky jen podle stavu.
 */
export function skupinyZasilek(zasilky: readonly Zasilka[], mojePobocka: string | null): SkupinaZasilek[] {
  const s = (klic: string, nazev: string, fn: (z: Zasilka) => boolean): SkupinaZasilek => ({ klic, nazev, zasilky: zasilky.filter(fn) });
  const smer = (z: Zasilka) => smerZasilky(z, mojePobocka);
  const skupiny = mojePobocka
    ? [
        s("k_nam", tr("K převzetí u nás"), (z) => z.status === "sent" && smer(z) === "k_nam"),
        s("od_nas", tr("Odesláno od nás"), (z) => z.status === "sent" && smer(z) === "od_nas"),
        s("koncepty", tr("Koncepty"), (z) => z.status === "draft"),
        s("na_ceste_jinde", tr("Na cestě mezi jinými pobočkami"), (z) => z.status === "sent" && smer(z) === "jinde"),
        s("prevzate", tr("Převzaté"), (z) => z.status === "received"),
        s("stornovane", tr("Stornované"), (z) => z.status === "cancelled"),
      ]
    : [
        s("na_ceste", tr("Na cestě"), (z) => z.status === "sent"),
        s("koncepty", tr("Koncepty"), (z) => z.status === "draft"),
        s("prevzate", tr("Převzaté"), (z) => z.status === "received"),
        s("stornovane", tr("Stornované"), (z) => z.status === "cancelled"),
      ];
  return skupiny.filter((g) => g.zasilky.length > 0);
}

export type UkolyZasilek = { kPrevzeti: number; koncepty: number; chybi: number };

/**
 * Čísla nahoře: kolik zásilek jede k nám (bez vybrané pobočky všechny na
 * cestě – stejně jako odznak v navigaci), kolik konceptů z naší pobočky
 * čeká na odeslání a ve kolika zásilkách k nám něco chybí.
 */
export function ukolyZasilek(zasilky: readonly Zasilka[], mojePobocka: string | null): UkolyZasilek {
  const kNam = (z: Zasilka) => !mojePobocka || z.toBranchId === mojePobocka;
  return {
    kPrevzeti: zasilky.filter((z) => z.status === "sent" && kNam(z)).length,
    koncepty: zasilky.filter((z) => z.status === "draft" && (!mojePobocka || z.fromBranchId === mojePobocka)).length,
    chybi: zasilky.filter((z) => chybiPriPrevzeti(z) && kNam(z)).length,
  };
}

/** Trasy, které se v zásilkách vyskytují („odkud>kam“), pro filtr. */
export function trasyZasilek(zasilky: readonly Zasilka[]): string[] {
  return [...new Set(zasilky.map((z) => `${z.fromBranchId}>${z.toBranchId}`))];
}

/**
 * Najde zakázku podle napsaného nebo naskenovaného čísla: přesná shoda
 * čísla zakázky (bez ohledu na velikost písmen a mezery), jinak sériové
 * číslo / IMEI. Čtečka čárových kódů píše jako klávesnice a končí Enterem.
 */
export function najdiPodleKodu<T extends { code: string; serial: string }>(kod: string, zakazky: Iterable<T>): T | null {
  const q = bezMezer(kod).toLowerCase();
  if (!q) return null;
  let podleSerioveho: T | null = null;
  for (const t of zakazky) {
    if (bezMezer(t.code).toLowerCase() === q) return t;
    if (!podleSerioveho && t.serial && bezMezer(t.serial).toLowerCase() === q) podleSerioveho = t;
  }
  return podleSerioveho;
}
