/**
 * Karta „Příští servis“ v detailu zakázky (E5).
 *
 * Ukazuje se jen se zapnutými připomínkami (Nastavení → Zakázky →
 * Připomínky servisu) a ne u ukázkové zakázky. Datum jde zadat intervalem
 * nebo přesně, text a kanál podle výchozího nastavení. Stejné zařízení má
 * vždy jen jednu čekající připomínku – opakovaná oprava ji přesune.
 * Souhlas se jen zobrazuje; rozhoduje server při odeslání (sms_souhlasy).
 */
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "../ui";
import { showToast } from "../Toast";
import { loadServiceConfig } from "../../lib/serviceSettingsSync";
import {
  pripominkaZakazky,
  souhlasSPripominkou,
  ulozPripominku,
  zrusPripominku,
  type Pripominka,
} from "../../lib/pripominky";
import {
  INTERVALY_MESICU,
  MAX_DELKA_TEXTU,
  NAZVY_STAVU,
  chybaData,
  datumPoIntervalu,
  mistniDatum,
  nastaveniPripominek,
  type KanalPripominky,
  type NastaveniPripominek,
} from "../../../supabase/functions/_shared/pripominky";

const stylPole: React.CSSProperties = {
  padding: "8px 10px",
  borderRadius: 10,
  border: "1px solid var(--border)",
  background: "var(--panel)",
  color: "var(--text)",
  fontSize: 13,
  fontFamily: "inherit",
  boxSizing: "border-box",
};

const datumCZ = (iso: string) => new Date(iso + (iso.length === 10 ? "T12:00:00" : "")).toLocaleDateString("cs-CZ");

const TEXT_SOUHLASU: Record<Awaited<ReturnType<typeof souhlasSPripominkou>>, string> = {
  ano: "Zákazník má souhlas s obchodními sděleními – připomínka odejde.",
  ne: "Zákazník nemá zaznamenaný souhlas s obchodními sděleními (marketing). Bez něj se připomínka neodešle. Souhlas zaznamenáte v panelu SMS nebo v kartě zákazníka.",
  odvolano: "Zákazník souhlas odvolal (nebo poslal STOP). Připomínka se neodešle.",
  bez_telefonu: "Zakázka nemá telefon. Souhlas se vede k telefonu, bez něj se připomínka neodešle.",
};

export function PripominkaServisu({ serviceId, ticketId, telefon, ukazka, nadpis, styl }: {
  serviceId: string;
  ticketId: string;
  telefon: string | null | undefined;
  ukazka?: boolean;
  /** Obal karty – kreslí se jen při zapnutých připomínkách. */
  nadpis: React.ReactNode;
  styl: React.CSSProperties;
}) {
  const [nastaveni, setNastaveni] = useState<NastaveniPripominek | null>(null);
  const [pripominka, setPripominka] = useState<Pripominka | null>(null);
  const [souhlas, setSouhlas] = useState<Awaited<ReturnType<typeof souhlasSPripominkou>> | null>(null);
  const [upravuji, setUpravuji] = useState(false);
  const [interval, setKdy] = useState<number | "datum">(12);
  const [datum, setDatum] = useState("");
  const [kanal, setKanal] = useState<KanalPripominky>("sms");
  const [text, setText] = useState("");
  const [ukladam, setUkladam] = useState(false);

  const dnes = mistniDatum(new Date());

  const nacti = useCallback(async () => {
    const n = nastaveniPripominek(await loadServiceConfig(serviceId));
    setNastaveni(n);
    if (!n.zapnuto || ukazka) return;
    try {
      const [p, s] = await Promise.all([pripominkaZakazky(ticketId), souhlasSPripominkou(serviceId, telefon).catch(() => null)]);
      setPripominka(p);
      setSouhlas(s);
    } catch {
      setPripominka(null);
    }
  }, [serviceId, ticketId, telefon, ukazka]);

  useEffect(() => { void nacti(); }, [nacti]);

  if (!nastaveni || !nastaveni.zapnuto || ukazka) return null;

  const cekajici = pripominka && (pripominka.stav === "planovano" || pripominka.stav === "odesila") ? pripominka : null;

  const zacniUpravu = () => {
    setKdy(cekajici ? "datum" : nastaveni.intervalMesicu);
    setDatum(cekajici?.datum ?? datumPoIntervalu(dnes, nastaveni.intervalMesicu));
    setKanal(cekajici?.kanal ?? nastaveni.kanal);
    setText(cekajici?.text ?? nastaveni.text);
    setUpravuji(true);
  };

  const vyslednyDatum = interval === "datum" ? datum : datumPoIntervalu(dnes, interval);
  const chyba = chybaData(vyslednyDatum, dnes) ?? (text.trim() ? null : "Napište text připomínky.");

  const uloz = async () => {
    if (chyba) return;
    setUkladam(true);
    try {
      await ulozPripominku(ticketId, vyslednyDatum, kanal, text.trim());
      showToast(cekajici ? "Připomínka změněna." : `Připomínka naplánována na ${datumCZ(vyslednyDatum)}.`, "success");
      setUpravuji(false);
      await nacti();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setUkladam(false);
    }
  };

  const zrus = async () => {
    if (!cekajici) return;
    setUkladam(true);
    try {
      await zrusPripominku(cekajici.id);
      showToast("Připomínka zrušena.", "success");
      await nacti();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setUkladam(false);
    }
  };

  return (
    <div id="detail-pripominka" style={styl}>
    {nadpis}
    <div style={{ display: "grid", gap: 10, fontSize: 13 }}>
      {!upravuji && (
        <>
          {cekajici ? (
            <div>
              <div style={{ fontWeight: 700 }}>
                {datumCZ(cekajici.datum)} · {cekajici.kanal === "sms" ? "SMS" : "e-mail"}
                {cekajici.stav === "odesila" && <span style={{ color: "var(--muted)", fontWeight: 500 }}> · {NAZVY_STAVU.odesila}</span>}
              </div>
              <div style={{ color: "var(--muted)", marginTop: 2, whiteSpace: "pre-wrap" }}>{cekajici.text}</div>
            </div>
          ) : (
            <div style={{ color: "var(--muted)" }}>
              {pripominka
                ? `Poslední připomínka: ${NAZVY_STAVU[pripominka.stav]}${pripominka.detail ? ` – ${pripominka.detail}` : ""}.`
                : "Bez připomínky. Zákazníkovi můžete připomenout příští servis zařízení."}
            </div>
          )}
          {souhlas && souhlas !== "ano" && <div style={{ color: "var(--muted)", fontSize: 12 }}>{TEXT_SOUHLASU[souhlas]}</div>}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button variant={cekajici ? "soft" : "primary"} disabled={ukladam || cekajici?.stav === "odesila"} onClick={zacniUpravu}>
              {cekajici ? "Změnit" : "Naplánovat připomínku"}
            </Button>
            {cekajici && cekajici.stav === "planovano" && (
              <Button variant="ghost" disabled={ukladam} onClick={() => void zrus()}>Zrušit připomínku</Button>
            )}
          </div>
        </>
      )}

      {upravuji && (
        <>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)", marginBottom: 4 }}>Kdy</div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              {INTERVALY_MESICU.map((m) => (
                <Button key={m} variant={interval === m ? "primary" : "soft"} onClick={() => setKdy(m)}>
                  {m < 12 ? `za ${m} měs.` : m === 12 ? "za rok" : `za ${m / 12} roky`}
                </Button>
              ))}
              <Button variant={interval === "datum" ? "primary" : "soft"} onClick={() => { setKdy("datum"); if (!datum) setDatum(datumPoIntervalu(dnes, nastaveni.intervalMesicu)); }}>
                Přesné datum
              </Button>
              {interval === "datum" && (
                <input type="date" aria-label="Datum příštího servisu" value={datum} min={datumPoIntervalu(dnes, 0)} onChange={(e) => setDatum(e.target.value)} style={stylPole} />
              )}
            </div>
            {interval !== "datum" && <div style={{ color: "var(--muted)", fontSize: 12, marginTop: 4 }}>Připomínka odejde {datumCZ(vyslednyDatum)} mezi 9. a 19. hodinou.</div>}
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)", marginBottom: 4 }}>Kanál</div>
            <div style={{ display: "flex", gap: 6 }}>
              <Button variant={kanal === "sms" ? "primary" : "soft"} onClick={() => setKanal("sms")}>SMS</Button>
              <Button variant={kanal === "email" ? "primary" : "soft"} onClick={() => setKanal("email")}>E-mail</Button>
            </div>
          </div>
          <div>
            <label htmlFor={`pripominka-text-${ticketId}`} style={{ display: "block", fontSize: 12, fontWeight: 600, color: "var(--muted)", marginBottom: 4 }}>Text</label>
            <textarea
              id={`pripominka-text-${ticketId}`}
              value={text}
              maxLength={MAX_DELKA_TEXTU}
              rows={3}
              onChange={(e) => setText(e.target.value)}
              style={{ ...stylPole, width: "100%", resize: "vertical" }}
            />
            <div style={{ color: "var(--muted)", fontSize: 12 }}>Proměnné jako v automatizacích: {"{{customer_name}}"}, {"{{device_label}}"}, {"{{service_name}}"}, {"{{service_phone}}"}.</div>
          </div>
          {chyba && <div role="alert" style={{ color: "#dc2626", fontSize: 12 }}>{chyba}</div>}
          <div style={{ display: "flex", gap: 8 }}>
            <Button variant="primary" disabled={ukladam || !!chyba} onClick={() => void uloz()}>{ukladam ? "Ukládám…" : "Uložit"}</Button>
            <Button variant="ghost" disabled={ukladam} onClick={() => setUpravuji(false)}>Zpět</Button>
          </div>
        </>
      )}
    </div>
    </div>
  );
}
