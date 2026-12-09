/**
 * Vzhled e-mailů, které Jobi posílá svým uživatelům (pozvánka do servisu,
 * obnovení hesla). Barvy jsou stejné jako web appjobi.com a přihlašovací
 * obrazovka – dřív byly oba e-maily fialové, ve vzhledu, který aplikace
 * dávno opustila.
 *
 * Logo je odkaz na obrázek na webu, ne `data:` adresa: Gmail ani Outlook
 * obrázky vložené jako data: nezobrazí a místo loga zůstalo prázdné místo.
 *
 * Čisté funkce bez Deno API, aby šly testovat ve vitestu.
 */
import { datumCesky, nazevRole, popisRole } from "./pozvanka.ts";

export const LOGO_URL = "https://appjobi.com/servis/mail-logo.png";
export const WEB_APLIKACE = "https://appjobi.com/servis/";

export function escapeHtml(s: string): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const PISMO = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";

type Obsah = {
  /** Titulek okna e-mailu a nadpis. */
  nadpis: string;
  /** Odstavce nad kódem (už bezpečné HTML). */
  uvod: string[];
  /** Tlačítko s odkazem – jen když vede někam, kde se dá akce dokončit. */
  tlacitko?: { text: string; url: string };
  /** Kód, který se opisuje do aplikace. */
  kod?: { popisek: string; hodnota: string; predKodem?: string };
  /** Přehled „popisek: hodnota“ pod úvodem (hodnoty se escapují). */
  udaje?: { popisek: string; hodnota: string }[];
  /** Drobné poznámky pod kódem (už bezpečné HTML). */
  poznamky?: string[];
};

/** Celý HTML e-mail v jednotném vzhledu. */
export function jobiMailHtml(o: Obsah): string {
  const odstavec = (html: string) =>
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:#34414B">${html}</p>`;
  const casti = [
    `<!DOCTYPE html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(o.nadpis)}</title></head>`,
    `<body style="margin:0;padding:0;font-family:${PISMO};background:#F5F7F9;-webkit-text-size-adjust:100%">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F7F9;padding:32px 16px"><tr><td align="center">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #E1E7EC;border-radius:16px"><tr><td style="padding:32px 28px">`,
    `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px"><tr>`,
    `<td style="vertical-align:middle"><img src="${LOGO_URL}" alt="" width="36" height="36" style="display:block;width:36px;height:36px;border:0" /></td>`,
    `<td style="vertical-align:middle;padding-left:10px;font-size:20px;font-weight:800;letter-spacing:-0.02em;color:#101820">jobi</td>`,
    `</tr></table>`,
    `<h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;font-weight:700;color:#101820">${escapeHtml(o.nadpis)}</h1>`,
    ...o.uvod.map(odstavec),
  ];
  if (o.udaje?.length) {
    casti.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;border-top:1px solid #E1E7EC">`);
    for (const u of o.udaje) {
      casti.push(
        `<tr><td style="padding:10px 0;border-bottom:1px solid #E1E7EC;font-size:13px;color:#5B6872;width:40%">${escapeHtml(u.popisek)}</td>`,
        `<td style="padding:10px 0;border-bottom:1px solid #E1E7EC;font-size:14px;font-weight:600;color:#101820">${escapeHtml(u.hodnota)}</td></tr>`,
      );
    }
    casti.push(`</table>`);
  }
  if (o.tlacitko) {
    casti.push(
      `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px"><tr><td style="background:#2EC8FF;border-radius:10px">`,
      `<a href="${escapeHtml(o.tlacitko.url)}" style="display:inline-block;padding:14px 22px;font-size:15px;font-weight:700;color:#101820;text-decoration:none">${escapeHtml(o.tlacitko.text)}</a>`,
      `</td></tr></table>`,
      `<p style="margin:0 0 20px;font-size:12px;line-height:1.5;color:#5B6872">Tlačítko nefunguje? Zkopírujte do prohlížeče tento odkaz:<br><a href="${escapeHtml(o.tlacitko.url)}" style="color:#00698F;word-break:break-all">${escapeHtml(o.tlacitko.url)}</a></p>`,
    );
  }
  if (o.kod) {
    if (o.kod.predKodem) casti.push(odstavec(o.kod.predKodem));
    casti.push(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EAF8FF;border:1px solid #B8E9FF;border-radius:12px;margin:0 0 16px"><tr><td style="padding:18px 16px;text-align:center">`,
      `<p style="margin:0 0 6px;font-size:11px;font-weight:600;color:#00698F;text-transform:uppercase;letter-spacing:0.06em">${escapeHtml(o.kod.popisek)}</p>`,
      `<p style="margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:17px;font-weight:700;color:#101820;word-break:break-all">${escapeHtml(o.kod.hodnota)}</p>`,
      `</td></tr></table>`,
    );
  }
  for (const p of o.poznamky ?? []) {
    casti.push(`<p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#5B6872">${p}</p>`);
  }
  casti.push(
    `</td></tr></table>`,
    `<p style="text-align:center;margin:20px 0 0;font-size:12px;line-height:1.6;color:#5B6872">Jobi – servisní systém pro opravny · <a href="https://appjobi.com" style="color:#00698F;text-decoration:none">appjobi.com</a><br>Potřebujete poradit? <a href="mailto:info@appjobi.com" style="color:#00698F;text-decoration:none">info@appjobi.com</a></p>`,
    `</td></tr></table></body></html>`,
  );
  return casti.join("");
}

/**
 * Odkaz z e-mailu s pozvánkou. Otevře jobi na webu a pozvánku převezme:
 * kdo účet nemá, skončí v registraci s vyplněným e-mailem, kdo ho má,
 * se přihlásí (nebo je už přihlášený) a přidá se rovnou.
 */
export function odkazNaPozvanku(kod: string, registrace: boolean): string {
  const k = encodeURIComponent(kod);
  return `${WEB_APLIKACE}?${registrace ? `registrace=1&pozvanka=${k}` : `pozvanka=${k}`}`;
}

/** Starší název – registrace s vyplněným kódem. */
export function odkazNaRegistraciSPozvankou(kod: string): string {
  return odkazNaPozvanku(kod, true);
}

export type PozvankaDoMailu = {
  /** Název servisu. */
  servis: string;
  /** Kód pozvánky (jde do odkazu a jako záloha k opsání). */
  kod: string;
  /** owner / admin / member */
  role: string;
  /** Kdo zve – přezdívka nebo e-mail; prázdné = neuvádět (pozvánka z podpory jobi). */
  zve?: string | null;
  /** Do kdy pozvánka platí. */
  platiDo: Date | string;
  /** Má pozvaný e-mail už účet v jobi? Mění jen návod a odkaz, ne obsah. */
  uzMaUcet: boolean;
  /** Ruční „Poslat znovu“ – jiný předmět a první věta. */
  znovu?: boolean;
};

/** Pozvánka do servisu: předmět, text a HTML. */
export function mailPozvanky(p: PozvankaDoMailu): { predmet: string; text: string; html: string } {
  const nazev = p.servis.trim() || "Servis";
  const zve = (p.zve ?? "").trim();
  const role = nazevRole(p.role);
  const platiDo = datumCesky(p.platiDo);
  const odkaz = odkazNaPozvanku(p.kod, !p.uzMaUcet);
  const predmet = p.znovu
    ? `Připomínka: pozvánka do servisu ${nazev} v jobi`
    : `Pozvánka do servisu ${nazev} v jobi`;
  const kdo = zve ? `${zve} vás zve` : "Jste zváni";
  const uvodText = p.znovu
    ? `${kdo} do týmu servisu ${nazev} v jobi. Posíláme pozvánku znovu – stačí ji přijmout, než vyprší.`
    : `${kdo} do týmu servisu ${nazev} v jobi, systému pro vedení zakázek a skladu.`;
  const uvodHtml = p.znovu
    ? `${zve ? `<strong style="color:#101820">${escapeHtml(zve)}</strong> vás zve` : "Jste zváni"} do týmu servisu <strong style="color:#101820">${escapeHtml(nazev)}</strong> v jobi. Posíláme pozvánku znovu – stačí ji přijmout, než vyprší.`
    : `${zve ? `<strong style="color:#101820">${escapeHtml(zve)}</strong> vás zve` : "Jste zváni"} do týmu servisu <strong style="color:#101820">${escapeHtml(nazev)}</strong> v jobi, systému pro vedení zakázek a skladu.`;
  const navod = p.uzMaUcet
    ? "Účet v jobi už máte. Klikněte na tlačítko, přihlaste se a servis se vám přidá."
    : "Klikněte na tlačítko a založte si účet – e-mail bude vyplněný. Po registraci budete rovnou v servisu.";
  const tlacitko = p.uzMaUcet ? "Přijmout pozvánku" : "Přijmout pozvánku a založit účet";
  const udaje = [
    { popisek: "Servis", hodnota: nazev },
    { popisek: "Role", hodnota: role.charAt(0).toUpperCase() + role.slice(1) },
    ...(zve ? [{ popisek: "Zve vás", hodnota: zve }] : []),
    { popisek: "Platí do", hodnota: platiDo },
  ];
  const text = [
    predmet,
    "",
    uvodText,
    popisRole(p.role),
    "",
    ...udaje.map((u) => `${u.popisek}: ${u.hodnota}`),
    "",
    navod,
    "",
    `${tlacitko}: ${odkaz}`,
    "",
    "V aplikaci pro počítač můžete místo odkazu zadat kód z pozvánky v Nastavení → Moje aplikace → Můj účet:",
    p.kod,
    "",
    `Pozvánka platí do ${platiDo} a jen pro tuto e-mailovou adresu. Pokud pozvánku nečekáte, e-mail ignorujte – nic se nestane.`,
  ].join("\n");
  return {
    predmet,
    text,
    html: jobiMailHtml({
      nadpis: p.znovu ? `Pozvánka do servisu ${nazev} stále čeká` : `Pozvánka do servisu ${nazev}`,
      uvod: [uvodHtml, escapeHtml(popisRole(p.role)), escapeHtml(navod)],
      udaje,
      tlacitko: { text: tlacitko, url: odkaz },
      kod: {
        predKodem: "V aplikaci pro počítač můžete místo odkazu zadat kód v <strong style=\"color:#101820\">Nastavení → Moje aplikace → Můj účet</strong>:",
        popisek: "Kód z pozvánky",
        hodnota: p.kod,
      },
      poznamky: [
        `Pozvánka platí do ${escapeHtml(platiDo)} a jen pro tuto e-mailovou adresu.`,
        "Pokud pozvánku nečekáte, e-mail ignorujte – nic se nestane.",
      ],
    }),
  };
}

/** Zvoucímu: pozvaný pozvánku přijal a je v týmu. */
export function mailPrijetiPozvanky(p: { servis: string; kdo: string; role: string }): { predmet: string; text: string; html: string } {
  const nazev = p.servis.trim() || "Servis";
  const kdo = p.kdo.trim() || "Pozvaný";
  const role = nazevRole(p.role);
  const predmet = `Pozvánka přijata: ${kdo} je v týmu servisu ${nazev}`;
  const veta = `Pozvánka do servisu ${nazev} je přijatá. ${kdo} je teď v týmu jako ${role}.`;
  const dalsi = "Oprávnění, roli nebo pobočku upravíte v jobi v Nastavení → Tým.";
  return {
    predmet,
    text: `${predmet}\n\n${veta}\n${dalsi}\n\n${WEB_APLIKACE}`,
    html: jobiMailHtml({
      nadpis: "Nový člen týmu",
      uvod: [
        `Pozvánka do servisu <strong style="color:#101820">${escapeHtml(nazev)}</strong> je přijatá. <strong style="color:#101820">${escapeHtml(kdo)}</strong> je teď v týmu jako ${escapeHtml(role)}.`,
        escapeHtml(dalsi),
      ],
      tlacitko: { text: "Otevřít jobi", url: WEB_APLIKACE },
      poznamky: ["Tento e-mail dostáváte, protože jste pozvánku poslali."],
    }),
  };
}

/** Obnovení hesla: předmět, text a HTML. */
export function mailObnovyHesla(kod: string): { predmet: string; text: string; html: string } {
  return {
    predmet: "Obnovení hesla – jobi",
    text: `Obnovení hesla v jobi\n\nVáš kód pro obnovu hesla: ${kod}\n\nKód platí 1 hodinu. Zadejte ho v jobi (Zapomněl jsem heslo → kód a nové heslo).\n\nPokud jste o obnovu nežádali, e-mail ignorujte – heslo zůstává stejné.`,
    html: jobiMailHtml({
      nadpis: "Obnovení hesla",
      uvod: ["V jobi na přihlašovací obrazovce zvolte „Zapomněl jsem heslo“ a zadejte tento kód spolu s novým heslem."],
      kod: { popisek: "Kód pro obnovu hesla", hodnota: kod },
      poznamky: ["Kód platí 1 hodinu.", "Pokud jste o obnovu nežádali, e-mail ignorujte – heslo zůstává stejné."],
    }),
  };
}
