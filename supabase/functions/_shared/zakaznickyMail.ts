/**
 * Jedna šablona e-mailu, který servis posílá svému zákazníkovi.
 *
 * Potvrzení rezervace, její změna, připomínka, potvrzení objednávky, doklad
 * i automatická zpráva ke stavu zakázky vypadaly každé jinak a většina byla
 * holý text bez hlavičky. Zákazník má poznat, že mu píše pořád tentýž
 * servis: nahoře jeho jméno, uprostřed to hlavní, dole kontakt.
 *
 * Šablona nic nevymýšlí – obsah (věty, řádky, odkazy) jí dává volající.
 * VŠECHNO, co dostane, sama escapuje; volající jí dává holý text, ne HTML.
 * To je schválně: do těchhle e-mailů teče text z veřejných formulářů a
 * jediné místo s escapováním se hlídá testem snáz než šest.
 *
 * Kvůli poštovním klientům je to tabulka s inline styly, bez obrázků, bez
 * webových písem a bez <style>: Outlook a Gmail zahodí skoro všechno ostatní.
 * Tlačítko je buňka s barvou pozadí, ne odkaz s paddingem (Outlook padding
 * u <a> ignoruje). Barvy jsou neutrální; vlastní barva servisu přijde zvlášť.
 */
import { escapeHtml as esc } from "./html.ts";

export type KontaktVMailu = {
  name: string | null;
  email?: string | null;
  telefon?: string | null;
  adresa?: string | null;
};

export type ObsahZakaznickehoMailu = {
  servis: KontaktVMailu;
  /** Hlavní sdělení jednou větou, např. „Rezervaci máme“. */
  nadpis: string;
  /** Odstavce před přehledem. Holý text; konec řádku se zachová. */
  odstavce?: string[];
  /** Přehled „popisek – hodnota“. Prázdné hodnoty volající vynechá. */
  radky?: Array<[string, string]>;
  /** Jedna velká hodnota (částka dokladu). */
  castka?: { popisek: string; hodnota: string; pod?: string };
  /** Odstavce za přehledem, před tlačítkem. */
  zaver?: string[];
  /** Jediná akce, kterou může zákazník udělat. Odkaz musí být náš, ne z formuláře. */
  tlacitko?: { text: string; odkaz: string };
  /** Drobná poznámka pod kartou: proč e-mail přišel, jak se odhlásit. */
  poznamka?: string;
};

const PISMO = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif";
const INK = "#14171f";
const TEXT = "#2b303b";
const TLUM = "#667085";
const LINKA = "#e6e8ec";
const PLOCHA = "#f4f5f7";

function odstavec(text: string, styl = ""): string {
  return `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:${TEXT};${styl}">${esc(text).replace(/\r?\n/g, "<br>")}</p>`;
}

/** Kontakt na servis jedním řádkem – stejný ve všech e-mailech. */
export function kontaktJednimRadkem(servis: KontaktVMailu): string {
  return [servis.telefon ? `tel. ${servis.telefon}` : "", servis.adresa ?? "", servis.email ?? ""].filter(Boolean).join(" · ");
}

export function zakaznickyMailHtml(o: ObsahZakaznickehoMailu): string {
  const nazev = (o.servis.name ?? "").trim() || "servis";
  const kontakt = kontaktJednimRadkem(o.servis);

  const radky = (o.radky ?? []).filter(([, v]) => v !== "");
  const prehled = radky.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 18px;border:1px solid ${LINKA};border-radius:10px;border-collapse:separate">${radky
      .map(([k, v], i) => {
        const cara = i ? `border-top:1px solid ${LINKA};` : "";
        return `<tr><td style="${cara}padding:11px 14px;font-size:13px;line-height:1.45;color:${TLUM};vertical-align:top;width:34%">${esc(k)}</td><td style="${cara}padding:11px 14px 11px 0;font-size:15px;line-height:1.45;font-weight:600;color:${INK};vertical-align:top">${esc(v)}</td></tr>`;
      })
      .join("")}</table>`
    : "";

  const castka = o.castka
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 18px;background:${PLOCHA};border-radius:10px"><tr><td style="padding:16px 18px"><div style="font-size:13px;color:${TLUM}">${esc(o.castka.popisek)}</div><div style="margin-top:2px;font-size:26px;line-height:1.2;font-weight:700;color:${INK}">${esc(o.castka.hodnota)}</div>${o.castka.pod ? `<div style="margin-top:4px;font-size:13px;color:${TLUM}">${esc(o.castka.pod)}</div>` : ""}</td></tr></table>`
    : "";

  const tlacitko = o.tlacitko
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 18px"><tr><td bgcolor="${INK}" style="background:${INK};border-radius:10px"><a href="${esc(o.tlacitko.odkaz)}" style="display:inline-block;padding:13px 22px;font-family:${PISMO};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none">${esc(o.tlacitko.text)}</a></td></tr></table>`
    : "";

  return [
    '<!DOCTYPE html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>',
    `<body style="margin:0;padding:0;background:${PLOCHA};font-family:${PISMO}">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PLOCHA}"><tr><td align="center" style="padding:24px 12px">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid ${LINKA};border-radius:14px;font-family:${PISMO};text-align:left">`,
    `<tr><td style="padding:18px 24px;border-bottom:1px solid ${LINKA};font-size:15px;font-weight:700;color:${INK}">${esc(nazev)}</td></tr>`,
    `<tr><td style="padding:24px 24px 10px">`,
    `<h1 style="margin:0 0 14px;font-size:22px;line-height:1.3;font-weight:700;color:${INK}">${esc(o.nadpis)}</h1>`,
    (o.odstavce ?? []).filter(Boolean).map((t) => odstavec(t)).join(""),
    prehled,
    castka,
    (o.zaver ?? []).filter(Boolean).map((t) => odstavec(t)).join(""),
    tlacitko,
    "</td></tr>",
    `<tr><td style="padding:16px 24px 20px;border-top:1px solid ${LINKA};font-size:13px;line-height:1.55;color:${TLUM}"><b style="color:${INK}">${esc(nazev)}</b>${kontakt ? `<br>${esc(kontakt)}` : ""}</td></tr>`,
    "</table>",
    o.poznamka
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px"><tr><td style="padding:14px 24px 0;font-family:${PISMO};font-size:12px;line-height:1.5;color:#8a909c;text-align:left">${esc(o.poznamka).replace(/\r?\n/g, "<br>")}</td></tr></table>`
      : "",
    "</td></tr></table></body></html>",
  ].join("");
}
