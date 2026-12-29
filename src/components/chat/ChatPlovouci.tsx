import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useChat } from "../../hooks/useChat";
import { useIsNarrow } from "../../hooks/useIsNarrow";
import {
  KANAL_SERVIS,
  UDALOST_OTEVRIT_CHAT,
  jeNovyDen,
  jePlatnyKlic,
  kanalZpravy,
  nahledZpravy,
  popisekDne,
  posledniVlastniUpravitelna,
  zahodNeodeslanou,
  zminujeMe,
  type OtevritChatDetail,
  type Zminka,
  type ZpravaChatu,
} from "../../lib/chat";
import { jeZvukZapnuty, nastavZvuk, pozadejOPovoleni, type RezimUpozorneni } from "../../lib/chatUpozorneni";
import { supabase } from "../../lib/supabaseClient";
import { showToast } from "../Toast";
import { BellIcon, BellOffIcon, ChevronDownIcon, MailIcon, PinIcon, SearchIcon, XIcon } from "../icons";
import { Znak } from "../Znak";
import { ChatKonverzace } from "./ChatKonverzace";
import { ChatNovaZprava } from "./ChatNovaZprava";
import { ChatSmsSeznam } from "./ChatSmsSeznam";
import { ChatSmsVlakno } from "./ChatSmsVlakno";
import { useSmsVChatu } from "../../hooks/useSmsVChatu";
import { jmenoRadku, type SmsPrehledRadek } from "../../lib/smsPrehled";
import { Avatar, ChatZprava, TextSeZminkami } from "./ChatZprava";
import { ChatPsani, type Predvyplneni } from "./ChatPsani";
import { tr, trD, trText, type TextKPrekladu } from "../../i18n/preklad";
import { Tr } from "../../i18n/Tr";

/**
 * Plovoucí chat týmu – bublina vpravo dole vedle „+“ a malý panel nad ní,
 * jako Messenger na webu. Aplikace pod panelem zůstává použitelná: žádné
 * zastínění, žádný `aria-modal`, zavírá se jen křížkem. Na úzké obrazovce
 * panel zabere celou obrazovku.
 *
 * Otevření odjinud: `window.dispatchEvent(new CustomEvent("jobi:chat-otevrit",
 * { detail: { kanal?, text?, zminka? } }))` – např. „Sdílet do chatu“
 * z detailu zakázky.
 */

export type ChatPlovouciProps = {
  /** O kolik bublinu a panel odsunout od pravého a spodního kraje, když je tam menu. */
  odsazeni?: { vpravo: number; dole: number };
  serviceId: string | null;
  userId: string;
  profil: { nickname: string | null; avatarUrl: string | null } | null;
  /** Modul chatu zapnutý pro servis. Bez něj se nevykreslí nic. */
  zapnuto: boolean;
  /**
   * Schová bublinu na stránce, kde by seděla na tlačítkách (Faktury).
   * Chat běží dál – nepřečtené se počítají a otevřený panel zůstane –
   * jen kolečko na pár obrazovkách nepřekáží. Stejné pravidlo má
   * plovoucí „+“ v App.tsx.
   */
  bublinaSkryta?: boolean;
  /**
   * Sekce „Zákazníci – SMS“ vedle kanálů týmu. Jen když má servis zapnuté
   * SMS (modul + číslo); `neprectene` je stejné číslo jako odznak SMS v menu.
   * Bez toho (null) se přepínač vůbec neukáže.
   */
  sms?: { neprectene: number } | null;
};

type Sekce = "tym" | "sms";

const KLIC_OTEVRENO = "jobi_chat_otevreno";
const KLIC_SIROKY = "jobi_chat_siroky";
/** Od jaké šířky okna se široký panel (konverzace vlevo, vlákno vpravo) zapne sám. */
const SIROKY_OD_PX = 1100;

function nactiSiroky(): boolean {
  try {
    const v = localStorage.getItem(KLIC_SIROKY);
    if (v === "1") return true;
    if (v === "0") return false;
  } catch {
    /* soukromý režim */
  }
  return typeof window !== "undefined" && window.innerWidth >= SIROKY_OD_PX;
}

function ulozSiroky(v: boolean): void {
  try {
    localStorage.setItem(KLIC_SIROKY, v ? "1" : "0");
  } catch {
    /* soukromý režim */
  }
}

const REZIMY: Array<{ hodnota: RezimUpozorneni; nazev: TextKPrekladu; popis: TextKPrekladu }> = [
  { hodnota: "vse", nazev: trText("Všechny zprávy"), popis: trText("Každá nová zpráva v kanálech, které vidíte.") },
  { hodnota: "zminky", nazev: trText("Zmínky a soukromé zprávy"), popis: trText("Když vás někdo zmíní (@) nebo napíše jen vám.") },
  { hodnota: "nic", nazev: trText("Nic"), popis: trText("Jen číslo na bublině chatu.") },
];

function nactiOtevreno(): boolean {
  try {
    return localStorage.getItem(KLIC_OTEVRENO) === "1";
  } catch {
    return false;
  }
}

function ulozOtevreno(v: boolean): void {
  try {
    localStorage.setItem(KLIC_OTEVRENO, v ? "1" : "0");
  } catch {
    /* soukromý režim */
  }
}

const hlavickoveTlacitko: CSSProperties = {
  border: "none",
  background: "transparent",
  color: "var(--muted)",
  borderRadius: 8,
  width: 32,
  height: 32,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  padding: 0,
  flex: "0 0 auto",
};

function Odznak({ pocet, maly }: { pocet: number; maly?: boolean }) {
  if (pocet <= 0) return null;
  return (
    <span
      aria-hidden="true"
      style={{
        minWidth: maly ? 16 : 20,
        height: maly ? 16 : 20,
        padding: "0 5px",
        borderRadius: 999,
        background: "var(--danger-strong)",
        color: "#fff",
        fontSize: maly ? 10 : 11,
        fontWeight: 800,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        lineHeight: 1,
        boxSizing: "border-box",
      }}
    >
      {pocet > 99 ? "99+" : pocet}
    </span>
  );
}

function PrepinacSekci({ sekce, onZmena, tym, sms }: { sekce: Sekce; onZmena: (s: Sekce) => void; tym: number; sms: number }) {
  const tlacitko = (hodnota: Sekce, nazev: string, pocet: number, barva: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={sekce === hodnota}
      aria-label={pocet > 0 ? tr("{nazev}, {pocet} nepřečtených", { nazev, pocet }) : nazev}
      data-chat-sekce={hodnota}
      onClick={() => onZmena(hodnota)}
      style={{ flex: hodnota === "tym" ? "0 0 auto" : 1, minWidth: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5, border: "none", borderRadius: 8, padding: hodnota === "tym" ? "5px 12px" : "5px 6px", font: "inherit", fontSize: "var(--text-xs)", fontWeight: 800, cursor: "pointer", whiteSpace: "nowrap", background: sekce === hodnota ? "var(--panel)" : "transparent", color: sekce === hodnota ? "var(--text)" : "var(--muted)", boxShadow: sekce === hodnota ? "var(--shadow-soft)" : "none" }}
    >
      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{nazev}</span>
      {pocet > 0 && (
        <span aria-hidden="true" style={{ minWidth: 16, height: 16, padding: "0 4px", borderRadius: 999, background: barva, color: "#fff", fontSize: 10, fontWeight: 800, display: "inline-flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box" }}>
          {pocet > 99 ? "99+" : pocet}
        </span>
      )}
    </button>
  );
  return (
    <div role="tablist" aria-label={tr("Část chatu")} style={{ display: "flex", gap: 2, margin: "8px 8px 2px", padding: 3, borderRadius: 10, background: "var(--panel-2, var(--bg))", border: "1px solid var(--border)" }}>
      {tlacitko("tym", tr("Tým"), tym, "var(--danger-strong)")}
      {tlacitko("sms", tr("Zákazníci – SMS"), sms, "var(--success-strong)")}
    </div>
  );
}

export function ChatPlovouci({ serviceId, userId, profil, zapnuto, bublinaSkryta, sms = null, odsazeni }: ChatPlovouciProps) {
  const [otevreno, setOtevrenoState] = useState<boolean>(() => nactiOtevreno());
  const panelRef = useRef<HTMLDivElement>(null);
  /* Po otevření patří klávesnice chatu, jinak Esc nic nezavře. Do pole zprávy se
     neskáče (na telefonu by vyjela klávesnice) a rozepsaný text jinde se nepřeruší. */
  const bylOtevreny = useRef(otevreno);
  useEffect(() => {
    const prave = otevreno && !bylOtevreny.current;
    bylOtevreny.current = otevreno;
    const kde = document.activeElement;
    if (!prave || kde?.closest?.("[data-chat-panel], input, textarea, select, [contenteditable]")) return;
    panelRef.current?.focus({ preventScroll: true });
  }, [otevreno]);
  const setOtevreno = useCallback((v: boolean) => {
    setOtevrenoState(v);
    ulozOtevreno(v);
  }, []);

  const uzky = useIsNarrow();
  const [sirokyNastaveni, setSirokyState] = useState<boolean>(() => nactiSiroky());
  const siroky = sirokyNastaveni && !uzky;
  const setSiroky = useCallback((v: boolean) => {
    setSirokyState(v);
    ulozSiroky(v);
  }, []);
  /** Úzký panel a telefon: místo vlákna seznam konverzací. */
  const [seznamKonverzaci, setSeznamKonverzaci] = useState<boolean>(() => typeof window !== "undefined" && window.matchMedia?.("(max-width: 900px)").matches === true);
  const [sekceVolba, setSekce] = useState<Sekce>("tym");
  /** Bez SMS (vypnutý modul, jiný servis) je vždy vidět tým. */
  const sekce: Sekce = sms ? sekceVolba : "tym";
  /** Vlákno týmu je opravdu na obrazovce – ne SMS zákazníků ani seznam konverzací. */
  const vlaknoVidet = otevreno && sekce === "tym" && (siroky || !seznamKonverzaci);

  const chat = useChat({ serviceId, userId, zapnuto, otevreno, vlaknoVidet });
  // Stabilní funkce z hooku – objekt `chat` je při každém vykreslení nový,
  // do závislostí efektů patří jen to, co se opravdu mění.
  const { setAktivniKanal, hledat, clen, nactiStarsi: nactiStarsiZHooku, upravit } = chat;
  const [volbyUpozorneni, setVolbyUpozorneni] = useState(false);
  const [upravovana, setUpravovana] = useState<ZpravaChatu | null>(null);
  const [hledam, setHledam] = useState(false);
  const [dotaz, setDotaz] = useState("");
  const [vysledky, setVysledky] = useState<{ dotaz: string; zpravy: ZpravaChatu[] } | null>(null);
  const [zvuk, setZvuk] = useState(() => jeZvukZapnuty());
  const [predvyplneni, setPredvyplneni] = useState<Predvyplneni>(null);
  const [fokusPsani, setFokusPsani] = useState(false);
  const [smsVyber, setSmsVyber] = useState<{ serviceId: string; radek: SmsPrehledRadek } | null>(null);
  const smsVybrana = smsVyber && smsVyber.serviceId === serviceId ? smsVyber.radek : null;
  const smsSeznam = useSmsVChatu(serviceId, otevreno && zapnuto && sekce === "sms");
  // Řádek vybrané konverzace z čerstvého seznamu (nepřečtené, stav zakázky);
  // když z něj vypadne (archivace), zůstane poslední známý.
  const smsRadek = smsVybrana ? smsSeznam.radky.find((r) => r.id === smsVybrana.id) ?? smsVybrana : null;
  const seznam = useRef<HTMLDivElement | null>(null);
  const jsemDole = useRef(true);
  const volbyRef = useRef<HTMLDivElement | null>(null);

  const jeSpravce = useMemo(() => {
    const r = clen(userId)?.role;
    return r === "owner" || r === "admin";
  }, [clen, userId]);

  const aktivni = zapnuto && !!serviceId;

  // Otevření odjinud: „Sdílet do chatu“, klik na upozornění.
  useEffect(() => {
    if (!aktivni) return;
    const na = (e: Event) => {
      const d = (e as CustomEvent<OtevritChatDetail>).detail ?? {};
      if (d.kanal && jePlatnyKlic(d.kanal)) setAktivniKanal(d.kanal);
      if (d.text || d.zminka) setPredvyplneni({ text: d.text, zminka: d.zminka });
      setSekce("tym");
      setSeznamKonverzaci(false);
      setHledam(false);
      setOtevreno(true);
      setFokusPsani(true);
    };
    window.addEventListener(UDALOST_OTEVRIT_CHAT, na);
    return () => window.removeEventListener(UDALOST_OTEVRIT_CHAT, na);
  }, [aktivni, setAktivniKanal, setOtevreno]);

  // O oznámení se žádá až při prvním otevření panelu – ne při načtení aplikace.
  const povoleniZadano = useRef(false);
  useEffect(() => {
    if (!otevreno || !aktivni || povoleniZadano.current) return;
    povoleniZadano.current = true;
    void pozadejOPovoleni();
  }, [otevreno, aktivni]);

  // Fokus do psaní jen jednou po otevření.
  useEffect(() => {
    if (fokusPsani) {
      const t = setTimeout(() => setFokusPsani(false), 50);
      return () => clearTimeout(t);
    }
  }, [fokusPsani]);

  // Posun dolů při nové zprávě, pokud jsem byl dole; při načtení starších držet místo.
  const predchoziPocet = useRef(0);
  const predchoziPrvni = useRef<string | null>(null);
  const vyskaPredNactenim = useRef(0);
  useEffect(() => {
    const el = seznam.current;
    if (!el) return;
    const prvni = chat.zpravy[0]?.id ?? null;
    const pribyloNahore = predchoziPrvni.current && prvni && prvni !== predchoziPrvni.current && chat.zpravy.some((z) => z.id === predchoziPrvni.current);
    if (pribyloNahore) {
      el.scrollTop += el.scrollHeight - vyskaPredNactenim.current;
    } else if (jsemDole.current || predchoziPocet.current === 0) {
      el.scrollTop = el.scrollHeight;
    }
    predchoziPocet.current = chat.zpravy.length;
    predchoziPrvni.current = prvni;
  }, [chat.zpravy]);

  useEffect(() => {
    if (otevreno && seznam.current) {
      seznam.current.scrollTop = seznam.current.scrollHeight;
      jsemDole.current = true;
    }
  }, [otevreno, chat.aktivniKanal]);

  // Zavření voleb upozornění klikem mimo.
  useEffect(() => {
    if (!volbyUpozorneni) return;
    const na = (e: MouseEvent) => {
      if (volbyRef.current && !volbyRef.current.contains(e.target as Node)) setVolbyUpozorneni(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setVolbyUpozorneni(false);
    };
    document.addEventListener("mousedown", na);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", na);
      document.removeEventListener("keydown", esc);
    };
  }, [volbyUpozorneni]);

  // Úprava platí jen v kanálu, kde začala – po přepnutí kanálu se neukazuje.
  const upravovanaVKanalu = upravovana && kanalZpravy(upravovana, userId) === chat.aktivniKanal ? upravovana : null;

  // Hledání s prodlevou. Stav drží jen odpověď serveru; co se ukáže,
  // se odvozuje níž (`zobrazeneVysledky`), takže se tu nic nenuluje.
  const hledanyDotaz = hledam ? dotaz.trim() : "";
  useEffect(() => {
    const d = hledanyDotaz;
    if (d.length < 2) return;
    let zivy = true;
    const t = setTimeout(() => {
      void hledat(d)
        .then((v) => {
          if (zivy) setVysledky({ dotaz: d, zpravy: v });
        })
        .catch(() => {
          if (zivy) setVysledky({ dotaz: d, zpravy: [] });
        });
    }, 250);
    return () => {
      zivy = false;
      clearTimeout(t);
    };
  }, [hledanyDotaz, hledat]);
  const zobrazeneVysledky = hledanyDotaz.length >= 2 && vysledky?.dotaz === hledanyDotaz ? vysledky.zpravy : null;

  const prevzit = useCallback(
    async (z: Zminka) => {
      if (!supabase) return;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).from("tickets").update({ assigned_to: userId }).eq("id", z.id);
      if (error) showToast(tr("Zakázku se nepodařilo převzít"), "error");
      else showToast(tr("Zakázka {popis} je vaše", { popis: z.popis }));
    },
    [userId]
  );

  const nactiStarsi = useCallback(() => {
    if (seznam.current) vyskaPredNactenim.current = seznam.current.scrollHeight;
    void nactiStarsiZHooku();
  }, [nactiStarsiZHooku]);

  const predvyplneniPouzito = useCallback(() => setPredvyplneni(null), []);

  const vyberKanal = useCallback(
    (kanal: string) => {
      setAktivniKanal(kanal);
      setSeznamKonverzaci(false);
      setHledam(false);
      setFokusPsani(true);
    },
    [setAktivniKanal]
  );

  const ulozitUpravu = useCallback(
    (z: ZpravaChatu, v: { text: string; mentions: Zminka[] }) => {
      setUpravovana(null);
      void upravit(z.id, v.text, v.mentions).catch(() => showToast(tr("Úprava se neuložila"), "error"));
    },
    [upravit]
  );

  const vyberSms = useCallback(
    (r: SmsPrehledRadek) => {
      if (serviceId) setSmsVyber({ serviceId, radek: r });
      setSeznamKonverzaci(false);
    },
    [serviceId]
  );

  const zmenSekci = useCallback((s: Sekce) => {
    setSekce(s);
    setHledam(false);
    setVolbyUpozorneni(false);
    // Na úzkém panelu se po přepnutí ukáže seznam té části.
    setSeznamKonverzaci(true);
  }, []);

  if (!aktivni || !serviceId) return null;

  const aktivniKanalInfo = chat.kanaly.find((k) => k.kanal === chat.aktivniKanal);
  const nazevKanalu = aktivniKanalInfo?.nazev ?? (chat.aktivniKanal === KANAL_SERVIS ? tr("Servis") : tr("Chat"));
  const jmenoProPrehled = (id: string) => (id === userId ? tr("Ty") : chat.jmeno(id) ?? tr("Kolega"));
  const ztlumenyAktivni = chat.ztlumene.includes(chat.aktivniKanal);

  const jmenoOdesilatele = (id: string) => (id === userId ? profil?.nickname || tr("Já") : chat.jmeno(id) ?? tr("Kolega"));
  const avatarOdesilatele = (id: string) => (id === userId ? profil?.avatarUrl ?? null : chat.clen(id)?.avatarUrl ?? null);

  const bublinaBottom = uzky ? "calc(var(--bottom-nav-h) + var(--safe-bottom) + 22px)" : 30 + (odsazeni?.dole ?? 0);

  const bublina = (
    <button
      type="button"
      aria-label={chat.celkemNeprectenych > 0 ? tr("Chat, {pocet} nepřečtených", { pocet: chat.celkemNeprectenych }) : tr("Chat")}
      aria-expanded={otevreno}
      title={tr("Chat týmu")}
      onClick={() => setOtevreno(!otevreno)}
      data-chat-bublina
      className="app-fab app-fab--chat"
      style={{
        position: "fixed",
        right: 92 + (uzky ? 0 : odsazeni?.vpravo ?? 0),
        bottom: bublinaBottom,
        width: 44,
        height: 44,
        borderRadius: "50%",
        border: "none",
        // Stejně jako plovoucí „+“ v Zakázkách: modrý přechod a bílá ikona.
        background: "linear-gradient(135deg, var(--accent), var(--accent-hover))",
        color: "#fff",
        boxShadow: "var(--shadow-soft)",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: "pointer",
        zIndex: 1050,
      }}
    >
      {/* Globální pravidlo `svg { color: var(--icon) }` by udělalo ikonu šedou – barva natvrdo. */}
      <MailIcon size={20} color="#fff" />
      {chat.celkemNeprectenych > 0 && (
        <span style={{ position: "absolute", top: -4, right: -4 }}>
          <Odznak pocet={chat.celkemNeprectenych} />
        </span>
      )}
    </button>
  );

  const panelStyl: CSSProperties = uzky
    ? { position: "fixed", inset: 0, zIndex: 1150, borderRadius: 0 }
    : {
        position: "fixed",
        right: 24 + (odsazeni?.vpravo ?? 0),
        bottom: 86 + (odsazeni?.dole ?? 0),
        width: siroky ? 780 : 360,
        height: siroky ? 600 : 520,
        maxHeight: "calc(100dvh / var(--ui-scale, 1) - 110px)",
        maxWidth: "calc(100vw - 48px)",
        zIndex: 1090,
        borderRadius: 16,
      };

  const panel = otevreno && (
    <div
      role="complementary"
      aria-label={tr("Chat týmu")}
      data-chat-panel
      ref={panelRef}
      tabIndex={-1}
      // Esc zavře chat, jen když je v něm kurzor (po otevření hned); rozepsaná zpráva zůstává uložená.
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || volbyUpozorneni) return;
        e.preventDefault();
        e.stopPropagation();
        setOtevreno(false);
      }}
      style={{
        ...panelStyl,
        outline: "none",
        display: "flex",
        flexDirection: "column",
        // Na telefonu (přes celou obrazovku) bývá rozostření vypnuté (--blur: none)
        // a přes 92% panel prosvítala aplikace – pod panel jde neprůhledné pozadí.
        background: uzky ? "linear-gradient(var(--panel), var(--panel)), var(--bg)" : "var(--panel)",
        // Panel je z 92 % krytý jako ostatní plochy; bez rozostření pod ním prosvítal seznam zakázek.
        backdropFilter: "var(--blur)",
        WebkitBackdropFilter: "var(--blur)",
        border: "1px solid var(--border)",
        boxShadow: "var(--shadow)",
        overflow: "hidden",
        color: "var(--text)",
      }}
    >
      {/* Hlavička */}
      <div style={{ display: "flex", alignItems: "center", gap: 4, padding: "8px 8px 8px 10px", borderBottom: "1px solid var(--border)", position: "relative" }} ref={volbyRef}>
        {!siroky && !seznamKonverzaci && (uzky || sekce === "sms") && (
          <button type="button" data-zpet aria-label={tr("Zpět na konverzace")} onClick={() => setSeznamKonverzaci(true)} style={{ ...hlavickoveTlacitko, color: "var(--accent-pismo, var(--accent))", fontSize: 22, fontWeight: 800 }}>
            ‹
          </button>
        )}
        {sekce === "sms" ? (
          <div style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 8, padding: "4px 6px" }}>
            <MailIcon size={18} color="var(--success-strong)" />
            <span style={{ fontWeight: 900, fontSize: 15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {!siroky && !seznamKonverzaci && smsRadek ? jmenoRadku(smsRadek) : tr("Zákazníci – SMS")}
            </span>
          </div>
        ) : !siroky && seznamKonverzaci ? (
          <div style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 8, padding: "4px 6px" }}>
            <MailIcon size={18} color="var(--accent)" />
            <span style={{ fontWeight: 900, fontSize: 15 }}>{tr("Chat týmu")}</span>
          </div>
        ) : (
          <button
            type="button"
            aria-label={tr("Kanál: {nazevKanalu}. Přepnout kanál", { nazevKanalu })}
            aria-expanded={seznamKonverzaci}
            onClick={() => {
              if (!siroky) setSeznamKonverzaci(true);
            }}
            style={{ display: "flex", alignItems: "center", gap: 8, border: "none", background: "transparent", color: "var(--text)", cursor: siroky ? "default" : "pointer", padding: "4px 6px", borderRadius: 10, minWidth: 0, flex: 1, textAlign: "left" }}
          >
            {aktivniKanalInfo?.typ === "dm" ? <Avatar jmeno={nazevKanalu} url={aktivniKanalInfo.avatarUrl} velikost={26} /> : <MailIcon size={18} color="var(--accent)" />}
            <span style={{ fontWeight: 900, fontSize: 15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{nazevKanalu}</span>
            {ztlumenyAktivni && <span title={tr("Kanál je ztlumený")} style={{ fontSize: 12, opacity: 0.6 }}><Znak emoji="🔕" ikona={<BellOffIcon size={13} />} /></span>}
            {!siroky && !uzky && <ChevronDownIcon size={14} />}
          </button>
        )}
        {sekce === "tym" && (<>
        {<ChatNovaZprava kanaly={chat.kanaly} onVyber={vyberKanal} sPopiskem={siroky} />}
        <button type="button" aria-label={hledam ? tr("Zavřít hledání") : tr("Hledat ve zprávách")} aria-pressed={hledam} onClick={() => { setHledam((h) => !h); setDotaz(""); }} style={{ ...hlavickoveTlacitko, color: hledam ? "var(--accent-pismo, var(--accent))" : hlavickoveTlacitko.color }}>
          <SearchIcon size={17} />
        </button>
        <button
          type="button"
          aria-label={tr("Upozornění")}
          aria-haspopup="dialog"
          aria-expanded={volbyUpozorneni}
          title={chat.rezim === "vse" ? tr("Upozornění: všechny zprávy") : chat.rezim === "zminky" ? tr("Upozornění: zmínky a soukromé zprávy") : tr("Upozornění vypnutá")}
          onClick={() => setVolbyUpozorneni((v) => !v)}
          style={{ ...hlavickoveTlacitko, fontSize: 16, opacity: chat.rezim === "nic" ? 0.55 : 1, background: volbyUpozorneni ? "var(--accent-soft)" : "transparent" }}
        >
          {chat.rezim === "nic" ? <Znak emoji="🔕" ikona={<BellOffIcon size={16} />} /> : <Znak emoji="🔔" ikona={<BellIcon size={16} />} />}
        </button>
        </>)}
        {!uzky && (
          <button type="button" aria-label={siroky ? tr("Zúžit panel") : tr("Rozšířit panel")} title={siroky ? tr("Zúžit panel") : tr("Rozšířit panel – konverzace vedle zpráv")} onClick={() => setSiroky(!siroky)} style={{ ...hlavickoveTlacitko, fontSize: 15 }}>
            {siroky ? "⤡" : "⤢"}
          </button>
        )}
        <button type="button" data-zpet={uzky && (siroky || seznamKonverzaci) ? "" : undefined} aria-label={tr("Zavřít chat")} onClick={() => setOtevreno(false)} style={hlavickoveTlacitko}>
          <XIcon size={18} />
        </button>

        {volbyUpozorneni && (
          <div
            role="dialog"
            aria-label={tr("Upozornění chatu")}
            style={{ position: "absolute", top: "calc(100% + 4px)", right: 8, width: 290, maxWidth: "calc(100% - 16px)", background: "var(--panel)", border: "1px solid var(--border)", borderRadius: 14, boxShadow: "var(--shadow-soft)", padding: 10, zIndex: 4 }}
          >
            <div style={{ fontWeight: 800, fontSize: "var(--text-sm)", padding: "2px 6px 6px" }}>{tr("Upozorňovat mě na")}</div>
            <div role="radiogroup" aria-label={tr("Upozorňovat mě na")}>
              {REZIMY.map((r) => (
                <label key={r.hodnota} style={{ display: "flex", gap: 9, alignItems: "flex-start", padding: 8, borderRadius: 10, cursor: "pointer", background: chat.rezim === r.hodnota ? "var(--accent-soft)" : "transparent" }}>
                  <input type="radio" name="chat-rezim" checked={chat.rezim === r.hodnota} onChange={() => chat.setRezim(r.hodnota)} style={{ marginTop: 3 }} />
                  <span>
                    <span style={{ display: "block", fontWeight: 700, fontSize: "var(--text-sm)" }}>{trD(r.nazev)}</span>
                    <span style={{ display: "block", color: "var(--muted)", fontSize: "var(--text-xs)" }}>{trD(r.popis)}</span>
                  </span>
                </label>
              ))}
            </div>
            <div style={{ height: 1, background: "var(--border)", margin: "8px 0" }} />
            <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 8px", fontSize: "var(--text-sm)", cursor: "pointer" }}>
              {tr("Zvuk")}
              <input
                type="checkbox"
                checked={zvuk}
                onChange={() => {
                  nastavZvuk(!zvuk);
                  setZvuk(!zvuk);
                }}
              />
            </label>
            <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "6px 8px", fontSize: "var(--text-sm)", cursor: "pointer" }}>
              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{tr("Ztlumit „{nazevKanalu}“", { nazevKanalu })}</span>
              <input type="checkbox" checked={ztlumenyAktivni} onChange={() => chat.prepniZtlumeni(chat.aktivniKanal)} />
            </label>
            <div style={{ color: "var(--muted)", fontSize: "var(--text-xs)", padding: "4px 8px 2px" }}>{tr("Platí na tomto zařízení. Zmínka vás upozorní i ve ztlumeném kanálu.")}</div>
          </div>
        )}
      </div>

      {/* Hledání */}
      {hledam && (
        <div style={{ padding: 8, borderBottom: "1px solid var(--border)" }}>
          <input
            autoFocus
            className="ui-input"
            type="search"
            value={dotaz}
            onChange={(e) => setDotaz(e.target.value)}
            placeholder={tr("Hledat ve všech kanálech…")}
            aria-label={tr("Hledat ve zprávách")}
            style={{ width: "100%", boxSizing: "border-box" }}
          />
        </div>
      )}

      <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
        {(siroky || seznamKonverzaci) && !(hledam && !siroky && sekce === "tym") && (
          <div
            style={{
              width: siroky ? 250 : "100%",
              flex: siroky ? "0 0 250px" : 1,
              borderRight: siroky ? "1px solid var(--border)" : "none",
              background: siroky ? "var(--panel-2, var(--panel))" : "transparent",
              overflowY: "auto",
              minHeight: 0,
            }}
          >
            {sms && <PrepinacSekci sekce={sekce} onZmena={zmenSekci} tym={chat.celkemNeprectenych} sms={sms.neprectene} />}
            {sekce === "sms" ? (
              <ChatSmsSeznam
                radky={smsSeznam.radky}
                nacitam={smsSeznam.nacitam}
                chyba={smsSeznam.chyba}
                vybranyId={smsRadek?.id ?? null}
                zvyraznitVybrany={siroky}
                onVyber={vyberSms}
              />
            ) : (
              <ChatKonverzace
                kanaly={chat.kanaly}
                prehled={chat.prehled}
                aktivniKanal={chat.aktivniKanal}
                userId={userId}
                jmeno={jmenoProPrehled}
                ztlumene={chat.ztlumene}
                zvyraznitAktivni={siroky}
                onVyber={vyberKanal}
              />
            )}
          </div>
        )}

        {sekce === "sms" && (siroky || !seznamKonverzaci) && (
          smsRadek ? (
            <ChatSmsVlakno radek={smsRadek} serviceId={serviceId} kompaktni={!siroky} />
          ) : (
            <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--muted)", fontSize: "var(--text-sm)", padding: 24, textAlign: "center" }}>
              {tr("Vyberte konverzaci se zákazníkem.")}
            </div>
          )
        )}

        {sekce === "tym" && (siroky || !seznamKonverzaci || hledam) && (
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
            {/* Připnutá zpráva */}
            {!hledam && chat.pripnuta && (
              <div data-chat-pripnuto style={{ display: "flex", gap: 8, alignItems: "flex-start", padding: "8px 10px", borderBottom: "1px solid var(--border)", background: "var(--accent-soft)", fontSize: "var(--text-sm)" }}>
                <PinIcon size={14} color="var(--accent)" />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: "var(--text-xs)", color: "color-mix(in srgb, var(--text) 60%, var(--muted))", fontWeight: 800 }}>{tr("Připnuto · {jmeno}", { jmeno: jmenoOdesilatele(chat.pripnuta.senderId) })}</div>
                  <div style={{ overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>
                    <TextSeZminkami text={chat.pripnuta.text || nahledZpravy(chat.pripnuta)} mentions={chat.pripnuta.mentions} moje={false} serviceId={chat.pripnuta.serviceId} />
                  </div>
                </div>
                {jeSpravce && (
                  <button type="button" aria-label={tr("Odepnout")} title={tr("Odepnout")} onClick={() => void chat.pripnout(chat.pripnuta!.id, false).catch(() => showToast(tr("Odepnutí se nepovedlo"), "error"))} style={{ ...hlavickoveTlacitko, width: 24, height: 24 }}>
                    <XIcon size={14} />
                  </button>
                )}
              </div>
            )}

            {/* Seznam zpráv / výsledky hledání */}
            <div
              ref={seznam}
              role="log"
              aria-live="polite"
              aria-label={hledam ? tr("Výsledky hledání") : tr("Zprávy – {nazevKanalu}", { nazevKanalu })}
              onScroll={(e) => {
                const el = e.currentTarget;
                jsemDole.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
              }}
              style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "8px 12px 12px", display: "flex", flexDirection: "column" }}
            >
              {hledam ? (
                zobrazeneVysledky === null ? (
                  <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", padding: 12, textAlign: "center" }}>{hledanyDotaz.length >= 2 ? tr("Hledám…") : tr("Zadejte aspoň dva znaky.")}</div>
                ) : zobrazeneVysledky.length === 0 ? (
                  <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", padding: 12, textAlign: "center" }}>{tr("Nic nenalezeno.")}</div>
                ) : (
                  zobrazeneVysledky.map((z) => {
                    const kanal = kanalZpravy(z, userId);
                    const nazev = chat.kanaly.find((k) => k.kanal === kanal)?.nazev ?? tr("Servis");
                    return (
                      <button
                        key={z.id}
                        type="button"
                        onClick={() => vyberKanal(kanal)}
                        title={tr("Přejít do kanálu {nazev}", { nazev })}
                        style={{ textAlign: "left", border: "1px solid var(--border)", background: "var(--panel-2, var(--panel))", color: "var(--text)", borderRadius: 12, padding: "8px 10px", marginBottom: 6, cursor: "pointer", font: "inherit" }}
                      >
                        <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", fontWeight: 800, marginBottom: 2 }}>
                          {jmenoOdesilatele(z.senderId)} · {nazev} · {popisekDne(z.createdAt)}
                        </div>
                        <div style={{ fontSize: "var(--text-sm)", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{nahledZpravy(z, 200)}</div>
                      </button>
                    );
                  })
                )
              ) : (
                <>
                  {chat.maStarsi && (
                    <button type="button" onClick={nactiStarsi} disabled={chat.nacitamStarsi} className="ui-btn ui-btn--ghost ui-btn--sm" style={{ alignSelf: "center", marginBottom: 6 }}>
                      {chat.nacitamStarsi ? tr("Načítám…") : tr("Načíst starší")}
                    </button>
                  )}
                  {chat.chyba && <div style={{ color: "var(--danger-text)", fontSize: "var(--text-sm)", textAlign: "center", padding: 8 }}>{chat.chyba}</div>}
                  {chat.nacitam && chat.zpravy.length === 0 && <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", textAlign: "center", padding: 12 }}>{tr("Načítám…")}</div>}
                  {!chat.nacitam && chat.zpravy.length === 0 && !chat.chyba && (
                    <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", textAlign: "center", padding: "24px 12px", margin: "auto 0" }}>
                      <Tr t="Zatím žádné zprávy. Napište první – <b>#</b> zmíní zakázku, <b>@</b> kolegu." b={(o) => <b>{o}</b>} />
                    </div>
                  )}
                  {chat.zpravy.map((z, i) => {
                    const predchozi = chat.zpravy[i - 1];
                    const novyDen = jeNovyDen(predchozi, z);
                    const nove = z.id === chat.hraniceId;
                    const pokracovani = !novyDen && !nove && !!predchozi && predchozi.senderId === z.senderId && !predchozi.deletedAt && new Date(z.createdAt).getTime() - new Date(predchozi.createdAt).getTime() < 5 * 60_000;
                    return (
                      <div key={z.id} style={{ display: "contents" }}>
                        {novyDen && (
                          <div role="separator" aria-label={popisekDne(z.createdAt)} style={{ alignSelf: "center", fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--muted)", background: "var(--panel-2, var(--panel))", border: "1px solid var(--border)", padding: "1px 10px", borderRadius: 999, margin: "10px 0 2px" }}>
                            {popisekDne(z.createdAt)}
                          </div>
                        )}
                        {nove && (
                          <div role="separator" aria-label={tr("Nové zprávy")} style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--danger-text)", fontSize: "var(--text-xs)", fontWeight: 800, margin: "10px 0 0" }}>
                            <span style={{ flex: 1, height: 1, background: "var(--danger)", opacity: 0.5 }} />
                            {tr("Nové zprávy")}
                            <span style={{ flex: 1, height: 1, background: "var(--danger)", opacity: 0.5 }} />
                          </div>
                        )}
                        <ChatZprava
                          zprava={z}
                          moje={z.senderId === userId}
                          pokracovani={pokracovani}
                          jmeno={jmenoOdesilatele(z.senderId)}
                          avatarUrl={avatarOdesilatele(z.senderId)}
                          userId={userId}
                          jeSpravce={jeSpravce}
                          zminujeMe={zminujeMe(z, userId)}
                          upravuje={upravovanaVKanalu?.id === z.id}
                          onUpravit={(zp) => {
                            setUpravovana(zp);
                            setFokusPsani(true);
                          }}
                          onReagovat={(zp, e) => void chat.reagovat(zp, e).catch((err: Error) => showToast(err.message, "error"))}
                          onPripnout={(zp) => void chat.pripnout(zp.id, !zp.pinned).catch(() => showToast(tr("Připnutí se nepovedlo"), "error"))}
                          onSmazat={(zp) => void chat.smazat(zp.id).catch(() => showToast(tr("Smazání se nepovedlo"), "error"))}
                          onPrevzit={(m) => void prevzit(m)}
                          onZahodit={(zp) => zahodNeodeslanou(zp.id)}
                        />
                      </div>
                    );
                  })}
                </>
              )}
            </div>

            {!hledam && (
              <ChatPsani
                serviceId={serviceId}
                kanal={chat.aktivniKanal}
                clenove={chat.clenove.filter((c) => c.userId !== userId)}
                predvyplneni={predvyplneni}
                onPredvyplneniPouzito={predvyplneniPouzito}
                onOdeslat={(v) => {
                  chat.odeslat(v);
                  jsemDole.current = true;
                }}
                fokus={fokusPsani}
                uprava={upravovanaVKanalu}
                onUlozitUpravu={ulozitUpravu}
                onZrusitUpravu={() => setUpravovana(null)}
                onUpravitPosledni={() => {
                  const z = posledniVlastniUpravitelna(chat.zpravy, userId);
                  if (z) setUpravovana(z);
                }}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(
    <>
      {(!uzky || !otevreno) && !bublinaSkryta && bublina}
      {panel}
    </>,
    document.body
  );
}
