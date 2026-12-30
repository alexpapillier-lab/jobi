import { klicKonceptuSms, nactiKonceptSms, ulozKonceptSms } from "../lib/konceptSms";
import { rozborSms, hlaskaPrilisDlouha, useSmsNastaveni } from "../lib/smsNahled";
import { useCisloSms } from "../lib/smsIphone";
import { zneniSouhlasu } from "../../supabase/functions/_shared/smsSouhlas";
import { ConfirmDialog } from "./ConfirmDialog";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { supabase, supabaseUrl, supabaseFetch } from "../lib/supabaseClient";
import { getTypedSupabaseClient } from "../lib/typedSupabase";
import { showToast } from "./Toast";
import { klicOdeslani, odeslaniPotvrzeno } from "../lib/idempotence";
import { oznacKonverzaciPrectenou, chatJeVidet, maNeprectenePrichozi, registrujOtevrenyChat, type KlientPrecteni } from "../lib/smsPrecteni";
import { poradiStavu, smiPrepsatStav } from "../../supabase/functions/_shared/smsDorucenky";
import { SmsRychleOdpovedi } from "./SmsRychleOdpovedi";
import { SmsNahrada } from "./SmsNahrada";
import { useCisloJobi } from "../lib/smsNahrada";
import { moznostNahrady } from "../../supabase/functions/_shared/smsNahrada";
import { vlozitText } from "../lib/rychleOdpovedi";
import { jeHovor, klicDne, nazevDne, stavSmsText } from "../lib/smsPrehled";
import { odebirejZmeny } from "../lib/zivyOdber";
import { useObnovaPoVypadku } from "../hooks/useObnovaPoVypadku";
import { moznostOdeslani, textZbyva, upozorneniSouhlasu, UDALOST_SMS_SOUHLAS, type StavSouhlasu, type ZbyvaSms } from "../lib/smsPredOdeslanim";
import { popisAutoraSms, useJmenaAutoru } from "../lib/smsAutor";
import { useAuth } from "../auth/AuthProvider";
import { Znak } from "./Znak";
import { SmsFotky } from "./SmsFotky";
import { useSmsFotky } from "../hooks/useSmsFotky";
import { JEN_FOTKA } from "../lib/smsFotky";
import { PhoneIcon, SendIcon } from "./icons";
import { Button } from "./ui";
import { tr, trN } from "../i18n/preklad";
import { casText, denMesic, denZkratka } from "../i18n/format";
import { normalizeE164 } from "../../supabase/functions/_shared/sms";

/** Kolik zpráv se načte najednou; starší po kliknutí na „Načíst starší zprávy“. */
const STRANKA_ZPRAV = 200;
const SLOUPCE_ZPRAV = "id, direction, body, sent_at, read_at, status, chyba_kod, nahrazuje_id, druh, poslal, poslal_jak, poslal_telefon";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- RPC nejsou v generovaných typech
const rpcSms = (fn: string, args: Record<string, unknown>) => (getTypedSupabaseClient() as any)?.rpc(fn, args) as Promise<{ data: unknown; error: { message?: string } | null }> | undefined;

function formatMessageTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const weekAgo = new Date(today);
  weekAgo.setDate(weekAgo.getDate() - 7);
  const yearAgo = new Date(today);
  yearAgo.setFullYear(yearAgo.getFullYear() - 1);

  const time = casText(d);
  if (d >= today) return time;
  if (d >= yesterday) return tr("včera {time}", { time });
  if (d >= weekAgo) {
    return `${denZkratka((d.getDay() + 6) % 7)} ${time}`;
  }
  if (d >= yearAgo) return `${denMesic(d)} ${time}`;
  return `${denMesic(d)} ${d.getFullYear()} ${time}`;
}

export type SmsMessage = {
  id: string;
  direction: "inbound" | "outbound";
  body: string;
  sent_at: string;
  read_at: string | null;
  /** Stav podle doručenek Twilia (queued → sent → delivered / undelivered / failed). */
  status?: string | null;
  /** Twilio ErrorCode u nedoručené zprávy. */
  chyba_kod?: string | null;
  /** Neodeslaná zpráva, místo které obsluha poslala tuhle. */
  nahrazuje_id?: string | null;
  /** „hovor“ = zmeškaný hovor, jinak SMS. */
  druh?: string | null;
  /** Kdo zprávu poslal (popisAutoraSms). */
  poslal?: string | null;
  poslal_jak?: string | null;
  poslal_telefon?: string | null;
  pending?: boolean;
};

/** Konečný stav (doručeno / nedoručeno) – doručenka už nic nezmění. */
function stavJeKonecny(status: string | null | undefined): boolean {
  return poradiStavu(status) >= poradiStavu("delivered");
}

/** Doručenka z databáze / realtime do zobrazené zprávy – jen dopředu, jako v DB. */
function sloucitStav(m: SmsMessage, status: unknown, chybaKod: unknown): SmsMessage {
  const novy = typeof status === "string" ? status : null;
  if (!smiPrepsatStav(m.status, novy)) return m;
  return { ...m, status: novy, chyba_kod: typeof chybaKod === "string" ? chybaKod : null };
}

type SmsChatProps = {
  /** When provided (e.g. on Sms Chats page), load this conversation directly instead of looking up by phone. */
  conversationId?: string | null;
  /** Optional – used when opening from Orders to link sent messages to the ticket. */
  ticketId?: string | null;
  serviceId: string;
  customerPhone: string | null;
  customerName: string | null;
  /** Called after inbound messages are marked read (DB updated). */
  onInboundMarkedRead?: () => void;
  /** First outbound message created a new conversation (no conversationId prop). */
  onConversationCreated?: (conversationId: string) => void;
  /** Text v prázdném poli (výchozí „Napište zprávu…“). */
  placeholder?: string;
  /** Popisek tlačítka odeslání pro čtečky (výchozí „Odeslat“). */
  popisekOdeslani?: string;
  /** Upozornění nad polem pro psaní – v chatu týmu „Placená SMS zákazníkovi“. */
  upozorneniNadPsanim?: ReactNode | ((zIphonu: boolean) => ReactNode);
};

export function SmsChat({
  conversationId: conversationIdProp,
  ticketId,
  serviceId,
  customerPhone,
  customerName: _customerName,
  onInboundMarkedRead,
  onConversationCreated,
  placeholder = tr("Napište zprávu…"),
  popisekOdeslani = tr("Odeslat"),
  upozorneniNadPsanim,
}: SmsChatProps) {
  const mojeId = useAuth().session?.user?.id ?? null;
  const onInboundMarkedReadRef = useRef(onInboundMarkedRead);
  onInboundMarkedReadRef.current = onInboundMarkedRead;
  const onConversationCreatedRef = useRef(onConversationCreated);
  onConversationCreatedRef.current = onConversationCreated;
  const [active, setActive] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<SmsMessage[]>([]);
  const phoneNorm = customerPhone ? normalizeE164(customerPhone) : "";
  /* Rozepsaný text přežije zavření zakázky i přepnutí konverzace (lib/konceptSms). */
  const klicKonceptu = klicKonceptuSms(serviceId, phoneNorm, ticketId);
  const [input, setInputStav] = useState(() => nactiKonceptSms(klicKonceptu));
  const setInput = useCallback((text: string) => {
    setInputStav(text);
    ulozKonceptSms(klicKonceptu, text);
  }, [klicKonceptu]);
  const inputRef = useRef(input);
  useEffect(() => { inputRef.current = input; }, [input]);
  /** Místa z rychlé odpovědi, která nešlo doplnit („[Celková cena]“) – upozornění pod polem. */
  // U obnoveného konceptu se poznají podle hranatých závorek, upozornění se jinam neukládá.
  const [chybiUdaje, setChybiUdaje] = useState<string[]>(() => input.match(/\[[^\]\n]+\]/g) ?? []);
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  /** Konverzace se nenačetla. Bez toho výpadek vypadal jako „SMS nejsou aktivované“ nebo prázdné vlákno. */
  const [chybaNacteni, setChybaNacteni] = useState(false);
  const [pokus, setPokus] = useState(0);
  const zkusZnovu = useCallback(() => setPokus((n) => n + 1), []);
  useObnovaPoVypadku("sms-chat", chybaNacteni, zkusZnovu);
  /** První zpráva, která byla při otevření chatu nepřečtená – nad ní čára „Nové zprávy“. */
  const [prvniNovaId, setPrvniNovaId] = useState<string | null>(null);
  /** Jsou v databázi starší zprávy, než je načteno? */
  const [jsouStarsi, setJsouStarsi] = useState(false);
  const [nacitamStarsi, setNacitamStarsi] = useState(false);
  // S číslem, ke kterému patří – po přepnutí zákazníka nesmí platit souhlas předchozího.
  const [souhlasyCisla, setSouhlasy] = useState<{ telefon: string; stav: StavSouhlasu } | null>(null);
  const [zbyva, setZbyva] = useState<ZbyvaSms | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Co skutečně odejde (stejně jako server): podpis servisu, STOP v první
  // zprávě a skutečný počet segmentů. Příliš dlouhá zpráva se neodešle.
  const smsNastaveni = useSmsNastaveni(serviceId);
  const nazevServisu = smsNastaveni?.nazev ?? null;
  // Z vlastního čísla (iPhone) odchází text s diakritikou a do balíčku se nepočítá.
  const zIphonu = useCisloSms(active ? serviceId : null, phoneNorm, ticketId)?.druh === "iphone";
  const [ptatSeNaSouhlas, setPtatSeNaSouhlas] = useState(false);
  const [ukladamSouhlas, setUkladamSouhlas] = useState(false);

  const scrollToBottom = useCallback((smooth = true) => {
    messagesEndRef.current?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "end" });
  }, []);

  /**
   * Označí příchozí zprávy TÉTO konverzace jako přečtené (jiné konverzace
   * zůstávají) a srovná je i v zobrazeném seznamu. Odznaky v menu, seznamu
   * zakázek, detailu a SMS chatech se přepočítají přes událost ze smsPrecteni.
   */
  const oznacPrectene = useCallback(async (convId: string) => {
    const client = getTypedSupabaseClient();
    if (!client) return;
    const r = await oznacKonverzaciPrectenou(client as unknown as KlientPrecteni, convId);
    if (!r.ok) {
      console.warn("[sms] označení přečtení:", r.chyba);
      return;
    }
    const ted = new Date().toISOString();
    setMessages((prev) =>
      maNeprectenePrichozi(prev)
        ? prev.map((m) => (m.direction === "inbound" && !m.read_at ? { ...m, read_at: ted } : m))
        : prev
    );
    onInboundMarkedReadRef.current?.();
  }, []);

  /** Vlákno je na obrazovce: okno v popředí a stránka s chatem není schovaná (display: none). */
  const jeVidet = useCallback(() => chatJeVidet() && (scrollContainerRef.current?.getClientRects().length ?? 0) > 0, []);
  useEffect(
    () => registrujOtevrenyChat({ conversationId, telefon: phoneNorm, videt: jeVidet }),
    [conversationId, phoneNorm, jeVidet],
  );

  /** Fotky z MMS (iPhone je nahraje až po textu zprávy). */
  const { fotky, obnovFotky } = useSmsFotky(conversationId);

  const messagesRef = useRef(messages);
  useEffect(() => {
    messagesRef.current = messages;
  });

  useEffect(() => {
    const client = getTypedSupabaseClient();
    if (!client || !serviceId) {
      setActive(false);
      setLoading(false);
      return;
    }
    const hasConversationId = !!conversationIdProp;
    if (!hasConversationId && !phoneNorm) {
      setActive(false);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const selhalo = (error: unknown): boolean => {
      if (!error || cancelled) return false;
      console.warn("[SmsChat] načtení selhalo", error);
      setChybaNacteni(true);
      setLoading(false);
      return true;
    };
    (async () => {
      const { data: phoneRow, error: chybaCisla } = await client
        .from("service_phone_numbers")
        .select("id")
        .eq("service_id", serviceId)
        .eq("active", true)
        .maybeSingle();
      if (cancelled || selhalo(chybaCisla)) return;
      if (!phoneRow) {
        setChybaNacteni(false);
        setActive(false);
        setLoading(false);
        return;
      }
      setActive(true);

      let convId: string | null = null;
      if (hasConversationId) {
        convId = conversationIdProp;
      } else {
        const { data: conv, error: chybaKonverzace } = await client
          .from("sms_conversations")
          .select("id")
          .eq("service_id", serviceId)
          .eq("customer_phone", phoneNorm)
          .maybeSingle();
        if (cancelled || selhalo(chybaKonverzace)) return;
        convId = conv?.id ?? null;
      }
      setConversationId(convId);

      if (convId) {
        // Posledních STRANKA_ZPRAV zpráv – dřív se načetla celá historie.
        const { data: rows, error: chybaZprav } = await client
          .from("sms_messages")
          .select(SLOUPCE_ZPRAV)
          .eq("conversation_id", convId)
          .order("sent_at", { ascending: false })
          .limit(STRANKA_ZPRAV);
        if (selhalo(chybaZprav)) return;
        if (!cancelled) {
          setChybaNacteni(false);
          setJsouStarsi((rows ?? []).length === STRANKA_ZPRAV);
          const nactene = (rows ?? []).reverse().map((r) => ({ ...r, direction: r.direction as "inbound" | "outbound", pending: false }));
          setMessages(nactene);
          // Čára „Nové zprávy“ jen když nepřečtené nezačínají hned první zprávou.
          const prvniNova = nactene.findIndex((m) => m.direction === "inbound" && !m.read_at);
          setPrvniNovaId(prvniNova > 0 ? nactene[prvniNova].id : null);
        }

        if (cancelled) return;
        await oznacPrectene(convId);
      } else {
        if (!cancelled) {
          setChybaNacteni(false);
          setMessages([]);
          setPrvniNovaId(null);
          setJsouStarsi(false);
        }
      }
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [serviceId, phoneNorm, conversationIdProp, oznacPrectene, pokus]);

  useEffect(() => {
    const client = getTypedSupabaseClient();
    if (!conversationId || !client) return;
    let zruseno = false;
    /** Zprávy, které přišly, když spojení spalo – realtime je znovu nepošle. */
    const dotahni = async () => {
      obnovFotky();
      const { data, error } = await client
        .from("sms_messages")
        .select(SLOUPCE_ZPRAV)
        .eq("conversation_id", conversationId)
        .order("sent_at", { ascending: false })
        .limit(50);
      if (zruseno || error || !data) return;
      // Text se mění po nahrání fotky z iPhonu (zmizí věta o příloze v telefonu).
      const texty = new Map(data.map((r) => [r.id, r.body]));
      setMessages((prev) => prev.some((m) => (texty.get(m.id) ?? m.body) !== m.body) ? prev.map((m) => ({ ...m, body: texty.get(m.id) ?? m.body })) : prev);
      const zname = new Set(messagesRef.current.map((m) => m.id));
      const zmeskane = data.filter((r) => !zname.has(r.id));
      if (zmeskane.length === 0) return;
      setMessages((prev) => {
        const nove = zmeskane
          .filter((r) => !prev.some((m) => m.id === r.id))
          .map((r) => ({ ...r, direction: r.direction as "inbound" | "outbound", pending: false }));
        return nove.length === 0 ? prev : [...prev, ...nove].sort((a, b) => Date.parse(a.sent_at) - Date.parse(b.sent_at));
      });
      if (zmeskane.some((r) => r.direction === "inbound" && !r.read_at) && jeVidet()) void oznacPrectene(conversationId);
    };
    const odhlasit = odebirejZmeny(`sms_messages:${conversationId}`, (kanal) => kanal
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "sms_messages", filter: `conversation_id=eq.${conversationId}` },
        (payload) => {
          const row = (payload.new as Record<string, unknown>);
          setMessages((prev) => {
            const exists = prev.some((m) => m.id === row.id);
            if (exists) return prev;
            const nova: SmsMessage = {
              id: row.id as string,
              direction: row.direction as "inbound" | "outbound",
              body: row.body as string,
              sent_at: row.sent_at as string,
              read_at: (row.read_at as string) ?? null,
              status: row.status as string | null,
              chyba_kod: (row.chyba_kod as string | null) ?? null,
              nahrazuje_id: (row.nahrazuje_id as string | null) ?? null,
              druh: (row.druh as string | null) ?? null,
              poslal: (row.poslal as string | null) ?? null,
              poslal_jak: (row.poslal_jak as string | null) ?? null,
              poslal_telefon: (row.poslal_telefon as string | null) ?? null,
              pending: false,
            };
            // Zmeškaný hovor telefon předá i později: patří podle času, ne na konec.
            const kam = jeHovor(nova) ? prev.findIndex((m) => Date.parse(m.sent_at) > Date.parse(nova.sent_at)) : -1;
            return kam < 0 ? [...prev, nova] : [...prev.slice(0, kam), nova, ...prev.slice(kam)];
          });
          scrollToBottom();
          // Zpráva přišla do otevřeného chatu: obsluha ji má před očima, takže
          // je přečtená. Dřív zůstala nepřečtená a odznak „1“ nezmizel.
          if (row.direction === "inbound" && !row.read_at && jeVidet()) {
            void oznacPrectene(conversationId);
          }
        }
      )
      // Doručenka (sms-status) mění stav odchozí zprávy.
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "sms_messages", filter: `conversation_id=eq.${conversationId}` },
        (payload) => {
          const row = payload.new as Record<string, unknown>;
          setMessages((prev) => prev.map((m) => (m.id === row.id ? { ...sloucitStav(m, row.status, row.chyba_kod), body: typeof row.body === "string" ? row.body : m.body } : m)));
          // iPhone nahrál fotku k příchozí zprávě (a text už nemluví o příloze v telefonu).
          if (row.direction === "inbound") obnovFotky();
        }
      ), () => void dotahni());
    return () => { zruseno = true; odhlasit(); };
  }, [conversationId, scrollToBottom, oznacPrectene, jeVidet, obnovFotky]);

  // Zpráva, která přišla, když bylo okno na pozadí, se označí po návratu.
  /** Načte znovu stav odchozích zpráv, u kterých ještě nepřišla konečná doručenka. */
  const obnovStavy = useCallback(async (convId: string) => {
    const client = getTypedSupabaseClient();
    const ids = messagesRef.current
      .filter((m) => m.direction === "outbound" && !m.pending && !stavJeKonecny(m.status))
      .map((m) => m.id);
    if (!client || ids.length === 0) return;
    const { data } = await client
      .from("sms_messages")
      .select("id, status, chyba_kod")
      .eq("conversation_id", convId)
      .in("id", ids.slice(-100));
    if (!data?.length) return;
    const podleId = new Map(data.map((r) => [r.id, r]));
    setMessages((prev) => prev.map((m) => {
      const r = podleId.get(m.id);
      return r ? sloucitStav(m, r.status, r.chyba_kod) : m;
    }));
  }, []);

  useEffect(() => {
    if (!conversationId || typeof document === "undefined") return;
    const poNavratu = () => {
      if (jeVidet() && maNeprectenePrichozi(messagesRef.current)) void oznacPrectene(conversationId);
      // Doručenky, které přišly, když bylo okno na pozadí (realtime mohl vypadnout).
      void obnovStavy(conversationId);
    };
    document.addEventListener("visibilitychange", poNavratu);
    window.addEventListener("focus", poNavratu);
    // Návrat na schovanou stránku nebo zakázku: vlákno se znovu vykreslí (změní velikost z nuly).
    const box = scrollContainerRef.current;
    const pozorovatel = box && typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => { if (jeVidet() && maNeprectenePrichozi(messagesRef.current)) void oznacPrectene(conversationId); })
      : null;
    if (box) pozorovatel?.observe(box);
    return () => {
      pozorovatel?.disconnect();
      document.removeEventListener("visibilitychange", poNavratu);
      window.removeEventListener("focus", poNavratu);
    };
  }, [conversationId, oznacPrectene, obnovStavy, jeVidet, loading]);

  /*
   * Posun na konec vlákna. Dřív se volal jen při změně počtu zpráv – ten se
   * ale změní ještě během „Načítám…“, kdy vlákno není vykreslené, takže chat
   * zůstal nahoře u nejstarší zprávy. Hned po načtení se navíc nepřečtené
   * ukážou od čáry „Nové zprávy“, ne až od poslední zprávy.
   */
  const poNacteniRef = useRef(true);
  /** Výška vlákna před přidáním starších zpráv – posun zůstane, kde byl. */
  const zachovatPosunRef = useRef<number | null>(null);
  useEffect(() => {
    if (loading) {
      poNacteniRef.current = true;
      return;
    }
    const box = scrollContainerRef.current;
    if (!box) return;
    if (zachovatPosunRef.current != null) {
      box.scrollTop = box.scrollHeight - zachovatPosunRef.current;
      zachovatPosunRef.current = null;
      return;
    }
    box.scrollTop = box.scrollHeight;
    if (poNacteniRef.current) {
      poNacteniRef.current = false;
      const cara = box.querySelector<HTMLElement>('[data-testid="sms-nove-zpravy"]');
      if (cara && cara.offsetTop - 8 < box.scrollTop) box.scrollTop = Math.max(0, cara.offsetTop - 8);
    }
  }, [messages.length, loading]);

  /** Fotka přibude až po textu: kdo je na konci vlákna, má na konci zůstat. */
  const naKonciRef = useRef(true);
  useEffect(() => {
    const box = scrollContainerRef.current;
    if (box && naKonciRef.current) box.scrollTop = box.scrollHeight;
  }, [fotky]);

  const nactiStarsi = useCallback(async () => {
    const client = getTypedSupabaseClient();
    const nejstarsi = messagesRef.current.find((m) => !m.pending);
    if (!client || !conversationId || !nejstarsi) return;
    setNacitamStarsi(true);
    const box = scrollContainerRef.current;
    const vyskaPred = box?.scrollHeight ?? 0;
    const { data, error } = await client
      .from("sms_messages")
      .select(SLOUPCE_ZPRAV)
      .eq("conversation_id", conversationId)
      .lt("sent_at", nejstarsi.sent_at)
      .order("sent_at", { ascending: false })
      .limit(STRANKA_ZPRAV);
    setNacitamStarsi(false);
    // Výpadek není konec historie: tlačítko zůstane, ať to jde zkusit znovu.
    if (error) { showToast(tr("Starší zprávy se nepodařilo načíst. Zkuste to prosím znovu."), "error"); return; }
    const starsi = (data ?? []).reverse().map((r) => ({ ...r, direction: r.direction as "inbound" | "outbound", pending: false }));
    setJsouStarsi(starsi.length === STRANKA_ZPRAV);
    if (!starsi.length) return;
    poNacteniRef.current = false;
    zachovatPosunRef.current = vyskaPred;
    setMessages((prev) => [...starsi.filter((m) => !prev.some((p) => p.id === m.id)), ...prev]);
  }, [conversationId]);

  // Souhlas zákazníka a zbytek balíčku – upozornění u pole ještě před psaním.
  const telefonRef = useRef(phoneNorm);
  useEffect(() => { telefonRef.current = phoneNorm; }, [phoneNorm]);
  const souhlasy = souhlasyCisla?.telefon === phoneNorm ? souhlasyCisla.stav : null;
  const nactiSouhlasy = useCallback(async () => {
    if (!active || !serviceId || !/^\+[0-9]{8,15}$/.test(phoneNorm)) { setSouhlasy(null); return; }
    const r = await rpcSms("sms_souhlasy_stav", { p_service: serviceId, p_telefon: phoneNorm });
    if (telefonRef.current !== phoneNorm) return;
    setSouhlasy(r && !r.error && r.data ? { telefon: phoneNorm, stav: r.data as StavSouhlasu } : null);
  }, [active, serviceId, phoneNorm]);
  const nactiZbyva = useCallback(async () => {
    if (!active || !serviceId) return;
    const r = await rpcSms("sms_zbyva", { p_service_id: serviceId });
    // Bez migrace nebo při chybě se údaj jen neukáže.
    setZbyva(r && !r.error ? (r.data as ZbyvaSms) : null);
  }, [active, serviceId]);
  useEffect(() => { void nactiSouhlasy(); }, [nactiSouhlasy]);
  useEffect(() => { void nactiZbyva(); }, [nactiZbyva]);
  useEffect(() => {
    const h = () => { void nactiSouhlasy(); };
    window.addEventListener(UDALOST_SMS_SOUHLAS, h);
    return () => window.removeEventListener(UDALOST_SMS_SOUHLAS, h);
  }, [nactiSouhlasy]);

  // Pole roste s textem (do 120 px): vložená rychlá odpověď je vidět celá.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, 120)}px`;
  }, [input]);

  // Kdo psal: jména se načtou jednou , do té doby je u zprávy jen čas.
  const jmenaAutoru = useJmenaAutoru(serviceId, messages);
  const autorZpravy = (m: SmsMessage) =>
    m.direction !== "outbound" || (m.poslal && jmenaAutoru?.[m.poslal] === undefined) ? null : popisAutoraSms(m, jmenaAutoru ?? {}, mojeId);

  // Neodeslané SMS z iPhonu: náhrada je novější než původní, takže je vždy taky načtená.
  const nahrazene = new Set(messages.map((m) => m.nahrazuje_id).filter(Boolean));
  const cisloJobi = useCisloJobi(serviceId, active && messages.some((m) => m.direction === "outbound" && !nahrazene.has(m.id) && moznostNahrady(m.status, m.chyba_kod) !== null));
  /** Náhrada se ukáže hned, i když realtime zrovna nejede. */
  const poNahrazeni = async (idNove: string | null) => {
    void nactiZbyva();
    const client = getTypedSupabaseClient();
    if (!client || !idNove) return;
    const { data } = await client.from("sms_messages").select(SLOUPCE_ZPRAV).eq("id", idNove).eq("conversation_id", conversationId ?? "").maybeSingle();
    if (data) setMessages((prev) => (prev.some((m) => m.id === data.id) ? prev : [...prev, { ...data, direction: "outbound", pending: false }]));
  };

  const prvniZprava = !messages.some((m) => m.direction === "outbound" && !m.pending);
  const moznost = moznostOdeslani(souhlasy, messages);
  const souhlasHlaska = upozorneniSouhlasu(moznost);
  // Po odvolání nebo STOP se souhlas jedním klepnutím nevrací.
  const lzeZapsatSouhlas = !!moznost && (moznost.smi ? !!moznost.odpovedDo && !souhlasy?.aktualni?.servisni : moznost.duvod === "bez_souhlasu");
  const posledniOdchoziId = [...messages].reverse().find((m) => m.direction === "outbound" && !m.pending)?.id ?? null;
  const rozbor = rozborSms(input, nazevServisu ?? "", prvniZprava, { doplnky: smsNastaveni?.doplnky, ucel: "servisni", diakritika: zIphonu });

  /** Souhlas přímo z chatu: obsluha potvrdí, že ho zákazník dal. Doklad je zakázka, bez ní tenhle zápis. */
  const zapisSouhlas = async () => {
    setPtatSeNaSouhlas(false);
    setUkladamSouhlas(true);
    const r = await rpcSms("sms_souhlas_zapis", {
      p_service: serviceId, p_telefon: phoneNorm, p_druh: "servisni", p_udelen: true,
      p_zpusob: ticketId ? "prijem_zakazky" : "karta_zakaznika",
      p_zneni: zneniSouhlasu("servisni", nazevServisu ?? ""),
      p_doklad: ticketId ? { ticket_id: ticketId } : { poznamka: "Obsluha potvrdila souhlas zákazníka v SMS chatu" }, // bez-prekladu: záznam do evidence
    });
    setUkladamSouhlas(false);
    if (!r || r.error) { showToast(r?.error?.message || tr("Nepodařilo se uložit."), "error"); return; }
    showToast(tr("Souhlas zaznamenán"), "success");
    window.dispatchEvent(new CustomEvent(UDALOST_SMS_SOUHLAS, { detail: { telefon: phoneNorm } }));
  };

  const sendMessage = useCallback(async () => {
    const body = input.trim();
    if (!body || !active || !phoneNorm || sending || !supabase || rozbor.prilisDlouha) return;
    // V chatu se hned ukáže to, co skutečně odejde (s podpisem a STOP) –
    // server skládá text stejnou funkcí rozborSms a stejný text uloží.
    const odejde = rozbor.text;

    setInput("");
    setChybiUdaje([]);
    const tempId = `pending-${Date.now()}`;
    const optimistic: SmsMessage = {
      id: tempId,
      direction: "outbound",
      body: odejde,
      sent_at: new Date().toISOString(),
      read_at: null,
      poslal: mojeId,
      poslal_jak: "clovek",
      pending: true,
    };
    setMessages((prev) => [...prev, optimistic]);
    scrollToBottom();
    setSending(true);

    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      if (!token) {
        throw new Error(tr("Nejste přihlášeni"));
      }
      const otisk = `${serviceId}|${phoneNorm}|${body}`;
      const idempotencyKey = klicOdeslani(otisk);
      const res = await supabaseFetch(`${supabaseUrl}/functions/v1/sms-send`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          service_id: serviceId,
          to: phoneNorm,
          body,
          ticket_id: ticketId ?? null,
          customer_name: _customerName?.trim() || undefined,
          // Stejný klíč při opakování téhož odeslání → server zprávu nepošle dvakrát.
          idempotency_key: idempotencyKey,
        }),
      });
      const raw = await res.text();
      let data: { error?: string; detail?: string; uncertain?: boolean; odeslano?: boolean; message_id?: string; conversation_id?: string; status?: string | null } = {};
      try {
        if (raw) data = JSON.parse(raw);
      } catch {
        if (!res.ok) data = { error: raw || `HTTP ${res.status}` };
      }
      if (data.odeslano && data.error) {
        // Zpráva odešla, jen se neuložila: zůstane v chatu a do pole se nevrací, ať ji zákazník nedostane dvakrát.
        odeslaniPotvrzeno(otisk);
        setMessages((prev) => prev.map((m) => (m.id === tempId ? { ...m, pending: false } : m)));
        showToast(data.error, "error");
        return;
      }
      if (!res.ok) {
        // Nejisté odeslání: varování „možná odešla“ je důležitější než technický detail.
        const msg = (data.uncertain ? data.error : data.detail ?? data.error ?? raw) || tr("Chyba {kod}", { kod: res.status });
        throw new Error(msg);
      }
      const errMsg = data.error;
      if (errMsg) throw new Error(data.detail ? `${errMsg}: ${data.detail}` : errMsg);

      odeslaniPotvrzeno(otisk);
      const messageId = data.message_id;
      const newConvId = data.conversation_id;
      if (newConvId && !conversationId) {
        setConversationId(newConvId);
        if (!conversationIdProp) onConversationCreatedRef.current?.(newConvId);
      }

      void nactiZbyva();
      setMessages((prev) => {
        // Realtime mohl zprávu (i s doručenkou) přidat dřív než odpověď serveru.
        if (messageId && prev.some((m) => m.id === messageId)) return prev.filter((m) => m.id !== tempId);
        return prev.map((m) =>
          m.id === tempId && m.pending ? { ...m, id: messageId ?? tempId, pending: false, status: data.status ?? null } : m
        );
      });
    } catch (e) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      // Mezitím rozepsaná další zpráva se nesmí přepsat – vrácený text jde před ni.
      const mezitim = nactiKonceptSms(klicKonceptu) || inputRef.current;
      setInput(mezitim.trim() ? `${body}\n${mezitim}` : body);
      const msg = e instanceof Error ? e.message : tr("Zpráva se neodeslala");
      showToast(msg, "error");
      console.error("[SmsChat] send error", e);
    } finally {
      setSending(false);
    }
  }, [active, conversationId, input, mojeId, phoneNorm, sending, serviceId, ticketId ?? null, scrollToBottom, rozbor.prilisDlouha, rozbor.text, nactiZbyva, setInput, klicKonceptu]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    },
    [sendMessage]
  );

  if (!customerPhone || !customerPhone.trim()) {
    return (
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 48, color: "var(--muted)", textAlign: "center" }}>
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ marginBottom: 12, opacity: 0.6 }} />
        <p style={{ fontSize: 13 }}>{tr("Zákazník nemá uložené telefonní číslo.")}</p>
      </div>
    );
  }

  if (loading) {
    return (
      <div style={{ padding: 24, textAlign: "center", color: "var(--muted)" }}>{tr("Načítám…")}</div>
    );
  }

  if (chybaNacteni) {
    return (
      <div role="alert" style={{ padding: 32, textAlign: "center", color: "var(--muted)", fontSize: 13 }}>
        <p style={{ margin: "0 0 12px" }}>{tr("Konverzaci se nepodařilo načíst. Jobi to za chvíli zkusí znovu.")}</p>
        <Button size="sm" variant="soft" onClick={zkusZnovu}>{tr("Zkusit znovu")}</Button>
      </div>
    );
  }

  if (!active) {
    return (
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 48, color: "var(--muted)", textAlign: "center" }}>
        <p style={{ fontSize: 13, marginBottom: 12 }}>{tr("SMS pro tento servis nejsou aktivované.")}</p>
        {/* Dřív odkaz „#/settings“ – aplikace adresu s # nečte, takže nic neudělal. */}
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "service_sms" } }))}
          style={{ fontSize: 13, color: "var(--accent-pismo, var(--accent))", textDecoration: "underline", background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit" }}
        >
          {tr("Aktivovat SMS v nastavení")}
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 280 }}>
      <div
        ref={scrollContainerRef}
        onScroll={(e) => { const b = e.currentTarget; naKonciRef.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40; }}
        style={{
          position: "relative",
          flex: 1,
          overflowY: "auto",
          padding: "12px 12px 8px",
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      >
        {jsouStarsi && (
          <button
            type="button"
            data-testid="sms-starsi"
            onClick={() => void nactiStarsi()}
            disabled={nacitamStarsi}
            style={{ alignSelf: "center", margin: "0 0 8px", padding: "4px 12px", borderRadius: 999, border: "1px solid var(--border)", background: "var(--panel)", color: "var(--accent-pismo, var(--accent))", fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}
          >
            {nacitamStarsi ? tr("Načítám…") : tr("Načíst starší zprávy")}
          </button>
        )}
        {messages.map((msg, idx) => {
          const prev = messages[idx - 1];
          const stav = msg.direction === "outbound" && !msg.pending ? stavSmsText(msg.status, msg.chyba_kod) : null;
          // Stav nenápadně jen u poslední odchozí zprávy; nedoručená je vidět vždy.
          const ukazatStav = !!stav && (stav.druh === "nedoruceno" || stav.druh === "zruseno" || stav.druh === "ceka" || msg.id === posledniOdchoziId);
          const novyDen = !prev || klicDne(prev.sent_at) !== klicDne(msg.sent_at);
          const sameSender = !novyDen && prev && prev.direction === msg.direction;
          const showTime = !sameSender || (prev && formatMessageTime(prev.sent_at) !== formatMessageTime(msg.sent_at));
          const isOut = msg.direction === "outbound";
          const autor = autorZpravy(msg);
          const ukazatAutora = !!autor && (showTime || !prev || autorZpravy(prev) !== autor);
          const nahrazena = nahrazene.has(msg.id);
          const moznostNahradit = isOut && !msg.pending && !nahrazena ? moznostNahrady(msg.status, msg.chyba_kod) : null;
          const nahrada = moznostNahradit && (
            <SmsNahrada
              serviceId={serviceId}
              zpravaId={msg.id}
              moznost={moznostNahradit}
              zIphonu={zIphonu}
              cisloJobi={cisloJobi}
              zJobi={rozborSms(msg.body, nazevServisu ?? "", false, { doplnky: smsNastaveni?.doplnky, ucel: "servisni" })}
              zbyva={zbyva}
              onStazeno={() => setMessages((p) => p.map((m) => (m.id === msg.id ? sloucitStav(m, "canceled", "iphone_stazeno") : m)))}
              onNahrazeno={(id) => void poNahrazeni(id)}
            />
          );
          const fotkyZpravy = fotky.get(msg.id);
          return (
            <div key={msg.id} style={{ display: "flex", flexDirection: "column", alignItems: isOut ? "flex-end" : "flex-start", marginTop: sameSender ? 4 : 12 }}>
              {novyDen && (
                <div
                  data-testid="sms-den"
                  style={{ alignSelf: "center", margin: "4px 0 10px", padding: "2px 10px", borderRadius: 999, border: "1px solid var(--border)", background: "var(--panel-2)", color: "var(--muted)", fontSize: "var(--text-xs)", fontWeight: 700 }}
                >
                  {nazevDne(msg.sent_at)}
                </div>
              )}
              {msg.id === prvniNovaId && (
                <div
                  data-testid="sms-nove-zpravy"
                  role="separator"
                  aria-label={tr("Nové zprávy")}
                  style={{ alignSelf: "stretch", display: "flex", alignItems: "center", gap: 8, margin: "4px 0 8px", color: "var(--danger-text)", fontSize: "var(--text-xs)", fontWeight: 800 }}
                >
                  <span style={{ flex: 1, height: 1, background: "var(--danger)", opacity: 0.45 }} />
                  {tr("Nové zprávy")}
                  <span style={{ flex: 1, height: 1, background: "var(--danger)", opacity: 0.45 }} />
                </div>
              )}
              {fotkyZpravy && <SmsFotky fotky={fotkyZpravy} />}
              {jeHovor(msg) ? (
                <div
                  data-testid="sms-hovor"
                  style={{ display: "inline-flex", alignItems: "center", gap: 8, maxWidth: "75%", padding: "8px 14px", borderRadius: 999, border: "1px solid var(--border)", background: "var(--panel)", color: "var(--text)", fontSize: 14, fontWeight: 700 }}
                >
                  <span aria-hidden="true" style={{ display: "inline-flex", color: "var(--danger)" }}><PhoneIcon size={15} /></span>
                  {tr("Zmeškaný hovor")}
                </div>
              ) : !(fotkyZpravy && msg.body === JEN_FOTKA) && <div
                style={{
                  maxWidth: "75%",
                  padding: "10px 14px",
                  borderRadius: 18,
                  borderBottomRightRadius: isOut ? 4 : 18,
                  borderBottomLeftRadius: isOut ? 18 : 4,
                  background: isOut ? "var(--accent)" : "var(--panel-2)",
                  color: isOut ? "var(--accent-fg)" : "var(--text)",
                  fontSize: 14,
                  opacity: msg.pending ? 0.85 : 1,
                }}
              >
                {msg.body}
              </div>}
              {(showTime || ukazatAutora || jeHovor(msg)) && (
                <span style={{ fontSize: "var(--text-xs)", color: "var(--muted)", marginTop: 2, marginLeft: 2 }}>
                  {ukazatAutora && <><span data-testid="sms-autor">{autor}</span>{" · "}</>}
                  {formatMessageTime(msg.sent_at)}
                </span>
              )}
              {msg.pending && msg.direction === "outbound" && (
                <span style={{ fontSize: "var(--text-xs)", color: "var(--muted)", marginTop: 2, marginRight: 2 }}>{tr("Odesílá se…")}</span>
              )}
              {msg.nahrazuje_id && (
                <span data-testid="sms-je-nahrada" style={{ fontSize: "var(--text-xs)", color: "var(--muted)", marginTop: 2, marginRight: 2 }}>
                  {tr("↻ Posláno místo dřívější zprávy")}
                </span>
              )}
              {nahrazena ? (
                <span data-testid="sms-nahrazena" style={{ fontSize: "var(--text-xs)", color: "var(--muted)", marginTop: 2, marginRight: 2 }}>
                  {msg.chyba_kod === "iphone_nejiste" ? tr("Odeslání nepotvrzené, nahrazena novou zprávou") : tr("Neodešla, nahrazena novou zprávou")}
                </span>
              ) : ukazatStav && stav && (stav.druh === "nedoruceno" || stav.druh === "zruseno" ? (
                <div
                  data-testid="sms-stav-nedoruceno"
                  role="status"
                  style={{
                    maxWidth: "75%",
                    marginTop: 4,
                    padding: "6px 10px",
                    borderRadius: 10,
                    border: "1px solid var(--danger)",
                    background: "color-mix(in srgb, var(--danger) 10%, var(--panel))",
                    color: "var(--danger-text)",
                    fontSize: 12,
                    textAlign: "left",
                  }}
                >
                  <strong>{stav.text}.</strong> {stav.vysvetleni}
                  {nahrada}
                </div>
              ) : (
                <span
                  data-testid="sms-stav"
                  title={stav.vysvetleni}
                  style={{ fontSize: "var(--text-xs)", color: "var(--muted)", marginTop: 2, marginRight: 2 }}
                >
                  {stav.druh === "doruceno" ? "✓ " : ""}{stav.text}
                </span>
              ))}
              {moznostNahradit === "fronta" && nahrada}
            </div>
          );
        })}
        <div ref={messagesEndRef} />
      </div>

      <div style={{ padding: "8px 12px 12px", borderTop: "1px solid var(--border)", background: "var(--panel)" }}>
        {typeof upozorneniNadPsanim === "function" ? upozorneniNadPsanim(zIphonu) : upozorneniNadPsanim}
        {souhlasHlaska && (
          <div
            data-testid="sms-souhlas-upozorneni"
            role="status"
            style={{
              marginBottom: 8,
              padding: "6px 10px",
              borderRadius: 10,
              fontSize: 12,
              background: souhlasHlaska.zavazne ? "var(--warning-soft)" : "var(--info-soft)",
              color: souhlasHlaska.zavazne ? "var(--warning-text)" : "var(--info-text)",
            }}
          >
            {souhlasHlaska.text}
            {lzeZapsatSouhlas && (
              <div style={{ marginTop: 6 }}>
                <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" disabled={ukladamSouhlas} onClick={() => setPtatSeNaSouhlas(true)}>
                  {tr("Zákazník souhlasí")}
                </button>
              </div>
            )}
          </div>
        )}
        <ConfirmDialog
          open={ptatSeNaSouhlas}
          title={tr("Zaznamenat souhlas zákazníka?")}
          message={tr("Potvrďte jen tehdy, když zákazník opravdu souhlasil (třeba při příjmu nebo po telefonu). Do evidence se zapíše: „{zneni}“", { zneni: zneniSouhlasu("servisni", nazevServisu ?? "") })}
          confirmLabel={tr("Zaznamenat souhlas")}
          onCancel={() => setPtatSeNaSouhlas(false)}
          onConfirm={() => void zapisSouhlas()}
        />
        <div style={{ display: "flex", alignItems: "flex-end", gap: 8 }}>
          <SmsRychleOdpovedi
            serviceId={serviceId}
            ticketId={ticketId ?? null}
            disabled={sending}
            onVlozit={(text, chybi) => {
              const el = textareaRef.current;
              const start = el?.selectionStart ?? input.length;
              const end = el?.selectionEnd ?? input.length;
              const v = vlozitText(input, text, start, end);
              setInput(v.text);
              setChybiUdaje(chybi);
              requestAnimationFrame(() => {
                if (!el) return;
                el.focus();
                el.setSelectionRange(v.kurzor, v.kurzor);
              });
            }}
          />
          <textarea
            className="zpr-pole"
            data-tour="sms-zprava"
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            rows={1}
            style={{
              flex: 1,
              minHeight: 40,
              maxHeight: 120,
              padding: "10px 14px",
              borderRadius: 20,
              border: "1px solid var(--border)",
              background: "var(--panel-2)",
              color: "var(--text)",
              fontSize: 14,
              // Bez toho měl textarea v prohlížeči strojové písmo.
              fontFamily: "inherit",
              resize: "none",
              outline: "none",
            }}
          />
          <button
            className="zpr-odeslat"
            data-tour="sms-odeslat"
            type="button"
            disabled={!input.trim() || sending || rozbor.prilisDlouha}
            onClick={sendMessage}
            style={{
              width: 40,
              height: 40,
              borderRadius: "50%",
              border: "none",
              // Bílá ikona na modré i bez textu (jen světlejší modrá), stejně jako „+“ v Zakázkách.
              background: input.trim() && !sending && !rozbor.prilisDlouha ? "linear-gradient(135deg, var(--accent), var(--accent-hover))" : "color-mix(in srgb, var(--accent) 45%, var(--panel))",
              color: "#fff",
              cursor: input.trim() && !sending && !rozbor.prilisDlouha ? "pointer" : "not-allowed",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
            aria-label={popisekOdeslani}
          >
            <Znak
              emoji=""
              ikona={<SendIcon size={18} />}
              puvodni={
                <svg width="20" height="20" viewBox="0 0 24 24" fill="#fff">
                  <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z" />
                </svg>
              }
            />
          </button>
        </div>
        {chybiUdaje.some((m) => input.includes(m)) && (
          <div data-testid="sms-rychla-odpoved-doplnit" role="status" style={{ marginTop: 6, fontSize: 12, color: "var(--warning-text)" }}>
            {ticketId
              ? tr("Doplňte před odesláním: {udaje}", { udaje: chybiUdaje.filter((m) => input.includes(m)).join(", ") })
              : tr("Doplňte před odesláním: {udaje} – chat není spojený se zakázkou, údaje zakázky jobi nezná.", { udaje: chybiUdaje.filter((m) => input.includes(m)).join(", ") })}
          </div>
        )}
        {input.trim() && (
          <div style={{ marginTop: 6, fontSize: 12, color: rozbor.prilisDlouha ? "var(--danger-text)" : "var(--muted)", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 4 }}>
            {rozbor.prilisDlouha
              ? `${hlaskaPrilisDlouha(rozbor)} ${tr("Zpráva se neodešle.")}`
              : (
                <span
                  data-testid="sms-pocet"
                  style={{
                    padding: "0 8px",
                    borderRadius: 999,
                    border: rozbor.segmentu > 1 ? "1px solid transparent" : "1px solid var(--border)",
                    background: rozbor.segmentu > 1 ? "var(--warning-soft)" : "var(--panel-2)",
                    color: rozbor.segmentu > 1 ? "var(--warning-text)" : "var(--muted)",
                    fontWeight: rozbor.segmentu > 1 ? 700 : 400,
                  }}
                >
                  {trN(rozbor.znaku, "{n} znaků · {segmentu} SMS", "{n} znaků · {segmentu} SMS", "{n} znaků · {segmentu} SMS", { segmentu: rozbor.segmentu })}
                  {!rozbor.gsm7 && tr(" (znaky mimo GSM – 70 na SMS)")}
                </span>
              )}
            {!rozbor.prilisDlouha && rozbor.doplnenaIdentifikace && tr(" · na konec se doplní podpis „{podpis}“", { podpis: rozbor.radekPodpisu ?? "" })}
            {!rozbor.prilisDlouha && rozbor.doplnenoOdhlaseni && tr(" · první zpráva: na konec se doplní odhlášení STOP")}
            {!rozbor.prilisDlouha && !zIphonu && (() => {
              const z = textZbyva(zbyva, rozbor.segmentu);
              return z ? <span data-testid="sms-zbyva" style={{ color: z.malo ? "var(--warning-text)" : undefined, fontWeight: z.malo ? 700 : undefined }}>{` · ${z.text}`}</span> : null;
            })()}
          </div>
        )}
        {input.trim() && !rozbor.prilisDlouha && (rozbor.doplnenaIdentifikace || rozbor.doplnenoOdhlaseni) && (
          <div
            data-testid="sms-nahled-odeslani"
            style={{ marginTop: 4, padding: "6px 8px", borderRadius: 8, border: "1px dashed var(--border)", background: "var(--panel-2)", fontSize: 12, color: "var(--text)", whiteSpace: "pre-wrap", wordBreak: "break-word" }}
          >
            <div style={{ fontSize: 11, color: "var(--muted)", fontWeight: 700, marginBottom: 2 }}>{tr("Odejde přesně takto")}</div>
            {rozbor.text}
          </div>
        )}
      </div>
    </div>
  );
}