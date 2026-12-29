import { zeptejSe } from "../../lib/potvrzeni";
import { srozumitelnaChyba } from "../../lib/srozumitelnaChyba";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { Card } from "../../lib/settingsUi";
import { showToast } from "../../components/Toast";
import { formatCurrency } from "../../lib/invoiceMath";
import { ibanZCislaUctu } from "../../lib/banka";
import { nazevMesice, posunKlicMesice } from "../../lib/odmeny";
import { obdobiZData } from "../../lib/platbyServisu";
import {
  TARIFY, cenaTarifu, nazevTarifu, odeslatFakturu, fakturaPokryva, obdobiFaktury, stahnoutFakturuPdf, stavFaktury, POPIS_STAVU_FAKTURY,
  POPIS_DRUHU_FAKTURY, POPIS_REZIMU_SERVISU, fakturaceAutomatNasazena, nastavitRezimServisu, novyKlic, prijmoutPlatbu, vystavitDalsiPredplatne, vystavitDobropis,
  type FakturaJobi, type RezimServisu, type StavZobrazeni, type TarifKod,
} from "../../lib/fakturyJobi";
import { textChyby } from "../../utils/errorNormalizer";
import { DOPLNKY, MAX_POBOCEK_NAVIC, MAX_SMS_BALICKU, doplnekKDokoupeni, doplnekVCene, normalizujDoplnky, type DoplnekKod } from "../../lib/cenik";

/**
 * Owner → Faktury za Jobi: tarif a měsíční cena servisů, vystavení faktury
 * (jednotlivě i všem), odeslání e-mailem s PDF a QR platbou, stav faktury
 * a historie. Jen root owner (RLS + kontrola v databázových funkcích).
 *
 * Sdílí platby_nastaveni a platby s panelem Platby servisů: „zaplaceno“
 * u faktury zapíše platbu za měsíc tam.
 *
 * Automatická fakturace (jobi-interni:docs/FAKTURACE_AUTOMAT.md): období běží od začátku
 * placeného předplatného, ne po kalendářních měsících. „Vystavit další
 * období“ založí fakturu stejně jako automat (jen dřív). Platba se potvrzuje
 * skutečnou částkou a datem – přeplatek jde do kreditu, nedoplatek je
 * částečná úhrada. Přehled, export a hlavní vypínač jsou v panelu Finance.
 */

type Firma = { nazev?: string | null; ulice?: string | null; mesto?: string | null; psc?: string | null; ico?: string | null; dic?: string | null; email?: string | null };
type ServisFakturace = {
  serviceId: string;
  nazev: string;
  aktivniServis: boolean;
  maNastaveni: boolean;
  aktivni: boolean;
  tarif: TarifKod | null;
  cenaMesicne: number;
  rocne: boolean;
  cenaRocne: number;
  pobockyNavic: number;
  smsBalicky: number;
  /** Dokoupené doplňky (bez těch, které má tarif v ceně). */
  doplnky?: DoplnekKod[];
  /** Doplňky zdarma: nárok dávají, na faktuře se neúčtují. */
  doplnkyZdarma?: DoplnekKod[];
  /** Cena podle ceníku (bez ruční ceny). */
  cenaCenik?: number | null;
  /** standard | individualni | interni | testovaci */
  rezim?: RezimServisu;
  /** Automatická fakturace servisu (jen standard/individuální). */
  automat?: boolean;
  zaplacenoDo?: string | null;
  zrusenoK?: string | null;
  kredit?: number;
  /** Individuální výjimka z limitů 50 poboček / 20 SMS balíčků. */
  vyjimkaLimitu?: boolean;
  fakturacniEmail: string | null;
  zadostAt: string | null;
  firma: Firma;
  zkusebniDo: string | null;
};
type Dodavatel = {
  dodavatel_nazev: string; dodavatel_ulice: string; dodavatel_mesto: string; dodavatel_psc: string;
  dodavatel_ico: string; rejstrik: string; splatnost_dni: number; kopie_email: string | null; sleva_rocni_pct: number;
  tolerance_nezaplaceni_dni?: number;
};

const kc = (n: number) => formatCurrency(Number(n) || 0, "CZK");
const datum = (iso: string | null) => (iso ? new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString("cs-CZ") : "");

const BARVA: Record<StavZobrazeni, string> = {
  vystavena: "var(--text)",
  odeslana: "#2563eb",
  zaplacena: "#15803d",
  stornovana: "var(--muted)",
  po_splatnosti: "#b91c1c",
};

/** Co na faktuře bude chybět – ať se nevystaví faktura bez adresy nebo IČO. */
function chybiUdaje(s: ServisFakturace): string[] {
  const c: string[] = [];
  if (!s.firma.ulice || !s.firma.mesto) c.push("adresa");
  if (!s.firma.ico) c.push("IČO");
  if (!(s.fakturacniEmail || s.firma.email)) c.push("e-mail");
  return c;
}

export function FakturyJobiPanel() {
  const [obdobi, setObdobi] = useState(() => obdobiZData(new Date()));
  const [servisy, setServisy] = useState<ServisFakturace[] | null>(null);
  const [faktury, setFaktury] = useState<FakturaJobi[]>([]);
  const [chyba, setChyba] = useState<string | null>(null);
  const [vsechny, setVsechny] = useState(false);
  const [historie, setHistorie] = useState<string | null>(null);
  const [prace, setPrace] = useState<string | null>(null);
  const [dodavatel, setDodavatel] = useState<Dodavatel | null>(null);
  const [ucet, setUcet] = useState("");
  const [ucetUlozeny, setUcetUlozeny] = useState("");
  const [nastaveniOtevrene, setNastaveniOtevrene] = useState(false);
  const [cenaPole, setCenaPole] = useState<Record<string, string>>({});
  // Trvalý ruční přístup (zdroj rucne, bez konce): servis funguje bez ohledu na faktury.
  const [rucniPristup, setRucniPristup] = useState<Set<string>>(new Set());
  // Servisy s převodem ručních nároků na fakturaci, který jde vrátit.
  const [prevedene, setPrevedene] = useState<Set<string>>(new Set());

  // Databáze s migrací automatu? Bez ní (přechod: web dřív než migrace) panel jede postaru.
  const [automat, setAutomat] = useState(false);

  const nacti = useCallback(async () => {
    if (!supabase) return;
    setAutomat(await fakturaceAutomatNasazena());
    // deno-lint-ignore no-explicit-any
    const sb = supabase as any;
    const [s, f, d, u, r, p] = await Promise.all([
      sb.rpc("jobi_faktury_servisy"),
      sb.from("jobi_faktury").select("*").order("vystaveno", { ascending: false }).order("cislo", { ascending: false }),
      sb.from("jobi_fakturace").select("*").maybeSingle(),
      sb.from("platby_prijem").select("ucet").maybeSingle(),
      sb.from("service_entitlements").select("service_id").eq("module", "access").eq("zdroj", "rucne").eq("active", true).is("valid_until", null),
      sb.from("naroky_prevody").select("service_id").is("vraceno_at", null),
    ]);
    // Bez migrace (starší DB) dotazy selžou – panel funguje dál bez upozornění.
    setRucniPristup(new Set(r.error ? [] : (r.data ?? []).map((x: { service_id: string }) => x.service_id)));
    setPrevedene(new Set(p.error ? [] : (p.data ?? []).map((x: { service_id: string }) => x.service_id)));
    if (s.error) { setChyba(srozumitelnaChyba(s.error.message)); return; }
    if (f.error) { setChyba(srozumitelnaChyba(f.error.message)); return; }
    setChyba(null);
    setServisy(Array.isArray(s.data) ? s.data : []);
    setFaktury((f.data ?? []).map((x: FakturaJobi) => ({ ...x, castka: Number(x.castka), mesicu: Number(x.mesicu) || 1 })));
    if (d.data) setDodavatel(d.data as Dodavatel);
    const uc = (u.data as { ucet?: string } | null)?.ucet ?? "";
    setUcet(uc);
    setUcetUlozeny(uc);
    setCenaPole({});
  }, []);

  useEffect(() => { void nacti(); }, [nacti]);

  const fakturyServisu = useMemo(() => {
    const m = new Map<string, FakturaJobi[]>();
    for (const f of faktury) {
      if (!f.service_id) continue;
      const arr = m.get(f.service_id) ?? [];
      arr.push(f);
      m.set(f.service_id, arr);
    }
    return m;
  }, [faktury]);

  const zaObdobi = useCallback((serviceId: string) =>
    (fakturyServisu.get(serviceId) ?? []).find((f) => f.stav !== "stornovana" && fakturaPokryva(f, obdobi)) ?? null,
  [fakturyServisu, obdobi]);

  const zobrazene = useMemo(() => (servisy ?? []).filter((s) => vsechny || (s.aktivni && s.aktivniServis) || s.zadostAt || zaObdobi(s.serviceId)), [servisy, vsechny, zaObdobi]);
  const kOdeslani = useMemo(() => faktury.filter((f) => f.obdobi === obdobi && f.stav === "vystavena"), [faktury, obdobi]);
  const dnes = new Date();
  const poSplatnosti = useMemo(() => faktury.filter((f) => stavFaktury(f, dnes) === "po_splatnosti"), [faktury]); // eslint-disable-line react-hooks/exhaustive-deps
  const zadosti = (servisy ?? []).filter((s) => s.zadostAt);
  // Roční plátce se počítá jednou dvanáctinou roční ceny – ať dlaždice ukazuje skutečný měsíční příjem.
  const mesicneCelkem = (servisy ?? []).filter((s) => s.aktivni && s.aktivniServis).reduce((a, s) => a + (s.rocne ? (Number(s.cenaRocne) || 0) / 12 : Number(s.cenaMesicne) || 0), 0);
  const zaplacenoZaObdobi = faktury.filter((f) => f.obdobi === obdobi && f.stav === "zaplacena").reduce((a, f) => a + f.castka, 0);
  const bezUctu = !ucetUlozeny.trim();

  const ulozServis = useCallback(async (s: ServisFakturace, zmena: Partial<{ tarif: TarifKod | null; pobocky_navic: number; sms_balicky: number; doplnky: DoplnekKod[]; doplnky_zdarma: DoplnekKod[]; vyjimka_limitu: boolean; prepocitat: boolean; cena_mesicne: number; fakturacni_email: string | null; aktivni: boolean; rocne: boolean }>) => {
    if (!supabase) return;
    const tarif = zmena.tarif !== undefined ? zmena.tarif : s.tarif;
    const pob = zmena.pobocky_navic ?? s.pobockyNavic;
    const sms = zmena.sms_balicky ?? s.smsBalicky;
    // Doplňky, které nový tarif má v ceně, se vyřadí (databáze to hlídá taky) –
    // změna tarifu tak nikdy neúčtuje doplněk dvakrát a nic nemaže.
    const doplnky = normalizujDoplnky(tarif, zmena.doplnky ?? s.doplnky ?? []);
    const zdarma = (zmena.doplnky_zdarma ?? s.doplnkyZdarma ?? []).filter((d) => doplnky.includes(d));
    // Změna skladby přepočítá cenu podle ceníku jen servisu, který dosud platil
    // přesně ceník. Individuální cenu (sleva, dohoda, servis bez tarifu) změní
    // až výslovné „Přepočítat podle ceníku“ – stejně jako jobi_predplatne_pozadat.
    const zmenaSkladby = zmena.tarif !== undefined || zmena.pobocky_navic !== undefined || zmena.sms_balicky !== undefined || zmena.doplnky !== undefined || zmena.doplnky_zdarma !== undefined;
    const individualni = s.maNastaveni && (!s.tarif || (s.cenaCenik != null && Number(s.cenaMesicne) !== s.cenaCenik));
    const prepocet = !!tarif && (zmena.prepocitat === true || (zmenaSkladby && !individualni));
    const vyjimka = zmena.vyjimka_limitu ?? s.vyjimkaLimitu ?? false;
    if (!vyjimka && (pob > MAX_POBOCEK_NAVIC || sms > MAX_SMS_BALICKU)) {
      showToast(`Nad ${MAX_POBOCEK_NAVIC} poboček nebo ${MAX_SMS_BALICKU} balíčků SMS jen s výjimkou z limitů.`, "error");
      return;
    }
    const radek = {
      service_id: s.serviceId,
      tarif,
      pobocky_navic: pob,
      sms_balicky: sms,
      doplnky,
      doplnky_zdarma: zdarma,
      vyjimka_limitu: vyjimka,
      cena_mesicne: zmena.cena_mesicne ?? (prepocet ? cenaTarifu(tarif, pob, sms, doplnky, zdarma) : s.cenaMesicne),
      fakturacni_email: zmena.fakturacni_email !== undefined ? zmena.fakturacni_email : s.fakturacniEmail,
      aktivni: zmena.aktivni ?? (s.maNastaveni ? s.aktivni : true),
      rocne: zmena.rocne ?? s.rocne,
      updated_at: new Date().toISOString(),
    };
    // deno-lint-ignore no-explicit-any
    const { error } = await (supabase as any).from("platby_nastaveni").upsert(radek, { onConflict: "service_id" });
    if (error) { showToast(`Uložení selhalo: ${error.message}`, "error"); return; }
    void nacti();
  }, [nacti]);

  /** Další období předplatného (navazuje na poslední zaplacené, ne na kalendářní měsíc). */
  const vystav = useCallback(async (s: ServisFakturace) => {
    const chybi = chybiUdaje(s);
    if (chybi.length > 0 && !await zeptejSe(`${s.nazev}: chybí ${chybi.join(", ")}. Vystavit fakturu i tak?`)) return;
    if (automat && !await zeptejSe(`${s.nazev}: vystavit fakturu za další období předplatného? Vystavený doklad už nejde změnit, jen stornovat nebo opravit dobropisem.`)) return;
    setPrace(`vystav:${s.serviceId}`);
    try {
      let f: FakturaJobi;
      if (automat) {
        f = await vystavitDalsiPredplatne(s.serviceId);
      } else {
        // Stará databáze: faktura za vybraný kalendářní měsíc jako dosud.
        // deno-lint-ignore no-explicit-any
        const { data, error } = await (supabase as any).rpc("jobi_faktura_vystav", { p_service_id: s.serviceId, p_obdobi: obdobi });
        if (error) throw new Error(error.message);
        f = data as FakturaJobi;
      }
      showToast(`Faktura ${f.cislo} vystavena.`, "success");
      void nacti();
    } catch (e) {
      showToast(textChyby(e), "error");
    } finally {
      setPrace(null);
    }
  }, [automat, obdobi, nacti]);

  const zbyva = (f: FakturaJobi) => Math.max(0, Math.round((Number(f.castka) - Number(f.uhrazeno ?? 0)) * 100) / 100);

  /** Potvrzení platby: skutečná částka a datum. Klíč chrání proti dvojímu zápisu. */
  const zaplaceno = useCallback(async (f: FakturaJobi) => {
    const castkaText = window.prompt(`Faktura ${f.cislo}: přijatá částka v Kč (zbývá ${kc(zbyva(f))}). Přeplatek se uloží jako kredit, nižší částka je částečná úhrada.`, String(zbyva(f)));
    if (castkaText == null) return;
    const castka = Number(castkaText.replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(castka) || castka <= 0) { showToast("Neplatná částka.", "error"); return; }
    const d = new Date();
    const dnesIso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const datumText = window.prompt("Datum připsání na účet (RRRR-MM-DD):", dnesIso);
    if (datumText == null) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datumText.trim())) { showToast("Datum ve tvaru RRRR-MM-DD.", "error"); return; }
    setPrace(`platba:${f.id}`);
    try {
      const r = await prijmoutPlatbu({ castka, prijato: datumText.trim(), fakturaId: f.id, vs: f.vs, klic: novyKlic() });
      const kred = Number(r.kredit ?? 0);
      const zb = Number(r.zbyva ?? 0);
      showToast(zb > 0 ? `Částečná úhrada – zbývá ${kc(zb)}.` : kred > 0 ? `Zaplaceno, přeplatek ${kc(kred)} je v kreditu.` : `Faktura ${f.cislo} zaplacena.`, zb > 0 ? "info" : "success");
      void nacti();
    } catch (e) {
      showToast(textChyby(e), "error");
    } finally {
      setPrace(null);
    }
  }, [nacti]);

  /** Opravný doklad (dobropis): vystavená faktura se nemění, rozdíl jde do kreditu. */
  const dobropis = useCallback(async (f: FakturaJobi) => {
    const castkaText = window.prompt(`Opravný doklad k faktuře ${f.cislo} (${kc(f.castka)}): částka k vrácení / započtení v Kč`);
    if (castkaText == null) return;
    const castka = Number(castkaText.replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(castka) || castka <= 0) { showToast("Neplatná částka.", "error"); return; }
    const duvod = window.prompt("Důvod opravy (bude na dokladu):")?.trim();
    if (!duvod) return;
    setPrace(`dobropis:${f.id}`);
    try {
      await vystavitDobropis(f.id, castka, duvod);
      showToast("Opravný doklad vystaven, částka je v kreditu servisu.", "success");
      void nacti();
    } catch (e) {
      showToast(textChyby(e), "error");
    } finally {
      setPrace(null);
    }
  }, [nacti]);

  const nastavRezim = useCallback(async (s: ServisFakturace, rezim: RezimServisu, automat: boolean) => {
    if (automat && rezim !== "standard" && rezim !== "individualni") automat = false;
    if (automat && !await zeptejSe(`${s.nazev}: zapnout automatickou fakturaci? Faktury a upomínky pak půjdou bez schvalování (až bude hlavní vypínač v ostrém režimu).`)) return;
    try {
      await nastavitRezimServisu(s.serviceId, rezim, automat);
      void nacti();
    } catch (e) {
      showToast(textChyby(e), "error");
    }
  }, [nacti]);

  const odesli = useCallback(async (f: FakturaJobi, potvrdit = true) => {
    if (potvrdit && !await zeptejSe(`Poslat fakturu ${f.cislo} na ${f.email || "e-mail servisu"}?`)) return false;
    setPrace(`odeslat:${f.id}`);
    try {
      const kam = await odeslatFakturu(f.id);
      showToast(`Faktura ${f.cislo} odeslána na ${kam}.`, "success");
      return true;
    } catch (e) {
      showToast(`${f.cislo}: ${textChyby(e)}`, "error");
      return false;
    } finally {
      setPrace(null);
    }
  }, []);

  const odesliVse = useCallback(async () => {
    if (kOdeslani.length === 0) return;
    if (!await zeptejSe(`Poslat e-mailem ${kOdeslani.length} faktur (${kOdeslani.map((f) => `${f.cislo} → ${f.email || "?"}`).join(", ")})?`)) return;
    let ok = 0;
    for (const f of kOdeslani) {
      // Postupně – PDF na Cloudflare zvládne jeden požadavek za ~10 s.
      if (await odesli(f, false)) ok++;
    }
    showToast(`Odesláno ${ok} z ${kOdeslani.length} faktur.`, ok === kOdeslani.length ? "success" : "error");
    void nacti();
  }, [kOdeslani, odesli, nacti]);

  const nastavStav = useCallback(async (f: FakturaJobi, stav: "zaplacena" | "nezaplacena" | "stornovana") => {
    if (!supabase) return;
    if (stav === "stornovana" && !await zeptejSe(`Stornovat fakturu ${f.cislo}? Číslo zůstane v řadě, servis za období můžete vyfakturovat znovu.`)) return;
    if (stav === "nezaplacena" && !await zeptejSe(`Zrušit platby u faktury ${f.cislo}? Platby se označí jako zrušené (v auditu zůstanou) a přístup se přepočítá.`)) return;
    // deno-lint-ignore no-explicit-any
    const { error } = await (supabase as any).rpc("jobi_faktura_nastav_stav", { p_id: f.id, p_stav: stav, p_datum: null });
    if (error) { showToast(error.message, "error"); return; }
    void nacti();
  }, [nacti]);

  /**
   * Převod trvalého ručního přístupu na fakturaci: od teď přístup závisí na
   * zaplacení faktur (splatnost + tolerance). Ostatní individuální podmínky
   * (SMS, pobočky…) zůstávají ruční. Vratné tlačítkem „Vrátit ruční přístup“.
   */
  const prevestNaFakturaci = useCallback(async (s: ServisFakturace) => {
    if (!supabase) return;
    if (!await zeptejSe(
      `${s.nazev} má trvalý ruční přístup – funguje i bez zaplacení faktur.\n\n` +
      "Převést přístup na fakturaci? Od teď bude servis fungovat jen se zaplacenou fakturou (po splatnosti ještě po dobu tolerance). " +
      "Ostatní individuální podmínky zůstanou. Převod jde vrátit.",
    )) return;
    setPrace(`prevod:${s.serviceId}`);
    // deno-lint-ignore no-explicit-any
    const { data, error } = await (supabase as any).rpc("jobi_prevest_na_fakturaci", { p_service_id: s.serviceId, p_moduly: null });
    setPrace(null);
    if (error) { showToast(error.message, "error"); return; }
    const zustava = Array.isArray(data?.ponechanoRucne) && data.ponechanoRucne.length > 0 ? ` Ručně zůstává: ${data.ponechanoRucne.join(", ")}.` : "";
    showToast(`Přístup servisu ${s.nazev} se teď řídí fakturou ${data?.faktura ?? ""}.${zustava}`, "success");
    void nacti();
  }, [nacti]);

  const vratitRucni = useCallback(async (s: ServisFakturace) => {
    if (!supabase) return;
    if (!await zeptejSe(`Vrátit servisu ${s.nazev} původní ruční nároky (přístup bez ohledu na platby)?`)) return;
    setPrace(`prevod:${s.serviceId}`);
    // deno-lint-ignore no-explicit-any
    const { error } = await (supabase as any).rpc("jobi_vratit_rucni_naroky", { p_service_id: s.serviceId });
    setPrace(null);
    if (error) { showToast(error.message, "error"); return; }
    showToast(`Servisu ${s.nazev} se vrátily ruční nároky.`, "success");
    void nacti();
  }, [nacti]);

  const pdf = useCallback(async (f: FakturaJobi) => {
    setPrace(`pdf:${f.id}`);
    try { await stahnoutFakturuPdf(f); } catch (e) { showToast(textChyby(e), "error"); } finally { setPrace(null); }
  }, []);

  const ulozDodavatele = useCallback(async () => {
    if (!supabase || !dodavatel) return;
    const u = ucet.trim().replace(/\s+/g, "");
    if (u && !ibanZCislaUctu(u)) { showToast("Číslo účtu nejde převést na IBAN – zadejte ho jako 123456789/0100 nebo IBAN.", "error"); return; }
    // deno-lint-ignore no-explicit-any
    const sb = supabase as any;
    const { error } = await sb.from("jobi_fakturace").upsert({ id: true, ...dodavatel, kopie_email: dodavatel.kopie_email?.trim() || null, updated_at: new Date().toISOString() });
    if (error) { showToast(`Uložení selhalo: ${error.message}`, "error"); return; }
    if (u && u !== ucetUlozeny) {
      const r = await sb.from("platby_prijem").upsert({ id: true, ucet: u, updated_at: new Date().toISOString() });
      if (r.error) { showToast(`Účet se neuložil: ${r.error.message}`, "error"); return; }
    }
    showToast("Údaje pro faktury uloženy.", "success");
    void nacti();
  }, [dodavatel, ucet, ucetUlozeny, nacti]);

  const border = "1px solid var(--border)";
  const th: React.CSSProperties = { padding: "8px 10px", borderBottom: border, fontWeight: 600, whiteSpace: "nowrap", textAlign: "left", color: "var(--muted)", fontSize: 12 };
  const td: React.CSSProperties = { padding: "8px 10px", borderBottom: border, fontSize: 13, whiteSpace: "nowrap", verticalAlign: "top" };
  const pole: React.CSSProperties = { padding: "6px 8px", borderRadius: 8, border, background: "var(--panel)", color: "var(--text)", fontSize: 13, fontFamily: "inherit" };
  const tl: React.CSSProperties = { padding: "5px 9px", borderRadius: 8, border, background: "var(--panel)", color: "var(--text)", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" };
  const tlHlavni: React.CSSProperties = { ...tl, background: "var(--accent)", color: "var(--accent-fg, #fff)", borderColor: "transparent" };
  const dlazdice: React.CSSProperties = { flex: "1 1 160px", padding: 12, borderRadius: 12, border, background: "var(--panel)" };
  const tentoMesic = obdobiZData(new Date());

  const akceFaktury = (f: FakturaJobi) => (
    <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
      <button type="button" style={tl} disabled={prace === `pdf:${f.id}`} onClick={() => void pdf(f)}>{prace === `pdf:${f.id}` ? "…" : "PDF"}</button>
      {f.stav !== "stornovana" && f.stav !== "zaplacena" && (
        <button type="button" style={tl} disabled={prace === `odeslat:${f.id}`} onClick={() => void odesli(f).then((ok) => { if (ok) void nacti(); })}>
          {prace === `odeslat:${f.id}` ? "Posílám…" : f.odeslano_at ? "Poslat znovu" : "Odeslat"}
        </button>
      )}
      {f.stav !== "stornovana" && f.druh !== "opravna" && (f.stav === "zaplacena"
        ? <button type="button" style={tl} onClick={() => void nastavStav(f, "nezaplacena")} title="Zrušit zapsané platby">Nezaplaceno</button>
        : <button type="button" style={{ ...tl, color: "var(--success-text)" }} disabled={prace === `platba:${f.id}`} onClick={() => void (automat ? zaplaceno(f) : nastavStav(f, "zaplacena"))}>{automat ? "Přijata platba" : "Zaplaceno"}</button>)}
      {automat && f.stav !== "stornovana" && f.druh !== "opravna" && Number(f.uhrazeno ?? 0) > 0 && (
        <button type="button" style={{ ...tl, color: "var(--muted)" }} disabled={prace === `dobropis:${f.id}`} onClick={() => void dobropis(f)} title="Opravný doklad – původní faktura se nemění">Dobropis</button>
      )}
      {(f.stav === "vystavena" || f.stav === "odeslana") && Number(f.uhrazeno ?? 0) === 0 && (
        <button type="button" style={{ ...tl, color: "var(--muted)" }} onClick={() => void nastavStav(f, "stornovana")}>Storno</button>
      )}
    </span>
  );

  const stavChip = (f: FakturaJobi) => {
    const s = stavFaktury(f, dnes);
    return (
      <span style={{ color: BARVA[s], fontWeight: s === "po_splatnosti" || s === "zaplacena" ? 700 : 600 }}>
        {POPIS_STAVU_FAKTURY[s]}
        <span style={{ display: "block", fontSize: 11, fontWeight: 500, color: "var(--muted)" }}>
          {f.druh && f.druh !== "predplatne" ? `${POPIS_DRUHU_FAKTURY[f.druh]} · ` : ""}
          {s === "zaplacena" ? `zaplaceno ${datum(f.zaplaceno)}` : Number(f.uhrazeno ?? 0) > 0 ? `zbývá ${kc(zbyva(f))}` : f.odeslano_at ? `odesláno ${datum(f.odeslano_at)}` : `splatnost ${datum(f.splatnost)}`}
        </span>
      </span>
    );
  };

  return (
    <Card>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12, marginBottom: 14 }}>
        <div>
          <div style={{ fontWeight: 950, fontSize: 14, marginBottom: 4, color: "var(--text)" }}>Faktury za jobi</div>
          <div style={{ fontSize: 13, color: "var(--muted)", maxWidth: 640 }}>
            {automat
              ? "Předplatné servisů fakturou převodem s QR platbou. Období běží od začátku placeného předplatného (měsíčně, nebo ročně se slevou); faktura vzniká 14 dní předem a tarif zapne až úhrada. Přehledy a automat jsou v panelu Finance Jobi. Pouze root owner."
              : "Předplatné servisů fakturou převodem s QR platbou. Faktura se vystavuje předem – měsíční za daný měsíc, roční na 12 měsíců od něj se slevou – a prodlouží servisu tarif do konce posledního zaplaceného měsíce + splatnost. Pouze root owner."}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <button type="button" style={tl} onClick={() => setObdobi((o) => posunKlicMesice(o, -1))} aria-label="Předchozí měsíc">‹</button>
          <span style={{ fontWeight: 800, minWidth: 120, textAlign: "center" }}>{nazevMesice(obdobi)}</span>
          <button type="button" style={tl} onClick={() => setObdobi((o) => posunKlicMesice(o, 1))} disabled={obdobi > tentoMesic} aria-label="Další měsíc">›</button>
        </div>
      </div>

      {bezUctu && (
        <div style={{ padding: 12, borderRadius: 10, border: "1px solid rgba(217,119,6,0.35)", background: "rgba(217,119,6,0.08)", fontSize: 13, marginBottom: 12 }}>
          Chybí číslo účtu pro faktury – bez něj nejde fakturu vystavit. Doplňte ho v <b>Údajích na fakturách</b> níž.
        </div>
      )}
      {chyba && <div style={{ padding: 12, borderRadius: 10, border: "1px solid rgba(239,68,68,0.3)", background: "rgba(239,68,68,0.08)", fontSize: 13, marginBottom: 12 }}>{chyba}</div>}

      {servisy && (
        <>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
            <div style={dlazdice}>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>Měsíčně celkem</div>
              <div style={{ fontSize: 20, fontWeight: 900 }}>{kc(mesicneCelkem)}</div>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>{servisy.filter((s) => s.aktivni && s.aktivniServis).length} servisů s předplatným</div>
            </div>
            <div style={dlazdice}>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>Zaplaceno za {nazevMesice(obdobi).toLowerCase()}</div>
              <div style={{ fontSize: 20, fontWeight: 900 }}>{kc(zaplacenoZaObdobi)}</div>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>{faktury.filter((f) => f.obdobi === obdobi && f.stav !== "stornovana").length} faktur za měsíc</div>
            </div>
            <div style={{ ...dlazdice, borderColor: poSplatnosti.length > 0 ? "#b91c1c" : undefined }}>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>Po splatnosti</div>
              <div style={{ fontSize: 20, fontWeight: 900, color: poSplatnosti.length > 0 ? "var(--danger-text)" : "var(--text)" }}>{poSplatnosti.length}</div>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>{poSplatnosti.map((f) => `${f.cislo} ${f.odberatel?.nazev ?? ""}`).join(", ") || "nikdo nedluží"}</div>
            </div>
            {zadosti.length > 0 && (
              <div style={{ ...dlazdice, borderColor: "#2563eb" }}>
                <div style={{ fontSize: 12, color: "var(--muted)" }}>Žádosti o tarif</div>
                <div style={{ fontSize: 20, fontWeight: 900, color: "var(--accent-citelny, var(--accent))" }}>{zadosti.length}</div>
                <div style={{ fontSize: 12, color: "var(--muted)" }}>{zadosti.map((s) => `${s.nazev} (${nazevTarifu(s.tarif)})`).join(", ")}</div>
              </div>
            )}
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>
              Hromadné vystavení dělá automat (náhled dávky v panelu Finance). Ručně: „Vystavit další období“ u servisu.
            </span>
            <button type="button" style={tl} disabled={kOdeslani.length === 0 || prace !== null} onClick={() => void odesliVse()}>
              Odeslat nevyslané ({kOdeslani.length})
            </button>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, color: "var(--muted)", marginLeft: "auto", cursor: "pointer" }}>
              <input type="checkbox" checked={vsechny} onChange={(e) => setVsechny(e.target.checked)} />
              Ukázat všechny servisy
            </label>
          </div>

          <div style={{ overflowX: "auto", border, borderRadius: 12 }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>{["Servis", "Předplatné", "Tarif", "Navíc", "Kč / měsíc", "E-mail pro faktury", `Faktura – ${nazevMesice(obdobi).toLowerCase()}`, ""].map((h) => <th key={h} style={th}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {zobrazene.map((s) => {
                  const f = zaObdobi(s.serviceId);
                  const chybi = chybiUdaje(s);
                  const vse = fakturyServisu.get(s.serviceId) ?? [];
                  const otevrena = historie === s.serviceId;
                  return (
                    <Fragment key={s.serviceId}>
                      <tr style={{ opacity: s.aktivniServis ? 1 : 0.85 }}>
                        <td style={{ ...td, whiteSpace: "normal", minWidth: 170 }}>
                          <div style={{ fontWeight: 700 }}>{s.nazev}</div>
                          <div style={{ fontSize: 11, color: "var(--muted)" }}>
                            {s.firma.nazev && s.firma.nazev !== s.nazev ? `${s.firma.nazev} · ` : ""}{s.firma.ico ? `IČO ${s.firma.ico}` : ""}
                          </div>
                          {s.zadostAt && <div style={{ fontSize: 11, fontWeight: 700, color: "var(--accent-citelny, var(--accent))" }}>žádá o tarif {nazevTarifu(s.tarif)} ({datum(s.zadostAt)})</div>}
                          {chybi.length > 0 && <div style={{ fontSize: 11, color: "var(--warning-text)" }}>chybí: {chybi.join(", ")}</div>}
                          {automat && s.maNastaveni && (
                            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", fontSize: 11, marginTop: 4 }}>
                              <select value={s.rezim ?? "standard"} onChange={(e) => void nastavRezim(s, e.target.value as RezimServisu, !!s.automat)} style={{ ...pole, padding: "1px 4px", fontSize: 11 }} aria-label="Režim fakturace">
                                {(Object.keys(POPIS_REZIMU_SERVISU) as RezimServisu[]).map((r) => <option key={r} value={r}>{POPIS_REZIMU_SERVISU[r]}</option>)}
                              </select>
                              <label style={{ display: "flex", gap: 4, alignItems: "center", color: s.automat ? "var(--text)" : "var(--muted)" }} title="Faktury a upomínky bez schvalování (interní a testovací servisy nikdy)">
                                <input type="checkbox" checked={!!s.automat} disabled={s.rezim === "interni" || s.rezim === "testovaci"} onChange={(e) => void nastavRezim(s, s.rezim ?? "standard", e.target.checked)} />
                                automat
                              </label>
                            </div>
                          )}
                          {s.zaplacenoDo && <div style={{ fontSize: 11, color: "var(--muted)" }}>zaplaceno do {datum(s.zaplacenoDo)}{s.zrusenoK ? ` · zrušeno k ${datum(s.zrusenoK)}` : ""}</div>}
                          {Number(s.kredit ?? 0) > 0 && <div style={{ fontSize: 11, color: "var(--success-text)" }}>kredit {kc(Number(s.kredit))}</div>}
                          {!s.aktivni && s.zkusebniDo && <div style={{ fontSize: 11, color: "var(--muted)" }}>přístup do {datum(s.zkusebniDo)}</div>}
                          {rucniPristup.has(s.serviceId) && s.maNastaveni && s.aktivni && (
                            <div style={{ fontSize: 11, color: "var(--warning-text)", display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                              <span title="Ruční výjimka má přednost před fakturami – nezaplacení přístup neukončí.">trvalý ruční přístup – nezávisí na platbě</span>
                              <button type="button" disabled={prace === `prevod:${s.serviceId}`} onClick={() => void prevestNaFakturaci(s)} style={{ fontSize: 11, padding: "1px 6px", borderRadius: 6, border: "1px solid var(--border)", background: "var(--panel-2)", color: "var(--text)", cursor: "pointer" }}>
                                Převést na fakturaci
                              </button>
                            </div>
                          )}
                          {prevedene.has(s.serviceId) && (
                            <div style={{ fontSize: 11, color: "var(--muted)", display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                              <span>přístup převeden na fakturaci</span>
                              <button type="button" disabled={prace === `prevod:${s.serviceId}`} onClick={() => void vratitRucni(s)} style={{ fontSize: 11, padding: "1px 6px", borderRadius: 6, border: "1px solid var(--border)", background: "var(--panel-2)", color: "var(--text)", cursor: "pointer" }}>
                                Vrátit ruční přístup
                              </button>
                            </div>
                          )}
                        </td>
                        <td style={td}>
                          <input type="checkbox" checked={s.maNastaveni && s.aktivni} onChange={(e) => void ulozServis(s, { aktivni: e.target.checked })} aria-label={`Servis ${s.nazev} má předplatné`} />
                        </td>
                        <td style={td}>
                          <select value={s.tarif ?? ""} onChange={(e) => void ulozServis(s, { tarif: (e.target.value || null) as TarifKod | null })} style={pole} aria-label="Tarif">
                            <option value="">bez tarifu</option>
                            {TARIFY.map((t) => <option key={t.kod} value={t.kod}>{t.nazev}</option>)}
                          </select>
                        </td>
                        <td style={td}>
                          {s.tarif && s.tarif !== "starter" ? (
                            <div style={{ display: "grid", gap: 4, fontSize: 12 }}>
                              <label>pobočky <input type="number" min={0} value={s.pobockyNavic} onChange={(e) => void ulozServis(s, { pobocky_navic: Math.max(0, parseInt(e.target.value, 10) || 0) })} style={{ ...pole, width: 52, padding: "3px 6px" }} /></label>
                              <label>SMS ×100 <input type="number" min={0} value={s.smsBalicky} onChange={(e) => void ulozServis(s, { sms_balicky: Math.max(0, parseInt(e.target.value, 10) || 0) })} style={{ ...pole, width: 52, padding: "3px 6px" }} /></label>
                            </div>
                          ) : s.tarif === "starter" ? (
                            <label style={{ fontSize: 12 }}>SMS ×100 <input type="number" min={0} value={s.smsBalicky} onChange={(e) => void ulozServis(s, { sms_balicky: Math.max(0, parseInt(e.target.value, 10) || 0) })} style={{ ...pole, width: 52, padding: "3px 6px" }} /></label>
                          ) : <span style={{ color: "var(--muted)" }}>—</span>}
                          {s.tarif && (
                            <label style={{ display: "flex", gap: 4, alignItems: "center", fontSize: 11, marginTop: 4, color: s.vyjimkaLimitu ? "var(--warning-text)" : "var(--muted)" }} title={`Povolí víc než ${MAX_POBOCEK_NAVIC} dalších poboček nebo ${MAX_SMS_BALICKU} balíčků SMS`}>
                              <input type="checkbox" checked={!!s.vyjimkaLimitu} onChange={(e) => void ulozServis(s, { vyjimka_limitu: e.target.checked })} />
                              výjimka z limitů
                            </label>
                          )}
                          {s.tarif && (
                            <div style={{ display: "grid", gap: 2, fontSize: 11, marginTop: 4 }} aria-label="Doplňky">
                              {DOPLNKY.map((d) => {
                                if (doplnekVCene(s.tarif, d.kod)) return <span key={d.kod} style={{ color: "var(--muted)" }}>{d.nazev}: v tarifu</span>;
                                if (!doplnekKDokoupeni(s.tarif, d.kod)) return null;
                                const ma = (s.doplnky ?? []).includes(d.kod);
                                const free = (s.doplnkyZdarma ?? []).includes(d.kod);
                                return (
                                  <span key={d.kod} style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                                    <label style={{ display: "flex", gap: 4, alignItems: "center" }}>
                                      <input type="checkbox" checked={ma} onChange={(e) => void ulozServis(s, { doplnky: e.target.checked ? [...(s.doplnky ?? []), d.kod] : (s.doplnky ?? []).filter((x) => x !== d.kod) })} />
                                      {d.nazev} {kc(d.cena)}
                                    </label>
                                    {ma && (
                                      <label style={{ display: "flex", gap: 4, alignItems: "center", color: "var(--muted)" }} title="Nárok dává, na faktuře se neúčtuje">
                                        <input type="checkbox" checked={free} onChange={(e) => void ulozServis(s, { doplnky_zdarma: e.target.checked ? [...(s.doplnkyZdarma ?? []), d.kod] : (s.doplnkyZdarma ?? []).filter((x) => x !== d.kod) })} />
                                        zdarma
                                      </label>
                                    )}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </td>
                        <td style={td}>
                          <input
                            inputMode="decimal"
                            value={cenaPole[s.serviceId] ?? String(s.cenaMesicne || "")}
                            onChange={(e) => setCenaPole((x) => ({ ...x, [s.serviceId]: e.target.value }))}
                            onBlur={() => {
                              const v = cenaPole[s.serviceId];
                              if (v === undefined) return;
                              const n = Number(v.replace(/\s/g, "").replace(",", "."));
                              if (Number.isFinite(n) && n >= 0 && n !== s.cenaMesicne) void ulozServis(s, { cena_mesicne: n });
                            }}
                            style={{ ...pole, width: 80, textAlign: "right" }}
                            aria-label="Měsíční cena"
                            placeholder="0"
                          />
                          <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, marginTop: 4, color: s.rocne ? "var(--text)" : "var(--muted)", cursor: "pointer" }}>
                            <input type="checkbox" checked={s.rocne} onChange={(e) => void ulozServis(s, { rocne: e.target.checked })} />
                            ročně{s.cenaMesicne > 0 ? ` ${kc(s.cenaRocne)}` : ""}
                          </label>
                          {s.tarif && (() => {
                            const cenik = s.cenaCenik ?? cenaTarifu(s.tarif, s.pobockyNavic, s.smsBalicky, s.doplnky ?? [], s.doplnkyZdarma ?? []);
                            return cenik !== Number(s.cenaMesicne)
                              ? (
                                <div style={{ fontSize: 11, color: "var(--warning-text)" }}>
                                  individuální cena · ceník {kc(cenik)}{" "}
                                  <button type="button" onClick={async () => { if (await zeptejSe(`${s.nazev}: nahradit individuální cenu ${kc(s.cenaMesicne)} cenou podle ceníku ${kc(cenik)}?`)) void ulozServis(s, { prepocitat: true }); }} style={{ fontSize: 11, padding: "0 4px", borderRadius: 6, border: "1px solid var(--border)", background: "var(--panel-2)", color: "var(--text)", cursor: "pointer" }}>
                                    přepočítat
                                  </button>
                                </div>
                              )
                              : <div style={{ fontSize: 11, color: "var(--muted)" }}>podle ceníku</div>;
                          })()}
                        </td>
                        <td style={td}>
                          <input
                            key={`${s.serviceId}:${s.fakturacniEmail ?? ""}`}
                            defaultValue={s.fakturacniEmail ?? ""}
                            placeholder={s.firma.email || "e-mail"}
                            onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== (s.fakturacniEmail ?? null)) void ulozServis(s, { fakturacni_email: v }); }}
                            style={{ ...pole, width: 190 }}
                            aria-label="E-mail pro faktury"
                          />
                        </td>
                        <td style={td}>
                          {f ? (
                            <div>
                              <div style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{f.cislo} · {kc(f.castka)}</div>
                              {f.mesicu > 1 && <div style={{ fontSize: 11, color: "var(--muted)" }}>roční: {obdobiFaktury(f).toLowerCase()}</div>}
                              {stavChip(f)}
                            </div>
                          ) : s.aktivni && s.aktivniServis ? (
                            <button type="button" style={tlHlavni} disabled={prace !== null || bezUctu || !(s.cenaMesicne > 0)} onClick={() => void vystav(s)}>
                              {prace === `vystav:${s.serviceId}` ? "Vystavuji…" : !automat ? (s.rocne ? "Vystavit roční" : "Vystavit") : s.rocne ? "Vystavit další rok" : "Vystavit další období"}
                            </button>
                          ) : <span style={{ color: "var(--muted)" }}>—</span>}
                        </td>
                        <td style={td}>
                          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                            {f && akceFaktury(f)}
                            {automat && f && s.aktivni && s.aktivniServis && s.rezim !== "interni" && s.rezim !== "testovaci" && (
                              <button type="button" style={tl} disabled={prace !== null || bezUctu} onClick={() => void vystav(s)} title="Faktura za období navazující na poslední zaplacené">
                                {prace === `vystav:${s.serviceId}` ? "Vystavuji…" : "Další období"}
                              </button>
                            )}
                            {vse.length > 0 && (
                              <button type="button" style={{ ...tl, color: "var(--muted)" }} onClick={() => setHistorie(otevrena ? null : s.serviceId)}>
                                Historie ({vse.length}) {otevrena ? "▴" : "▾"}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      {otevrena && (
                        <tr>
                          <td colSpan={8} style={{ padding: "4px 10px 12px 24px", borderBottom: border, background: "var(--bg)" }}>
                            <table style={{ width: "100%", borderCollapse: "collapse" }}>
                              <thead><tr>{["Číslo", "Období", "Částka", "Vystaveno", "Stav", ""].map((h) => <th key={h} style={{ ...th, fontSize: 11 }}>{h}</th>)}</tr></thead>
                              <tbody>
                                {vse.map((x) => (
                                  <tr key={x.id} style={{ opacity: x.stav === "stornovana" ? 0.85 : 1 }}>
                                    <td style={{ ...td, fontWeight: 700 }}>{x.cislo}</td>
                                    <td style={td}>{obdobiFaktury(x)}</td>
                                    <td style={td}>{kc(x.castka)}</td>
                                    <td style={td}>{datum(x.vystaveno)}</td>
                                    <td style={td}>{stavChip(x)}</td>
                                    <td style={td}>{akceFaktury(x)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
                {zobrazene.length === 0 && (
                  <tr><td colSpan={8} style={{ padding: 16, textAlign: "center", color: "var(--muted)" }}>Žádný servis s předplatným. Zapněte „Ukázat všechny servisy“ a nastavte tarif.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div style={{ marginTop: 14 }}>
        <button type="button" style={tl} onClick={() => setNastaveniOtevrene((x) => !x)}>
          Údaje na fakturách {nastaveniOtevrene ? "▴" : "▾"}
        </button>
        {nastaveniOtevrene && dodavatel && (
          <div style={{ marginTop: 10, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 10, fontSize: 13 }}>
            {([
              ["dodavatel_nazev", "Dodavatel"],
              ["dodavatel_ulice", "Ulice"],
              ["dodavatel_mesto", "Město"],
              ["dodavatel_psc", "PSČ"],
              ["dodavatel_ico", "IČO"],
            ] as Array<[keyof Dodavatel, string]>).map(([k, popis]) => (
              <label key={k} style={{ display: "grid", gap: 4 }}>
                <span style={{ color: "var(--muted)", fontSize: 12 }}>{popis}</span>
                <input value={String(dodavatel[k] ?? "")} onChange={(e) => setDodavatel({ ...dodavatel, [k]: e.target.value })} style={pole} />
              </label>
            ))}
            <label style={{ display: "grid", gap: 4 }}>
              <span style={{ color: "var(--muted)", fontSize: 12 }}>Číslo účtu (faktury i QR v okně servisu)</span>
              <input value={ucet} onChange={(e) => setUcet(e.target.value)} placeholder="123456789/0100" style={pole} />
            </label>
            <label style={{ display: "grid", gap: 4 }}>
              <span style={{ color: "var(--muted)", fontSize: 12 }}>Splatnost (dní)</span>
              <input type="number" min={1} max={90} value={dodavatel.splatnost_dni} onChange={(e) => setDodavatel({ ...dodavatel, splatnost_dni: Math.min(90, Math.max(1, parseInt(e.target.value, 10) || 14)) })} style={pole} />
            </label>
            <label style={{ display: "grid", gap: 4 }}>
              <span style={{ color: "var(--muted)", fontSize: 12 }} title="Jak dlouho po splatnosti nezaplacené faktury servis ještě funguje. Změna se projeví hned u všech servisů.">Tolerance nezaplacení (dní, 0–60)</span>
              <input type="number" min={0} max={60} value={dodavatel.tolerance_nezaplaceni_dni ?? 7} onChange={(e) => { const n = parseInt(e.target.value, 10); setDodavatel({ ...dodavatel, tolerance_nezaplaceni_dni: Math.min(60, Math.max(0, Number.isNaN(n) ? 7 : n)) }); }} style={pole} />
            </label>
            <label style={{ display: "grid", gap: 4 }}>
              <span style={{ color: "var(--muted)", fontSize: 12 }}>Sleva při roční platbě (%)</span>
              <input type="number" min={0} max={50} value={dodavatel.sleva_rocni_pct ?? 15} onChange={(e) => setDodavatel({ ...dodavatel, sleva_rocni_pct: Math.min(50, Math.max(0, parseInt(e.target.value, 10) || 0)) })} style={pole} />
            </label>
            <label style={{ display: "grid", gap: 4 }}>
              <span style={{ color: "var(--muted)", fontSize: 12 }}>Kopie odeslaných faktur (a odpovědi) na</span>
              <input value={dodavatel.kopie_email ?? ""} onChange={(e) => setDodavatel({ ...dodavatel, kopie_email: e.target.value })} placeholder="váš e-mail" style={pole} />
            </label>
            <label style={{ display: "grid", gap: 4, gridColumn: "1 / -1" }}>
              <span style={{ color: "var(--muted)", fontSize: 12 }}>Text o zápisu</span>
              <input value={dodavatel.rejstrik} onChange={(e) => setDodavatel({ ...dodavatel, rejstrik: e.target.value })} style={pole} />
            </label>
            <div style={{ gridColumn: "1 / -1", display: "flex", gap: 8, alignItems: "center" }}>
              <button type="button" style={tlHlavni} onClick={() => void ulozDodavatele()}>Uložit údaje</button>
              <span style={{ fontSize: 12, color: "var(--muted)" }}>Na faktuře je vždy „Nejsem plátce DPH“, bez DIČ a DPH. Už vystavené faktury se nemění.</span>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
