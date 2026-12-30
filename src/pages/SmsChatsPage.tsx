import { odebirejZmeny } from "../lib/zivyOdber";
import { useObnovaPoVypadku } from "../hooks/useObnovaPoVypadku";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getTypedSupabaseClient } from "../lib/typedSupabase";
import { showToast } from "../components/Toast";
import { reportError, reportSilent } from "../lib/reportError";
import { SmsChat } from "../components/SmsChat";
import { SmsSouhlasy } from "../components/SmsSouhlasy";
import { Button, Input, Segmented } from "../components/ui";
import { normalizePhone } from "../lib/phone";
import { useIsNarrow } from "../hooks/useIsNarrow";
import { naSmsPrecteno } from "../lib/smsPrecteni";
import { useStatuses } from "../state/StatusesStore";
import {
  barvaKolecka,
  casVSeznamu,
  filtrujPrehled,
  inicialy,
  jmenoRadku,
  nactiSmsPrehled,
  jeHovor,
  nahledZpravy,
  posledniNedorucena,
  telefonCitelne,
  telefonKratce,
  type KlientPrehledu,
  type SmsPrehledRadek,
} from "../lib/smsPrehled";
import "./SmsChats/smsChaty.css";
import { Znak } from "../components/Znak";
import { ArchiveIcon, ChatIcon, CheckIcon, DocumentIcon, MailIcon, PhoneIcon, SearchIcon, UndoIcon, UserIcon } from "../components/icons";
import { NovaSms } from "./SmsChats/NovaSms";
import { tr, trN } from "../i18n/preklad";

type OpenSmsIntent = { phone: string; displayName?: string; conversationId?: string };
type Zalozka = "vse" | "neprectene" | "archiv";

type Props = {
  activeServiceId: string | null;
  /** Je stránka právě vidět? Skrytá stránka seznam po každé SMS nenačítá. */
  viditelna?: boolean;
  onOpenTicket?: (ticketId: string, openSmsPanel: boolean) => void;
  openSmsIntent?: OpenSmsIntent | null;
  onOpenSmsIntentConsumed?: () => void;
};

const klient = () => getTypedSupabaseClient() as unknown as KlientPrehledu | null;

export default function SmsChatsPage({ activeServiceId, viditelna = true, onOpenTicket, openSmsIntent, onOpenSmsIntentConsumed }: Props) {
  const isNarrow = useIsNarrow();
  const { getByKey } = useStatuses();
  const [aktivni, setAktivni] = useState<SmsPrehledRadek[]>([]);
  const [archiv, setArchiv] = useState<SmsPrehledRadek[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [zalozka, setZalozka] = useState<Zalozka>("vse");
  const [hledani, setHledani] = useState("");
  const [vybranyId, setVybranyId] = useState<string | null>(null);
  /** Konverzace otevřená odjinud (toast, zakázka), která v seznamu ještě není. */
  const [synthetic, setSynthetic] = useState<{ phone: string; displayName: string } | null>(null);
  /** Poslední známý řádek vybrané konverzace (kdyby z načteného seznamu vypadla). */
  const [vybranyZaloha, setVybranyZaloha] = useState<SmsPrehledRadek | null>(null);
  const [novaSms, setNovaSms] = useState(false);

  /** Poslední načtení selhalo – prázdno pak neznamená „žádné SMS“. */
  const [nenacteno, setNenacteno] = useState(false);

  const zalozkaRef = useRef(zalozka);
  useEffect(() => {
    zalozkaRef.current = zalozka;
  });

  const nacist = useCallback(async (jenAktivni = false): Promise<SmsPrehledRadek[]> => {
    const c = klient();
    if (!activeServiceId || !c) {
      setAktivni([]);
      setLoading(false);
      return [];
    }
    try {
      const radky = await nactiSmsPrehled(c, activeServiceId, false);
      setAktivni(radky);
      setNenacteno(false);
      if (!jenAktivni && zalozkaRef.current === "archiv") setArchiv(await nactiSmsPrehled(c, activeServiceId, true));
      return radky;
    } catch (error) {
      setNenacteno(true);
      reportSilent({ code: "sms.prehled_failed", error, source: "SmsChatsPage.nacist" });
      return [];
    } finally {
      setLoading(false);
    }
  }, [activeServiceId]);
  useObnovaPoVypadku("sms", nenacteno, () => void nacist());

  useEffect(() => {
    setLoading(true);
    setArchiv(null);
    setVybranyId(null);
    setSynthetic(null);
    void nacist();
  }, [nacist]);

  // Archiv se načte až při otevření záložky.
  useEffect(() => {
    const c = klient();
    if (zalozka !== "archiv" || !activeServiceId || !c) return;
    let zruseno = false;
    void nactiSmsPrehled(c, activeServiceId, true)
      .then((r) => { if (!zruseno) { setArchiv(r); setNenacteno(false); } })
      .catch((error) => {
        if (!zruseno) { setArchiv((p) => p ?? []); setNenacteno(true); }
        reportSilent({ code: "sms.prehled_failed", error, source: "SmsChatsPage.archiv" });
      });
    return () => { zruseno = true; };
  }, [zalozka, activeServiceId]);

  /*
   * Seznam se po nové SMS a po přečtení načte znovu (jedním dotazem). Když
   * stránka není vidět, jen se poznamená, že je zastaralý, a načte se při
   * návratu – dřív se celý seznam (5 dotazů) stahoval po každé SMS i na pozadí.
   */
  const nacistRef = useRef(nacist);
  const viditelnaRef = useRef(viditelna);
  const zastaraly = useRef(false);
  useEffect(() => {
    nacistRef.current = nacist;
    viditelnaRef.current = viditelna;
  });
  useEffect(() => {
    if (viditelna && zastaraly.current) {
      zastaraly.current = false;
      void nacistRef.current();
    }
  }, [viditelna]);
  useEffect(() => {
    const c = getTypedSupabaseClient();
    if (!activeServiceId || !c) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const nacistZnovu = () => {
      if (!viditelnaRef.current) {
        zastaraly.current = true;
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void nacistRef.current(); }, 400);
    };
    const odhlasPrecteni = naSmsPrecteno(({ conversationId }) => {
      setAktivni((prev) => prev.map((r) => (r.id === conversationId && r.neprectene ? { ...r, neprectene: 0 } : r)));
      nacistZnovu();
    });
    const odhlasit = odebirejZmeny(`sms_chats_list:${activeServiceId}`, (kanal) => kanal
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "sms_messages" }, nacistZnovu)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "sms_messages" }, (p) => {
        // Doručenka může změnit ⚠ Nedoručeno u poslední zprávy.
        if ((p.new as { status?: string | null })?.status) nacistZnovu();
      }), nacistZnovu);
    return () => {
      if (timer) clearTimeout(timer);
      odhlasPrecteni();
      odhlasit();
    };
  }, [activeServiceId]);

  const vybrany = useMemo(
    () => (vybranyId ? aktivni.find((r) => r.id === vybranyId) ?? archiv?.find((r) => r.id === vybranyId) ?? (vybranyZaloha?.id === vybranyId ? vybranyZaloha : null) : null),
    [vybranyId, aktivni, archiv, vybranyZaloha],
  );

  const vybrat = (r: SmsPrehledRadek) => {
    setSynthetic(null);
    setVybranyId(r.id);
    setVybranyZaloha(r);
  };
  const zavrit = () => {
    setVybranyId(null);
    setSynthetic(null);
  };

  // Otevření konverzace odjinud (toast příchozí SMS, detail zákazníka).
  useEffect(() => {
    if (!openSmsIntent || !activeServiceId || loading) return;
    let zruseno = false;
    void (async () => {
      if (openSmsIntent.conversationId) {
        const cid = openSmsIntent.conversationId;
        let r = aktivni.find((x) => x.id === cid) ?? archiv?.find((x) => x.id === cid);
        if (!r) {
          const c = klient();
          if (c) {
            const radky = await nacist(true);
            r = radky.find((x) => x.id === cid);
            if (!r) {
              const arch = await nactiSmsPrehled(c, activeServiceId, true).catch(() => [] as SmsPrehledRadek[]);
              if (!zruseno) setArchiv(arch);
              r = arch.find((x) => x.id === cid);
              if (r && !zruseno) setZalozka("archiv");
            }
          }
        }
        if (zruseno) return;
        if (r) {
          if (r.archived) setZalozka("archiv");
          vybrat(r);
        } else {
          const norm = normalizePhone(openSmsIntent.phone);
          if (norm) {
            setVybranyId(null);
            setSynthetic({ phone: norm, displayName: (openSmsIntent.displayName ?? "").trim() });
          }
        }
        onOpenSmsIntentConsumed?.();
        return;
      }
      const norm = normalizePhone(openSmsIntent.phone);
      if (norm) {
        const r = aktivni.find((x) => x.customer_phone === norm) ?? archiv?.find((x) => x.customer_phone === norm);
        if (r) vybrat(r);
        else {
          setVybranyId(null);
          setSynthetic({ phone: norm, displayName: (openSmsIntent.displayName ?? "").trim() });
        }
      }
      onOpenSmsIntentConsumed?.();
    })();
    return () => { zruseno = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reaguje jen na nový záměr a dokončené načtení
  }, [openSmsIntent, loading, activeServiceId]);

  const archivovat = async (r: SmsPrehledRadek, doArchivu: boolean) => {
    const c = getTypedSupabaseClient();
    if (!c) return;
    const { error } = await c.from("sms_conversations").update({ archived: doArchivu }).eq("id", r.id);
    if (error) {
      reportError({ code: "smschatspage.client_failed", error, userMessage: doArchivu ? tr("Nepodařilo se archivovat") : tr("Nepodařilo se vrátit z archivu"), source: "SmsChatsPage.archivovat" });
      return;
    }
    const posunuty = { ...r, archived: doArchivu };
    if (doArchivu) {
      setAktivni((prev) => prev.filter((x) => x.id !== r.id));
      setArchiv((prev) => (prev ? [posunuty, ...prev.filter((x) => x.id !== r.id)] : prev));
    } else {
      setArchiv((prev) => (prev ? prev.filter((x) => x.id !== r.id) : prev));
      setAktivni((prev) => [posunuty, ...prev.filter((x) => x.id !== r.id)]);
    }
    setVybranyZaloha(posunuty);
    if (doArchivu && zalozka !== "archiv") zavrit();
    showToast(doArchivu ? tr("Chat je v archivu. Zprávy zůstávají u zakázky.") : tr("Chat je zpět mezi aktivními"), "success");
  };

  /** Z „Nové SMS“: existující konverzace se otevře, jinak nový chat. */
  const otevritTelefon = (telefon: string, jmeno: string) => {
    setNovaSms(false);
    const r = aktivni.find((x) => x.customer_phone === telefon) ?? archiv?.find((x) => x.customer_phone === telefon);
    if (r) {
      if (r.archived) setZalozka("archiv");
      else if (zalozka === "archiv") setZalozka("vse");
      vybrat(r);
      return;
    }
    if (zalozka === "archiv") setZalozka("vse");
    setVybranyId(null);
    setSynthetic({ phone: telefon, displayName: jmeno });
  };

  /** Šipky nahoru/dolů v seznamu přepínají konverzace. */
  const klavesyVSeznamu = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const radky = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-testid=sms-konverzace]")];
    if (!radky.length) return;
    e.preventDefault();
    const ted = radky.findIndex((b) => b === document.activeElement);
    const dalsi = ted < 0 ? 0 : Math.min(Math.max(ted + (e.key === "ArrowDown" ? 1 : -1), 0), radky.length - 1);
    radky[dalsi].focus();
    radky[dalsi].click();
  };

  const poZalozeni = async (noveId: string) => {
    const radky = await nacist(true);
    const r = radky.find((x) => x.id === noveId);
    if (r) vybrat(r);
  };

  if (!activeServiceId) {
    return <div className="sms-prazdne">{tr("Vyberte servis v postranní liště.")}</div>;
  }

  const pocetNeprectenych = aktivni.filter((r) => r.neprectene > 0).length;
  const zdroj = zalozka === "archiv" ? archiv ?? [] : zalozka === "neprectene" ? aktivni.filter((r) => r.neprectene > 0 || r.id === vybranyId) : aktivni;
  const zobrazene = filtrujPrehled(zdroj, hledani);
  const nacitaSe = loading || (zalozka === "archiv" && archiv === null);
  const otevreno = !!(vybrany || synthetic);
  const ukazSeznam = !isNarrow || !otevreno;
  const ukazChat = !isNarrow || otevreno;
  const syntheticVSeznamu = !!synthetic && !aktivni.some((r) => r.customer_phone === synthetic.phone);

  return (
    <div className={`sms-stranka${isNarrow ? " sms-stranka--uzka" : ""}`}>
      {ukazSeznam && (
        <div className="sms-hlavicka">
          <h1>{tr("SMS chaty")}</h1>
          {pocetNeprectenych > 0 && <span className="sms-pill">{trN(pocetNeprectenych, "{n} nepřečtená", "{n} nepřečtené", "{n} nepřečtených")}</span>}
          <span className="sms-hlavicka__mezera" />
          <Button variant="primary" size="sm" data-testid="sms-nova" onClick={() => setNovaSms(true)} icon={<span aria-hidden><Znak emoji="✉" ikona={<MailIcon size={15} />} /></span>}>{tr("Nová SMS")}</Button>
        </div>
      )}

      <div className="sms-telo">
        {ukazSeznam && (
          <div className="sms-seznam">
            {novaSms ? (
              <NovaSms serviceId={activeServiceId} onVybrat={otevritTelefon} onZavrit={() => setNovaSms(false)} />
            ) : (<>
            <div className="sms-hledat">
              <Input
                type="search"
                value={hledani}
                onChange={(e) => setHledani(e.target.value)}
                placeholder={tr("Hledat jméno, telefon, zakázku…")}
                aria-label={tr("Hledat v SMS chatech")}
                data-testid="sms-hledat"
              />
            </div>
            <div className="sms-zalozky">
              <Segmented<Zalozka>
                size="sm"
                ariaLabel={tr("Které chaty zobrazit")}
                dataTour="sms-archivovane"
                value={zalozka}
                onChange={setZalozka}
                options={[
                  { value: "vse", label: tr("Vše") },
                  { value: "neprectene", label: <>{tr("Nepřečtené")}{pocetNeprectenych > 0 && <span className="sms-zalozka-pocet">{pocetNeprectenych}</span>}</> },
                  { value: "archiv", label: tr("Archiv") },
                ]}
              />
            </div>
            <div className="sms-radky" data-tour="sms-seznam" role="list" aria-busy={nacitaSe} onKeyDown={klavesyVSeznamu}>
              {syntheticVSeznamu && synthetic && zalozka !== "archiv" && (
                <button type="button" role="listitem" className="sms-radek sms-radek--vybrany sms-radek--novy" onClick={() => setVybranyId(null)}>
                  <span className="sms-kolecko" style={{ background: "var(--accent)" }}>{inicialy(synthetic.displayName)}</span>
                  <span className="sms-radek__tx">
                    <span className="sms-radek__nahore"><span className="sms-radek__jmeno">{synthetic.displayName || telefonKratce(synthetic.phone)}</span></span>
                    <span className="sms-radek__text"><span className="sms-radek__nahled" style={{ color: "var(--accent-pismo, var(--accent))" }}>{tr("Nový chat – napište první zprávu")}</span></span>
                  </span>
                </button>
              )}
              {nacitaSe ? (
                <>{[0, 1, 2, 3].map((i) => <div key={i} className="sms-kostra" />)}</>
              ) : nenacteno && zobrazene.length === 0 && !hledani.trim() ? (
                <div className="sms-prazdne" role="alert">
                  <strong>{tr("SMS se nepodařilo načíst")}</strong>
        {tr("Zprávy nezmizely, jen se k nim teď aplikace nedostala. Zkontrolujte připojení.")}
                  <Button size="sm" onClick={() => { setLoading(true); void nacist(); }}>{tr("Zkusit znovu")}</Button>
                </div>
              ) : zobrazene.length === 0 && !(syntheticVSeznamu && zalozka !== "archiv") ? (
                <PrazdnySeznam zalozka={zalozka} hledani={hledani} zadneChaty={aktivni.length === 0} onZrusitHledani={() => setHledani("")} onVse={() => setZalozka("vse")} />
              ) : (
                zobrazene.map((r, i) => {
                  const jmeno = jmenoRadku(r);
                  const nedor = posledniNedorucena(r);
                  return (
                    <button
                      key={r.id}
                      type="button"
                      role="listitem"
                      data-tour={i === 0 ? "sms-prvni" : undefined}
                      data-testid="sms-konverzace"
                      aria-current={r.id === vybranyId ? "true" : undefined}
                      className={["sms-radek", r.id === vybranyId ? "sms-radek--vybrany" : "", r.neprectene > 0 ? "sms-radek--neprectene" : ""].filter(Boolean).join(" ")}
                      onClick={() => vybrat(r)}
                    >
                      <span className="sms-kolecko" style={{ background: r.zobrazene_jmeno ? barvaKolecka(r.id) : "#5b6672" }} aria-hidden>
                        {inicialy(r.zobrazene_jmeno)}
                      </span>
                      <span className="sms-radek__tx">
                        <span className="sms-radek__nahore">
                          <span className="sms-radek__jmeno">{jmeno}</span>
                          <span className="sms-radek__cas">{casVSeznamu(r.posledni_at ?? r.updated_at)}</span>
                        </span>
                        <span className="sms-radek__text">
                          <span className="sms-radek__nahled">{jeHovor({ druh: r.posledni_druh }) && <span aria-hidden="true" style={{ color: "var(--danger)", marginRight: 5, verticalAlign: "-1px", display: "inline-block" }}><PhoneIcon size={12} /></span>}{nahledZpravy(r) || telefonKratce(r.customer_phone)}</span>
                          {r.neprectene > 0 && (
                            <span className="sms-odznak" aria-label={tr("Nepřečteno: {pocet}", { pocet: r.neprectene })}>{r.neprectene > 99 ? "99+" : r.neprectene}</span>
                          )}
                        </span>
                        {(r.ticket_code || nedor) && (
                          <span className="sms-radek__stitky">
                            {r.ticket_code && <span className="sms-kod">{r.ticket_code}</span>}
                            {nedor && <span className="sms-nedoruceno" data-testid="sms-seznam-nedoruceno">{tr("⚠ Nedoručeno")}</span>}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
            </>)}
          </div>
        )}

        {ukazChat && (
          <div
            className="sms-chat"
            onKeyDown={(e) => {
              const t = e.target as HTMLElement;
              if (e.key === "Escape" && !["TEXTAREA", "INPUT"].includes(t.tagName)) zavrit();
            }}
          >
            {vybrany || synthetic ? (
              <OtevrenyChat
                key={vybrany?.id ?? synthetic?.phone}
                radek={vybrany}
                synthetic={vybrany ? null : synthetic}
                serviceId={activeServiceId}
                isNarrow={isNarrow}
                stav={vybrany?.ticket_status ? getByKey(vybrany.ticket_status) : undefined}
                onZpet={zavrit}
                onOpenTicket={onOpenTicket}
                onArchivovat={archivovat}
                onConversationCreated={poZalozeni}
              />
            ) : (
              <div className="sms-prazdne" style={{ flex: 1 }}>
                <span className="sms-prazdne__ikona" aria-hidden><Znak emoji="💬" ikona={<ChatIcon size={28} />} /></span>
                <strong>{tr("Vyberte konverzaci")}</strong>
        {tr("Chat se otevře tady. Nepřečtené odpovědi jsou v seznamu tučně.")}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function PrazdnySeznam({ zalozka, hledani, zadneChaty, onZrusitHledani, onVse }: {
  zalozka: Zalozka; hledani: string; zadneChaty: boolean; onZrusitHledani: () => void; onVse: () => void;
}) {
  if (hledani.trim()) {
    return (
      <div className="sms-prazdne" data-testid="sms-prazdne">
        <span className="sms-prazdne__ikona" aria-hidden><Znak emoji="🔍" ikona={<SearchIcon size={28} />} /></span>
        <strong>{tr("Nic nenalezeno")}</strong>
        {tr("Hledá se ve jménu, telefonu, kódu zakázky a poslední zprávě.")}
        <Button size="sm" onClick={onZrusitHledani}>{tr("Zrušit hledání")}</Button>
      </div>
    );
  }
  if (zalozka === "archiv") {
    return (
      <div className="sms-prazdne" data-testid="sms-prazdne">
        <span className="sms-prazdne__ikona" aria-hidden><Znak emoji="🗄" ikona={<ArchiveIcon size={28} />} /></span>
        <strong>{tr("Archiv je prázdný")}</strong>
        {tr("Archivované chaty zůstávají u zakázky, jen se neukazují mezi aktivními.")}
      </div>
    );
  }
  if (zalozka === "neprectene" && !zadneChaty) {
    return (
      <div className="sms-prazdne" data-testid="sms-prazdne">
        <span className="sms-prazdne__ikona" aria-hidden><Znak emoji="✅" ikona={<CheckIcon size={28} />} /></span>
        <strong>{tr("Všechno přečtené")}</strong>
        {tr("Žádná odpověď zákazníka nečeká.")}
        <Button size="sm" onClick={onVse}>{tr("Zobrazit vše")}</Button>
      </div>
    );
  }
  return (
    <div className="sms-prazdne" data-testid="sms-prazdne">
      <span className="sms-prazdne__ikona" aria-hidden><Znak emoji="💬" ikona={<ChatIcon size={28} />} /></span>
      <strong>{tr("Zatím žádné SMS")}</strong>
        {tr("Konverzaci začnete v detailu zakázky tlačítkem SMS. Odpovědi zákazníků se pak objeví tady.")}
      <Button size="sm" onClick={() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders" } }))}>{tr("Otevřít zakázky")}</Button>
    </div>
  );
}

function OtevrenyChat({ radek, synthetic, serviceId, isNarrow, stav, onZpet, onOpenTicket, onArchivovat, onConversationCreated }: {
  radek: SmsPrehledRadek | null;
  synthetic: { phone: string; displayName: string } | null;
  serviceId: string;
  isNarrow: boolean;
  stav: { label: string; bg?: string; fg?: string } | undefined;
  onZpet: () => void;
  onOpenTicket?: (ticketId: string, openSmsPanel: boolean) => void;
  onArchivovat: (r: SmsPrehledRadek, doArchivu: boolean) => void;
  onConversationCreated: (id: string) => void;
}) {
  const telefon = radek?.customer_phone ?? synthetic?.phone ?? "";
  const jmeno = radek ? jmenoRadku(radek) : synthetic?.displayName || telefonKratce(telefon);
  const zobrazeneJmeno = radek?.zobrazene_jmeno?.trim() || synthetic?.displayName || null;
  const otevritKartu = radek?.customer_id
    ? () => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "customers", openCustomerId: radek.customer_id, returnToPage: "sms" } }))
    : null;
  const sub = isNarrow && radek?.ticket_code
    ? [radek.ticket_code, stav?.label].filter(Boolean).join(" · ")
    : telefonCitelne(telefon);

  return (
    <>
      <div className="sms-chat__hlava">
        {isNarrow ? (
          <Button variant="ghost" iconOnly icon={<span aria-hidden>←</span>} data-zpet="" aria-label={tr("Zpět na seznam konverzací")} onClick={onZpet} style={{ minWidth: "var(--touch-min)", minHeight: "var(--touch-min)", fontSize: "var(--text-lg)" }} />
        ) : (
          <span className="sms-kolecko" style={{ background: zobrazeneJmeno && radek ? barvaKolecka(radek.id) : "#5b6672" }} aria-hidden>{inicialy(zobrazeneJmeno)}</span>
        )}
        <div className="sms-chat__kdo">
          <div className="sms-chat__jmeno" data-testid="sms-chat-jmeno">{jmeno}</div>
          <div className="sms-chat__sub">{sub}</div>
        </div>
        <div className="sms-chat__akce">
          {otevritKartu && (
            <Button size="sm" variant="soft" onClick={otevritKartu} iconOnly={isNarrow} icon={<span aria-hidden><Znak emoji="👤" ikona={<UserIcon size={15} />} /></span>} aria-label={isNarrow ? tr("Karta zákazníka") : undefined} title={tr("Karta zákazníka")}>
              {tr("Karta zákazníka")}
            </Button>
          )}
          {radek && (
            <Button
              size="sm"
              variant="soft"
              data-tour="sms-archivovat"
              data-testid="sms-archivovat"
              iconOnly={isNarrow}
              icon={<span aria-hidden>{radek.archived ? <Znak emoji="↩" ikona={<UndoIcon size={15} />} /> : <Znak emoji="🗄" ikona={<ArchiveIcon size={15} />} />}</span>}
              aria-label={isNarrow ? (radek.archived ? tr("Vrátit z archivu") : tr("Archivovat")) : undefined}
              title={radek.archived ? tr("Vrátit mezi aktivní chaty") : tr("Archivovat – chat zmizí ze seznamu, zprávy zůstanou u zakázky")}
              onClick={() => onArchivovat(radek, !radek.archived)}
            >
              {radek.archived ? tr("Vrátit z archivu") : tr("Archivovat")}
            </Button>
          )}
        </div>
      </div>

      {radek?.ticket_id && radek.ticket_code && !isNarrow && (
        <div className="sms-zakazka">
          <span aria-hidden><Znak emoji="🧾" ikona={<DocumentIcon size={15} />} /></span>
          <span className="sms-zakazka__tx">
            <strong>{tr("Zakázka {kod}", { kod: radek.ticket_code })}</strong>
            {radek.ticket_zarizeni && <> · {radek.ticket_zarizeni}</>}
          </span>
          {stav && <span className="sms-stav" style={stav.bg ? { background: stav.bg, color: stav.fg ?? "var(--text)" } : undefined}>{stav.label}</span>}
          {onOpenTicket && (
            <Button size="sm" variant="primary" data-tour="sms-zakazka" onClick={() => onOpenTicket(radek.ticket_id!, false)}>
              {tr("Otevřít zakázku")}
            </Button>
          )}
        </div>
      )}
      {radek?.ticket_id && isNarrow && onOpenTicket && (
        <div className="sms-zakazka">
          <span className="sms-zakazka__tx"><Znak emoji="🧾" ikona={<DocumentIcon size={13} />} /> {radek.ticket_zarizeni || tr("Zakázka {kod}", { kod: radek.ticket_code ?? "" })}</span>
          <Button size="sm" variant="soft" data-tour="sms-zakazka" onClick={() => onOpenTicket(radek.ticket_id!, false)}>{tr("Otevřít")}</Button>
        </div>
      )}

      {telefon && (
        <details className="sms-souhlasy">
          <summary>{tr("Souhlasy zákazníka se SMS")}</summary>
          <SmsSouhlasy
            serviceId={serviceId}
            telefon={telefon}
            zpusob={radek?.ticket_id ? "prijem_zakazky" : "karta_zakaznika"}
            ticketId={radek?.ticket_id ?? undefined}
          />
        </details>
      )}

      <div className="sms-chat__vlakno">
        <SmsChat
          conversationId={radek?.id}
          ticketId={radek?.ticket_id ?? null}
          serviceId={serviceId}
          customerPhone={telefon}
          customerName={zobrazeneJmeno}
          onConversationCreated={onConversationCreated}
        />
      </div>
    </>
  );
}
