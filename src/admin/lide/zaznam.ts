/** Záznam přístupů do adminu: lidská věta pro každý řádek owner_audit (entity admin_clovek a admin_akce). */
import { POPIS_PRAVOMOCI, PRAVOMOCI, type Pravomoc } from "./pravomoci";
import type { Zaznam } from "./api";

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
    switch (z.akce) {
      case "kontakty_zobrazeni": return "Zobrazil(a) kontakty servisů (zapisuje se jednou denně)";
      case "narok_udelen": return `Zapnul(a) modul${modul}${servis}`;
      case "narok_odebran": return `Vypnul(a) modul${modul}${servis}`;
    }
  }
  return `${z.akce.replace(/_/g, " ")}${servis}`;
}
