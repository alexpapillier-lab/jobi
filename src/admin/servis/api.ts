/**
 * Serverové cesty profilu a správy servisu. VÝHRADNĚ existující cesty
 * starého Owneru (žádná nová zápisová logika):
 *   - nároky:        edge entitlements-manage (list / grant / revoke)
 *   - předplatné:    tabulka platby_nastaveni (RLS jen root) – trigger platby_ceny_snimek
 *                    uloží historii ceny; režim přes RPC jobi_servis_fakturace_nastav
 *   - tým:           edge team-list, team-update-role, team-remove-member,
 *                    team-set-capabilities, invite_create, invite-delete, invite-get-token
 *   - životní cyklus: edge service-manage (rename / deactivate / activate / export / hardDelete),
 *                    založení servisu edge invite_create (mode „stock“)
 *   - DPD:           RPC preprava_dpd_nastav přes src/lib/prepravaDpd.ts
 *   - PPL:           RPC preprava_ppl_nastav přes src/lib/prepravaPpl.ts
 *   - čtení profilu: RPC owner_servis_profil (jen čtení, bez tajemství)
 * Každá z nich sama ověřuje majitele Jobi (ROOT_OWNER_ID / je_root_owner).
 *
 * Audit: Owner Audit Trail (owner_audit) dodá proud A. Místo, kde se má
 * volat, je `zapisAudit` – zapisuje do Owner Audit Trail přes `owner_audit_zapis`.
 * Tajemství (klíč DPD, tokeny pozvánek) se do auditu ani logu nikdy nepředávají.
 */
import { supabase, supabaseAnonKey, supabaseFetch, supabaseUrl } from "../../lib/supabaseClient";
import type { NarokRadek, Predplatne, ProfilServisu, RezimServisu } from "./model";
import { prevedPredplatne } from "./model";

async function token(): Promise<string> {
  if (!supabase) throw new Error("Chybí konfigurace Supabase.");
  // refreshSession: getSession() umí vrátit prošlý token (stejně jako původní panely).
  const { data } = await supabase.auth.refreshSession();
  const t = data?.session?.access_token ?? (await supabase.auth.getSession()).data?.session?.access_token;
  if (!t) throw new Error("Nejste přihlášeni.");
  return t;
}

/** Volání edge funkce; vrací tělo, chybu hlásí textem ze serveru. */
export async function edge<T = Record<string, unknown>>(nazev: string, telo: Record<string, unknown>): Promise<T> {
  if (!supabaseUrl || !supabaseAnonKey) throw new Error("Chybí konfigurace Supabase.");
  const res = await supabaseFetch(`${supabaseUrl}/functions/v1/${nazev}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await token()}`, apikey: supabaseAnonKey },
    body: JSON.stringify(telo),
  });
  const raw = await res.text();
  let data: Record<string, unknown> = {};
  try { if (raw) data = JSON.parse(raw); } catch { /* tělo není JSON (HTML z gateway) */ }
  if (!res.ok || typeof data.error === "string") {
    throw new Error((data.error as string) || (data.detail as string) || (raw && raw.length < 200 ? raw : "") || `Chyba serveru (${res.status})`);
  }
  return data as T;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- RPC a tabulky mimo generované typy
const sb = () => supabase as any;

async function rpc<T>(nazev: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error("Chybí konfigurace Supabase.");
  const { data, error } = await sb().rpc(nazev, args);
  if (error) throw new Error(error.message);
  return data as T;
}

// ── Čtení ───────────────────────────────────────────────────────────────

/** null = funkce na serveru ještě není (migrace nenasazená). */
export async function nactiProfil(serviceId: string): Promise<ProfilServisu | null> {
  if (!supabase) throw new Error("Chybí konfigurace Supabase.");
  const { data, error } = await sb().rpc("owner_servis_profil", { p_service_id: serviceId });
  if (error) {
    if (error.code === "PGRST202" || /could not find the function/i.test(error.message)) return null;
    throw new Error(error.message);
  }
  return data as ProfilServisu;
}

export type NarokyServisu = { naroky: NarokRadek[]; clenu: number | null; pobocek: number | null; ucetnictvi: string[] };

export async function nactiNaroky(serviceId: string): Promise<NarokyServisu> {
  const o = await edge<{ entitlements?: (NarokRadek & { service_id: string })[]; memberCounts?: Record<string, number>; branchCounts?: Record<string, number>; integrations?: Record<string, string[]> }>("entitlements-manage", { action: "list" });
  return {
    naroky: (o.entitlements ?? []).filter((n) => n.service_id === serviceId),
    clenu: o.memberCounts ? (o.memberCounts[serviceId] ?? 0) : null,
    pobocek: o.branchCounts ? (o.branchCounts[serviceId] ?? 0) : null,
    ucetnictvi: o.integrations?.[serviceId] ?? [],
  };
}

export async function nactiPredplatne(serviceId: string): Promise<{ predplatne: Predplatne | null; slevaRocniPct: number }> {
  const [vse, nastaveni] = await Promise.all([
    rpc<unknown[]>("jobi_faktury_servisy"),
    sb().from("jobi_fakturace").select("sleva_rocni_pct").maybeSingle().then((r: { data: { sleva_rocni_pct?: number } | null }) => r.data, () => null),
  ]);
  const radek = (Array.isArray(vse) ? vse : []).find((r) => (r as { serviceId?: string })?.serviceId === serviceId);
  return { predplatne: prevedPredplatne(radek), slevaRocniPct: Number(nastaveni?.sleva_rocni_pct ?? 15) || 15 };
}

// ── Zápisy ──────────────────────────────────────────────────────────────

/**
 * Owner Audit Trail z klienta (doplněk). Změny rolí, členství, API tokenů a nároků
 * zapisuje nezávisle na klientovi trigger do bezpecnostni_audit (migrace 20261229100000).
 */
export function zapisAudit(u: { serviceId: string; typ: string; pred?: unknown; po?: unknown; duvod?: string | null }): void {
  // Owner Audit Trail (migrace 20261221120000_owner_audit_spravy): jen root, tajemství se
  // odstraní na serveru. Fire-and-forget – chyba auditu (např. migrace ještě není na
  // serveru) nesmí zablokovat akci, která už proběhla.
  if (!supabase) return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- RPC mimo generované typy
  void (supabase as any).rpc("owner_audit_zapis", { p_service_id: u.serviceId, p_typ: u.typ, p_pred: u.pred ?? null, p_po: u.po ?? null, p_duvod: u.duvod ?? null })
    .then(
      (r: { error?: { message?: string } | null }) => { if (r?.error) console.error("[owner_audit] zápis auditu selhal:", r.error.message ?? r.error); },
      (e: unknown) => console.error("[owner_audit] zápis auditu selhal:", e),
    );
}

/** Prodlouží zkušební období (services.zkusebni_do) a přepočte nároky; audit zapisuje DB. */
export const prodlouzZkusebni = (serviceId: string, doIso: string, duvod?: string) =>
  rpc<string>("owner_zkusebni_prodlouzit", { p_service_id: serviceId, p_do: doIso, p_duvod: duvod ?? null });

export async function zmenNarok(telo: Record<string, unknown>): Promise<{ vLimitu?: boolean }> {
  return edge<{ vLimitu?: boolean }>("entitlements-manage", telo);
}

export async function ulozPredplatne(radek: Record<string, unknown>): Promise<void> {
  if (!supabase) throw new Error("Chybí konfigurace Supabase.");
  const { error } = await sb().from("platby_nastaveni").upsert({ ...radek, updated_at: new Date().toISOString() }, { onConflict: "service_id" });
  if (error) throw new Error(error.message);
}

export const nastavRezim = (serviceId: string, rezim: RezimServisu, automat: boolean) =>
  rpc<void>("jobi_servis_fakturace_nastav", { p_service_id: serviceId, p_rezim: rezim, p_automat: automat });

// Tým
export type TymOdpoved = {
  members: { user_id: string; role: string; email: string | null; created_at: string; capabilities: Record<string, boolean> | null }[];
  invites: { id: string; email: string; role: string; created_at: string; expires_at: string | null }[];
};
export const nactiTym = (serviceId: string) => edge<TymOdpoved>("team-list", { serviceId });
export const pozvat = (serviceId: string, email: string, role: string) =>
  edge<{ email_sent?: boolean; email_skipped_reason?: string; email_error?: string }>("invite_create", { mode: "current", serviceId, email: email.trim(), role });
export const smazPozvanku = (serviceId: string, inviteId: string) => edge("invite-delete", { serviceId, inviteId });
export const zmenRoli = (serviceId: string, userId: string, role: string) => edge("team-update-role", { serviceId, userId, role });
export const odeberClena = (serviceId: string, userId: string) => edge("team-remove-member", { serviceId, userId });
export const nastavOpravneni = (serviceId: string, userId: string, capabilities: Record<string, boolean>) =>
  edge("team-set-capabilities", { serviceId, userId, capabilities });
/** Kód pozvánky jde rovnou do schránky; nikde se neukazuje ani neloguje. */
export async function kodPozvanky(serviceId: string, inviteId: string): Promise<string> {
  const o = await edge<{ token?: string }>("invite-get-token", { serviceId, inviteId });
  if (!o.token) throw new Error("Kód pozvánky se nepodařilo získat.");
  return o.token;
}
export const povolenaOpravneni = () => rpc<string[]>("povolene_capability").catch(() => null);

// Životní cyklus
export const spravaServisu = <T = Record<string, unknown>>(action: "rename" | "deactivate" | "activate" | "export" | "hardDelete", serviceId: string, name?: string) =>
  edge<T>("service-manage", { action, serviceId, ...(name !== undefined ? { name } : {}) });

export async function zalozServis(nazev: string, email: string, role: "admin" | "owner" | "member"): Promise<{ service_id?: string; email_sent?: boolean; email_skipped_reason?: string; email_error?: string; inviteLink?: string }> {
  const telo: Record<string, unknown> = { mode: "stock", serviceName: nazev.trim() || "Nový servis" };
  if (email.trim()) { telo.email = email.trim(); telo.role = role; }
  return edge("invite_create", telo);
}
