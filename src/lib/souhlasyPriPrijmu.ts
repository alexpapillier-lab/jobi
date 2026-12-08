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

/**
 * Předem zaškrtnutý souhlas se servisními SMS (per-servis nastavení,
 * výchozí vypnuto). Servisní SMS k vlastní zakázce jsou provozní sdělení,
 * proto je servis smí mít předvyplněné – obsluha je ale může odškrtnout.
 *
 * Recenze a marketing se předem NIKDY nezaškrtávají: souhlas s obchodními
 * sděleními (zákon 480/2004 Sb.) musí být aktivní úkon, předem zaškrtnuté
 * políčko souhlasem není (GDPR, rozsudek SDEU C-673/17 Planet49).
 */
export const KLIC_SERVISNI_PREDEM = "souhlasServisniPriPrijmuPredem";

/** Jediné druhy, které se smí kdy předem zaškrtnout. */
const SMI_BYT_PREDEM: readonly DruhSouhlasu[] = ["servisni"];

export function servisniPredemZaskrtnout(config: Record<string, unknown> | null | undefined): boolean {
  return config?.[KLIC_SERVISNI_PREDEM] === true;
}

/**
 * Které druhy se mají v nové zakázce předem zaškrtnout. Nikdy ne recenze ani
 * marketing (ani kdyby je někdo do configu dopsal), nikdy ne druh, který už
 * zákazník má platně udělený (ten se ukáže jen pro čtení a znovu se nezapisuje).
 */
export function predemZaskrtnuteDruhy(
  config: Record<string, unknown> | null | undefined,
  platne: Partial<Record<DruhSouhlasu, string>> = {},
): DruhSouhlasu[] {
  if (!servisniPredemZaskrtnout(config)) return [];
  return SMI_BYT_PREDEM.filter((d) => !platne[d]);
}

/**
 * Druhy, které zaškrtne tlačítko „Zákazník souhlasí se vším“: všechny, které
 * ještě nemají platný souhlas a nejsou zaškrtnuté. Prázdné pole = tlačítko skrýt.
 */
export function druhyKZaskrtnuti(
  platne: Partial<Record<DruhSouhlasu, string>>,
  zaskrtnute: Partial<Record<DruhSouhlasu, string>> | undefined,
): DruhSouhlasu[] {
  return DRUHY_SOUHLASU.filter((d) => !platne[d] && !zaskrtnute?.[d]);
}

export type SouhlasyDraftu = {
  smsSouhlasy?: Partial<Record<DruhSouhlasu, string>>;
  smsSouhlasyPredvyplneno?: boolean;
};

/**
 * Předvyplní do konceptu zakázky dané druhy (výsledek `predemZaskrtnuteDruhy`)
 * – jen jednou za koncept. Když je obsluha pak odškrtne, znovu se nezaškrtnou
 * (příznak `smsSouhlasyPredvyplneno` zůstává v konceptu) a do evidence se nic
 * nezapíše. Recenze a marketing projdou filtrem jen jako pojistka – sem se
 * nikdy dostat nemají.
 */
export function sPredvyplnenymiSouhlasy<T extends SouhlasyDraftu>(
  draft: T,
  druhy: readonly DruhSouhlasu[],
  zneni: (druh: DruhSouhlasu) => string,
): T {
  if (draft.smsSouhlasyPredvyplneno) return draft;
  const povolene = druhy.filter((d) => SMI_BYT_PREDEM.includes(d));
  if (!povolene.length) return draft;
  const dalsi = { ...(draft.smsSouhlasy ?? {}) };
  for (const d of povolene) dalsi[d] = zneni(d);
  return { ...draft, smsSouhlasy: dalsi, smsSouhlasyPredvyplneno: true };
}

/** Co se po založení zakázky zapíše do evidence: jen to, co je v konceptu zaškrtnuté. */
export function souhlasyKZapisu(smsSouhlasy: Partial<Record<DruhSouhlasu, string>> | undefined): [DruhSouhlasu, string][] {
  return DRUHY_SOUHLASU.flatMap((d) => {
    const z = smsSouhlasy?.[d];
    return typeof z === "string" && z ? [[d, z] as [DruhSouhlasu, string]] : [];
  });
}
