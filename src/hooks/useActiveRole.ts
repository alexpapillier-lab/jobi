import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { useAuth } from "../auth/AuthProvider";

type Role = "owner" | "admin" | "member" | null;

type UseActiveRoleReturn = {
  role: Role;
  isOwner: boolean;
  isAdmin: boolean; // admin OR owner
  canManageTickets: boolean; // owner/admin OR member with can_manage_ticket_archive capability
  capabilities: Record<string, boolean>;
  /** Owner/admin vždy true, u membera podle capabilities */
  hasCapability: (key: string) => boolean;
  /**
   * Role pro aktuální servis už je načtená. Do té doby je `isAdmin` false
   * i u majitele – kdo podle toho přesměrovává (Nastavení), musí počkat,
   * jinak odkaz rovnou na Předplatné skončil na Údajích firmy.
   */
  loaded: boolean;
};

type Clenstvi = { role: Role; capabilities: Record<string, boolean> };
const BEZ_ROLE: Clenstvi = { role: null, capabilities: {} };
const OPAKOVAT_PO_MS = [3_000, 10_000, 30_000];

/**
 * Naposledy načtená role (`servis|uživatel`), jen v paměti. Hook běží na víc
 * stránkách; bez ní každá začínala bez oprávnění a položky jen pro správce
 * doskočily až po odpovědi. `loaded` na paměti nestojí.
 */
const naposledy = new Map<string, Clenstvi>();

export function useActiveRole(activeServiceId: string | null): UseActiveRoleReturn {
  const { session } = useAuth();
  const [znama] = useState(() => naposledy.get(`${activeServiceId}|${session?.user?.id}`) ?? BEZ_ROLE);
  const [role, setRole] = useState<Role>(znama.role);
  const [capabilities, setCapabilities] = useState<Record<string, boolean>>(znama.capabilities);
  /** Pro který servis a uživatele je role načtená (`servis|uživatel`). */
  const [nactenoPro, setNactenoPro] = useState<string | null>(null);
  const klic = activeServiceId && session?.user?.id ? `${activeServiceId}|${session.user.id}` : null;

  useEffect(() => {
    if (!activeServiceId || !session?.user?.id || !supabase) {
      setRole(null);
      // Nový {} je pokaždé jiná reference, takže by React nebailoutnul
      // a vynutil render, i když capabilities už prázdné jsou.
      setCapabilities((prev) => (Object.keys(prev).length === 0 ? prev : {}));
      return;
    }

    const k = `${activeServiceId}|${session.user.id}`;
    const klient = supabase;
    let zruseno = false;
    let casovac: ReturnType<typeof setTimeout> | null = null;
    const nastav = (c: Clenstvi) => {
      setRole(c.role);
      setCapabilities(c.capabilities);
      setNactenoPro(k);
    };
    const nacti = async (pokus: number) => {
      let data: unknown = null;
      let chyba: unknown = null;
      try {
        const odpoved = await klient
          .from("service_memberships")
          .select("role, capabilities")
          .eq("service_id", activeServiceId)
          .eq("user_id", session.user.id)
          .maybeSingle();
        data = odpoved.data;
        chyba = odpoved.error;
      } catch (err) {
        chyba = err;
      }
      if (zruseno) return;
      if (chyba) {
        /* Nepovedený dotaz není „nemá oprávnění“. Dřív stačil krátký výpadek a
           majitel přišel o tlačítka, dokud stránku neobnovil. Platí poslední
           známá role a dotaz se zopakuje; práva stejně hlídá server. */
        console.error("[useActiveRole] Error fetching membership:", chyba);
        nastav(naposledy.get(k) ?? BEZ_ROLE);
        const zaMs = OPAKOVAT_PO_MS[Math.min(pokus, OPAKOVAT_PO_MS.length - 1)];
        casovac = setTimeout(() => void nacti(pokus + 1), zaMs);
        return;
      }
      const clenstvi: Clenstvi = data
        ? { role: ((data as { role?: Role }).role) || null, capabilities: ((data as { capabilities?: Record<string, boolean> | null }).capabilities) || {} }
        : BEZ_ROLE;
      naposledy.set(k, clenstvi);
      nastav(clenstvi);
    };
    void nacti(0);
    return () => {
      zruseno = true;
      if (casovac) clearTimeout(casovac);
    };
  }, [activeServiceId, session?.user?.id]);

  const isOwner = role === "owner";
  const isAdmin = role === "admin" || role === "owner";
  const canManageTickets = isAdmin || (role === "member" && capabilities?.can_manage_ticket_archive === true);
  const hasCapability = (key: string) => isAdmin || (capabilities?.[key] === true);

  return {
    role,
    isOwner,
    isAdmin,
    canManageTickets,
    capabilities,
    hasCapability,
    loaded: klic !== null && nactenoPro === klic,
  };
}

