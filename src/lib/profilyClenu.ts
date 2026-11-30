import { supabase } from "./supabaseClient";

/**
 * Přezdívky a fotky kolegů z servisu.
 *
 * Tabulku `profiles` člen přímo nepřečte: její politika se ptá na společný
 * servis přes `service_memberships`, ale člen tam podle RLS vidí jen vlastní
 * řádek – kolegu tedy nenajde a vrátí se jen on sám. Historie zakázky pak
 * ukazovala „Kolega bez přezdívky“ u všech kromě přihlášeného (správce
 * vidí všechny členství, proto u něj to fungovalo). Proto se jména berou
 * přes funkci `clenove_servisu` (security definer; majitele aplikace
 * ostatním nevrací), `profiles` zůstává jen jako záloha pro vlastní profil.
 */
export type ProfilClena = { nickname: string | null; avatarUrl: string | null };

export async function nactiProfilyClenu(serviceId: string | null | undefined, userIds: string[]): Promise<Record<string, ProfilClena>> {
  const out: Record<string, ProfilClena> = {};
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!supabase || ids.length === 0) return out;
  if (serviceId) {
    const { data, error } = await (supabase as any).rpc("clenove_servisu", { p_service_id: serviceId });
    if (!error && Array.isArray(data)) {
      for (const r of data as Array<Record<string, unknown>>) {
        const id = String(r.user_id);
        if (!ids.includes(id)) continue;
        out[id] = {
          nickname: typeof r.nickname === "string" && r.nickname.trim() ? r.nickname : null,
          avatarUrl: typeof r.avatar_url === "string" && r.avatar_url ? r.avatar_url : null,
        };
      }
    }
  }
  // Kdo v seznamu členů není (vlastní profil při výpadku funkce, bývalý člen), zkusí se profil přímo.
  const chybi = ids.filter((id) => !(id in out));
  if (chybi.length > 0) {
    const { data } = await (supabase as any).from("profiles").select("id, nickname, avatar_url").in("id", chybi);
    for (const p of (data ?? []) as Array<{ id: string; nickname: string | null; avatar_url: string | null }>) {
      out[p.id] = { nickname: p.nickname || null, avatarUrl: p.avatar_url || null };
    }
  }
  return out;
}

/** Jen přezdívky (id → přezdívka), bez prázdných. */
export async function nactiPrezdivkyClenu(serviceId: string | null | undefined, userIds: string[]): Promise<Record<string, string>> {
  const profily = await nactiProfilyClenu(serviceId, userIds);
  const out: Record<string, string> = {};
  for (const [id, p] of Object.entries(profily)) if (p.nickname) out[id] = p.nickname;
  return out;
}
