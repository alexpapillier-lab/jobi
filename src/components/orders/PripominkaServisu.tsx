/**
 * Karta „Příští servis“ v detailu zakázky (E5).
 *
 * Ukazuje se jen se zapnutými připomínkami (Nastavení → Komunikace se zákazníkem →
 * Připomínky servisu) a ne u ukázkové zakázky. Datum jde zadat intervalem
 * nebo přesně, text a kanál podle výchozího nastavení.
 *
 * Duplicity: se sériovým číslem má zařízení jedinou čekající připomínku
 * (databáze ji přesune). Bez sériového čísla se nic nepřepisuje samo –
 * najde-li se podobná připomínka téhož zákazníka, obsluha rozhodne, jestli
 * jde o totéž zařízení.
 *
 * Souhlas se ukazuje pro zvolený kanál a kontakt (SMS = telefon, e-mail =
 * adresa). Rozhoduje server těsně před odesláním.
 */
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "../ui";
import { showToast } from "../Toast";
import { loadServiceConfig } from "../../lib/serviceSettingsSync";
import { useNazevServisuProSms } from "../../lib/smsNahled";
import {
  podobnePripominky,
  pripominkaZakazky,
  souhlasSPripominkou,
  ulozPripominku,
  zaznamenejEmailSouhlas,
  zneniEmailSouhlasu,
  zrusPripominku,
  type Pripominka,
  type StavSouhlasu,
} from "../../lib/pripominky";
import {
  INTERVALY_MESICU,
  MAX_DELKA_TEXTU,
  NAZVY_STAVU,
  chybaData,
  datumPoIntervalu,
  emailProSouhlas,
  mistniDatum,
  nastaveniPripominek,
  type KanalPripominky,
  type NastaveniPripominek,
} from "../../../supabase/functions/_shared/pripominky";
import { tr, trD, trText } from "../../i18n/preklad";
import { datumText } from "../../i18n/format";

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

/** Hlášky `chybaData` ze společného kódu – tady jen kvůli překladu. */
export const CHYBY_DATA = [trText("Zadejte datum."), trText("Datum musí být v budoucnu."), trText("Nejvýš 5 let dopředu.")];

const datumCZ = (iso: string) => datumText(new Date(iso + (iso.length === 10 ? "T12:00:00" : "")), { day: "numeric", month: "numeric", year: "numeric" });

function textSouhlasu(kanal: KanalPripominky, s: StavSouhlasu): string {
  if (kanal === "sms") {
    return {
      ano: tr("Zákazník má souhlas s obchodními SMS na tento telefon."),
      ne: tr("Zákazník nemá zaznamenaný souhlas s obchodními SMS (marketing) na tento telefon. Bez něj SMS připomínka neodejde. Souhlas zaznamenáte v panelu SMS nebo v kartě zákazníka."),
      odvolano: tr("Zákazník souhlas se SMS odvolal (nebo poslal STOP). SMS připomínka neodejde."),
      bez_kontaktu: tr("Zakázka nemá platný telefon – SMS připomínka neodejde."),
    }[s];
  }
  return {
    ano: tr("Zákazník má souhlas s obchodními e-maily na tuto adresu."),
    ne: tr("Zákazník nemá zaznamenaný souhlas s obchodními e-maily na tuto adresu. Bez něj e-mailová připomínka neodejde. Souhlas se SMS pro e-mail neplatí."),
    odvolano: tr("Zákazník se z obchodních e-mailů odhlásil nebo souhlas odvolal. E-mailová připomínka neodejde."),
    bez_kontaktu: tr("Zakázka nemá platný e-mail – e-mailová připomínka neodejde."),
  }[s];
}

export function PripominkaServisu({ serviceId, ticketId, telefon, email, customerId, deviceLabel, maSeriove, ukazka, nadpis, styl }: {
  serviceId: string;
  ticketId: string;
  telefon: string | null | undefined;
  email: string | null | undefined;
  customerId: string | null | undefined;
  deviceLabel: string | null | undefined;
  /** Má zakázka sériové číslo / IMEI? Bez něj se podobné připomínky nepřepisují samy. */
  maSeriove: boolean;
  ukazka?: boolean;
  /** Obal karty – kreslí se jen při zapnutých připomínkách. */
  nadpis: React.ReactNode;
  styl: React.CSSProperties;
}) {
  const nazevServisu = useNazevServisuProSms(serviceId) ?? "";
  const [nastaveni, setNastaveni] = useState<NastaveniPripominek | null>(null);
  const [pripominka, setPripominka] = useState<Pripominka | null>(null);
  const [nenacteno, setNenacteno] = useState(false);
  const [souhlas, setSouhlas] = useState<Partial<Record<KanalPripominky, StavSouhlasu>>>({});
  const [upravuji, setUpravuji] = useState(false);
  const [interval, setKdy] = useState<number | "datum">(12);
  const [datum, setDatum] = useState("");
  const [kanal, setKanal] = useState<KanalPripominky>("sms");
  const [text, setText] = useState("");
  const [ukladam, setUkladam] = useState(false);
  const [podobne, setPodobne] = useState<Pripominka[]>([]);
  /** undefined = obsluha ještě nerozhodla; null = jiné zařízení; id = nahradit. */
  const [nahradit, setNahradit] = useState<string | null | undefined>(undefined);
  const [souhlasPotvrzen, setSouhlasPotvrzen] = useState(false);

  const emailZakazky = emailProSouhlas(email);

  const nactiSouhlas = useCallback(async () => {
    const [sms, mail] = await Promise.all([
      souhlasSPripominkou(serviceId, "sms", { telefon }).catch(() => undefined),
      souhlasSPripominkou(serviceId, "email", { email }).catch(() => undefined),
    ]);
    setSouhlas({ sms, email: mail });
  }, [serviceId, telefon, email]);

  const nacti = useCallback(async () => {
    const n = nastaveniPripominek(await loadServiceConfig(serviceId));
    setNastaveni(n);
    if (!n.zapnuto || ukazka) return;
    try {
      setPripominka(await pripominkaZakazky(ticketId));
      setNenacteno(false);
    } catch {
      // Neví se, jestli připomínka existuje – „Bez připomínky“ by nebyla pravda.
      setNenacteno(true);
      return;
    }
    await nactiSouhlas();
  }, [serviceId, ticketId, ukazka, nactiSouhlas]);

  useEffect(() => { void nacti(); }, [nacti]);

  if (!nastaveni || !nastaveni.zapnuto || ukazka) return null;
  if (nenacteno && !upravuji) {
    return (
      <div id="detail-pripominka" style={styl}>
        {nadpis}
        <div role="alert" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", fontSize: 13 }}>
          <span style={{ color: "var(--muted)" }}>{tr("Připomínku se nepodařilo načíst.")}</span>
          <Button variant="soft" onClick={() => void nacti()}>{tr("Zkusit znovu")}</Button>
        </div>
      </div>
    );
  }

  const dnes = mistniDatum(new Date(), nastaveni.casovaZona);
  const cekajici = pripominka && (pripominka.stav === "planovano" || pripominka.stav === "odesila") ? pripominka : null;

  const zacniUpravu = async () => {
    setKdy(cekajici ? "datum" : nastaveni.intervalMesicu);
    setDatum(cekajici?.datum ?? datumPoIntervalu(dnes, nastaveni.intervalMesicu));
    setKanal(cekajici?.kanal ?? nastaveni.kanal);
    setText(cekajici?.text ?? nastaveni.text);
    setSouhlasPotvrzen(false);
    setNahradit(undefined);
    setPodobne([]);
    setUpravuji(true);
    // Bez sériového čísla: podobné připomínky jen nabídnout, nic samo nepřepsat.
    if (!maSeriove && !cekajici) {
      try {
        setPodobne(await podobnePripominky(serviceId, ticketId, customerId, deviceLabel));
      } catch {
        setPodobne([]);
      }
    }
  };

  const vyslednyDatum = interval === "datum" ? datum : datumPoIntervalu(dnes, interval);
  const chybaVDatu = chybaData(vyslednyDatum, dnes);
  const chyba = (chybaVDatu ? trD(chybaVDatu) : null)
    ?? (text.trim() ? null : tr("Napište text připomínky."))
    ?? (podobne.length > 0 && nahradit === undefined ? tr("Vyberte, jestli jde o totéž zařízení.") : null);

  const uloz = async () => {
    if (chyba) return;
    setUkladam(true);
    try {
      await ulozPripominku(ticketId, vyslednyDatum, kanal, text.trim(), nahradit ?? null);
      showToast(cekajici ? tr("Připomínka změněna.") : tr("Připomínka naplánována na {vyslednyDatum}.", { vyslednyDatum: datumCZ(vyslednyDatum) }), "success");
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
      showToast(tr("Připomínka zrušena."), "success");
      await nacti();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setUkladam(false);
    }
  };

  const zaznamenejSouhlas = async () => {
    if (!emailZakazky || !souhlasPotvrzen) return;
    setUkladam(true);
    try {
      await zaznamenejEmailSouhlas(serviceId, emailZakazky, ticketId, zneniEmailSouhlasu(nazevServisu, emailZakazky));
      showToast(tr("Souhlas s e-maily zaznamenán."), "success");
      setSouhlasPotvrzen(false);
      await nactiSouhlas();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setUkladam(false);
    }
  };

  const souhlasKanalu = (k: KanalPripominky) => souhlas[k];
  const kanalNahledu = upravuji ? kanal : cekajici?.kanal ?? null;
  const stavNahledu = kanalNahledu ? souhlasKanalu(kanalNahledu) : undefined;

  return (
    <div id="detail-pripominka" style={styl}>
      {nadpis}
      <div style={{ display: "grid", gap: 10, fontSize: 13 }}>
        {!upravuji && (
          <>
            {cekajici ? (
              <div>
                <div style={{ fontWeight: 700 }}>
                  {datumCZ(cekajici.datum)} · {cekajici.kanal === "sms" ? tr("SMS") : tr("e-mail")}
                  {cekajici.stav === "odesila" && <span style={{ color: "var(--muted)", fontWeight: 500 }}> · {trD(NAZVY_STAVU.odesila)}</span>}
                </div>
                <div style={{ color: "var(--muted)", marginTop: 2, whiteSpace: "pre-wrap" }}>{cekajici.text}</div>
              </div>
            ) : (
              <div style={{ color: "var(--muted)" }}>
                {pripominka
                  ? tr("Poslední připomínka: {stav}.", { stav: trD(NAZVY_STAVU[pripominka.stav]) + (pripominka.detail ? ` – ${pripominka.detail}` : "") })
                  : tr("Bez připomínky. Zákazníkovi můžete připomenout příští servis zařízení.")}
              </div>
            )}
            {kanalNahledu && stavNahledu && stavNahledu !== "ano" && (
              <div style={{ color: "var(--muted)", fontSize: 12 }}>{textSouhlasu(kanalNahledu, stavNahledu)}</div>
            )}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Button variant={cekajici ? "soft" : "primary"} disabled={ukladam || cekajici?.stav === "odesila"} onClick={() => void zacniUpravu()}>
                {cekajici ? tr("Změnit") : tr("Naplánovat připomínku")}
              </Button>
              {cekajici && cekajici.stav === "planovano" && (
                <Button variant="ghost" disabled={ukladam} onClick={() => void zrus()}>{tr("Zrušit připomínku")}</Button>
              )}
            </div>
          </>
        )}

        {upravuji && (
          <>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)", marginBottom: 4 }}>{tr("Kdy")}</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                {INTERVALY_MESICU.map((m) => (
                  <Button key={m} variant={interval === m ? "primary" : "soft"} onClick={() => setKdy(m)}>
                    {m < 12 ? tr("za {m} měs.", { m }) : m === 12 ? tr("za rok") : tr("za {m} roky", { m: m / 12 })}
                  </Button>
                ))}
                <Button variant={interval === "datum" ? "primary" : "soft"} onClick={() => { setKdy("datum"); if (!datum) setDatum(datumPoIntervalu(dnes, nastaveni.intervalMesicu)); }}>
                  {tr("Přesné datum")}
                </Button>
                {interval === "datum" && (
                  <input type="date" aria-label={tr("Datum příštího servisu")} value={datum} onChange={(e) => setDatum(e.target.value)} style={stylPole} />
                )}
              </div>
              {interval !== "datum" && <div style={{ color: "var(--muted)", fontSize: 12, marginTop: 4 }}>{tr("Připomínka odejde {vyslednyDatum} mezi 9. a 19. hodinou.", { vyslednyDatum: datumCZ(vyslednyDatum) })}</div>}
            </div>

            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)", marginBottom: 4 }}>{tr("Kanál")}</div>
              <div style={{ display: "flex", gap: 6 }}>
                <Button variant={kanal === "sms" ? "primary" : "soft"} onClick={() => setKanal("sms")}>{tr("SMS")}</Button>
                <Button variant={kanal === "email" ? "primary" : "soft"} onClick={() => setKanal("email")}>{tr("E-mail")}</Button>
              </div>
              {stavNahledu && (
                <div style={{ color: stavNahledu === "ano" ? "var(--text)" : "var(--muted)", fontSize: 12, marginTop: 4 }}>{textSouhlasu(kanal, stavNahledu)}</div>
              )}
              {kanal === "email" && stavNahledu === "ne" && emailZakazky && (
                <div style={{ marginTop: 8, padding: 10, borderRadius: 10, background: "var(--panel-2)", fontSize: 12 }}>
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>{tr("Zákazník souhlasí teď?")}</div>
                  {/* Znění souhlasu se ukládá jako doklad, proto zůstává česky. */}
                  <div style={{ color: "var(--muted)", marginBottom: 6 }}>„{zneniEmailSouhlasu(nazevServisu, emailZakazky)}“</div>
                  <label style={{ display: "inline-flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
                    <input type="checkbox" checked={souhlasPotvrzen} onChange={(e) => setSouhlasPotvrzen(e.target.checked)} />
                    {tr("Zákazník s tímto zněním u této zakázky výslovně souhlasil")}
                  </label>
                  <div style={{ marginTop: 6 }}>
                    <Button variant="soft" disabled={!souhlasPotvrzen || ukladam} onClick={() => void zaznamenejSouhlas()}>{tr("Zaznamenat souhlas")}</Button>
                  </div>
                </div>
              )}
            </div>

            {podobne.length > 0 && (
              <div style={{ padding: 10, borderRadius: 10, border: "1px solid var(--border)", fontSize: 12 }}>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>{tr("Zákazník už má připomínku pro „{deviceLabel}“", { deviceLabel: deviceLabel ?? "" })}</div>
                <div style={{ color: "var(--muted)", marginBottom: 6 }}>{tr("Zařízení nemá sériové číslo, takže nejde poznat, jestli je to stejný kus. Vyberte:")}</div>
                {podobne.map((p) => (
                  <label key={p.id} style={{ display: "flex", gap: 6, alignItems: "center", cursor: "pointer", marginBottom: 4 }}>
                    <input type="radio" name={`podobna-${ticketId}`} checked={nahradit === p.id} onChange={() => setNahradit(p.id)} />
                    {tr("Totéž zařízení – nahradit připomínku {datum} (zakázka {code})", { datum: datumCZ(p.datum), code: p.tickets?.code ?? "" })}
                  </label>
                ))}
                <label style={{ display: "flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
                  <input type="radio" name={`podobna-${ticketId}`} checked={nahradit === null} onChange={() => setNahradit(null)} />
                  {tr("Jiné zařízení – ponechat obě připomínky")}
                </label>
              </div>
            )}

            <div>
              <label htmlFor={`pripominka-text-${ticketId}`} style={{ display: "block", fontSize: 12, fontWeight: 600, color: "var(--muted)", marginBottom: 4 }}>{tr("Text")}</label>
              <textarea
                id={`pripominka-text-${ticketId}`}
                value={text}
                maxLength={MAX_DELKA_TEXTU}
                rows={3}
                onChange={(e) => setText(e.target.value)}
                style={{ ...stylPole, width: "100%", resize: "vertical" }}
              />
              <div style={{ color: "var(--muted)", fontSize: 12 }}>{tr("Proměnné jako v automatizacích: {{customer_name}}, {{device_label}}, {{service_name}}, {{service_phone}}.")}</div>
            </div>
            {chyba && <div role="alert" style={{ color: "var(--danger-text)", fontSize: 12 }}>{chyba}</div>}
            <div style={{ display: "flex", gap: 8 }}>
              <Button variant="primary" disabled={ukladam || !!chyba} onClick={() => void uloz()}>{ukladam ? tr("Ukládám…") : tr("Uložit")}</Button>
              <Button variant="ghost" disabled={ukladam} onClick={() => setUpravuji(false)}>{tr("Zpět")}</Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
