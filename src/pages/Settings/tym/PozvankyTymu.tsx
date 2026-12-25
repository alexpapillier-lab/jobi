/**
 * Čekající pozvánky v Týmu: komu šla, s jakou rolí, jestli odešel e-mail
 * a kdy vyprší. U každé „Poslat znovu“, „Kopírovat odkaz“ a „Zrušit“.
 *
 * Samostatná komponenta, aby ji přepracované Nastavení jen vložilo
 * (data načítá TeamSettings přes team-list a předá je sem).
 *
 * Dřív tu byl surový kód pozvánky a tlačítko „Zobrazit kód“ – kód je ale
 * k ničemu, když ho pozvaný nemá kam vložit. Odkaz otevře jobi a pozvánku
 * převezme sám, ať už pozvaný účet má, nebo ne.
 */
import { useState } from "react";
import { Button, Pill } from "../../../components/ui";
import { Card } from "../../../lib/settingsUi";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { showToast } from "../../../components/Toast";
import { zkopirovat } from "../../../lib/schranka";
import {
  nazevRolePozvanky,
  odkazPozvanky,
  posliPozvankuZnovu,
  stavPozvanky,
  zrusPozvanku,
  type Pozvanka,
} from "../../../lib/pozvanky";
import { tr, trD } from "../../../i18n/preklad";

type Akce = "znovu" | "odkaz" | "zrusit";

export function PozvankyTymu({
  serviceId,
  pozvanky,
  jmenaClenu,
  onZmena,
}: {
  serviceId: string;
  pozvanky: Pozvanka[];
  /** user_id → jméno/e-mail člena, ať jde ukázat, kdo pozvánku poslal. */
  jmenaClenu?: Record<string, string>;
  /** Po změně (znovu poslaná, zrušená) – TeamSettings znovu načte tým. */
  onZmena: () => void;
}) {
  const [probiha, setProbiha] = useState<{ id: string; akce: Akce } | null>(null);
  const [kZruseni, setKZruseni] = useState<Pozvanka | null>(null);

  if (pozvanky.length === 0) return null;

  const posliZnovu = async (p: Pozvanka) => {
    setProbiha({ id: p.id, akce: "znovu" });
    const r = await posliPozvankuZnovu(serviceId, p.id);
    setProbiha(null);
    if (!r.ok) {
      showToast(r.chyba, "error");
      if (r.kod === "invite_not_found") onZmena();
      return;
    }
    if (r.data.email_sent) {
      showToast(tr("Pozvánka znovu odeslána na {email}. Platí dalších 14 dní.", { email: p.email }), "success");
    } else {
      const zkopirovano = await zkopirovat(r.data.odkaz);
      showToast(
        `${r.data.email_skipped_reason ? trD(r.data.email_skipped_reason) : tr("E-mail se nepodařilo odeslat.")}${zkopirovano ? ` ${tr("Odkaz je ve schránce.")}` : ""}`,
        "error",
      );
    }
    onZmena();
  };

  const kopirujOdkaz = async (p: Pozvanka) => {
    setProbiha({ id: p.id, akce: "odkaz" });
    const r = await odkazPozvanky(serviceId, p.id);
    setProbiha(null);
    if (!r.ok) {
      showToast(r.chyba, "error");
      if (r.kod === "invite_not_found") onZmena();
      return;
    }
    if (!r.data.platny) {
      showToast(tr("Pozvánka vypršela, odkaz už nefunguje. Použijte „Poslat znovu“."), "error");
      return;
    }
    const ok = await zkopirovat(r.data.odkaz);
    showToast(
      ok
        ? tr("Odkaz pro {email} je ve schránce. Pošlete ho třeba zprávou – funguje jen pro tuto adresu.", { email: p.email })
        : tr("Odkaz se nepodařilo zkopírovat: {odkaz}", { odkaz: r.data.odkaz }),
      ok ? "success" : "error",
    );
  };

  const zrus = async () => {
    const p = kZruseni;
    if (!p) return;
    setProbiha({ id: p.id, akce: "zrusit" });
    const r = await zrusPozvanku(serviceId, p.id);
    setProbiha(null);
    setKZruseni(null);
    if (!r.ok && r.kod !== "invite_not_found") {
      showToast(r.chyba, "error");
      return;
    }
    showToast(r.ok ? tr("Pozvánka pro {email} je zrušená. Odkaz z e-mailu už nefunguje.", { email: p.email }) : r.chyba, r.ok ? "success" : "error");
    onZmena();
  };

  return (
    <div style={{ marginTop: 16 }}>
      <Card data-tour="settings-team-cekajici">
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 4 }}>
          <div style={{ fontWeight: 950, fontSize: 14, color: "var(--text)" }}>{tr("Čekající pozvánky")}</div>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>{pozvanky.length}</div>
        </div>
        <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 12, lineHeight: 1.5 }}>
          {tr("Pozvánka platí 14 dní a jen pro adresu, na kterou šla. Dokud čeká, zabírá místo v tarifu.")}
        </div>
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 10 }}>
          {pozvanky.map((p) => {
            const stav = stavPozvanky(p);
            const zve = p.invited_by ? jmenaClenu?.[p.invited_by] : undefined;
            const tady = probiha?.id === p.id;
            return (
              <li
                key={p.id}
                data-pozvanka={p.email}
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 12,
                  padding: 12,
                  borderRadius: 12,
                  border: "1px solid var(--border)",
                  background: "var(--panel)",
                }}
              >
                <div style={{ flex: "1 1 240px", minWidth: 0 }}>
                  <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                    <span style={{ fontWeight: 700, fontSize: 13, color: "var(--text)", overflowWrap: "anywhere" }}>{p.email}</span>
                    <Pill>{nazevRolePozvanky(p.role)}</Pill>
                    <Pill color={stav.barva} dot>{stav.stitek}</Pill>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4, lineHeight: 1.45 }}>
                    {stav.popis}
                    {zve ? ` ${tr("Zve: {jmeno}.", { jmeno: zve })}` : ""}
                  </div>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  <Button size="sm" variant={stav.vyprsela || stav.emailNeodesel ? "primary" : "soft"} disabled={!!probiha} onClick={() => void posliZnovu(p)}>
                    {tady && probiha?.akce === "znovu" ? tr("Posílám…") : tr("Poslat znovu")}
                  </Button>
                  {!stav.vyprsela && (
                    <Button size="sm" variant="soft" disabled={!!probiha} onClick={() => void kopirujOdkaz(p)}>
                      {tady && probiha?.akce === "odkaz" ? tr("Kopíruji…") : tr("Kopírovat odkaz")}
                    </Button>
                  )}
                  <Button size="sm" variant="danger" disabled={!!probiha} onClick={() => setKZruseni(p)}>
                    {tr("Zrušit")}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
      <ConfirmDialog
        open={!!kZruseni}
        title={tr("Zrušit pozvánku?")}
        message={kZruseni ? tr("Odkaz v pozvánce pro {email} přestane fungovat a uvolní se místo v tarifu. Pozvat jde znovu kdykoli.", { email: kZruseni.email }) : ""}
        confirmLabel={tr("Zrušit pozvánku")}
        cancelLabel={tr("Ponechat")}
        variant="danger"
        onConfirm={zrus}
        onCancel={() => setKZruseni(null)}
      />
    </div>
  );
}
