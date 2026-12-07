import { useCallback, useEffect, useState } from "react";
import { ThemeLogo } from "./ThemeLogo";
import { PODPORA_EMAIL } from "../lib/billing";
import { chybaVyberu, nactiLimity, stavLimitu, ulozitVyber, vychoziVyber, type LimityServisu } from "../lib/limityServisu";
import { textChyby } from "../utils/errorNormalizer";

/**
 * Limity tarifu aktivního servisu. Při chybě načtení se nezamyká – výpadek
 * sítě ani dosud nenasazená migrace nesmí zamknout platící servis; zápisy
 * stejně hlídá databáze.
 */
export function useLimityServisu(serviceId: string | null, zapnuto: boolean) {
  const [limity, setLimity] = useState<LimityServisu | null>(null);
  const [nacteno, setNacteno] = useState(false);
  const nacti = useCallback(async () => {
    if (!serviceId || !zapnuto) { setLimity(null); setNacteno(true); return; }
    try {
      setLimity(await nactiLimity(serviceId));
    } catch {
      setLimity(null);
    } finally {
      setNacteno(true);
    }
  }, [serviceId, zapnuto]);
  useEffect(() => {
    setNacteno(false);
    void nacti();
  }, [nacti]);
  return { limity, nacteno, stav: stavLimitu(limity), nacti, setLimity };
}

const ramecek = { position: "fixed", inset: 0, display: "grid", placeItems: "center", background: "var(--bg)", padding: 24, overflow: "auto" } as const;
const karta = { width: "100%", maxWidth: 520, background: "var(--panel)", border: "1px solid var(--border)", borderRadius: 20, padding: 28, boxShadow: "var(--shadow-soft)" } as const;
const radek = { display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--panel-2)", cursor: "pointer", fontSize: 14, color: "var(--text)" } as const;

/**
 * Servis je nad limitem tarifu (nebo je člen pozastavený).
 *
 * Nic se nemaže. Vlastník nebo správce vybere, kdo a které pobočky zůstanou
 * aktivní; ostatní se pozastaví a jdou zapnout zpátky po přechodu na vyšší
 * tarif. Do té doby je servis jen pro čtení.
 */
export function NadLimitem({
  serviceId,
  serviceName,
  limity,
  jaUserId,
  jsemRoot = false,
  services,
  onUlozeno,
  onSwitchService,
  onSignOut,
  onZavrit,
}: {
  serviceId: string;
  serviceName: string;
  limity: LimityServisu;
  jaUserId: string | null;
  jsemRoot?: boolean;
  services: Array<{ service_id: string; service_name: string }>;
  onUlozeno: (l: LimityServisu) => void;
  onSwitchService: (serviceId: string) => void;
  onSignOut: () => void;
  /** Otevřeno jako okno nad aplikací (servis nad limitem jde dál číst). */
  onZavrit?: () => void;
}) {
  const stav = stavLimitu(limity);
  const [vyber, setVyber] = useState(() => vychoziVyber(limity, jaUserId));
  const [busy, setBusy] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);
  const jine = services.filter((s) => s.service_id !== serviceId);

  const prepni = (klic: "clenove" | "pobocky", id: string) =>
    setVyber((v) => ({ ...v, [klic]: v[klic].includes(id) ? v[klic].filter((x) => x !== id) : [...v[klic], id] }));

  const problem = stav === "vybrat" ? chybaVyberu(limity, vyber.clenove, vyber.pobocky, jaUserId, jsemRoot) : null;
  const ulozit = async () => {
    if (problem) { setChyba(problem); return; }
    setBusy(true);
    setChyba(null);
    try {
      onUlozeno(await ulozitVyber(serviceId, vyber.clenove, limity.pobocky && limity.pobocky.length > 0 ? vyber.pobocky : null));
    } catch (e) {
      setChyba(textChyby(e));
    } finally {
      setBusy(false);
    }
  };

  const nadClenu = limity.limitClenu != null && limity.aktivnichClenu > limity.limitClenu;
  const nadPobocek = limity.limitPobocek != null && limity.aktivnichPobocek > limity.limitPobocek;

  return (
    <div
      style={onZavrit ? { ...ramecek, zIndex: 10000, background: "rgba(0,0,0,0.45)" } : ramecek}
      role={onZavrit ? "dialog" : undefined}
      aria-modal={onZavrit ? true : undefined}
    >
      <div style={karta}>
        <div style={{ display: "flex", justifyContent: "center", marginBottom: 16 }}>
          <ThemeLogo size={48} />
        </div>
        {stav === "pozastaveny" ? (
          <>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 900, color: "var(--text)", textAlign: "center" }}>Váš účet je v servisu pozastavený</h1>
            <p style={{ margin: "12px 0 0", fontSize: 14, lineHeight: 1.6, color: "var(--muted)", textAlign: "center" }}>
              Tarif servisu <b style={{ color: "var(--text)" }}>{serviceName}</b> má méně míst pro členy, než má servis lidí,
              a vlastník vás teď nevybral mezi aktivní. Nic se nesmazalo – jakmile vás vlastník znovu zapne, uvidíte všechno jako dřív.
            </p>
          </>
        ) : stav === "cekat-na-vlastnika" ? (
          <>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 900, color: "var(--text)", textAlign: "center" }}>Servis je nad limitem tarifu</h1>
            <p style={{ margin: "12px 0 0", fontSize: 14, lineHeight: 1.6, color: "var(--muted)", textAlign: "center" }}>
              Servis <b style={{ color: "var(--text)" }}>{serviceName}</b> má víc aktivních členů nebo poboček, než tarif dovoluje.
              Vlastník nebo správce musí vybrat, kdo a co zůstane aktivní. Do té doby jde jen číst; nic se nemaže.
            </p>
          </>
        ) : (
          <>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 900, color: "var(--text)", textAlign: "center" }}>Vyberte, co zůstane aktivní</h1>
            <p style={{ margin: "12px 0 16px", fontSize: 14, lineHeight: 1.6, color: "var(--muted)", textAlign: "center" }}>
              Tarif servisu <b style={{ color: "var(--text)" }}>{serviceName}</b> dovoluje
              {limity.limitClenu != null ? ` ${limity.limitClenu === 1 ? "jednoho aktivního člena" : `${limity.limitClenu} aktivních členů`}` : " neomezeně členů"}
              {" a "}
              {limity.limitPobocek != null ? (limity.limitPobocek === 1 ? "jednu pobočku" : `${limity.limitPobocek} pobočky`) : "neomezeně poboček"}.
              Ostatní se pozastaví – nic se nesmaže a po přechodu na vyšší tarif je zase zapnete.
            </p>

            {nadClenu && (
              <fieldset style={{ border: "none", padding: 0, margin: "0 0 14px", display: "grid", gap: 6 }}>
                <legend style={{ fontSize: 13, fontWeight: 800, color: "var(--text)", marginBottom: 6 }}>
                  Aktivní členové ({vyber.clenove.length} / {limity.limitClenu})
                </legend>
                {(limity.clenove ?? []).map((c) => (
                  <label key={c.userId} style={radek}>
                    <input type="checkbox" checked={vyber.clenove.includes(c.userId)} onChange={() => prepni("clenove", c.userId)} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <b>{c.jmeno || c.email || "Člen"}</b>
                      {c.jmeno && c.email && <span style={{ color: "var(--muted)", fontSize: 12 }}> · {c.email}</span>}
                    </span>
                    <span style={{ fontSize: 12, color: "var(--muted)" }}>{c.role === "owner" ? "vlastník" : c.role === "admin" ? "správce" : "člen"}{c.userId === jaUserId ? " · vy" : ""}</span>
                  </label>
                ))}
              </fieldset>
            )}

            {nadPobocek && (
              <fieldset style={{ border: "none", padding: 0, margin: "0 0 14px", display: "grid", gap: 6 }}>
                <legend style={{ fontSize: 13, fontWeight: 800, color: "var(--text)", marginBottom: 6 }}>
                  Aktivní pobočky ({vyber.pobocky.length} / {limity.limitPobocek})
                </legend>
                {(limity.pobocky ?? []).map((p) => (
                  <label key={p.id} style={{ ...radek, cursor: p.vychozi ? "default" : "pointer" }}>
                    <input type="checkbox" checked={vyber.pobocky.includes(p.id)} disabled={p.vychozi} onChange={() => prepni("pobocky", p.id)} />
                    <span style={{ flex: 1 }}><b>{p.nazev}</b></span>
                    {p.vychozi && <span style={{ fontSize: 12, color: "var(--muted)" }}>výchozí</span>}
                  </label>
                ))}
                <div style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.5 }}>
                  Zakázky v pozastavené pobočce zůstávají a jdou dokončit; nové do ní zakládat nejde.
                </div>
              </fieldset>
            )}

            <button
              type="button"
              onClick={() => void ulozit()}
              disabled={busy || problem !== null}
              style={{ width: "100%", padding: "12px 16px", borderRadius: 12, border: "none", background: busy || problem ? "var(--muted)" : "var(--accent)", color: "#fff", fontWeight: 800, fontSize: 15, cursor: busy ? "wait" : problem ? "not-allowed" : "pointer" }}
            >
              {busy ? "Ukládám…" : "Uložit a pokračovat"}
            </button>
            {problem && <div style={{ marginTop: 8, fontSize: 12, color: "var(--muted)", textAlign: "center" }}>{problem}</div>}
            <div style={{ marginTop: 10, fontSize: 12, color: "var(--muted)", textAlign: "center" }}>
              Potřebujete víc míst? <a href={`mailto:${PODPORA_EMAIL}?subject=Jobi%20%E2%80%93%20vy%C5%A1%C5%A1%C3%AD%20tarif`} style={{ color: "var(--accent)" }}>Napište nám</a> a převedeme vás na vyšší tarif.
            </div>
          </>
        )}
        {chyba && <div style={{ marginTop: 10, fontSize: 12, color: "var(--danger-text)", textAlign: "center" }}>{chyba}</div>}

        {onZavrit && (
          <div style={{ textAlign: "center" }}>
            <button type="button" onClick={onZavrit} style={{ marginTop: 12, background: "none", border: "none", color: "var(--muted)", fontSize: 13, textDecoration: "underline", cursor: "pointer" }}>
              Zavřít a dál jen číst
            </button>
          </div>
        )}
        {!onZavrit && jine.length > 0 && (
          <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--border)", textAlign: "center" }}>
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
        {!onZavrit && <div style={{ textAlign: "center" }}>
          <button type="button" onClick={onSignOut} style={{ marginTop: 16, background: "none", border: "none", color: "var(--muted)", fontSize: 12, textDecoration: "underline", cursor: "pointer" }}>
            Odhlásit se
          </button>
        </div>}
      </div>
    </div>
  );
}

/**
 * Servis nad limitem tarifu: aplikace běží dál jen pro čtení (zápisy
 * odmítne databáze). Lišta to vysvětlí; vlastník nebo správce z ní otevře
 * výběr aktivních členů a poboček.
 */
export function NadLimitemPruh({
  limity,
  onVybrat,
}: {
  limity: LimityServisu;
  onVybrat: () => void;
}) {
  const stav = stavLimitu(limity);
  if (stav !== "vybrat" && stav !== "cekat-na-vlastnika") return null;
  return (
    <div
      role="status"
      style={{
        position: "fixed", left: "50%", bottom: 16, transform: "translateX(-50%)", zIndex: 9000,
        display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", justifyContent: "center",
        maxWidth: "calc(100vw - 32px)", padding: "10px 14px", borderRadius: 14,
        background: "var(--panel)", border: "1px solid var(--border)", boxShadow: "var(--shadow-soft)",
        fontSize: 13, color: "var(--text)",
      }}
    >
      <span>
        <b>Servis je nad limitem tarifu – jen pro čtení.</b>{" "}
        {stav === "vybrat"
          ? "Vyberte, kdo a které pobočky zůstanou aktivní."
          : "Vlastník nebo správce musí vybrat aktivní členy a pobočky."}
      </span>
      {stav === "vybrat" && (
        <button
          type="button"
          onClick={onVybrat}
          style={{ padding: "6px 12px", borderRadius: 10, border: "none", background: "var(--accent)", color: "#fff", fontWeight: 800, fontSize: 13, cursor: "pointer" }}
        >
          Vybrat aktivní
        </button>
      )}
    </div>
  );
}
