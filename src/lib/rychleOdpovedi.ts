/**
 * Rychlé odpovědi v SMS chatu.
 *
 * Nejde o samostatný systém šablon: rychlé odpovědi jsou pravidla
 * Automatizací (`automation_rules`) se spouštěčem `manual` – spravují se
 * na jednom místě (Nastavení → Komunikace se zákazníkem → Automatizace), stejným editorem
 * a se stejnými proměnnými jako automatické SMS. Edge funkce
 * `automations-run` pravidla `manual` nikdy nespouští (vybírá jen svoje
 * spouštěče), takže se samy neodešlou.
 *
 * V chatu se navíc nabídnou texty existujících automatických SMS a žádosti
 * o recenzi – servis je má napsané a často je chce poslat i ručně.
 *
 * Výběr odpovědi jen PŘEDVYPLNÍ pole zprávy. Odeslání je vždycky na
 * uživateli (tlačítko Odeslat / Enter).
 */
import { nazevZarizeniZakazky } from "../../supabase/functions/_shared/zarizeniZakazky.ts";
import { tr, trText, type TextKPrekladu } from "../i18n/preklad";
import { TEMPLATE_VARIABLES, type AutomationRule } from "./automations";
import { castkaBezMeny } from "./invoiceMath";
import { cenaZakazky } from "../../supabase/functions/_shared/penize";
import { supabase } from "./supabaseClient";
import { loadServiceConfig } from "./serviceSettingsSync";
import { ensurePortalToken, portalUrl } from "./portal";
import { reportSilent } from "./reportError";

export type ZdrojOdpovedi = "rucni" | "automatizace" | "recenze";

export type RychlaOdpoved = {
  id: string;
  nazev: string;
  /** Šablona s proměnnými {{…}}. */
  text: string;
  zdroj: ZdrojOdpovedi;
};

export const NAZVY_ZDROJU: Record<ZdrojOdpovedi, TextKPrekladu> = {
  rucni: trText("Rychlé odpovědi"),
  automatizace: trText("Texty automatických SMS"),
  recenze: trText("Žádost o recenzi"),
};

/** Popisky proměnných pro místa, která nejde doplnit („[Celková cena]“). */
const POPISKY: Record<string, string> = {
  ...Object.fromEntries(TEMPLATE_VARIABLES.map((v) => [v.key, v.label])),
  // bez-prekladu: vkládá se do textu SMS pro zákazníka
  review_url: "Odkaz na recenze",
  // bez-prekladu: totéž
  days: "Počet dní",
};

type PravidloRadek = Pick<AutomationRule, "id" | "name" | "active" | "sort_order"> & {
  trigger: { type?: string } | null;
  action: { type?: string; template?: string; review_url?: string } | null;
};

/**
 * Nabídka rychlých odpovědí z pravidel servisu:
 * 1. zapnuté rychlé odpovědi (spouštěč „manual“) v pořadí z Nastavení,
 * 2. texty automatických SMS (i vypnutých pravidel – text je pořád k užitku),
 * 3. text žádosti o recenzi (s dosazeným odkazem).
 */
export function rychleOdpovediZPravidel(pravidla: ReadonlyArray<PravidloRadek>): RychlaOdpoved[] {
  const serazena = [...pravidla].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  const rucni: RychlaOdpoved[] = [];
  const auto: RychlaOdpoved[] = [];
  const recenze: RychlaOdpoved[] = [];
  for (const p of serazena) {
    const a = p.action;
    const text = typeof a?.template === "string" ? a.template.trim() : "";
    if (!text) continue;
    if (p.trigger?.type === "manual") {
      if (a?.type === "sms" && p.active) rucni.push({ id: p.id, nazev: p.name?.trim() || zkratit(text), text, zdroj: "rucni" });
    } else if (a?.type === "sms") {
      auto.push({ id: p.id, nazev: p.name?.trim() || zkratit(text), text, zdroj: "automatizace" });
    } else if (a?.type === "review_request") {
      // Odkaz na recenze je v pravidle, ne u zakázky – dosadí se hned.
      const odkaz = (a.review_url ?? "").trim();
      const s = odkaz ? text.replace(/\{\{\s*review_url\s*\}\}/g, odkaz) : text;
      recenze.push({ id: p.id, nazev: p.name?.trim() || tr("Žádost o recenzi"), text: s, zdroj: "recenze" });
    }
  }
  return [...rucni, ...auto, ...recenze];
}

/** Prvních pár slov textu jako náhradní název. */
export function zkratit(text: string, max = 40): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

/** „Dlouhá 12, 110 00 Praha“ – prázdné části se vynechají. */
export function formatAdresa(a: { street?: string | null; city?: string | null; zip?: string | null }): string {
  const ulice = (a.street ?? "").trim();
  const mesto = [(a.zip ?? "").trim(), (a.city ?? "").trim()].filter(Boolean).join(" ");
  return [ulice, mesto].filter(Boolean).join(", ");
}

/** Údaje zakázky potřebné pro proměnné (řádek tabulky `tickets`). */
export type ZakazkaProSablonu = {
  code?: string | null;
  customer_name?: string | null;
  title?: string | null;
  device_label?: string | null;
  device_brand?: string | null;
  device_model?: string | null;
  status?: string | null;
  notes?: string | null;
  expected_completion_at?: string | null;
  status_changed_at?: string | null;
  performed_repairs?: unknown;
  discount_type?: string | null;
  discount_value?: number | string | null;
};

export type ServisProSablonu = {
  nazev: string;
  telefon: string;
  adresa: string;
};

function datumCz(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`;
}

/** Celé dny od `od` do `ted` (u zakázky „ve stavu N dní“). */
export function dniOd(od: string | null | undefined, ted: Date = new Date()): string {
  if (!od) return "";
  const t = new Date(od).getTime();
  if (Number.isNaN(t)) return "";
  return String(Math.max(0, Math.floor((ted.getTime() - t) / 86_400_000)));
}

function cena(z: ZakazkaProSablonu): string {
  const opravy = Array.isArray(z.performed_repairs) ? (z.performed_repairs as Array<{ price?: number | null }>) : [];
  if (opravy.length === 0) return "";
  const hodnota = z.discount_value == null ? null : Number(z.discount_value);
  const typ = z.discount_type === "percentage" || z.discount_type === "amount" ? z.discount_type : null;
  // Nedělitelné mezery z Intl → obyčejné (jako textProSms na serveru), ať se v poli dobře edituje.
  return castkaBezMeny(cenaZakazky(opravy, typ, Number.isFinite(hodnota) ? hodnota : null)).replace(/[\u00a0\u202f]/g, " ");
}

/**
 * Hodnoty proměnných – stejné klíče a stejný formát jako v edge funkci
 * `automations-run` (buildVars), aby ruční SMS vypadala jako automatická.
 * Bez zakázky (chat bez navázané zakázky) jsou údaje zakázky prázdné.
 */
export function promenneProSablonu(input: {
  zakazka: ZakazkaProSablonu | null;
  stavLabel?: string | null;
  servis: ServisProSablonu;
  portalUrl?: string | null;
  ted?: Date;
}): Record<string, string> {
  const z = input.zakazka;
  return {
    code: z?.code ?? "",
    customer_name: z?.customer_name ?? "",
    device_label: z ? nazevZarizeniZakazky(z) : "",
    status: z ? input.stavLabel || z.status || "" : "",
    total_price: z ? cena(z) : "",
    notes: z?.notes ?? "",
    expected_date: datumCz(z?.expected_completion_at),
    days: z ? dniOd(z.status_changed_at, input.ted) : "",
    portal_url: input.portalUrl ?? "",
    service_name: input.servis.nazev,
    service_phone: input.servis.telefon,
    service_address: input.servis.adresa,
  };
}

/**
 * Dosadí proměnné. Co doplnit nejde (prázdná hodnota, neznámý klíč), se
 * v textu ukáže jako „[Celková cena]“, aby to uživatel před odesláním
 * viděl a dopsal – prázdné místo by ve větě nikdo nepostřehl.
 */
export function dosaditDoOdpovedi(sablona: string, promenne: Record<string, string>): { text: string; chybi: string[] } {
  const chybi: string[] = [];
  const text = sablona.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => {
    const v = (promenne[k] ?? "").trim();
    if (v) return v;
    const misto = `[${POPISKY[k] ?? k}]`;
    if (!chybi.includes(misto)) chybi.push(misto);
    return misto;
  });
  return { text, chybi };
}

/** Náhled šablony v nabídce: místo {{code}} čitelné „[Číslo zakázky]“. */
export function nahledSablony(sablona: string): string {
  return dosaditDoOdpovedi(sablona, {}).text;
}

/** Vloží text na pozici kurzoru; mezi slova doplní mezeru. */
export function vlozitText(puvodni: string, vlozit: string, start: number, end: number): { text: string; kurzor: number } {
  const s = Math.max(0, Math.min(start, puvodni.length));
  const e = Math.max(s, Math.min(end, puvodni.length));
  const pred = puvodni.slice(0, s);
  const po = puvodni.slice(e);
  const mezeraPred = pred && !/\s$/.test(pred) ? " " : "";
  const mezeraPo = po && !/^\s/.test(po) ? " " : "";
  const text = `${pred}${mezeraPred}${vlozit}${mezeraPo}${po}`;
  return { text, kurzor: pred.length + mezeraPred.length + vlozit.length };
}

// ---------------------------------------------------------------------------
// Načtení údajů pro dosazení (jen čtení, kromě odkazu na portál – viz níže)

const SLOUPCE_ZAKAZKY =
  "code, customer_name, title, device_label, device_brand, device_model, status, notes, expected_completion_at, " +
  "status_changed_at, performed_repairs, discount_type, discount_value, portal_token, branch_id";

/**
 * Údaje servisu, pobočky a zakázky pro dosazení do šablony.
 *
 * Odkaz na stav zakázky: když ho šablona používá a zakázka ještě nemá token
 * portálu, založí se (RPC ensure_portal_token) – stejně jako u automatické
 * SMS s {{portal_url}}. Bez šablony s odkazem se nic nezapisuje.
 */
export async function nactiPromenne(input: {
  serviceId: string;
  ticketId: string | null;
  sablona: string;
}): Promise<Record<string, string>> {
  const db = supabase as unknown as { from: (t: string) => any } | null;
  type Zakazka = ZakazkaProSablonu & { portal_token?: string | null; branch_id?: string | null };
  type Pobocka = { phone?: string | null; address_street?: string | null; address_city?: string | null; address_zip?: string | null };
  let zakazka: Zakazka | null = null;
  let stavLabel: string | null = null;
  let pobocka: Pobocka | null = null;

  if (db && input.ticketId) {
    // Výpadek není „údaj chybí“: bez zakázky by v textu zůstaly díry, bez
    // pobočky by zákazník dostal adresu a telefon hlavní provozovny.
    const { data, error } = await db.from("tickets").select(SLOUPCE_ZAKAZKY).eq("id", input.ticketId).eq("service_id", input.serviceId).maybeSingle();
    if (error) throw error;
    zakazka = (data as Zakazka | null) ?? null;
    if (zakazka?.status) {
      const { data: s, error: chybaStavu } = await db.from("service_statuses").select("label").eq("service_id", input.serviceId).eq("key", zakazka.status).maybeSingle();
      if (chybaStavu) throw chybaStavu;
      stavLabel = (s as { label?: string } | null)?.label ?? null;
    }
    if (zakazka?.branch_id) {
      const { data: b, error: chybaPobocky } = await db.from("branches").select("phone, address_street, address_city, address_zip").eq("id", zakazka.branch_id).maybeSingle();
      if (chybaPobocky) throw chybaPobocky;
      pobocka = (b as Pobocka | null) ?? null;
    }
  }

  const config = await loadServiceConfig(input.serviceId).catch(() => null);
  const cd = ((config as { companyData?: Record<string, unknown> } | null)?.companyData ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  let nazev = str(cd.name);
  if (!nazev && db) {
    const { data } = await db.from("services").select("name").eq("id", input.serviceId).maybeSingle();
    nazev = str((data as { name?: string } | null)?.name);
  }
  const adresaPobocky = pobocka ? formatAdresa({ street: pobocka.address_street, city: pobocka.address_city, zip: pobocka.address_zip }) : "";
  const servis: ServisProSablonu = {
    nazev,
    telefon: str(pobocka?.phone) || str(cd.phone),
    adresa: adresaPobocky || formatAdresa({ street: str(cd.addressStreet), city: str(cd.addressCity), zip: str(cd.addressZip) }),
  };

  let odkaz = "";
  if (zakazka && input.ticketId && /\{\{\s*portal_url\s*\}\}/.test(input.sablona)) {
    try {
      odkaz = portalUrl(zakazka.portal_token || (await ensurePortalToken(input.ticketId)));
    } catch (error) {
      reportSilent({ code: "sms.rychla_odpoved_portal_failed", error, source: "rychleOdpovedi.nactiPromenne", serviceId: input.serviceId });
    }
  }

  return promenneProSablonu({ zakazka, stavLabel, servis, portalUrl: odkaz });
}
