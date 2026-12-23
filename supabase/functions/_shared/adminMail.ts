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
  kontakty: "Vidět kontakty servisů a zájemců",
  obchod: "Pracovat s obchodem (zájemci, úkoly, příležitosti)",
  trzby: "Vidět tarify a tržby",
  tarify: "Měnit moduly a zkušební dobu",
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
  const navod = "Klikněte na tlačítko a přihlaste se účtem jobi se stejnou e-mailovou adresou, na kterou přišel tento e-mail. Když účet ještě nemáte, nejdřív si ho na appjobi.com založte. Při přijetí vám na tuto adresu pošleme ještě krátký ověřovací kód. Pro vstup do správy musíte mít v jobi zapnuté dvoufázové ověření (Nastavení → Zabezpečení).";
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

/**
 * Ověřovací kód při přijetí pozvánky. Posílá se na POZVANÝ e-mail ve chvíli, kdy
 * někdo pozvánku přijímá – přijetí tak dokončí jen ten, kdo do schránky opravdu vidí.
 */
export function mailOvereniPozvanky(p: { overeni: string; platiMinut: number }): { predmet: string; text: string; html: string } {
  const predmet = "Ověřovací kód pro správu jobi";
  const uvod = "Někdo právě přijímá vaši pozvánku do správy jobi. Pro dokončení opište do stránky tento kód:";
  const pozn = [
    `Kód platí ${p.platiMinut} minut a jde použít jednou.`,
    "Pokud pozvánku nepřijímáte vy, kód nikomu nesdělujte a dejte vědět tomu, kdo vás zval – odkaz z pozvánky se dostal k někomu cizímu.",
  ];
  return {
    predmet,
    text: [predmet, "", uvod, "", p.overeni, "", ...pozn].join("\n"),
    html: jobiMailHtml({
      nadpis: "Ověřovací kód",
      uvod: [
        escapeHtml(uvod),
        `<strong style="color:#101820;font-size:28px;letter-spacing:6px">${escapeHtml(p.overeni)}</strong>`,
      ],
      poznamky: pozn,
    }),
  };
}
