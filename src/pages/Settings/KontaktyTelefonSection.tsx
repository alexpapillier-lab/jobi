import { useCallback, useEffect, useState } from "react";
import { Card, FieldLabel, TextInput } from "../../lib/settingsUi";
import { Button } from "../../components/ui";
import { CopyButton } from "../../components/CopyButton";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { showToast } from "../../components/Toast";
import { useAuth } from "../../auth/AuthProvider";
import { reportError } from "../../lib/reportError";
import { stahnoutSoubor } from "../../lib/stahnoutSoubor";
import { KONTAKTY_SERVER, nactiPristupy, profilIphone, vytvorPristup, zrusPristup, type PristupKontakty } from "../../lib/kontaktyTelefon";
import { datumCasText } from "../../i18n/format";
import { tr } from "../../i18n/preklad";
import { Tr } from "../../i18n/Tr";

/**
 * Nastavení → Moje aplikace → Kontakty v telefonu.
 *
 * Každý si vytvoří přístup pro svůj telefon (jméno + heslo jen pro kontakty).
 * Telefon pak zákazníky servisu stahuje přes CardDAV a aktualizuje sám –
 * jen pro čtení. Vlastník a admin vidí přístupy celého týmu a můžou zrušit
 * třeba ztracený telefon (RLS kontakty_pristupy).
 */
export function KontaktyTelefonSection({ serviceId, serviceName }: { serviceId: string | null; serviceName: string }) {
  const { session } = useAuth();
  const mojeId = session?.user?.id ?? null;
  const [pristupy, setPristupy] = useState<PristupKontakty[]>([]);
  const [nazev, setNazev] = useState("");
  const [novy, setNovy] = useState<{ login: string; heslo: string } | null>(null);
  const [pracuje, setPracuje] = useState(false);
  const [zrusit, setZrusit] = useState<PristupKontakty | null>(null);

  const nacti = useCallback(async () => {
    if (!serviceId) return;
    try {
      setPristupy(await nactiPristupy(serviceId));
    } catch (error) {
      reportError({ code: "kontakty.load_failed", error, userMessage: tr("Přístupy pro telefon se nepodařilo načíst."), source: "KontaktyTelefonSection", serviceId });
    }
  }, [serviceId]);
  useEffect(() => { setNovy(null); void nacti(); }, [nacti]);

  if (!serviceId) return null;

  const pridat = async () => {
    if (pracuje) return;
    setPracuje(true);
    try {
      setNovy(await vytvorPristup(serviceId, nazev));
      setNazev("");
      await nacti();
    } catch (error) {
      reportError({ code: "kontakty.create_failed", error, userMessage: error instanceof Error ? error.message : tr("Přístup se nepodařilo vytvořit."), source: "KontaktyTelefonSection", serviceId });
    } finally {
      setPracuje(false);
    }
  };

  const radek = (popis: string, hodnota: string, kopie = true) => (
    <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, flexWrap: "wrap" }}>
      <span style={{ color: "var(--muted)", minWidth: 120 }}>{popis}</span>
      <code style={{ fontWeight: 700, fontSize: 14, background: "var(--panel-2)", padding: "2px 8px", borderRadius: 6, userSelect: "all" }}>{hodnota}</code>
      {kopie && <CopyButton value={hodnota} label={popis.toLowerCase()} />}
    </div>
  );
  const datum = (iso: string | null) => (iso ? datumCasText(new Date(iso), { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" }) : tr("zatím ne"));

  return (
    <Card>
      <div style={{ marginBottom: 12 }}>
        <div style={{ fontWeight: 900, fontSize: 16, color: "var(--text)" }}>{tr("Zákazníci v telefonu")}</div>
        <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 4, maxWidth: 640 }}>
          {tr("Zákazníci servisu {serviceName} se objeví v Kontaktech telefonu a aktualizují se sami – i s firmou, adresou a posledními zakázkami v poznámce. Když zákazník volá, hned vidíte, kdo to je. Kontakty jsou jen pro čtení, upravují se v jobi.", { serviceName })}
        </div>
      </div>

      {novy ? (
        <div style={{ display: "grid", gap: 10, padding: 14, borderRadius: 12, border: "1px solid var(--accent)", background: "var(--accent-soft)", marginBottom: 14 }}>
          <div style={{ fontWeight: 800 }}>{tr("Přístup je vytvořený. Heslo se ukáže jen teď – opište ho do telefonu, nebo stáhněte profil.")}</div>
          {radek("Server", KONTAKTY_SERVER)}
          {radek(tr("Uživatel"), novy.login)}
          {radek("Heslo", novy.heslo)}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button size="sm" variant="primary" onClick={() => stahnoutSoubor(profilIphone({ ...novy, servis: serviceName }), `Jobi-kontakty-${novy.login}.mobileconfig`, "application/x-apple-aspen-config")}>
              {tr("Stáhnout profil pro iPhone")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setNovy(null)}>{tr("Hotovo")}</Button>
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.5 }}>
            <Tr t="<b>iPhone (nejjednodušší):</b> otevřete tuhle stránku v Safari na iPhonu, stáhněte profil a v Nastavení → Profil stažen ho nainstalujte.<br/><b2>iPhone ručně:</b2> Nastavení → Kontakty → Účty → Přidat účet → Jiné → Přidat účet CardDAV → Server, Uživatel a Heslo z tabulky výš.<br2/><b3>Android:</b3> nainstalujte aplikaci DAVx⁵, přidejte účet „Přihlášení pomocí URL a uživatelského jména“, URL <code>https://{KONTAKTY_SERVER}/carddav/</code>, uživatel a heslo z tabulky." b={(o) => <b>{o}</b>} br={<br />} b2={(o) => <b>{o}</b>} br2={<br />} b3={(o) => <b>{o}</b>} code={(o) => <code>{o}</code>} KONTAKTY_SERVER={KONTAKTY_SERVER} />
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 14 }}>
          <div style={{ flex: "1 1 220px", minWidth: 0 }}>
            <FieldLabel>{tr("Název telefonu")}</FieldLabel>
            <TextInput value={nazev} onChange={(e) => setNazev(e.target.value)} placeholder={tr("např. iPhone Alex")} />
          </div>
          <Button variant="primary" onClick={() => void pridat()} disabled={pracuje}>{pracuje ? tr("Vytvářím…") : tr("Přidat telefon")}</Button>
        </div>
      )}

      {pristupy.length > 0 && (
        <div style={{ display: "grid", gap: 6 }}>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--muted)" }}>{tr("Připojené telefony")}</div>
          {pristupy.map((p) => (
            <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", borderRadius: 10, border: "1px solid var(--border)", flexWrap: "wrap" }}>
              <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                <div style={{ fontWeight: 700 }}>{p.nazev || tr("Telefon")}{p.userId !== mojeId && <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 500 }}> {tr("· kolega")}</span>}</div>
                <div style={{ fontSize: 12, color: "var(--muted)" }}>{tr("{login} · naposledy synchronizováno {lastUsedAt}", { login: p.login, lastUsedAt: datum(p.lastUsedAt) })}</div>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setZrusit(p)}>{tr("Zrušit")}</Button>
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={!!zrusit}
        title={tr("Zrušit přístup telefonu?")}
        message={zrusit ? tr("Telefon „{nazev}“ přestane dostávat zákazníky a změny. Kontakty, které už v něm jsou, zůstanou, dokud účet v nastavení telefonu neodeberete.", { nazev: zrusit.nazev || zrusit.login }) : ""}
        confirmLabel={tr("Zrušit přístup")}
        variant="danger"
        onCancel={() => setZrusit(null)}
        onConfirm={async () => {
          const p = zrusit;
          setZrusit(null);
          if (!p) return;
          try {
            await zrusPristup(p.id);
            showToast(tr("Přístup zrušen."), "success");
            await nacti();
          } catch (error) {
            reportError({ code: "kontakty.revoke_failed", error, userMessage: error instanceof Error ? error.message : tr("Zrušení se nepodařilo."), source: "KontaktyTelefonSection", serviceId });
          }
        }}
      />
    </Card>
  );
}
