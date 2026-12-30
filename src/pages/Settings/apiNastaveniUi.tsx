import type { CSSProperties, ReactNode } from "react";
import { showToast } from "../../components/Toast";
import { zkopirovat } from "../../lib/schranka";
import { supabase, supabaseUrl, supabaseAnonKey, supabaseFetch } from "../../lib/supabaseClient";
import { tr } from "../../i18n/preklad";
import { jazyk } from "../../i18n/jazyk";
import { datumCasText } from "../../i18n/format";

/** Sdílené kousky záložek Nastavení → Jobi Web a API. */

export const stylKod: CSSProperties = {
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
  fontSize: 12, background: "var(--panel-2)", padding: "10px 12px",
  borderRadius: 8, border: "1px solid var(--border)",
  overflowX: "auto", whiteSpace: "pre-wrap", wordBreak: "break-all", margin: 0,
};
export const stylPopis: CSSProperties = { fontSize: 13, color: "var(--muted)", lineHeight: 1.6, margin: "0 0 10px" };
export const stylChyba = "var(--danger-text)";

export async function zkopiruj(text: string): Promise<void> {
  try {
    if (!(await zkopirovat(text))) throw new Error(tr("Zápis do schránky se nepovedl"));
    showToast(tr("Zkopírováno"), "success");
  } catch {
    showToast(tr("Kopírování se nepodařilo, označte text ručně."), "error");
  }
}

export function kdy(x: string | null): string {
  if (!x) return tr("nikdy");
  return jazyk() === "cs" ? datumCasText(new Date(x), { dateStyle: "short", timeStyle: "short" })
    : datumCasText(new Date(x), { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** Nadpis karty s popisem a stavem vpravo. */
export function HlavickaKarty({ title, description, right }: { title: ReactNode; description?: ReactNode; right?: ReactNode }) {
  return (
    <div style={{ marginBottom: "var(--space-3)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--space-2)", flexWrap: "wrap" }}>
        <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)" }}>{title}</div>
        {right}
      </div>
      {description ? <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginTop: 2, lineHeight: 1.5 }}>{description}</div> : null}
    </div>
  );
}

export type DruhStavu = "ok" | "pozor" | "vypnuto";

/** Štítek stavu: zelený (zapnuto), oranžový (chybí nastavení), šedý (vypnuto / mimo tarif). */
export function Stav({ druh, children }: { druh: DruhStavu; children: ReactNode }) {
  const barva = druh === "ok" ? "var(--accent)" : druh === "pozor" ? "#d97706" : "var(--muted)";
  const pismo = druh === "ok" ? "var(--accent-pismo, var(--accent))" : druh === "pozor" ? "var(--warning-text)" : "var(--muted)";
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: pismo, padding: "3px 10px", borderRadius: 999, border: `1px solid ${druh === "vypnuto" ? "var(--border)" : barva}`, whiteSpace: "nowrap" }}>
      <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: "50%", background: druh === "vypnuto" ? "transparent" : barva, border: `1.5px solid ${barva}` }} />
      {children}
    </span>
  );
}

/** Blok kódu s tlačítkem Kopírovat. */
export function KodKeZkopirovani({ kod, popisek, dalsi }: { kod: string; popisek?: string; dalsi?: ReactNode }) {
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <pre style={stylKod}>{kod}</pre>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Tlacitko onClick={() => void zkopiruj(kod)}>{popisek ?? tr("Kopírovat kód")}</Tlacitko>
        {dalsi}
      </div>
    </div>
  );
}

export function Tlacitko({ children, onClick, disabled, hlavni, dataTour }: { children: ReactNode; onClick: () => void; disabled?: boolean; hlavni?: boolean; dataTour?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-tour={dataTour}
      style={{
        padding: "8px 14px", borderRadius: 10,
        border: `1px solid ${hlavni ? "var(--accent)" : "var(--border)"}`,
        background: hlavni ? "var(--accent)" : "var(--panel)", color: hlavni ? "var(--accent-fg)" : "var(--text)", fontWeight: 600,
        fontFamily: "inherit", fontSize: 13,
        cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.6 : 1,
      }}
    >
      {children}
    </button>
  );
}

/** Odkaz vzhledem jako tlačítko – otevírá se v novém panelu, takže jde i prostředním tlačítkem. */
export function OdkazTlacitko({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      style={{
        display: "inline-flex", alignItems: "center", padding: "8px 14px", borderRadius: 10,
        border: "1px solid var(--border)", background: "var(--panel-2)", color: "var(--text)",
        fontSize: 13, fontWeight: 600, textDecoration: "none",
      }}
    >
      {children}
    </a>
  );
}

/** Volání edge funkce api-tokens-manage (seznam, vytvoření a odvolání tokenu). */
export async function volejSpravuTokenu(telo: Record<string, unknown>) {
  if (!supabase || !supabaseAnonKey) return { stav: 0, data: { error: tr("Chybí konfigurace Supabase") } };
  // refreshSession stejně jako v EntitlementsPanel – v desktopu getSession()
  // často vrátí prošlý token a funkce pak odpoví 401.
  const { data: obnovena } = await supabase.auth.refreshSession();
  const jwt = obnovena?.session?.access_token
    ?? (await supabase.auth.getSession()).data?.session?.access_token;
  if (!jwt) return { stav: 401, data: { error: tr("Nejste přihlášeni") } };

  const r = await supabaseFetch(`${supabaseUrl}/functions/v1/api-tokens-manage`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${jwt}`,
      apikey: supabaseAnonKey,
    },
    body: JSON.stringify(telo),
  });
  return { stav: r.status, data: await r.json().catch(() => ({})) };
}
