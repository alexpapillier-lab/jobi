/**
 * Co obsluha potřebuje vědět dřív, než SMS napíše: smí zákazníkovi psát
 * (souhlas se servisními SMS) a kolik zpráv zbývá v měsíčním balíčku.
 *
 * Souhlas: stejné pravidlo jako server (`sms_smi_poslat`, migrace
 * 20261212100000) pro ruční zprávu z chatu – s udělenym souhlasem vždy; bez
 * něj nebo po odvolání jen jako odpověď na zprávu, kterou zákazník sám
 * poslal za posledních 24 h (a po posledním odvolání); po STOP vůbec.
 * Rozhoduje server, tady jde jen o upozornění předem – když stav neznáme,
 * nic se nehlásí ani neblokuje.
 */
import { tr } from "../i18n/preklad";
import { casText } from "../i18n/format";
import { jeHovor } from "./smsPrehled";

export type ZaznamSouhlasu = { udelen: boolean; at: string; zpusob: string };
export type StavSouhlasu = { aktualni?: Partial<Record<string, ZaznamSouhlasu>> };

export type MoznostOdeslani =
  | { smi: true; odpovedDo?: Date }
  | { smi: false; duvod: "bez_souhlasu" | "odvolano" | "stop" };

const DEN_MS = 24 * 60 * 60 * 1000;

export function moznostOdeslani(
  stav: StavSouhlasu | null | undefined,
  zpravy: ReadonlyArray<{ direction: string; sent_at: string; pending?: boolean; druh?: string | null }>,
  ted: Date = new Date(),
): MoznostOdeslani | null {
  if (!stav) return null;
  const s = stav.aktualni?.servisni;
  if (s?.udelen) return { smi: true };
  if (s?.zpusob === "sms_stop") return { smi: false, duvod: "stop" };
  const od = Math.max(s ? new Date(s.at).getTime() : 0, ted.getTime() - DEN_MS);
  let posledni = 0;
  for (const m of zpravy) {
    // Zmeškaný hovor není zpráva: odpovědět na něj bez souhlasu server nedovolí.
    if (m.direction !== "inbound" || m.pending || jeHovor(m)) continue;
    const t = new Date(m.sent_at).getTime();
    if (t > od && t > posledni) posledni = t;
  }
  if (posledni) return { smi: true, odpovedDo: new Date(posledni + DEN_MS) };
  return { smi: false, duvod: s ? "odvolano" : "bez_souhlasu" };
}

/** Text upozornění nad polem (null = nic neukazovat). */
export function upozorneniSouhlasu(m: MoznostOdeslani | null, ted: Date = new Date()): { text: string; zavazne: boolean } | null {
  if (!m) return null;
  if (m.smi) {
    if (!m.odpovedDo) return null;
    const dnes = m.odpovedDo.toDateString() === ted.toDateString();
    const cas = casText(m.odpovedDo);
    return {
      text: dnes
        ? tr("Zákazník nemá souhlas se servisními SMS. Odpovědět na jeho zprávu můžete do dnešních {cas}.", { cas })
        : tr("Zákazník nemá souhlas se servisními SMS. Odpovědět na jeho zprávu můžete do zítřejších {cas}.", { cas }),
      zavazne: false,
    };
  }
  if (m.duvod === "stop") {
    return { text: tr("Zákazník odhlásil SMS odpovědí STOP. Zprávy mu nepůjdou, dokud sám nepošle START."), zavazne: true };
  }
  if (m.duvod === "odvolano") {
    return { text: tr("Zákazník servisní SMS odvolal. Zpráva se neodešle – odpovědět jde jen do 24 h od jeho vlastní zprávy."), zavazne: true };
  }
  return {
    text: tr("Zákazník nemá zaznamenaný souhlas se servisními SMS, zpráva se neodešle. Zaznamenejte souhlas, nebo počkejte, až napíše sám."),
    zavazne: true,
  };
}

/** Událost v okně po zápisu souhlasu (SmsSouhlasy) – chat si stav načte znovu. */
export const UDALOST_SMS_SOUHLAS = "jobi:sms-souhlas";

export type ZbyvaSms = { aktivni: boolean; limit?: number | null; spotrebovano?: number; zbyva?: number | null };

/** Text o balíčku k počtu SMS v psané zprávě (null = neukazovat). */
export function textZbyva(z: ZbyvaSms | null, segmentu: number): { text: string; malo: boolean } | null {
  if (!z?.aktivni || z.zbyva == null || z.limit == null) return null;
  if (z.zbyva < segmentu) return { text: tr("v balíčku zbývá jen {zbyva} SMS – zpráva se neodešle", { zbyva: z.zbyva }), malo: true };
  return { text: tr("zbývá {zbyva} z {limit} SMS tento měsíc", { zbyva: z.zbyva, limit: z.limit }), malo: z.zbyva - segmentu < Math.max(10, z.limit * 0.05) };
}
