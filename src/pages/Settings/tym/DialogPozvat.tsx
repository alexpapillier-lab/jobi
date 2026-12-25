/**
 * Dialog „Pozvat člena“.
 *
 * Po odeslání se nezavře naslepo s toastem, ale ukáže výsledek: e-mail
 * odešel, nebo neodešel a proč – a hned nabídne odkaz ke zkopírování.
 * Dřív se v tom případě kód rovnou kopíroval do schránky, o čemž správce
 * často nevěděl, a pozvaný čekal na e-mail, který nepřišel.
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Input, Label, Segmented } from "../../../components/ui";
import { zkopirovat } from "../../../lib/schranka";
import { vytvorPozvanku, type VysledekPozvani } from "../../../lib/pozvanky";
import { tr, trD, trText, type TextKPrekladu } from "../../../i18n/preklad";
import { Tr } from "../../../i18n/Tr";

type Role = "member" | "admin";

const POPIS_ROLE: Record<Role, TextKPrekladu> = {
  member: trText("Pracuje se zakázkami, zákazníky a skladem. Co smí, upravíte po přijetí v Oprávněních."),
  admin: trText("Má navíc přístup k nastavení servisu a ke správě týmu."),
};

export function DialogPozvat({
  serviceId,
  nazevServisu,
  onClose,
  onOdeslano,
}: {
  serviceId: string;
  nazevServisu: string;
  onClose: () => void;
  /** Pozvánka vznikla (i když e-mail neodešel) – načíst tým znovu. */
  onOdeslano: () => void;
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [chyba, setChyba] = useState<string | null>(null);
  const [odesilam, setOdesilam] = useState(false);
  const [vysledek, setVysledek] = useState<VysledekPozvani | null>(null);
  const [zkopirovano, setZkopirovano] = useState(false);
  /* Ref je zámek, který platí hned – dvě rychlá kliknutí v jednom ticku
     by stav nezachytil a odešly by dva e-maily. */
  const zamek = useRef(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !zamek.current) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const odeslat = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (zamek.current) return;
    const adresa = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adresa)) {
      setChyba(tr("Zadejte e-mailovou adresu kolegy, např. jan.novak@firma.cz."));
      return;
    }
    zamek.current = true;
    setOdesilam(true);
    setChyba(null);
    const r = await vytvorPozvanku(serviceId, adresa, role);
    zamek.current = false;
    setOdesilam(false);
    if (!r.ok) {
      setChyba(r.chyba);
      return;
    }
    setVysledek(r.data);
    setZkopirovano(false);
    onOdeslano();
  };

  const kopiruj = async () => {
    if (!vysledek) return;
    setZkopirovano(await zkopirovat(vysledek.odkaz));
  };

  const znovu = () => {
    setVysledek(null);
    setEmail("");
    setRole("member");
    setChyba(null);
  };

  /* Portál do body: <main> má transform, takže by se position: fixed
     počítalo od obsahu stránky a ne od okna – dialog by byl useknutý. */
  return createPortal(
    <div
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 10000, padding: 16, overflowY: "auto" }}
      onClick={() => { if (!zamek.current) onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="dialog-pozvat-nadpis"
        style={{ background: "var(--panel)", borderRadius: 16, padding: 24, maxWidth: 440, width: "100%", maxHeight: "calc(100dvh - 32px)", overflowY: "auto", border: "1px solid var(--border)", boxShadow: "0 25px 60px rgba(0,0,0,0.22)" }}
        onClick={(e) => e.stopPropagation()}
      >
        {!vysledek ? (
          <form onSubmit={odeslat} noValidate>
            <div id="dialog-pozvat-nadpis" style={{ fontWeight: 950, fontSize: 16, color: "var(--text)" }}>{tr("Pozvat člena")}</div>
            <div style={{ fontSize: 13, color: "var(--muted)", margin: "6px 0 16px", lineHeight: 1.5 }}>
              {tr("Kolega dostane e-mail s odkazem do servisu {servis}. Pozvánka platí 14 dní.", { servis: nazevServisu })}
            </div>

            <Label>{tr("E-mail")}</Label>
            <Input
              type="email"
              value={email}
              onChange={(e) => { setEmail(e.target.value); setChyba(null); }}
              placeholder={tr("email@example.cz")}
              autoFocus
              autoComplete="off"
              invalid={!!chyba}
              disabled={odesilam}
              style={{ width: "100%" }}
            />

            <div style={{ marginTop: 14 }}>
              <Label>{tr("Role")}</Label>
              <Segmented<Role>
                value={role}
                onChange={setRole}
                ariaLabel={tr("Role pozvaného")}
                options={[
                  { value: "member", label: tr("Člen") },
                  { value: "admin", label: tr("Administrátor") },
                ]}
              />
              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 6, lineHeight: 1.45 }}>{trD(POPIS_ROLE[role])}</div>
            </div>

            {chyba && (
              <div role="alert" style={{ marginTop: 14, padding: "10px 12px", borderRadius: 10, background: "var(--danger-soft)", color: "var(--danger-text)", fontSize: 13, lineHeight: 1.45 }}>
                {chyba}
              </div>
            )}

            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 20 }}>
              <Button variant="ghost" onClick={onClose} disabled={odesilam}>{tr("Zrušit")}</Button>
              <Button variant="primary" type="submit" disabled={odesilam}>
                {odesilam ? tr("Posílám…") : tr("Pozvat")}
              </Button>
            </div>
          </form>
        ) : (
          <div>
            <div id="dialog-pozvat-nadpis" style={{ fontWeight: 950, fontSize: 16, color: "var(--text)" }}>
              {vysledek.email_sent
                ? vysledek.opakovana ? tr("Pozvánka odeslána znovu") : tr("Pozvánka odeslána")
                : tr("Pozvánka vytvořena, e-mail neodešel")}
            </div>
            <div style={{ fontSize: 13, color: "var(--text)", margin: "8px 0 0", lineHeight: 1.55 }}>
              {vysledek.email_sent ? (
                <>
                  <Tr t="Na <strong>{email}</strong> odešel e-mail s odkazem.{opakovana} Po přijetí se objeví v seznamu členů." strong={(o) => <strong>{o}</strong>} email={vysledek.invite.email} opakovana={vysledek.opakovana ? ` ${tr("Pozvánka na tuto adresu už čekala – odkaz zůstává stejný a platnost se prodloužila.")}` : ""} />
                </>
              ) : (
                <>
                  <Tr t="{duvod} Pozvánka pro <strong>{email}</strong> ale platí – zkopírujte odkaz a pošlete ho třeba zprávou." strong={(o) => <strong>{o}</strong>} duvod={vysledek.email_skipped_reason ? trD(vysledek.email_skipped_reason) : tr("E-mail se nepodařilo odeslat.")} email={vysledek.invite.email} />
                </>
              )}
            </div>
            <div style={{ marginTop: 14, padding: 12, borderRadius: 10, border: "1px solid var(--border)", fontSize: 12, color: "var(--muted)", lineHeight: 1.45 }}>
              {tr("Odkaz funguje jen pro {email}. Kdyby e-mail nedorazil (spam, překlep), pošlete ho jinou cestou.", { email: vysledek.invite.email })}
              <div style={{ marginTop: 8 }}>
                <Button size="sm" variant={vysledek.email_sent ? "soft" : "primary"} onClick={() => void kopiruj()}>
                  {zkopirovano ? tr("Zkopírováno ✓") : tr("Kopírovat odkaz")}
                </Button>
              </div>
            </div>
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 20 }}>
              <Button variant="ghost" onClick={znovu}>{tr("Pozvat dalšího")}</Button>
              <Button variant="primary" onClick={onClose}>{tr("Hotovo")}</Button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
