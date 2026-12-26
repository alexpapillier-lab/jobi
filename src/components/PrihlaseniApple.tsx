import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { adresaNavratu, appleZapnuty } from "../lib/prihlaseniApple";
import { isWeb } from "../lib/platform";
import { B } from "./vstupniVzhled";
import { tr } from "../i18n/preklad";
import { Tr } from "../i18n/Tr";

/**
 * „Přihlásit se přes Apple“ (Supabase provider `apple`).
 *
 * Tlačítko se ukáže jen ve webové verzi a jen když je Apple v Supabase Auth
 * zapnutý (`/auth/v1/settings` → `external.apple`). Dokud ho majitel
 * nenastaví (docs/PRIHLASENI_APPLE.md), přihlašovací obrazovka se nemění.
 *
 * Propojení s existujícím účtem: Supabase sám připojí Apple k účtu se stejným
 * e-mailem, takže nevznikne druhý účet. Platí to jen tehdy, když Apple pošle
 * skutečný e-mail – při „Skrýt můj e-mail“ přijde adresa
 * …@privaterelay.appleid.com a vznikl by nový prázdný účet. Proto to tlačítko
 * říká předem.
 */

export function PrihlaseniApple({ onChyba, oddelovac = true }: { onChyba: (zprava: string) => void; oddelovac?: boolean }) {
  const [zapnuty, setZapnuty] = useState(false);
  const [pracuje, setPracuje] = useState(false);

  useEffect(() => {
    if (!isWeb()) return;
    let zruseno = false;
    void appleZapnuty().then((z) => { if (!zruseno) setZapnuty(z); });
    return () => { zruseno = true; };
  }, []);

  if (!zapnuty) return null;

  const prihlasit = async () => {
    if (!supabase) return;
    setPracuje(true);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "apple",
      options: { redirectTo: adresaNavratu(), scopes: "name email" },
    });
    // Při úspěchu prohlížeč odchází na Apple; sem se vrací jen chyba.
    if (error) {
      setPracuje(false);
      onChyba(tr("Přihlášení přes Apple se nepodařilo spustit. Zkuste to znovu nebo se přihlaste e-mailem."));
    }
  };

  return (
    <div data-prihlaseni-apple style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {oddelovac && (
        <div style={{ display: "flex", alignItems: "center", gap: 12, color: B.text3, fontSize: 12 }}>
          <span style={{ flex: 1, height: 1, background: B.line }} />
          {tr("nebo")}
          <span style={{ flex: 1, height: 1, background: B.line }} />
        </div>
      )}
      <button
        type="button"
        onClick={() => void prihlasit()}
        disabled={pracuje}
        style={{
          width: "100%",
          padding: "14px",
          borderRadius: 12,
          border: "none",
          background: "#000000",
          color: "#ffffff",
          fontSize: 15,
          fontWeight: 600,
          cursor: pracuje ? "wait" : "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
        }}
      >
        <svg width="16" height="19" viewBox="0 0 814 1000" aria-hidden="true" fill="currentColor">
          <path d="M788 341c-6 4-108 62-108 190 0 148 130 200 134 202-1 3-21 72-69 142-43 62-88 124-156 124s-86-40-164-40c-77 0-104 41-167 41s-106-58-156-128C44 790 0 671 0 557c0-182 118-278 235-278 62 0 113 41 152 41 37 0 95-43 166-43 27 0 124 2 188 64zM554 171c29-35 50-83 50-131 0-7-1-13-2-19-47 2-104 32-138 72-27 30-52 78-52 127 0 7 1 15 2 17 3 1 8 1 12 1 43 0 97-29 128-67z" />
        </svg>
        {pracuje ? tr("Přesměrovávám na Apple…") : tr("Přihlásit se přes Apple")}
      </button>
      <div style={{ fontSize: 12, color: B.text3, lineHeight: 1.5 }}>
        <Tr t="Máte už účet s e-mailem? U Apple zvolte <b>Sdílet můj e-mail</b> se stejnou adresou a přihlásíte se do něj. Se skrytým e-mailem by vznikl nový prázdný účet." b={(o) => <b>{o}</b>} />
      </div>
    </div>
  );
}
