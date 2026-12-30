import type React from "react";
import { prijmiPozvanku } from "../lib/pozvanky";
import { useState, useEffect } from "react";
import { supabase } from "../lib/supabaseClient";
import { zalozServis } from "../lib/servisy";
import { ThemeLogo } from "./ThemeLogo";
import { showToast } from "./Toast";
import { textChybyFunkce } from "../lib/edgeFunctionError";
import { VyberOboru } from "./VyberOboru";
import { nactiFirmuZAres, normalizujIco, type FirmaZAres } from "../lib/ares";
import type { OborKlic } from "../../supabase/functions/_shared/obory";
import { B, OBAL, KARTA, POLE, HLAVNI_TLACITKO, PISMO, priZamereni } from "./vstupniVzhled";

import { textChyby } from "../utils/errorNormalizer";
import { tr, trN } from "../i18n/preklad";
import { Tr } from "../i18n/Tr";
/**
 * Obrazovka po registraci, dokud člověk nemá žádný servis.
 *
 * Do teď mohl servis založit jen majitel aplikace, takže nový zákazník
 * skončil v prázdné aplikaci bez jediného tlačítka a musel čekat, až mu
 * někdo servis vytvoří ručně. Tady si ho založí sám a rovnou je jeho
 * majitelem. Servis se pak dá kdykoli přejmenovat v Nastavení.
 */
export function FirstServiceSetup({ email, onCreated, onSignOut }: {
  email: string | null;
  onCreated: (serviceId: string) => void;
  onSignOut: () => void;
}) {
  const [name, setName] = useState("");
  /** Nepovinné IČO; z ARES se doplní název, DIČ a adresa (E4). */
  const [ico, setIco] = useState("");
  const [firma, setFirma] = useState<FirmaZAres | null>(null);
  const [aresBusy, setAresBusy] = useState(false);
  const [aresChyba, setAresChyba] = useState<string | null>(null);
  /** Obor je povinný (rozhodnutí majitele, PR #59): šablona přednastaví stavy, typy zařízení a pole. */
  const [obory, setObory] = useState<OborKlic[]>(() => {
    // Odkaz z webu oboru (?obor=kola) obor rovnou předvybere.
    try {
      const o = new URLSearchParams(window.location.search).get("obor");
      return o && ["elektronika", "spotrebice", "kola", "naradi", "hodinky", "ostatni", "vlastni"].includes(o) ? [o as OborKlic] : [];
    } catch {
      return [];
    }
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /*
   * Servis, který provozovatel vypnul, zmizí ze seznamu úplně – zákazník pak
   * viděl „Založte si servis“ a vypadalo to, že o dílnu přišel. Přitom jeho
   * data jsou na místě a stačí servis zase zapnout. Tady se to řekne nahlas.
   */
  const [vypnutychServisu, setVypnutychServisu] = useState(0);
  /** Účet starší než hodina – nejde o čerstvou registraci, viz hláška níže. */
  const [starsiUcet, setStarsiUcet] = useState(false);
  const [ukazKod, setUkazKod] = useState(false);
  const [kod, setKod] = useState("");
  const [kodBusy, setKodBusy] = useState(false);
  const [kodChyba, setKodChyba] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) return;
    let zruseno = false;
    void (async () => {
      const { data: uzivatel } = await supabase!.auth.getUser();
      const uid = uzivatel?.user?.id;
      if (!uid || zruseno) return;
      const zalozen = Date.parse(uzivatel?.user?.created_at ?? "");
      setStarsiUcet(Number.isFinite(zalozen) && Date.now() - zalozen > 60 * 60 * 1000);
      const { data } = await supabase!
        .from("service_memberships")
        .select("service_id, services!inner(active)")
        .eq("user_id", uid);
      if (zruseno) return;
      const vypnute = ((data ?? []) as Array<{ services?: { active?: boolean } | null }>)
        .filter((r) => r.services && r.services.active === false).length;
      setVypnutychServisu(vypnute);
    })();
    return () => { zruseno = true; };
  }, []);

  const create = async () => {
    const nazev = name.trim();
    if (!nazev) {
      setError(tr("Zadejte název servisu."));
      return;
    }
    if (obory.length === 0) {
      setError(tr("Vyberte, čím se servis zabývá. Když nic nesedí, zvolte „Něco jiného“."));
      return;
    }
    if (!supabase) {
      setError(tr("Aplikace není připojená ke cloudu."));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const serviceId = await zalozServis(nazev, obory, firma
        ? { ico: firma.ico, dic: firma.dic, addressStreet: firma.addressStreet, addressCity: firma.addressCity, addressZip: firma.addressZip }
        : normalizujIco(ico) ? { ico: normalizujIco(ico)! } : undefined);
      showToast(tr("Servis „{nazev}“ je připravený", { nazev }), "success");
      onCreated(serviceId);
    } catch (e) {
      setError(textChyby(e));
    } finally {
      setBusy(false);
    }
  };

  /*
   * Kód z pozvánky jde zadat i tady. Kdo se zaregistroval bez něj (odkaz
   * z e-mailu neotevřel, kód přehlédl), skončil na této obrazovce a kód neměl
   * kam napsat – pole pro něj je až v Nastavení, kam se bez servisu nedostane.
   */
  const prijmoutPozvanku = async () => {
    const token = kod.trim();
    if (!token || !supabase) return;
    setKodBusy(true);
    setKodChyba(null);
    try {
      const r = await prijmiPozvanku(token);
      if (!r.ok) {
        setKodChyba(r.chyba);
        return;
      }
      showToast(r.data.serviceName ? tr("Pozvánka přijata – vítejte v servisu {servis}", { servis: r.data.serviceName }) : tr("Pozvánka přijata – vítejte v servisu"), "success");
      onCreated(r.data.serviceId);
    } catch (e) {
      setKodChyba(await textChybyFunkce(e, tr("Pozvánku se nepodařilo přijmout.")));
    } finally {
      setKodBusy(false);
    }
  };

  const nactiAres = async () => {
    setAresBusy(true);
    setAresChyba(null);
    try {
      const f = await nactiFirmuZAres(ico);
      setFirma(f);
      setIco(f.ico);
      if (!name.trim()) setName(f.nazev.slice(0, 80));
    } catch (e) {
      setFirma(null);
      setAresChyba(textChyby(e));
    } finally {
      setAresBusy(false);
    }
  };

  const odkaz: React.CSSProperties = {
    padding: 0,
    background: "none",
    border: "none",
    color: B.accentText,
    fontSize: 13,
    fontWeight: 600,
    fontFamily: PISMO,
    cursor: "pointer",
  };

  return (
    <div style={OBAL}>
      <div style={{ ...KARTA, fontFamily: PISMO }} data-svetla-karta>
        <div style={{ textAlign: "center", marginBottom: 28 }}>
          <div style={{ display: "flex", justifyContent: "center", marginBottom: 16 }}>
            <ThemeLogo size={64} />
          </div>
          <h1 style={{ margin: 0, fontSize: 28, fontWeight: 800, letterSpacing: "-0.02em", color: B.ink }}>{tr("Založte si servis")}</h1>
          <p style={{ margin: "8px 0 0", fontSize: 15, lineHeight: 1.5, color: B.text3 }}>
            {tr("Název a obor. Zbytek doplníte později v Nastavení.")}
          </p>
        </div>

        {/* Jen u účtu, který tu není poprvé: člověk, kterého ze servisu odebrali, má vědět, že jde o členství, ne o chybu.
            Čerstvě zaregistrovanému by tatáž věta zněla jako závada hned na první obrazovce. */}
        {starsiUcet && vypnutychServisu === 0 && (
          <div
            role="status"
            style={{ margin: "0 0 20px", padding: "12px 14px", borderRadius: 12, background: B.soft, border: "1px solid rgba(0, 105, 143, 0.25)", color: "#0B4A61", fontSize: 13, lineHeight: 1.5 }}
          >
            {tr("Tento účet teď není členem žádného servisu. Založte si vlastní, nebo se přidejte ke kolegům kódem z pozvánky.")}
          </div>
        )}

        {vypnutychServisu > 0 && (
          <div
            role="status"
            style={{
              margin: "0 0 20px",
              padding: "12px 14px",
              borderRadius: 12,
              border: "1px solid #f59e0b",
              background: "#fffbeb",
              color: "#92400e",
              fontSize: 13,
              lineHeight: 1.5,
            }}
          >
            {vypnutychServisu === 1
              ? tr("Váš servis je dočasně vypnutý provozovatelem jobi. Data jsou v pořádku uložená a vrátí se, jakmile se servis zase zapne – nezakládejte kvůli tomu nový. Napište nám na info@appjobi.com.")
              : trN(vypnutychServisu, "Máte {n} dočasně vypnutý servis. Data zůstávají uložená; napište nám na info@appjobi.com.", "Máte {n} dočasně vypnuté servisy. Data zůstávají uložená; napište nám na info@appjobi.com.", "Máte {n} dočasně vypnutých servisů. Data zůstávají uložená; napište nám na info@appjobi.com.")}
          </div>
        )}

        <label htmlFor="prvni-servis-nazev" style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#1e293b", marginBottom: 8 }}>{tr("Název servisu")}</label>
        <input
          id="prvni-servis-nazev"
          value={name}
          onChange={(e) => { setName(e.target.value); setError(null); }}
          onKeyDown={(e) => { if (e.key === "Enter" && !busy) void create(); }}
          placeholder={tr("např. Servis Novák")}
          autoFocus
          maxLength={80}
          style={POLE}
          {...priZamereni}
        />
        <div style={{ margin: "8px 0 20px", fontSize: 12, lineHeight: 1.5, color: B.text3 }}>
          {tr("Uvidí ho zákazníci na dokumentech a v odkazu na stav zakázky. Změnit ho jde kdykoli.")}
        </div>

        <label htmlFor="prvni-servis-ico" style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#1e293b", marginBottom: 8 }}>
          <Tr t="IČO <span>(nepovinné)</span>" span={(o) => <span style={{ fontWeight: 500, color: B.text3 }}>{o}</span>} />
        </label>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input
            id="prvni-servis-ico"
            value={ico}
            onChange={(e) => { setIco(e.target.value); setFirma(null); setAresChyba(null); }}
            onKeyDown={(e) => { if (e.key === "Enter" && !aresBusy && ico.trim()) { e.preventDefault(); void nactiAres(); } }}
            placeholder="12345678"
            inputMode="numeric"
            maxLength={12}
            autoComplete="off"
            style={{ ...POLE, flex: "1 1 160px", width: "auto", minWidth: 0 }}
            {...priZamereni}
          />
          <button
            type="button"
            onClick={() => void nactiAres()}
            disabled={!ico.trim() || aresBusy || busy}
            style={{ flex: "none", padding: "13px 16px", borderRadius: 12, border: `1px solid ${B.accentText}`, background: "#ffffff", color: B.accentText, fontSize: 14, fontWeight: 700, fontFamily: PISMO, cursor: !ico.trim() || aresBusy ? "not-allowed" : "pointer", opacity: !ico.trim() || aresBusy ? 0.55 : 1 }}
          >
            {aresBusy ? tr("Načítám…") : tr("Načíst z ARES")}
          </button>
        </div>
        <div style={{ margin: "8px 0 20px", fontSize: 12, lineHeight: 1.5, color: aresChyba ? "#dc2626" : B.text3 }} role={aresChyba ? "alert" : undefined}>
          {aresChyba
            ?? (firma
              ? tr("Načteno z ARES: {firma}. Uloží se do údajů firmy.", { firma: [firma.nazev, ...(firma.addressStreet ? [firma.addressStreet, firma.addressZip, firma.addressCity] : [])].filter(Boolean).join(", ") })
              : tr("Doplní název, DIČ a adresu na dokumenty. Jde to i později v Nastavení."))}
        </div>

        <div id="prvni-servis-obor" style={{ fontSize: 13, fontWeight: 600, color: "#1e293b", marginBottom: 8 }}>{tr("Čím se servis zabývá")}</div>
        <VyberOboru hodnota={obory} onZmena={(o) => { setObory(o); setError(null); }} disabled={busy} />
        <div style={{ margin: "8px 0 20px", fontSize: 12, lineHeight: 1.5, color: B.text3 }}>
          {tr("Můžete vybrat víc oborů. Přednastaví stavy, typy zařízení a jejich pole; vše jde později změnit a další obor přidat.")}
        </div>

        {error && (
          <div role="alert" style={{ padding: "12px 14px", borderRadius: 12, background: "rgba(239, 68, 68, 0.1)", border: "1px solid rgba(239, 68, 68, 0.3)", color: "#dc2626", fontSize: 13, fontWeight: 500, marginBottom: 16 }}>
            {error}
          </div>
        )}

        <button
          type="button"
          onClick={() => void create()}
          disabled={busy}
          style={{ ...HLAVNI_TLACITKO, background: busy ? "#cbd5e1" : B.brand, cursor: busy ? "wait" : "pointer", opacity: busy ? 0.7 : 1 }}
        >
          {busy ? tr("Zakládám…") : tr("Založit servis")}
        </button>

        <ul style={{ listStyle: "none", margin: "20px 0 0", padding: 0, display: "grid", gap: 8 }}>
          {[
            tr("30 dní celá aplikace bez omezení"),
            tr("Bez platební karty, tarif si vyberete až potom"),
            tr("Ukázkové zakázky na vyzkoušení na jedno kliknutí, smažete je stejně snadno"),
          ].map((t) => (
            <li key={t} style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 13, lineHeight: 1.45, color: B.text2 }}>
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" style={{ flex: "none", marginTop: 1 }}>
                <circle cx="8" cy="8" r="8" fill={B.soft} />
                <path d="M4.6 8.3l2.2 2.2 4.6-4.9" fill="none" stroke={B.accentText} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {t}
            </li>
          ))}
        </ul>

        <div style={{ marginTop: 24, paddingTop: 20, borderTop: `1px solid ${B.line}` }}>
          {!ukazKod ? (
            <div style={{ fontSize: 13, color: B.text3 }}>
              {tr("Zve vás kolega do svého servisu?")}{" "}
              <button type="button" onClick={() => setUkazKod(true)} style={odkaz}>{tr("Mám kód z pozvánky")}</button>
            </div>
          ) : (
            <div>
              <label htmlFor="prvni-servis-kod" style={{ display: "block", fontSize: 13, fontWeight: 600, color: "#1e293b", marginBottom: 8 }}>{tr("Kód z pozvánky")}</label>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <input
                  id="prvni-servis-kod"
                  value={kod}
                  onChange={(e) => { setKod(e.target.value); setKodChyba(null); }}
                  onKeyDown={(e) => { if (e.key === "Enter" && !kodBusy) void prijmoutPozvanku(); }}
                  placeholder={tr("Vložte kód z e-mailu")}
                  autoFocus
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  style={{ ...POLE, flex: "1 1 180px", width: "auto", minWidth: 0, padding: "13px 14px" }}
                  {...priZamereni}
                />
                <button
                  type="button"
                  onClick={() => void prijmoutPozvanku()}
                  disabled={!kod.trim() || kodBusy}
                  style={{ flex: "none", padding: "13px 16px", borderRadius: 12, border: `1px solid ${B.accentText}`, background: "#ffffff", color: B.accentText, fontSize: 14, fontWeight: 700, fontFamily: PISMO, cursor: !kod.trim() || kodBusy ? "not-allowed" : "pointer", opacity: !kod.trim() || kodBusy ? 0.55 : 1 }}
                >
                  {kodBusy ? tr("Přidávám…") : tr("Přidat se")}
                </button>
              </div>
              {kodChyba && <div role="alert" style={{ marginTop: 8, fontSize: 12, lineHeight: 1.5, color: "#dc2626" }}>{kodChyba}</div>}
              <div style={{ marginTop: 8, fontSize: 12, lineHeight: 1.5, color: B.text3 }}>
                {email
                  ? <Tr t="Pozvánka platí pro e-mail, na který přišla – přihlášeni jste jako <strong>{email}</strong>." strong={(o) => <strong style={{ color: B.text2 }}>{o}</strong>} email={email} />
                  : tr("Pozvánka platí pro e-mail, na který přišla.")}
              </div>
            </div>
          )}
        </div>

        <div style={{ marginTop: 16, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 12, color: B.text3 }}>
          <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>
            {email ? tr("Přihlášen jako {email}", { email }) : tr("Přihlášen")}
          </span>
          <button type="button" onClick={onSignOut} style={{ ...odkaz, fontSize: 12, color: B.text3, textDecoration: "underline", fontWeight: 500 }}>
            {tr("Odhlásit se")}
          </button>
        </div>
      </div>
    </div>
  );
}
