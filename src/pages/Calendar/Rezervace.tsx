import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "../../components/ui";
import { ChevronDownIcon } from "../../components/icons";
import { showToast } from "../../components/Toast";
import { DateTimePicker } from "../../components/DateTimePicker";
import { useEntitlements } from "../../hooks/useEntitlements";
import {
  type Rezervace,
  casTerminu,
  intervalRezervace,
  jeKdykoliv,
  kolizeRezervaci,
  nactiRezervace,
  nastavStavRezervace,
  oznamZakaznikovi,
  popisHistorie,
  popisOznameni,
  popisTerminu,
  presunRezervaci,
  sledujRezervace,
} from "../../lib/rezervace";
import { tr, trD, trN, trText } from "../../i18n/preklad";
import { casText, cisloText, datumText } from "../../i18n/format";

/**
 * Rezervace z webu v Kalendáři.
 *
 * Seznam nahoře (nové a potvrzené podle termínu, bez termínu na konci)
 * a tytéž rezervace jako položky v Agendě a na časové ose (viz Calendar.tsx).
 * Potvrzení, přesun i zrušení jdou přes jeden dialog, který rovnou nabídne
 * oznámení zákazníkovi e-mailem (a SMS se souhlasem); u řádku je pak vidět,
 * jestli a kudy zákazník zprávu dostal.
 */

/** Akce z dialogu. */
export type AkceRezervace = "potvrdit" | "presunout" | "zrusit";

/** Otevření rezervace odjinud (Agenda, Dnes): `{ id, akce? }`. */
export const UDALOST_OTEVRIT_REZERVACI = "jobsheet:rezervace-otevrit";
/* Kalendář se připojí až při první návštěvě – požadavek z Dnes, který
   přijde dřív, se tu počká. */
let cekajiciOtevreni: { id: string; akce?: AkceRezervace } | null = null;
export function otevritRezervaci(id: string, akce?: AkceRezervace) {
  cekajiciOtevreni = { id, akce };
  window.dispatchEvent(new CustomEvent(UDALOST_OTEVRIT_REZERVACI, { detail: { id, akce } }));
  window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "calendar" } }));
}

/** Načtení rezervací servisu + realtime + pojistky (návrat do okna, minuta). */
export function useRezervace(activeServiceId: string | null): { rezervace: Rezervace[]; nacti: () => Promise<void> } {
  const [rezervace, setRezervace] = useState<Rezervace[]>([]);
  // Odpověď pro předchozí servis (nebo starší dotaz) nesmí přepsat novější.
  const poradiRef = useRef(0);
  const nacti = useCallback(async () => {
    const moje = ++poradiRef.current;
    if (!activeServiceId) {
      setRezervace([]);
      return;
    }
    try {
      const nactene = await nactiRezervace(activeServiceId);
      if (moje === poradiRef.current) setRezervace(nactene);
    } catch (e) {
      if (moje !== poradiRef.current) return;
      // Při výpadku zůstane, co je na obrazovce (jen ne rezervace jiného servisu):
      // prázdný panel by tvrdil, že nikdo nepřijde. Znovu se zkusí do minuty.
      console.warn("[rezervace] načtení selhalo", e);
      setRezervace((prev) => prev.filter((r) => r.service_id === activeServiceId));
    }
  }, [activeServiceId]);

  useEffect(() => {
    void nacti();
    if (!activeServiceId) return;
    // Upozornění na novou rezervaci dává celá aplikace (useNoveRezervace), tady jen obnova.
    const odhlasit = sledujRezervace(activeServiceId, () => void nacti());
    const onZmena = () => void nacti();
    const onViditelnost = () => { if (document.visibilityState === "visible") void nacti(); };
    window.addEventListener("jobsheet:rezervace-zmena", onZmena);
    document.addEventListener("visibilitychange", onViditelnost);
    const interval = window.setInterval(() => void nacti(), 60_000);
    return () => {
      odhlasit();
      window.removeEventListener("jobsheet:rezervace-zmena", onZmena);
      document.removeEventListener("visibilitychange", onViditelnost);
      window.clearInterval(interval);
    };
  }, [activeServiceId, nacti]);

  return { rezervace, nacti };
}

/** Otevřené rezervace podle termínu; bez termínu na konec, mezi nimi nejstarší první. */
export function seradOtevrene(rezervace: Rezervace[]): Rezervace[] {
  return rezervace
    .filter((r) => r.status === "new" || r.status === "confirmed")
    .sort((a, b) => {
      const ta = casTerminu(a);
      const tb = casTerminu(b);
      if (ta !== null && tb !== null && ta !== tb) return ta - tb;
      if (ta === null && tb !== null) return 1;
      if (ta !== null && tb === null) return -1;
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    });
}

const STITEK: Record<Rezervace["status"], { text: string; cls: string }> = {
  new: { text: trText("Nová", "rezervace"), cls: "kl-stitek--nova" },
  confirmed: { text: trText("Potvrzená", "rezervace"), cls: "kl-stitek--ok" },
  converted: { text: trText("Zakázka založena", "rezervace"), cls: "kl-stitek--sede" },
  cancelled: { text: trText("Zrušená", "rezervace"), cls: "kl-stitek--sede" },
};
const stitek = (status: Rezervace["status"]) => <span className={`kl-stitek ${STITEK[status].cls}`}>{trD(STITEK[status].text, undefined, "rezervace")}</span>;

/** „zítra 10:00“ / „pá 11. 12. 10:00“ – nejbližší rezervace v proužku. */
function kdyKratce(r: Rezervace, ted: number): string {
  const d = new Date(r.preferred_at!);
  const dnes = new Date(ted);
  const zitra = new Date(dnes.getFullYear(), dnes.getMonth(), dnes.getDate() + 1);
  const cas = jeKdykoliv(r) ? tr("kdykoliv") : casText(d);
  if (d.toDateString() === dnes.toDateString()) return tr("dnes {cas}", { cas });
  if (d.toDateString() === zitra.toDateString()) return tr("zítra {cas}", { cas });
  return `${datumText(d, { weekday: "short", day: "numeric", month: "numeric" })} ${cas}`;
}

/**
 * Panel rezervací. `strana` = box v pravém sloupci (počítač), `pruh` =
 * sbalitelný proužek nad agendou (telefon, tablet, časová osa) – sbalený
 * ukazuje jen počet, nejbližší termín a kolize, aby na telefonu nezabral
 * polovinu obrazovky.
 */
export function RezervacePanel({
  activeServiceId,
  rezervace,
  nacti,
  onZalozitZakazku,
  onOpenTicket,
  varianta,
  otevreno: otevrenoZvenku,
  onOtevreno,
}: {
  activeServiceId: string | null;
  rezervace: Rezervace[];
  nacti: () => Promise<void>;
  onZalozitZakazku: (rezervace: Rezervace) => void;
  onOpenTicket: (ticketId: string) => void;
  varianta: "strana" | "pruh";
  /** Proužek rozbalený (drží Kalendář – rozbalí ho i čip „Rezervace“ v hlavičce). */
  otevreno: boolean;
  onOtevreno: (v: boolean) => void;
}) {
  const [zobrazitUzavrene, setZobrazitUzavrene] = useState(false);
  const [dialog, setDialog] = useState<{ r: Rezervace; akce: AkceRezervace } | null>(null);
  const [zvyraznena, setZvyraznena] = useState<string | null>(null);
  const seznamRef = useRef<HTMLUListElement>(null);
  /* „Termín minul“ – čas se obnovuje po minutě, ne při každém vykreslení. */
  const [ted, setTed] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setTed(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const otevrene = useMemo(() => seradOtevrene(rezervace), [rezervace]);
  const uzavrene = rezervace.filter((r) => r.status === "converted" || r.status === "cancelled").slice(0, 10);
  const kolize = useMemo(() => kolizeRezervaci(rezervace), [rezervace]);
  const rozbaleno = varianta === "strana" || otevrenoZvenku;

  /* Otevření z Agendy / Dnes: rozbalit, zvýraznit řádek, případně rovnou dialog. */
  const otevri = useCallback((id: string, akce?: AkceRezervace) => {
    const r = rezervace.find((x) => x.id === id);
    if (!r) return false;
    onOtevreno(true);
    if (r.status === "converted" || r.status === "cancelled") setZobrazitUzavrene(true);
    setZvyraznena(id);
    if (akce && (r.status === "new" || r.status === "confirmed")) setDialog({ r, akce });
    window.setTimeout(() => {
      seznamRef.current?.querySelector(`[data-rezervace="${id}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, 80);
    window.setTimeout(() => setZvyraznena((z) => (z === id ? null : z)), 4000);
    return true;
  }, [rezervace, onOtevreno]);
  useEffect(() => {
    const onOtevrit = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; akce?: AkceRezervace }>).detail;
      if (d?.id && otevri(d.id, d.akce)) cekajiciOtevreni = null;
    };
    window.addEventListener(UDALOST_OTEVRIT_REZERVACI, onOtevrit);
    if (cekajiciOtevreni && otevri(cekajiciOtevreni.id, cekajiciOtevreni.akce)) cekajiciOtevreni = null;
    return () => window.removeEventListener(UDALOST_OTEVRIT_REZERVACI, onOtevrit);
  }, [otevri]);

  if (rezervace.length === 0) return null;

  const jmenoPodleId = (id: string) => rezervace.find((x) => x.id === id)?.customer_name ?? tr("jiný zákazník");

  const radek = (r: Rezervace) => {
    const otevrena = r.status === "new" || r.status === "confirmed";
    const kol = otevrena ? kolize.get(r.id) ?? [] : [];
    const prosla = otevrena && (casTerminu(r) ?? Infinity) < ted;
    const posledni = r.oznameni && r.oznameni.length > 0 ? popisOznameni(r.oznameni[r.oznameni.length - 1]) : null;
    const zmenaZakaznika = r.historie && r.historie.length > 0 ? r.historie[r.historie.length - 1] : null;
    const telefon = (r.customer_phone ?? "").replace(/\s+/g, "");
    return (
      <li key={r.id} data-rezervace={r.id} className={`kl-rez${zvyraznena === r.id ? " kl-rez--zvyraznena" : ""}`}>
        <div className="kl-rez__hlava">
          <span className="kl-rez__jmeno">{r.customer_name}</span>
          {stitek(r.status)}
          {prosla && <span className="kl-stitek kl-stitek--danger">{tr("Termín minul")}</span>}
          {kol.length > 0 && (
            <span className="kl-stitek kl-stitek--warn" title={tr("Ve stejnou dobu: {jmena}", { jmena: kol.map(jmenoPodleId).join(", ") })}>
              {kol.length === 1 ? tr("Kolize s {jmeno}", { jmeno: jmenoPodleId(kol[0]) }) : tr("Kolize s {n} rezervacemi", { n: kol.length })}
            </span>
          )}
        </div>
        <div>
          <b>{tr("termín {kdy}", { kdy: popisTerminu(r) })}</b>
          {r.duration_min ? <span className="muted" style={{ color: "var(--muted)" }}>{tr(" · cca {kolik}", { kolik: r.duration_min >= 60 ? `${cisloText(Math.round((r.duration_min / 60) * 10) / 10)} h` : `${r.duration_min} min` })}</span> : null}
        </div>
        <div>
          {r.device_label}{r.model_name && r.model_name !== r.device_label ? ` (${r.model_name})` : ""}
          {r.repair_name ? ` · ${r.repair_name}` : ""}
          {/* bez-prekladu: částka a měna patří k zemi servisu, jazyk je nemění */}
          {r.price_estimate ? tr(" · cca {kolik}", { kolik: `${r.price_estimate.toLocaleString("cs-CZ")} Kč` }) : ""}
        </div>
        <div className="kl-rez__kontakt">
          {telefon ? <a href={`tel:${telefon}`} onClick={(e) => e.stopPropagation()}>{r.customer_phone}</a> : null}
          {r.customer_email ? <span>{r.customer_email}</span> : null}
        </div>
        {r.note && <div style={{ color: "var(--muted)" }}>{r.note}</div>}
        {zmenaZakaznika && (
          <div data-zmena-zakaznika style={{ fontSize: 12, fontWeight: 700, color: "var(--info-text)" }}>
            ↻ {popisHistorie(zmenaZakaznika)}
          </div>
        )}
        {posledni && (
          <div data-oznameni style={{ fontSize: 12, color: posledni.ok ? "var(--success-text)" : "var(--warning-text)" }}>
            {posledni.ok ? "✓ " : "! "}{posledni.text}
          </div>
        )}
        {(otevrena || (r.status === "converted" && r.ticket_id)) && (
          <div className="kl-rez__akce">
            {otevrena && (
              <>
                <Button size="sm" variant="primary" onClick={() => onZalozitZakazku(r)}>{tr("Založit zakázku")}</Button>
                {r.status === "new" && <Button size="sm" variant="soft" onClick={() => setDialog({ r, akce: "potvrdit" })}>{tr("Potvrdit")}</Button>}
                <Button size="sm" variant="soft" onClick={() => setDialog({ r, akce: "presunout" })}>{tr("Přesunout")}</Button>
                <Button size="sm" variant="ghost" onClick={() => setDialog({ r, akce: "zrusit" })}>{tr("Zrušit")}</Button>
              </>
            )}
            {r.status === "converted" && r.ticket_id && (
              <Button size="sm" variant="soft" onClick={() => onOpenTicket(r.ticket_id!)}>{tr("Otevřít zakázku")}</Button>
            )}
          </div>
        )}
      </li>
    );
  };

  const nejblizsi = otevrene.find((r) => (casTerminu(r) ?? 0) >= ted);
  const pocetKolizi = otevrene.filter((r) => (kolize.get(r.id) ?? []).length > 0).length;
  const souhrn = [
    nejblizsi ? tr("Nejbližší {kdy}", { kdy: kdyKratce(nejblizsi, ted) }) : null,
    pocetKolizi > 0 ? tr("kolize termínů") : null,
  ].filter(Boolean).join(" · ") || (uzavrene.length > 0 ? tr("Vyřízené ({n})", { n: uzavrene.length }) : "");

  const vyrizeneTlacitko = uzavrene.length > 0 && (
    <Button size="sm" variant="ghost" onClick={() => setZobrazitUzavrene((v) => !v)}>
      {zobrazitUzavrene ? tr("Skrýt vyřízené") : tr("Vyřízené ({n})", { n: uzavrene.length })}
    </Button>
  );

  const seznam = (
    <>
      {otevrene.length === 0 && !zobrazitUzavrene && (
        <div style={{ fontSize: 13, color: "var(--muted)", padding: "10px 12px", borderTop: varianta === "pruh" ? "1px solid var(--border)" : undefined }}>
          {tr("Žádná nevyřízená rezervace.")}
        </div>
      )}
      <ul ref={seznamRef} className="kl-rez-seznam">
        {otevrene.map(radek)}
        {zobrazitUzavrene && uzavrene.map(radek)}
      </ul>
      {varianta === "pruh" && vyrizeneTlacitko && <div className="kl-rez__paticka"><span /> {vyrizeneTlacitko}</div>}
    </>
  );

  const dialogEl = dialog && (
    <RezervaceAkceDialog
      key={`${dialog.r.id}-${dialog.akce}`}
      activeServiceId={activeServiceId}
      rezervace={dialog.r}
      vsechny={rezervace}
      akce={dialog.akce}
      onClose={() => setDialog(null)}
      onHotovo={() => {
        setDialog(null);
        void nacti();
      }}
    />
  );

  if (varianta === "strana") {
    return (
      <section data-tour="calendar-rezervace" data-rezervace-panel aria-label={tr("Rezervace z webu")} className="kl-box">
        <div className="kl-box__hlava">
          {tr("Rezervace z webu")}
          {otevrene.length > 0 && <span className="kl-stitek kl-stitek--nova">{tr("{n} k vyřízení", { n: otevrene.length })}</span>}
          <span className="kl-vpravo">{vyrizeneTlacitko}</span>
        </div>
        {seznam}
        {dialogEl}
      </section>
    );
  }

  return (
    <section data-tour="calendar-rezervace" data-rezervace-panel aria-label={tr("Rezervace z webu")} className="kl-pruh">
      <button type="button" className="kl-pruh__hlava" aria-expanded={rozbaleno} onClick={() => onOtevreno(!rozbaleno)}>
        <span className="kl-pruh__ikona" aria-hidden="true"><CalendarCheckIcon /></span>
        <span style={{ minWidth: 0 }}>
          <span className="kl-pruh__titul" style={{ display: "block" }}>
            {otevrene.length > 0 ? trN(otevrene.length, "{n} rezervace z webu k vyřízení", "{n} rezervace z webu k vyřízení", "{n} rezervací z webu k vyřízení") : tr("Rezervace z webu")}
          </span>
          {souhrn && <span className="kl-pruh__sub" style={{ display: "block" }}>{souhrn}</span>}
        </span>
        <span className={`kl-pruh__sipka${rozbaleno ? " kl-pruh__sipka--otevreno" : ""}`} aria-hidden="true"><ChevronDownIcon size={16} /></span>
      </button>
      {rozbaleno && seznam}
      {dialogEl}
    </section>
  );
}

function CalendarCheckIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: "inherit" }}>
      <rect x="3" y="4" width="18" height="17" rx="3" />
      <path d="M8 2v4M16 2v4M3 10h18M9 15l2 2 4-4" />
    </svg>
  );
}

const NADPIS: Record<AkceRezervace, string> = { potvrdit: trText("Potvrdit rezervaci"), presunout: trText("Přesunout rezervaci"), zrusit: trText("Zrušit rezervaci") };
const TLACITKO: Record<AkceRezervace, string> = { potvrdit: trText("Potvrdit"), presunout: trText("Přesunout"), zrusit: trText("Zrušit rezervaci") };

/**
 * Dialog jedné akce s rezervací. Nejdřív se změní stav (podmíněně – kolega
 * mohl rezervaci mezitím vyřídit), pak se podle zaškrtnutí pošle oznámení.
 */
export function RezervaceAkceDialog({
  activeServiceId,
  rezervace: r,
  vsechny,
  akce,
  onClose,
  onHotovo,
}: {
  activeServiceId: string | null;
  rezervace: Rezervace;
  vsechny: Rezervace[];
  akce: AkceRezervace;
  onClose: () => void;
  onHotovo: () => void;
}) {
  const { has } = useEntitlements(activeServiceId);
  const maSms = has("sms");
  const maEmail = !!r.customer_email;
  // „Kdykoliv“ nemá hodinu, kterou by šlo předvyplnit – při přesunu se vybírá celá.
  const kdykoliv = jeKdykoliv(r);
  const [termin, setTermin] = useState<string | null>(kdykoliv ? null : r.preferred_at);
  const [email, setEmail] = useState(maEmail);
  // SMS stojí z balíčku a potřebuje souhlas – výchozí jen tam, kde e-mail není.
  const [sms, setSms] = useState(maSms && !maEmail);
  const [pracuji, setPracuji] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !pracuji) { e.preventDefault(); onClose(); } };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose, pracuji]);

  /* Kolize nového / současného termínu s ostatními otevřenými rezervacemi. */
  const kolidujici = useMemo(() => {
    if (akce === "zrusit") return [];
    const ja = intervalRezervace({ preferred_at: termin, duration_min: r.duration_min });
    if (!ja) return [];
    return vsechny.filter((x) => {
      if (x.id === r.id || !(x.status === "new" || x.status === "confirmed")) return false;
      const i = intervalRezervace(x);
      return !!i && i[0] < ja[1] && ja[0] < i[1];
    });
  }, [akce, termin, r.id, r.duration_min, vsechny]);

  /* Zákazníkovi by přišlo potvrzení termínu, který už byl. */
  const [otevrenoV] = useState(() => Date.now());
  const vMinulosti = kdykoliv && akce === "potvrdit" ? (casTerminu(r) ?? Infinity) < otevrenoV : (akce === "potvrdit" || (akce === "presunout" && termin !== r.preferred_at)) && !!termin && new Date(termin).getTime() < otevrenoV;

  const zmenaTerminu = akce === "presunout" && (kdykoliv || termin !== r.preferred_at);
  const lzeProvest = !pracuji && (akce !== "presunout" || (!!termin && zmenaTerminu));

  const proved = async () => {
    setPracuji(true);
    setChyba(null);
    try {
      let zmeneno = false;
      if (akce === "presunout") zmeneno = !!termin && (await presunRezervaci(r.id, termin, r.preferred_at ?? null));
      else zmeneno = await nastavStavRezervace(r.id, akce === "potvrdit" ? "confirmed" : "cancelled", undefined, akce === "potvrdit" ? r.preferred_at ?? null : undefined);
      if (!zmeneno) {
        showToast(tr("Rezervaci mezitím změnil zákazník nebo kolega. Zkontrolujte ji a zkuste to znovu."), "info");
        onHotovo();
        return;
      }
      const hotovo = akce === "potvrdit" ? tr("Rezervace potvrzená") : akce === "presunout" ? tr("Rezervace přesunutá") : tr("Rezervace zrušená");
      if (!email && !sms) {
        showToast(tr("{hotovo}. Zákazníkovi jsme nic neposílali.", { hotovo }), "success");
        onHotovo();
        return;
      }
      const v = await oznamZakaznikovi(r.id, akce === "potvrdit" ? "potvrzeno" : akce === "presunout" ? "presunuto" : "zruseno", { email, sms });
      if (v.chyba) showToast(tr("{hotovo}, ale oznámení neodešlo: {chyba}", { hotovo, chyba: v.chyba }), "error");
      else if (v.zaznam) {
        const p = popisOznameni(v.zaznam);
        showToast(`${hotovo}. ${p.bezCasu}.`, p.ok ? "success" : "info");
      } else showToast(hotovo, "success");
      onHotovo();
    } catch {
      setChyba(tr("Změnu se nepodařilo uložit. Zkuste to prosím znovu."));
      setPracuji(false);
    }
  };

  const zaskrtavatko = (checked: boolean, set: (v: boolean) => void, disabled: boolean, text: string, pozn?: string) => (
    <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 14, color: disabled ? "var(--muted)" : "var(--text)", cursor: disabled ? "default" : "pointer" }}>
      <input type="checkbox" checked={checked && !disabled} disabled={disabled || pracuji} onChange={(e) => set(e.target.checked)} style={{ marginTop: 3, width: 16, height: 16 }} />
      <span>{text}{pozn && <span style={{ display: "block", fontSize: 12, color: "var(--muted)" }}>{pozn}</span>}</span>
    </label>
  );

  const terminText = (x: Rezervace) => (x.preferred_at ? popisTerminu(x) : tr("bez termínu"));

  const kdoKoliduje = kolidujici.map((x) => `${x.customer_name} (${terminText(x)})`).join(", ");

  return createPortal(
    <div
      data-escape-vlastni
      role="presentation"
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 10000 }}
      onClick={() => { if (!pracuji) onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={trD(NADPIS[akce])}
        onClick={(e) => e.stopPropagation()}
        style={{ background: "var(--panel)", borderRadius: 16, padding: 24, maxWidth: 440, width: "92%", boxShadow: "0 25px 60px rgba(0,0,0,0.3)", border: "1px solid var(--border)", display: "grid", gap: 14 }}
      >
        <div style={{ fontWeight: 900, fontSize: 18, color: "var(--text)" }}>{trD(NADPIS[akce])}</div>
        <div style={{ fontSize: 14, color: "var(--muted)", lineHeight: 1.5 }}>
          <b style={{ color: "var(--text)" }}>{r.customer_name}</b> · {r.device_label}
          <br />
          {tr("Termín: {kdy}", { kdy: terminText(r) })}
          {akce === "zrusit" && <><br />{tr("Zrušení nejde vrátit.")}</>}
        </div>

        {akce === "presunout" && (
          <div style={{ display: "grid", gap: 6, fontSize: 13 }}>
            <span style={{ color: "var(--muted)" }}>{tr("Nový termín")}</span>
            <DateTimePicker value={termin} onChange={setTermin} disabled={pracuji} />
          </div>
        )}

        {vMinulosti && (
          <div role="status" style={{ fontSize: 13, padding: 10, borderRadius: 10, background: "var(--warning-soft, rgba(245,158,11,0.12))", color: "var(--warning-text, #b45309)" }}>
            {tr("Tenhle termín už proběhl. Zkontrolujte datum, než dáte zákazníkovi vědět.")}
          </div>
        )}

        {kolidujici.length > 0 && (
          <div role="status" style={{ fontSize: 13, padding: 10, borderRadius: 10, background: "var(--warning-soft, rgba(245,158,11,0.12))", color: "var(--warning-text, #b45309)" }}>
            {kolidujici.length === 1
              ? tr("Ve stejnou dobu má rezervaci i {kdo}.", { kdo: kdoKoliduje })
              : tr("Ve stejnou dobu mají rezervaci i {kdo}.", { kdo: kdoKoliduje })}
          </div>
        )}

        <div style={{ display: "grid", gap: 8, padding: 12, borderRadius: 10, border: "1px solid var(--border)" }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)" }}>{tr("Dát vědět zákazníkovi")}</div>
          {zaskrtavatko(email, setEmail, !maEmail, tr("Poslat e-mail"), maEmail ? r.customer_email! : tr("Zákazník nevyplnil e-mail – zavolejte mu."))}
          {maSms && zaskrtavatko(sms, setSms, false, tr("Poslat SMS"), tr("Jen se souhlasem zákazníka se servisními SMS; čerpá z balíčku."))}
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            {akce === "zrusit" ? tr("Text je pevný: omluva a výzva domluvit jiný termín a kontakt na vás.") : tr("Text je pevný: termín, zařízení a oprava z ceníku a kontakt na vás.")}
          </div>
        </div>

        {chyba && <div role="alert" style={{ color: "var(--danger-text)", fontSize: 13 }}>{chyba}</div>}

        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
          <Button variant="soft" onClick={onClose} disabled={pracuji}>{tr("Zpět")}</Button>
          <Button variant={akce === "zrusit" ? "danger" : "primary"} onClick={() => void proved()} disabled={!lzeProvest}>
            {pracuji ? tr("Ukládám…") : trD(TLACITKO[akce])}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
