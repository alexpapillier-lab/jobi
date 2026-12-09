import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Pill } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { DateTimePicker } from "../../components/DateTimePicker";
import { useEntitlements } from "../../hooks/useEntitlements";
import {
  type Rezervace,
  intervalRezervace,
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
  const nacti = useCallback(async () => {
    if (!activeServiceId) {
      setRezervace([]);
      return;
    }
    try {
      setRezervace(await nactiRezervace(activeServiceId));
    } catch (e) {
      // Tabulka nemusí ještě existovat (stará databáze) – panel se jen neukáže.
      console.warn("[rezervace] načtení selhalo", e);
      setRezervace([]);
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
      const ta = a.preferred_at ? new Date(a.preferred_at).getTime() : null;
      const tb = b.preferred_at ? new Date(b.preferred_at).getTime() : null;
      if (ta !== null && tb !== null && ta !== tb) return ta - tb;
      if (ta === null && tb !== null) return 1;
      if (ta !== null && tb === null) return -1;
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    });
}

const stitek = (status: Rezervace["status"]) => {
  const map: Record<Rezervace["status"], { text: string; bg: string; fg: string }> = {
    new: { text: "Nová", bg: "var(--accent-soft)", fg: "var(--accent)" },
    confirmed: { text: "Potvrzená", bg: "rgba(22,163,74,0.12)", fg: "var(--success-text, #16a34a)" },
    converted: { text: "Zakázka založena", bg: "var(--panel-2)", fg: "var(--muted)" },
    cancelled: { text: "Zrušená", bg: "var(--panel-2)", fg: "var(--muted)" },
  };
  const m = map[status];
  return <span style={{ display: "inline-block", padding: "2px 8px", borderRadius: 999, fontSize: 11, fontWeight: 700, background: m.bg, color: m.fg }}>{m.text}</span>;
};

export function RezervacePanel({
  activeServiceId,
  rezervace,
  nacti,
  onZalozitZakazku,
  onOpenTicket,
}: {
  activeServiceId: string | null;
  rezervace: Rezervace[];
  nacti: () => Promise<void>;
  onZalozitZakazku: (rezervace: Rezervace) => void;
  onOpenTicket: (ticketId: string) => void;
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

  /* Otevření z Agendy / Dnes: zvýraznit řádek, případně rovnou dialog. */
  const otevri = useCallback((id: string, akce?: AkceRezervace) => {
    const r = rezervace.find((x) => x.id === id);
    if (!r) return false;
    setZvyraznena(id);
    if (akce && (r.status === "new" || r.status === "confirmed")) setDialog({ r, akce });
    window.setTimeout(() => {
      seznamRef.current?.querySelector(`[data-rezervace="${id}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, 50);
    window.setTimeout(() => setZvyraznena((z) => (z === id ? null : z)), 4000);
    return true;
  }, [rezervace]);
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

  const jmenoPodleId = (id: string) => rezervace.find((x) => x.id === id)?.customer_name ?? "jiný zákazník";

  const radek = (r: Rezervace) => {
    const otevrena = r.status === "new" || r.status === "confirmed";
    const kol = otevrena ? kolize.get(r.id) ?? [] : [];
    const prosla = otevrena && r.preferred_at && new Date(r.preferred_at).getTime() < ted;
    const posledni = r.oznameni && r.oznameni.length > 0 ? popisOznameni(r.oznameni[r.oznameni.length - 1]) : null;
    const zmenaZakaznika = r.historie && r.historie.length > 0 ? r.historie[r.historie.length - 1] : null;
    return (
      <li
        key={r.id}
        data-rezervace={r.id}
        style={{
          display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap",
          padding: "10px 12px", borderRadius: 10, border: `1px solid ${zvyraznena === r.id ? "var(--accent)" : "var(--border)"}`,
          boxShadow: zvyraznena === r.id ? "0 0 0 3px var(--accent-soft)" : undefined, background: "var(--panel)",
        }}
      >
        <div style={{ display: "grid", gap: 2, minWidth: 0, fontSize: 13 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ fontWeight: 800 }}>{r.customer_name}</span>
            <span style={{ color: "var(--muted)" }}>{r.customer_phone}{r.customer_email ? ` · ${r.customer_email}` : ""}</span>
            {stitek(r.status)}
            {prosla && <Pill color="var(--danger-text)">Termín minul</Pill>}
            {kol.length > 0 && (
              <span title={`Ve stejnou dobu: ${kol.map(jmenoPodleId).join(", ")}`}>
                <Pill color="var(--warning-text, #b45309)">Kolize s {kol.length === 1 ? jmenoPodleId(kol[0]) : `${kol.length} rezervacemi`}</Pill>
              </span>
            )}
          </div>
          <div>
            {r.device_label}{r.model_name && r.model_name !== r.device_label ? ` (${r.model_name})` : ""}
            {r.repair_name ? ` · ${r.repair_name}` : ""}
            {r.price_estimate ? ` · cca ${r.price_estimate.toLocaleString("cs-CZ")} Kč` : ""}
            {r.duration_min ? ` · cca ${r.duration_min >= 60 ? `${Math.round((r.duration_min / 60) * 10) / 10} h` : `${r.duration_min} min`}` : ""}
            <span style={{ color: "var(--muted)" }}> · termín {popisTerminu(r)}</span>
          </div>
          {r.note && <div style={{ color: "var(--muted)" }}>{r.note}</div>}
          {zmenaZakaznika && (
            <div data-zmena-zakaznika style={{ fontSize: 12, fontWeight: 700, color: "var(--info-strong, #075985)" }}>
              ↻ {popisHistorie(zmenaZakaznika)}
            </div>
          )}
          {posledni && (
            <div data-oznameni style={{ fontSize: 12, color: posledni.ok ? "var(--success-text, #16a34a)" : "var(--warning-text, #b45309)" }}>
              {posledni.ok ? "✓ " : "! "}{posledni.text}
            </div>
          )}
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {otevrena && (
            <>
              <Button size="sm" variant="primary" onClick={() => onZalozitZakazku(r)}>Založit zakázku</Button>
              {r.status === "new" && <Button size="sm" variant="soft" onClick={() => setDialog({ r, akce: "potvrdit" })}>Potvrdit</Button>}
              <Button size="sm" variant="soft" onClick={() => setDialog({ r, akce: "presunout" })}>Přesunout</Button>
              <Button size="sm" variant="ghost" onClick={() => setDialog({ r, akce: "zrusit" })}>Zrušit</Button>
            </>
          )}
          {r.status === "converted" && r.ticket_id && (
            <Button size="sm" variant="soft" onClick={() => onOpenTicket(r.ticket_id!)}>Otevřít zakázku</Button>
          )}
        </div>
      </li>
    );
  };

  return (
    <section data-tour="calendar-rezervace" aria-label="Rezervace z webu" style={{ padding: "12px 20px", borderBottom: "1px solid var(--border)", background: "var(--panel-2)", maxHeight: "45vh", overflow: "auto" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 8 }}>
        <div style={{ fontWeight: 900, fontSize: 14 }}>
          Rezervace z webu{otevrene.length > 0 ? ` · ${otevrene.length} k vyřízení` : ""}
        </div>
        {uzavrene.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setZobrazitUzavrene((v) => !v)}>
            {zobrazitUzavrene ? "Skrýt vyřízené" : `Vyřízené (${uzavrene.length})`}
          </Button>
        )}
      </div>
      {otevrene.length === 0 && !zobrazitUzavrene && <div style={{ fontSize: 13, color: "var(--muted)" }}>Žádná nevyřízená rezervace.</div>}
      <ul ref={seznamRef} style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
        {otevrene.map(radek)}
        {zobrazitUzavrene && uzavrene.map(radek)}
      </ul>
      {dialog && (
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
      )}
    </section>
  );
}

const NADPIS: Record<AkceRezervace, string> = { potvrdit: "Potvrdit rezervaci", presunout: "Přesunout rezervaci", zrusit: "Zrušit rezervaci" };
const TLACITKO: Record<AkceRezervace, string> = { potvrdit: "Potvrdit", presunout: "Přesunout", zrusit: "Zrušit rezervaci" };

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
  const [termin, setTermin] = useState<string | null>(r.preferred_at);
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

  const zmenaTerminu = akce === "presunout" && termin !== r.preferred_at;
  const lzeProvest = !pracuji && (akce !== "presunout" || (!!termin && zmenaTerminu));

  const proved = async () => {
    setPracuji(true);
    setChyba(null);
    try {
      let zmeneno = false;
      if (akce === "presunout") zmeneno = !!termin && (await presunRezervaci(r.id, termin));
      else zmeneno = await nastavStavRezervace(r.id, akce === "potvrdit" ? "confirmed" : "cancelled");
      if (!zmeneno) {
        showToast("Rezervaci mezitím vyřídil někdo jiný", "info");
        onHotovo();
        return;
      }
      const hotovo = akce === "potvrdit" ? "Rezervace potvrzená" : akce === "presunout" ? "Rezervace přesunutá" : "Rezervace zrušená";
      if (!email && !sms) {
        showToast(`${hotovo}. Zákazníkovi jsme nic neposílali.`, "success");
        onHotovo();
        return;
      }
      const v = await oznamZakaznikovi(r.id, akce === "potvrdit" ? "potvrzeno" : akce === "presunout" ? "presunuto" : "zruseno", { email, sms });
      if (v.chyba) showToast(`${hotovo}, ale oznámení neodešlo: ${v.chyba}`, "error");
      else if (v.zaznam) {
        const p = popisOznameni(v.zaznam);
        showToast(`${hotovo}. ${p.text.replace(/ · .*$/, "")}.`, p.ok ? "success" : "info");
      } else showToast(hotovo, "success");
      onHotovo();
    } catch {
      setChyba("Změnu se nepodařilo uložit. Zkuste to prosím znovu.");
      setPracuji(false);
    }
  };

  const zaskrtavatko = (checked: boolean, set: (v: boolean) => void, disabled: boolean, text: string, pozn?: string) => (
    <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 14, color: disabled ? "var(--muted)" : "var(--text)", cursor: disabled ? "default" : "pointer" }}>
      <input type="checkbox" checked={checked && !disabled} disabled={disabled || pracuji} onChange={(e) => set(e.target.checked)} style={{ marginTop: 3, width: 16, height: 16 }} />
      <span>{text}{pozn && <span style={{ display: "block", fontSize: 12, color: "var(--muted)" }}>{pozn}</span>}</span>
    </label>
  );

  const terminText = (iso: string | null) => (iso ? new Date(iso).toLocaleString("cs-CZ", { weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) : "bez termínu");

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
        aria-label={NADPIS[akce]}
        onClick={(e) => e.stopPropagation()}
        style={{ background: "var(--panel)", borderRadius: 16, padding: 24, maxWidth: 440, width: "92%", boxShadow: "0 25px 60px rgba(0,0,0,0.3)", border: "1px solid var(--border)", display: "grid", gap: 14 }}
      >
        <div style={{ fontWeight: 900, fontSize: 18, color: "var(--text)" }}>{NADPIS[akce]}</div>
        <div style={{ fontSize: 14, color: "var(--muted)", lineHeight: 1.5 }}>
          <b style={{ color: "var(--text)" }}>{r.customer_name}</b> · {r.device_label}
          <br />
          Termín: {terminText(r.preferred_at)}
          {akce === "zrusit" && <><br />Zrušení nejde vrátit.</>}
        </div>

        {akce === "presunout" && (
          <div style={{ display: "grid", gap: 6, fontSize: 13 }}>
            <span style={{ color: "var(--muted)" }}>Nový termín</span>
            <DateTimePicker value={termin} onChange={setTermin} disabled={pracuji} />
          </div>
        )}

        {kolidujici.length > 0 && (
          <div role="status" style={{ fontSize: 13, padding: 10, borderRadius: 10, background: "var(--warning-soft, rgba(245,158,11,0.12))", color: "var(--warning-text, #b45309)" }}>
            Ve stejnou dobu {kolidujici.length === 1 ? "má rezervaci" : "mají rezervaci"} i {kolidujici.map((x) => `${x.customer_name} (${terminText(x.preferred_at)})`).join(", ")}.
          </div>
        )}

        <div style={{ display: "grid", gap: 8, padding: 12, borderRadius: 10, border: "1px solid var(--border)" }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)" }}>Dát vědět zákazníkovi</div>
          {zaskrtavatko(email, setEmail, !maEmail, "Poslat e-mail", maEmail ? r.customer_email! : "Zákazník nevyplnil e-mail – zavolejte mu.")}
          {maSms && zaskrtavatko(sms, setSms, false, "Poslat SMS", "Jen se souhlasem zákazníka se servisními SMS; čerpá z balíčku.")}
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            Text je pevný: {akce === "zrusit" ? "omluva a výzva domluvit jiný termín" : "termín, zařízení a oprava z ceníku"} a kontakt na vás.
          </div>
        </div>

        {chyba && <div role="alert" style={{ color: "var(--danger-text)", fontSize: 13 }}>{chyba}</div>}

        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
          <Button variant="soft" onClick={onClose} disabled={pracuji}>Zpět</Button>
          <Button variant={akce === "zrusit" ? "danger" : "primary"} onClick={() => void proved()} disabled={!lzeProvest}>
            {pracuji ? "Ukládám…" : TLACITKO[akce]}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
