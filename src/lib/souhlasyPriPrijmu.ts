/**
 * Dříve udělené souhlasy se SMS při příjmu zakázky.
 *
 * Výchozí stav je „nic předem zaškrtnuté“. Servis si může v Nastavení
 * zapnout `config.souhlasyPriPrijmuZaskrtnute` – pak se u nové zakázky
 * ukážou jako zaškrtnuté jen souhlasy, které zákazník s tímto telefonem
 * u tohoto servisu už prokazatelně udělil a které stále platí (poslední
 * událost v evidenci sms_souhlasy, takže sedí odvolání i STOP). Ty se
 * znovu nezapisují: vyplnění telefonu ani přepínač nový souhlas
 * nevytvoří. Nový souhlas zaznamená jen obsluha zaškrtnutím.
 */
import { DRUHY_SOUHLASU, type DruhSouhlasu } from "../../supabase/functions/_shared/smsSouhlas";

export const KLIC_PREDVYPLNENI = "souhlasyPriPrijmuZaskrtnute";

export function souhlasyPredvyplnit(config: Record<string, unknown> | null | undefined): boolean {
  return config?.[KLIC_PREDVYPLNENI] === true;
}

type Udalost = { udelen?: boolean; at?: string; zpusob?: string };

/**
 * Platné souhlasy z odpovědi `sms_souhlasy_stav` (pole `aktualni` = poslední
 * událost každého druhu). Stejně jako server (`sms_smi_poslat`): odvolané
 * servisní SMS (i STOP) ruší i recenze a marketing.
 */
export function platneSouhlasy(stav: unknown): Partial<Record<DruhSouhlasu, string>> {
  const aktualni = ((stav as { aktualni?: Record<string, Udalost> } | null)?.aktualni ?? {}) as Record<string, Udalost>;
  const vysledek: Partial<Record<DruhSouhlasu, string>> = {};
  const servisni = aktualni.servisni;
  const servisniOdvolano = !!servisni && servisni.udelen === false;
  for (const druh of DRUHY_SOUHLASU) {
    const u = aktualni[druh];
    if (!u || u.udelen !== true || typeof u.at !== "string") continue;
    if (druh !== "servisni" && servisniOdvolano) continue;
    vysledek[druh] = u.at;
  }
  return vysledek;
}
