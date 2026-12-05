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

export function useActiveRole(activeServiceId: string | null): UseActiveRoleReturn {
  const { session } = useAuth();
  const [role, setRole] = useState<Role>(null);
  const [capabilities, setCapabilities] = useState<Record<string, boolean>>({});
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
    (async () => {
      try {
        const { data, error } = await supabase
          .from("service_memberships")
          .select("role, capabilities")
          .eq("service_id", activeServiceId)
          .eq("user_id", session.user.id)
          .maybeSingle();

        if (error || !data) {
          setRole(null);
          setCapabilities({});
          return;
        }

        const membership = data as any;
        setRole((membership.role as Role) || null);
        setCapabilities((membership.capabilities as Record<string, boolean>) || {});
      } catch (err) {
        console.error("[useActiveRole] Error fetching membership:", err);
        setRole(null);
        setCapabilities({});
      } finally {
        setNactenoPro(k);
      }
    })();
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

