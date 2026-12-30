import { rpcSms } from "./smsIphone";

/** Jména volajících v iPhonu servisu (migrace 20270312100000). Čísla samotná web nedostává. */
export type SmsVolajici = {
  zapnuto: boolean;
  telefony: { pobocka: string | null; povoleno: boolean | null; pocet: number; ozval_at: string | null }[];
};

export async function nactiSmsVolajici(serviceId: string): Promise<SmsVolajici> {
  const { data, error } = await rpcSms("sms_volajici_nastaveni", { p_service_id: serviceId });
  if (error || !data) throw new Error(error?.message ?? "");
  return data as SmsVolajici;
}

export async function ulozSmsVolajici(serviceId: string, zapnuto: boolean): Promise<void> {
  const { error } = await rpcSms("sms_volajici_uloz", { p_service_id: serviceId, p_zapnuto: zapnuto });
  if (error) throw new Error(error.message);
}

/** Co se s telefonem děje, jednou větou (klíč pro tr). */
export function stavTelefonuVolajici(zapnuto: boolean, t: SmsVolajici["telefony"][number]): { text: string; druh: "ok" | "pozor" | "klid" } {
  if (!t.ozval_at) return { text: zapnuto ? "Telefon se zatím neozval. Otevřete v něm aplikaci Jobi SMS, případně ji aktualizujte." : "V telefonu nejsou uložená žádná čísla.", druh: zapnuto ? "pozor" : "klid" };
  if (!zapnuto) return t.pocet > 0
    ? { text: "Telefon čísla ještě nesmazal. Otevřete v něm aplikaci Jobi SMS.", druh: "pozor" }
    : { text: "V telefonu nejsou uložená žádná čísla.", druh: "klid" };
  if (t.povoleno === false) return { text: "V iPhonu zbývá povolit zobrazování jmen. Postup je v aplikaci Jobi SMS na obrazovce Stav → Jména u hovorů.", druh: "pozor" };
  if (t.povoleno === null) return { text: "Zjišťuje se, jestli je v iPhonu zobrazování jmen povolené.", druh: "klid" };
  return { text: "Jména se u hovorů zobrazují. Čísel v telefonu: {n}", druh: "ok" };
}
