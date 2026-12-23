/** Záznam přístupů do adminu: lidská věta pro každý řádek owner_audit (entity admin_clovek, admin_akce, admin_pokus a oznameni). */
import { POPIS_PRAVOMOCI, PRAVOMOCI, type Pravomoc } from "./pravomoci";
import type { Zaznam } from "./api";

const ZDROJ_KONTAKTU: Record<string, string> = { servisy: "servisů", fakturace: "servisů (fakturační údaje)", crm: "v obchodu" };
const DUVOD_POKUSU: Record<string, string> = { jiny_ucet: "účet s jiným e-mailem", neznamy_kod: "neplatný odkaz", vyprsela: "vypršelá pozvánka", spatny_overovaci_kod: "špatný ověřovací kód" };

const kratce = (p: Pravomoc): string => POPIS_PRAVOMOCI[p].nazev.replace(/ \(.*\)$/, "").toLowerCase();

export function seznamPravomoci(kody: unknown): string {
  const k = Array.isArray(kody) ? PRAVOMOCI.filter((p) => (kody as unknown[]).includes(p)) : [];
  return k.length ? k.map(kratce).join(", ") : "nic";
}

/** Co se stalo – bez toho, kdo to udělal (ten je ve vlastním sloupci). */
export function popisZaznamu(z: Zaznam, nazevServisu?: (id: string) => string | undefined): string {
  const email = typeof z.nove?.email === "string" ? z.nove.email : "člověka";
  const servis = z.serviceId ? ` – ${nazevServisu?.(z.serviceId) ?? "servis"}` : "";
  if (z.entita === "admin_clovek") {
    switch (z.akce) {
      case "pozvani": return `Pozval(a) ${email} (${seznamPravomoci(z.nove?.pravomoci)})`;
      case "pozvani_znovu": return `Poslal(a) pozvánku znovu: ${email}`;
      case "prijeti": return "Přijal(a) pozvánku do adminu";
      case "pravomoci": return `Změnil(a) pravomoci ${email}: nově ${seznamPravomoci(z.nove?.pravomoci)} (dřív ${seznamPravomoci(z.puvodni?.pravomoci)})`;
      case "odebrani": return `Odebral(a) přístup: ${email}`;
    }
  }
  if (z.entita === "admin_akce") {
    const modul = typeof z.nove?.modul === "string" ? ` „${z.nove.modul}“` : "";
    const platnost = typeof z.nove?.platnost === "string" && /^\d{4}-\d{2}-\d{2}/.test(z.nove.platnost) ? `, platí do ${z.nove.platnost.slice(0, 10).split("-").reverse().map(Number).join(". ")}` : "";
    const kvota = typeof z.nove?.kvota === "number" ? `, počet ${z.nove.kvota}` : "";
    switch (z.akce) {
      case "kontakty_zobrazeni": return `Zobrazil(a) kontakty ${ZDROJ_KONTAKTU[String(z.nove?.zdroj ?? "")] ?? "servisů"} (zapisuje se jednou denně)`;
      case "narok_udelen": return `Zapnul(a) modul${modul}${platnost}${kvota}${servis}`;
      case "narok_odebran": return `Vypnul(a) modul${modul}${servis}`;
    }
  }
  if (z.entita === "admin_pokus") {
    switch (z.akce) {
      case "sprava_lidi": return "Odmítnutý pokus spravovat lidi a pravomoci (není vlastník)";
      case "prijeti": return `Odmítnutý pokus přijmout pozvánku (${DUVOD_POKUSU[String(z.nove?.duvod ?? "")] ?? "neplatná pozvánka"})`;
    }
  }
  if (z.entita === "oznameni") {
    const nazev = typeof z.puvodni?.nazev === "string" ? ` „${z.puvodni.nazev}“` : "";
    switch (z.akce) {
      case "ulozeni": return nazev ? `Upravil(a) oznámení${nazev}` : "Založil(a) oznámení";
      case "zverejneni": return `Zveřejnil(a) oznámení${nazev}`;
      case "stazeni": return `Stáhl(a) oznámení${nazev}`;
    }
  }
  return `${z.akce.replace(/_/g, " ")}${servis}`;
}
