import { useEffect, useState } from "react";
import { Button } from "../../components/ui";
import { Card } from "../../lib/settingsUi";
import { SectionHeading } from "../../components/SectionHeading";
import { showToast } from "../../components/Toast";
import { reportError } from "../../lib/reportError";
import { detectPlatform } from "../../lib/errorLog";
import { supabase, supabaseUrl, supabaseFetch } from "../../lib/supabaseClient";
import { useStavPruvodcu } from "../../lib/pruvodci";
import { demoStopa, smazatDemoData } from "../../lib/demoData";
import { otevriVProhlizeci } from "../../lib/platform";

/**
 * Nastavení → Aplikace → Nápověda a podpora.
 *
 * Dvě věci na jednom místě: odkaz do nápovědy a formulář na hlášení chyby.
 * Formulář existuje proto, že hlášení e-mailem přicházela bez verze,
 * platformy a bez toho, co se dělo v logu. Uživatel napíše jen větu o tom,
 * co se stalo; zbytek si server dohledá sám.
 */
const NAPOVEDA_URL = "https://appjobi.com/napoveda";
export const PODPORA_MAIL = "info@appjobi.com";

/** Hlavní návody; že články existují, hlídá src/lib/napovedaOdkazy.test.ts. */
export const KAPITOLY: { id: string; nazev: string }[] = [
  { id: "prvni-kroky", nazev: "První kroky" },
  { id: "prijem-zakazky", nazev: "Příjem zakázky" },
  { id: "stavy-a-automatizace", nazev: "Stavy a automatizace" },
  { id: "nabidka-a-portal", nazev: "Nabídka a portál" },
  { id: "tisk-dokumentu", nazev: "Tisk a JobiDocs" },
  { id: "sms", nazev: "SMS zákazníkům" },
  { id: "faktury", nazev: "Faktury" },
  { id: "sklad", nazev: "Sklad a marže" },
  { id: "tym-a-pobocky", nazev: "Tým a oprávnění" },
  { id: "predplatne", nazev: "Předplatné" },
]

async function odeslatHlaseni(zprava: string, serviceId: string | null): Promise<{ ok?: boolean; error?: string }> {
  if (!supabase || !supabaseUrl) return { error: "Aplikace není připojená ke cloudu." };
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) return { error: "Nejste přihlášeni." };
  const res = await supabaseFetch(`${supabaseUrl}/functions/v1/support-report`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      message: zprava,
      serviceId,
      appVersion: import.meta.env.VITE_APP_VERSION ?? null,
      platform: detectPlatform(),
    }),
  });
  const raw = await res.text();
  const odpoved = raw ? JSON.parse(raw) : {};
  if (!res.ok) return { error: odpoved?.error ?? `Chyba ${res.status}` };
  return { ok: true };
}

export function HelpSupportSettings({ activeServiceId, onSpustitPruvodce, muzeSpravovat = false }: { activeServiceId: string | null; onSpustitPruvodce?: (id: string) => void; muzeSpravovat?: boolean }) {
  const pruvodci = useStavPruvodcu();
  /*
   * Ukázkové zakázky, ceník a díly, které dostane nový servis. Tlačítko na
   * jejich smazání bylo jen v kartě První kroky – kdo ji zavřel (nebo se
   * zavřela sama po dokončení), neměl ukázku jak smazat jinak než po kusech.
   */
  const [maUkazku, setMaUkazku] = useState(false);
  const [mazeUkazku, setMazeUkazku] = useState(false);
  useEffect(() => {
    if (!activeServiceId || !muzeSpravovat) { setMaUkazku(false); return; }
    let zruseno = false;
    void demoStopa(activeServiceId).then((st) => { if (!zruseno) setMaUkazku(!!st); });
    return () => { zruseno = true; };
  }, [activeServiceId, muzeSpravovat]);
  const smazatUkazku = async () => {
    if (!activeServiceId) return;
    setMazeUkazku(true);
    const res = await smazatDemoData(activeServiceId);
    setMazeUkazku(false);
    if (res.error) {
      showToast(res.error, "error");
      return;
    }
    setMaUkazku(false);
    showToast("Ukázková data smazána", "success");
  };
  const [zprava, setZprava] = useState("");
  const [odesila, setOdesila] = useState(false);
  const [odeslano, setOdeslano] = useState(false);

  const otevri = (id?: string) => {
    void otevriVProhlizeci(id ? `${NAPOVEDA_URL}/${id}` : NAPOVEDA_URL);
  };

  const odeslat = async () => {
    const text = zprava.trim();
    if (text.length < 10) {
      showToast("Napište prosím aspoň větu o tom, co se stalo.", "error");
      return;
    }
    setOdesila(true);
    try {
      const res = await odeslatHlaseni(text, activeServiceId);
      if (res.error) {
        showToast(res.error, "error");
        return;
      }
      setZprava("");
      setOdeslano(true);
      showToast("Hlášení odesláno. Ozveme se na váš e-mail.", "success");
    } catch (error) {
      reportError({
        code: "support.report_failed",
        error,
        userMessage: "Hlášení se nepodařilo odeslat. Napište nám prosím e-mailem.",
        source: "HelpSupportSettings",
        serviceId: activeServiceId,
      });
    } finally {
      setOdesila(false);
    }
  };

  const datumCz = (iso: string) => new Date(iso).toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric" });

  return (
    <>
      {maUkazku && (
        <Card>
          <SectionHeading size="sm">Ukázková data</SectionHeading>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginTop: "calc(-1 * var(--space-2))" }}>
            <div style={{ flex: "1 1 260px", color: "var(--muted)", fontSize: "var(--text-sm)" }}>
              V servisu jsou ukázkové zakázky, ceník a díly, které jsme připravili na vyzkoušení. Smazání odstraní jen je, vaše vlastní zakázky a zákazníci zůstanou.
            </div>
            <Button size="sm" variant="soft" onClick={() => void smazatUkazku()} disabled={mazeUkazku} data-tour="smazat-ukazkova-data">
              {mazeUkazku ? "Mažu…" : "Smazat ukázková data"}
            </Button>
          </div>
        </Card>
      )}

      <Card>
        <SectionHeading size="sm">Průvodci a novinky</SectionHeading>
        <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", marginTop: "calc(-1 * var(--space-2))" }}>
          Krátký průvodce ke každé stránce a části nastavení, jen k tomu, co máte zapnuté. Otazník v postranním panelu spustí průvodce k místu, kde právě jste.
        </div>
        <div style={{ marginTop: 14, display: "grid", gap: 6 }}>
          {pruvodci.dostupne.map((p) => {
            const novinka = pruvodci.novinky.includes(p.id);
            const proslo = pruvodci.videno[p.id];
            return (
              <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", borderRadius: 10, border: "1px solid var(--border)", background: novinka ? "var(--accent-soft)" : "var(--panel-2)" }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: "var(--text-sm)", color: "var(--text)" }}>
                    {p.nazev}
                    {novinka && <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 800, color: "var(--accent)", textTransform: "uppercase", letterSpacing: "0.04em" }}>Novinka</span>}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--muted)" }}>{p.popis}{proslo ? ` · prošli jste ${datumCz(proslo)}` : ""}</div>
                </div>
                <Button size="sm" variant={novinka ? "primary" : "soft"} onClick={() => onSpustitPruvodce?.(p.id)} disabled={!onSpustitPruvodce}>Spustit</Button>
              </div>
            );
          })}
          {pruvodci.dostupne.length === 0 && <div style={{ fontSize: 12, color: "var(--muted)" }}>Průvodci se načtou po přihlášení do servisu.</div>}
        </div>
      </Card>

      <Card>
        <SectionHeading size="sm">Nápověda</SectionHeading>
        <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", marginTop: "calc(-1 * var(--space-2))" }}>
          Návody ke všem částem Jobi na appjobi.com – co to je, k čemu je to dobré a jak na to. Najdete je i přes hledání v panelu ? v levém menu.
        </div>
        <div style={{ marginTop: 14, display: "flex", gap: 8, flexWrap: "wrap" }}>
          {KAPITOLY.map((k) => (
            <button
              key={k.id}
              type="button"
              onClick={() => otevri(k.id)}
              style={{
                padding: "6px 12px",
                borderRadius: 999,
                border: "1px solid var(--border)",
                background: "var(--panel-2)",
                color: "var(--text)",
                fontSize: "var(--text-sm)",
                cursor: "pointer",
              }}
            >
              {k.nazev}
            </button>
          ))}
        </div>
        <div style={{ marginTop: 14 }}>
          <Button variant="soft" onClick={() => otevri()}>Otevřít nápovědu</Button>
        </div>
      </Card>

      <Card>
        <SectionHeading size="sm">Nahlásit chybu</SectionHeading>
        <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", marginTop: "calc(-1 * var(--space-2))" }}>
          Popište, co jste dělali a co se stalo. K hlášení se automaticky přiloží verze aplikace, platforma
          a posledních deset chyb z logu vašeho servisu, takže nemusíte nic dohledávat.
        </div>
        <div style={{ marginTop: 14, display: "grid", gap: 10 }}>
          <textarea
            value={zprava}
            onChange={(e) => { setZprava(e.target.value); setOdeslano(false); }}
            rows={5}
            maxLength={4000}
            placeholder="Např. Při tisku zakázkového listu se okno zavře a nic se nevytiskne. Stalo se to poprvé dnes ráno."
            className="ui-input"
            style={{ resize: "vertical", fontFamily: "inherit", lineHeight: 1.6, padding: "10px 12px" }}
          />
          <div style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
            <span style={{ fontSize: "var(--text-xs)", color: "var(--muted)" }}>
              {odeslano ? "Hlášení odesláno, ozveme se na váš e-mail." : `Nebo napište na ${PODPORA_MAIL}.`}
            </span>
            <Button variant="primary" onClick={() => void odeslat()} disabled={odesila || zprava.trim().length < 10}>
              {odesila ? "Odesílám…" : "Odeslat hlášení"}
            </Button>
          </div>
        </div>
      </Card>
    </>
  );
}
