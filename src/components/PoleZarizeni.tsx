/**
 * Typ zařízení a jeho vlastní pole (E1 + E2) – příjem i úprava zakázky.
 *
 * Definice polí je v nastavení servisu (config.typyZarizeni), hodnoty
 * v tickets.device_fields i s názvem, typem a jednotkou z doby zápisu.
 * Povinné pole nikdy neblokuje příjem: vždy jde zaškrtnout „zákazník neví“.
 */
import type React from "react";
import { useState } from "react";
import {
  chybyHodnot,
  hodnotaZVstupu,
  poleViditelnePriPrijmu,
  type HodnotyPoli,
  type PoleZarizeni,
  type TypZarizeni,
} from "../../supabase/functions/_shared/obory";
import { tr, trD, trText } from "../i18n/preklad";

const stylPole: React.CSSProperties = {
  width: "100%",
  padding: "9px 11px",
  borderRadius: 10,
  border: "1px solid var(--border)",
  background: "var(--panel)",
  color: "var(--text)",
  fontSize: 13,
  boxSizing: "border-box",
};
const stylPopisku: React.CSSProperties = { fontSize: 12, fontWeight: 600, color: "var(--muted)", marginBottom: 4 };

/** Chyby vrací sdílená `chybyHodnot` (server i aplikace) česky; tady jsou kvůli slovníku a překládají se při zobrazení. */
export const CHYBY_HODNOT = [
  trText("Vyplňte, nebo zaškrtněte „zákazník neví“."),
  trText("Zadejte číslo."),
  trText("Zadejte datum."),
  trText("Vyberte ano, nebo ne."),
  trText("Vyberte z nabídky."),
  trText("Nejvýš 500 znaků."),
];

/** Výběr typu zařízení (archivované typy se nenabízejí, zvolený zůstává vidět). */
export function VyberTypuZarizeni({ typy, hodnota, onZmena }: {
  typy: TypZarizeni[];
  hodnota: string | null | undefined;
  onZmena: (typId: string | null) => void;
}) {
  const nabidka = typy.filter((t) => !t.archivovano || t.id === hodnota);
  if (nabidka.length === 0) return null;
  return (
    <div role="radiogroup" aria-label={tr("Typ zařízení")} style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
      {nabidka.map((t) => {
        const on = t.id === hodnota;
        return (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onZmena(on ? null : t.id)}
            title={on ? tr("Zrušit výběr typu") : tr("Typ zařízení: {nazev}", { nazev: t.nazev })}
            style={{
              padding: "5px 11px",
              borderRadius: 999,
              border: `1px solid ${on ? "var(--accent)" : "var(--border)"}`,
              background: on ? "var(--accent-soft)" : "var(--panel)",
              color: on ? "var(--accent-citelny, var(--accent))" : "var(--text)",
              fontSize: 12,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {t.archivovano ? tr("{nazev} (archiv)", { nazev: t.nazev }) : t.nazev}
          </button>
        );
      })}
    </div>
  );
}

function hodnotaProVstup(p: PoleZarizeni, hodnoty: HodnotyPoli): string {
  const h = hodnoty[p.id];
  if (!h || h.neznamo || h.v === null || h.v === undefined) return "";
  // bez-prekladu: hodnota voleb výběru, ne text
  if (typeof h.v === "boolean") return h.v ? "ano" : "ne";
  return String(h.v);
}

/**
 * Formulář polí daného typu. Ukazuje i archivovaná pole, která už mají
 * hodnotu (jen ke čtení), aby úprava staré zakázky nic neschovala.
 */
export function FormularPoliZarizeni({ typ, hodnoty, onZmena, ukazChyby = false, idPrefix }: {
  typ: TypZarizeni | undefined;
  hodnoty: HodnotyPoli;
  onZmena: (hodnoty: HodnotyPoli) => void;
  ukazChyby?: boolean;
  idPrefix: string;
}) {
  // Rozepsaná čísla („12,“) drží formulář zvlášť, uložená hodnota je číslo.
  const [rozepsano, setRozepsano] = useState<Record<string, string>>({});
  if (!typ) return null;
  const chyby = ukazChyby ? chybyHodnot(typ, hodnoty) : {};
  const pole = typ.pole.filter((p) => (p.archivovano ? hodnoty[p.id] !== undefined : poleViditelnePriPrijmu(p, hodnoty)));
  if (pole.length === 0) return null;

  const nastav = (p: PoleZarizeni, vstup: string | boolean | null, neznamo = false) => {
    const dalsi = { ...hodnoty };
    const h = hodnotaZVstupu(p, vstup, neznamo);
    if (h) dalsi[p.id] = h;
    else delete dalsi[p.id];
    // Pole, jehož podmínka přestala platit, se vyčistí, ať se neuloží skrytá hodnota.
    for (const q of typ.pole) if (q.kdyz && dalsi[q.id] && !poleViditelnePriPrijmu(q, dalsi)) delete dalsi[q.id];
    onZmena(dalsi);
  };

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))", gap: 10 }}>
      {pole.map((p) => {
        const id = `${idPrefix}-${p.id}`;
        const h = hodnoty[p.id];
        const neznamo = !!h?.neznamo;
        const chyba = chyby[p.id];
        const jenCteni = !!p.archivovano;
        const okraj = chyba ? "1px solid #dc2626" : stylPole.border;
        const spolecne = { id, disabled: neznamo || jenCteni, "aria-invalid": chyba ? true : undefined, style: { ...stylPole, border: okraj, opacity: neznamo ? 0.55 : 1 } } as const;
        let vstup: React.ReactNode;
        if (p.typ === "vyber") {
          const moznosti = p.moznosti ?? [];
          const aktualni = hodnotaProVstup(p, hodnoty);
          vstup = (
            <select {...spolecne} value={aktualni} onChange={(e) => nastav(p, e.target.value || null)}>
              <option value="">—</option>
              {moznosti.map((m) => <option key={m} value={m}>{m}</option>)}
              {aktualni && !moznosti.includes(aktualni) && <option value={aktualni}>{aktualni}</option>}
            </select>
          );
        } else if (p.typ === "ano_ne") {
          vstup = (
            <select {...spolecne} value={hodnotaProVstup(p, hodnoty)} onChange={(e) => nastav(p, e.target.value === "" ? null : e.target.value === "ano")}>
              <option value="">—</option>
              <option value="ano">{tr("Ano")}</option>
              <option value="ne">{tr("Ne")}</option>
            </select>
          );
        } else if (p.typ === "datum") {
          vstup = <input {...spolecne} type="date" value={hodnotaProVstup(p, hodnoty)} onChange={(e) => nastav(p, e.target.value || null)} />;
        } else if (p.typ === "cislo") {
          const text = rozepsano[p.id] ?? hodnotaProVstup(p, hodnoty).replace(".", ",");
          vstup = (
            <div style={{ position: "relative" }}>
              <input
                {...spolecne}
                inputMode="decimal"
                value={text}
                onChange={(e) => { setRozepsano((r) => ({ ...r, [p.id]: e.target.value })); nastav(p, e.target.value); }}
                onBlur={() => setRozepsano((r) => { const { [p.id]: _, ...zbytek } = r; return zbytek; })}
                style={{ ...spolecne.style, paddingRight: p.jednotka ? 44 : stylPole.padding as number }}
              />
              {p.jednotka && <span style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", fontSize: 12, color: "var(--muted)", pointerEvents: "none" }}>{p.jednotka}</span>}
            </div>
          );
        } else {
          vstup = (
            <input
              {...spolecne}
              value={hodnotaProVstup(p, hodnoty)}
              maxLength={500}
              autoComplete={p.citlive ? "off" : undefined}
              onChange={(e) => nastav(p, e.target.value)}
            />
          );
        }
        return (
          <div key={p.id}>
            <label htmlFor={id} style={{ ...stylPopisku, display: "flex", gap: 6, alignItems: "baseline" }}>
              <span>{h?.n && h.n !== p.nazev ? h.n : p.nazev}{p.povinne && !jenCteni ? " *" : ""}</span>
              {p.citlive && <span title={tr("Jen interně: nejde do portálu, na doklady ani do hledání")} style={{ fontWeight: 500, fontSize: 11 }}>· {tr("jen interně")}</span>}
              {jenCteni && <span style={{ fontWeight: 500, fontSize: 11 }}>· {tr("archivované")}</span>}
            </label>
            {vstup}
            {p.povinne && !jenCteni && (
              <label style={{ display: "inline-flex", gap: 6, alignItems: "center", marginTop: 4, fontSize: 12, color: "var(--muted)", cursor: "pointer" }}>
                <input type="checkbox" checked={neznamo} onChange={(e) => nastav(p, null, e.target.checked)} />
                {tr("Zákazník neví")}
              </label>
            )}
            {chyba && <div role="alert" style={{ marginTop: 4, fontSize: 12, color: "var(--danger-text)" }}>{trD(chyba)}</div>}
          </div>
        );
      })}
    </div>
  );
}
