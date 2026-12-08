/**
 * Dvoufázové ověření (MFA) přes ověřovací aplikaci – TOTP v Supabase Auth.
 *
 * TOTP je v Supabase zdarma na všech tarifech. SMS jako druhý faktor je
 * placený doplněk („Advanced MFA – Phone“), proto ho Jobi nenabízí.
 *
 * Jak to funguje:
 *  - Zapnutí (profil → Dvoufázové ověření): `enroll` vrátí QR a tajný klíč,
 *    člověk ho naskenuje a opíše první kód (`challengeAndVerify`). Teprve
 *    ověřený faktor platí; nedokončené se při dalším zapnutí uklidí.
 *  - Přihlášení: heslo (nebo Apple) dá relaci úrovně aal1. Když má účet
 *    ověřený faktor, Supabase hlásí `nextLevel = aal2` a aplikace místo
 *    obsahu ukáže výzvu ke kódu (`MfaBrana`). Po kódu je relace aal2.
 *  - Obnova: kdo ztratí telefon, použije záložní zařízení (druhý faktor,
 *    aplikace dovolí dva). Kdo nemá ani to, ozve se podpoře – postup je
 *    v docs/DVOUFAZOVE_OVERENI.md.
 *
 * Zatím je to dobrovolné a hlídá to aplikace. Server (RLS, edge funkce)
 * úroveň aal2 zatím nevyžaduje – návrh vynucení je v PR a v dokumentu výš.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

/** Kolik ověřovacích aplikací smí mít účet: hlavní a záložní. */
export const MAX_FAKTORU = 2;

export type Faktor = { id: string; nazev: string; vytvoreno: string | null };

export type UrovenOvereni = {
  /** Účet má ověřený faktor, ale relace ho ještě nepoužila – chce kód. */
  chceKod: boolean;
  /** Relace je ověřená druhým faktorem (aal2). */
  overeno: boolean;
};

type Klient = Pick<SupabaseClient, "auth">;

function text(e: unknown, vychozi: string): string {
  const zprava = (e as { message?: string } | null)?.message ?? "";
  if (/invalid totp code|invalid code|code.*(expired|invalid)/i.test(zprava)) return "Kód nesedí. Opište aktuální kód z aplikace (mění se každých 30 sekund).";
  if (/mfa.*(disabled|not enabled)|enroll.*disabled/i.test(zprava)) return "Dvoufázové ověření není v tomhle prostředí zapnuté.";
  if (/aal2/i.test(zprava)) return "Nejdřív se ověřte kódem z aplikace.";
  if (/rate limit|too many/i.test(zprava)) return "Příliš mnoho pokusů. Chvíli počkejte a zkuste to znovu.";
  return zprava || vychozi;
}

export function jePlatnyKod(kod: string): boolean {
  return /^\d{6}$/.test(kod.trim());
}

export async function nactiUroven(klient: Klient): Promise<UrovenOvereni> {
  const { data, error } = await klient.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error || !data) return { chceKod: false, overeno: false };
  return {
    chceKod: data.nextLevel === "aal2" && data.currentLevel !== "aal2",
    overeno: data.currentLevel === "aal2",
  };
}

/** Ověřené TOTP faktory účtu. */
export async function nactiFaktory(klient: Klient): Promise<Faktor[]> {
  const { data, error } = await klient.auth.mfa.listFactors();
  if (error) throw new Error(text(error, "Nepodařilo se načíst dvoufázové ověření."));
  return (data?.totp ?? [])
    .filter((f) => f.status === "verified")
    .map((f) => ({ id: f.id, nazev: f.friendly_name || "Ověřovací aplikace", vytvoreno: f.created_at ?? null }));
}

/** Nedokončená zapnutí (QR naskenovaný, kód neopsaný) – blokují nové s týmž názvem. */
async function uklidNedokoncene(klient: Klient): Promise<void> {
  const { data } = await klient.auth.mfa.listFactors();
  const vsechny = (data?.all ?? []) as Array<{ id: string; status: string; factor_type: string }>;
  for (const f of vsechny) {
    if (f.factor_type === "totp" && f.status !== "verified") await klient.auth.mfa.unenroll({ factorId: f.id });
  }
}

export type NoveZapnuti = { factorId: string; qr: string; tajemstvi: string; uri: string };

/**
 * Začne zapínat ověřovací aplikaci. Vrátí QR (SVG jako data: URL) a klíč
 * pro ruční opsání. Platit začne až po `dokonciZapnuti`.
 */
export async function zacniZapnuti(klient: Klient, nazev: string): Promise<NoveZapnuti> {
  await uklidNedokoncene(klient);
  // Název faktoru musí být v účtu jedinečný; přidáme čas, ať druhé zařízení se stejným názvem projde.
  const friendlyName = `${nazev.trim() || "Ověřovací aplikace"} · ${new Date().toISOString().slice(0, 16).replace("T", " ")}`;
  const { data, error } = await klient.auth.mfa.enroll({ factorType: "totp", friendlyName, issuer: "Jobi" });
  if (error || !data) throw new Error(text(error, "Dvoufázové ověření se nepodařilo zapnout."));
  return { factorId: data.id, qr: data.totp.qr_code, tajemstvi: data.totp.secret, uri: data.totp.uri };
}

export async function dokonciZapnuti(klient: Klient, factorId: string, kod: string): Promise<void> {
  const { error } = await klient.auth.mfa.challengeAndVerify({ factorId, code: kod.trim() });
  if (error) throw new Error(text(error, "Kód se nepodařilo ověřit."));
}

export async function zrusNedokoncene(klient: Klient, factorId: string): Promise<void> {
  await klient.auth.mfa.unenroll({ factorId }).catch(() => undefined);
}

/** Vypne jednu ověřovací aplikaci. Supabase to dovolí jen relaci aal2. */
export async function vypniFaktor(klient: Klient, factorId: string): Promise<void> {
  const { error } = await klient.auth.mfa.unenroll({ factorId });
  if (error) throw new Error(text(error, "Ověřovací aplikaci se nepodařilo odebrat."));
  // Po odebrání posledního faktoru má relace zůstat platná – obnovíme ji, ať nese aktuální úroveň.
  await klient.auth.refreshSession().catch(() => undefined);
}

/**
 * Ověří přihlášení kódem. Zkusí postupně všechny ověřené aplikace účtu
 * (hlavní i záložní) – člověk nemusí vybírat, kterou má zrovna po ruce.
 */
export async function overPrihlaseniKodem(klient: Klient, kod: string): Promise<void> {
  if (!jePlatnyKod(kod)) throw new Error("Kód má šest číslic.");
  const faktory = await nactiFaktory(klient);
  if (faktory.length === 0) throw new Error("Účet nemá zapnuté dvoufázové ověření.");
  let posledni: unknown = null;
  for (const f of faktory) {
    const { error } = await klient.auth.mfa.challengeAndVerify({ factorId: f.id, code: kod.trim() });
    if (!error) return;
    posledni = error;
  }
  throw new Error(text(posledni, "Kód se nepodařilo ověřit."));
}
