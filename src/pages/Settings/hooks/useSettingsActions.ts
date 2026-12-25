import { useCallback, useRef } from "react";
import { supabase } from "../../../lib/supabaseClient";
import { ulozKopiiFirmy } from "../../../lib/companyData";
import { showToast } from "../../../components/Toast";
import { useStatuses, type StatusMeta } from "../../../state/StatusesStore";
import { tr, trN } from "../../../i18n/preklad";

type CompanyData = {
  abbreviation: string;
  name: string;
  ico: string;
  dic: string;
  language: string;
  defaultPhonePrefix: string;
  addressStreet: string;
  addressCity: string;
  addressZip: string;
  phone: string;
  email: string;
  website: string;
  bankAccount: string;
  iban: string;
  swift: string;
  registration?: string;
};

type UseSettingsActionsParams = {
  activeServiceId: string | null;
};

export function useSettingsActions({ activeServiceId }: UseSettingsActionsParams) {
  const { upsertStatus: upsertStatusFromStore, removeStatus: removeStatusFromStore, statuses } = useStatuses();
  const isReorderingRef = useRef(false);

  // Status operations
  const createStatus = useCallback(
    async (status: StatusMeta) => {
      await upsertStatusFromStore(status);
    },
    [upsertStatusFromStore]
  );

  const updateStatus = useCallback(
    async (status: StatusMeta) => {
      await upsertStatusFromStore(status);
    },
    [upsertStatusFromStore]
  );

  const deleteStatus = useCallback(
    async (key: string) => {
      if (!activeServiceId || !supabase) {
        showToast(tr("Chyba: Nelze smazat status bez aktivního servisu"), "error");
        return;
      }

      try {
        // Status používaný zakázkami nemazat – zakázky by zůstaly s neexistujícím
        // klíčem a v seznamu by spadly do fallbacku bez varování.
        const { count, error: countError } = await supabase
          .from("tickets")
          .select("id", { count: "exact", head: true })
          .eq("service_id", activeServiceId)
          .eq("status", key)
          .is("deleted_at", null);
        if (countError) throw countError;
        if ((count ?? 0) > 0) {
          showToast(trN(count ?? 0, "Status používá {n} zakázka – nejdřív ji přeřaďte na jiný status.", "Status používají {n} zakázky – nejdřív je přeřaďte na jiný status.", "Status používá {n} zakázek – nejdřív je přeřaďte na jiný status."), "error");
          return;
        }
        // Reklamace mají stejné stavy a zakázka z koše se dá obnovit – obojí by
        // po smazání zůstalo se stavem, který neexistuje.
        const [reklamace, kos] = await Promise.all([
          (supabase.from("warranty_claims") as any).select("id", { count: "exact", head: true }).eq("service_id", activeServiceId).eq("status", key),
          supabase.from("tickets").select("id", { count: "exact", head: true }).eq("service_id", activeServiceId).eq("status", key).not("deleted_at", "is", null),
        ]);
        if (reklamace.error) throw reklamace.error;
        if (kos.error) throw kos.error;
        if ((reklamace.count ?? 0) > 0) {
          showToast(tr("Status používají reklamace ({count}) – nejdřív je přeřaďte na jiný status.", { count: reklamace.count ?? 0 }), "error");
          return;
        }
        if ((kos.count ?? 0) > 0) {
          showToast(tr("Status mají zakázky v koši ({count}). Obnovte je a přeřaďte, nebo status jen přejmenujte.", { count: kos.count ?? 0 }), "error");
          return;
        }
        const { data: smazane, error } = await (supabase.from("service_statuses") as any).delete().eq("service_id", activeServiceId).eq("key", key).select("key");

        if (error) {
          console.error("[Settings] deleteStatus failed", error);
          showToast(tr("Chyba při mazání statusu: {message}", { message: error.message || tr("Neznámá chyba") }), "error");
          return;
        }

        if (!smazane?.length) {
          showToast(tr("Status se nesmazal – nemáte k tomu oprávnění, nebo už ho smazal někdo jiný."), "error");
          return;
        }

        // Remove from local state after successful DB delete
        removeStatusFromStore(key);
        showToast(tr("Status smazán"), "success");
      } catch (err) {
        console.error("[Settings] deleteStatus failed", err);
        showToast(tr("Chyba při mazání statusu: {x}", { x: err instanceof Error ? err.message : tr("Neznámá chyba") }), "error");
      }
    },
    [activeServiceId, removeStatusFromStore]
  );

  // Helper function to explicitly fetch statuses from DB
  const loadStatusesFromDB = useCallback(async (): Promise<void> => {
    if (!activeServiceId || !supabase) {
      return;
    }

    try {
      const { data: dbStatuses, error: dbError } = await supabase
        .from("service_statuses")
        .select("*")
        .eq("service_id", activeServiceId)
        .order("order_index");

      if (dbError) {
        console.error("[Settings] loadStatusesFromDB failed", dbError);
        return;
      }

      if (dbStatuses && dbStatuses.length > 0) {
        // Update local state by calling upsertStatus for each status
        // This ensures StatusesStore is updated with the correct order
        for (const s of dbStatuses) {
          const statusData = s as any;
          await upsertStatusFromStore({
            key: String(statusData.key),
            label: String(statusData.label),
            bg: typeof statusData.bg === "string" ? statusData.bg : undefined,
            fg: typeof statusData.fg === "string" ? statusData.fg : undefined,
            isFinal: !!statusData.is_final,
          });
        }
      }
    } catch (err) {
      console.error("[Settings] loadStatusesFromDB exception", err);
    }
  }, [activeServiceId, upsertStatusFromStore]);

  const reorderStatuses = useCallback(
    async (statusKeys: string[]) => {
      // Guard proti paralelním reorderům
      if (isReorderingRef.current) {
        showToast(tr("Pořadí se právě ukládá."), "info");
        return;
      }

      if (!activeServiceId || !supabase) {
        showToast(tr("Chyba: Nelze změnit pořadí statusů bez aktivního servisu"), "error");
        return;
      }

      // Uložit předchozí pořadí pro rollback
      const prevStatusesOrder = statuses.map((s) => s.key);
      isReorderingRef.current = true;

      try {
        // Fáze A: Přesun všech statusů do bezpečné oblasti (order_index + 100000)
        // Každému statusu dáme unikátní dočasný index = 100000 + pozice v původním seznamu
        const phaseAUpdates = statusKeys.map((key, index) =>
          (supabase!.from("service_statuses") as any)
            .update({ order_index: 100000 + index })
            .eq("service_id", activeServiceId)
            .eq("key", key)
        );

        const phaseAResults = await Promise.all(phaseAUpdates);
        const phaseAErrors = phaseAResults.filter((r) => r.error);

        if (phaseAErrors.length > 0) {
          console.error("[Settings] reorderStatuses phase A failed", phaseAErrors);
          showToast(tr("Nepodařilo se uložit pořadí stavů."), "error");
          // Rollback UI: obnovit předchozí pořadí
          for (let i = 0; i < prevStatusesOrder.length; i++) {
            const key = prevStatusesOrder[i];
            const status = statuses.find((s) => s.key === key);
            if (status) {
              await upsertStatusFromStore(status);
            }
          }
          // Explicitní re-fetch z DB
          await loadStatusesFromDB();
          return;
        }

        // Fáze B: Nastavení finálních indexů 0..N
        const phaseBUpdates = statusKeys.map((key, index) =>
          (supabase!.from("service_statuses") as any)
            .update({ order_index: index })
            .eq("service_id", activeServiceId)
            .eq("key", key)
        );

        const phaseBResults = await Promise.all(phaseBUpdates);
        const phaseBErrors = phaseBResults.filter((r) => r.error);

        if (phaseBErrors.length > 0) {
          console.error("[Settings] reorderStatuses phase B failed", phaseBErrors);
          showToast(tr("Nepodařilo se uložit pořadí stavů."), "error");
          // Rollback UI: obnovit předchozí pořadí
          for (let i = 0; i < prevStatusesOrder.length; i++) {
            const key = prevStatusesOrder[i];
            const status = statuses.find((s) => s.key === key);
            if (status) {
              await upsertStatusFromStore(status);
            }
          }
          // Explicitní re-fetch z DB
          await loadStatusesFromDB();
          return;
        }

        // Úspěch: update local state na finální pořadí
        // Procházíme statusKeys a updatujeme každý status v pořadí
        for (let i = 0; i < statusKeys.length; i++) {
          const key = statusKeys[i];
          const status = statuses.find((s) => s.key === key);
          if (status) {
            await upsertStatusFromStore(status);
          }
        }

        showToast(tr("Pořadí statusů uloženo"), "success");
      } catch (err) {
        console.error("[Settings] reorderStatuses failed", err);
        showToast(tr("Nepodařilo se uložit pořadí stavů."), "error");
        // Rollback UI: obnovit předchozí pořadí
        for (let i = 0; i < prevStatusesOrder.length; i++) {
          const key = prevStatusesOrder[i];
          const status = statuses.find((s) => s.key === key);
          if (status) {
            await upsertStatusFromStore(status);
          }
        }
        // Explicitní re-fetch z DB
        await loadStatusesFromDB();
      } finally {
        isReorderingRef.current = false;
      }
    },
    [activeServiceId, statuses, upsertStatusFromStore, loadStatusesFromDB]
  );

  // Service settings operations
  const saveServiceSettings = useCallback(
    async (companyData: CompanyData) => {
      // Uloží se do service_settings v DB – abbreviation zůstává i na
      // vrcholu configu (čte ho useOrderActions.ts přímo odtud kvůli
      // generování kódů zakázek), companyData je celý objekt navíc, ať
      // mají všichni na servisu stejné fakturační údaje.
      if (activeServiceId && supabase) {
        try {
          const { error } = await (supabase as any).rpc("update_service_settings", {
            p_service_id: activeServiceId,
            p_patch: {
              config: {
                abbreviation: companyData.abbreviation,
                companyData,
              },
            },
          });

          if (error) {
            throw error;
          }

          // Kopie pro tisk až po databázi: neuložený údaj se nesmí dostat na doklad.
          ulozKopiiFirmy(activeServiceId, companyData);
          showToast(tr("Uloženo"), "success");
        } catch (err) {
          console.error("[Settings] Error saving service settings:", err);
          showToast(tr("Chyba při ukládání do databáze: {x}", { x: err instanceof Error ? err.message : tr("Neznámá chyba") }), "error");
          throw err;
        }
      } else {
        ulozKopiiFirmy(activeServiceId, companyData);
        showToast(tr("Uloženo"), "success");
      }
    },
    [activeServiceId]
  );

  return {
    createStatus,
    updateStatus,
    deleteStatus,
    reorderStatuses,
    saveServiceSettings,
  };
}

