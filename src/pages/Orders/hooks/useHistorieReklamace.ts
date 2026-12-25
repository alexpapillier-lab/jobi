/**
 * Historie reklamace (warranty_claim_history) – načte se při otevření modálu.
 * Vyneseno z Orders.tsx beze změny obsahu; názvy stavů zůstávají.
 */
import { useEffect, useState } from "react";
import { srozumitelnaChyba } from "../../../lib/srozumitelnaChyba";
import { supabase } from "../../../lib/supabaseClient";
import { useAuth } from "../../../auth/AuthProvider";
import { autorProOstatni } from "../../../lib/rootOwner";
import type { ZaznamHistorie } from "../HistorieZakazkyModal";
import { nactiPrezdivkyClenu } from "../../../lib/profilyClenu";
import { tr } from "../../../i18n/preklad";

export function useHistorieReklamace(claimHistoryModalOpen: boolean, detailClaimId: string | null, activeServiceId: string | null) {
  const { session } = useAuth();
  const mojeId = session?.user?.id ?? null;
  const [claimHistoryEntries, setClaimHistoryEntries] = useState<ZaznamHistorie[]>([]);
  const [claimHistoryLoading, setClaimHistoryLoading] = useState(false);
  const [claimHistoryError, setClaimHistoryError] = useState<string | null>(null);
  // Load claim history when claim history modal opens
  useEffect(() => {
    if (!claimHistoryModalOpen || !detailClaimId || !supabase || !activeServiceId) {
      if (!claimHistoryModalOpen) {
        setClaimHistoryEntries([]);
        setClaimHistoryError(null);
      }
      return;
    }
    const claimId = detailClaimId;
    // Zavřít a otevřít historii jiné zakázky: pomalejší první odpověď ji nesmí přepsat.
    let zruseno = false;
    setClaimHistoryEntries([]);
    setClaimHistoryLoading(true);
    setClaimHistoryError(null);
    (async () => {
      try {
        const { data: rows, error } = await (supabase as any)
          .from("warranty_claim_history")
          .select("id, action, changed_by, created_at, details")
          .eq("warranty_claim_id", claimId)
          .order("created_at", { ascending: false });
        if (error) throw error;
        // Změna od majitele aplikace se ostatním ukáže jako „Systém“ (bez autora).
        const entries = ((rows || []) as Array<{ id: string; action: string; changed_by: string | null; created_at: string; details: Record<string, unknown> }>)
          .map((e) => ({ ...e, changed_by: autorProOstatni(e.changed_by, mojeId) }));
        const userIds = [...new Set(entries.map((e) => e.changed_by).filter(Boolean))] as string[];
        const nicknames = await nactiPrezdivkyClenu(activeServiceId, userIds);
        if (zruseno) return;
        setClaimHistoryEntries(
          entries.map((e) => ({ ...e, nickname: (e.changed_by && nicknames[e.changed_by]) || null }))
        );
      } catch (err) {
        if (zruseno) return;
        console.error("[Orders] claim history load error", err);
        setClaimHistoryError(err instanceof Error ? srozumitelnaChyba(err.message) : tr("Nelze načíst historii"));
        setClaimHistoryEntries([]);
      } finally {
        if (!zruseno) setClaimHistoryLoading(false);
      }
    })();
    return () => { zruseno = true; };
  }, [claimHistoryModalOpen, detailClaimId, activeServiceId, supabase, mojeId]);

  return { claimHistoryEntries, claimHistoryLoading, claimHistoryError };
}
