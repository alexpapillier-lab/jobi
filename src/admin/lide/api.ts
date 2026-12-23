/**
 * Lidé v Jobi adminu – čtení a zápisy. Všechno jde přes RPC admin_* (jen vlastník,
 * rozhoduje databáze) a edge funkci admin-lide (pozvání = zápis + e-mail).
 * Kód pozvánky se do prohlížeče vlastníka nikdy nevrací – odejde jen e-mailem.
 */
import { supabase } from "../../lib/supabaseClient";
import { edge } from "../servis/api";
import { jeDemo } from "../demoRezim";
import { normalizujPravomoci, type Pravomoc, type Sablona } from "./pravomoci";

export type StavCloveka = "pozvan" | "vyprsela" | "aktivni" | "odebran";
export type Clovek = {
  id: string; email: string; jmeno: string | null; pravomoci: Pravomoc[]; sablona: Sablona; stav: StavCloveka;
  pozvanoAt: string; pozvankaDo: string | null; emailStav: string | null; emailOdeslanAt: string | null;
  prijatoAt: string | null; odebranoAt: string | null; naposledyAt: string | null;
};
export type Zaznam = { id: number; at: string; kdoEmail: string | null; entita: string; akce: string; serviceId: string | null; puvodni: Record<string, unknown> | null; nove: Record<string, unknown> | null; duvod: string | null };
export type VysledekPozvani = { email: string; odeslano: boolean; duvod: string | null };

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- RPC a tabulky mimo generované typy
const sb = () => { if (!supabase) throw new Error("Chybí konfigurace Supabase."); return supabase as any; };
const CHYBI = (e: { code?: string; message?: string }) => e.code === "PGRST202" || e.code === "42P01" || /could not find the function/i.test(e.message ?? "");

/** Server akci odmítl (kód říká proč: 42501, neplatna, overeni_spatne, overeni_chybi, overeni_vycerpano, uz_ma). */
export class OdmitnutoError extends Error {
  kod: string; zbyva: number | null;
  constructor(kod: string, zprava: string, zbyva?: unknown) { super(zprava); this.kod = kod; this.zbyva = typeof zbyva === "number" ? zbyva : null; }
}

/** Server ještě nemá migraci s lidmi a pravomocemi. */
export class NenasazenoError extends Error { constructor() { super("Na serveru ještě není nasazená část s lidmi a pravomocemi."); } }

async function rpc<T>(nazev: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await sb().rpc(nazev, args);
  if (error) { if (CHYBI(error)) throw new NenasazenoError(); throw new Error(error.message); }
  // Odmítnutí bez výjimky ({"ok": false}) – server tak stihne pokus zapsat do záznamu.
  if (data && typeof data === "object" && !Array.isArray(data) && (data as { ok?: unknown }).ok === false) {
    throw new OdmitnutoError(String((data as { kod?: unknown }).kod ?? ""), String((data as { chyba?: unknown }).chyba ?? "Server akci odmítl."), (data as { zbyva?: unknown }).zbyva);
  }
  return data as T;
}

function clovekZRadku(r: Record<string, unknown>): Clovek {
  const t = (k: string) => (typeof r[k] === "string" && r[k] ? (r[k] as string) : null);
  return {
    id: String(r.id), email: String(r.email ?? ""), jmeno: t("jmeno"),
    pravomoci: normalizujPravomoci(Array.isArray(r.pravomoci) ? (r.pravomoci as string[]) : []),
    sablona: (["obchodnik", "podpora"].includes(String(r.sablona)) ? r.sablona : "vlastni") as Sablona,
    stav: (["pozvan", "vyprsela", "aktivni", "odebran"].includes(String(r.stav)) ? r.stav : "odebran") as StavCloveka,
    pozvanoAt: String(r.pozvanoAt ?? ""), pozvankaDo: t("pozvankaDo"), emailStav: t("emailStav"), emailOdeslanAt: t("emailOdeslanAt"),
    prijatoAt: t("prijatoAt"), odebranoAt: t("odebranoAt"), naposledyAt: t("naposledyAt"),
  };
}

// ── Ukázkový režim: paměť v prohlížeči, nic neodchází ───────────────────────
const pred = (dni: number) => new Date(Date.now() - dni * 86_400_000).toISOString();
let demoLide: Clovek[] = [
  { id: "d1", email: "obchod@ukazka.test", jmeno: "Ukázkový obchodník", pravomoci: ["servisy", "kontakty", "obchod"], sablona: "obchodnik", stav: "aktivni", pozvanoAt: pred(20), pozvankaDo: null, emailStav: "odeslano", emailOdeslanAt: pred(20), prijatoAt: pred(19), odebranoAt: null, naposledyAt: pred(0.1) },
  { id: "d2", email: "podpora@ukazka.test", jmeno: null, pravomoci: ["servisy", "kontakty"], sablona: "podpora", stav: "pozvan", pozvanoAt: pred(2), pozvankaDo: new Date(Date.now() + 5 * 86_400_000).toISOString(), emailStav: "odeslano", emailOdeslanAt: pred(2), prijatoAt: null, odebranoAt: null, naposledyAt: null },
  { id: "d3", email: "byvaly@ukazka.test", jmeno: "Bývalý kolega", pravomoci: ["servisy"], sablona: "vlastni", stav: "odebran", pozvanoAt: pred(90), pozvankaDo: null, emailStav: "odeslano", emailOdeslanAt: pred(90), prijatoAt: pred(89), odebranoAt: pred(30), naposledyAt: pred(31) },
];
let demoZaznam: Zaznam[] = [
  { id: 5, at: pred(0.1), kdoEmail: "obchod@ukazka.test", entita: "admin_akce", akce: "kontakty_zobrazeni", serviceId: null, puvodni: null, nove: null, duvod: null },
  { id: 4, at: pred(2), kdoEmail: "vlastnik@ukazka.test", entita: "admin_clovek", akce: "pozvani", serviceId: null, puvodni: null, nove: { email: "podpora@ukazka.test", pravomoci: ["servisy", "kontakty"] }, duvod: null },
  { id: 3, at: pred(19), kdoEmail: "obchod@ukazka.test", entita: "admin_clovek", akce: "prijeti", serviceId: null, puvodni: null, nove: { email: "obchod@ukazka.test" }, duvod: null },
  { id: 2, at: pred(20), kdoEmail: "vlastnik@ukazka.test", entita: "admin_clovek", akce: "pozvani", serviceId: null, puvodni: null, nove: { email: "obchod@ukazka.test", pravomoci: ["servisy", "kontakty", "obchod"] }, duvod: null },
  { id: 1, at: pred(30), kdoEmail: "vlastnik@ukazka.test", entita: "admin_clovek", akce: "odebrani", serviceId: null, puvodni: null, nove: { email: "byvaly@ukazka.test" }, duvod: "Ukončená spolupráce" },
];
const demoZapis = (akce: string, nove: Record<string, unknown>, duvod: string | null = null) => {
  demoZaznam = [{ id: demoZaznam.length + 1, at: new Date().toISOString(), kdoEmail: "vlastnik@ukazka.test", entita: "admin_clovek", akce, serviceId: null, puvodni: null, nove, duvod }, ...demoZaznam];
};

// ── Čtení ───────────────────────────────────────────────────────────────────
export async function nactiLidi(): Promise<Clovek[]> {
  if (jeDemo()) return demoLide;
  const d = await rpc<{ lide?: unknown }>("admin_lide_seznam");
  return (Array.isArray(d?.lide) ? d.lide : []).map((r) => clovekZRadku(r as Record<string, unknown>));
}

export async function nactiZaznam(limit = 100): Promise<Zaznam[]> {
  if (jeDemo()) return demoZaznam;
  const { data, error } = await sb().from("owner_audit").select("id, at, kdo_email, entita, akce, service_id, puvodni, nove, duvod")
    .in("entita", ["admin_clovek", "admin_akce", "admin_pokus", "oznameni"]).order("id", { ascending: false }).limit(limit);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: Number(r.id), at: String(r.at), kdoEmail: (r.kdo_email as string | null) ?? null, entita: String(r.entita), akce: String(r.akce),
    serviceId: (r.service_id as string | null) ?? null, puvodni: (r.puvodni as Record<string, unknown> | null) ?? null, nove: (r.nove as Record<string, unknown> | null) ?? null, duvod: (r.duvod as string | null) ?? null,
  }));
}

// ── Zápisy (jen vlastník; odmítnutí serveru se ukáže jako chyba) ─────────────
type OdpovedPozvani = { email?: string; email_sent?: boolean; email_error?: string | null };

export async function pozviCloveka(u: { email: string; jmeno: string; pravomoci: readonly Pravomoc[]; sablona: Sablona }): Promise<VysledekPozvani> {
  if (jeDemo()) {
    const email = u.email.trim().toLowerCase();
    if (demoLide.some((l) => l.email === email && l.stav !== "odebran")) throw new Error("Tenhle e-mail už v adminu je nebo má platnou pozvánku.");
    demoLide = [{ id: `d${Date.now()}`, email, jmeno: u.jmeno.trim() || null, pravomoci: normalizujPravomoci(u.pravomoci), sablona: u.sablona, stav: "pozvan", pozvanoAt: new Date().toISOString(), pozvankaDo: new Date(Date.now() + 7 * 86_400_000).toISOString(), emailStav: "odeslano", emailOdeslanAt: new Date().toISOString(), prijatoAt: null, odebranoAt: null, naposledyAt: null }, ...demoLide];
    demoZapis("pozvani", { email, pravomoci: normalizujPravomoci(u.pravomoci) });
    return { email, odeslano: true, duvod: null };
  }
  const o = await edge<OdpovedPozvani>("admin-lide", { action: "pozvat", email: u.email.trim(), jmeno: u.jmeno.trim() || null, pravomoci: u.pravomoci, sablona: u.sablona });
  return { email: o.email ?? u.email.trim().toLowerCase(), odeslano: o.email_sent === true, duvod: o.email_error ?? null };
}

export async function pozviZnovu(c: Clovek): Promise<VysledekPozvani> {
  if (jeDemo()) {
    demoLide = demoLide.map((l) => (l.id === c.id ? { ...l, stav: "pozvan", pozvankaDo: new Date(Date.now() + 7 * 86_400_000).toISOString(), emailOdeslanAt: new Date().toISOString() } : l));
    demoZapis("pozvani_znovu", { email: c.email });
    return { email: c.email, odeslano: true, duvod: null };
  }
  const o = await edge<OdpovedPozvani>("admin-lide", { action: "znovu", id: c.id });
  return { email: o.email ?? c.email, odeslano: o.email_sent === true, duvod: o.email_error ?? null };
}

export async function nastavCloveka(c: Clovek, pravomoci: readonly Pravomoc[], jmeno: string, sablona: Sablona): Promise<void> {
  if (jeDemo()) {
    demoLide = demoLide.map((l) => (l.id === c.id ? { ...l, pravomoci: normalizujPravomoci(pravomoci), jmeno: jmeno.trim() || null, sablona } : l));
    if (normalizujPravomoci(pravomoci).join() !== c.pravomoci.join()) demoZapis("pravomoci", { email: c.email, pravomoci: normalizujPravomoci(pravomoci) });
    return;
  }
  await rpc("admin_clovek_nastav", { p_id: c.id, p_pravomoci: pravomoci, p_jmeno: jmeno.trim() || null, p_sablona: sablona });
}

export async function odeberCloveka(c: Clovek, duvod: string): Promise<void> {
  if (jeDemo()) {
    demoLide = demoLide.map((l) => (l.id === c.id ? { ...l, stav: "odebran", odebranoAt: new Date().toISOString(), pozvankaDo: null } : l));
    demoZapis("odebrani", { email: c.email }, duvod.trim() || null);
    return;
  }
  await rpc("admin_clovek_odeber", { p_id: c.id, p_duvod: duvod.trim() || null });
}

/**
 * Přijetí pozvánky, krok 1: server pošle na POZVANÝ e-mail šestimístný ověřovací kód.
 * Do prohlížeče se kód nevrací – přijetí tak dokončí jen ten, kdo do schránky vidí.
 */
export async function posliOvereni(kod: string): Promise<{ platiMinut: number }> {
  if (jeDemo()) return { platiMinut: 15 };
  const o = await edge<{ plati_minut?: number }>("admin-lide", { action: "overeni", kod });
  return { platiMinut: typeof o.plati_minut === "number" ? o.plati_minut : 15 };
}

/** Přijetí pozvánky, krok 2: kód z odkazu + ověřovací kód ze schránky. Odmítnutí = OdmitnutoError. */
export async function prijmiPozvanku(kod: string, overeni: string): Promise<void> {
  if (jeDemo()) return;
  await rpc("admin_pozvanka_prijmi", { p_kod: kod, p_overeni: overeni });
}
