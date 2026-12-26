/**
 * Rozepsaná nová reklamace (koncept) – obdoba useNovaZakazkaKoncept:
 * stav okna, koncept v localStorage (vlastní klíč), zdrojová zakázka
 * (dotažení celé zakázky, předvyplnění), ověření povinných polí,
 * přijímací fotky (soubory i focení přes QR ke konceptu), zavření
 * (koncept zůstává), zahození (s dotazem) a založení reklamace.
 *
 * Logika bez Reactu je v src/lib/reklamacePrijem.ts.
 */
import { zeptejSe } from "../../../lib/potvrzeni";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase, supabaseUrl, supabaseAnonKey, supabaseFetch } from "../../../lib/supabaseClient";
import { showToast } from "../../../components/Toast";
import { normalizeError } from "../../../utils/errorNormalizer";
import { popisDoOdkazu } from "../../../lib/diagnosticPhotoWatermark";
import { getHandoffOptions } from "../../../lib/handoffOptions";
import {
  NOVA_REKLAMACE_KONCEPT_KEY,
  chybyReklamace,
  duvodBlokace,
  jeKonceptRozepsany,
  konceptNaReklamaci,
  nactiKoncept,
  odpojZdroj,
  konceptZPrijateZakazky,
  predvyplnZachovatPrijem,
  predvyplnZeZakazky,
  vychoziKoncept,
  type KonceptReklamace,
} from "../../../lib/reklamacePrijem";
import { useWarrantyClaims, type WarrantyClaimRow } from "./useWarrantyClaims";
import { objednavkaNaKonceptReklamace, odesliWebhookyHned, prevedObjednavkuNaReklamaci, type WebObjednavka } from "../../../lib/objednavky";
import type { PolozkaQrFoceni, TicketEx } from "../typy";
import { tr, trN } from "../../../i18n/preklad";

function vychoziPrevzeti(): string {
  const moznosti = getHandoffOptions().receiveMethods;
  // bez-prekladu: hodnota uložená u reklamace
  return moznosti.includes("Osobně") ? "Osobně" : "";
}

/** Koncept odložený při přepnutí servisu. Maže se při odhlášení (předpona klíče). */
const klicServisu = (serviceId: string) => `${NOVA_REKLAMACE_KONCEPT_KEY}__${serviceId}`;

function nactiUlozeny(klic: string = NOVA_REKLAMACE_KONCEPT_KEY): KonceptReklamace {
  try {
    const raw = localStorage.getItem(klic);
    if (raw) return nactiKoncept(JSON.parse(raw), vychoziPrevzeti()) ?? vychoziKoncept(vychoziPrevzeti());
  } catch {
    // poškozený koncept – začne se znovu
  }
  return vychoziKoncept(vychoziPrevzeti());
}

function ulozKoncept(k: KonceptReklamace | null, klic: string = NOVA_REKLAMACE_KONCEPT_KEY) {
  try {
    if (!k) localStorage.removeItem(klic);
    else localStorage.setItem(klic, JSON.stringify(k));
  } catch {
    // Plné úložiště (fotky jako data URL) – koncept zůstane aspoň v paměti.
  }
}

type Vstup = {
  activeServiceId: string | null;
  serviceName: string | null;
  /** Nastavení → Průběh zakázky → Povinná pole a souhlasy: telefon zákazníka. */
  customerPhoneRequired: boolean;
  /** Výchozí stav nové reklamace (Přijato). */
  statusKey: string;
  existingClaimCodes: { code: string | null }[];
  /** Dotáhne celou zakázku (seznam nečte adresu, opravy, záruku…). */
  nactiPlnouZakazku: (ticketId: string) => Promise<TicketEx | null>;
  onCreated: (claim: WarrantyClaimRow) => void | Promise<void>;
  /** Přijatá zakázka, ze které vznikla reklamace, je přesunutá do smazaných. */
  onPrijataSmazana?: (ticketId: string) => void;
};

export function useNovaReklamaceKoncept({
  activeServiceId,
  serviceName,
  customerPhoneRequired,
  statusKey,
  existingClaimCodes,
  nactiPlnouZakazku,
  onCreated,
  onPrijataSmazana,
}: Vstup) {
  const { zalozReklamaci } = useWarrantyClaims(activeServiceId);
  const [otevreno, setOtevreno] = useState(false);
  const [koncept, setKoncept] = useState<KonceptReklamace>(() => nactiUlozeny());
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [nacitamZdroj, setNacitamZdroj] = useState(false);
  const [vytvarim, setVytvarim] = useState(false);
  /** Navržené původní zakázky k reklamaci z objednávky (podle SN a telefonu). */
  const [navrhy, setNavrhy] = useState<TicketEx[]>([]);

  // Focení přes QR ke konceptu (stejné edge funkce jako u příjmu zakázky).
  const qrTokenRef = useRef<string | null>(null);
  const [qrFotky, setQrFotky] = useState<string[]>([]);
  const [qrPocet, setQrPocet] = useState(0);
  const [qrPolozky, setQrPolozky] = useState<PolozkaQrFoceni[] | null>(null);
  const [qrNacitam, setQrNacitam] = useState(false);

  const rozepsany = useMemo(() => jeKonceptRozepsany(koncept) || qrFotky.length > 0, [koncept, qrFotky.length]);

  useEffect(() => {
    ulozKoncept(jeKonceptRozepsany(koncept) ? koncept : null);
  }, [koncept]);

  const chyby = useMemo(() => chybyReklamace(koncept, { telefonPovinny: customerPhoneRequired }), [koncept, customerPhoneRequired]);
  const lzeVytvorit = Object.keys(chyby).length === 0;
  const duvod = useMemo(() => duvodBlokace(chyby), [chyby]);
  const ukazChybu = (pole: string) => submitAttempted && !!chyby[pole];

  /** Fotky z telefonu patří k nahrazovanému konceptu – k jiné reklamaci se nesmí připojit. */
  const zahodFoceni = useCallback(() => {
    qrTokenRef.current = null;
    setQrFotky([]);
    setQrPocet(0);
  }, []);

  /**
   * Výběr zdrojové zakázky: dotáhne celou a předvyplní koncept. S `odZnova`
   * se začne z prázdného konceptu (nahrazuje se rozepsaná reklamace).
   */
  const vyberZdroj = useCallback(async (t: TicketEx, odZnova = false) => {
    setNacitamZdroj(true);
    if (odZnova) {
      zahodFoceni();
      setKoncept(vychoziKoncept(vychoziPrevzeti()));
    }
    try {
      const plna = (await nactiPlnouZakazku(t.id)) ?? t;
      setKoncept((k) => (k.prijata ? predvyplnZachovatPrijem(k, plna) : predvyplnZeZakazky(k, plna)));
    } finally {
      setNacitamZdroj(false);
    }
  }, [nactiPlnouZakazku, zahodFoceni]);

  /**
   * Otevře okno. Se zakázkou (nabídka „…“ v detailu) ji rovnou předvyplní;
   * rozepsanou reklamaci (k jiné zakázce nebo bez zakázky) nepřepíše bez dotazu.
   */
  const otevri = useCallback(async (zakazka?: TicketEx | null) => {
    setSubmitAttempted(false);
    setOtevreno(true);
    if (!zakazka || koncept.zdroj?.ticketId === zakazka.id) return;
    if (rozepsany) {
      const co = koncept.zdroj?.kod ? tr("reklamaci k zakázce {kod}", { kod: koncept.zdroj.kod }) : tr("reklamaci");
      if (!await zeptejSe(tr("Máte rozepsanou {co}. Nahradit ji reklamací k zakázce {code}?", { co, code: zakazka.code ?? "" }))) return;
      void vyberZdroj(zakazka, true);
      return;
    }
    void vyberZdroj(zakazka);
  }, [koncept, rozepsany, vyberZdroj]);

  /**
   * Otevře okno z objednávky z webu (Příchozí objednávky → Reklamace):
   * koncept z objednávky, `jista` původní zakázka se rovnou vybere, ostatní
   * kandidáti se nabídnou nahoře ve výběru. Pobočka zůstává ta objednávky
   * (kam zařízení přijelo), i když je původní zakázka z jiné.
   */
  const otevriZObjednavky = useCallback(async (o: WebObjednavka, n: { kandidati: TicketEx[]; jista: TicketEx | null }, branchIdDefault: string | null) => {
    setSubmitAttempted(false);
    setOtevreno(true);
    setNavrhy(n.kandidati);
    if (koncept.objednavka?.id === o.id) return;
    if (rozepsany) {
      const co = koncept.objednavka ? tr("reklamaci z objednávky {cislo}", { cislo: koncept.objednavka.cislo }) : koncept.zdroj?.kod ? tr("reklamaci k zakázce {kod}", { kod: koncept.zdroj.kod }) : tr("reklamaci");
      if (!await zeptejSe(tr("Máte rozepsanou {co}. Nahradit ji reklamací z objednávky {externi_cislo}?", { co, externi_cislo: o.externi_cislo }))) return;
    }
    const zObjednavky = objednavkaNaKonceptReklamace(o, vychoziKoncept(vychoziPrevzeti()), branchIdDefault);
    zahodFoceni();
    setKoncept(zObjednavky);
    if (n.jista) {
      void vyberZdroj(n.jista).then(() => setKoncept((k) => ({ ...k, branchId: zObjednavky.branchId ?? k.branchId })));
    }
  }, [koncept, rozepsany, vyberZdroj, zahodFoceni]);

  /**
   * Otevře okno z přijaté zakázky (zařízení přijelo jako nová zakázka, ale
   * jde o reklamaci dřívější opravy): údaje z příjmu, nahoře navržené
   * původní zakázky (SN, telefon), `jista` se rovnou vybere.
   */
  const otevriZPrijate = useCallback(async (t: TicketEx, n: { kandidati: TicketEx[]; jista: TicketEx | null }) => {
    setSubmitAttempted(false);
    setOtevreno(true);
    setNavrhy(n.kandidati);
    if (koncept.prijata?.ticketId === t.id) return;
    if (rozepsany) {
      const co = koncept.prijata?.kod ? tr("reklamaci ze zakázky {kod}", { kod: koncept.prijata.kod }) : koncept.zdroj?.kod ? tr("reklamaci k zakázce {kod}", { kod: koncept.zdroj.kod }) : tr("reklamaci");
      if (!await zeptejSe(tr("Máte rozepsanou {co}. Nahradit ji reklamací ze zakázky {code}?", { co, code: t.code ?? "" }))) return;
    }
    zahodFoceni();
    setNacitamZdroj(true);
    try {
      const plna = (await nactiPlnouZakazku(t.id)) ?? t;
      setKoncept(konceptZPrijateZakazky(vychoziKoncept(vychoziPrevzeti()), plna));
    } finally {
      setNacitamZdroj(false);
    }
    if (n.jista) void vyberZdroj(n.jista);
  }, [koncept, rozepsany, nactiPlnouZakazku, vyberZdroj, zahodFoceni]);

  /** Zavře okno; rozepsané údaje zůstávají v konceptu. */
  const zavri = useCallback(() => setOtevreno(false), []);

  const vycisti = useCallback(() => {
    zahodFoceni();
    setKoncept(vychoziKoncept(vychoziPrevzeti()));
    ulozKoncept(null);
    setSubmitAttempted(false);
  }, [zahodFoceni]);

  // Přepnutí servisu: rozepsaná reklamace (zákazník, původní zakázka) zůstane
  // u svého servisu a vrátí se ta, kterou má rozepsanou ten nový.
  const servisKonceptuRef = useRef<string | null>(null);
  const konceptRef = useRef(koncept);
  useEffect(() => {
    konceptRef.current = koncept;
  }, [koncept]);
  useEffect(() => {
    const drivejsi = servisKonceptuRef.current;
    if (!activeServiceId || drivejsi === activeServiceId) return;
    servisKonceptuRef.current = activeServiceId;
    if (!drivejsi) {
      // Stránka se právě připojila – vrátit, co se u servisu odložilo.
      if (!jeKonceptRozepsany(konceptRef.current)) {
        const odlozeny = nactiUlozeny(klicServisu(activeServiceId));
        ulozKoncept(null, klicServisu(activeServiceId));
        if (jeKonceptRozepsany(odlozeny)) setKoncept(odlozeny);
      }
      return;
    }
    ulozKoncept(jeKonceptRozepsany(konceptRef.current) ? konceptRef.current : null, klicServisu(drivejsi));
    const vraceny = nactiUlozeny(klicServisu(activeServiceId));
    ulozKoncept(null, klicServisu(activeServiceId));
    vycisti();
    setNavrhy([]);
    setOtevreno(false);
    setKoncept(vraceny);
  }, [activeServiceId, vycisti]);

  /** Zrušit: zahodí koncept – rozepsaný jen po potvrzení. */
  const zahod = useCallback(async () => {
    if (rozepsany && !await zeptejSe(tr("Zahodit rozepsanou reklamaci? Vyplněné údaje i přijímací fotky se ztratí."))) return;
    vycisti();
    setOtevreno(false);
  }, [rozepsany, vycisti]);

  /** Zahodí koncept bez dotazu (např. místo reklamace se zakládá placená oprava). */
  const zrusitBezDotazu = useCallback(() => {
    vycisti();
    setOtevreno(false);
  }, [vycisti]);

  const zrusZdroj = useCallback(() => setKoncept((k) => odpojZdroj(k)), []);
  const bezZakazky = useCallback(() => setKoncept((k) => ({ ...odpojZdroj(k), bezZakazky: true })), []);
  const zpetNaVyber = useCallback(() => setKoncept((k) => ({ ...odpojZdroj(k), bezZakazky: false })), []);

  const vytvorit = useCallback(async () => {
    setSubmitAttempted(true);
    if (!lzeVytvorit || vytvarim) return;
    setVytvarim(true);
    try {
      const claim = await zalozReklamaci({
        payload: konceptNaReklamaci(koncept),
        statusKey,
        existingClaims: existingClaimCodes,
        fotkyDataUrl: koncept.fotky,
        fotkyHotove: [...(koncept.prijata?.fotky ?? []), ...qrFotky],
        serviceName,
      });
      if (!claim) return; // chyba: formulář zůstává vyplněný
      // Reklamace z objednávky z webu: objednávka se vyřídí a web dostane
      // oznámení (kód reklamace jako „kód v Jobi“). Selhání převodu reklamaci
      // nevrací – objednávka jen zůstane v příchozích.
      const objednavka = koncept.objednavka;
      if (objednavka && activeServiceId) {
        const sid = activeServiceId;
        prevedObjednavkuNaReklamaci(objednavka.id, claim.id)
          .then((zmeneno) => {
            if (!zmeneno) showToast(tr("Objednávku {cislo} mezitím někdo vyřídil; reklamace je založená.", { cislo: objednavka.cislo }), "info");
            window.dispatchEvent(new CustomEvent("jobsheet:objednavky-zmena"));
            if (zmeneno) void odesliWebhookyHned(sid);
          })
          .catch((e) => showToast(tr("Reklamace je založená, ale objednávku {cislo} se nepodařilo označit jako vyřízenou: {e}", { cislo: objednavka.cislo, e: normalizeError(e) }), "error"));
      }
      // Reklamace z přijaté zakázky: zakázka byla jen omylem založený příjem –
      // do smazaných (jde obnovit), ať zařízení není v systému dvakrát.
      const prijata = koncept.prijata;
      if (prijata?.smazat && supabase) {
        const { error } = await (supabase as any).rpc("soft_delete_ticket", { p_ticket_id: prijata.ticketId });
        if (error) showToast(tr("Reklamace je založená, ale zakázku {kod} se nepodařilo přesunout do smazaných: {error}", { kod: prijata.kod ?? "", error: normalizeError(error) }), "error");
        else {
          showToast(tr("Zakázka {kod} je přesunutá do smazaných – zařízení teď vede reklamace {code}.", { kod: prijata.kod ?? "", code: claim.code ?? "" }), "success");
          onPrijataSmazana?.(prijata.ticketId);
        }
      }
      setNavrhy([]);
      vycisti();
      setOtevreno(false);
      await onCreated(claim);
    } finally {
      setVytvarim(false);
    }
  }, [lzeVytvorit, vytvarim, zalozReklamaci, koncept, statusKey, existingClaimCodes, qrFotky, serviceName, vycisti, onCreated, onPrijataSmazana, activeServiceId]);

  // ⌘/Ctrl+Enter = Vytvořit reklamaci (jako u nové zakázky).
  const vytvoritRef = useRef(vytvorit);
  vytvoritRef.current = vytvorit;
  useEffect(() => {
    if (!otevreno) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
      e.preventDefault();
      void vytvoritRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [otevreno]);

  /** Přidá fotky ze souborů (data URL; nahrají se po založení). */
  const pridejSoubory = useCallback(async (files: File[]) => {
    if (!files.length) return;
    const precti = (f: File) =>
      new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result as string);
        r.onerror = () => reject(new Error(tr("Načtení selhalo")));
        r.readAsDataURL(f);
      });
    try {
      const urls = await Promise.all(files.map(precti));
      setKoncept((k) => ({ ...k, fotky: [...k.fotky, ...urls] }));
    } catch {
      showToast(tr("Nepodařilo se načíst vybrané soubory."), "error");
    }
  }, []);

  const odeberFotku = useCallback((idx: number) => {
    setKoncept((k) => ({ ...k, fotky: k.fotky.filter((_, i) => i !== idx) }));
  }, []);

  /** Fotky z telefonu ke konceptu (capture-list-draft). */
  const nactiQrFotky = useCallback(async (oznamit: boolean) => {
    const token = qrTokenRef.current;
    if (!token || !supabase || !supabaseUrl || !supabaseAnonKey) return;
    try {
      const authToken = (await supabase.auth.getSession()).data?.session?.access_token;
      if (!authToken) return;
      const res = await supabaseFetch(`${supabaseUrl}/functions/v1/capture-list-draft`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}`, apikey: supabaseAnonKey },
        body: JSON.stringify({ token }),
      });
      const raw = await res.text();
      const data: { urls?: string[]; error?: string } = raw ? JSON.parse(raw) : {};
      if (!res.ok) throw new Error(data.error || res.statusText);
      if (Array.isArray(data.urls)) {
        const urls = data.urls;
        setQrPocet(urls.length);
        setQrFotky((prev) => {
          const pridano = Math.max(0, urls.length - prev.length);
          if (oznamit && pridano > 0) showToast(trN(pridano, "Načteno {n} fotka z mobilu", "Načteno {n} fotky z mobilu", "Načteno {n} fotek z mobilu"), "success");
          return urls;
        });
      }
    } catch (err) {
      console.warn("[reklamace] načtení fotek z mobilu selhalo", err);
    }
  }, []);

  const vyfotitZTelefonu = useCallback(async () => {
    if (!supabase || !supabaseUrl || !supabaseAnonKey || !activeServiceId) {
      showToast(tr("Chybí připojení nebo aktivní služba."), "error");
      return;
    }
    setQrNacitam(true);
    try {
      const { data: refreshData, error: refreshErr } = await supabase.auth.refreshSession();
      if (refreshErr) throw new Error(tr("Session vypršela."));
      const authToken = refreshData?.session?.access_token ?? (await supabase.auth.getSession()).data?.session?.access_token;
      if (!authToken) throw new Error(tr("Nejste přihlášeni."));
      const res = await supabaseFetch(`${supabaseUrl}/functions/v1/capture-create-token`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}`, apikey: supabaseAnonKey },
        // Dřívější odkaz konceptu se jen prodlouží – platí 15 minut a fotky z něj musí zůstat.
        body: JSON.stringify({ draft: true, serviceId: activeServiceId, isBefore: true, token: qrTokenRef.current ?? undefined }),
      });
      const raw = await res.text();
      const data: { url?: string; token?: string; error?: string } = raw ? JSON.parse(raw) : {};
      if (!res.ok) throw new Error(data.error || res.statusText);
      if (data.token && data.token !== qrTokenRef.current) {
        qrTokenRef.current = data.token;
        setQrFotky([]);
        setQrPocet(0);
      }
      if (data.url) {
        setQrPolozky([{ deviceLabel: tr("Přijímací fotky reklamace"), url: popisDoOdkazu(data.url, { servis: serviceName }) }]);
      }
    } catch (err) {
      showToast(normalizeError(err) || tr("Nepodařilo se vytvořit QR pro focení."), "error");
    } finally {
      setQrNacitam(false);
    }
  }, [activeServiceId, serviceName]);

  const zavriQr = useCallback(() => {
    setQrPolozky(null);
    void nactiQrFotky(true);
  }, [nactiQrFotky]);

  useEffect(() => {
    if (!qrPolozky || !qrTokenRef.current) return;
    void nactiQrFotky(false);
    const t = setInterval(() => void nactiQrFotky(false), 3000);
    return () => clearInterval(t);
  }, [qrPolozky, nactiQrFotky]);

  return {
    otevreno,
    otevri,
    otevriZObjednavky,
    otevriZPrijate,
    navrhy,
    zavri,
    zahod,
    zrusitBezDotazu,
    koncept,
    setKoncept,
    rozepsany,
    nacitamZdroj,
    vyberZdroj,
    zrusZdroj,
    bezZakazky,
    zpetNaVyber,
    chyby,
    lzeVytvorit,
    duvod,
    ukazChybu,
    submitAttempted,
    vytvorit,
    vytvarim,
    pridejSoubory,
    odeberFotku,
    qrFotky,
    qrPocet,
    qrPolozky,
    qrNacitam,
    qrTokenRef,
    vyfotitZTelefonu,
    zavriQr,
  };
}
