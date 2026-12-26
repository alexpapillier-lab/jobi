import { useEffect, useState } from "react";
import { poskytovatelZapnuty, spustOAuth } from "../lib/prihlaseniOAuth";
import { B } from "./vstupniVzhled";
import { tr } from "../i18n/preklad";

/**
 * „Pokračovat přes Google“ (Supabase provider `google`).
 *
 * Ukáže se na webu (appjobi.com/servis, servisadmin) i v aplikaci, a to jen
 * když je Google v Supabase Auth zapnutý (`/auth/v1/settings` →
 * `external.google`). Dokud ho majitel nenastaví, obrazovka se nemění.
 * Tok (web přesměrováním, aplikace přes prohlížeč a odkaz jobi://prihlaseni)
 * je v lib/prihlaseniOAuth.ts.
 *
 * Propojení s existujícím účtem: Supabase připojí Google k účtu se stejným
 * e-mailem (Google posílá ověřený e-mail), takže nevznikne druhý prázdný účet.
 *
 * `predOdchodem` dovolí přihlašovací obrazovce uložit rozepsaný kód pozvánky
 * (lib/pendingInvite) – přežije přesměrování a App ho po přihlášení přijme.
 */
export function PrihlaseniGoogle({
  onChyba,
  predOdchodem,
  oddelovac = true,
}: {
  onChyba: (zprava: string) => void;
  predOdchodem?: () => void;
  /** Čára „nebo“ nad tlačítkem (bez ní, když nad ním už je jiné tlačítko). */
  oddelovac?: boolean;
}) {
  const [zapnuty, setZapnuty] = useState(false);
  const [pracuje, setPracuje] = useState(false);

  useEffect(() => {
    let zruseno = false;
    void poskytovatelZapnuty("google").then((z) => { if (!zruseno) setZapnuty(z); });
    return () => { zruseno = true; };
  }, []);

  if (!zapnuty) return null;

  const pokracovat = async () => {
    setPracuje(true);
    predOdchodem?.();
    const chyba = await spustOAuth("google");
    // Web: při úspěchu prohlížeč odchází na Google, sem se vrací jen chyba.
    // Aplikace: přihlášení pokračuje v prohlížeči, tlačítko se uvolní.
    if (chyba) onChyba(chyba);
    setPracuje(false);
  };

  return (
    <div data-prihlaseni-google style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {oddelovac && (
        <div style={{ display: "flex", alignItems: "center", gap: 12, color: B.text3, fontSize: 12 }}>
          <span style={{ flex: 1, height: 1, background: B.line }} />
          {tr("nebo")}
          <span style={{ flex: 1, height: 1, background: B.line }} />
        </div>
      )}
      <button
        type="button"
        onClick={() => void pokracovat()}
        disabled={pracuje}
        style={{
          width: "100%",
          padding: "14px",
          borderRadius: 12,
          border: "1px solid #DADCE0",
          background: "#FFFFFF",
          color: "#1F1F1F",
          fontSize: 15,
          fontWeight: 600,
          cursor: pracuje ? "wait" : "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 10,
        }}
      >
        <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
          <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
          <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
          <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
          <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
        </svg>
        {pracuje ? tr("Otevírám Google…") : tr("Pokračovat přes Google")}
      </button>
    </div>
  );
}
