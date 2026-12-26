/**
 * Věty, které píše server česky, v jazyce rozhraní.
 *
 * V češtině se ukazují přesně tak, jak přišly. Anglicky se známé věty přeloží
 * podle seznamu; co v něm není (hlášky cizího serveru, chyby databáze),
 * zůstane, jak přišlo. Že je server opravdu píše, hlídá test.
 */
import { trD, trText, type TextKPrekladu } from "../i18n/preklad";
import { jazyk } from "../i18n/jazyk";
import { datumText, nazevMesice } from "../i18n/format";

/**
 * Připraví překlad celých vět a vět s proměnnými. Delší šablona musí být před
 * kratší, která by na text taky sedla; `hodnoty` přeloží proměnné, které samy
 * obsahují český text.
 */
export function prekladacVet(vety: TextKPrekladu[], sablony: TextKPrekladu[], hodnoty: Record<string, (cesky: string) => string> = {}): (text: string) => string {
  const vzory = sablony.map((sablona) => ({
    sablona,
    jmena: [...sablona.matchAll(/\{(\w+)\}/g)].map((m) => m[1]),
    vzor: new RegExp(`^${sablona.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\w+\}/g, "([\\s\\S]+?)")}$`),
  }));
  return (text) => {
    if (vety.includes(text)) return trD(text);
    for (const { sablona, jmena, vzor } of vzory) {
      const m = text.match(vzor);
      if (m) return trD(sablona, Object.fromEntries(jmena.map((j, i) => [j, hodnoty[j]?.(m[i + 1]) ?? m[i + 1]])));
    }
    return text;
  };
}

/** Jobi Web a API, webhooky, web servisu a report statistik. */
export const VETY_SERVERU: TextKPrekladu[] = [
  // api-tokens-manage
  trText("Tokeny smí spravovat jen majitel nebo admin servisu"),
  trText("Vyplň, k čemu token bude"),
  trText("Název je moc dlouhý"),
  trText("Vyber aspoň jeden rozsah"),
  trText("Servis má už 10 platných tokenů. Nepoužívané odvolej."),
  // api-webhooks a databázové funkce api_webhook_*
  trText("Server neodpověděl do 10 s"),
  trText("Webhook není nastavený"),
  trText("Událost se už neodebírá"),
  trText("Webhook je vypnutý"),
  trText("Veřejné API není pro servis aktivní"),
  trText("Nepodařilo se ověřit předplatné servisu"),
  trText("Zkušební webhook posílá jen majitel nebo správce"),
  trText("Webhook smí nastavit jen majitel nebo správce servisu"),
  trText("Webhook smí smazat jen majitel nebo správce servisu"),
  trText("Webhook ještě není nastavený"),
  trText("Servis nemá platný přístup"),
  trText("Veřejné API není pro tento servis aktivní"),
  trText("Vyberte aspoň jednu událost"),
  // společné
  trText("Chybí přihlášení"),
  trText("Nepřihlášený"),
  trText("Nepodařilo se ověřit předplatné servisu. Zkuste to prosím znovu."),
  trText("Nepodařilo se ověřit členství. Zkuste to prosím znovu."),
  trText("Váš účet je v tomto servisu pozastavený (servis je nad limitem tarifu)."),
  trText("Účet má zapnuté dvoufázové ověření. Přihlaste se znovu a zadejte kód z ověřovací aplikace."),
  // statistics-report-send
  trText("Report statistik může posílat jen majitel nebo správce servisu."),
  trText("Automatické PDF reporty jsou součástí tarifu Business a Enterprise."),
  trText("Váš účet nemá e-mail."),
  trText("Nejsou nastavení žádní příjemci."),
  trText("Odeslání selhalo."),
  trText("Report se teď nepodařilo sestavit. Zkuste to prosím za chvíli."),
  // adresa webu (_shared/webServisu/nastaveni.ts)
  trText("Servis ještě nemá adresu. Nastavte ji v záložce Přehled."),
  trText("Adresa servisu nejde použít jako adresa webu."),
];
export const SABLONY_SERVERU: TextKPrekladu[] = [
  trText("Adresa „{slug}“ je vyhrazená pro jobi. Pro web si v záložce Přehled zvolte jinou."),
  trText("{modul} není pro tento servis aktivní."),
];
/** Názvy modulů tak, jak je do věty píše api-tokens-manage. */
export const MODULY_API: TextKPrekladu[] = [trText("Veřejné API – ceník"), trText("Veřejné API – sklad"), trText("Fakturace")];
const preloz = prekladacVet(VETY_SERVERU, SABLONY_SERVERU, { modul: (m) => (MODULY_API.includes(m) ? trD(m) : m) });

/** Hláška serveru v jazyce rozhraní; česky beze změny, prázdná zůstane prázdná. */
export function vetaServeru<T extends string | null | undefined>(text: T): T | string {
  return !text || jazyk() === "cs" ? text : preloz(text);
}

const TYDEN = trText("Týden {tyden} ({rozsah})");
const DO_DNE = trText("{mesic} (do {den})");
/** „23. 11. – 29. 11. 2026“ → „23 Nov – 29 Nov 2026“. */
const daty = (cesky: string) => cesky.replace("– do ", "– ").replace(/(\d+)\. (\d+)\.(?: (\d{4}))?/g, (_, d, m, r) =>
  datumText(new Date(Number(r ?? 2024), Number(m) - 1, Number(d)), { day: "numeric", month: "short", ...(r ? { year: "numeric" as const } : {}) }));

/** Název období, jak ho k reportu uložil server („Listopad 2026“, „Týden 48 (23. 11. – 29. 11. 2026)“). */
export function obdobiReportuText<T extends string | null | undefined>(nazev: T): T | string {
  if (!nazev || jazyk() === "cs") return nazev;
  const tyden = nazev.match(/^Týden (\d+) \((.+)\)$/); // bez-prekladu: čte text ze serveru
  if (tyden) return trD(TYDEN, { tyden: tyden[1], rozsah: daty(tyden[2]) });
  const mesic = nazev.match(/^(\p{L}+) (\d{4})(?: \(do (.+)\))?$/u); // bez-prekladu: čte text ze serveru
  const index = mesic ? MESICE.indexOf(mesic[1]) : -1;
  if (!mesic || index < 0) return nazev;
  const cele = `${nazevMesice(index)} ${mesic[2]}`;
  return mesic[3] ? trD(DO_DNE, { mesic: cele, den: daty(mesic[3]) }) : cele;
}
// bez-prekladu: názvy měsíců, jak je píše server
const MESICE = ["Leden", "Únor", "Březen", "Duben", "Květen", "Červen", "Červenec", "Srpen", "Září", "Říjen", "Listopad", "Prosinec"];
