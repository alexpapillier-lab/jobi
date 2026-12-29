import { rpcSms, type StavBrany } from "./smsIphone";
import { klicOdeslani, odeslaniPotvrzeno } from "./idempotence";
import { trText, type TextKPrekladu } from "../i18n/preklad";
import { zpravaPojistky } from "../../supabase/functions/_shared/sms";

/** Zkušební SMS v průvodci zapojením iPhonu (migrace 20270304150000). */
export type Zkouska = {
  telefon: string;
  status: string | null;
  chyba_kod: string | null;
  kdy: string;
  /** Kolik vteřin je od odeslání (počítá server). */
  stari_s: number;
  /** Telefon si zprávu převzal. */
  vyzvednuto: boolean;
  odpoved: boolean;
};

export async function nactiZkousku(serviceId: string, branchId: string | null): Promise<Zkouska | null> {
  const { data, error } = await rpcSms("sms_brana_zkouska_stav", { p_service_id: serviceId, p_branch_id: branchId });
  if (error) throw new Error(error.message);
  return (data as Zkouska | null) ?? null;
}

/** Opakované kliknutí po ztracené odpovědi nese stejný klíč, takže druhá SMS neodejde. */
export async function posliZkousku(serviceId: string, branchId: string | null, telefon: string, souhlas: boolean): Promise<void> {
  const otisk = `zkouska|${serviceId}|${branchId ?? ""}|${telefon.replace(/\D/g, "")}`;
  const { data, error } = await rpcSms("sms_brana_zkouska", { p_service_id: serviceId, p_branch_id: branchId, p_telefon: telefon, p_souhlas: souhlas, p_klic: klicOdeslani(otisk) });
  if (error) throw new Error(error.message);
  const d = data as { vysledek?: string; duvod?: string } | null;
  if (d?.vysledek === "pojistka") throw new Error(zpravaPojistky(d.duvod ?? ""));
  odeslaniPotvrzeno(otisk);
}

/** ceka = ve frontě, posila = telefon ji převzal, odeslano = čeká se na odpověď. */
export type FazeZkousky = "ceka" | "posila" | "odeslano" | "odpoved" | "chyba";

export function fazeZkousky(z: Zkouska): FazeZkousky {
  if (z.odpoved) return "odpoved";
  if (z.status === "failed" || z.status === "undelivered" || z.status === "canceled") return "chyba";
  if (z.status === "accepted" || !z.status) return z.vyzvednuto ? "posila" : "ceka";
  return "odeslano";
}

/** Jak často se ptát dál; null = už není na co čekat. */
export function dalsiDotazMs(z: Zkouska | null): number | null {
  if (!z) return null;
  const f = fazeZkousky(z);
  if (f === "odpoved" || f === "chyba" || z.stari_s > 86_400) return null;
  return z.stari_s < 600 ? 3000 : 20_000;
}

/** Co má obsluha zkontrolovat, když zkouška vázne nebo selhala. Prázdné = zatím stačí počkat. */
export function coZkontrolovat(z: Zkouska, telefon: Pick<StavBrany, "online" | "pripraveno">): TextKPrekladu[] {
  const spi = [
    trText("Otevřete v iPhonu aplikaci Jobi SMS a nechte ji puštěnou."),
    trText("Zkontrolujte, že je iPhone připojený k internetu (Wi-Fi nebo mobilní data)."),
  ];
  const nemuze = [
    trText("Zkontrolujte, že má iPhone signál a není v režimu Letadlo."),
    trText("Zkontrolujte, že je SIM karta aktivní. Když jsou v telefonu dvě, vyberte v aplikaci Jobi SMS tu správnou."),
    trText("Zkontrolujte, že je Jobi SMS výchozí aplikace pro zprávy: v iPhonu Nastavení → Aplikace → Výchozí aplikace → Zprávy."),
  ];
  const f = fazeZkousky(z);
  if (f === "ceka") {
    if (!telefon.online) return spi;
    if (!telefon.pripraveno) return nemuze;
    return z.stari_s > 60 ? [...spi, trText("Podívejte se v aplikaci na záložku Stav: má tam svítit Připraveno. Když ne, je tam napsané, co chybí.")] : [];
  }
  if (f === "posila") return z.stari_s > 120 ? [trText("Podívejte se v aplikaci Jobi SMS do záložky Zprávy, jestli je u zkušební zprávy napsáno Odesláno."), ...spi] : [];
  if (f === "odeslano") {
    return z.stari_s > 180 ? [
      trText("Nepřišla vám? Zkontrolujte číslo mobilu a že SIM karta v iPhonu smí posílat SMS (tarif, kredit)."),
      trText("Odpověděli jste a nic? Vypněte v iPhonu iMessage: Nastavení → Aplikace → Zprávy. Jinak odpovědi z jiných iPhonů končí v aplikaci Zprávy."),
      trText("Odpověď musí přijít jako běžná SMS na číslo SIM karty v iPhonu."),
    ] : [];
  }
  if (f !== "chyba") return [];
  switch (z.chyba_kod) {
    case "iphone_offline": return spi;
    case "iphone_odmitnuto": return [...nemuze, trText("Zkontrolujte číslo mobilu a že SIM karta v iPhonu smí posílat SMS (tarif, kredit).")];
    case "iphone_nejiste": return [trText("Podívejte se na svůj mobil. Když SMS přišla, je odesílání v pořádku a telefon jen nestihl dát vědět."), ...spi];
    default: return [...spi, ...nemuze];
  }
}

// ── Kde průvodce skončil ───────────────────────────────────────────────────

export type KrokPruvodce = 1 | 2 | 3 | 4;
const klicKroku = (serviceId: string, branchId: string | null) => `jobi_iphone_pruvodce:${serviceId}:${branchId ?? "servis"}`;

/** Rozpracovaný krok; null = průvodce tu nikdo nezačal. Telefon s číslem čeká na spárování i z jiného počítače. */
export function nactiKrok(serviceId: string, branchId: string | null, maCislo: boolean): KrokPruvodce | null {
  let k = 0;
  try { k = Number(window.localStorage.getItem(klicKroku(serviceId, branchId))); } catch { /* bez úložiště se začíná znovu */ }
  if (k >= 1 && k <= 3) return k as KrokPruvodce;
  return maCislo ? 4 : k === 4 ? 3 : null;
}

export function ulozKrok(serviceId: string, branchId: string | null, krok: KrokPruvodce | null): void {
  try {
    if (krok) window.localStorage.setItem(klicKroku(serviceId, branchId), String(krok));
    else window.localStorage.removeItem(klicKroku(serviceId, branchId));
  } catch { /* bez úložiště jen neví, kde skončil */ }
}

/**
 * Platný párovací kód. Jen v paměti: přežije zavření Nastavení, ale nikam se
 * neukládá (server má jen otisk). Po obnovení stránky se vytvoří nový.
 */
const kody = new Map<string, { kod: string; do: number }>();
/** O chvíli méně než 15 minut na serveru, ať telefon nenačte právě propadlý kód. */
const PLATNOST_KODU_MS = 14.5 * 60_000;

export function ulozKod(serviceId: string, branchId: string | null, kod: string | null, ted = Date.now()): void {
  const k = klicKroku(serviceId, branchId);
  if (kod) kody.set(k, { kod, do: ted + PLATNOST_KODU_MS });
  else kody.delete(k);
}
export function platnyKod(serviceId: string, branchId: string | null, ted = Date.now()): { kod: string; do: number } | null {
  const z = kody.get(klicKroku(serviceId, branchId));
  return z && z.do > ted ? z : null;
}
