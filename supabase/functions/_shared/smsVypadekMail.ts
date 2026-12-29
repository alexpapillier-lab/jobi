/**
 * E-mail vlastníkovi a správcům: iPhone, přes který servis posílá SMS, přestal
 * fungovat, nebo už zase funguje. Bez telefonních čísel a textů zpráv.
 *
 * Text závisí jen na uložených údajích výpadku (ne na aktuálním čase): opakovaný
 * pokus musí být stejný, jinak by ho Resend s týmž Idempotency-Key odmítl.
 * Čisté funkce bez Deno API, testuje je vitest.
 */
import { escapeHtml, jobiMailHtml, WEB_APLIKACE } from "./jobiMail.ts";

export type VypadekDoMailu = {
  id: string;
  service_id: string;
  mail: "vypadek" | "konec";
  pokus: number;
  servis: string | null;
  pobocka: string | null;
  /** neozyva = telefon mlčí; nemuze = ozývá se, ale chybí signál, SIM nebo výchozí aplikace. */
  druh: "neozyva" | "nemuze" | null;
  naposledy_at: string | null;
  ceka: number;
  propadlo: number;
  zacatek: string;
  dobre_od: string | null;
  prijemci: string[];
};

const kdy = (iso: string) =>
  new Intl.DateTimeFormat("cs-CZ", { timeZone: "Europe/Prague", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

/** „45 min“, „2 h 5 min“, „1 d 3 h“ */
export function delkaVypadku(od: string, do_: string): string {
  const min = Math.max(1, Math.round((new Date(do_).getTime() - new Date(od).getTime()) / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  return h % 24 ? `${Math.floor(h / 24)} d ${h % 24} h` : `${Math.floor(h / 24)} d`;
}

export function mailVypadku(v: VypadekDoMailu): { predmet: string; text: string; html: string } {
  const servis = (v.servis ?? "").trim() || "Servis";
  const kde = v.pobocka ? `${servis}, pobočka ${v.pobocka}` : servis;
  const udaje = [{ popisek: "Servis", hodnota: servis }, ...(v.pobocka ? [{ popisek: "Pobočka", hodnota: v.pobocka }] : [])];
  let nadpis: string, predmet: string, uvod: string[], poznamky: string[];
  if (v.mail === "konec") {
    nadpis = "iPhone zase posílá SMS";
    predmet = `iPhone zase posílá SMS – ${kde}`;
    uvod = ["Telefon, přes který servis posílá SMS, je zase v pořádku. Nemusíte nic dělat."];
    if (v.dobre_od) udaje.push({ popisek: "Výpadek trval", hodnota: delkaVypadku(v.zacatek, v.dobre_od) });
    if (v.propadlo > 0) {
      udaje.push({ popisek: "Neodeslané SMS", hodnota: String(v.propadlo) });
      uvod = [
        "Telefon, přes který servis posílá SMS, je zase v pořádku.",
        "Některé SMS se během výpadku neodeslaly, protože čekaly déle než dvě hodiny. V SMS chatech jsou označené jako nedoručené. Pokud jsou pořád potřeba, pošlete je znovu.",
      ];
    }
    poznamky = [];
  } else {
    nadpis = "iPhone neposílá SMS";
    predmet = `iPhone neposílá SMS – ${kde}`;
    uvod = v.druh === "nemuze"
      ? [
        "Telefon, přes který servis posílá SMS, je připojený k jobi, ale teď zprávy posílat nemůže.",
        "Zkontrolujte v něm signál a SIM kartu a že je Jobi SMS nastavená jako výchozí aplikace pro zprávy.",
      ]
      : [
        "Telefon, přes který servis posílá SMS, se přestal ozývat.",
        "Zkontrolujte, že je zapnutý, na nabíječce a připojený k internetu. Pak v něm otevřete aplikaci Jobi SMS.",
      ];
    if (v.naposledy_at) udaje.push({ popisek: "Naposledy se ozval", hodnota: kdy(v.naposledy_at) });
    udaje.push({ popisek: "SMS čekající na odeslání", hodnota: String(v.ceka) });
    poznamky = [
      "SMS, která čeká déle než dvě hodiny, se už neodešle a v chatu bude označená jako nedoručená.",
      "Až bude telefon zase v pořádku, dáme vám vědět. Do té doby už k tomuto výpadku další e-mail nepřijde.",
    ];
  }
  poznamky.push("E-mail chodí vlastníkovi a správcům servisu. Vypnete ho v jobi v Nastavení → SMS.");
  return {
    predmet,
    text: [nadpis, "", ...uvod, "", ...udaje.map((u) => `${u.popisek}: ${u.hodnota}`), "", ...poznamky, "", WEB_APLIKACE].join("\n"),
    html: jobiMailHtml({
      nadpis, uvod: uvod.map(escapeHtml), udaje, poznamky: poznamky.map(escapeHtml),
      tlacitko: { text: "Otevřít jobi", url: WEB_APLIKACE },
    }),
  };
}
