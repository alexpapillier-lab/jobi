import { useEffect, useState } from "react";
import { ThemeLogo } from "./ThemeLogo";
import { castka, loadCenik, startCheckout, PODPORA_EMAIL, SLEVA_ROCNE, TARIFY, type Plan } from "../lib/billing";

/**
 * Konec zkušebního období: aplikace se zamkne, dokud si servis nevybere plán.
 *
 * Zkušební období není „měsíc placených modulů a pak se jede zadarmo dál“ –
 * po jeho konci se v Jobi nepracuje. Data zůstávají netknutá, jen se do nich
 * nedá, dokud majitel Jobi nárok neprodlouží (Owner → Placené moduly →
 * Přístup do aplikace).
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
  /** Majitel nebo správce. Člen platit nemůže (billing-checkout vrátí 403) – jen se mu řekne, koho požádat. */
  muzePlatit?: boolean;
  onSwitchService: (serviceId: string) => void;
  onSignOut: () => void;
}) {
  const jine = services.filter((s) => s.service_name !== serviceName);
  const [busy, setBusy] = useState(false);
  const [platbyVypnute, setPlatbyVypnute] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);
  /*
   * Ceník ze Stripe. Dřív tu bylo jen „Vybrat plán“, které poslalo do
   * pokladny vždycky Business měsíčně – kdo chtěl Starter nebo platit ročně,
   * neměl kde to zvolit (do Nastavení → Předplatné se zamčený servis
   * nedostane). `null` = platby ještě nejsou spuštěné.
   */
  const [plany, setPlany] = useState<Plan[] | null>(null);
  const [tarif, setTarif] = useState<Plan["tier"]>("business");
  const [obdobi, setObdobi] = useState<Plan["interval"]>("month");
  useEffect(() => {
    let zruseno = false;
    void loadCenik().then((c) => { if (!zruseno && c && c.plans.length > 0) setPlany(c.plans); });
    return () => { zruseno = true; };
  }, []);
  const vybrany = plany?.find((p) => p.tier === tarif && p.interval === obdobi) ?? null;

  const vybratPlan = async () => {
    setBusy(true);
    setChyba(null);
    const res = await startCheckout(serviceId, vybrany ? { plan: vybrany.lookup_key } : undefined);
    setBusy(false);
    if (res.url) { window.location.href = res.url; return; }
    // Než budou platby spuštěné, plán zapíná majitel aplikace ručně.
    if (res.notConfigured) { setPlatbyVypnute(true); return; }
    setChyba(res.error ?? "Platbu se nepodařilo otevřít.");
  };
  return (
    <div style={{ position: "fixed", inset: 0, display: "grid", placeItems: "center", background: "var(--bg)", padding: 24, overflow: "auto" }}>
      <div style={{ width: "100%", maxWidth: 480, background: "var(--panel)", border: "1px solid var(--border)", borderRadius: 20, padding: 28, boxShadow: "var(--shadow-soft)", textAlign: "center" }}>
        <div style={{ display: "flex", justifyContent: "center", marginBottom: 16 }}>
          <ThemeLogo size={56} />
        </div>
        <h1 style={{ margin: 0, fontSize: 21, fontWeight: 900, color: "var(--text)" }}>Zkušební období skončilo</h1>
        <p style={{ margin: "12px 0 6px", fontSize: 14, lineHeight: 1.6, color: "var(--muted)" }}>
          Servis <b style={{ color: "var(--text)" }}>{serviceName}</b> si vyzkoušel Jobi na měsíc. Abyste mohli pokračovat,
          vyberte si plán.
        </p>
        <p style={{ margin: "0 0 22px", fontSize: 13, lineHeight: 1.6, color: "var(--muted)" }}>
          Zakázky, zákazníci i sklad zůstávají uložené. Jakmile bude plán aktivní, najdete všechno přesně tak, jak jste to nechali.
        </p>

        {!muzePlatit ? (
          <div style={{ padding: "12px 14px", borderRadius: 12, background: "var(--panel-2)", border: "1px solid var(--border)", fontSize: 14, color: "var(--text)", lineHeight: 1.5 }}>
            Tarif vybírá majitel nebo správce servisu. Dejte mu vědět – jakmile ho zaplatí, můžete pokračovat.
          </div>
        ) : platbyVypnute ? (
          <a
            href={`mailto:${PODPORA_EMAIL}?subject=Jobi%20%E2%80%93%20v%C3%BDb%C4%9Br%20pl%C3%A1nu`}
            style={{ display: "block", padding: "12px 16px", borderRadius: 12, background: "var(--accent)", color: "#fff", fontWeight: 800, fontSize: 15, textDecoration: "none" }}
          >
            Napsat nám o plán
          </a>
        ) : (
          <>
          {plany && (
            <div style={{ display: "grid", gap: 10, marginBottom: 14, textAlign: "left" }}>
              <div style={{ display: "flex", gap: 6, justifyContent: "center", flexWrap: "wrap" }}>
                {([["month", "Měsíčně"], ["year", `Ročně (−${SLEVA_ROCNE} %)`]] as const).map(([hodnota, popis]) => (
                  <button
                    key={hodnota}
                    type="button"
                    aria-pressed={obdobi === hodnota}
                    onClick={() => setObdobi(hodnota)}
                    style={{ padding: "5px 12px", borderRadius: 999, border: `1px solid ${obdobi === hodnota ? "var(--accent)" : "var(--border)"}`, background: obdobi === hodnota ? "var(--accent-soft)" : "var(--panel)", color: obdobi === hodnota ? "var(--accent)" : "var(--text)", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                  >
                    {popis}
                  </button>
                ))}
              </div>
              {TARIFY.map((t) => {
                const p = plany.find((x) => x.tier === t.tier && x.interval === obdobi);
                const zvoleny = tarif === t.tier;
                return (
                  <button
                    key={t.tier}
                    type="button"
                    aria-pressed={zvoleny}
                    onClick={() => setTarif(t.tier)}
                    disabled={!p}
                    style={{ display: "grid", gap: 2, padding: "10px 12px", borderRadius: 12, border: `1px solid ${zvoleny ? "var(--accent)" : "var(--border)"}`, background: zvoleny ? "var(--accent-soft)" : "var(--panel)", cursor: p ? "pointer" : "not-allowed", opacity: p ? 1 : 0.5, textAlign: "left" }}
                  >
                    <span style={{ display: "flex", justifyContent: "space-between", gap: 8, fontWeight: 800, fontSize: 14, color: zvoleny ? "var(--accent)" : "var(--text)" }}>
                      {t.label}
                      <span style={{ color: "var(--text)" }}>{p?.amount != null ? `${castka(p.amount, p.currency)} / ${obdobi === "year" ? "rok" : "měsíc"}` : "—"}</span>
                    </span>
                    <span style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.4 }}>{t.popis}</span>
                  </button>
                );
              })}
            </div>
          )}
          <button
            type="button"
            onClick={() => void vybratPlan()}
            disabled={busy}
            style={{ width: "100%", padding: "12px 16px", borderRadius: 12, border: "none", background: busy ? "var(--muted)" : "var(--accent)", color: "#fff", fontWeight: 800, fontSize: 15, cursor: busy ? "wait" : "pointer" }}
          >
            {busy ? "Otevírám…" : plany ? `Zaplatit tarif ${TARIFY.find((t) => t.tier === tarif)?.label ?? ""}` : "Vybrat plán"}
          </button>
          </>
        )}
        {chyba && <div style={{ marginTop: 10, fontSize: 12, color: "var(--danger-text)" }}>{chyba}</div>}

        {jine.length > 0 && (
          <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--border)" }}>
            <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 8 }}>Přepnout na jiný servis</div>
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
          Odhlásit se
        </button>
      </div>
    </div>
  );
}
