/**
 * Způsob předání zakázky servisu (tickets.handoff_method) pro podmínku
 * automatizací „Jen podle způsobu předání“.
 *
 * Způsoby předání si servis pojmenovává sám (Nastavení → Zakázky → Způsoby
 * předání, např. „Osobně“, „Poštou“, „Pomocí poštovní zásilky“) a na zakázce
 * může být i vlastní text, který v seznamu není (webová objednávka zapíše
 * „Poštou – DPD“). Pravidlo proto neukládá konkrétní texty, ale druh předání,
 * a text zakázky se na druh převádí tady. Když se servis přejmenuje způsob,
 * pravidla dál fungují.
 *
 * Nevyplněný nebo nerozpoznaný text = osobní předání. Pravidlo „jen osobně“
 * tak radši pošle SMS navíc, než aby na zákazníka u pultu zapomnělo.
 *
 * Sdílí edge funkce automations-run a editor pravidel v Nastavení
 * (src/lib/automations.ts) – proto bez importů.
 */

export type DruhPredani = "osobne" | "posta" | "kuryr";

export const DRUHY_PREDANI: readonly DruhPredani[] = ["osobne", "posta", "kuryr"];

export const DRUH_PREDANI_LABELS: Record<DruhPredani, string> = {
  osobne: "Osobně",
  posta: "Poštou / zásilkou",
  kuryr: "Kurýrem",
};

function bezDiakritiky(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Druh předání z textu na zakázce. Prázdný i nerozpoznaný text = osobně. */
export function druhPredani(text: string | null | undefined): DruhPredani {
  const t = bezDiakritiky(String(text ?? "")).trim();
  if (!t) return "osobne";
  // „Osobně – přivezl kurýr firmy“ je pořád osobní převzetí na pobočce.
  if (/^osobn/.test(t)) return "osobne";
  // „Poštou – DPD – svoz kurýrem“ je zásilka přepravcem, ne kurýr po městě.
  if (/^(postou|posta|postovn|zasilk|balik)/.test(t)) return "posta";
  if (/kuryr|courier/.test(t)) return "kuryr";
  if (/(^|[^a-z])post(a|ou|ovn|e|y|u\b)|zasilk|balik|\b(dpd|ppl|gls|dhl|ups|fedex|wedo)\b/.test(t)) return "posta";
  return "osobne";
}

/**
 * Způsob předání zakázky z dopravy objednávky z webu (web_objednavky.doprava_tam):
 * bez dopravy prázdné (výchozí způsob servisu), „Osobně“ zůstane, kurýr zůstane,
 * jiný dopravce („DPD“, „Zásilkovna“) = „Poštou – DPD“. Druh pak odpovídá
 * druh_predani_objednavky v SQL (firma objednávky = firma zakázky).
 */
export function predaniZObjednavky(doprava: string | null | undefined): string {
  const text = String(doprava ?? "").trim();
  if (!text) return "";
  const t = bezDiakritiky(text);
  // „DPD – svoz kurýrem" je pořád zásilka; kurýr jen když tak doprava začíná.
  if (/^(osobn|post|kury|prostrednictvim kury)/.test(t)) return text;
  return `Poštou – ${text}`;
}

/** Platné druhy z uložené podmínky (cokoli jiného se zahodí, pořadí podle DRUHY_PREDANI). */
export function normalizujDruhyPredani(v: unknown): DruhPredani[] {
  if (!Array.isArray(v)) return [];
  return DRUHY_PREDANI.filter((d) => v.includes(d));
}

/**
 * Který způsob předání rozhoduje: jak se zařízení VRACÍ zákazníkovi
 * (handback_method). Kdo ho přinesl osobně a chce ho poslat, nesmí dostat
 * „přijďte si ho vyzvednout“, a naopak. Nevyplněné vrácení a pravidlo při
 * založení zakázky se řídí způsobem převzetí (handoff_method).
 */
export function zpusobProPravidlo(
  triggerType: string | null | undefined,
  z: { handoff_method?: string | null; handback_method?: string | null },
): string | null {
  const vraceni = String(z.handback_method ?? "").trim();
  if (triggerType !== "ticket_created" && vraceni) return vraceni;
  return z.handoff_method ?? null;
}

/** Podmínka se týká jen akcí, které píšou zákazníkovi. */
export function predaniPlatiProAkci(actionType: string | null | undefined): boolean {
  return actionType === "sms" || actionType === "email";
}

/**
 * Důvod přeskočení do logu automatizací, nebo null, když zakázka podmínku
 * splní. Prázdný seznam druhů = podmínka není nastavená.
 */
export function duvodMimoPredani(druhy: unknown, handoffMethod: string | null | undefined): string | null {
  const povolene = normalizujDruhyPredani(druhy);
  if (povolene.length === 0) return null;
  const druh = druhPredani(handoffMethod);
  if (povolene.includes(druh)) return null;
  const text = String(handoffMethod ?? "").trim();
  const popis = text ? `„${text}“ (${DRUH_PREDANI_LABELS[druh].toLowerCase()})` : "nevyplněný";
  return `Způsob předání ${popis} – pravidlo platí jen pro: ${povolene.map((d) => DRUH_PREDANI_LABELS[d].toLowerCase()).join(", ")}`;
}
