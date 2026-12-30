import { srozumitelnaChyba } from "../lib/srozumitelnaChyba";
import { useState, type FormEvent } from "react";
import { supabase } from "../lib/supabaseClient";
import { overPrihlaseniKodem, jePlatnyKod } from "../lib/mfa";
import { odhlasitTotoZarizeni } from "../lib/odhlaseni";
import { B, KARTA, OBAL, PISMO } from "./vstupniVzhled";
import { ThemeLogo } from "./ThemeLogo";
import { tr } from "../i18n/preklad";

/**
 * Druhý krok přihlášení: kód z ověřovací aplikace.
 *
 * Ukazuje se, když heslo (nebo Google / Apple) prošlo a účet má zapnuté dvoufázové
 * ověření (AuthProvider → `cekaNaKod`). Do aplikace se pustí až relace aal2.
 */
export function OvereniKodem({ email }: { email: string | null }) {
  const [kod, setKod] = useState("");
  const [chyba, setChyba] = useState("");
  const [pracuje, setPracuje] = useState(false);
  const [napoveda, setNapoveda] = useState(false);

  const odeslat = async (e: FormEvent) => {
    e.preventDefault();
    setChyba("");
    if (!supabase) return;
    if (!jePlatnyKod(kod)) {
      setChyba(tr("Kód má šest číslic."));
      return;
    }
    setPracuje(true);
    try {
      await overPrihlaseniKodem(supabase, kod);
      // AuthProvider dostane novou relaci (aal2) a pustí aplikaci sám.
    } catch (err) {
      setChyba(err instanceof Error ? srozumitelnaChyba(err.message) : tr("Kód se nepodařilo ověřit."));
      setKod("");
    } finally {
      setPracuje(false);
    }
  };

  const pole = {
    width: "100%",
    padding: "16px 18px",
    borderRadius: 12,
    border: chyba ? "2px solid #ef4444" : "1px solid #e2e8f0",
    background: "#ffffff",
    color: "#1e293b",
    fontSize: 22,
    letterSpacing: 8,
    textAlign: "center" as const,
    fontFamily: PISMO,
    outline: "none",
    boxSizing: "border-box" as const,
  };

  return (
    <div style={{ ...OBAL, zIndex: 99999 }}>
      <div style={KARTA} data-overeni-kodem data-svetla-karta>
        <div style={{ textAlign: "center", marginBottom: 24 }}>
          <div style={{ margin: "0 auto 16px", display: "flex", justifyContent: "center" }}>
            <ThemeLogo size={56} />
          </div>
          <h1 style={{ fontSize: 24, fontWeight: 800, color: B.ink, margin: "0 0 8px" }}>{tr("Dvoufázové ověření")}</h1>
          <p style={{ fontSize: 14, color: B.text3, margin: 0, lineHeight: 1.5 }}>
            {email
              ? tr("Otevřete ověřovací aplikaci a opište šestimístný kód pro Jobi ({email}).", { email })
              : tr("Otevřete ověřovací aplikaci a opište šestimístný kód pro Jobi.")}
          </p>
        </div>
        <form onSubmit={odeslat} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            autoFocus
            required
            aria-label={tr("Kód z ověřovací aplikace")}
            placeholder="000000"
            value={kod}
            onChange={(e) => setKod(e.target.value.replace(/\D/g, "").slice(0, 6))}
            disabled={pracuje}
            style={pole}
          />
          {chyba && (
            <div role="alert" style={{ padding: "12px 16px", borderRadius: 12, background: "rgba(239, 68, 68, 0.1)", border: "1px solid rgba(239, 68, 68, 0.3)", color: "#b91c1c", fontSize: 13, fontWeight: 500 }}>
              {chyba}
            </div>
          )}
          <button
            type="submit"
            disabled={pracuje || kod.length !== 6}
            style={{ width: "100%", padding: 16, borderRadius: 12, border: "none", background: pracuje || kod.length !== 6 ? "#cbd5e1" : B.brand, color: B.ink, fontSize: 16, fontWeight: 700, cursor: pracuje ? "wait" : "pointer" }}
          >
            {pracuje ? tr("Ověřuji…") : tr("Ověřit a pokračovat")}
          </button>
        </form>
        <div style={{ marginTop: 20, display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <button type="button" onClick={() => setNapoveda((v) => !v)} style={{ background: "none", border: "none", padding: 0, color: B.accentText, fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
            {tr("Nemám telefon u sebe")}
          </button>
          <button type="button" onClick={() => void odhlasitTotoZarizeni()} style={{ background: "none", border: "none", padding: 0, color: B.text3, fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
            {tr("Odhlásit se")}
          </button>
        </div>
        {napoveda && (
          <div style={{ marginTop: 12, padding: "12px 16px", borderRadius: 12, background: B.soft, color: "#0B4A61", fontSize: 13, lineHeight: 1.5 }}>
            {tr("Máte-li nastavené záložní zařízení, opište kód z něj – funguje stejně. Když nemáte ani to, napište z e-mailu svého účtu na info@appjobi.com. Po ověření totožnosti dvoufázové ověření vypneme a v profilu si ho zapnete znovu.")}
          </div>
        )}
      </div>
    </div>
  );
}
