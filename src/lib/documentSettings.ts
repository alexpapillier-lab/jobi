import { supabase } from "./supabaseClient";
import type { AutoPrintConfig } from "./documentHelpers";
import { logError } from "./errorLog";

export type { AutoPrintConfig } from "./documentHelpers";

/**
 * Nastavení dokumentů servisu (šablony, firemní údaje, automatický tisk)
 * je jeden JSON sloupec. Zápis proto vždy nejdřív načte, co v databázi je,
 * a teprve pak přepíše svou část.
 *
 * Kritické místo: „nepodařilo se načíst“ a „servis ještě nic nemá“ se
 * nesmí splést. Dřív obojí vracelo `null` a zápis pak uložil jen svůj
 * kousek – jediný výpadek sítě při přepnutí automatického tisku smazal
 * servisu všechny šablony i firemní údaje.
 */
type NactenyConfig =
  | { stav: "ok"; config: Record<string, unknown>; version: number }
  | { stav: "prazdno" }
  | { stav: "chyba"; chyba: unknown };

async function nactiConfig(serviceId: string): Promise<NactenyConfig> {
  if (!supabase) return { stav: "chyba", chyba: new Error("Supabase není k dispozici") };
  try {
    // maybeSingle, ne single: nový servis řádek s nastavením dokumentů ještě
    // nemá a `single` vrací 406, takže konzole nového zákazníka svítí červeně.
    const { data, error } = await supabase
      .from("service_document_settings")
      .select("config, version")
      .eq("service_id", serviceId)
      .maybeSingle();
    if (error) return { stav: "chyba", chyba: error };
    const config = (data as any)?.config;
    if (config == null) return { stav: "prazdno" };
    const version = typeof (data as any).version === "number" ? (data as any).version : 1;
    return { stav: "ok", config, version };
  } catch (chyba) {
    return { stav: "chyba", chyba };
  }
}

/** Načte surový config + version z DB. `null` = nic tam není, nebo se nepodařilo načíst. */
export async function loadDocumentsConfigRawFromDB(
  serviceId: string | null
): Promise<{ config: any; version: number } | null> {
  if (!serviceId) return null;
  const r = await nactiConfig(serviceId);
  return r.stav === "ok" ? { config: r.config, version: r.version } : null;
}

/**
 * Čtení nastavení dokumentů pro pravidelné předávání do JobiDocs (App.tsx,
 * každých 5 s). Celý config (šablony s logem, i přes 100 kB) se stáhne jen
 * po změně; jinak se ověří jen `version` a `updated_at` (verzi zvyšuje
 * trigger při každé úpravě, čas pozná i smazaný a znovu založený řádek).
 *
 * Když se ověření nepodaří (výpadek sítě), vrátí se naposledy načtený config
 * téhož servisu – JobiDocs tak offline nepřijde o šablonu.
 */
export function ctenarConfiguDokumentu(): (serviceId: string | null) => Promise<Record<string, unknown> | null> {
  let posledni: { serviceId: string; znacka: string; config: Record<string, unknown> | null } | null = null;
  return async (serviceId) => {
    if (!serviceId || !supabase) return null;
    const drzene = posledni?.serviceId === serviceId ? posledni : null;
    try {
      const { data, error } = await supabase
        .from("service_document_settings")
        .select("version, updated_at")
        .eq("service_id", serviceId)
        .maybeSingle();
      if (error) return drzene?.config ?? null;
      const radek = data as { version?: number | null; updated_at?: string | null } | null;
      const znacka = radek ? `${radek.version ?? ""}|${radek.updated_at ?? ""}` : "neni";
      if (drzene && drzene.znacka === znacka) return drzene.config;
      if (!radek) {
        posledni = { serviceId, znacka, config: null };
        return null;
      }
      const r = await nactiConfig(serviceId);
      if (r.stav === "chyba") return drzene?.config ?? null;
      const config = r.stav === "ok" ? r.config : null;
      posledni = { serviceId, znacka, config };
      return config;
    } catch {
      return drzene?.config ?? null;
    }
  };
}

/**
 * Totéž, ale rozliší „servis ještě nic nemá“ (`prazdno` – platí výchozí
 * šablony) od „nepodařilo se načíst“ (`chyba`). Tisk to rozlišit musí:
 * při výpadku spojení by jinak doklad vyjel ve výchozí šabloně bez loga.
 */
export async function nactiConfigDokumentu(
  serviceId: string | null
): Promise<{ stav: "ok"; config: Record<string, unknown>; version: number } | { stav: "prazdno" } | { stav: "chyba" }> {
  if (!serviceId) return { stav: "prazdno" };
  const r = await nactiConfig(serviceId);
  if (r.stav === "chyba") return { stav: "chyba" };
  return r;
}

/** Uloží změnu jedné části configu; zbytek nechá být. Vrací, jestli to prošlo. */
async function ulozCast(
  serviceId: string | null,
  klic: string,
  uprav: (stavajici: any) => unknown,
  kdo: string,
  pokus = 0,
): Promise<boolean> {
  if (!supabase || !serviceId) return false;
  const nactene = await nactiConfig(serviceId);
  if (nactene.stav === "chyba") {
    // Zápis by přepsal celý config tím, co zrovna měníme – radši neuložit nic.
    void logError({
      code: "documentSettings.nacteni_selhalo",
      error: nactene.chyba,
      source: kdo,
      serviceId,
      context: { klic },
    });
    return false;
  }
  const stavajici = nactene.stav === "ok" ? nactene.config : {};
  const nextConfig = { ...stavajici, [klic]: uprav((stavajici as any)[klic]) };
  // Existující řádek jen v té verzi, ze které se vycházelo – mezi čtením
  // a zápisem mohl kolega uložit šablony a celý config by se mu vrátil zpátky.
  const tabulka = supabase.from("service_document_settings") as any;
  const { data, error } = nactene.stav === "ok"
    ? await tabulka.update({ config: nextConfig }).eq("service_id", serviceId).eq("version", nactene.version).select("version")
    : await tabulka.upsert({ service_id: serviceId, config: nextConfig }, { onConflict: "service_id" });
  if (!error && nactene.stav === "ok" && (!Array.isArray(data) || data.length === 0)) {
    if (pokus < 3) return ulozCast(serviceId, klic, uprav, kdo, pokus + 1);
    void logError({ code: "documentSettings.zapis_selhal", error: new Error("Nastavení dokumentů se nezapsalo (souběžná změna nebo chybí právo)."), source: kdo, serviceId, context: { klic } });
    return false;
  }
  if (error) {
    void logError({ code: "documentSettings.zapis_selhal", error, source: kdo, serviceId, context: { klic } });
    return false;
  }
  return true;
}

/** Uloží do DB config s aktualizovaným autoPrint (sloučí s existujícím configem). */
export async function saveDocumentsConfigAutoPrint(
  serviceId: string | null,
  autoPrint: Partial<AutoPrintConfig>
): Promise<boolean> {
  return ulozCast(serviceId, "autoPrint", (stavajici) => ({ ...(stavajici ?? {}), ...autoPrint }), "documentSettings.saveAutoPrint");
}

import type { WarrantyCertificateExtras } from "./documentHelpers";
type WarrantyCertificateConfig = WarrantyCertificateExtras;

/** Uloží do DB config s aktualizovaným warrantyCertificate (sloučí s existujícím). */
export async function saveDocumentsConfigWarrantyCertificate(
  serviceId: string | null,
  warrantyCertificate: Partial<WarrantyCertificateConfig>
): Promise<boolean> {
  return ulozCast(
    serviceId,
    "warrantyCertificate",
    (stavajici) => ({ ...((stavajici as object) ?? {}), ...warrantyCertificate }),
    "documentSettings.saveWarrantyCertificate",
  );
}
