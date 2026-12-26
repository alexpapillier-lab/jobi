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
 *  - Přihlášení: heslo (nebo Google / Apple) dá relaci úrovně aal1. Když má účet
 *    ověřený faktor, Supabase hlásí `nextLevel = aal2` a aplikace místo
 *    obsahu ukáže výzvu ke kódu (`MfaBrana`). Po kódu je relace aal2.
 *  - Obnova: kdo ztratí telefon, použije záložní zařízení (druhý faktor,
 *    aplikace dovolí dva). Kdo nemá ani to, ozve se podpoře – postup je
 *    v docs/DVOUFAZOVE_OVERENI.md.
 *
 * Zapnutí je dobrovolné. Kdo ho zapne, toho hlídá i server: s ověřeným
 * faktorem a relací aal1 databáze (public._mfa_splneno, PostgREST
 * db_pre_request) i edge funkce (_shared/pristup.ts: mfaChybi) odpoví 403.
 */
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { tr } from "../i18n/preklad";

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
  if (/invalid totp code|invalid code|code.*(expired|invalid)/i.test(zprava)) return tr("Kód nesedí. Opište aktuální kód z aplikace (mění se každých 30 sekund).");
  if (/mfa.*(disabled|not enabled)|enroll.*disabled/i.test(zprava)) return tr("Dvoufázové ověření není v tomhle prostředí zapnuté.");
  if (/aal2/i.test(zprava)) return tr("Nejdřív se ověřte kódem z aplikace.");
  if (/rate limit|too many/i.test(zprava)) return tr("Příliš mnoho pokusů. Chvíli počkejte a zkuste to znovu.");
  return zprava || vychozi;
}

export function jePlatnyKod(kod: string): boolean {
  return /^\d{6}$/.test(kod.trim());
}

/** `aal` z access tokenu (jen přečtení, podpis ověřuje server). */
function aalZTokenu(token: string): string | null {
  try {
    const cast = token.split(".")[1];
    if (!cast) return null;
    const b64 = cast.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(cast.length / 4) * 4, "=");
    const json = JSON.parse(decodeURIComponent(escape(atob(b64)))) as { aal?: unknown };
    return typeof json.aal === "string" ? json.aal : null;
  } catch {
    return null;
  }
}

/**
 * Úroveň ověření relace – synchronně, bez sítě. Stejná pravidla jako
 * `auth.mfa.getAuthenticatorAssuranceLevel()` v supabase-js: aktuální úroveň
 * je `aal` z JWT, další úroveň je aal2, když má uživatel ověřený faktor.
 */
export function urovenZRelace(session: Pick<Session, "access_token" | "user">): UrovenOvereni {
  const aktualni = aalZTokenu(session.access_token) ?? "aal1";
  const maFaktor = (session.user?.factors ?? []).some((f) => f.status === "verified");
  return { chceKod: maFaktor && aktualni !== "aal2", overeno: aktualni === "aal2" };
}

/** Ověřené TOTP faktory účtu. */
export async function nactiFaktory(klient: Klient): Promise<Faktor[]> {
  const { data, error } = await klient.auth.mfa.listFactors();
  if (error) throw new Error(text(error, tr("Nepodařilo se načíst dvoufázové ověření.")));
  return (data?.totp ?? [])
    .filter((f) => f.status === "verified")
    .map((f) => ({ id: f.id, nazev: f.friendly_name || tr("Ověřovací aplikace"), vytvoreno: f.created_at ?? null }));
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
  const friendlyName = `${nazev.trim() || tr("Ověřovací aplikace")} · ${new Date().toISOString().slice(0, 16).replace("T", " ")}`;
  const { data, error } = await klient.auth.mfa.enroll({ factorType: "totp", friendlyName, issuer: "Jobi" });
  if (error || !data) throw new Error(text(error, tr("Dvoufázové ověření se nepodařilo zapnout.")));
  return { factorId: data.id, qr: data.totp.qr_code, tajemstvi: data.totp.secret, uri: data.totp.uri };
}

export async function dokonciZapnuti(klient: Klient, factorId: string, kod: string): Promise<void> {
  const { error } = await klient.auth.mfa.challengeAndVerify({ factorId, code: kod.trim() });
  if (error) throw new Error(text(error, tr("Kód se nepodařilo ověřit.")));
}

export async function zrusNedokoncene(klient: Klient, factorId: string): Promise<void> {
  try {
    // Pojistka: ověřenou (zapnutou) aplikaci úklid nikdy nesmaže – to umí jen vypniFaktor.
    const { data, error } = await klient.auth.mfa.listFactors();
    if (error) return;
    const faktor = (data?.all ?? []).find((f) => f.id === factorId);
    if (!faktor || faktor.status === "verified") return;
    await klient.auth.mfa.unenroll({ factorId });
  } catch {
    /* úklid je nepovinný */
  }
}

/** Vypne jednu ověřovací aplikaci. Supabase to dovolí jen relaci aal2. */
export async function vypniFaktor(klient: Klient, factorId: string): Promise<void> {
  const { error } = await klient.auth.mfa.unenroll({ factorId });
  if (error) throw new Error(text(error, tr("Ověřovací aplikaci se nepodařilo odebrat.")));
  // Po odebrání posledního faktoru má relace zůstat platná – obnovíme ji, ať nese aktuální úroveň.
  await klient.auth.refreshSession().catch(() => undefined);
}

/**
 * Ověří přihlášení kódem. Zkusí postupně všechny ověřené aplikace účtu
 * (hlavní i záložní) – člověk nemusí vybírat, kterou má zrovna po ruce.
 */
export async function overPrihlaseniKodem(klient: Klient, kod: string): Promise<void> {
  if (!jePlatnyKod(kod)) throw new Error(tr("Kód má šest číslic."));
  const faktory = await nactiFaktory(klient);
  if (faktory.length === 0) throw new Error(tr("Účet nemá zapnuté dvoufázové ověření."));
  let posledni: unknown = null;
  for (const f of faktory) {
    const { error } = await klient.auth.mfa.challengeAndVerify({ factorId: f.id, code: kod.trim() });
    if (!error) return;
    posledni = error;
  }
  throw new Error(text(posledni, tr("Kód se nepodařilo ověřit.")));
}
