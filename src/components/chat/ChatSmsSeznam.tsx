import { useMemo } from "react";
import { popisZakazkySms, rozdelSmsProChat } from "../../lib/chatSms";
import { barvaKolecka, casVSeznamu, inicialy, jeHovor, jmenoRadku, nahledZpravy, posledniNedorucena, type SmsPrehledRadek } from "../../lib/smsPrehled";
import { PhoneIcon } from "../icons";
import { tr } from "../../i18n/preklad";

/**
 * Seznam SMS konverzací se zákazníky v chatu týmu („Zákazníci – SMS“).
 * Nahoře konverzace s novou odpovědí zákazníka, pod nimi ostatní podle
 * poslední zprávy. Řádky jsou z `sms_prehled` – co uživatel nesmí vidět
 * (zakázka cizí pobočky), databáze vůbec nevrátí.
 */

export type ChatSmsSeznamProps = {
  radky: SmsPrehledRadek[];
  nacitam: boolean;
  chyba: boolean;
  vybranyId: string | null;
  zvyraznitVybrany: boolean;
  onVyber: (r: SmsPrehledRadek) => void;
};

function PocetSms({ n }: { n: number }) {
  if (n <= 0) return null;
  return (
    <span
      aria-hidden="true"
      style={{ minWidth: 18, height: 18, padding: "0 5px", borderRadius: 999, background: "var(--success-strong)", color: "#fff", fontSize: 10.5, fontWeight: 800, display: "inline-flex", alignItems: "center", justifyContent: "center", lineHeight: 1, boxSizing: "border-box", flex: "0 0 auto" }}
    >
      {n > 99 ? "99+" : n}
    </span>
  );
}

const nadpisSkupiny = { fontSize: "var(--text-xs)", color: "var(--muted)", fontWeight: 800, textTransform: "uppercase" as const, letterSpacing: 0.4, padding: "10px 8px 2px" };

export function ChatSmsSeznam({ radky, nacitam, chyba, vybranyId, zvyraznitVybrany, onVyber }: ChatSmsSeznamProps) {
  const skupiny = useMemo(() => {
    const s = rozdelSmsProChat(radky);
    return [
      { nazev: tr("Nová odpověď"), polozky: s.nove },
      { nazev: s.nove.length ? tr("Ostatní") : "", polozky: s.ostatni },
    ];
  }, [radky]);

  if (radky.length === 0) {
    return (
      <div style={{ color: chyba ? "var(--danger-text)" : "var(--muted)", fontSize: "var(--text-sm)", textAlign: "center", padding: "24px 12px" }}>
        {nacitam ? tr("Načítám…") : chyba ? tr("SMS konverzace se nepodařilo načíst.") : tr("Zatím žádné SMS se zákazníky.")}
      </div>
    );
  }

  return (
    <div role="listbox" aria-label={tr("SMS konverzace se zákazníky")} data-chat-sms-seznam style={{ display: "flex", flexDirection: "column", padding: "4px 6px 8px" }}>
      {skupiny.map((s) =>
        s.polozky.length === 0 ? null : (
          <div key={s.nazev || "vse"} role="group" aria-label={s.nazev || tr("Konverzace")}>
            {s.nazev && <div style={nadpisSkupiny}>{s.nazev}</div>}
            {s.polozky.map((r) => {
              const jmeno = jmenoRadku(r);
              const nep = r.neprectene > 0;
              const nedorucena = posledniNedorucena(r);
              return (
                <button
                  key={r.id}
                  type="button"
                  role="option"
                  aria-selected={r.id === vybranyId}
                  aria-label={`${jmeno}, ${popisZakazkySms(r)}${nep ? tr(", {pocet} nepřečtených", { pocet: r.neprectene }) : ""}`}
                  data-sms-konverzace={r.id}
                  onClick={() => onVyber(r)}
                  style={{ display: "flex", alignItems: "center", gap: 9, width: "100%", textAlign: "left", border: "none", borderRadius: 10, padding: "7px 8px", margin: "1px 0", background: zvyraznitVybrany && r.id === vybranyId ? "var(--accent-soft)" : "transparent", color: "var(--text)", cursor: "pointer", font: "inherit" }}
                >
                  <span aria-hidden="true" style={{ width: 30, height: 30, borderRadius: "50%", background: barvaKolecka(r.id), color: "#fff", fontSize: 11, fontWeight: 800, display: "inline-flex", alignItems: "center", justifyContent: "center", flex: "0 0 auto" }}>
                    {inicialy(r.zobrazene_jmeno ?? r.customer_name)}
                  </span>
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span style={{ display: "flex", justifyContent: "space-between", gap: 6, alignItems: "baseline" }}>
                      <span style={{ fontWeight: nep ? 900 : 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{jmeno}</span>
                      <span style={{ fontSize: 11, color: "var(--muted)", flex: "0 0 auto" }}>{casVSeznamu(r.posledni_at ?? r.updated_at)}</span>
                    </span>
                    <span style={{ display: "block", fontSize: 11.5, color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{popisZakazkySms(r)}</span>
                    <span style={{ display: "block", fontSize: 12.5, color: nedorucena ? "var(--danger-text)" : nep ? "var(--text)" : "var(--muted)", fontWeight: nep ? 700 : 400, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {nedorucena ? tr("⚠ Nedoručeno · ") : ""}
                      {jeHovor({ druh: r.posledni_druh }) && <span aria-hidden="true" style={{ color: "var(--danger)", marginRight: 4, display: "inline-block", verticalAlign: "-1px" }}><PhoneIcon size={12} /></span>}
                      {nahledZpravy(r, 90)}
                    </span>
                  </span>
                  <PocetSms n={r.neprectene} />
                </button>
              );
            })}
          </div>
        )
      )}
    </div>
  );
}
