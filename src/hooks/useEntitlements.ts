import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

/**
 * Nároky servisu na placené moduly.
 *
 * Čte se z tabulky service_entitlements, kterou smí měnit jen majitel
 * aplikace přes Edge Function entitlements-manage. Členové servisu mají
 * podle RLS jen čtení.
 *
 * DŮLEŽITÉ: tenhle hook slouží k tomu, aby UI neukazovalo, co si servis
 * nezaplatil. NENÍ to bezpečnostní prvek – kdo si otevře vývojářské
 * nástroje, zavolá edge funkci přímo. Skutečná kontrola je na serveru:
 * has_entitlement() v sms-send, sms-provision a invoice-send-email,
 * ma_modul() v RLS u faktur a nárok „access“ v politikách nad daty servisu
 * (migrace 20260911100000).
 */

export type ModuleName =
  | "access" | "sms" | "invoices" | "api_catalog" | "api_inventory" | "branches" | "accounting" | "consolidated" | "motiv_zl"
  | "web_formulare" | "web_cenik" | "rezervace_ceny" | "tym" | "vice_ico" | "pdf_reporty" | "web_stranky";

/** Řádek tabulky service_entitlements v podobě, v jaké ho hook potřebuje. */
export type NarokRadek = { module: string; active: boolean; valid_until: string | null; quota: number | null };

type State = {
  /** Které moduly má servis aktivní. */
  modules: Set<ModuleName>;
  loading: boolean;
};

/** Kolik kusů modulu má servis zaplaceno (dnes počet poboček). */
type Quotas = Partial<Record<ModuleName, number>>;

/**
 * Co z nároků plyne pro aplikaci. Oddělené od Reactu, ať se dá vyzkoušet
 * bez vykreslování – na tomhle výpočtu stojí, jestli se aplikace zamkne.
 */
export function vyhodnotNaroky(
  radky: NarokRadek[],
  ted: number = Date.now(),
): { modules: Set<ModuleName>; quotas: Quotas; trialEndsAt: string | null } {
  const zapnute = radky.filter((r) => r.active);
  const plati = (r: NarokRadek) => !r.valid_until || new Date(r.valid_until).getTime() > ted;
  const live = zapnute.filter(plati);

  const quotas: Quotas = {};
  for (const r of live) {
    if (typeof r.quota === "number") quotas[r.module as ModuleName] = r.quota;
  }

  /*
   * Konec zkušebního období je platnost nároku „access“, ne nejzazší datum
   * ze všech modulů. Podle „access“ se aplikace zamyká, takže jen on smí
   * rozhodovat o odpočtu.
   *
   * Dřív se bral maximem přes všechny časově omezené nároky. Platícímu
   * servisu s trvalým „access“ a doplňkem na dobu určitou (třeba balíček SMS
   * na měsíc) pak proužek tvrdil „zkušební období končí za 3 dny, jinak se
   * aplikace zamkne“ – a po vypršení doplňku „zkušební období skončilo“,
   * i když servis řádně platil a nic se mu nezamklo.
   */
  const pristup = zapnute.find((r) => r.module === "access");

  return {
    modules: new Set(live.map((r) => r.module as ModuleName)),
    quotas,
    // Časově omezený nárok drží i po vypršení – aplikace pak umí říct, že
    // zkušební období skončilo, místo aby moduly beze slova zmizely.
    trialEndsAt: pristup?.valid_until ?? null,
  };
}

/** Zbývající dny do konce; záporné číslo = už skončilo. */
export function zbyvaDni(konec: string | null, ted: number): number | null {
  if (!konec) return null;
  return Math.ceil((new Date(konec).getTime() - ted) / 86_400_000);
}

/**
 * Naposledy načtené nároky servisu – jen v paměti, do odhlášení.
 *
 * Hook běží na víc místech najednou. Bez paměti začínalo každé z nich od
 * prázdna, takže třeba navigace Nastavení po chvíli doplnila placené položky
 * a zbytek poskočil pod kurzorem. `loading` zůstává pravda, dokud odpověď
 * nepřijde: rozhodnutí o zamčení aplikace na paměti nestojí.
 */
const naposledy = new Map<string, ReturnType<typeof vyhodnotNaroky>>();

export function useEntitlements(activeServiceId: string | null): State & {
  has: (m: ModuleName) => boolean;
  /** Konec zkušebního období (ISO), nebo null u servisu bez časového omezení. */
  trialEndsAt: string | null;
  /** Zbývající dny; záporné číslo = už skončilo. */
  trialDaysLeft: number | null;
  /** Limit počtu kusů modulu; null = bez omezení nebo modul není aktivní. */
  quota: (m: ModuleName) => number | null;
  /**
   * Nároky se nepodařilo načíst (výpadek sítě, uspané spojení).
   * Není to totéž co „servis nemá nárok“ – viz komentář u načítání.
   */
  nacteniSelhalo: boolean;
  refresh: () => void;
} {
  const [modules, setModules] = useState<Set<ModuleName>>(() => (activeServiceId && naposledy.get(activeServiceId)?.modules) || new Set());
  const [quotas, setQuotas] = useState<Quotas>(() => (activeServiceId && naposledy.get(activeServiceId)?.quotas) || {});
  /** Konec zkušebního období = platnost nároku „access“. */
  const [trialEndsAt, setTrialEndsAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nacteniSelhalo, setNacteniSelhalo] = useState(false);
  /**
   * Pro který servis platí načtené nároky.
   *
   * Bez tohohle vzniklo okno jednoho vykreslení, kdy už `activeServiceId`
   * existoval, `loading` bylo ještě z předchozího běhu `false` a `modules`
   * prázdné. App si to vyložila jako „servis nemá přístup", vykreslila
   * obrazovku konce zkušebního období a tím odpojila celou aplikaci; hned
   * nato se postavila znovu. Uživatel přišel o rozepsanou zakázku a viděl
   * bliknutí. Dokud nároky neodpovídají aktuálnímu servisu, hlásí se
   * `loading`.
   */
  const [nactenoPro, setNactenoPro] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!activeServiceId || !supabase) {
      // Nový Set je pokaždé jiná reference – viz useActiveRole.
      setModules((prev) => (prev.size === 0 ? prev : new Set()));
      setQuotas({});
      setTrialEndsAt(null);
      setNactenoPro(null);
      setNacteniSelhalo(false);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    (async () => {
      // Vygenerované typy Supabase tuhle tabulku zatím neznají
      // (types/supabase.ts se generuje ze schématu). Stejná obezlička
      // jako jinde v kódu; až se typy přegenerují, dá se odstranit.
      const { data, error } = (await (supabase.from("service_entitlements") as never as {
        select: (c: string) => {
          eq: (a: string, b: unknown) => {
            eq: (a: string, b: unknown) => Promise<{ data: NarokRadek[] | null; error: unknown }>;
          };
        };
      })
        .select("module, active, valid_until, quota")
        .eq("service_id", activeServiceId)
        .eq("active", true));

      if (cancelled) return;
      if (error || !data) {
        /*
         * Nepovedený dotaz NENÍ „servis nemá nárok“.
         *
         * Dřív se při chybě vyprázdnily moduly a aplikace ukázala „Zkušební
         * období skončilo“ – platícímu servisu stačilo, aby jeden dotaz
         * spadl na uspaném spojení nebo chvilkovém výpadku, a zamklo ho to
         * mimo vlastní data. Přitom aplikace umí pracovat i při výpadku
         * (fronta neuložených změn) a schování obrazovky stejně nikoho
         * nezastaví: skutečnou hranicí je RLS na serveru, která nárok
         * „access“ hlídá u každého zápisu.
         *
         * Naposledy načtené moduly se proto nechávají být a chyba se hlásí
         * zvlášť – App podle ní pozná, že zamykat nemá. Po přepnutí na jiný
         * servis se ale nechat nedají: byly by to nároky někoho jiného.
         */
        setNacteniSelhalo(true);
        if (nactenoPro !== activeServiceId) {
          const znamy = naposledy.get(activeServiceId);
          setModules((prev) => znamy?.modules ?? (prev.size === 0 ? prev : new Set()));
          setQuotas(znamy?.quotas ?? {});
          setTrialEndsAt(znamy?.trialEndsAt ?? null);
        }
      } else {
        const vysledek = vyhodnotNaroky(data);
        naposledy.set(activeServiceId, vysledek);
        setModules(vysledek.modules);
        setQuotas(vysledek.quotas);
        setTrialEndsAt(vysledek.trialEndsAt);
        setNacteniSelhalo(false);
      }
      setNactenoPro(activeServiceId);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [activeServiceId, tick]);

  // Id servisu zůstává v localStorage i po odhlášení, takže při dalším
  // přihlášení je známé dřív než uživatel. První dotaz na nároky pak odejde
  // bez přihlášení, RLS vrátí prázdno a aplikace ukáže „Zkušební období
  // skončilo“ – dokud si člověk stránku ručně neobnoví. Po přihlášení nebo
  // odhlášení se proto nároky načtou znovu.
  useEffect(() => {
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") naposledy.clear();
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") setTick((t) => t + 1);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const has = useCallback((m: ModuleName) => modules.has(m), [modules]);
  const quota = useCallback((m: ModuleName) => quotas[m] ?? null, [quotas]);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  // Dny se počítají při načtení nároků, ne při každém vykreslení – Date.now()
  // v renderu je nestabilní vstup a aplikace by se překreslovala na půlnoci.
  const [ted, setTed] = useState(() => Date.now());
  useEffect(() => {
    setTed(Date.now());
    // Jednou za hodinu stačí; zbývající dny se rychleji nemění.
    const id = setInterval(() => setTed(Date.now()), 3_600_000);
    return () => clearInterval(id);
  }, [trialEndsAt]);

  const trialDaysLeft = zbyvaDni(trialEndsAt, ted);

  // Nároky z minulého servisu (nebo z doby, kdy žádný nebyl) se nesmí tvářit
  // jako platná odpověď pro ten současný.
  const nacitaSe = loading || nactenoPro !== (activeServiceId ?? null);

  return { modules, loading: nacitaSe, has, quota, trialEndsAt, trialDaysLeft, nacteniSelhalo, refresh };
}
