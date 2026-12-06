import { useState, useEffect } from "react";
import { useAuth } from "../auth/AuthProvider";
import { getPendingInviteToken, setPendingInviteToken, clearPendingInviteToken } from "../lib/pendingInvite";
import { registraceZOdkazu, zrusRegistraciZOdkazu } from "../lib/registraceZOdkazu";
import { supabase } from "../lib/supabaseClient";
import { setRememberSession } from "../lib/authStorage";
import { prelozAuthChybu } from "../lib/authChyby";
import { ThemeLogo } from "./ThemeLogo";
import { textChybyFunkce } from "../lib/edgeFunctionError";

export function Login({ onLogin: _onLogin }: { onLogin: () => void }) {
  const { signIn, signUp, configError } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [inviteToken, setInviteToken] = useState("");
  // Odkaz z webu /servis/?registrace=1 otevře rovnou registraci (viz registraceZOdkazu).
  const [isSignUp, setIsSignUp] = useState(() => registraceZOdkazu());
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [forgotPasswordStep, setForgotPasswordStep] = useState<"email" | "code" | "done">("email");
  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newPasswordConfirm, setNewPasswordConfirm] = useState("");
  const [error, setError] = useState("");
  /*
   * Hlášky typu „účet je založený, potvrďte e-mail“ nejsou chyba a nesmí se
   * vypisovat červeně s vykřičníkem – nový zákazník to čte jako „nepovedlo se“
   * a zkouší registraci znovu (a podruhé už dostane „účet už existuje“).
   */
  const [info, setInfo] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [prefillLoading, setPrefillLoading] = useState(false);
  const [prefillError, setPrefillError] = useState("");
  const [rememberMe, setRememberMe] = useState(true);

  // Check for pending invite token
  useEffect(() => {
    const pending = getPendingInviteToken();
    if (pending) {
      setInviteToken(pending);
      setIsSignUp(true); // Auto-switch to signup if invite token exists
    }
  }, []);


  const fetchInvitePrefill = async () => {
    const token = inviteToken.trim();
    if (!token || !supabase) return;
    setPrefillError("");
    setPrefillLoading(true);
    try {
      const { data, error: fnError } = await supabase.functions.invoke("invite-info", { body: { token } });
      if (fnError) throw fnError;
      if (data?.error) throw new Error(data.error);
      if (data?.email) setEmail(data.email);
    } catch (err: any) {
      setPrefillError(await textChybyFunkce(err, "Nepodařilo načíst pozvánku"));
    } finally {
      setPrefillLoading(false);
    }
  };

  const handleForgotPasswordRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!email.trim()) {
      setError("Zadejte e-mail.");
      return;
    }
    if (!supabase) {
      setError("Aplikace není připojena.");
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
      setError(await textChybyFunkce(err, "Nepodařilo odeslat kód."));
    } finally {
      setIsLoading(false);
    }
  };

  const handleForgotPasswordConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!resetCode.trim()) {
      setError("Zadejte kód z e-mailu.");
      return;
    }
    if (newPassword.length < 6) {
      setError("Heslo musí mít alespoň 6 znaků.");
      return;
    }
    if (newPassword !== newPasswordConfirm) {
      setError("Hesla se neshodují.");
      return;
    }
    if (!supabase) {
      setError("Aplikace není připojena.");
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
      setError(await textChybyFunkce(err, "Nepodařilo změnit heslo."));
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setInfo("");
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
          setError("Hesla se neshodují.");
          setIsLoading(false);
          return;
        }
        if (password.length < 6) {
          setError("Heslo musí mít alespoň 6 znaků.");
          setIsLoading(false);
          return;
        }
        if (inviteToken.trim()) setPendingInviteToken(inviteToken.trim());
        else clearPendingInviteToken();
        const { potrebujePotvrzeni } = await signUp(email, password);
        // Když relace přišla hned, je uživatel přihlášený a App přepne na
        // další obrazovku sám – hláška „zkontrolujte e-mail“ by lhala.
        if (potrebujePotvrzeni) {
          setInfo("Účet je založený. Otevřete odkaz, který jsme vám poslali e-mailem, a pak se přihlaste.");
        }
        setIsLoading(false);
      } else {
        // Volba musí platit UŽ při přihlášení – rozhoduje, kam se relace uloží
        // (localStorage vs. sessionStorage), viz lib/authStorage.
        setRememberSession(rememberMe);
        await signIn(email, password);
        if (rememberMe) {
          localStorage.setItem("jobsheet_last_email", email);
        } else {
          localStorage.removeItem("jobsheet_last_email");
        }
      }
    } catch (err: unknown) {
      setError(prelozAuthChybu(err as Record<string, unknown>, isSignUp ? "Účet se nepodařilo založit." : "Přihlášení se nepodařilo."));
      setIsLoading(false);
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

  return (
    <div
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: "linear-gradient(135deg, #1e1b4b 0%, #312e81 25%, #4c1d95 50%, #6d28d9 75%, #8b5cf6 100%)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        zIndex: 99999,
        overflow: "hidden",
      }}
    >
      {/*
        Statická hloubka pozadí.

        Dřív tu byl canvas s 50 poletujícími částicemi a k tomu překryv,
        který navíc pulzoval a zvětšoval se. Kromě toho, že to působilo
        neklidně, se pro každou částici při KAŽDÉM snímku vytvářel nový
        radiální gradient a kreslil kruh o poloměru až 80 px – tedy
        50 gradientů a 50 výplní šedesátkrát za sekundu.

        Tři statické radiální přechody dají stejný dojem hloubky
        a nestojí po vykreslení nic.
      */}
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: "none",
          background: `
            radial-gradient(circle at 18% 42%, rgba(139, 92, 246, 0.32) 0%, transparent 55%),
            radial-gradient(circle at 82% 78%, rgba(109, 40, 217, 0.28) 0%, transparent 55%),
            radial-gradient(circle at 45% 12%, rgba(76, 29, 149, 0.22) 0%, transparent 50%)
          `,
        }}
      />

      <div
        style={{
          width: "100%",
          maxWidth: 440,
          background: "rgba(255, 255, 255, 0.95)",
          backdropFilter: "var(--blur)",
          WebkitBackdropFilter: "var(--blur)",
          borderRadius: 28,
          padding: "48px 40px",
          boxShadow: "0 25px 80px rgba(0, 0, 0, 0.4), 0 0 0 1px rgba(255, 255, 255, 0.1)",
          border: "1px solid rgba(255, 255, 255, 0.2)",
          position: "relative",
          zIndex: 1,
        }}
      >
        <div style={{ textAlign: "center", marginBottom: 36 }}>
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
              color: "#1e1b4b",
              margin: 0,
              marginBottom: 8,
              letterSpacing: "-0.02em",
            }}
          >
            jobi
          </h1>
          <p style={{ fontSize: 15, color: "#64748b", margin: 0, fontWeight: 500 }}>
            {showForgotPassword
              ? "Obnovení hesla"
              : isSignUp
                ? "Vytvořte si nový účet"
                : "Přihlaste se do systému"}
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
                  Heslo bylo změněno. Můžete se přihlásit.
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
                    border: "1px solid #8b5cf6",
                    background: "transparent",
                    color: "#8b5cf6",
                    fontSize: 15,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Zpět na přihlášení
                </button>
              </div>
            ) : forgotPasswordStep === "code" ? (
              <form onSubmit={handleForgotPasswordConfirm} style={{ display: "flex", flexDirection: "column", gap: 20 }}>
                <div
                  style={{
                    padding: "14px 18px",
                    borderRadius: 12,
                    background: "rgba(139, 92, 246, 0.08)",
                    border: "1px solid rgba(139, 92, 246, 0.3)",
                    color: "#5b21b6",
                    fontSize: 13,
                    lineHeight: 1.5,
                  }}
                >
                  Pokud účet s tímto e-mailem existuje, přišel vám e-mail s kódem. Zadejte ho níže a nové heslo.
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#1e293b", marginBottom: 8 }}>
                    Kód z e-mailu
                  </label>
                  <input
                    type="text"
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value)}
                    placeholder="Např. Ab3xY9kL2mNq"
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
                    Nové heslo
                  </label>
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Alespoň 6 znaků"
                    minLength={6}
                    style={{
                      width: "100%",
                      padding: "16px 18px",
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
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#1e293b", marginBottom: 8 }}>
                    Heslo znovu
                  </label>
                  <input
                    type="password"
                    value={newPasswordConfirm}
                    onChange={(e) => setNewPasswordConfirm(e.target.value)}
                    placeholder="••••••••"
                    minLength={6}
                    style={{
                      width: "100%",
                      padding: "16px 18px",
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
                </div>
                {error && (
                  <div
                    style={{
                      padding: "14px 18px",
                      borderRadius: 12,
                      background: "rgba(239, 68, 68, 0.1)",
                      border: "1px solid rgba(239, 68, 68, 0.3)",
                      color: "#dc2626",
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
                    background: isLoading ? "#cbd5e1" : "linear-gradient(135deg, #8b5cf6 0%, #6d28d9 100%)",
                    color: "white",
                    fontSize: 16,
                    fontWeight: 700,
                    cursor: isLoading ? "not-allowed" : "pointer",
                    opacity: isLoading ? 0.7 : 1,
                  }}
                >
                  {isLoading ? "Ukládám…" : "Nastavit heslo"}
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
                  Zpět (zadat e-mail znovu)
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
                      color: "#dc2626",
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
                    E-mail
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="vas@email.cz"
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
                      color: "#dc2626",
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
                    background: isLoading ? "#cbd5e1" : "linear-gradient(135deg, #8b5cf6 0%, #6d28d9 100%)",
                    color: "white",
                    fontSize: 16,
                    fontWeight: 700,
                    cursor: isLoading ? "not-allowed" : "pointer",
                    opacity: isLoading ? 0.7 : 1,
                  }}
                >
                  {isLoading ? "Odesílám…" : "Odeslat kód na e-mail"}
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
                  Zpět na přihlášení
                </button>
              </form>
            )}
          </>
        ) : (
        <>
        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          {configError && (
            <div
              style={{
                padding: "14px 18px",
                borderRadius: 12,
                background: "rgba(239, 68, 68, 0.1)",
                border: "1px solid rgba(239, 68, 68, 0.3)",
                color: "#dc2626",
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
                  Kód z pozvánky <span style={{ fontWeight: 500, color: "#64748b" }}>· nepovinné</span>
                </label>
                <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
                  <input
                    type="text"
                    value={inviteToken}
                    onChange={(e) => {
                      const newToken = e.target.value;
                      setInviteToken(newToken);
                      setPrefillError("");
                      if (newToken.trim()) {
                        setPendingInviteToken(newToken.trim());
                      } else {
                        clearPendingInviteToken();
                      }
                    }}
                    placeholder="Zadejte kód z e-mailu"
                    style={{
                      flex: 1,
                      // Bez toho pole nejde pod svou výchozí šířku a na mobilu
                      // vytlačilo tlačítko „Načíst pozvánku“ z karty.
                      minWidth: 0,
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
                      e.currentTarget.style.borderColor = "#8b5cf6";
                      e.currentTarget.style.boxShadow = "0 0 0 3px rgba(139, 92, 246, 0.1)";
                    }}
                    onBlur={(e) => {
                      e.currentTarget.style.borderColor = "#e2e8f0";
                      e.currentTarget.style.boxShadow = "none";
                    }}
                  />
                  <button
                    type="button"
                    onClick={fetchInvitePrefill}
                    disabled={!inviteToken.trim() || prefillLoading}
                    style={{
                      padding: "16px 18px",
                      borderRadius: 12,
                      border: "1px solid #8b5cf6",
                      background: prefillLoading ? "#e2e8f0" : "#8b5cf6",
                      color: "#fff",
                      fontWeight: 600,
                      fontSize: 14,
                      cursor: prefillLoading ? "not-allowed" : "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {prefillLoading ? "…" : "Načíst pozvánku"}
                  </button>
                </div>
                {prefillError && (
                  <div style={{ marginTop: 6, fontSize: 12, color: "#dc2626" }}>{prefillError}</div>
                )}
                <div style={{ marginTop: 6, fontSize: 12, color: "#64748b", lineHeight: 1.5 }}>
                  Máte kód od kolegy? Vyplňte ho a přidáte se do jeho servisu. Zakládáte si Jobi sami? Nechte pole prázdné – vlastní servis si založíte hned po registraci.
                </div>
              </div>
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
                  Email
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="vas@email.cz"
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
                    e.currentTarget.style.borderColor = "#8b5cf6";
                    e.currentTarget.style.boxShadow = "0 0 0 3px rgba(139, 92, 246, 0.1)";
                  }}
                  onBlur={(e) => {
                    e.currentTarget.style.borderColor = error ? "#ef4444" : "#e2e8f0";
                    e.currentTarget.style.boxShadow = error ? "0 0 0 3px rgba(239, 68, 68, 0.1)" : "none";
                  }}
                />
              </div>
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
                Email
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="vas@email.cz"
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
                  e.currentTarget.style.borderColor = "#8b5cf6";
                  e.currentTarget.style.boxShadow = "0 0 0 3px rgba(139, 92, 246, 0.1)";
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
              Heslo
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={isSignUp ? "Alespoň 6 znaků" : "••••••••"}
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
                e.currentTarget.style.borderColor = "#8b5cf6";
                e.currentTarget.style.boxShadow = "0 0 0 3px rgba(139, 92, 246, 0.1)";
              }}
              onBlur={(e) => {
                e.currentTarget.style.borderColor = error ? "#ef4444" : "#e2e8f0";
                e.currentTarget.style.boxShadow = error ? "0 0 0 3px rgba(239, 68, 68, 0.1)" : "none";
              }}
            />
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
                Heslo znovu
              </label>
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••"
                required
                style={{
                  width: "100%",
                  padding: "16px 18px",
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
                  e.currentTarget.style.borderColor = "#8b5cf6";
                  e.currentTarget.style.boxShadow = "0 0 0 3px rgba(139, 92, 246, 0.1)";
                }}
                onBlur={(e) => {
                  e.currentTarget.style.borderColor = error && password !== confirmPassword ? "#ef4444" : "#e2e8f0";
                  e.currentTarget.style.boxShadow = error && password !== confirmPassword ? "0 0 0 3px rgba(239, 68, 68, 0.1)" : "none";
                }}
              />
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
                      accentColor: "#8b5cf6",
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
                    Zapamatovat přihlášení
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
                    color: "#8b5cf6",
                    fontSize: 13,
                    cursor: "pointer",
                    fontWeight: 500,
                    padding: "4px 0",
                  }}
                >
                  Zapomněl jsem heslo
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

          {error && (
            <div
              role="alert"
              style={{
                padding: "14px 18px",
                borderRadius: 12,
                background: "rgba(239, 68, 68, 0.1)",
                border: "1px solid rgba(239, 68, 68, 0.3)",
                color: "#dc2626",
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
                  : "linear-gradient(135deg, #8b5cf6 0%, #6d28d9 100%)",
                color: "white",
                fontSize: 16,
                fontWeight: 700,
                cursor: isLoading ? "not-allowed" : "pointer",
                fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif",
                boxShadow: isLoading ? "none" : "0 8px 24px rgba(139, 92, 246, 0.4)",
                transition: "all 0.2s ease",
                opacity: isLoading ? 0.7 : 1,
                marginTop: 8,
              }}
              onMouseEnter={(e) => {
                if (!isLoading) {
                  e.currentTarget.style.transform = "translateY(-2px)";
                  e.currentTarget.style.boxShadow = "0 12px 32px rgba(139, 92, 246, 0.5)";
                }
              }}
              onMouseLeave={(e) => {
                if (!isLoading) {
                  e.currentTarget.style.transform = "translateY(0)";
                  e.currentTarget.style.boxShadow = "0 8px 24px rgba(139, 92, 246, 0.4)";
                }
              }}
            >
              {isLoading ? "Přihlašování..." : "Přihlásit se"}
            </button>
          )}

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
                  : "linear-gradient(135deg, #8b5cf6 0%, #6d28d9 100%)",
                color: "white",
                fontSize: 16,
                fontWeight: 700,
                cursor: isLoading ? "not-allowed" : "pointer",
                fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif",
                boxShadow: isLoading ? "none" : "0 8px 24px rgba(139, 92, 246, 0.4)",
                transition: "all 0.2s ease",
                opacity: isLoading ? 0.7 : 1,
                marginTop: 8,
              }}
              onMouseEnter={(e) => {
                if (!isLoading) {
                  e.currentTarget.style.transform = "translateY(-2px)";
                  e.currentTarget.style.boxShadow = "0 12px 32px rgba(139, 92, 246, 0.5)";
                }
              }}
              onMouseLeave={(e) => {
                if (!isLoading) {
                  e.currentTarget.style.transform = "translateY(0)";
                  e.currentTarget.style.boxShadow = "0 8px 24px rgba(139, 92, 246, 0.4)";
                }
              }}
            >
              {isLoading ? "Registrace..." : "Registrovat se"}
            </button>
          )}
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
              setPrefillError("");
              if (!isSignUp) setConfirmPassword("");
            }}
            style={{
              background: "none",
              border: "none",
              color: "#8b5cf6",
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
              e.currentTarget.style.background = "rgba(139, 92, 246, 0.1)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.opacity = "1";
              e.currentTarget.style.background = "transparent";
            }}
          >
            {isSignUp ? "Mám už účet – přihlásit se" : "Nemám účet – vytvořit nový"}
          </button>
        </div>
        {isSignUp && (
          <p style={{ marginTop: 12, fontSize: 13, color: "var(--muted)", textAlign: "center", maxWidth: 320 }}>
            Už účet máte a dostali jste kód z pozvánky? Vyplňte kód, přepněte na „Mám už účet“ a přihlaste se – do servisu se přidáte bez nové registrace.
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
