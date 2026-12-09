import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Card, FieldLabel, TextInput } from "../../lib/settingsUi";
import { Button, SettingRow, SettingRows } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { supabase } from "../../lib/supabaseClient";
import { PRAVIDLO_HESLA } from "../../lib/pravidlaHesla";
import { MAX_FAKTORU, dokonciZapnuti, jePlatnyKod, nactiFaktory, vypniFaktor, zacniZapnuti, zrusNedokoncene, type Faktor, type NoveZapnuti } from "../../lib/mfa";
import { adresaNavratu, appleZapnuty } from "../../lib/prihlaseniApple";
import { isWeb } from "../../lib/platform";
import { poskytovatelZapnuty, spustOAuth } from "../../lib/prihlaseniOAuth";

/**
 * Nastavení → Můj účet → Přihlášení a zabezpečení.
 *
 *  - Dvoufázové ověření ověřovací aplikací (TOTP, lib/mfa.ts): zapnutí,
 *    záložní zařízení, vypnutí. Zatím dobrovolné.
 *  - Propojení s Apple pro účty, které se přes Apple přihlásit chtějí, ale
 *    u Apple používají skrytý e-mail (automatické propojení podle e-mailu
 *    by u nich nefungovalo).
 *  - Propojení s Google pro účty, jejichž e-mail u Google je jiný než v jobi
 *    (stejný e-mail se propojí sám při prvním přihlášení přes Google).
 *  - Pravidlo hesla (heslo se mění přes „Zapomněl jsem heslo“).
 */
export function PrihlaseniZabezpeceniSection({ doporucit }: { doporucit: boolean }) {
  const [faktory, setFaktory] = useState<Faktor[] | null>(null);
  const [chybaNacteni, setChybaNacteni] = useState("");
  const [nove, setNove] = useState<NoveZapnuti | null>(null);
  const [nazev, setNazev] = useState("");
  const [kod, setKod] = useState("");
  const [pracuje, setPracuje] = useState(false);
  const [odebrat, setOdebrat] = useState<Faktor | null>(null);
  const [apple, setApple] = useState<{ zapnuty: boolean; propojeny: boolean }>({ zapnuty: false, propojeny: false });
  const [google, setGoogle] = useState<{ zapnuty: boolean; propojeny: boolean }>({ zapnuty: false, propojeny: false });

  const nacti = useCallback(async () => {
    if (!supabase) return;
    try {
      setFaktory(await nactiFaktory(supabase));
      setChybaNacteni("");
    } catch (e) {
      setChybaNacteni(e instanceof Error ? e.message : "Nepodařilo se načíst.");
    }
  }, []);

  useEffect(() => {
    void nacti();
    if (!supabase) return;
    let zruseno = false;
    const klient = supabase;
    void (async () => {
      // Apple jen na webu, Google i v aplikaci (návrat přes jobi://prihlaseni).
      const [appleZap, googleZap] = await Promise.all([isWeb() ? appleZapnuty() : Promise.resolve(false), poskytovatelZapnuty("google")]);
      if ((!appleZap && !googleZap) || zruseno) return;
      const { data } = await klient.auth.getUserIdentities();
      if (zruseno) return;
      const ma = (p: string) => !!data?.identities?.some((i) => i.provider === p);
      setApple({ zapnuty: appleZap, propojeny: ma("apple") });
      setGoogle({ zapnuty: googleZap, propojeny: ma("google") });
    })();
    return () => { zruseno = true; };
  }, [nacti]);

  /*
   * Rozdělané zapnutí (QR bez opsaného kódu) neplatí – po odchodu ze stránky ho
   * uklidíme. Jen při odchodu (unmount): úklid navázaný na změnu `nove` se
   * spouštěl i po úspěšném zapnutí (nove → null) a smazal právě ověřenou aplikaci.
   */
  const nedokoncene = useRef<string | null>(null);
  useEffect(() => () => {
    const factorId = nedokoncene.current;
    if (factorId && supabase) void zrusNedokoncene(supabase, factorId);
  }, []);

  const zacni = async () => {
    if (!supabase) return;
    setPracuje(true);
    try {
      const vychozi = (faktory?.length ?? 0) === 0 ? "Hlavní zařízení" : "Záložní zařízení";
      const zapnuti = await zacniZapnuti(supabase, nazev.trim() || vychozi);
      nedokoncene.current = zapnuti.factorId;
      setNove(zapnuti);
      setKod("");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Nepodařilo se zapnout.", "error");
    } finally {
      setPracuje(false);
    }
  };

  const potvrd = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase || !nove) return;
    if (!jePlatnyKod(kod)) { showToast("Kód má šest číslic.", "error"); return; }
    setPracuje(true);
    try {
      await dokonciZapnuti(supabase, nove.factorId, kod);
      nedokoncene.current = null;
      setNove(null);
      setNazev("");
      setKod("");
      showToast("Dvoufázové ověření je zapnuté", "success");
      await nacti();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Kód se nepodařilo ověřit.", "error");
    } finally {
      setPracuje(false);
    }
  };

  const zrusit = async () => {
    if (supabase && nove) await zrusNedokoncene(supabase, nove.factorId);
    nedokoncene.current = null;
    setNove(null);
    setKod("");
  };

  const proved = async () => {
    if (!supabase || !odebrat) return;
    setPracuje(true);
    try {
      await vypniFaktor(supabase, odebrat.id);
      showToast("Ověřovací aplikace odebrána", "success");
      await nacti();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Nepodařilo se odebrat.", "error");
    } finally {
      setPracuje(false);
      setOdebrat(null);
    }
  };

  const propojitApple = async () => {
    if (!supabase) return;
    const { error } = await supabase.auth.linkIdentity({ provider: "apple", options: { redirectTo: adresaNavratu() } });
    if (error) {
      showToast(/manual.*link.*disabled|linking.*disabled/i.test(error.message)
        ? "Propojení účtů zatím není zapnuté. Napište nám na info@appjobi.com."
        : "Propojení s Apple se nepodařilo spustit.", "error");
    }
  };

  const propojitGoogle = async () => {
    const chyba = await spustOAuth("google", { propojit: true });
    if (chyba) showToast(chyba, "error");
  };

  const zapnuto = (faktory?.length ?? 0) > 0;
  const lzePridat = (faktory?.length ?? 0) < MAX_FAKTORU;

  return (
    <Card>
      <div data-sekce-zabezpeceni>
      <div style={{ fontWeight: 900, fontSize: "var(--text-base)", marginBottom: "var(--space-2)", color: "var(--text)" }}>Přihlášení a zabezpečení</div>
      <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginBottom: "var(--space-4)" }}>
        Dvoufázové ověření chrání účet, i kdyby někdo získal vaše heslo: po hesle se ještě zadává kód z ověřovací aplikace v telefonu
        (Google Authenticator, Microsoft Authenticator, 1Password, Hesla v iPhonu…).
      </div>
      {doporucit && !zapnuto && faktory !== null && (
        <div data-mfa-doporuceni style={{ padding: "var(--space-3)", borderRadius: "var(--radius-sm)", background: "var(--panel-2)", border: "1px solid var(--border)", color: "var(--text)", fontSize: "var(--text-sm)", marginBottom: "var(--space-4)" }}>
          Jako vlastník nebo správce servisu máte přístup ke všem jeho datům. Dvoufázové ověření vám doporučujeme zapnout.
        </div>
      )}
      <SettingRows>
        <SettingRow
          dataTour="settings-profil-mfa"
          label="Dvoufázové ověření"
          description={
            chybaNacteni ? chybaNacteni
              : faktory === null ? "Zjišťuji…"
                : zapnuto ? `Zapnuto (${faktory.length === 1 ? "1 zařízení" : `${faktory.length} zařízení`}). Při přihlášení se zadává kód.`
                  : "Vypnuto. Přihlášení chce jen heslo."
          }
          control={
            !nove && lzePridat && faktory !== null ? (
              <span style={{ display: "inline-flex", gap: 6, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>
                <span style={{ fontSize: 12, opacity: 0.75 }}>Název zařízení (jen pro vás)</span>
                <TextInput
                  value={nazev}
                  onChange={(e) => setNazev(e.target.value)}
                  placeholder={zapnuto ? "např. Správce hesel" : "např. Můj iPhone"}
                  aria-label="Název zařízení"
                  maxLength={40}
                  style={{ width: 160 }}
                />
                <Button size="sm" variant={zapnuto ? "soft" : "primary"} onClick={() => void zacni()} disabled={pracuje}>
                  {zapnuto ? "Přidat záložní zařízení" : "Zapnout"}
                </Button>
              </span>
            ) : null
          }
        />
        {(faktory ?? []).map((f) => (
          <SettingRow
            key={f.id}
            label={f.nazev}
            description={f.vytvoreno ? `Přidáno ${new Date(f.vytvoreno).toLocaleDateString("cs-CZ")}` : "Ověřovací aplikace"}
            control={<Button size="sm" variant="danger" onClick={() => setOdebrat(f)} disabled={pracuje}>Odebrat</Button>}
          />
        ))}
        {google.zapnuty && (
          <SettingRow
            label="Přihlášení přes Google"
            description={google.propojeny ? "Účet je propojený s účtem Google." : "Se stejným e-mailem u Google se účet propojí sám při prvním přihlášení. Máte u Google jiný e-mail? Propojte ho tady."}
            control={google.propojeny ? null : <Button size="sm" variant="soft" onClick={() => void propojitGoogle()}>Propojit s Google</Button>}
          />
        )}
        {apple.zapnuty && (
          <SettingRow
            label="Přihlášení přes Apple"
            description={apple.propojeny ? "Účet je propojený s Apple ID." : "Propojte účet s Apple ID a přihlašujte se tlačítkem Apple – i když u Apple skrýváte e-mail."}
            control={apple.propojeny ? null : <Button size="sm" variant="soft" onClick={() => void propojitApple()}>Propojit s Apple</Button>}
          />
        )}
        <SettingRow
          label="Heslo"
          description={`${PRAVIDLO_HESLA} Heslo změníte přes „Zapomněl jsem heslo“ na přihlašovací obrazovce.`}
          control={null}
        />
      </SettingRows>

      {nove && (
        <form onSubmit={potvrd} data-mfa-zapnuti style={{ marginTop: "var(--space-4)", display: "grid", gap: "var(--space-3)", padding: "var(--space-4)", borderRadius: "var(--radius-md, 12px)", border: "1px solid var(--border)", background: "var(--panel)" }}>
          <div style={{ fontWeight: 800 }}>1. Naskenujte QR kód v ověřovací aplikaci</div>
          <div style={{ display: "flex", gap: "var(--space-4)", flexWrap: "wrap", alignItems: "center" }}>
            <img src={nove.qr} alt="QR kód pro ověřovací aplikaci" width={180} height={180} style={{ background: "#fff", borderRadius: 8, padding: 6 }} />
            <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", maxWidth: 360, lineHeight: 1.5 }}>
              Nejde naskenovat? V aplikaci zvolte ruční zadání a opište klíč:
              <div data-mfa-klic style={{ marginTop: 6, fontFamily: "ui-monospace, Menlo, monospace", color: "var(--text)", wordBreak: "break-all", userSelect: "all" }}>{nove.tajemstvi}</div>
            </div>
          </div>
          <div>
            <FieldLabel>2. Opište šestimístný kód z aplikace</FieldLabel>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <TextInput
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={6}
                value={kod}
                onChange={(e) => setKod(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="000000"
                aria-label="Kód z ověřovací aplikace"
                style={{ width: 140, textAlign: "center", letterSpacing: 6 }}
                autoFocus
              />
              <Button variant="primary" type="submit" disabled={pracuje || kod.length !== 6}>{pracuje ? "Ověřuji…" : "Zapnout"}</Button>
              <Button variant="ghost" type="button" onClick={() => void zrusit()} disabled={pracuje}>Zrušit</Button>
            </div>
          </div>
          <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", lineHeight: 1.5 }}>
            Tip: přidejte pak i záložní zařízení (druhý telefon, tablet nebo správce hesel). Když o telefon přijdete, přihlásíte se kódem ze zálohy.
          </div>
        </form>
      )}

      <ConfirmDialog
        open={!!odebrat}
        title="Odebrat ověřovací aplikaci?"
        message={
          (faktory?.length ?? 0) <= 1
            ? "Je to jediné zařízení – dvoufázové ověření se tím vypne a přihlášení bude chtít jen heslo."
            : `Kódy z „${odebrat?.nazev ?? ""}“ přestanou platit. Ostatní zařízení zůstanou.`
        }
        confirmLabel="Odebrat"
        variant="danger"
        onConfirm={proved}
        onCancel={() => setOdebrat(null)}
      />
      </div>
    </Card>
  );
}
