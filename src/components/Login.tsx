import { useState, useEffect, useRef } from "react";
import { useAuth } from "../auth/AuthProvider";
import { getPendingInviteToken, setPendingInviteToken, clearPendingInviteToken } from "../lib/pendingInvite";
import { registraceZOdkazu, zrusRegistraciZOdkazu } from "../lib/registraceZOdkazu";
import { supabase } from "../lib/supabaseClient";
import { setRememberSession } from "../lib/authStorage";
import { zapisAktivitu } from "../lib/prepinaniUctu";
import { prelozAuthChybu, jeNeoverenyEmail } from "../lib/authChyby";
import { navratZOvereni, zapomenNavratZOvereni, adresaPoOvereni } from "../lib/overeniEmailu";
import { ThemeLogo } from "./ThemeLogo";
import { OvereniKodem } from "./OvereniKodem";
import { PrihlaseniApple } from "./PrihlaseniApple";
import { PrihlaseniGoogle } from "./PrihlaseniGoogle";
import { poskytovatelZapnuty } from "../lib/prihlaseniOAuth";
import { poslouchejChybyOAuth, vezmiChybuOAuth } from "../lib/chybaOAuth";
import { textChybyFunkce } from "../lib/edgeFunctionError";
import { nactiInfoPozvanky, nazevRolePozvanky, datumKratce, type InfoPozvanky } from "../lib/pozvanky";
import { B, OBAL, KARTA } from "./vstupniVzhled";
import { EyeIcon, EyeOffIcon } from "./icons";
import { MIN_DELKA_HESLA, PRAVIDLO_HESLA, chybaHesla } from "../lib/pravidlaHesla";
import { tr, trD } from "../i18n/preklad";
import { Tr } from "../i18n/Tr";

/** Kratší text kód z pozvánky být nemůže – při psaní se na server neptáme po každém znaku. */
const MIN_DELKA_KODU = 8;

/** Potvrzení pod polem s kódem. Bez názvu servisu (starší pozvánky) stačí obecná věta. */
export function textNactenePozvanky(servis: string): string {
  const nazev = servis.trim();
  return nazev
    ? tr("Pozvánka načtena – přidáte se do servisu {nazev}. E-mail jsme doplnili podle pozvánky.", { nazev })
    : tr("Pozvánka načtena. E-mail jsme doplnili podle pozvánky.");
}

/** Tlačítko v poli hesla: přepne čitelné zobrazení. Při odeslání formuláře se nic nemění. */
function OkoHesla({ videt, onPrepni }: { videt: boolean; onPrepni: () => void }) {
  return (
    <button
      type="button"
      onClick={onPrepni}
      aria-label={videt ? tr("Skrýt heslo") : tr("Zobrazit heslo")}
      aria-pressed={videt}
      title={videt ? tr("Skrýt heslo") : tr("Zobrazit heslo")}
      data-oko-hesla
      style={{ position: "absolute", top: "50%", right: 8, transform: "translateY(-50%)", width: 40, height: 40, display: "grid", placeItems: "center", border: "none", borderRadius: 10, background: "transparent", color: "#64748b", cursor: "pointer", padding: 0, boxShadow: "none" }}
    >
      {videt ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
    </button>
  );
}

export function Login({ onLogin: _onLogin }: { onLogin: () => void }) {
  const { signIn, signUp, configError, cekaNaKod } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [inviteToken, setInviteToken] = useState("");
  // Odkaz z webu /servis/?registrace=1 otevře rovnou registraci (viz registraceZOdkazu).
  /** Návrat z odkazu v ověřovacím e-mailu (?overeno=1) – viz lib/overeniEmailu. */
  const [navratOvereni] = useState(() => navratZOvereni());
  // Po ověření e-mailu se přihlašuje, ne registruje (i když čeká pozvánka).
  const [isSignUp, setIsSignUp] = useState(() => !navratOvereni && registraceZOdkazu());
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [forgotPasswordStep, setForgotPasswordStep] = useState<"email" | "code" | "done">("email");
  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newPasswordConfirm, setNewPasswordConfirm] = useState("");
  // Chyba z návratu přes Google / Apple (zrušeno, účet už propojený…) – lib/chybaOAuth.
  const [error, setError] = useState(() => (navratOvereni?.stav === "chyba" ? navratOvereni.zprava : vezmiChybuOAuth() ?? ""));
  /*
   * Hlášky typu „účet je založený, potvrďte e-mail“ nejsou chyba a nesmí se
   * vypisovat červeně s vykřičníkem – nový zákazník to čte jako „nepovedlo se“
   * a zkouší registraci znovu (a podruhé už dostane „účet už existuje“).
   */
  const [info, setInfo] = useState(() => (navratOvereni?.stav === "overeno" ? tr("E-mail je ověřený. Teď se přihlaste.") : ""));
  /** E-mail, kterému přihlášení odmítlo neověřený e-mail – nabídne se nový odkaz. */
  const [neoverenyEmail, setNeoverenyEmail] = useState<string | null>(null);
  /** Zobrazit hesla čitelně (tlačítko s okem v poli). Platí pro všechna pole hesla na obrazovce. */
  const [hesloVidet, setHesloVidet] = useState(false);
  const [posilamOdkaz, setPosilamOdkaz] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [prefillLoading, setPrefillLoading] = useState(false);
  const [prefillError, setPrefillError] = useState("");
  /** Pole pro kód z pozvánky je schované za odkazem „Mám kód z pozvánky“. */
  const [ukazKod, setUkazKod] = useState(false);
  /** Název servisu z načtené pozvánky; `null` = pozvánka načtená není. */
  const [pozvankaServis, setPozvankaServis] = useState<string | null>(null);
  const nactenyKod = useRef("");
  /** Pozvánka načtená ze serveru (kam, kdo zve, role, platnost, má-li e-mail účet). */
  const [pozvankaInfo, setPozvankaInfo] = useState<InfoPozvanky | null>(null);
  /** Režim (registrace / přihlášení) podle pozvánky se nastaví jen jednou – pak rozhoduje uživatel. */
  const rezimZPozvanky = useRef(false);
  const [rememberMe, setRememberMe] = useState(true);
  /** Google zapnutý v Supabase – podle toho má Apple pod ním vlastní čáru „nebo“, nebo ne. */
  const [googleZapnuty, setGoogleZapnuty] = useState(false);

  // Nikdo není přihlášený: zámek po nečinnosti po přihlášení počítá od nuly.
  useEffect(() => { zapisAktivitu(null); }, []);

  useEffect(() => {
    let zruseno = false;
    void poskytovatelZapnuty("google").then((z) => { if (!zruseno) setGoogleZapnuty(z); });
    // V aplikaci přijde návrat z prohlížeče (jobi://prihlaseni) až při otevřené obrazovce.
    const konec = poslouchejChybyOAuth((text) => { setInfo(""); setError(text); });
    return () => { zruseno = true; konec(); };
  }, []);

  /**
   * Před odchodem na Google: rozepsaný kód pozvánky se uloží (přežije
   * přesměrování, App ho po přihlášení přijme a server ověří, že pozvánka
   * patří e-mailu účtu) a platí volba „Zapamatovat přihlášení“.
   */
  const predOdchodemNaGoogle = () => {
    const kod = inviteToken.trim();
    if (kod) setPendingInviteToken(kod);
    setRememberSession(rememberMe);
    setError("");
  };

  // Check for pending invite token
  useEffect(() => {
    const pending = getPendingInviteToken();
    if (pending) {
      setInviteToken(pending);
      setUkazKod(true);
      // Auto-switch to signup if invite token exists – ne po ověření e-mailu:
      // účet už je založený a pozvánku App převezme po přihlášení.
      if (!navratZOvereni()) setIsSignUp(true);
    }
  }, []);


  /*
   * Pozvánka se načte sama, jakmile kód v poli chvíli stojí – tlačítko
   * „Načíst pozvánku“ bylo navíc a většina lidí kód vloží ze schránky.
   * Stejný kód se podruhé nenačítá (ref), ať se při psaní e-mailu nebo hesla
   * dotaz neopakuje.
   *
   * Načítá se v registraci i v přihlášení: pozvánka řekne, jestli e-mail
   * účet už má. Kdo ho má, dostane rovnou přihlášení – dřív ho odkaz z
   * e-mailu poslal do registrace a ta skončila „účet už existuje“.
   */
  useEffect(() => {
    const token = inviteToken.trim();
    if (!ukazKod || !supabase || token.length < MIN_DELKA_KODU) return;
    if (nactenyKod.current === token) return;
    let zruseno = false;
    const casovac = setTimeout(async () => {
      nactenyKod.current = token;
      setPrefillError("");
      setPrefillLoading(true);
      const r = await nactiInfoPozvanky(token);
      if (zruseno) return;
      setPrefillLoading(false);
      if (!r.ok) {
        // Po chybě sítě jde tentýž kód zkusit znovu; neplatný kód je konečný.
        if (!r.kod) nactenyKod.current = "";
        setPozvankaServis(null);
        setPozvankaInfo(null);
        setPrefillError(r.chyba);
        return;
      }
      if (r.data.email) setEmail(r.data.email);
      setPozvankaServis(r.data.serviceName ?? "");
      setPozvankaInfo(r.data);
      if (!rezimZPozvanky.current && !navratOvereni) {
        rezimZPozvanky.current = true;
        setIsSignUp(!r.data.maUcet);
      }
    }, 600);
    return () => {
      zruseno = true;
      clearTimeout(casovac);
    };
  }, [inviteToken, ukazKod, navratOvereni]);

  const handleForgotPasswordRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!email.trim()) {
      setError(tr("Zadejte e-mail."));
      return;
    }
    if (!supabase) {
      setError(tr("Aplikace není připojena."));
      return;
    }
    setIsLoading(true);
    try {
      const { data, error: fnError } = await supabase.functions.invoke("password-reset-request", {
        body: { email: email.trim() },
      });
      if (fnError) throw fnError;
      if (data?.error) throw new Error(data.error);
      setForgotPasswordStep("code");
    } catch (err: unknown) {
      setError(await textChybyFunkce(err, tr("Nepodařilo se odeslat kód.")));
    } finally {
      setIsLoading(false);
    }
  };

  const handleForgotPasswordConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!resetCode.trim()) {
      setError(tr("Zadejte kód z e-mailu."));
      return;
    }
    const chybaNovehoHesla = chybaHesla(newPassword);
    if (chybaNovehoHesla) {
      setError(chybaNovehoHesla);
      return;
    }
    if (newPassword !== newPasswordConfirm) {
      setError(tr("Hesla se neshodují."));
      return;
    }
    if (!supabase) {
      setError(tr("Aplikace není připojena."));
      return;
    }
    setIsLoading(true);
    try {
      const { data, error: fnError } = await supabase.functions.invoke("password-reset-confirm", {
        body: {
          email: email.trim(),
          token: resetCode.trim(),
          newPassword,
        },
      });
      if (fnError) throw fnError;
      if (data?.error) throw new Error(data.error);
      setForgotPasswordStep("done");
    } catch (err: unknown) {
      setError(await textChybyFunkce(err, tr("Nepodařilo se změnit heslo.")));
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setInfo("");
    setNeoverenyEmail(null);
    setIsLoading(true);

    try {
      if (isSignUp) {
        /*
         * Kód z pozvánky je NEPOVINNÝ. Dřív se bez něj registrace odmítla –
         * jenže pozvánku vystaví jen někdo, kdo už servis má. Nový zákazník,
         * který si Jobi stáhl z webu, si tak nemohl založit účet vůbec, i když
         * na to je připravená obrazovka „Založte si servis“ (FirstServiceSetup)
         * i funkce service-create. Kdo kód má, přidá se rovnou do cizího
         * servisu; kdo ne, založí si po registraci vlastní.
         */
        if (password !== confirmPassword) {
          setError(tr("Hesla se neshodují."));
          setIsLoading(false);
          return;
        }
        const chybaNovehoHesla = chybaHesla(password);
        if (chybaNovehoHesla) {
          setError(chybaNovehoHesla);
          setIsLoading(false);
          return;
        }
        if (inviteToken.trim()) setPendingInviteToken(inviteToken.trim());
        else clearPendingInviteToken();
        const { potrebujePotvrzeni } = await signUp(email, password);
        // Když relace přišla hned, je uživatel přihlášený a App přepne na
        // další obrazovku sám – hláška „zkontrolujte e-mail“ by lhala.
        if (potrebujePotvrzeni) {
          setInfo(tr("Účet je založený. Otevřete odkaz, který jsme vám poslali e-mailem, a pak se přihlaste."));
        }
        setIsLoading(false);
      } else {
        // Volba musí platit UŽ při přihlášení – rozhoduje, kam se relace uloží
        // (localStorage vs. sessionStorage), viz lib/authStorage.
        setRememberSession(rememberMe);
        await signIn(email, password);
        zapomenNavratZOvereni();
        if (rememberMe) {
          localStorage.setItem("jobsheet_last_email", email);
        } else {
          localStorage.removeItem("jobsheet_last_email");
        }
      }
    } catch (err: unknown) {
      setError(prelozAuthChybu(err as Record<string, unknown>, isSignUp ? tr("Účet se nepodařilo založit.") : tr("Přihlášení se nepodařilo.")));
      if (!isSignUp && jeNeoverenyEmail(err)) setNeoverenyEmail(email.trim());
      setIsLoading(false);
    }
  };

  /** Nový ověřovací odkaz pro účet, jehož e-mail ještě není ověřený. */
  const posliOdkazZnovu = async () => {
    if (!neoverenyEmail || !supabase) return;
    setPosilamOdkaz(true);
    setError("");
    setInfo("");
    try {
      const { error: chyba } = await supabase.auth.resend({
        type: "signup",
        email: neoverenyEmail,
        options: { emailRedirectTo: adresaPoOvereni() },
      });
      if (chyba) throw chyba;
      setInfo(tr("Poslali jsme nový ověřovací odkaz na {neoverenyEmail}. Otevřete ho a pak se přihlaste.", { neoverenyEmail }));
      setNeoverenyEmail(null);
    } catch (err: unknown) {
      setError(prelozAuthChybu(err as Record<string, unknown>, tr("Nový odkaz se nepodařilo poslat. Zkuste to za chvíli znovu.")));
    } finally {
      setPosilamOdkaz(false);
    }
  };

  // Load remembered email
  useEffect(() => {
    if (!isSignUp && localStorage.getItem("jobsheet_remember_me") !== "false") {
      const lastEmail = localStorage.getItem("jobsheet_last_email");
      if (lastEmail) setEmail(lastEmail);
      setRememberMe(true);
    }
  }, [isSignUp]);

  // Heslo (nebo Google / Apple) prošlo, účet má dvoufázové ověření: druhý krok.
  if (cekaNaKod) return <OvereniKodem email={cekaNaKod.email} />;

  return (
    <div style={{ ...OBAL, zIndex: 99999 }}>
      <div style={KARTA} data-svetla-karta>
        <div style={{ textAlign: "center", marginBottom: 32 }}>
          <div style={{ margin: "0 auto 20px", display: "flex", justifyContent: "center" }}>
            {/*
              Bez colors= si AppLogo načte motiv i uložený preset loga sám,
              stejně jako v Sidebaru. Dřív tu bylo natvrdo
              getLogoColors("dark", "purple"), takže přihlašovací obrazovka
              ukazovala jinou variantu loga než zbytek aplikace.
            */}
            <ThemeLogo size={72} />
          </div>
          <h1
            style={{
              fontSize: 36,
              fontWeight: 800,
              color: B.ink,
              margin: 0,
              marginBottom: 8,
              letterSpacing: "-0.02em",
            }}
          >
            {"jobi" /* bez-prekladu: značka */}
          </h1>
          <p style={{ fontSize: 15, color: "#64748b", margin: 0, fontWeight: 500 }}>
            {showForgotPassword
              ? tr("Obnovení hesla")
              : isSignUp
                ? tr("Vytvořte si nový účet")
                : tr("Přihlaste se ke svému servisu")}
          </p>
        </div>

        {showForgotPassword ? (
          <>
            {forgotPasswordStep === "done" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
                <div
                  style={{
                    padding: "18px 20px",
                    borderRadius: 12,
                    background: "rgba(34, 197, 94, 0.1)",
                    border: "1px solid rgba(34, 197, 94, 0.3)",
                    color: "#15803d",
                    fontSize: 14,
                    lineHeight: 1.5,
                    fontWeight: 500,
                  }}
                >
                  {tr("Heslo bylo změněno. Můžete se přihlásit.")}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowForgotPassword(false);
                    setForgotPasswordStep("email");
                    setResetCode("");
                    setNewPassword("");
                    setNewPasswordConfirm("");
                    setError("");
                  }}
                  style={{
                    width: "100%",
                    padding: "16px",
                    borderRadius: 12,
                    border: `1px solid ${B.accentText}`,
                    background: "transparent",
                    color: B.accentText,
                    fontSize: 15,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {tr("Zpět na přihlášení")}
                </button>
              </div>
            ) : forgotPasswordStep === "code" ? (
              <form onSubmit={handleForgotPasswordConfirm} style={{ display: "flex", flexDirection: "column", gap: 20 }}>
                <div
                  style={{
                    padding: "14px 18px",
                    borderRadius: 12,
                    background: B.soft,
                    border: "1px solid rgba(0, 105, 143, 0.25)",
                    color: "#0B4A61",
                    fontSize: 13,
                    lineHeight: 1.5,
                  }}
                >
                  {tr("Pokud účet s tímto e-mailem existuje, přišel vám e-mail s kódem. Zadejte ho níže a nové heslo.")}
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#1e293b", marginBottom: 8 }}>
                    {tr("Kód z e-mailu")}
                  </label>
                  <input
                    type="text"
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value)}
                    placeholder={tr("Např. Ab3xY9kL2mNq")}
                    autoFocus
                    style={{
                      width: "100%",
                      padding: "16px 18px",
                      borderRadius: 12,
                      border: error ? "2px solid #ef4444" : "1px solid #e2e8f0",
                      background: "#ffffff",
                      color: "#1e293b",
                      fontSize: 15,
                      fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif",
                      outline: "none",
                      boxSizing: "border-box",
                    }}
                  />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#1e293b", marginBottom: 8 }}>
                    {tr("Nové heslo")}
                  </label>
                  <div style={{ position: "relative" }}>
                    <input
                      type={hesloVidet ? "text" : "password"}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="••••••••"
                      minLength={MIN_DELKA_HESLA}
                      style={{
                        width: "100%",
                        padding: "16px 52px 16px 18px",
                        borderRadius: 12,
                        border: "1px solid #e2e8f0",
                        background: "#ffffff",
                        color: "#1e293b",
                        fontSize: 15,
                        fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif",
                        outline: "none",
                        boxSizing: "border-box",
                      }}
                    />
                    <OkoHesla videt={hesloVidet} onPrepni={() => setHesloVidet((v) => !v)} />
                  </div>
                  <div data-pravidlo-hesla style={{ marginTop: 6, fontSize: 12, color: "#64748b" }}>{trD(PRAVIDLO_HESLA, { MIN_DELKA_HESLA })}</div>
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#1e293b", marginBottom: 8 }}>
                    {tr("Heslo znovu")}
                  </label>
                  <div style={{ position: "relative" }}>
                    <input
                      type={hesloVidet ? "text" : "password"}
                      value={newPasswordConfirm}
                      onChange={(e) => setNewPasswordConfirm(e.target.value)}
                      placeholder="••••••••"
                      minLength={MIN_DELKA_HESLA}
                      style={{
                        width: "100%",
                        padding: "16px 52px 16px 18px",
                        borderRadius: 12,
                        border: "1px solid #e2e8f0",
                        background: "#ffffff",
                        color: "#1e293b",
                        fontSize: 15,
                        fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif",
                        outline: "none",
                        boxSizing: "border-box",
                      }}
                    />
                    <OkoHesla videt={hesloVidet} onPrepni={() => setHesloVidet((v) => !v)} />
                  </div>
                </div>
                {error && (
                  <div
                    style={{
                      padding: "14px 18px",
                      borderRadius: 12,
                      background: "rgba(239, 68, 68, 0.1)",
                      border: "1px solid rgba(239, 68, 68, 0.3)",
                      color: "#b91c1c",
                      fontSize: 13,
                      fontWeight: 500,
                    }}
                  >
                    {error}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={isLoading}
                  style={{
                    width: "100%",
                    padding: "18px",
                    borderRadius: 12,
                    border: "none",
                    background: isLoading ? "#cbd5e1" : B.brand,
                    color: B.ink,
                    fontSize: 16,
                    fontWeight: 700,
                    cursor: isLoading ? "not-allowed" : "pointer",
                    opacity: isLoading ? 0.7 : 1,
                  }}
                >
                  {isLoading ? tr("Ukládám…") : tr("Nastavit heslo")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setForgotPasswordStep("email");
                    setResetCode("");
                    setNewPassword("");
                    setNewPasswordConfirm("");
                    setError("");
                  }}
                  style={{
                    background: "none",
                    border: "none",
                    color: "#64748b",
                    fontSize: 14,
                    cursor: "pointer",
                    fontWeight: 500,
                    padding: "8px 0",
                  }}
                >
                  {tr("Zpět (zadat e-mail znovu)")}
                </button>
              </form>
            ) : (
              <form onSubmit={handleForgotPasswordRequest} style={{ display: "flex", flexDirection: "column", gap: 20 }}>
                {configError && (
                  <div
                    style={{
                      padding: "14px 18px",
                      borderRadius: 12,
                      background: "rgba(239, 68, 68, 0.1)",
                      border: "1px solid rgba(239, 68, 68, 0.3)",
                      color: "#b91c1c",
                      fontSize: 13,
                      fontWeight: 500,
                    }}
                  >
                    {configError}
                  </div>
                )}
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: 13,
                      fontWeight: 600,
                      color: "#1e293b",
                      marginBottom: 8,
                    }}
                  >
                    {tr("E-mail")}
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={tr("vas@email.cz")}
                    required
                    autoFocus
                    style={{
                      width: "100%",
                      padding: "16px 18px",
                      borderRadius: 12,
                      border: error ? "2px solid #ef4444" : "1px solid #e2e8f0",
                      background: "#ffffff",
                      color: "#1e293b",
                      fontSize: 15,
                      fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif",
                      outline: "none",
                      transition: "all 0.2s ease",
                      boxShadow: error ? "0 0 0 3px rgba(239, 68, 68, 0.1)" : "none",
                    }}
                  />
                </div>
                {error && (
                  <div
                    style={{
                      padding: "14px 18px",
                      borderRadius: 12,
                      background: "rgba(239, 68, 68, 0.1)",
                      border: "1px solid rgba(239, 68, 68, 0.3)",
                      color: "#b91c1c",
                      fontSize: 13,
                      fontWeight: 500,
                    }}
                  >
                    {error}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={isLoading}
                  style={{
                    width: "100%",
                    padding: "18px",
                    borderRadius: 12,
                    border: "none",
                    background: isLoading ? "#cbd5e1" : B.brand,
                    color: B.ink,
                    fontSize: 16,
                    fontWeight: 700,
                    cursor: isLoading ? "not-allowed" : "pointer",
                    opacity: isLoading ? 0.7 : 1,
                  }}
                >
                  {isLoading ? tr("Odesílám…") : tr("Odeslat kód na e-mail")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowForgotPassword(false);
                    setError("");
                  }}
                  style={{
                    background: "none",
                    border: "none",
                    color: "#64748b",
                    fontSize: 14,
                    cursor: "pointer",
                    fontWeight: 500,
                    padding: "8px 0",
                  }}
                >
                  {tr("Zpět na přihlášení")}
                </button>
              </form>
            )}
          </>
        ) : (
        <>
        {pozvankaInfo && (
          <div
            data-karta-pozvanky
            style={{
              marginBottom: 20,
              padding: "14px 16px",
              borderRadius: 12,
              background: "rgba(46, 200, 255, 0.08)",
              border: "1px solid rgba(46, 200, 255, 0.45)",
              color: "#1e293b",
              fontSize: 13,
              lineHeight: 1.5,
            }}
          >
            <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>
              {pozvankaInfo.serviceName ? tr("Pozvánka do servisu {servis}", { servis: pozvankaInfo.serviceName }) : tr("Pozvánka do servisu v jobi")}
            </div>
            <div style={{ color: "#475569" }}>
              {nazevRolePozvanky(pozvankaInfo.role)}
              {pozvankaInfo.zve ? ` · ${tr("zve {jmeno}", { jmeno: pozvankaInfo.zve })}` : ""}
              {pozvankaInfo.expiresAt ? ` · ${tr("platí do {datum}", { datum: datumKratce(pozvankaInfo.expiresAt) })}` : ""}
            </div>
            <div style={{ marginTop: 6, color: "#475569" }}>
              {pozvankaInfo.maUcet
                ? <Tr t="Účet s adresou <strong>{email}</strong> už máte. Přihlaste se a do servisu se přidáte." strong={(o) => <strong>{o}</strong>} email={pozvankaInfo.email} />
                : <Tr t="Založte si účet s adresou <strong>{email}</strong> – po registraci budete rovnou v servisu." strong={(o) => <strong>{o}</strong>} email={pozvankaInfo.email} />}
            </div>
          </div>
        )}
        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          {configError && (
            <div
              style={{
                padding: "14px 18px",
                borderRadius: 12,
                background: "rgba(239, 68, 68, 0.1)",
                border: "1px solid rgba(239, 68, 68, 0.3)",
                color: "#b91c1c",
                fontSize: 13,
                fontWeight: 500,
              }}
            >
              {configError}
            </div>
          )}

          {isSignUp && (
            <>
              <div>
                <label
                  style={{
                    display: "block",
                    fontSize: 13,
                    fontWeight: 600,
                    color: "#1e293b",
                    marginBottom: 8,
                  }}
                >
                  {tr("E-mail")}
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={tr("vas@email.cz")}
                  autoComplete="email"
                  required
                  style={{
                    width: "100%",
                    padding: "16px 18px",
                    borderRadius: 12,
                    border: error ? "2px solid #ef4444" : "1px solid #e2e8f0",
                    background: "#ffffff",
                    color: "#1e293b",
                    fontSize: 15,
                    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif",
                    outline: "none",
                    transition: "all 0.2s ease",
                    boxShadow: error ? "0 0 0 3px rgba(239, 68, 68, 0.1)" : "none",
                  }}
                  onFocus={(e) => {
                    e.currentTarget.style.borderColor = B.accentText;
                    e.currentTarget.style.boxShadow = B.focusRing;
                  }}
                  onBlur={(e) => {
                    e.currentTarget.style.borderColor = error ? "#ef4444" : "#e2e8f0";
                    e.currentTarget.style.boxShadow = error ? "0 0 0 3px rgba(239, 68, 68, 0.1)" : "none";
                  }}
                />
              </div>
              {/*
                Kód z pozvánky je pod e-mailem a schovaný za odkazem. Dřív byl
                první věcí na obrazovce a nový zákazník, který si Jobi zakládá
                sám, nejdřív četl o kódu, který nemá a mít nemusí.

                Doplňuje se jedním směrem: z kódu e-mail, nikdy z e-mailu kód.
                Účty se zakládají bez potvrzení e-mailu, takže kód z pozvánky je
                jediný důkaz, že zprávu dostal ten, komu byla určená. Kdyby ho
                aplikace vydala každému, kdo napíše pozvaný e-mail, přidal by se
                do cizího servisu kdokoli, kdo adresu kolegy zná.
              */}
              {!ukazKod ? (
                <button
                  type="button"
                  onClick={() => setUkazKod(true)}
                  style={{
                    alignSelf: "flex-start",
                    marginTop: -8,
                    padding: "4px 0",
                    background: "none",
                    border: "none",
                    color: B.accentText,
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: "pointer",
                    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif",
                  }}
                >
                  {tr("Mám kód z pozvánky")}
                </button>
              ) : (
                <div>
                  <label
                    htmlFor="login-kod-pozvanky"
                    style={{
                      display: "block",
                      fontSize: 13,
                      fontWeight: 600,
                      color: "#1e293b",
                      marginBottom: 8,
                    }}
                  >
                    {tr("Kód z pozvánky")}
                  </label>
                  <input
                    id="login-kod-pozvanky"
                    type="text"
                    value={inviteToken}
                    autoFocus={!inviteToken}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    onChange={(e) => {
                      const newToken = e.target.value;
                      setInviteToken(newToken);
                      setPrefillError("");
                      setPozvankaServis(null);
                      setPozvankaInfo(null);
                      if (newToken.trim()) {
                        setPendingInviteToken(newToken.trim());
                      } else {
                        clearPendingInviteToken();
                      }
                    }}
                    placeholder={tr("Vložte kód z e-mailu")}
                    style={{
                      width: "100%",
                      boxSizing: "border-box",
                      padding: "16px 18px",
                      borderRadius: 12,
                      border: "1px solid #e2e8f0",
                      background: "#ffffff",
                      color: "#1e293b",
                      fontSize: 15,
                      fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif",
                      outline: "none",
                      transition: "all 0.2s ease",
                      boxShadow: "none",
                    }}
                    onFocus={(e) => {
                      e.currentTarget.style.borderColor = B.accentText;
                      e.currentTarget.style.boxShadow = B.focusRing;
                    }}
                    onBlur={(e) => {
                      e.currentTarget.style.borderColor = "#e2e8f0";
                      e.currentTarget.style.boxShadow = "none";
                    }}
                  />
                  <div aria-live="polite">
                    {prefillLoading && (
                      <div style={{ marginTop: 6, fontSize: 12, color: "#64748b" }}>{tr("Načítám pozvánku…")}</div>
                    )}
                    {prefillError && (
                      <div style={{ marginTop: 6, fontSize: 12, color: "#dc2626" }}>{prefillError}</div>
                    )}
                    {/* Načtenou pozvánku ukazuje karta nad formulářem; tohle je
                        záloha pro případ, že by karta neměla co ukázat. */}
                    {pozvankaServis !== null && !pozvankaInfo && (
                      <div
                        data-pozvanka-nactena
                        style={{
                          marginTop: 8,
                          padding: "10px 12px",
                          borderRadius: 10,
                          background: "rgba(16, 185, 129, 0.1)",
                          border: "1px solid rgba(16, 185, 129, 0.35)",
                          color: "#047857",
                          fontSize: 13,
                          fontWeight: 600,
                          lineHeight: 1.45,
                        }}
                      >
                        {textNactenePozvanky(pozvankaServis)}
                      </div>
                    )}
                  </div>
                  {pozvankaServis === null && !prefillLoading && !prefillError && (
                    <div style={{ marginTop: 6, fontSize: 12, color: "#64748b", lineHeight: 1.5 }}>
                      {tr("Kód vám přišel e-mailem od kolegy. Po vložení se pozvánka načte sama a doplní e-mail.")}{" "}
                      <button
                        type="button"
                        onClick={() => {
                          setUkazKod(false);
                          setInviteToken("");
                          setPrefillError("");
                          setPozvankaServis(null);
                          setPozvankaInfo(null);
                          clearPendingInviteToken();
                        }}
                        style={{
                          padding: 0,
                          background: "none",
                          border: "none",
                          color: B.accentText,
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: "pointer",
                          fontFamily: "inherit",
                        }}
                      >
                        {tr("Kód nemám")}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {!isSignUp && (
            <div>
              <label
                style={{
                  display: "block",
                  fontSize: 13,
                  fontWeight: 600,
                  color: "#1e293b",
                  marginBottom: 8,
                }}
              >
                {tr("E-mail")}
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={tr("vas@email.cz")}
                autoFocus
                required
                style={{
                  width: "100%",
                  padding: "16px 18px",
                  borderRadius: 12,
                  border: error ? "2px solid #ef4444" : "1px solid #e2e8f0",
                  background: "#ffffff",
                  color: "#1e293b",
                  fontSize: 15,
                  fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif",
                  outline: "none",
                  transition: "all 0.2s ease",
                  boxShadow: error ? "0 0 0 3px rgba(239, 68, 68, 0.1)" : "none",
                }}
                onFocus={(e) => {
                  e.currentTarget.style.borderColor = B.accentText;
                  e.currentTarget.style.boxShadow = B.focusRing;
                }}
                onBlur={(e) => {
                  e.currentTarget.style.borderColor = error ? "#ef4444" : "#e2e8f0";
                  e.currentTarget.style.boxShadow = error ? "0 0 0 3px rgba(239, 68, 68, 0.1)" : "none";
                }}
              />
            </div>
          )}

          <div>
            <label
              style={{
                display: "block",
                fontSize: 13,
                fontWeight: 600,
                color: "#1e293b",
                marginBottom: 8,
              }}
            >
              {tr("Heslo")}
            </label>
            <div style={{ position: "relative" }}>
              <input
                type={hesloVidet ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                aria-describedby={isSignUp ? "pravidlo-hesla" : undefined}
                required
                style={{
                  width: "100%",
                  padding: "16px 52px 16px 18px",
                  borderRadius: 12,
                  border: error ? "2px solid #ef4444" : "1px solid #e2e8f0",
                  background: "#ffffff",
                  color: "#1e293b",
                  fontSize: 15,
                  fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif",
                  outline: "none",
                  transition: "all 0.2s ease",
                  boxShadow: error ? "0 0 0 3px rgba(239, 68, 68, 0.1)" : "none",
                }}
                onFocus={(e) => {
                  e.currentTarget.style.borderColor = B.accentText;
                  e.currentTarget.style.boxShadow = B.focusRing;
                }}
                onBlur={(e) => {
                  e.currentTarget.style.borderColor = error ? "#ef4444" : "#e2e8f0";
                  e.currentTarget.style.boxShadow = error ? "0 0 0 3px rgba(239, 68, 68, 0.1)" : "none";
                }}
              />
              <OkoHesla videt={hesloVidet} onPrepni={() => setHesloVidet((v) => !v)} />
            </div>
            {isSignUp && (
              <div id="pravidlo-hesla" data-pravidlo-hesla style={{ marginTop: 6, fontSize: 12, color: "#64748b" }}>
                {trD(PRAVIDLO_HESLA, { MIN_DELKA_HESLA })}
              </div>
            )}
          </div>

          {isSignUp && (
            <div>
              <label
                style={{
                  display: "block",
                  fontSize: 13,
                  fontWeight: 600,
                  color: "#1e293b",
                  marginBottom: 8,
                }}
              >
                {tr("Heslo znovu")}
              </label>
              <div style={{ position: "relative" }}>
                <input
                  type={hesloVidet ? "text" : "password"}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                  style={{
                    width: "100%",
                    padding: "16px 52px 16px 18px",
                    borderRadius: 12,
                    border: error && password !== confirmPassword ? "2px solid #ef4444" : "1px solid #e2e8f0",
                    background: "#ffffff",
                    color: "#1e293b",
                    fontSize: 15,
                    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif",
                    outline: "none",
                    transition: "all 0.2s ease",
                    boxShadow: error && password !== confirmPassword ? "0 0 0 3px rgba(239, 68, 68, 0.1)" : "none",
                  }}
                  onFocus={(e) => {
                    e.currentTarget.style.borderColor = B.accentText;
                    e.currentTarget.style.boxShadow = B.focusRing;
                  }}
                  onBlur={(e) => {
                    e.currentTarget.style.borderColor = error && password !== confirmPassword ? "#ef4444" : "#e2e8f0";
                    e.currentTarget.style.boxShadow = error && password !== confirmPassword ? "0 0 0 3px rgba(239, 68, 68, 0.1)" : "none";
                  }}
                />
                <OkoHesla videt={hesloVidet} onPrepni={() => setHesloVidet((v) => !v)} />
              </div>
            </div>
          )}

          {!isSignUp && (
            <>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input
                    type="checkbox"
                    id="rememberMe"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    style={{
                      width: 18,
                      height: 18,
                      cursor: "pointer",
                      accentColor: B.accentText,
                    }}
                  />
                  <label
                    htmlFor="rememberMe"
                    style={{
                      fontSize: 14,
                      color: "#475569",
                      cursor: "pointer",
                      userSelect: "none",
                      fontWeight: 500,
                    }}
                  >
                    {tr("Zapamatovat přihlášení")}
                  </label>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowForgotPassword(true);
                    setError("");
                  }}
                  style={{
                    background: "none",
                    border: "none",
                    color: B.accentText,
                    fontSize: 13,
                    cursor: "pointer",
                    fontWeight: 500,
                    padding: "4px 0",
                  }}
                >
                  {tr("Zapomněl jsem heslo")}
                </button>
              </div>
            </>
          )}

          {info && (
            <div
              role="status"
              style={{
                padding: "14px 18px",
                borderRadius: 12,
                background: "rgba(16, 185, 129, 0.1)",
                border: "1px solid rgba(16, 185, 129, 0.35)",
                color: "#047857",
                fontSize: 13,
                fontWeight: 500,
                lineHeight: 1.5,
              }}
            >
              {info}
            </div>
          )}

          {neoverenyEmail && !isSignUp && (
            <button
              type="button"
              data-poslat-overeni-znovu
              onClick={posliOdkazZnovu}
              disabled={posilamOdkaz}
              style={{
                padding: "10px 14px",
                borderRadius: 10,
                border: "1px solid rgba(16, 185, 129, 0.45)",
                background: "transparent",
                color: "#047857",
                fontSize: 13,
                fontWeight: 600,
                cursor: posilamOdkaz ? "default" : "pointer",
              }}
            >
              {posilamOdkaz ? tr("Posílám…") : tr("Poslat ověřovací e-mail znovu")}
            </button>
          )}

          {error && (
            <div
              role="alert"
              style={{
                padding: "14px 18px",
                borderRadius: 12,
                background: "rgba(239, 68, 68, 0.1)",
                border: "1px solid rgba(239, 68, 68, 0.3)",
                color: "#b91c1c",
                fontSize: 13,
                display: "flex",
                alignItems: "center",
                gap: 10,
                fontWeight: 500,
              }}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
              {error}
            </div>
          )}

          {/* Only show Sign In button when NOT in signup mode */}
          {!isSignUp && (
            <button
              type="submit"
              disabled={isLoading}
              style={{
                width: "100%",
                padding: "18px",
                borderRadius: 12,
                border: "none",
                background: isLoading
                  ? "#cbd5e1"
                  : B.brand,
                color: B.ink,
                fontSize: 16,
                fontWeight: 700,
                cursor: isLoading ? "not-allowed" : "pointer",
                fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif",
                boxShadow: isLoading ? "none" : "0 1px 2px rgba(16, 24, 32, 0.12)",
                transition: "all 0.2s ease",
                opacity: isLoading ? 0.7 : 1,
                marginTop: 8,
              }}
              onMouseEnter={(e) => {
                if (!isLoading) {
                  e.currentTarget.style.transform = "translateY(-2px)";
                  e.currentTarget.style.boxShadow = "0 6px 18px rgba(46, 200, 255, 0.45)";
                }
              }}
              onMouseLeave={(e) => {
                if (!isLoading) {
                  e.currentTarget.style.transform = "translateY(0)";
                  e.currentTarget.style.boxShadow = "0 1px 2px rgba(16, 24, 32, 0.12)";
                }
              }}
            >
              {isLoading ? tr("Přihlašování...") : tr("Přihlásit se")}
            </button>
          )}

          {!isSignUp && <PrihlaseniGoogle onChyba={setError} predOdchodem={predOdchodemNaGoogle} />}
          {!isSignUp && <PrihlaseniApple onChyba={setError} oddelovac={!googleZapnuty} />}

          {/* Show Sign Up button only in signup mode */}
          {isSignUp && (
            <button
              type="submit"
              disabled={isLoading}
              style={{
                width: "100%",
                padding: "18px",
                borderRadius: 12,
                border: "none",
                background: isLoading
                  ? "#cbd5e1"
                  : B.brand,
                color: B.ink,
                fontSize: 16,
                fontWeight: 700,
                cursor: isLoading ? "not-allowed" : "pointer",
                fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif",
                boxShadow: isLoading ? "none" : "0 1px 2px rgba(16, 24, 32, 0.12)",
                transition: "all 0.2s ease",
                opacity: isLoading ? 0.7 : 1,
                marginTop: 8,
              }}
              onMouseEnter={(e) => {
                if (!isLoading) {
                  e.currentTarget.style.transform = "translateY(-2px)";
                  e.currentTarget.style.boxShadow = "0 6px 18px rgba(46, 200, 255, 0.45)";
                }
              }}
              onMouseLeave={(e) => {
                if (!isLoading) {
                  e.currentTarget.style.transform = "translateY(0)";
                  e.currentTarget.style.boxShadow = "0 1px 2px rgba(16, 24, 32, 0.12)";
                }
              }}
            >
              {isLoading ? tr("Registrace...") : tr("Registrovat se")}
            </button>
          )}

          {isSignUp && <PrihlaseniGoogle onChyba={setError} predOdchodem={predOdchodemNaGoogle} />}
        </form>

        <div style={{ marginTop: 28, textAlign: "center", paddingTop: 24, borderTop: "1px solid #e2e8f0" }}>
          <button
            type="button"
            onClick={() => {
              // Ruční volba platí i po obnovení obrazovky – odkaz už registraci nevnutí.
              zrusRegistraciZOdkazu();
              setIsSignUp(!isSignUp);
              setError("");
              setInfo("");
              setNeoverenyEmail(null);
              zapomenNavratZOvereni();
              setPrefillError("");
              if (!isSignUp) setConfirmPassword("");
            }}
            style={{
              background: "none",
              border: "none",
              color: B.accentText,
              fontSize: 14,
              cursor: "pointer",
              fontWeight: 600,
              fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif",
              transition: "all 0.2s ease",
              padding: "8px 12px",
              borderRadius: 8,
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.opacity = "0.8";
              e.currentTarget.style.background = "rgba(46, 200, 255, 0.14)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.opacity = "1";
              e.currentTarget.style.background = "transparent";
            }}
          >
            {isSignUp ? tr("Mám už účet – přihlásit se") : tr("Nemám účet – vytvořit nový")}
          </button>
        </div>
        {isSignUp && ukazKod && (
          <p style={{ margin: "12px auto 0", fontSize: 13, color: "#64748b", textAlign: "center", maxWidth: 320, lineHeight: 1.5 }}>
            {tr("Už účet máte a dostali jste kód z pozvánky? Vyplňte kód, přepněte na „Mám už účet“ a přihlaste se – do servisu se přidáte bez nové registrace.")}
          </p>
        )}
        </>
        )}
      </div>
    </div>
  );
}

// Helper functions for App.tsx
// Note: These are legacy functions. App.tsx should use AuthProvider instead.
export function isAuthenticated(): boolean {
  if (!supabase) return false;
  // Check if there's a session in localStorage (Supabase stores it there)
  try {
    // Supabase stores session in localStorage with key pattern: sb-<project-ref>-auth-token
    // We check for any key that contains 'auth-token' and 'supabase'
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.includes('supabase.auth.token') || (key.includes('auth-token') && key.includes('sb-')))) {
        const stored = localStorage.getItem(key);
        if (stored) {
          try {
            const parsed = JSON.parse(stored);
            // Check if it has access_token and it's not expired
            if (parsed?.access_token) {
              // Basic check - if expires_at exists and is in the past, return false
              if (parsed?.expires_at) {
                const expiresAt = new Date(parsed.expires_at * 1000);
                if (expiresAt > new Date()) {
                  return true;
                }
              } else {
                return true;
              }
            }
          } catch {
            // Continue checking other keys
          }
        }
      }
    }
    return false;
  } catch {
    return false;
  }
}

// Note: setAuthenticated is a no-op - authentication state is managed by Supabase
// This function exists for compatibility with App.tsx
export function setAuthenticated(_value: boolean): void {
  // Authentication state is managed by Supabase auth, not by this function
  // App.tsx should use session from useAuth hook instead
}
