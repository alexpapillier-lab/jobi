import { useMemo } from "react";
import { casVPrehledu, nahledPosledni, type Kanal, type PrehledKanalu } from "../../lib/chat";
import { BellOffIcon, HashIcon, PinIcon } from "../icons";
import { Znak } from "../Znak";
import { Avatar } from "./ChatZprava";
import { tr } from "../../i18n/preklad";

/**
 * Seznam konverzací chatu: kanál servisu, pobočky a lidé, u každé poslední
 * zpráva, čas a počet nepřečtených (modře „@“, když mě někdo zmínil).
 *
 * Na širokém panelu je vlevo pořád vidět; na úzkém panelu a na telefonu
 * nahrazuje vlákno (klik na konverzaci ho otevře). Lidé jsou seřazení podle
 * poslední zprávy – s kým si píšu, je nahoře.
 */

export type ChatKonverzaceProps = {
  kanaly: Kanal[];
  prehled: Record<string, PrehledKanalu>;
  aktivniKanal: string;
  userId: string;
  jmeno: (id: string) => string;
  ztlumene: readonly string[];
  /** Zvýraznit aktivní konverzaci (na širokém panelu ano, v seznamu místo vlákna ne). */
  zvyraznitAktivni: boolean;
  onVyber: (kanal: string) => void;
};

function Pocet({ p }: { p: PrehledKanalu | undefined }) {
  if (!p || p.neprectene <= 0) return null;
  const zminka = p.zminky > 0;
  return (
    <span
      aria-hidden="true"
      style={{
        minWidth: 18,
        height: 18,
        padding: "0 5px",
        borderRadius: 999,
        background: zminka ? "var(--accent)" : "var(--danger-strong)",
        color: zminka ? "var(--accent-fg)" : "#fff",
        fontSize: 10.5,
        fontWeight: 800,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        lineHeight: 1,
        boxSizing: "border-box",
        flex: "0 0 auto",
      }}
    >
      {zminka ? `@${p.zminky > 9 ? "9+" : p.zminky}` : p.neprectene > 99 ? "99+" : p.neprectene}
    </span>
  );
}

function IkonaKanalu({ k }: { k: Kanal }) {
  if (k.typ === "dm") return <Avatar jmeno={k.nazev} url={k.avatarUrl} velikost={30} />;
  return (
    <span
      aria-hidden="true"
      style={{ width: 30, height: 30, borderRadius: 9, background: "var(--panel)", border: "1px solid var(--border)", display: "inline-flex", alignItems: "center", justifyContent: "center", flex: "0 0 auto", color: "var(--muted)" }}
    >
      {k.typ === "pobocka" ? <PinIcon size={14} /> : <HashIcon size={14} />}
    </span>
  );
}

export function ChatKonverzace({ kanaly, prehled, aktivniKanal, userId, jmeno, ztlumene, zvyraznitAktivni, onVyber }: ChatKonverzaceProps) {
  const skupiny = useMemo(() => {
    const cas = (k: Kanal) => prehled[k.kanal]?.posledni?.createdAt ?? "";
    const lide = kanaly
      .filter((k) => k.typ === "dm")
      .slice()
      .sort((a, b) => (cas(a) === cas(b) ? a.nazev.localeCompare(b.nazev, "cs") : cas(a) < cas(b) ? 1 : -1));
    return [
      { nazev: "", polozky: kanaly.filter((k) => k.typ === "servis") },
      { nazev: tr("Pobočky"), polozky: kanaly.filter((k) => k.typ === "pobocka") },
      { nazev: tr("Lidé"), polozky: lide },
    ];
  }, [kanaly, prehled]);

  return (
    <div role="listbox" aria-label={tr("Kanály")} style={{ display: "flex", flexDirection: "column", padding: "4px 6px 8px" }}>
      {skupiny.map((s) =>
        s.polozky.length === 0 ? null : (
          <div key={s.nazev || "servis"} role="group" aria-label={s.nazev || tr("Servis")}>
            {s.nazev && (
              <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", fontWeight: 800, textTransform: "uppercase", letterSpacing: 0.4, padding: "10px 8px 2px" }}>{s.nazev}</div>
            )}
            {s.polozky.map((k) => {
              const p = prehled[k.kanal];
              const nep = (p?.neprectene ?? 0) > 0;
              const aktivni = zvyraznitAktivni && k.kanal === aktivniKanal;
              // Na podbarveném řádku je tlumená šedá málo vidět, proto o kus blíž k barvě textu.
              const tlumena = aktivni ? "color-mix(in srgb, var(--text) 60%, var(--muted))" : "var(--muted)";
              const ztlumeny = ztlumene.includes(k.kanal);
              return (
                <button
                  key={k.kanal}
                  type="button"
                  role="option"
                  aria-selected={k.kanal === aktivniKanal}
                  aria-label={`${k.nazev}${nep ? tr(", {pocet} nepřečtených", { pocet: p!.neprectene }) : ""}${p && p.zminky > 0 ? tr(", zmínka vás") : ""}`}
                  onClick={() => onVyber(k.kanal)}
                  data-kanal={k.kanal}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 9,
                    width: "100%",
                    textAlign: "left",
                    border: "none",
                    borderRadius: 10,
                    padding: "7px 8px",
                    margin: "1px 0",
                    background: aktivni ? "var(--accent-soft)" : "transparent",
                    color: "var(--text)",
                    cursor: "pointer",
                    font: "inherit",
                  }}
                >
                  <IkonaKanalu k={k} />
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span style={{ display: "flex", justifyContent: "space-between", gap: 6, alignItems: "baseline" }}>
                      <span style={{ fontWeight: nep ? 900 : 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {k.nazev}
                        {ztlumeny && <span title={tr("Ztlumeno")} style={{ marginLeft: 4, opacity: 0.6, fontSize: 12 }}><Znak emoji="🔕" ikona={<BellOffIcon size={12} />} /></span>}
                      </span>
                      {p?.posledni && <span style={{ fontSize: 11, color: tlumena, flex: "0 0 auto" }}>{casVPrehledu(p.posledni.createdAt)}</span>}
                    </span>
                    <span
                      style={{
                        display: "block",
                        fontSize: 12.5,
                        color: nep ? "var(--text)" : tlumena,
                        fontWeight: nep ? 700 : 400,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {nahledPosledni(p?.posledni ?? null, { userId, jmeno, jeDm: k.typ === "dm" })}
                    </span>
                  </span>
                  <Pocet p={p} />
                </button>
              );
            })}
          </div>
        )
      )}
    </div>
  );
}
