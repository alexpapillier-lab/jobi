import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { Card } from "../../lib/settingsUi";
import { textChyby } from "../../utils/errorNormalizer";
import { showToast } from "../../components/Toast";

/**
 * Owner → SMS: sdílená Twilio čísla Jobi (jen majitel aplikace).
 * Obsazenost a kapacita, připojené servisy, kolize, zadržené zprávy a spotřeba.
 * Telefony a texty zadržených zpráv jsou skryté; každé zobrazení i rozhodnutí
 * se zapisuje do auditu (sms_owner_audit). Pravidla: jobi-interni:docs/SMS_SDILENA_CISLA.md.
 */
type ServisRef = { id: string; nazev: string | null; aktivni?: boolean };
type Cislo = { twilio_number: string; zeme: string; aktivni: boolean; prijima_nove: boolean; obsazeno: number; servisy: ServisRef[]; vazeb: number; odhlasenych: number };
type Kolize = { klic: string; twilio_number: string; telefon: string; typy: string[]; pokusu: number; servisy: ServisRef[]; vazba: ServisRef | null; posledni_at: string };
type Neprirazena = { id: string; twilio_number: string; telefon: string; prijato_at: string; duvod: string; znaku: number; klicove_slovo: string | null };
type Prehled = {
  nastaveni: { kapacita: number; upozorneni_pct: number };
  cisla: Cislo[];
  kolize: Kolize[];
  neprirazene: Neprirazena[];
  spotreba: { id: string; nazev: string | null; odchozi: number; prichozi: number }[];
  zadrzeno_mesic: number;
  audit: { akce: string; objekt: string; poznamka: string | null; kdy: string }[];
};
type Akce = { typ: "prirad" | "zahod" | "kolize"; id: string; service: string; poznamka: string };

const DUVODY: Record<string, string> = {
  bez_vazby: "telefon nemá vazbu na servis",
  kolize: "telefon v kolizi",
  nezname_cislo: "číslo mimo pool",
  servis_neexistuje: "servis z vazby už neexistuje",
  chyba: "chyba při zpracování – zkontroluj ručně",
};

// deno-lint-ignore no-explicit-any
const rpc = (fn: string, args?: Record<string, unknown>) => (supabase as any).rpc(fn, args);

export function SmsPoolPanel() {
  const [data, setData] = useState<Prehled | null>(null);
  const [chyba, setChyba] = useState<string | null>(null);
  const [odhaleno, setOdhaleno] = useState<Record<string, { telefon: string; text?: string }>>({});
  const [akce, setAkce] = useState<Akce | null>(null);
  const [kapacita, setKapacita] = useState("");
  const [pct, setPct] = useState("");
  const [pracuji, setPracuji] = useState(false);

  const nacti = useCallback(async () => {
    if (!supabase) return;
    const { data: d, error } = await rpc("sms_owner_prehled");
    if (error) { setChyba(textChyby(error)); return; }
    setChyba(null);
    setData(d as Prehled);
    setKapacita(String((d as Prehled).nastaveni.kapacita));
    setPct(String((d as Prehled).nastaveni.upozorneni_pct));
  }, []);
  useEffect(() => { void nacti(); }, [nacti]);

  const proved = async (fn: string, args: Record<string, unknown>, hotovo: string) => {
    setPracuji(true);
    const { error } = await rpc(fn, args);
    setPracuji(false);
    if (error) { showToast(textChyby(error), "error"); return false; }
    showToast(hotovo, "success");
    setAkce(null);
    await nacti();
    return true;
  };

  const odhal = async (objekt: "neprirazena" | "kolize", id: string) => {
    const { data: d, error } = await rpc("sms_owner_odhal", { p_objekt: objekt, p_id: id });
    if (error) { showToast(textChyby(error), "error"); return; }
    setOdhaleno((o) => ({ ...o, [id]: d as { telefon: string; text?: string } }));
    void nacti();
  };

  const border = "1px solid var(--border)";
  const th: React.CSSProperties = { padding: "6px 8px", borderBottom: border, fontWeight: 600, textAlign: "left", color: "var(--muted)", fontSize: 12, whiteSpace: "nowrap" };
  const td: React.CSSProperties = { padding: "6px 8px", borderBottom: border, fontSize: 13, color: "var(--text)", verticalAlign: "top" };
  const nadpis: React.CSSProperties = { fontWeight: 800, fontSize: 13, color: "var(--text)", margin: "14px 0 6px" };
  const tlacitko: React.CSSProperties = { fontSize: 12, padding: "3px 8px", marginRight: 6, borderRadius: 6, border, background: "var(--panel)", color: "var(--text)", cursor: "pointer" };
  const vstup: React.CSSProperties = { fontSize: 12, padding: "4px 6px", borderRadius: 6, border, background: "var(--panel)", color: "var(--text)" };
  const datum = (s: string) => new Date(s).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });

  const formularAkce = (moznosti: ServisRef[], bezServisu: boolean) => akce && (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
      {akce.typ !== "zahod" && (
        <select style={vstup} value={akce.service} onChange={(e) => setAkce({ ...akce, service: e.target.value })}>
          <option value="">{bezServisu ? "— jen uzavřít, bez vazby —" : "— vyber servis —"}</option>
          {moznosti.map((s) => <option key={s.id} value={s.id}>{s.nazev ?? s.id}</option>)}
        </select>
      )}
      <input style={{ ...vstup, minWidth: 260, flex: 1 }} placeholder={akce.typ === "zahod" ? "Důvod" : "Jak bylo ověřeno (povinné)"}
        value={akce.poznamka} onChange={(e) => setAkce({ ...akce, poznamka: e.target.value })} />
      <button style={tlacitko} disabled={pracuji || akce.poznamka.trim().length < 5 || (akce.typ === "prirad" && !akce.service)} onClick={() => {
        if (akce.typ === "prirad") void proved("sms_owner_prirad", { p_id: akce.id, p_service: akce.service, p_poznamka: akce.poznamka }, "Zpráva přiřazena");
        else if (akce.typ === "zahod") void proved("sms_owner_zahod", { p_id: akce.id, p_poznamka: akce.poznamka }, "Zpráva odložena (zůstává uložená)");
        else void proved("sms_owner_vyres_kolizi", { p_klic: akce.id, p_service: akce.service || null, p_poznamka: akce.poznamka }, "Kolize vyřešena");
      }}>Potvrdit</button>
      <button style={tlacitko} onClick={() => setAkce(null)}>Zrušit</button>
    </div>
  );

  return (
    <Card>
      <div style={{ fontWeight: 950, fontSize: 14, color: "var(--text)" }}>SMS čísla jobi</div>
      <div style={{ fontSize: 12, color: "var(--muted)" }}>
        Sdílená Twilio čísla. Odpověď zákazníka dostane jen servis, který mu z čísla psal jako první; jinak se zpráva zadrží tady.
        Čísla se nekupují automaticky – další přidáš ručně (jobi-interni:docs/SMS_SDILENA_CISLA.md).
      </div>
      {chyba && <div style={{ fontSize: 12, color: "var(--danger-text)", marginTop: 8 }}>{chyba}</div>}
      {data && (
        <>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 10, fontSize: 12, color: "var(--muted)" }}>
            Kapacita čísla <input style={{ ...vstup, width: 60 }} type="number" min={1} value={kapacita} onChange={(e) => setKapacita(e.target.value)} /> servisů,
            upozornit od <input style={{ ...vstup, width: 50 }} type="number" min={1} max={100} value={pct} onChange={(e) => setPct(e.target.value)} /> %
            <button style={tlacitko} disabled={pracuji || (kapacita === String(data.nastaveni.kapacita) && pct === String(data.nastaveni.upozorneni_pct))}
              onClick={() => void proved("sms_owner_nastav", { p_kapacita: Number(kapacita), p_upozorneni_pct: Number(pct) }, "Uloženo")}>Uložit</button>
          </div>

          <div style={nadpis}>Čísla a obsazenost</div>
          {data.cisla.map((c) => {
            const procent = Math.round((c.obsazeno / data.nastaveni.kapacita) * 100);
            const varovani = procent >= data.nastaveni.upozorneni_pct;
            return (
              <div key={c.twilio_number} style={{ fontSize: 13, color: "var(--text)", marginBottom: 8 }}>
                <b>{c.twilio_number}</b> ({c.zeme}) · {c.obsazeno} / {data.nastaveni.kapacita} servisů ({procent} %)
                {varovani && <span style={{ color: "var(--danger-text)", fontWeight: 700 }}> · blíží se kapacitě</span>}
                {!c.aktivni && " · vypnuté"}{c.aktivni && !c.prijima_nove && " · nepřijímá nové servisy"}
                <span style={{ color: "var(--muted)" }}> · vazeb {c.vazeb} · odhlášených (STOP) {c.odhlasenych}</span>
                <div style={{ fontSize: 12, color: "var(--muted)" }}>
                  {c.servisy.map((s) => `${s.nazev ?? s.id}${s.aktivni === false ? " (neaktivní)" : ""}`).join(", ") || "žádné servisy"}
                </div>
              </div>
            );
          })}

          <div style={nadpis}>Kolize ({data.kolize.length})</div>
          {data.kolize.length === 0 ? <div style={{ fontSize: 12, color: "var(--muted)" }}>Žádné.</div> : (
            <table style={{ borderCollapse: "collapse", width: "100%" }}>
              <thead><tr>{["Telefon", "Servisy", "Vazba", "Pokusů", "Naposledy", ""].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
              <tbody>
                {data.kolize.map((k) => (
                  <tr key={k.klic}>
                    <td style={td}>{odhaleno[k.klic]?.telefon ?? k.telefon}<div style={{ fontSize: 11, color: "var(--muted)" }}>{k.typy.includes("historicka") ? "z historie" : "odchozí pokus"}</div></td>
                    <td style={td}>{k.servisy.map((s) => s.nazev ?? s.id).join(", ")}</td>
                    <td style={td}>{k.vazba?.nazev ?? "–"}</td>
                    <td style={td}>{k.pokusu}</td>
                    <td style={td}>{datum(k.posledni_at)}</td>
                    <td style={td}>
                      {!odhaleno[k.klic] && <button style={tlacitko} onClick={() => void odhal("kolize", k.klic)}>Zobrazit telefon</button>}
                      <button style={tlacitko} onClick={() => setAkce({ typ: "kolize", id: k.klic, service: "", poznamka: "" })}>Rozhodnout</button>
                      {akce?.id === k.klic && formularAkce(k.vazba ? [k.vazba] : k.servisy, true)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <div style={nadpis}>Zadržené zprávy ({data.neprirazene.length}, tento měsíc přišlo {data.zadrzeno_mesic})</div>
          {data.neprirazene.length === 0 ? <div style={{ fontSize: 12, color: "var(--muted)" }}>Žádné.</div> : (
            <table style={{ borderCollapse: "collapse", width: "100%" }}>
              <thead><tr>{["Přišlo", "Telefon", "Důvod", "Zpráva", ""].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
              <tbody>
                {data.neprirazene.map((n) => {
                  const servisyCisla = data.cisla.find((c) => c.twilio_number === n.twilio_number)?.servisy ?? [];
                  const o = odhaleno[n.id];
                  return (
                    <tr key={n.id}>
                      <td style={td}>{datum(n.prijato_at)}</td>
                      <td style={td}>{o?.telefon ?? n.telefon}</td>
                      <td style={td}>{DUVODY[n.duvod] ?? n.duvod}{n.klicove_slovo && <div style={{ fontSize: 11, color: "var(--muted)" }}>{n.klicove_slovo === "odhlasit" ? "STOP – odhlášení zapsáno" : "START – přihlášení zapsáno"}</div>}</td>
                      <td style={{ ...td, whiteSpace: "pre-wrap", maxWidth: 320 }}>{o?.text ?? `skrytý text (${n.znaku} znaků)`}</td>
                      <td style={td}>
                        {!o && <button style={tlacitko} onClick={() => void odhal("neprirazena", n.id)}>Zobrazit</button>}
                        <button style={tlacitko} onClick={() => setAkce({ typ: "prirad", id: n.id, service: "", poznamka: "" })}>Přiřadit</button>
                        <button style={tlacitko} onClick={() => setAkce({ typ: "zahod", id: n.id, service: "", poznamka: "" })}>Odložit</button>
                        {akce?.id === n.id && formularAkce(servisyCisla, false)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          <div style={nadpis}>Spotřeba SMS tento měsíc</div>
          {data.spotreba.length === 0 ? <div style={{ fontSize: 12, color: "var(--muted)" }}>Zatím žádné zprávy.</div> : (
            <table style={{ borderCollapse: "collapse", width: "100%" }}>
              <thead><tr>{["Servis", "Odchozí", "Příchozí"].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
              <tbody>{data.spotreba.map((s) => (
                <tr key={s.id}><td style={td}>{s.nazev ?? s.id}</td><td style={td}>{s.odchozi}</td><td style={td}>{s.prichozi}</td></tr>
              ))}</tbody>
            </table>
          )}

          <details style={{ marginTop: 12 }}>
            <summary style={{ fontSize: 12, color: "var(--muted)", cursor: "pointer" }}>Audit (posledních {data.audit.length})</summary>
            {data.audit.map((a, i) => (
              <div key={i} style={{ fontSize: 12, color: "var(--muted)" }}>{datum(a.kdy)} · {a.akce} · {a.objekt}{a.poznamka ? ` · ${a.poznamka}` : ""}</div>
            ))}
          </details>
        </>
      )}
    </Card>
  );
}
