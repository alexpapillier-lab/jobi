import { formatPhone } from "../../components/tickets/types";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "../../components/ui";
import { MailIcon, PhoneIcon } from "../../components/icons";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { showToast } from "../../components/Toast";
import { useStatuses } from "../../state/StatusesStore";
import { useSmsEnabled } from "../../hooks/useSmsEnabled";
import { useEntitlements } from "../../hooks/useEntitlements";
import { useClenoveServisu } from "../../hooks/useClenoveServisu";
import { supabase } from "../../lib/supabaseClient";
import { jeStornoStav } from "../../lib/stornoStav";
import { zkopirovat } from "../../lib/schranka";
import { useStrankaAktivni } from "../../lib/strankaAktivni";
import { SmsSouhlasy } from "../../components/SmsSouhlasy";
import { NeposilatRecenze } from "./NeposilatRecenze";
import { SouhrnnaFakturaMesicne } from "./SouhrnnaFakturaMesicne";
import { ZakaznikB2b } from "./ZakaznikB2b";
import { useFirmy } from "../../lib/firmy";
import { StitkyZakaznika } from "./StitkyZakaznika";
import type { BarvaStitku, Stitek } from "./slouceni";
import type { CustomerRecord } from "./CustomerList";
import {
  barvaAvataru, inicialy, pocetZakazek, relativneDatum, seskupZarizeni, telOdkaz, type SouhrnZakazek,
  utracenoZakaznika,
} from "./zakaznici";
import { tr, trD, trN, trText } from "../../i18n/preklad";
import { datumText, datumCasText, vyctemText } from "../../i18n/format";
import { Tr } from "../../i18n/Tr";

export type TicketLite = {
  id: string;
  code: string;
  deviceLabel: string;
  serialOrImei?: string;
  issueShort: string;
  createdAt: string;
  status: string;
  /** Cena po slevě (součet provedených oprav). */
  cena: number;
};

type CustomerHistoryEntry = {
  id: string;
  changed_at: string;
  changed_by: string | null;
  change_type: string;
  diff: Record<string, { old: any; new: any }>;
};

type FakturaZakaznika = { id: string; number: string; status: string; issue_date: string | null; total: number; currency: string | null; kind: string | null };

const POPISY_POLI: Record<string, string> = {
  name: trText("Jméno"), phone: trText("Telefon"), email: trText("E-mail"), address_street: trText("Ulice"), address_city: trText("Město"), address_zip: trText("PSČ"),
  company: trText("Firma"), ico: trText("IČO"), dic: trText("DIČ"), note: trText("Poznámka"),
};

/** Záznam sloučení v historii karty (zakaznik_sloucit). */
type DiffSlouceni = {
  slouceno_z?: { name?: string | null; phone?: string | null; email?: string | null };
  presunuto?: { zakazky?: number; faktury?: number; reklamace?: number };
};

function popisSlouceni(diff: unknown): string {
  const d = (diff ?? {}) as DiffSlouceni;
  const z = d.slouceno_z ?? {};
  const kdo = [z.name, z.phone, z.email].filter(Boolean).join(", ") || tr("jiná karta");
  const p = d.presunuto ?? {};
  const co = [
    p.zakazky ? pocetZakazek(p.zakazky) : null,
    p.faktury ? trN(p.faktury, "{n} faktura", "{n} faktury", "{n} faktur") : null,
    p.reklamace ? trN(p.reklamace, "{n} reklamace", "{n} reklamace", "{n} reklamací") : null,
  ].filter(Boolean).join(", ");
  return co ? tr("Sloučeno s kartou: {kdo} (přešlo {co})", { kdo, co }) : tr("Sloučeno s kartou: {kdo}", { kdo });
}

const STAV_FAKTURY: Record<string, { text: string; trida: string }> = {
  draft: { text: trText("Koncept"), trida: "zk-stitek--sedy" },
  issued: { text: trText("Vystavená"), trida: "zk-stitek--otevrena" },
  sent: { text: trText("Odeslaná"), trida: "zk-stitek--otevrena" },
  paid: { text: trText("Zaplaceno"), trida: "zk-stitek--hotovo" },
  overdue: { text: trText("Po splatnosti"), trida: "zk-stitek--pozor" },
  cancelled: { text: trText("Stornována"), trida: "zk-stitek--sedy" },
};

const datum = (iso: string | null | undefined) => (iso ? datumText(new Date(iso), { day: "numeric", month: "numeric", year: "numeric" }) : "");
const datumCas = (iso: string) => datumCasText(new Date(iso), { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
// bez-prekladu-od: částka se řídí zemí servisu, ne jazykem
const castka = (n: number, mena?: string | null) =>
  `${Math.round(n).toLocaleString("cs-CZ")} ${!mena || mena === "CZK" ? "Kč" : mena}`;
// bez-prekladu-do
const btn = (varianta: "primary" | "soft" | "ghost" = "soft") => `ui-btn ui-btn--${varianta} zk-odkaz-tlacitko`;

/** Rozbalovací nabídka „⋯“ – zavře se klepnutím vedle nebo Escapem. */
export function MenuTecky({ children, popis = tr("Další akce") }: { children: (zavrit: () => void) => ReactNode; popis?: string }) {
  const [otevreno, setOtevreno] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!otevreno) return;
    const venku = (e: Event) => { if (ref.current && !ref.current.contains(e.target as Node)) setOtevreno(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOtevreno(false); };
    document.addEventListener("pointerdown", venku);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", venku); document.removeEventListener("keydown", esc); };
  }, [otevreno]);
  return (
    <div className="zk-menu" ref={ref}>
      <Button aria-label={popis} aria-haspopup="menu" aria-expanded={otevreno} onClick={() => setOtevreno((o) => !o)} style={{ minWidth: 40 }}>⋯</Button>
      {otevreno && <div className="zk-menu__obsah" role="menu">{children(() => setOtevreno(false))}</div>}
    </div>
  );
}

type CustomerDetailProps = {
  customer: CustomerRecord | null;
  souhrn: SouhrnZakazek;
  /** Ostatní karty se stejným jménem nebo e-mailem. */
  duplicity: CustomerRecord[];
  tickets: TicketLite[];
  ticketsLoading: boolean;
  /** Zakázky se nepodařilo přečíst – prázdný seznam neznamená „žádné“. */
  ticketsChyba?: boolean;
  onZakazkyZnovu?: () => void;
  customerHistory: CustomerHistoryEntry[];
  customerHistoryLoading: boolean;
  activeServiceId: string | null;
  smiUpravovat: boolean;
  isNarrow: boolean;
  onZpet: () => void;
  onUpravit: () => void;
  onOtevritZakaznika: (id: string) => void;
  onOpenTicket: (ticketId: string, mode?: "panel" | "detail", returnToCustomerId?: string) => void;
  onOpenSmsChat?: (phone: string, displayName: string) => void;
  onOpenInvoice?: (invoiceId: string) => void;
  onSave: (updatedCustomer: CustomerRecord, finalCustomerId: string) => void;
  /** Smaže zákazníka; vyhodí chybu, když se nesmazal. */
  onDelete: (customerId: string) => Promise<void>;
  /** Má servis vůbec nějakého zákazníka? (prázdný adresář ≠ nikdo nevybraný) */
  prazdnyAdresar?: boolean;
  stitky: readonly Stitek[];
  prirazeneStitky: ReadonlySet<string>;
  onPrepnoutStitek: (tagId: string, prirazeno: boolean) => Promise<void>;
  onZalozitStitek: (nazev: string, barva: BarvaStitku) => Promise<Stitek | null>;
  /** Otevře sloučení (zdroj = navržená duplicita, null = vybrat). Bez práva chybí. */
  onSloucit?: (zdroj: CustomerRecord | null) => void;
};

export function CustomerDetail({
  customer, souhrn, duplicity, tickets, ticketsLoading, ticketsChyba = false, onZakazkyZnovu, customerHistory, customerHistoryLoading, activeServiceId,
  smiUpravovat, isNarrow, onZpet, onUpravit, onOtevritZakaznika, onOpenTicket, onOpenSmsChat, onOpenInvoice,
  onSave, onDelete, prazdnyAdresar, stitky, prirazeneStitky, onPrepnoutStitek, onZalozitStitek, onSloucit,
}: CustomerDetailProps) {
  const smsEnabled = useSmsEnabled(activeServiceId);
  const strankaAktivni = useStrankaAktivni();
  /* B2B příznak jen u servisu s víc firmami (pravidla přiřazení firmy). */
  const maDalsiFirmy = useFirmy(activeServiceId).firmy.length > 0;
  const { has } = useEntitlements(activeServiceId);
  const maFaktury = has("invoices") && !!onOpenInvoice;
  const { getByKey, isFinal } = useStatuses();
  const { jmeno: jmenoClena } = useClenoveServisu(activeServiceId, !!customer);
  const [mazani, setMazani] = useState(false);
  const [vsechnyZakazky, setVsechnyZakazky] = useState(false);
  const [skrytaDuplicita, setSkrytaDuplicita] = useState<string | null>(null);
  const [faktury, setFaktury] = useState<{ id: string; seznam: FakturaZakaznika[] } | null>(null);

  const customerId = customer?.id ?? null;
  useEffect(() => { setVsechnyZakazky(false); }, [customerId]);

  // Faktury jen s modulem Faktury (RLS ma_modul); chyba = sekce se neukáže, nic víc.
  useEffect(() => {
    if (!customerId || !activeServiceId || !maFaktury || !supabase) { setFaktury(null); return; }
    let zruseno = false;
    void (supabase.from("invoices") as any)
      .select("id,number,status,issue_date,total,currency,kind")
      .eq("service_id", activeServiceId)
      .eq("customer_id", customerId)
      .order("issue_date", { ascending: false })
      .limit(20)
      .then(({ data, error }: { data: FakturaZakaznika[] | null; error: unknown }) => {
        if (!zruseno) setFaktury(error ? null : { id: customerId, seznam: data ?? [] });
      });
    return () => { zruseno = true; };
  }, [customerId, activeServiceId, maFaktury]);
  const fakturyZakaznika = faktury && faktury.id === customerId ? faktury.seznam : null;

  // Na telefonu plovoucí tlačítka (nová zakázka, chat) zakrývala kartu i lepivý pruh akcí.
  useEffect(() => {
    // Jen na zobrazené stránce – jinak by tlačítka zůstala schovaná i na ostatních stránkách.
    if (!isNarrow || !customer || !strankaAktivni) return;
    document.body.setAttribute("data-zakaznik-karta", "");
    return () => document.body.removeAttribute("data-zakaznik-karta");
  }, [isNarrow, customer, strankaAktivni]);

  const serazene = useMemo(() => [...tickets].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "")), [tickets]);
  const otevrene = serazene.filter((t) => !isFinal(t.status));
  const uzavrene = serazene.filter((t) => isFinal(t.status));
  const utraceno = utracenoZakaznika(tickets, isFinal, (k) => jeStornoStav(k, getByKey(k)?.label));
  const zarizeni = useMemo(() => seskupZarizeni(tickets.map((t) => ({ title: t.deviceLabel, serial: t.serialOrImei ?? null }))), [tickets]);

  if (!customer) {
    if (isNarrow) return null;
    return (
      <div className="zk-panel zk-karta" style={{ padding: 18, minHeight: 240 }}>
        <div className="zk-prazdne">
          {prazdnyAdresar ? (
            <>
              <Tr t="<b>Adresář je zatím prázdný</b>Zákazník do něj přibude sám, jakmile na něj v Zakázkách založíte první zakázku – telefon a jméno stačí zadat jednou." b={(o) => <b>{o}</b>} />
            </>
          ) : (
            <>
              <Tr t="<b>Vyberte zákazníka</b>Kartu se zakázkami, zařízeními a kontakty otevřete klepnutím na jméno v seznamu." b={(o) => <b>{o}</b>} />
            </>
          )}
        </div>
      </div>
    );
  }

  const telefon = customer.phone?.trim() ?? "";
  const email = customer.email?.trim() ?? "";
  const muzeSms = smsEnabled && !!onOpenSmsChat && !!telefon;
  const novaZakazka = () =>
    window.dispatchEvent(new CustomEvent("jobsheet:request-new-order", { detail: { customerId: customer.id } }));
  const otevritSms = () => onOpenSmsChat?.(telefon, (customer.name ?? "").trim());
  const kopirovat = async () => {
    const text = [customer.name, telefon, email, customer.company, customer.ico && tr("IČO {ico}", { ico: customer.ico })].filter(Boolean).join("\n");
    const ok = await zkopirovat(text);
    showToast(ok ? tr("Kontakt zkopírován") : tr("Kopírování se nepodařilo"), ok ? "success" : "error");
  };
  const adresa = [customer.addressStreet, [customer.addressZip, customer.addressCity].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const duplicita = duplicity.find((d) => d.id !== skrytaDuplicita) ?? null;

  const menu = (
    <MenuTecky>
      {(zavrit) => (
        <>
          {isNarrow && email && <a className="zk-menu__polozka" role="menuitem" href={`mailto:${email}`} onClick={zavrit}>{tr("Napsat e-mail")}</a>}
          {muzeSms && <button type="button" className="zk-menu__polozka" role="menuitem" onClick={() => { zavrit(); otevritSms(); }}>{tr("Otevřít SMS konverzaci")}</button>}
          <button type="button" className="zk-menu__polozka" role="menuitem" onClick={() => { zavrit(); void kopirovat(); }}>{tr("Kopírovat kontakt")}</button>
          {onSloucit && (
            <button type="button" className="zk-menu__polozka" role="menuitem" data-sloucit-menu onClick={() => { zavrit(); onSloucit(null); }}>
              {tr("Sloučit s jinou kartou…")}
            </button>
          )}
          {smiUpravovat && (
            <>
              <hr />
              <button type="button" className="zk-menu__polozka zk-menu__polozka--nebezpecne" role="menuitem" onClick={() => { zavrit(); setMazani(true); }}>
                {tr("Smazat zákazníka…")}
              </button>
            </>
          )}
        </>
      )}
    </MenuTecky>
  );

  const radekZakazky = (t: TicketLite) => {
    const meta = t.status ? getByKey(t.status) : null;
    const konecny = isFinal(t.status);
    return (
      <button key={t.id} type="button" className="zk-zakazka" onClick={() => onOpenTicket(t.id, "detail", customer.id)} title={tr("Otevřít zakázku")}>
        <span className="zk-zakazka__pruh" style={meta?.bg ? { background: meta.bg } : undefined} />
        <span style={{ minWidth: 0 }}>
          <span className="zk-zakazka__kod">
            {t.code}{t.deviceLabel ? ` · ${t.deviceLabel}` : ""}
            <span className={`zk-stitek ${konecny ? "zk-stitek--hotovo" : "zk-stitek--otevrena"}`}>{meta?.label ?? tr("Neznámý stav")}</span>
          </span>
          <span className="zk-zakazka__popis" style={{ display: "block" }}>
            {[t.issueShort, datum(t.createdAt), t.serialOrImei].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className="zk-zakazka__cena">{t.cena > 0 ? castka(t.cena) : ""}</span>
      </button>
    );
  };

  const zobrazeneUzavrene = vsechnyZakazky ? uzavrene : uzavrene.slice(0, 5);

  return (
    <>
      {isNarrow && (
        <div className="zk-zpet">
          <button type="button" data-zpet className="zk-zpet__tlacitko" onClick={onZpet}>{tr("‹ Zákazníci")}</button>
          <div className="zk-akce">
            {smiUpravovat && <Button size="sm" data-tour="customers-upravit" onClick={onUpravit}>{tr("Upravit")}</Button>}
            {menu}
          </div>
        </div>
      )}

      <div className="zk-panel zk-karta" data-karta-zakaznika={customer.id}>
        <div className="zk-karta-hlava">
          <span className="zk-avatar zk-avatar--velky" data-barva={barvaAvataru(customer.id)} aria-hidden>{inicialy(customer.name || "?")}</span>
          <div style={{ minWidth: 0 }}>
            <h2 className="zk-karta-jmeno">{customer.name}</h2>
            <div className="zk-karta-pod">
              {[customer.company, customer.ico && tr("IČO {ico}", { ico: customer.ico }), customer.dic && tr("DIČ {dic}", { dic: customer.dic })].filter(Boolean).join(" · ") ||
                tr("Zákazník od {kdy}", { kdy: datumText(new Date(customer.createdAt), { day: "numeric", month: "numeric", year: "numeric" }) })}
            </div>
            <div className="zk-kontakty">
              {telefon && <a href={telOdkaz(telefon)}>{formatPhone(telefon)}</a>}
              {email && <a href={`mailto:${email}`}>{email}</a>}
              {adresa && <span style={{ color: "var(--muted)" }}>{adresa}</span>}
              {!telefon && !email && <span style={{ color: "var(--muted)" }}>{tr("Bez kontaktu")}</span>}
            </div>
            <StitkyZakaznika
              stitky={stitky}
              prirazene={prirazeneStitky}
              smiUpravovat={smiUpravovat}
              onPrepnout={onPrepnoutStitek}
              onZalozit={onZalozitStitek}
            />
          </div>
          {!isNarrow && (
            <div className="zk-akce">
              {smiUpravovat && <Button data-tour="customers-upravit" onClick={onUpravit}>{tr("Upravit")}</Button>}
              {menu}
            </div>
          )}
        </div>

        {!isNarrow && (
          <div className="zk-rychle">
            {telefon ? <a className={btn()} href={telOdkaz(telefon)}><PhoneIcon size={15} /> {tr("Zavolat")}</a> : <Button disabled title={tr("Zákazník nemá telefon")} icon={<PhoneIcon size={15} />}>{tr("Zavolat")}</Button>}
            {muzeSms && <Button onClick={otevritSms}>{tr("✉ SMS")}</Button>}
            {email && <a className={btn()} href={`mailto:${email}`}><MailIcon size={15} /> {tr("E-mail")}</a>}
            <Button data-tour="customers-nova-zakazka" variant="primary" onClick={novaZakazka}>{tr("+ Nová zakázka")}</Button>
          </div>
        )}

        {customer.info && (
          <div className="zk-pruh zk-pruh--poznamka" data-poznamka-zakaznika>
            <span aria-hidden>📌</span>
            <span><b>{tr("Poznámka:")}</b> {customer.info}</span>
          </div>
        )}

        {duplicita && (
          <div className="zk-pruh zk-pruh--duplicita" data-duplicita>
            <span>
              <Tr t="⚠ Možná duplicita: <b>{jmeno}</b>{kontakt}" b={(o) => <b>{o}</b>} jmeno={duplicita.name} kontakt={[duplicita.phone, duplicita.email, duplicita.addressCity].filter(Boolean).map((x) => ` · ${x}`).join("")} />
            </span>
            <span className="zk-akce">
              {onSloucit && <Button size="sm" variant="primary" data-sloucit-duplicitu onClick={() => onSloucit(duplicita)}>{tr("Sloučit…")}</Button>}
              <Button size="sm" onClick={() => onOtevritZakaznika(duplicita.id)}>{tr("Otevřít")}</Button>
              <Button size="sm" variant="ghost" onClick={() => setSkrytaDuplicita(duplicita.id)}>{tr("Není to stejná osoba")}</Button>
            </span>
          </div>
        )}

        <div className="zk-cisla-obal">
        <div className="zk-cisla">
          <div className="zk-cislo"><div className="zk-cislo__k">{tr("Zakázek")}</div><div className="zk-cislo__v">{ticketsLoading ? "…" : tickets.length || souhrn.pocet}</div></div>
          <div className="zk-cislo zk-cislo--zvyraznene"><div className="zk-cislo__k">{tr("Otevřené")}</div><div className="zk-cislo__v">{ticketsLoading ? "…" : ticketsChyba ? "—" : otevrene.length}</div></div>
          <div className="zk-cislo" title={tr("Součet uzavřených zakázek po slevě, bez stornovaných")}><div className="zk-cislo__k">{tr("Utraceno")}</div><div className="zk-cislo__v">{
            // bez-prekladu: částka se řídí zemí servisu
            ticketsLoading ? "…" : ticketsChyba ? "—" : <>{Math.round(utraceno).toLocaleString("cs-CZ")} <small>Kč</small></>}</div></div>
          <div className="zk-cislo"><div className="zk-cislo__k">{tr("Naposledy")}</div><div className="zk-cislo__v">{relativneDatum(serazene[0]?.createdAt ?? souhrn.posledni) || "—"}</div></div>
        </div>
        </div>

        {ticketsLoading && <div className="zk-prazdne">{tr("Načítání zakázek…")}</div>}

        {!ticketsLoading && otevrene.length > 0 && (
          <div className="zk-sekce">
            <div className="zk-sekce__nadpis">{tr("Otevřené zakázky")}</div>
            {otevrene.map(radekZakazky)}
          </div>
        )}

        {!ticketsLoading && zarizeni.length > 0 && (
          <div className="zk-sekce">
            <div className="zk-sekce__nadpis">{tr("Zařízení")} <span>{zarizeni.length}</span></div>
            <div className="zk-zarizeni">
              {zarizeni.map((z) => (
                <div key={`${z.nazev}|${z.serial}`} className="zk-zarizeni__kus">
                  <b>{z.nazev}</b>
                  {[z.serial, pocetZakazek(z.pocet)].filter(Boolean).join(" · ")}
                </div>
              ))}
            </div>
          </div>
        )}

        {!ticketsLoading && (
          <div className="zk-sekce" data-tour="customers-zakazky">
            <div className="zk-sekce__nadpis">
              {otevrene.length > 0 ? tr("Historie zakázek") : tr("Zakázky")}
              {uzavrene.length > 5 && (
                <button type="button" className="zk-odkaz" onClick={() => setVsechnyZakazky((v) => !v)}>
                  {vsechnyZakazky ? tr("Zobrazit méně") : tr("Zobrazit všech {pocet}", { pocet: uzavrene.length })}
                </button>
              )}
            </div>
            {zobrazeneUzavrene.map(radekZakazky)}
            {ticketsChyba && (
              <div className="zk-napoveda-pole" role="alert">
                {tr("Zakázky se nepodařilo načíst.")} <button type="button" className="zk-odkaz" onClick={onZakazkyZnovu}>{tr("Zkusit znovu")}</button>
              </div>
            )}
            {!ticketsChyba && tickets.length === 0 && (
              <div className="zk-napoveda-pole">
                {tr("Zatím žádné zakázky.")} <button type="button" className="zk-odkaz" onClick={novaZakazka}>{tr("Založit první zakázku")}</button>
              </div>
            )}
            {tickets.length > 0 && uzavrene.length === 0 && <div className="zk-napoveda-pole">{tr("Žádná uzavřená zakázka.")}</div>}
          </div>
        )}

        {fakturyZakaznika && fakturyZakaznika.length > 0 && (
          <div className="zk-sekce" data-sekce-faktury>
            <div className="zk-sekce__nadpis">{tr("Faktury")} <span>{fakturyZakaznika.length}</span></div>
            {fakturyZakaznika.map((f) => {
              const st = STAV_FAKTURY[f.status] ?? { text: f.status, trida: "zk-stitek--sedy" };
              return (
                <button key={f.id} type="button" className="zk-faktura" onClick={() => onOpenInvoice?.(f.id)}>
                  <span><b>{f.number}</b> · {datum(f.issue_date)}</span>
                  <span style={{ display: "flex", gap: 8, alignItems: "center", whiteSpace: "nowrap" }}>
                    <span className={`zk-stitek ${st.trida}`}>{trD(st.text)}</span>
                    {castka(Number(f.total) || 0, f.currency)}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {maDalsiFirmy && (
          <div className="zk-sekce">
            <div className="zk-sekce__nadpis">{tr("Přiřazení firmy")}</div>
            <ZakaznikB2b
              customer={customer}
              activeServiceId={activeServiceId}
              onVersion={(version) => onSave({ ...customer, version }, customer.id)}
            />
          </div>
        )}

        {has("invoices") && (
          <div className="zk-sekce">
            <div className="zk-sekce__nadpis">{tr("Fakturace")}</div>
            <SouhrnnaFakturaMesicne
              customer={customer}
              activeServiceId={activeServiceId}
              onVersion={(version) => onSave({ ...customer, version }, customer.id)}
            />
          </div>
        )}

        <div className="zk-sekce">
          <div className="zk-sekce__nadpis">{tr("Komunikace a souhlasy")}</div>
          <SmsSouhlasy key={`${customer.id}|${customer.phone ?? ""}`} serviceId={activeServiceId} telefon={customer.phone} zpusob="karta_zakaznika" />
          <NeposilatRecenze
            customer={customer}
            activeServiceId={activeServiceId}
            onVersion={(version) => onSave({ ...customer, version }, customer.id)}
          />
        </div>

        <div className="zk-sekce">
          <details className="zk-historie">
            <summary>{tr("Historie změn karty")} {customerHistoryLoading ? "" : `(${customerHistory.length})`}</summary>
            {!customerHistoryLoading && customerHistory.length === 0 && <div className="zk-napoveda-pole">{tr("Zatím žádné změny.")}</div>}
            {customerHistory.map((h) => (
              <div key={h.id} className="zk-historie__zmena">
                <div style={{ color: "var(--muted)" }}>
                  {datumCas(h.changed_at)}{h.changed_by ? ` · ${jmenoClena(h.changed_by) ?? tr("člen týmu")}` : ""}
                </div>
                {h.change_type === "merge" ? (
                  <div data-historie-slouceni>{popisSlouceni(h.diff)}</div>
                ) : Object.entries(h.diff || {}).map(([pole, z]) => (
                  <div key={pole}>
                    {trD(POPISY_POLI[pole] ?? pole)}: {z.old ? <s>{String(z.old)}</s> : <i>{tr("(prázdné)")}</i>} → <b>{z.new ? String(z.new) : tr("(prázdné)")}</b>
                  </div>
                ))}
              </div>
            ))}
          </details>
        </div>
      </div>

      {/* Jen na zobrazené stránce: portál leží mimo kontejner stránky, který App.tsx schovává přes display: none. */}
      {isNarrow && strankaAktivni &&
        createPortal(
          <div className="zk-lepive" data-lepive-akce>
            {telefon ? <a className={btn()} href={telOdkaz(telefon)}><PhoneIcon size={15} /> {tr("Volat")}</a> : email ? <a className={btn()} href={`mailto:${email}`}><MailIcon size={15} /> {tr("E-mail")}</a> : null}
            {muzeSms && <Button onClick={otevritSms}>{tr("✉ SMS")}</Button>}
            <Button data-tour="customers-nova-zakazka" variant="primary" onClick={novaZakazka}>{tr("+ Zakázka")}</Button>
          </div>,
          document.body,
        )}

      <ConfirmDialog
        open={mazani}
        title={tr("Smazat zákazníka {jmeno}?", { jmeno: customer.name })}
        message={[
          tickets.length > 0 || (fakturyZakaznika?.length ?? 0) > 0
            ? tr("{co} zůstanou zachované, jen už nebudou u karty.", { co: vyctemText([tickets.length > 0 ? pocetZakazek(tickets.length) : "", fakturyZakaznika?.length ? trN(fakturyZakaznika.length, "{n} faktura", "{n} faktury", "{n} faktur") : ""].filter(Boolean)) })
            : tr("Zákazník nemá žádné zakázky."),
          tr("Smaže se i historie změn karty. Akce je nevratná."),
        ].join(" ")}
        confirmLabel={tr("Smazat")}
        cancelLabel={tr("Zrušit")}
        variant="danger"
        onConfirm={async () => {
          try {
            await onDelete(customer.id);
            setMazani(false);
          } catch {
            // Hlášku ukázal onDelete; okno zůstane, ať je vidět, že se nic nesmazalo.
            setMazani(false);
          }
        }}
        onCancel={() => setMazani(false)}
      />
    </>
  );
}
