/**
 * Společné kousky rezervací pro edge funkce: nastavení z configu, kontakt
 * servisu, odkaz pro změnu termínu zákazníkem (B2), připomínka den před
 * termínem (B3) a historie změn.
 *
 * Žije v `_shared`, aby ji spustil i vitest – šablony a pravidla platnosti
 * odkazu hlídá test nad stejným kódem, který běží v edge funkcích.
 */
import { escapeHtml as esc } from "./html.ts";
import type { KontaktServisu } from "./bookingMail.ts";
import { posunDatum, prazskyDenACas, zavrenoZConfigu, type ZavrenoOdDo } from "./rezervaceTermin.ts";
import { terminKratce, terminSlovy } from "./rezervaceOznameni.ts";

export type NastaveniRezervaci = {
  zapnuto: boolean;
  /** Dny v týdnu 1 = pondělí … 7 = neděle. */
  dny: number[];
  od: string;
  do: string;
  krokMin: number;
  uvod: string;
  /** Státní svátky zavřeno (výchozí ano). */
  svatky: boolean;
  /** Vlastní zavřené dny (dovolená). */
  zavreno: ZavrenoOdDo[];
  /** Připomínka den před termínem e-mailem (výchozí vypnuto). */
  pripominka: boolean;
  /** …a SMS (jen se SMS modulem a souhlasem zákazníka). */
  pripominkaSms: boolean;
};

export const VYCHOZI_NASTAVENI: NastaveniRezervaci = {
  zapnuto: false, dny: [1, 2, 3, 4, 5], od: "09:00", do: "17:00", krokMin: 30, uvod: "", svatky: true, zavreno: [], pripominka: false, pripominkaSms: false,
};

export function nastaveniZConfigu(raw: unknown): NastaveniRezervaci {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const cas = (v: unknown, def: string) => (typeof v === "string" && /^\d{1,2}:\d{2}$/.test(v) ? v.padStart(5, "0") : def);
  return {
    zapnuto: r.zapnuto === true,
    dny: Array.isArray(r.dny) ? r.dny.filter((d): d is number => typeof d === "number" && d >= 1 && d <= 7) : VYCHOZI_NASTAVENI.dny,
    od: cas(r.od, VYCHOZI_NASTAVENI.od),
    do: cas(r.do, VYCHOZI_NASTAVENI.do),
    krokMin: typeof r.krokMin === "number" && r.krokMin >= 10 && r.krokMin <= 120 ? r.krokMin : VYCHOZI_NASTAVENI.krokMin,
    uvod: typeof r.uvod === "string" ? r.uvod.slice(0, 400) : "",
    svatky: r.svatky !== false,
    zavreno: zavrenoZConfigu(r.zavreno),
    pripominka: r.pripominka === true,
    pripominkaSms: r.pripominka === true && r.pripominkaSms === true,
  };
}

/** Kontakt servisu z `service_settings.config.companyData` (fallback na název servisu). */
export function kontaktZConfigu(config: Record<string, unknown>, nazevServisu: unknown): KontaktServisu {
  const firma = (config.companyData ?? {}) as Record<string, unknown>;
  const t = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const adresa = [t(firma.addressStreet), [t(firma.addressZip), t(firma.addressCity)].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null;
  return {
    name: t(firma.name) ?? t(nazevServisu),
    email: typeof firma.email === "string" && firma.email.includes("@") ? firma.email.trim() : null,
    telefon: t(firma.phone),
    adresa,
  };
}

// ---------------------------------------------------------------------------
// B2 – změna / zrušení zákazníkem
// ---------------------------------------------------------------------------

/** Stránka pro zákazníka (web/rezervace) – stejně jako portál /z/ na appjobi.com. */
export const ODKAZ_ZMENY_ZAKLAD = "https://appjobi.com/rezervace/";
export const odkazZmeny = (token: string) => `${ODKAZ_ZMENY_ZAKLAD}?t=${encodeURIComponent(token)}`;

/** Kolikrát smí zákazník rezervaci sám změnit – pak už ať zavolá. */
export const MAX_ZMEN_ZAKAZNIKEM = 5;
/** Rezervace bez termínu: odkaz platí tolik dní od vytvoření. */
export const PLATNOST_BEZ_TERMINU_DNI = 30;
/** Změnit jde nejpozději tolik minut před termínem (servis už to nestihne zjistit). */
export const ZMENA_NEJPOZDEJI_MIN = 60;

export type ZaznamHistorie = {
  at: string;
  kdo: "zakaznik";
  akce: "zrusil" | "presunul";
  /** Termín před změnou a po ní (ISO, null = bez termínu). */
  z: string | null;
  na: string | null;
};

export type StavProZmenu = {
  status: string;
  preferred_at: string | null;
  created_at: string;
  historie: ZaznamHistorie[] | null;
};

/**
 * Smí zákazník přes odkaz ještě něco změnit? Odkaz platí jen do termínu
 * (nejpozději hodinu předem), u rezervace bez termínu 30 dní, a jen dokud
 * je rezervace otevřená.
 */
export function muzeZmenit(r: StavProZmenu, ted: Date): { ok: true } | { ok: false; duvod: string } {
  if (r.status === "cancelled") return { ok: false, duvod: "Rezervace je zrušená." };
  if (r.status === "converted") return { ok: false, duvod: "Rezervaci už servis převzal jako zakázku – případnou změnu prosím domluvte přímo se servisem." };
  if (r.status !== "new" && r.status !== "confirmed") return { ok: false, duvod: "Rezervaci už nejde změnit." };
  if (r.preferred_at) {
    if (new Date(r.preferred_at).getTime() - ted.getTime() < ZMENA_NEJPOZDEJI_MIN * 60_000) {
      return { ok: false, duvod: "Termín je za méně než hodinu nebo už proběhl – změnu prosím domluvte se servisem telefonicky." };
    }
  } else if (ted.getTime() - new Date(r.created_at).getTime() > PLATNOST_BEZ_TERMINU_DNI * 24 * 60 * 60_000) {
    return { ok: false, duvod: "Platnost odkazu vypršela – případnou změnu prosím domluvte se servisem." };
  }
  if ((r.historie ?? []).length >= MAX_ZMEN_ZAKAZNIKEM) {
    return { ok: false, duvod: "Rezervaci jste už měnili několikrát – další změnu prosím domluvte se servisem telefonicky." };
  }
  return { ok: true };
}

/** E-mail servisu: zákazník rezervaci sám zrušil nebo přesunul. Jméno je z formuláře – escapuje se. */
export function predmetZmenyServisu(z: ZaznamHistorie, jmeno: string): string {
  return z.akce === "zrusil" ? `Zákazník zrušil rezervaci: ${jmeno}` : `Zákazník změnil termín rezervace: ${jmeno}`;
}

export function htmlZmenyServisu(z: ZaznamHistorie, r: { customer_name: string; customer_phone: string; device_label: string }): string {
  const kdy = (iso: string | null) => (iso ? terminSlovy(iso) : "bez termínu");
  const veta = z.akce === "zrusil"
    ? `Zákazník zrušil rezervaci na ${kdy(z.z)}.`
    : `Zákazník přesunul rezervaci z ${kdy(z.z)} na ${kdy(z.na)}. Rezervace teď čeká na vaše potvrzení.`;
  const radky: Array<[string, string]> = [["Zákazník", r.customer_name], ["Telefon", r.customer_phone], ["Zařízení", r.device_label]];
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:14px;color:#111">
<h2 style="margin:0 0 12px">${esc(z.akce === "zrusil" ? "Rezervace zrušena zákazníkem" : "Změna termínu od zákazníka")}</h2>
<p>${esc(veta)}</p>
<table cellpadding="6">${radky.map(([k, v]) => `<tr><td style="color:#666">${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`).join("")}</table>
<p style="color:#666;margin-top:16px">Rezervaci najdete v jobi v Kalendáři${z.akce === "presunul" ? " – nový termín tam potvrdíte nebo navrhnete jiný" : ""}.</p>
</div>`;
}

/** Odstavec s odkazem do e-mailu zákazníkovi (potvrzení, oznámení, připomínka). */
export function odstavecOdkazu(odkaz: string): string {
  return `<p>Nemůžete přijít? <a href="${esc(odkaz)}">Změnit termín nebo zrušit rezervaci</a> můžete sami nejpozději hodinu před termínem.</p>`;
}

// ---------------------------------------------------------------------------
// B3 – připomínka den před termínem
// ---------------------------------------------------------------------------

/** Od kolika hodin (pražského času) se den předem připomínky posílají. */
export const PRIPOMINKA_OD_HODINY = 9;

/**
 * Patří rezervace teď do připomínky? Termín je zítra (pražský den) a je
 * aspoň 9:00 – plánovač běží každou hodinu, takže připomínka přijde ráno
 * den předem; rezervace potvrzená až večer před termínem ji dostane hned.
 * Termín za méně než 3 hodiny už nepřipomínáme (nedává smysl).
 */
export function jeCasPripominky(preferredAt: string, ted: Date): boolean {
  const termin = new Date(preferredAt);
  if (termin.getTime() - ted.getTime() < 3 * 60 * 60_000) return false;
  const dnes = prazskyDenACas(ted);
  if (dnes.minuta < PRIPOMINKA_OD_HODINY * 60) return false;
  return prazskyDenACas(termin).datum === posunDatum(dnes.datum, 1);
}

export function predmetPripominky(servis: KontaktServisu): string {
  return `${servis.name ?? "Servis"}: připomínka zítřejší rezervace`;
}

/** Bez volného textu z formuláře (stejně jako potvrzení – nález S2). */
export function htmlPripominky(servis: KontaktServisu, r: { preferred_at: string; model_name: string | null; repair_name: string | null; oprava_z_ceniku: boolean }, odkaz: string | null): string {
  const nazev = servis.name ?? "servis";
  const kontakt = [servis.telefon ? `tel. ${servis.telefon}` : "", servis.adresa ?? "", servis.email ?? ""].filter(Boolean).join(" · ");
  const oprava = r.repair_name && r.oprava_z_ceniku ? r.repair_name : null;
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:15px;color:#111;line-height:1.5">
<p>Dobrý den,</p>
<p>${esc(`připomínáme vaši rezervaci – těšíme se na vás ${terminSlovy(r.preferred_at)}.`)}</p>
<table cellpadding="6" style="border-collapse:collapse">
${r.model_name ? `<tr><td style="color:#666">Zařízení</td><td><b>${esc(r.model_name)}</b></td></tr>` : ""}
${oprava ? `<tr><td style="color:#666">Oprava</td><td><b>${esc(oprava)}</b></td></tr>` : ""}
${servis.adresa ? `<tr><td style="color:#666">Kde</td><td><b>${esc(servis.adresa)}</b></td></tr>` : ""}
</table>
${odkaz ? odstavecOdkazu(odkaz) : "<p>Kdybyste se nemohli dostavit, dejte nám prosím vědět.</p>"}
<p style="margin-top:20px"><b>${esc(nazev)}</b>${kontakt ? `<br>${esc(kontakt)}` : ""}</p>
<p style="color:#888;font-size:12px;margin-top:24px">Tento e-mail vám poslal servis k rezervaci z jeho webu.</p>
</div>`;
}

export function smsPripominky(servis: KontaktServisu, preferredAt: string): string {
  const tel = servis.telefon ? ` Tel. ${servis.telefon}` : "";
  return `${servis.name ?? "Servis"}: připomínáme zítřejší rezervaci – ${terminKratce(preferredAt)}. Těšíme se na vás.${tel}`;
}
