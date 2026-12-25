import { supabase } from "./supabaseClient";
import type { DocumentData } from "../../jobidocs/core/types";
import { formatDateTime, consentText } from "../../jobidocs/core/variables";
import { datumCasText } from "../i18n/format";
import { jazyk } from "../i18n/jazyk";
import { tr, trD } from "../i18n/preklad";
import { POPIS_METODY, type MetodaSouhlasu, type Souhlas } from "../../supabase/functions/_shared/objednavky";

/**
 * Podpis zákazníka při převzetí a elektronické odsouhlasení z webu.
 *
 *   - tickets.intake_signature_url – ruční podpis (portál, dílna); obrázek
 *     v soukromém bucketu, zobrazuje se přes podepsaný odkaz,
 *   - tickets.intake_consent – souhlas se zakázkovým listem odsouhlasený
 *     zákazníkem online na webu servisu (objednávka přes API, migrace
 *     20261013100000). Zapisuje ho jen převod objednávky na zakázku;
 *     ruční podpis ho nepřepisuje, oba záznamy zůstávají.
 *
 * Sloupce se čtou samostatně, ne v hlavním selectu zakázky: kdyby migrace
 * ještě nebyla nasazená, rozbil by chybějící sloupec načtení celé zakázky.
 */
export type SouhlasZakazky = Souhlas & {
  order_id?: string;
  external_id?: string;
  source?: string;
  transferred_at?: string;
};

export type PodpisPrevzeti = {
  intakeSignatureUrl?: string;
  intakeConsent?: SouhlasZakazky;
};

/** Při výpadku se čtení jednou zopakuje, pak vyhodí chybu – doklad bez podpisu nesmí vyjít potichu. */
export async function nactiPodpisPrevzeti(ticketId: string): Promise<PodpisPrevzeti> {
  if (!supabase) return {};
  const tabulka = () => supabase!.from("tickets") as any;
  const nacti = () => tabulka().select("intake_signature_url, intake_consent").eq("id", ticketId).maybeSingle();
  let { data, error } = await nacti();
  if (error && error.code !== "42703") ({ data, error } = await nacti());
  if (!error) return data ? mapujPodpisPrevzeti(data as Record<string, unknown>) : {};
  if (error.code !== "42703") throw error;
  // Starší databáze bez intake_consent: aspoň ruční podpis.
  const z = await tabulka().select("intake_signature_url").eq("id", ticketId).maybeSingle();
  if (z.error) throw z.error;
  return !z.data ? {} : mapujPodpisPrevzeti(z.data as Record<string, unknown>);
}

export function mapujPodpisPrevzeti(row: Record<string, unknown>): PodpisPrevzeti {
  const out: PodpisPrevzeti = {};
  if (typeof row.intake_signature_url === "string" && row.intake_signature_url) out.intakeSignatureUrl = row.intake_signature_url;
  const c = row.intake_consent;
  if (c && typeof c === "object" && !Array.isArray(c) && typeof (c as SouhlasZakazky).id === "string") out.intakeConsent = c as SouhlasZakazky;
  return out;
}

/** Souhlas pro tisk (DocumentData.consent v JobiDocs). */
export function souhlasDoDokumentu(c: SouhlasZakazky | undefined | null): DocumentData["consent"] {
  if (!c) return undefined;
  return {
    id: c.id,
    signedAt: c.signed_at,
    method: c.method,
    source: c.source,
    signerName: c.signer_name,
    ip: c.ip,
    userAgent: c.user_agent,
    termsVersion: c.terms_version ?? c.document_version,
    orderNumber: c.external_id,
  };
}

/**
 * Obrázek do kolonky podpisu převzetí: ruční podpis má přednost (je novější
 * a vznikl na místě), jinak obrázek z odsouhlasení na webu.
 */
export function obrazekPodpisuPrevzeti(p: PodpisPrevzeti): string | undefined {
  return p.intakeSignatureUrl || p.intakeConsent?.signature_url || undefined;
}

/** „Elektronicky odsouhlaseno 13. 10. 2026 14:32 · ID ABC123 · formulář servis.example.cz“ – stejný text jako v tisku. */
export function textSouhlasu(c: SouhlasZakazky): string {
  if (jazyk() !== "cs") {
    const zdroj = (c.source ?? "").trim();
    return [tr("Elektronicky odsouhlaseno {kdy}", { kdy: casSouhlasu(c.signed_at) }).trim(), c.id ? `ID ${c.id}` : "", zdroj].filter(Boolean).join(" · ");
  }
  return consentText({ service: {}, consent: souhlasDoDokumentu(c) });
}

/** Čas souhlasu v pražském čase; česky stejný zápis jako v tisku. */
function casSouhlasu(kdy: string | undefined | null): string {
  if (jazyk() === "cs" || !kdy || Number.isNaN(Date.parse(kdy))) return formatDateTime(kdy);
  return datumCasText(new Date(kdy), { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Prague" });
}

/** Řádky detailu souhlasu (štítek, hodnota) – jen vyplněné. */
export function detailSouhlasu(c: SouhlasZakazky): Array<[string, string]> {
  const radky: Array<[string, string | undefined]> = [
    [tr("ID odsouhlasení"), c.id],
    [tr("Odsouhlaseno"), casSouhlasu(c.signed_at)],
    [tr("Způsob"), c.method in POPIS_METODY ? trD(POPIS_METODY[c.method as MetodaSouhlasu]) : c.method],
    [tr("Kdo"), c.signer_name],
    [tr("Objednávka"), c.external_id ? `${c.external_id}${c.source ? ` (${c.source})` : ""}` : c.source],
    [tr("IP adresa"), c.ip],
    [tr("Prohlížeč"), c.user_agent],
    [tr("Verze podmínek"), c.terms_version],
    [tr("Verze dokumentu"), c.document_version],
    [tr("Otisk textu"), c.text_hash],
    [tr("Podmínky"), c.terms_url],
    [tr("Přijato do jobi"), casSouhlasu(c.received_at)],
    [tr("Přeneseno na zakázku"), casSouhlasu(c.transferred_at)],
  ];
  return radky.filter((r): r is [string, string] => typeof r[1] === "string" && r[1].trim() !== "");
}
