import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { supabase } from "../lib/supabaseClient";
import type { Session } from "@supabase/supabase-js";
import { odemkniObrazovku } from "../lib/prepinaniUctu";
import { odhlasitTotoZarizeni } from "../lib/odhlaseni";
import { nactiUroven } from "../lib/mfa";

type AuthContextType = {
  /**
   * Relace, se kterou smí aplikace pracovat. Když má účet zapnuté
   * dvoufázové ověření a relace ještě neprošla kódem (aal1), je tu `null`
   * a přihlašovací obrazovka ukáže výzvu ke kódu (`cekaNaKod`).
   */
  session: Session | null;
  /** Heslo (nebo Apple) prošlo, chybí kód z ověřovací aplikace. */
  cekaNaKod: { email: string | null } | null;
  /** Než se z úložiště obnoví relace. Bez tohohle problikne přihlašovací obrazovka. */
  initializing: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  /**
   * Registrace. Vrací `potrebujePotvrzeni: true`, když Supabase relaci
   * nevrátil – tedy když je v projektu zapnuté potvrzování e-mailu a člověk
   * musí nejdřív kliknout na odkaz v poště. Bez téhle informace se
   * přihlašovací obrazovka nemá jak rozhodnout, jestli má něco říct, nebo
   * mlčky pustit dál – a vypisovala „zkontrolujte e-mail“ i tomu, kdo už byl
   * přihlášený.
   */
  signUp: (email: string, password: string) => Promise<{ potrebujePotvrzeni: boolean }>;
  configError: string | null;
};

const AuthContext = createContext<AuthContextType | null>(null);

/**
 * Relace uložená v prohlížeči přežije smazání účtu: token je podepsaný a
 * platí, dokud nevyprší, takže aplikace dál „přihlášeně“ ukazovala
 * „Účet … není členem žádného servisu“. Při startu se proto zeptáme serveru,
 * jestli účet a relace ještě existují, a když ne, odhlásíme se. Jen na
 * jednoznačnou odpověď serveru – bez sítě (offline, výpadek) se nic neděje.
 */
async function odhlasitSmazanyUcet(): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.auth.getUser();
  if (!error) return;
  const kod = (error as { code?: string }).code;
  const zprava = error.message ?? "";
  const neexistuje =
    kod === "user_not_found" ||
    kod === "session_not_found" ||
    /sub claim in JWT does not exist|session.*does not exist/i.test(zprava);
  if (!neexistuje) return;
  await odhlasitTotoZarizeni();
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [initializing, setInitializing] = useState(true);
  /* Úroveň ověření (aal) se zjišťuje pro každý nový access token. Dokud není
     známá, relace se aplikaci nepředá – jinak by na okamžik naběhla aplikace
     a hned ji vystřídala výzva ke kódu. Zjištění je místní (čte se z JWT). */
  const [uroven, setUroven] = useState<{ token: string; chceKod: boolean } | null>(null);
  useEffect(() => {
    if (!session || !supabase) return;
    let zruseno = false;
    const token = session.access_token;
    nactiUroven(supabase)
      .then((u) => { if (!zruseno) setUroven({ token, chceKod: u.chceKod }); })
      .catch(() => { if (!zruseno) setUroven({ token, chceKod: false }); });
    return () => { zruseno = true; };
  }, [session]);
  const urovenZnama = !!session && uroven?.token === session.access_token;
  const cekaNaKod = session && urovenZnama && uroven?.chceKod ? { email: session.user.email ?? null } : null;
  const povolenaSession = session && urovenZnama && !uroven?.chceKod ? session : null;
  const [configError, setConfigError] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) {
      setConfigError("Supabase není nakonfigurován. Zkontrolujte VITE_SUPABASE_URL a VITE_SUPABASE_ANON_KEY v .env souboru.");
      setInitializing(false);
      return;
    }

    supabase.auth
      .getSession()
      .then(({ data: { session } }) => {
        setSession(session);
        if (session) void odhlasitSmazanyUcet();
      })
      .finally(() => setInitializing(false));

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (import.meta.env.DEV) {
        console.log("[Auth] onAuthStateChange", { event, hasSession: !!session });
      }
      if (session) {
        setSession(session);
        setInitializing(false);
        return;
      }
      if (event === "SIGNED_OUT") {
        setSession(null);
        return;
      }
      // Při null bez explicitního odhlášení zkusit refresh
      if (!supabase) return;
      const { data, error } = await supabase.auth.refreshSession();
      if (import.meta.env.DEV) {
        console.log("[Auth] refreshSession po event=" + event, { ok: !!data?.session, error: error?.message });
      }
      if (data?.session) {
        setSession(data.session);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  const signIn = async (email: string, password: string) => {
    setInitializing(false);
    if (!supabase) throw new Error("Supabase client není dostupný");
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    // Zamčená obrazovka přežije odhlášení i F5; zámek tohoto člověka zruší
    // až přihlášení jeho heslem (viz prepinaniUctu). PrepinacUctu se o tom
    // dozví událostí, i kdyby se aplikace vykreslila dřív.
    odemkniObrazovku([data.user?.id]);
  };

  const signUp = async (email: string, password: string) => {
    if (!supabase) throw new Error("Supabase client není dostupný");
    const { data, error } = await supabase.auth.signUp({ email, password });
    if (error) throw error;
    return { potrebujePotvrzeni: !data?.session };
  };

  return (
    <AuthContext.Provider
      value={{
        session: povolenaSession,
        cekaNaKod,
        initializing: initializing || (!!session && !urovenZnama),
        signIn,
        signUp,
        configError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}
