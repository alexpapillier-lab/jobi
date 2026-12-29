import { useCallback, useEffect, useState } from "react";
import { Card, Button } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { NastaveniNenacteno } from "./components/NastaveniNenacteno";
import { nactiServiceConfig, ulozZmenuCasti } from "../../lib/serviceSettingsSync";
import { prehledPripominek, ulozPripominku, zarizeniPripominky, zrusPripominku, type Pripominka } from "../../lib/pripominky";
import {
  INTERVALY_MESICU,
  MAX_DELKA_TEXTU,
  NAZVY_STAVU,
  PRIPOMINKY_VYCHOZI,
  chybaData,
  mistniDatum,
  nastaveniPripominek,
  platnaZonaPripominek,
  type NastaveniPripominek,
} from "../../../supabase/functions/_shared/pripominky";
import { datumText } from "../../i18n/format";
import { tr, trD, trN, type TextKPrekladu } from "../../i18n/preklad";
import { Tr } from "../../i18n/Tr";

const stylPole: React.CSSProperties = { width: "auto", maxWidth: "100%" };
/** Pásmo tohoto počítače – podle něj se počítá „dnes“ a okno 9–19 h servisu. */
const zonaPocitace = () => platnaZonaPripominek(Intl.DateTimeFormat().resolvedOptions().timeZone);

const datumCZ = (iso: string) => datumText(new Date(iso + (iso.length === 10 ? "T12:00:00" : "")), { day: "numeric", month: "numeric", year: "numeric" });

/**
 * Nastavení → Komunikace se zákazníkem → Připomínky servisu (E5).
 *
 * Zapnutí, výchozí interval, kanál a text; přehled nadcházejících termínů
 * se změnou data a zrušením. Výchozí stav je vypnuto. Souhlas se tu
 * nespravuje – platí evidence souhlasů se SMS (druh marketing).
 */
export function PripominkySettingsSection({ activeServiceId, muzeMenit }: { activeServiceId: string | null; muzeMenit: boolean }) {
  const [n, setN] = useState<NastaveniPripominek | null>(null);
  const [prehled, setPrehled] = useState<{ nadchazejici: Pripominka[]; vyrizene: Pripominka[] } | null>(null);
  const [ukladam, setUkladam] = useState(false);
  const [nenacteno, setNenacteno] = useState(false);
  const [upravaData, setUpravaData] = useState<{ id: string; datum: string } | null>(null);

  const nacti = useCallback(async () => {
    if (!activeServiceId) return;
    const r = await nactiServiceConfig(activeServiceId);
    setNenacteno(r.stav === "chyba");
    // Výchozí hodnoty se při výpadku nedosazují: uložení by přepsalo skutečné nastavení.
    if (r.stav === "chyba") return;
    setN(nastaveniPripominek(r.stav === "ok" ? r.config : null));
    try {
      setPrehled(await prehledPripominek(activeServiceId));
    } catch {
      setPrehled({ nadchazejici: [], vyrizene: [] });
    }
  }, [activeServiceId]);

  useEffect(() => { void nacti(); }, [nacti]);

  if (!n) return nenacteno ? <NastaveniNenacteno co={tr("Připomínky servisu")} onZnovu={() => void nacti()} /> : null;

  const uloz = async (zmena: Partial<NastaveniPripominek>) => {
    if (!activeServiceId) return;
    const dalsi = { ...n, ...zmena };
    // Při zapnutí se uloží pásmo počítače, ze kterého servis pracuje.
    if (zmena.zapnuto === true && !("casovaZona" in zmena)) dalsi.casovaZona = zonaPocitace();
    setUkladam(true);
    const { error, hodnota } = await ulozZmenuCasti(activeServiceId, "pripominkyServisu", n, dalsi);
    setUkladam(false);
    if (error) { showToast(tr("Nastavení se nepodařilo uložit: ") + error, "error"); return; }
    setN(hodnota ? nastaveniPripominek({ pripominkyServisu: hodnota }) : dalsi);
    if ("zapnuto" in zmena) showToast(dalsi.zapnuto ? tr("Připomínky servisu zapnuty.") : tr("Připomínky vypnuty. Naplánované počkají, nic se neodešle."), "success");
  };

  const zmenDatum = async (p: Pripominka, datum: string) => {
    const chyba = chybaData(datum, mistniDatum(new Date(), n?.casovaZona));
    if (chyba) { showToast(trD(chyba as TextKPrekladu), "error"); return; }
    try {
      await ulozPripominku(p.ticket_id, datum, p.kanal, p.text);
      setUpravaData(null);
      await nacti();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  const zrus = async (p: Pripominka) => {
    try {
      await zrusPripominku(p.id);
      await nacti();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  return (
    <Card>
      <div style={{ fontWeight: 800, fontSize: 15 }}>{tr("Připomínky servisu")}</div>
      <div style={{ color: "var(--muted)", fontSize: 13, marginTop: 4, marginBottom: 12 }}>
        {tr("Připomeňte zákazníkovi pravidelný servis – prohlídku kola, předsezónní servis sekačky, odvápnění kávovaru. U zakázky naplánujete datum, připomínka odejde SMS nebo e-mailem mezi 9. a 19. hodinou. Odejde jen se souhlasem s obchodními sděleními pro daný kanál a kontakt: SMS se souhlasem k telefonu, e-mail se souhlasem k e-mailové adrese. Po odvolání, STOP nebo odhlášení z e-mailů nic.")}
      </div>

      <label style={{ display: "inline-flex", gap: 8, alignItems: "center", fontSize: 13, fontWeight: 600, cursor: muzeMenit ? "pointer" : "default" }}>
        <input type="checkbox" checked={n.zapnuto} disabled={!muzeMenit || ukladam} onChange={(e) => void uloz({ zapnuto: e.target.checked })} />
        {tr("Zapnout připomínky servisu")}
      </label>

      {n.zapnuto && (
        <div style={{ display: "grid", gap: 12, marginTop: 14 }}>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
            <label style={{ fontSize: 13 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)", marginBottom: 4 }}>{tr("Výchozí interval")}</div>
              <select className="ui-input ui-input--sm" value={n.intervalMesicu} disabled={!muzeMenit || ukladam} onChange={(e) => void uloz({ intervalMesicu: Number(e.target.value) })} style={stylPole}>
                {INTERVALY_MESICU.map((m) => <option key={m} value={m}>{trN(m, "{n} měsíc", "{n} měsíce", "{n} měsíců")}</option>)}
              </select>
            </label>
            <label style={{ fontSize: 13 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)", marginBottom: 4 }}>{tr("Výchozí kanál")}</div>
              <select className="ui-input ui-input--sm" value={n.kanal} disabled={!muzeMenit || ukladam} onChange={(e) => void uloz({ kanal: e.target.value === "email" ? "email" : "sms" })} style={stylPole}>
                <option value="sms">{tr("SMS")}</option>
                <option value="email">{tr("E-mail")}</option>
              </select>
            </label>
          </div>
          <label style={{ fontSize: 13 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)", marginBottom: 4 }}>{tr("Výchozí text")}</div>
            <textarea className="ui-input ui-input--sm"
              defaultValue={n.text}
              key={n.text}
              rows={3}
              maxLength={MAX_DELKA_TEXTU}
              disabled={!muzeMenit || ukladam}
              onBlur={(e) => { const t = e.target.value.trim(); if (t && t !== n.text) void uloz({ text: t }); }}
              style={{ ...stylPole, width: "100%", resize: "vertical" }}
            />
            <div style={{ color: "var(--muted)", fontSize: 12 }}>
              {tr("Proměnné: {{customer_name}}, {{device_label}}, {{service_name}}, {{service_phone}}.")}{" "}
              {n.text !== PRIPOMINKY_VYCHOZI.text && muzeMenit && (
                <button type="button" onClick={() => void uloz({ text: PRIPOMINKY_VYCHOZI.text })} style={{ border: "none", background: "transparent", color: "var(--accent-pismo, var(--accent))", cursor: "pointer", padding: 0, fontSize: 12, fontFamily: "inherit" }}>
                  {tr("Vrátit výchozí")}
                </button>
              )}
            </div>
          </label>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            <Tr t="Časové pásmo servisu: <b>{casovaZona}</b> – podle něj se počítá den odeslání a okno 9–19 h." b={(o) => <b style={{ color: "var(--text)" }}>{o}</b>} casovaZona={n.casovaZona} />
            {muzeMenit && n.casovaZona !== zonaPocitace() && (
              <>
                {" "}
                <button type="button" onClick={() => void uloz({ casovaZona: zonaPocitace() })} style={{ border: "none", background: "transparent", color: "var(--accent-pismo, var(--accent))", cursor: "pointer", padding: 0, fontSize: 12, fontFamily: "inherit" }}>
                  {tr("Použít pásmo tohoto počítače ({pasmo})", { pasmo: zonaPocitace() })}
                </button>
              </>
            )}
          </div>
          <label style={{ fontSize: 13 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)", marginBottom: 4 }}>{tr("Předmět e-mailu")}</div>
            <input className="ui-input ui-input--sm"
              defaultValue={n.predmet}
              key={n.predmet}
              maxLength={200}
              disabled={!muzeMenit || ukladam}
              onBlur={(e) => { const t = e.target.value.trim(); if (t && t !== n.predmet) void uloz({ predmet: t }); }}
              style={{ ...stylPole, width: "100%" }}
            />
          </label>
        </div>
      )}

      {prehled && (prehled.nadchazejici.length > 0 || prehled.vyrizene.length > 0) && (
        <div style={{ marginTop: 18 }}>
          <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>{tr("Nadcházející servisní termíny ({pocet})", { pocet: prehled.nadchazejici.length })}</div>
          {prehled.nadchazejici.length === 0 && <div style={{ color: "var(--muted)", fontSize: 13 }}>{tr("Nic naplánovaného.")}</div>}
          <div style={{ display: "grid", gap: 6 }}>
            {prehled.nadchazejici.map((p) => (
              <div key={p.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 13, padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
                <span style={{ fontWeight: 700, minWidth: 86 }}>{datumCZ(p.datum)}</span>
                <span style={{ flex: 1, minWidth: 160 }}>
                  {zarizeniPripominky(p) || tr("Zařízení", undefined, "jedno")}
                  <span style={{ color: "var(--muted)" }}> · {p.tickets?.customer_name || tr("bez jména")} · {p.tickets?.code ?? ""} · {p.kanal === "sms" ? tr("SMS") : tr("e-mail")}</span>
                </span>
                {p.stav === "planovano" && upravaData?.id === p.id ? (
                  <>
                    <input className="ui-input ui-input--sm" type="date" aria-label={tr("Nové datum")} value={upravaData.datum} onChange={(e) => setUpravaData({ id: p.id, datum: e.target.value })} style={stylPole} />
                    <Button variant="primary" onClick={() => void zmenDatum(p, upravaData.datum)}>{tr("Uložit")}</Button>
                    <Button variant="ghost" onClick={() => setUpravaData(null)}>{tr("Zpět")}</Button>
                  </>
                ) : p.stav === "planovano" ? (
                  <>
                    <Button variant="soft" onClick={() => setUpravaData({ id: p.id, datum: p.datum })}>{tr("Změnit datum")}</Button>
                    <Button variant="ghost" onClick={() => void zrus(p)}>{tr("Zrušit")}</Button>
                  </>
                ) : (
                  <span style={{ color: "var(--muted)" }}>{trD(NAZVY_STAVU[p.stav] as TextKPrekladu)}</span>
                )}
              </div>
            ))}
          </div>

          {prehled.vyrizene.length > 0 && (
            <>
              <div style={{ fontWeight: 700, fontSize: 13, margin: "14px 0 6px" }}>{tr("Naposledy vyřízené")}</div>
              <div style={{ display: "grid", gap: 4, fontSize: 13 }}>
                {prehled.vyrizene.map((p) => (
                  <div key={p.id} style={{ color: "var(--muted)" }}>
                    <span style={{ color: "var(--text)" }}>{datumCZ(p.datum)} · {zarizeniPripominky(p) || tr("Zařízení", undefined, "jedno")}</span>
                    {" "}· {trD(NAZVY_STAVU[p.stav] as TextKPrekladu)}{p.detail ? ` – ${p.detail}` : ""}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </Card>
  );
}
