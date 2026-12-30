import { useEffect, useState } from "react";
import { ThemeLogo } from "./ThemeLogo";
import { PODPORA_EMAIL } from "../lib/billing";
import { supabase } from "../lib/supabaseClient";
import { SLEVA_ROCNI_PCT, TARIFY, cenaRocni, nactiMojePredplatne, nazevTarifu, pozadatOTarif, type TarifKod } from "../lib/fakturyJobi";
import { PrepinacPlatby } from "./PrepinacPlatby";
import { formatCurrency } from "../lib/invoiceMath";
import { textChyby } from "../utils/errorNormalizer";
import { vetaServeru } from "../lib/vetyServeru";
import { B } from "./vstupniVzhled";
import { tr, trD } from "../i18n/preklad";
import { Tr } from "../i18n/Tr";

const cenaText = (od: boolean, rocne: boolean, cena: string) => od
  ? rocne ? tr("od {cena} / rok", { cena }) : tr("od {cena} / měsíc", { cena })
  : rocne ? tr("{cena} / rok", { cena }) : tr("{cena} / měsíc", { cena });

/**
 * Konec zkušebního období: aplikace se zamkne, dokud si servis nevybere plán.
 *
 * Zkušební období není „měsíc placených modulů a pak se jede zadarmo dál“ –
 * po jeho konci se v Jobi nepracuje. Data zůstávají netknutá, jen se do nich
 * nedá, dokud majitel Jobi nevystaví fakturu (ta prodlouží nároky tarifu).
 *
 * Předplatné se platí fakturou převodem, měsíčně nebo ročně se slevou:
 * servis tu vybere tarif, způsob platby a e-mail pro faktury, majitel aplikace dostane upozornění a v Owner →
 * Faktury za Jobi vystaví první fakturu.
 */
export function TrialEnded({
  serviceId,
  serviceName,
  services,
  muzePlatit = true,
  onSwitchService,
  onSignOut,
}: {
  serviceId: string;
  serviceName: string;
  services: Array<{ service_id: string; service_name: string }>;
  /** Majitel nebo správce. Člen tarif vybrat nemůže – jen se mu řekne, koho požádat. */
  muzePlatit?: boolean;
  onSwitchService: (serviceId: string) => void;
  onSignOut: () => void;
}) {
  const jine = services.filter((s) => s.service_name !== serviceName);
  const [busy, setBusy] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);
  const [tarif, setTarif] = useState<TarifKod>("business");
  const [email, setEmail] = useState("");
  const [rocne, setRocne] = useState(false);
  const [sleva, setSleva] = useState(SLEVA_ROCNI_PCT);
  /** Žádost už je odeslaná (teď nebo dřív) – čeká se na fakturu. */
  const [odeslano, setOdeslano] = useState<{ tarif: TarifKod | null; email: string | null; rocne: boolean } | null>(null);

  useEffect(() => {
    let zruseno = false;
    void nactiMojePredplatne(serviceId).then((p) => {
      if (zruseno || !p) return;
      if (p.zadostAt) setOdeslano({ tarif: p.tarif, email: p.fakturacniEmail, rocne: p.rocne });
      if (p.tarif) setTarif(p.tarif);
      setRocne(p.rocne === true);
      if (typeof p.slevaRocniPct === "number") setSleva(p.slevaRocniPct);
      if (p.fakturacniEmail) setEmail(p.fakturacniEmail);
    });
    void supabase?.auth.getUser().then(({ data }) => {
      if (!zruseno && data?.user?.email) setEmail((e) => e || data.user!.email!);
    });
    return () => { zruseno = true; };
  }, [serviceId]);

  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
  const pozadat = async () => {
    if (!emailOk) { setChyba(tr("Vyplňte e-mail, kam máme posílat faktury.")); return; }
    setBusy(true);
    setChyba(null);
    try {
      await pozadatOTarif(serviceId, tarif, email, { rocne });
      setOdeslano({ tarif, email: email.trim(), rocne });
    } catch (e) {
      setChyba(vetaServeru(textChyby(e)));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={{ position: "fixed", inset: 0, display: "grid", placeItems: "center", background: "var(--bg)", padding: 24, overflow: "auto" }}>
      <div style={{ width: "100%", maxWidth: 480, background: "var(--panel)", border: "1px solid var(--border)", borderRadius: 20, padding: 28, boxShadow: "var(--shadow-soft)", textAlign: "center" }}>
        <div style={{ display: "flex", justifyContent: "center", marginBottom: 16 }}>
          <ThemeLogo size={56} />
        </div>
        <h1 style={{ margin: 0, fontSize: 21, fontWeight: 900, color: "var(--text)" }}>{tr("Zkušební období skončilo")}</h1>
        <p style={{ margin: "12px 0 6px", fontSize: 14, lineHeight: 1.6, color: "var(--muted)" }}>
          <Tr t="Servis <b>{serviceName}</b> si vyzkoušel jobi na měsíc. Abyste mohli pokračovat, vyberte si plán." b={(o) => <b style={{ color: "var(--text)" }}>{o}</b>} serviceName={serviceName} />
        </p>
        <p style={{ margin: "0 0 22px", fontSize: 13, lineHeight: 1.6, color: "var(--muted)" }}>
          {tr("Zakázky, zákazníci i sklad zůstávají uložené. Jakmile bude plán aktivní, najdete všechno přesně tak, jak jste to nechali.")}
        </p>

        {!muzePlatit ? (
          <div style={{ padding: "12px 14px", borderRadius: 12, background: "var(--panel-2)", border: "1px solid var(--border)", fontSize: 14, color: "var(--text)", lineHeight: 1.5 }}>
            {tr("Tarif vybírá majitel nebo správce servisu. Dejte mu vědět – jakmile bude předplatné aktivní, můžete pokračovat.")}
          </div>
        ) : odeslano ? (
          <div style={{ padding: "14px 16px", borderRadius: 12, background: "var(--accent-soft)", border: "1px solid var(--accent)", fontSize: 14, color: "var(--text)", lineHeight: 1.6, textAlign: "left" }}>
            {odeslano.rocne
              ? <Tr t="<b>Žádost o tarif {tarif} s roční platbou je odeslaná.</b><br/>Fakturu s QR platbou pošleme na <b2>{email}</b2>. Jakmile ji vystavíme, jobi se samo odemkne – stačí stránku obnovit." b={(o) => <b>{o}</b>} br={<br />} b2={(o) => <b>{o}</b>} tarif={nazevTarifu(odeslano.tarif)} email={odeslano.email || tr("e-mail z údajů firmy")} />
              : <Tr t="<b>Žádost o tarif {tarif} je odeslaná.</b><br/>Fakturu s QR platbou pošleme na <b2>{email}</b2>. Jakmile ji vystavíme, jobi se samo odemkne – stačí stránku obnovit." b={(o) => <b>{o}</b>} br={<br />} b2={(o) => <b>{o}</b>} tarif={nazevTarifu(odeslano.tarif)} email={odeslano.email || tr("e-mail z údajů firmy")} />}
            <div style={{ marginTop: 8 }}>
              <button type="button" onClick={() => setOdeslano(null)} style={{ background: "none", border: "none", padding: 0, color: "var(--accent-citelny, var(--accent))", fontSize: 13, textDecoration: "underline", cursor: "pointer" }}>{tr("Změnit tarif nebo e-mail")}</button>
              {" · "}
              <a href={`mailto:${PODPORA_EMAIL}?subject=${encodeURIComponent(tr("Jobi – předplatné"))}`} style={{ color: "var(--accent-pismo, var(--accent))", fontSize: 13 }}>{tr("Napsat nám")}</a>
            </div>
          </div>
        ) : (
          <>
            <div style={{ display: "grid", gap: 10, marginBottom: 14, textAlign: "left" }}>
              <PrepinacPlatby rocne={rocne} onChange={setRocne} slevaPct={sleva} />
              {TARIFY.map((t) => {
                const zvoleny = tarif === t.kod;
                return (
                  <button
                    key={t.kod}
                    type="button"
                    aria-pressed={zvoleny}
                    onClick={() => setTarif(t.kod)}
                    style={{ display: "grid", gap: 2, padding: "10px 12px", borderRadius: 12, border: `1px solid ${zvoleny ? "var(--accent)" : "var(--border)"}`, background: zvoleny ? "var(--accent-soft)" : "var(--panel)", cursor: "pointer", textAlign: "left" }}
                  >
                    <span style={{ display: "flex", justifyContent: "space-between", gap: 8, fontWeight: 800, fontSize: 14, color: zvoleny ? "var(--accent-citelny, var(--accent))" : "var(--text)" }}>
                      {t.nazev}
                      <span style={{ color: "var(--text)" }}>{cenaText(t.kod === "enterprise", rocne, formatCurrency(rocne ? cenaRocni(t.cena, sleva) : t.cena, "CZK"))}</span>
                    </span>
                    <span style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.4 }}>{trD(t.popis)}</span>
                  </button>
                );
              })}
              <label style={{ display: "grid", gap: 4, fontSize: 13, color: "var(--muted)" }}>
                {tr("E-mail pro faktury")}
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={tr("faktury@vasservis.cz")} style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontSize: 14, fontFamily: "inherit" }} />
              </label>
              <div style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.5 }}>
                {rocne
                  ? tr("Platí se jednou roční fakturou převodem (QR platba) na 12 měsíců, o {sleva} % levněji než měsíčně; splatnost 14 dní.", { sleva })
                  : tr("Platí se měsíční fakturou převodem (QR platba), splatnost 14 dní. Předplatné jde kdykoli zrušit ke konci měsíce.")}{" "}
                {tr("Na fakturu dáme název, adresu a IČO z Nastavení → Údaje firmy.")}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void pozadat()}
              disabled={busy}
              style={{ width: "100%", padding: "12px 16px", borderRadius: 12, border: "none", background: busy ? "var(--muted)" : B.brand, color: busy ? "#fff" : B.ink, fontWeight: 800, fontSize: 15, cursor: busy ? "wait" : "pointer" }}
            >
              {busy ? tr("Odesílám…") : tr("Objednat tarif {tarif}", { tarif: nazevTarifu(tarif) })}
            </button>
          </>
        )}
        {chyba && <div style={{ marginTop: 10, fontSize: 12, color: "var(--danger-text)" }}>{chyba}</div>}

        {jine.length > 0 && (
          <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--border)" }}>
            <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 8 }}>{tr("Přepnout na jiný servis")}</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, justifyContent: "center" }}>
              {jine.map((s) => (
                <button
                  key={s.service_id}
                  type="button"
                  onClick={() => onSwitchService(s.service_id)}
                  style={{ padding: "6px 12px", borderRadius: 999, border: "1px solid var(--border)", background: "var(--panel-2)", color: "var(--text)", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                >
                  {s.service_name}
                </button>
              ))}
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={onSignOut}
          style={{ marginTop: 16, background: "none", border: "none", color: "var(--muted)", fontSize: 12, textDecoration: "underline", cursor: "pointer" }}
        >
          {tr("Odhlásit se")}
        </button>
      </div>
    </div>
  );
}
