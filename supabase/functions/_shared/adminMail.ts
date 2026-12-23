/**
 * E-mail s pozvánkou do Jobi adminu a názvy pravomocí.
 * Čisté funkce bez Deno API (testuje je vitest: src/lib/adminMail.test.ts).
 */
import { escapeHtml, jobiMailHtml } from "./jobiMail.ts";
import { datumCesky } from "./pozvanka.ts";

export type AdminPravomoc = "servisy" | "kontakty" | "obchod" | "trzby" | "tarify" | "oznameni";

/** Názvy pravomocí – stejné jako v rozhraní adminu (src/admin/lide/pravomoci.ts, hlídá test). */
export const NAZVY_PRAVOMOCI: Record<AdminPravomoc, string> = {
  servisy: "Vidět servisy a jejich stav",
  kontakty: "Vidět kontakty servisů",
  obchod: "Pracovat s obchodem (zájemci, úkoly, příležitosti)",
  trzby: "Vidět tarify a tržby",
  tarify: "Měnit tarif a moduly",
  oznameni: "Spravovat oznámení a novinky",
};

export function nazvyPravomoci(kody: readonly string[]): string[] {
  return kody.map((k) => NAZVY_PRAVOMOCI[k as AdminPravomoc]).filter((n): n is string => typeof n === "string");
}

export const ADMIN_URL = "https://appjobi.com/servisadmin/";

/**
 * Odkaz na přijetí pozvánky. Kód je v části za „#“, kterou prohlížeč neposílá
 * serveru – neobjeví se v přístupových záznamech ani v hlavičce Referer.
 */
export function odkazNaPozvankuDoAdminu(kod: string): string {
  return `${ADMIN_URL}#/pozvanka/${encodeURIComponent(kod)}`;
}

export function mailPozvankyDoAdminu(p: {
  kod: string;
  pravomoci: readonly string[];
  platiDo: Date | string;
  znovu?: boolean;
}): { predmet: string; text: string; html: string } {
  const odkaz = odkazNaPozvankuDoAdminu(p.kod);
  const platiDo = datumCesky(p.platiDo);
  const co = nazvyPravomoci(p.pravomoci);
  const predmet = p.znovu ? "Připomínka: pozvánka do správy jobi" : "Pozvánka do správy jobi";
  const uvod = p.znovu
    ? "Posíláme znovu pozvánku do správy jobi (interní administrace provozovatele). Starší odkaz už neplatí."
    : "Jste zváni do správy jobi – interní administrace provozovatele.";
  const navod = "Klikněte na tlačítko a přihlaste se účtem jobi se stejnou e-mailovou adresou, na kterou přišel tento e-mail. Když účet ještě nemáte, nejdřív si ho na appjobi.com založte.";
  const text = [
    predmet,
    "",
    uvod,
    "",
    "Co budete smět:",
    ...co.map((n) => `– ${n}`),
    "",
    navod,
    "",
    `Přijmout pozvánku: ${odkaz}`,
    "",
    `Pozvánka platí do ${platiDo}, jde použít jednou a jen pro tuto e-mailovou adresu. Pokud ji nečekáte, e-mail ignorujte – nic se nestane.`,
  ].join("\n");
  return {
    predmet,
    text,
    html: jobiMailHtml({
      nadpis: p.znovu ? "Pozvánka do správy jobi stále čeká" : "Pozvánka do správy jobi",
      uvod: [
        escapeHtml(uvod),
        `<strong style="color:#101820">Co budete smět:</strong><br>${co.map((n) => `• ${escapeHtml(n)}`).join("<br>")}`,
        escapeHtml(navod),
      ],
      udaje: [{ popisek: "Platí do", hodnota: platiDo }],
      tlacitko: { text: "Přijmout pozvánku", url: odkaz },
      poznamky: [
        "Pozvánka jde použít jednou a jen pro tuto e-mailovou adresu.",
        "Pokud ji nečekáte, e-mail ignorujte – nic se nestane.",
      ],
    }),
  };
}
