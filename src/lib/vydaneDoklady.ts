/**
 * Vydané zákaznické doklady zakázky – migrace 20270202100000.
 *
 * Každý vytištěný nebo exportovaný doklad zakázky (zakázkový list, záruční
 * list, diagnostický protokol, smlouva o zápůjčce) se zapíše na server i
 * s firmou, která na něm byla. Od prvního záznamu pravidla přiřazení firmu
 * zakázky samy nemění (zákazník už má papír s konkrétní firmou). Ruční změna
 * firmy jde dál – podle posledního záznamu pak aplikace pozná, že doklad
 * u zákazníka je na jinou firmu, a vyzve k novému tisku.
 *
 * Stejně se zapisuje souhlas se zakázkovým listem z webu servisu
 * (druh „souhlas_web“, zapisuje převod objednávky na serveru).
 */
import { supabase } from "./supabaseClient";
import { tr } from "../i18n/preklad";

export type DruhVydanehoDokladu = "zakazkovy_list" | "zarucni_list" | "diagnosticky_protokol" | "smlouva_zapujcka" | "souhlas_web";

export type VydanyDoklad = {
  druh: DruhVydanehoDokladu;
  zpusob: "tisk" | "export" | "web";
  /** Firma na dokladu; null = hlavní firma. */
  firmaId: string | null;
  vydanoAt: string;
};

const TISKOVE: readonly string[] = ["zakazkovy_list", "zarucni_list", "diagnosticky_protokol", "smlouva_zapujcka"];

/** Událost okna po zapsání dokladu – detail zakázky si podle ní obnoví stav zámku. */
export const UDALOST_DOKLAD_VYDAN = "jobi:doklad-vydan";

/** Firma zakázky čerstvě z databáze (ne z rozpracovaného stavu okna). */
export async function nactiFirmuZakazky(ticketId: string): Promise<{ ok: true; firmaId: string | null } | { ok: false }> {
  if (!supabase) return { ok: false };
  try {
    const { data, error } = await (supabase.from("tickets") as any).select("firma_id").eq("id", ticketId).maybeSingle();
    if (error || !data) return { ok: false };
    return { ok: true, firmaId: typeof data.firma_id === "string" ? data.firma_id : null };
  } catch {
    return { ok: false };
  }
}

/**
 * Zapíše vydaný doklad. Jeden pokus navíc při chybě sítě; když se zápis
 * nepovede ani pak, vrací false (doklad už je venku – volající jen upozorní).
 * Jiné typy dokladů (faktura, reklamace) se nezapisují.
 */
export async function zapisVydanyDoklad(ticketId: string, druh: string, zpusob: "tisk" | "export", firmaId: string | null): Promise<boolean> {
  if (!supabase || !TISKOVE.includes(druh)) return true;
  for (let pokus = 0; pokus < 2; pokus++) {
    try {
      const { error } = await (supabase as any).rpc("zakazka_doklad_vydan", { p_ticket_id: ticketId, p_druh: druh, p_zpusob: zpusob, p_firma_id: firmaId });
      if (!error) {
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(UDALOST_DOKLAD_VYDAN, { detail: { ticketId } }));
        return true;
      }
      // Starší server funkci nezná, servis jen pro čtení nebo bez přístupu – opakování nepomůže.
      if (!/fetch|network|timeout/i.test(String(error.message ?? ""))) return false;
    } catch {
      /* síť – zkusí se ještě jednou */
    }
  }
  return false;
}

/** Doklady zakázky od nejnovějšího; prázdné pole i u staršího serveru bez tabulky. */
export async function nactiVydaneDoklady(ticketId: string): Promise<VydanyDoklad[]> {
  if (!supabase) return [];
  try {
    const { data, error } = await (supabase.from("zakazky_vydane_doklady" as never) as any)
      .select("druh, zpusob, firma_id, vydano_at")
      .eq("ticket_id", ticketId)
      .order("vydano_at", { ascending: false })
      .limit(50);
    if (error) return [];
    return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      druh: r.druh as DruhVydanehoDokladu,
      zpusob: r.zpusob as VydanyDoklad["zpusob"],
      firmaId: typeof r.firma_id === "string" ? r.firma_id : null,
      vydanoAt: String(r.vydano_at),
    }));
  } catch {
    return [];
  }
}

export type ZamekFirmy = {
  /** Zakázka má vydaný doklad – pravidla firmu samy nemění. */
  zamceno: boolean;
  /** Kdy vznikl první doklad (od kdy je firma zamčená). */
  od: string | null;
  /** Poslední vydaný doklad. */
  posledni: VydanyDoklad | null;
  /** Poslední doklad je na jinou firmu, než má zakázka teď – je potřeba nový. */
  jinaFirma: boolean;
};

/** Stav zámku firmy z vydaných dokladů (od nejnovějšího) a firmy zakázky. */
export function zamekFirmy(doklady: VydanyDoklad[], firmaZakazky: string | null | undefined): ZamekFirmy {
  if (doklady.length === 0) return { zamceno: false, od: null, posledni: null, jinaFirma: false };
  const serazene = [...doklady].sort((a, b) => b.vydanoAt.localeCompare(a.vydanoAt));
  const posledni = serazene[0];
  return {
    zamceno: true,
    od: serazene[serazene.length - 1].vydanoAt,
    posledni,
    jinaFirma: (posledni.firmaId ?? null) !== (firmaZakazky ?? null),
  };
}

/** Text upozornění, když je doklad u zákazníka na jinou firmu než zakázka. */
export function textJineFirmy(posledni: VydanyDoklad, nazevFirmyDokladu: string): string {
  return posledni.zpusob === "web"
    ? tr("Zákazník na webu odsouhlasil zakázkový list firmy {firma}. Zakázka je teď na jiné firmě – vytiskněte nový zakázkový list a nechte ho zákazníkem potvrdit.", { firma: nazevFirmyDokladu })
    : tr("Vydaný doklad je na firmu {firma}. Zakázka je teď na jiné firmě – vytiskněte nový zakázkový list.", { firma: nazevFirmyDokladu });
}
