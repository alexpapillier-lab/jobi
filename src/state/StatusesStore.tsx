import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { odebirejZmeny } from "../lib/zivyOdber";
import { showToast } from "../components/Toast";
import { normalizeError } from "../utils/errorNormalizer";
import { tr } from "../i18n/preklad";
import { srozumitelnaChyba } from "../lib/srozumitelnaChyba";

export type StatusKey = string;

export type StatusMeta = {
  key: StatusKey;
  label: string;
  bg?: string;
  fg?: string;
  isFinal: boolean;
};

type StatusesContextValue = {
  statuses: StatusMeta[];
  loading: boolean;
  error: string | null;
  upsertStatus: (s: StatusMeta) => Promise<void>;
  /** Posune status o jedno místo výš (-1) nebo níž (+1) a pořadí uloží. */
  moveStatus: (key: StatusKey, smer: -1 | 1) => Promise<void>;
  removeStatus: (key: StatusKey) => void;
  resetToDefaults: () => void;
  getByKey: (key: StatusKey) => StatusMeta | undefined;
  isFinal: (key: StatusKey) => boolean;
  fallbackKey: StatusKey;
};

const FALLBACK_KEY = "received";

const Ctx = createContext<StatusesContextValue | null>(null);

// Removed: defaults() and safeLoad() functions - no longer used in cloud-first approach

export function StatusesProvider({ children, activeServiceId }: { children: React.ReactNode; activeServiceId: string | null }) {
  const [statuses, setStatuses] = useState<StatusMeta[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // If activeServiceId is null, don't load statuses
    if (!activeServiceId) {
      // Nové [] je pokaždé jiná reference, takže by React nebailoutnul.
      setStatuses((prev) => (prev.length === 0 ? prev : []));
      setLoading(false);
      setError(null);
      return;
    }

    // If no supabase, don't load statuses
    if (!supabase) {
      setStatuses([]);
      setLoading(false);
      setError(null);
      return;
    }

    /*
     * Při startu je activeServiceId nejdřív z localStorage a teprve po načtení
     * seznamu servisů se případně opraví (App.tsx). Odpověď pro ten starý
     * servis pak dobíhá až po přepnutí – bez zrušení by přepsala stavy
     * správného servisu prázdným seznamem nebo chybou (500 z 7. 12. 2026,
     * jobi-interni:docs/NASAZENI_A_ROLLBACK.md).
     */
    let zruseno = false;
    const nastavStatuses = (v: StatusMeta[]) => { if (!zruseno) setStatuses(v); };
    const nastavLoading = (v: boolean) => { if (!zruseno) setLoading(v); };
    const nastavError = (v: string | null) => { if (!zruseno) setError(v); };

    (async () => {
      try {
        nastavLoading(true);
        nastavError(null);

        const { data: sessionData } = await supabase.auth.getSession();
        const accessToken = sessionData?.session?.access_token;
        if (!accessToken) {
          nastavStatuses([]);
          nastavLoading(false);
          nastavError(null);
          return;
        }

        // First: try to load statuses directly from DB
        const { data: dbStatuses, error: dbError } = await supabase
          .from("service_statuses")
          .select("*")
          .eq("service_id", activeServiceId)
          .order("order_index");

        if (dbError) {
          console.error("[Statuses] load failed", dbError);
          nastavStatuses([]);
          nastavLoading(false);
          nastavError(normalizeError(dbError) || tr("Chyba při načítání statusů z databáze"));
          return;
        }

        // If we have statuses, use them
        if (dbStatuses && dbStatuses.length > 0) {
          const mappedStatuses: StatusMeta[] = dbStatuses.map((s: any) => ({
            key: String(s.key),
            label: String(s.label),
            bg: typeof s.bg === "string" ? s.bg : undefined,
            fg: typeof s.fg === "string" ? s.fg : undefined,
            isFinal: !!s.is_final,
          }));
          nastavStatuses(mappedStatuses);
          nastavLoading(false);
          nastavError(null);
          return;
        }

        // If no statuses in DB, initialize defaults via Edge Function
        const { data: initData, error: initError } = await supabase.functions.invoke("statuses-init-defaults", {
          body: { serviceId: activeServiceId },
        });

        /*
         * Zavedení výchozích stavů může selhat proto, že je právě zavedl
         * někdo jiný.
         *
         * Funkce se nejdřív ptá „už tam nějaké jsou?“ a pak je vkládá. Dva
         * klienti nad čerstvým servisem (druhá záložka, druhý počítač,
         * majitel a hned po něm kolega) projdou tou otázkou oba a druhý
         * vložení narazí na unikátní klíč – vrátí se 500. Zákazník pak měl
         * na obrazovce „Chyba při inicializaci výchozích statusů“ a prázdný
         * seznam stavů, takže nešlo založit zakázku, dokud stránku
         * nepřenačetl. Přitom stavy v databázi v tu chvíli byly.
         *
         * Proto se po neúspěchu ještě jednou přečte databáze; teprve když
         * ani tam nic není, jde o skutečnou chybu.
         */
        const selhaloZavedeni = !!initError || !initData?.ok;
        if (selhaloZavedeni) {
          console.error("[Statuses] init failed", initError ?? { initData });
          const { data: poSouboji } = await supabase
            .from("service_statuses")
            .select("*")
            .eq("service_id", activeServiceId)
            .order("order_index");
          if (!poSouboji || poSouboji.length === 0) {
            nastavStatuses([]);
            nastavLoading(false);
            nastavError(
              (initError ? normalizeError(initError) : "") || tr("Chyba při inicializaci výchozích statusů"),
            );
            return;
          }
        }

        // After init, reload from DB
        const { data: reloadedStatuses, error: reloadError } = await supabase
          .from("service_statuses")
          .select("*")
          .eq("service_id", activeServiceId)
          .order("order_index");

        if (reloadError) {
          console.error("[Statuses] load failed", reloadError);
          nastavStatuses([]);
          nastavLoading(false);
          nastavError(normalizeError(reloadError) || tr("Chyba při načítání statusů po inicializaci"));
          return;
        }

        if (reloadedStatuses && reloadedStatuses.length > 0) {
          const mappedStatuses: StatusMeta[] = reloadedStatuses.map((s: any) => ({
            key: String(s.key),
            label: String(s.label),
            bg: typeof s.bg === "string" ? s.bg : undefined,
            fg: typeof s.fg === "string" ? s.fg : undefined,
            isFinal: !!s.is_final,
          }));
          nastavStatuses(mappedStatuses);
        } else {
          nastavStatuses([]);
        }
        nastavLoading(false);
        nastavError(null);
      } catch (err: any) {
        console.error("[Statuses] load failed", err);
        nastavStatuses([]);
        nastavLoading(false);
        nastavError(normalizeError(err) || tr("Neznámá chyba při načítání statusů"));
      }
    })();
    return () => { zruseno = true; };
  }, [activeServiceId]);

  // Realtime: při změně statusů v Nastavení (jiná záložka/zařízení) přenačíst;
  // po výpadku spojení nebo návratu do okna taky (src/lib/zivyOdber.ts).
  useEffect(() => {
    if (!activeServiceId || !supabase) return;
    const client = supabase;
    const prenacti = async () => {
      const { data, error } = await client
        .from("service_statuses")
        .select("*")
        .eq("service_id", activeServiceId)
        .order("order_index");
      if (!error && data?.length) {
        setStatuses(
          data.map((s: any) => ({
            key: String(s.key),
            label: String(s.label),
            bg: typeof s.bg === "string" ? s.bg : undefined,
            fg: typeof s.fg === "string" ? s.fg : undefined,
            isFinal: !!s.is_final,
          }))
        );
      }
    };
    return odebirejZmeny(
      `service_statuses:${activeServiceId}`,
      (kanal) =>
        kanal.on(
          "postgres_changes",
          { event: "*", schema: "public", table: "service_statuses", filter: `service_id=eq.${activeServiceId}` },
          () => void prenacti()
        ),
      () => void prenacti()
    );
  }, [activeServiceId]);

  /**
   * Funkce v hodnotě kontextu musí být v useCallback.
   *
   * useMemo dole je dává do value, ale neuvádělo je v závislostech – taková
   * memoizace lže (držela staré uzávěry) a React Compiler kvůli ní přeskočil
   * optimalizaci celého souboru. Tenhle kontext čte skoro celá aplikace.
   */
  const getByKey = useCallback((key: StatusKey) => statuses.find((s) => s.key === key), [statuses]);

  const isFinal = useCallback((key: StatusKey) => getByKey(key)?.isFinal ?? false, [getByKey]);

  const upsertStatus = useCallback(async (s: StatusMeta) => {
    const key = s.key.trim();
    const label = s.label.trim();
    if (!key || !label) return;

    // Validate activeServiceId and supabase
    if (!activeServiceId || !supabase) {
      showToast(tr("Chyba: Nelze uložit status bez aktivního servisu"), "error");
      return;
    }

    // Calculate order_index: if status exists, keep its order; otherwise, append to end
    const existingStatus = statuses.find((x) => x.key === key);
    let orderIndex: number;
    
    if (existingStatus) {
      // Find the existing status in DB to get its order_index
      const { data: existingDbStatus, error: chybaPoradi } = await supabase
        .from("service_statuses")
        .select("order_index")
        .eq("service_id", activeServiceId)
        .eq("key", key)
        .maybeSingle();
      
      // Bez zjištěného pořadí by upravený stav skočil na konec seznamu.
      if (chybaPoradi) {
        showToast(tr("Chyba při ukládání statusu: {message}", { message: srozumitelnaChyba(chybaPoradi.message) || tr("Neznámá chyba") }), "error");
        return;
      }
      orderIndex = (existingDbStatus as any)?.order_index ?? statuses.length;
    } else {
      // New status: append to end (max order_index + 1)
      const { data: maxOrder } = await supabase
        .from("service_statuses")
        .select("order_index")
        .eq("service_id", activeServiceId)
        .order("order_index", { ascending: false })
        .limit(1)
        .maybeSingle();
      
      orderIndex = (maxOrder as any)?.order_index !== undefined ? (maxOrder as any).order_index + 1 : statuses.length;
    }

    // Perform Supabase upsert
    const { error } = await (supabase
      .from("service_statuses") as any)
      .upsert(
        {
          service_id: activeServiceId,
          key,
          label,
          bg: s.bg?.trim() || null,
          fg: s.fg?.trim() || null,
          is_final: !!s.isFinal,
          order_index: orderIndex,
        },
        {
          onConflict: "service_id,key",
        }
      );

    if (error) {
      console.error("[Statuses] upsert failed", error);
      showToast(tr("Chyba při ukládání statusu: {message}", { message: srozumitelnaChyba(error.message) || tr("Neznámá chyba") }), "error");
      return;
    }

    // Update local state only after successful DB upsert. Upravený status
    // zůstává na svém místě – seznam je seřazený podle order_index a
    // v databázi se pořadí nezměnilo; dřív skočil na konec a při dalším
    // načtení se zase vrátil, což vypadalo jako rozbité řazení.
    const ulozeny: StatusMeta = {
      key,
      label,
      bg: s.bg?.trim() || undefined,
      fg: s.fg?.trim() || undefined,
      isFinal: !!s.isFinal,
    };
    setStatuses((prev) => (prev.some((x) => x.key === key) ? prev.map((x) => (x.key === key ? ulozeny : x)) : [...prev, ulozeny]));

    showToast(tr("Status uložen"), "success");
  }, [activeServiceId, statuses]);

  const moveStatus = useCallback(async (key: StatusKey, smer: -1 | 1) => {
    if (!activeServiceId || !supabase) return;
    const i = statuses.findIndex((x) => x.key === key);
    const j = i + smer;
    if (i < 0 || j < 0 || j >= statuses.length) return;
    const nove = [...statuses];
    [nove[i], nove[j]] = [nove[j], nove[i]];
    // Pořadí drží order_index; přečíslují se všechny, ať v databázi
    // nezůstanou díry ani duplicity po dřívějším mazání.
    const predchozi = statuses;
    setStatuses(nove);
    /*
     * Dvě fáze. Na (service_id, order_index) je unikátní index a ten se
     * kontroluje při každém řádku zvlášť: při prohození dvou stavů dostal
     * první z nich index, který ještě držel ten druhý, a zápis spadl na
     * „duplicate key value violates unique constraint
     * ux_service_statuses_service_order_index“. Nejdřív se proto všem
     * přidělí dočasná, navzájem různá čísla daleko mimo běžný rozsah,
     * teprve pak cílová. Kladná: na order_index je kontrola >= 0 (záporná
     * dočasná čísla padala na „service_statuses_order_index_gte_0“).
     */
    const DOCASNY_POSUN = 100000;
    const zapis = (hodnota: (idx: number) => number) =>
      Promise.all(
        nove.map((st, idx) =>
          (supabase!.from("service_statuses") as any)
            .update({ order_index: hodnota(idx) })
            .eq("service_id", activeServiceId)
            .eq("key", st.key)
            .select("key")
        )
      );
    // Zápis bez oprávnění neskončí chybou, jen nezmění žádný řádek – pořadí by
    // vypadalo uložené a po obnovení stránky by se vrátilo.
    const najdiChybu = (vysledky: Array<{ data?: unknown[] | null; error?: { message?: string } | null }>) =>
      vysledky.find((r) => r?.error)?.error
        ?? (vysledky.some((r) => Array.isArray(r?.data) && r.data.length === 0) ? { message: tr("nemáte k tomu oprávnění") } : undefined);
    let chyba = najdiChybu(await zapis((idx) => DOCASNY_POSUN + idx));
    if (!chyba) chyba = najdiChybu(await zapis((idx) => idx));
    if (chyba) {
      console.error("[Statuses] move failed", chyba);
      setStatuses(predchozi);
      showToast(tr("Pořadí se nepodařilo uložit: {message}", { message: chyba.message || tr("Neznámá chyba") }), "error");
      // Po pádu v druhé fázi by v databázi zůstala dočasná čísla; pořadí by
      // se sice načetlo správně (řadí se podle order_index), ale ať je čisto.
      void zapis((idx) => idx).catch(() => {});
    }
  }, [activeServiceId, statuses]);

  const removeStatus = useCallback((key: StatusKey) => {
    // nedovol smaž fallback
    if (key === FALLBACK_KEY) return;
    setStatuses((prev) => prev.filter((s) => s.key !== key));
  }, []);

  const resetToDefaults = useCallback(() => {
    // Reset clears statuses - they must be reloaded from DB
    setStatuses([]);
  }, []);

  const value = useMemo<StatusesContextValue>(
    () => ({
      statuses,
      loading,
      error,
      upsertStatus,
      moveStatus,
      removeStatus,
      resetToDefaults,
      getByKey,
      isFinal,
      fallbackKey: FALLBACK_KEY,
    }),
    [statuses, loading, error, upsertStatus, moveStatus, removeStatus, resetToDefaults, getByKey, isFinal]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStatuses() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useStatuses must be used within StatusesProvider");
  return ctx;
}
