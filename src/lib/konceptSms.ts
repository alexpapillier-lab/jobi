/**
 * Rozepsaná SMS, která se ještě neodeslala.
 *
 * Pole zprávy zaniká se zavřením zakázky i s přepnutím konverzace a text s ním
 * mizel. Koncept se drží zvlášť pro zákazníka a zakázku, takže se nikdy
 * neukáže u jiného. Žije jen v této kartě prohlížeče (sessionStorage), přežije
 * obnovení stránky a po dni nebo odhlášení se zahodí.
 */
const KLIC = "jobi_koncepty_sms_v1";
const PLATNOST_MS = 24 * 3_600_000;
const NEJVIC = 30;

type Zaznam = { text: string; kdy: number };

function precti(): Record<string, Zaznam> {
  try {
    const v = JSON.parse(sessionStorage.getItem(KLIC) ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, Zaznam>) : {};
  } catch {
    return {};
  }
}

/** Bez servisu nebo telefonu se nic neukládá – nevědělo by se, komu text patří. */
export function klicKonceptuSms(serviceId: string, telefon: string, ticketId: string | null | undefined): string | null {
  return serviceId && telefon ? `${serviceId}|${telefon}|${ticketId ?? ""}` : null;
}

export function nactiKonceptSms(klic: string | null, ted: number = Date.now()): string {
  if (!klic) return "";
  const z = precti()[klic];
  return z && typeof z.text === "string" && ted - z.kdy < PLATNOST_MS ? z.text : "";
}

export function ulozKonceptSms(klic: string | null, text: string, ted: number = Date.now()): void {
  if (!klic) return;
  try {
    const vse = precti();
    if (text.trim()) vse[klic] = { text, kdy: ted };
    else delete vse[klic];
    const platne = Object.entries(vse)
      .filter(([, z]) => ted - z.kdy < PLATNOST_MS)
      .sort((a, b) => b[1].kdy - a[1].kdy)
      .slice(0, NEJVIC);
    if (platne.length === 0) sessionStorage.removeItem(KLIC);
    else sessionStorage.setItem(KLIC, JSON.stringify(Object.fromEntries(platne)));
  } catch {
    // Plné nebo zakázané úložiště: psát jde dál, jen se koncept neuchová.
  }
}

export function zahodKonceptySms(): void {
  try { sessionStorage.removeItem(KLIC); } catch { /* není co mazat */ }
}
