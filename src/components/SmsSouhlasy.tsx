import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { showToast } from "./Toast";
import { useNazevServisuProSms } from "../lib/smsNahled";
import { UDALOST_SMS_SOUHLAS } from "../lib/smsPredOdeslanim";
import { normalizeE164 } from "../../supabase/functions/_shared/sms";
import {
  DRUHY_SOUHLASU,
  NAZEV_DRUHU,
  POPIS_ZPUSOBU,
  zneniSouhlasu,
  type DruhSouhlasu,
} from "../../supabase/functions/_shared/smsSouhlas";
import { tr, trD } from "../i18n/preklad";
import { jazyk } from "../i18n/jazyk";
import { localeJazyka } from "../i18n/format";

/**
 * Komunikační preference zákazníka pro SMS (evidence `sms_souhlasy`).
 *
 * Každý druh SMS (servisní, žádosti o hodnocení, marketing) jen s předchozím
 * výslovným souhlasem; bez něj smí obsluha jen ručně odpovědět na zprávu,
 * kterou zákazník sám poslal (do 24 h). Souhlas se zaznamenává jen
 * s dokladem: v kartě zákazníka popisem (např. podepsaný formulář), na
 * zakázce odkazem na zakázku (příjem). Existujícím zákazníkům se nic
 * nepředvyplňuje. Odvolání jde vždy a bez dokladu.
 */
type Stav = {
  aktualni: Partial<Record<DruhSouhlasu, { udelen: boolean; at: string; zpusob: string }>>;
  historie: { druh: DruhSouhlasu; udelen: boolean; zpusob: string; zneni: string | null; at: string; doklad: Record<string, unknown> }[];
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- RPC nejsou v generovaných typech
const rpc = (fn: string, args: Record<string, unknown>) => (supabase as any).rpc(fn, args) as Promise<{ data: unknown; error: { message?: string } | null }>;

const datum = (iso: string) => new Date(iso).toLocaleString(localeJazyka(), { dateStyle: jazyk() === "cs" ? "short" : "medium", timeStyle: "short" });

export function SmsSouhlasy({
  serviceId,
  telefon,
  zpusob,
  ticketId,
}: {
  serviceId: string | null;
  telefon: string | null | undefined;
  /** karta_zakaznika = doklad popisem; prijem_zakazky = doklad zakázkou. */
  zpusob: "karta_zakaznika" | "prijem_zakazky";
  ticketId?: string;
}) {
  const e164 = telefon?.trim() ? normalizeE164(telefon) : null;
  const platny = !!e164 && /^\+[0-9]{8,15}$/.test(e164);
  const nazevServisu = useNazevServisuProSms(serviceId);
  // I s číslem, ke kterému patří – souhlasy předchozího zákazníka se nesmí ukázat u dalšího.
  const [nacteno, setNacteno] = useState<{ telefon: string; stav: Stav } | null>(null);
  const stav = nacteno && nacteno.telefon === e164 ? nacteno.stav : null;
  const [chyba, setChyba] = useState<string | null>(null);
  const [zaznam, setZaznam] = useState<DruhSouhlasu | null>(null);
  const [doklad, setDoklad] = useState("");
  const [ukladam, setUkladam] = useState(false);
  const [historie, setHistorie] = useState(false);

  const nacti = useCallback(async () => {
    if (!supabase || !serviceId || !platny) return;
    const { data, error } = await rpc("sms_souhlasy_stav", { p_service: serviceId, p_telefon: e164 });
    if (error) { setChyba(tr("Souhlasy se nepodařilo načíst.")); return; }
    setChyba(null);
    if (e164) setNacteno({ telefon: e164, stav: data as Stav });
  }, [serviceId, e164, platny]);

  useEffect(() => { void nacti(); }, [nacti]);

  if (!serviceId || !platny) return null;

  const zapis = async (druh: DruhSouhlasu, udelen: boolean) => {
    if (!supabase) return;
    if (udelen && zpusob === "karta_zakaznika" && !doklad.trim()) {
      showToast(tr("Uveďte, čím je souhlas doložen."), "error");
      return;
    }
    setUkladam(true);
    const { error } = await rpc("sms_souhlas_zapis", {
      p_service: serviceId,
      p_telefon: e164,
      p_druh: druh,
      p_udelen: udelen,
      p_zpusob: zpusob,
      p_zneni: udelen ? zneniSouhlasu(druh, nazevServisu ?? "") : null,
      p_doklad: zpusob === "prijem_zakazky" ? { ticket_id: ticketId } : udelen ? { poznamka: doklad.trim() } : {},
    });
    setUkladam(false);
    if (error) { showToast(error.message || tr("Nepodařilo se uložit."), "error"); return; }
    setZaznam(null);
    setDoklad("");
    showToast(udelen ? tr("Souhlas zaznamenán") : tr("Odvolání zaznamenáno"), "success");
    // Chat nad tímhle panelem si podle toho přepočítá upozornění u pole zprávy.
    window.dispatchEvent(new CustomEvent(UDALOST_SMS_SOUHLAS, { detail: { telefon: e164 } }));
    void nacti();
  };

  return (
    <div style={{ marginTop: 12, padding: 12, borderRadius: 12, border: "1px solid var(--border)", background: "var(--panel)" }}>
      <div style={{ fontWeight: 900, fontSize: 12, color: "var(--muted)" }}>{tr("Souhlasy se SMS")}</div>
      {chyba && !stav && <div style={{ fontSize: 12, color: "var(--danger-text)", marginTop: 6 }}>{chyba} <button type="button" onClick={() => void nacti()} style={{ background: "none", border: 0, padding: 0, font: "inherit", fontWeight: 700, color: "inherit", textDecoration: "underline", cursor: "pointer" }}>{tr("Zkusit znovu")}</button></div>}
      {DRUHY_SOUHLASU.map((druh) => {
        const a = stav?.aktualni?.[druh];
        const popis = !stav
          ? (chyba ? tr("Nezjištěno") : tr("Zjišťuji…"))
          : a
          ? `${a.udelen ? tr("Udělen") : tr("Odvolán")} ${datum(a.at)} ${trD(POPIS_ZPUSOBU[a.zpusob] ?? a.zpusob)}`
          : druh === "servisni" ? tr("Bez souhlasu – neposílají se (jen ruční odpověď na zprávu zákazníka do 24 h)") : tr("Bez souhlasu – neposílají se");
        return (
          <div key={druh} style={{ marginTop: 8, fontSize: 13 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <div>
                <strong>{trD(NAZEV_DRUHU[druh])}</strong>
                <div style={{ fontSize: 12, color: a && !a.udelen ? "var(--danger-text)" : "var(--muted)" }}>{popis}</div>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                {stav && !(a?.udelen) && (
                  <button type="button" disabled={ukladam} onClick={() => setZaznam(zaznam === druh ? null : druh)} className="ui-btn ui-btn--soft ui-btn--sm">
                    {tr("Zaznamenat souhlas")}
                  </button>
                )}
                {a?.udelen && (
                  <button type="button" disabled={ukladam} onClick={() => void zapis(druh, false)} className="ui-btn ui-btn--soft ui-btn--sm">
                    {tr("Odvolat")}
                  </button>
                )}
              </div>
            </div>
            {zaznam === druh && (
              <div style={{ marginTop: 6, padding: 8, borderRadius: 8, background: "var(--panel-2)", fontSize: 12 }}>
                <div>{tr("Znění: „{zneni}“", { zneni: zneniSouhlasu(druh, nazevServisu ?? "") })}</div>
                {zpusob === "karta_zakaznika" ? (
                  <input
                    value={doklad}
                    onChange={(e) => setDoklad(e.target.value)}
                    placeholder={tr("Čím je doloženo (např. podepsaný formulář ze 12. 12.)")}
                    style={{ marginTop: 6, width: "100%" }}
                    maxLength={300}
                  />
                ) : (
                  <div style={{ marginTop: 6, color: "var(--muted)" }}>{tr("Zákazník souhlasil při příjmu této zakázky (doklad: zakázka).")}</div>
                )}
                <button type="button" disabled={ukladam} onClick={() => void zapis(druh, true)} className="ui-btn ui-btn--primary ui-btn--sm" style={{ marginTop: 6 }}>
                  {tr("Uložit souhlas")}
                </button>
              </div>
            )}
          </div>
        );
      })}
      {!!stav?.historie?.length && (
        <div style={{ marginTop: 8 }}>
          <button type="button" onClick={() => setHistorie(!historie)} className="ui-btn ui-btn--soft ui-btn--sm">
            {historie ? tr("Skrýt historii") : tr("Historie ({pocet})", { pocet: stav.historie.length })}
          </button>
          {historie && (
            <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 12, color: "var(--muted)" }}>
              {stav.historie.map((h, i) => (
                <li key={i}>
                  {datum(h.at)} · {trD(NAZEV_DRUHU[h.druh])} · {h.udelen ? tr("udělen") : tr("odvolán")} {trD(POPIS_ZPUSOBU[h.zpusob] ?? h.zpusob)}
                  {h.zneni ? ` · „${h.zneni}“` : ""}
                  {typeof h.doklad?.poznamka === "string" ? tr(" · doklad: {doklad}", { doklad: h.doklad.poznamka }) : ""}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
