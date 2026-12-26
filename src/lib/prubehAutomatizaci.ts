/**
 * Vysvětlení v historii automatizací v jazyce rozhraní.
 *
 * Text zapisuje server česky (`automations-run`, `_shared/recenze.ts`,
 * `_shared/zpusobPredani.ts`) a v češtině se ukazuje přesně tak, jak přišel.
 * Anglicky se známé věty přeloží podle seznamu; co v něm není (hlášky
 * operátora, chyby databáze), zůstane, jak přišlo.
 */
import { trD, trText, type TextKPrekladu } from "../i18n/preklad";
import { jazyk } from "../i18n/jazyk";
import { DRUH_PREDANI_LABELS } from "../../supabase/functions/_shared/zpusobPredani";

/** Celé věty bez proměnných; že je server opravdu píše, hlídá test. */
export const VETY_BEHU: TextKPrekladu[] = [
  trText("Zákazník nemá telefon"),
  trText("Zákazník nemá e-mail"),
  trText("Zákazník nemá telefon ani e-mail"),
  trText("Servis nemá aktivní telefonní číslo pro SMS"),
  trText("Prázdná zpráva po dosazení proměnných"),
  trText("Prázdný text e-mailu po dosazení proměnných"),
  trText("Prázdná poznámka po dosazení proměnných"),
  trText("Souhlas zákazníka se SMS se nepodařilo ověřit."),
  trText("Souhlas se SMS se nepodařilo ověřit"),
  trText("Modul SMS není pro servis aktivní"),
  trText("SMS už odešla dřív, znovu se neposílá"),
  trText("SMS možná odešla dřív, znovu se neposílá"),
  trText("SMS se už odesílá"),
  trText("Pojistka e-mailů: minutový strop"),
  trText("Poplatek už byl připsán"),
  trText("Zakázka je smazaná"),
  trText("Pravidlo už na této zakázce proběhlo"),
  trText("Na zakázce není nabídka, která čeká na rozhodnutí zákazníka"),
  trText("Zakázka mezitím změnila stav"),
  trText("Zákazník nemá souhlas se SMS se žádostí o recenzi (e-mailem se automaticky nenahrazuje)"),
  trText("Zakázka z webové objednávky – pravidlo posílá žádost jen u osobních zakázek"),
  trText("Zakázka už není ve vydaném stavu"),
  trText("V pravidle chybí platný odkaz na recenze"),
  trText("Zákazník má zapnuto „Neposílat žádosti o recenzi“"),
  trText("Žádost k této zakázce už odešla"),
  trText("Servis nemůže poslat SMS a zákazník nemá e-mail"),
  trText("Zákazník už žádost o hodnocení dostal (pravidlo: jen jednou)"),
];

const druhPredani = (cesky: string) => {
  const label = Object.values(DRUH_PREDANI_LABELS).find((l) => l.toLowerCase() === cesky);
  return label ? trD(label).toLowerCase() : cesky;
};
/** Druh souhlasu tak, jak ho do závorky píše server. */
const SOUHLASY: TextKPrekladu[] = [trText("servisní SMS"), trText("marketing"), trText("žádost o recenzi")];
const druhSouhlasu = (cesky: string) => (SOUHLASY.includes(cesky) ? trD(cesky) : cesky);

/** Věty s proměnnými; delší znění musí být před kratším, které by na něj taky sedlo. */
export const SABLONY_BEHU: TextKPrekladu[] = [
  trText("SMS na {kam}"),
  trText("E-mail na {kam}"),
  trText("Poznámka: {text}"),
  trText("Připsáno „{nazev}“ {castka}"),
  trText("Stav „{z}“ → „{na}“ – díly odečtené ze skladu ({pocet})"),
  trText("Stav „{z}“ → „{na}“"),
  trText("Stav „{stav}“ v servisu neexistuje"),
  trText("Zakázka už je ve stavu „{stav}“"),
  trText("Zakázka je v koncovém stavu „{stav}“"),
  trText("Zakázka už není ve vydaném stavu („{stav}“)"),
  trText("Zákazník nemá souhlas se SMS ({souhlas})."),
  trText("Způsob předání nevyplněný – pravidlo platí jen pro: {druhy}"),
  trText("Způsob předání „{zpusob}“ ({druhy}) – pravidlo platí jen pro: {povolene}"),
  trText("Zákazník dostal žádost před {dni} dnem (limit {limit} dní)"),
  trText("Zákazník dostal žádost před {dni} dny (limit {limit} dní)"),
  trText("Žádost o recenzi – {co}"),
  trText("Změna stavu selhala: {chyba}"),
  trText("Připsání poplatku selhalo: {chyba}"),
  trText("Zápis poznámky selhal: {chyba}"),
];

/** Proměnné, které samy obsahují český text ze serveru. */
const HODNOTY: Record<string, (cesky: string) => string> = {
  souhlas: druhSouhlasu,
  druhy: (t) => t.split(", ").map(druhPredani).join(", "),
  povolene: (t) => t.split(", ").map(druhPredani).join(", "),
  co: (t) => preloz(t),
};
const VZORY = SABLONY_BEHU.map((sablona) => ({
  sablona,
  jmena: [...sablona.matchAll(/\{(\w+)\}/g)].map((m) => m[1]),
  vzor: new RegExp(`^${sablona.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\w+\}/g, "([\\s\\S]+?)")}$`),
}));

function preloz(text: string): string {
  if (VETY_BEHU.includes(text)) return trD(text);
  for (const { sablona, jmena, vzor } of VZORY) {
    const m = text.match(vzor);
    if (m) return trD(sablona, Object.fromEntries(jmena.map((j, i) => [j, HODNOTY[j]?.(m[i + 1]) ?? m[i + 1]])));
  }
  return text;
}

/** Vysvětlení z historie; česky beze změny. Na začátku může být „event:<id> “. */
export function detailBehu(detail: string | null): string | null {
  if (!detail || jazyk() === "cs") return detail;
  const [, udalost, zbytek] = detail.match(/^(event:\S+ )?([\s\S]*)$/)!;
  return `${udalost ?? ""}${preloz(zbytek)}`;
}
