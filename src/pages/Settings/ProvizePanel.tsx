import { dekodujText } from "../../lib/tabulkaZeSouboru";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { Card } from "../../lib/settingsUi";
import { showToast } from "../../components/Toast";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { CopyButton } from "../../components/CopyButton";
import { formatCurrency } from "../../lib/invoiceMath";
import { radkyZCsv, type RadekImportuProvizi } from "../../lib/provizeImport";
import { seznamVyloucenych, textVyloucenych } from "../../lib/provizeVylouceneOpravy";
import { jeAutomatickyDuvod, seznamSlovBezOpravy, textSlovBezOpravy } from "../../lib/provizeBezOpravy";
import { maNejasneOpravy, prectiCastku, rozhodnuti, type RozhodnutiProvize } from "../../lib/provizeKontrola";
import { useAuth } from "../../auth/AuthProvider";
import { ProvizeStatistiky } from "./ProvizeStatistiky";
import { ctiRucniCastku, jePolozkaBezZakazky, jeRucniPolozka, kodRucni } from "../../lib/provizeRucni";
import { jeMesicPripsan, kodMesicni, nactiKurzCnb, poznamkaPrepoctu, prepocetNaKc, type KurzCnb } from "../../lib/provizeMesicni";

import { textChyby } from "../../utils/errorNormalizer";
/**
 * Provize majitele aplikace ze zakázek servisu. Jen pro root ownera – data
 * drží tabulky provize_*, které RLS pouští jen jemu (ani vlastník servisu je
 * nevidí), a funkce provize_* si totéž ověřují uvnitř.
 *
 * Nahrazuje Google tabulku: zakázka se zapíše, jakmile je „Připraveno
 * k převzetí“ nebo „Vydáno“, tlačítko Vyúčtovat uzavře vše nevyúčtované (kdykoli,
 * ne po týdnech) a zdražení po vyúčtování jde do doplatku.
 */

type Service = { service_id: string; service_name: string };

type Nastaveni = {
  service_id: string;
  zapnuto: boolean;
  sazba: number;
  statusy: string[];
  od: string | null;
  filtr: string | null;
  /** Zařízení, ze kterých se provize neplatí. Chybí = starší databáze. */
  vyloucena_zarizeni?: string[] | null;
  /** Jen zakázky převedené z objednávky z webu / API (objednávkový formulář). */
  jen_z_objednavek?: boolean;
  /** Přičíst nevyúčtované provize k měsíční platbě za Jobi. Chybí = starší databáze. */
  v_platbe?: boolean;
  vylouceny_opravy: string[] | null;
  /** Nepočítat zakázky, na kterých je jen diagnostika / doprava. Chybí = starší databáze. */
  nepocitat_bez_opravy?: boolean;
  bez_opravy_slova?: string[] | null;
  email: string | null;
  posledni_sync_at: string | null;
  /** Měsíční připomínka: pevná částka v cizí měně (null = vypnuto). */
  mesicni_castka?: number | null;
  mesicni_mena?: string;
};

type Polozka = {
  id: number;
  kod: string;
  poradi: number;
  zaklad: number;
  provize: number;
  status: string | null;
  stav_ted: string | null;
  zarizeni: string | null;
  poznamka: string | null;
  zaklad_plny: number | null;
  pocitat_vse: boolean;
  zapsano_at: string;
  vyuctovani_id: number | null;
  vyrazeno: boolean;
  importovano: boolean;
  /** Vyloučená položka obsahuje i jinou práci – čeká na rozhodnutí a do vyúčtování nejde. */
  ke_kontrole: boolean;
  nejasne_opravy: string[] | null;
  rucni_zaklad: number | null;
  zkontrolovano_at: string | null;
  /** Základ bez vyloučených položek (jen u zakázek s nejasnými položkami). */
  zaklad_auto: number | null;
  /** Rozpis oprav (jen u zakázek s nejasnými položkami). */
  opravy: Array<{ nazev: string | null; cena: number | string | null; pocita: boolean; nejasna: boolean }> | null;
};

type Vyuctovani = {
  id: number;
  oznaceni: string;
  pocet: number;
  soucet_zaklad: number;
  soucet_provize: number;
  importovano: boolean;
  created_at: string;
  vyplaceno_at: string | null;
};

type Clen = { user_id: string; nickname: string | null; email: string | null; role: string; sdileno: boolean };

type Cekajici = { pocet: number; s_cenou: number; zaklad: number; provize: number; podle_stavu: { stav: string; pocet: number; provize: number }[] };
type Prehled = { nastaveni: Nastaveni | null; statusy_servisu: string[]; vyuctovani: Vyuctovani[]; polozky: Polozka[] };

const KLIC_SERVISU = "jobsheet_owner_provize_service";
const kc = (n: number) => formatCurrency(Number(n) || 0, "CZK");
const datum = (iso: string) => new Date(iso).toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric" });

export function ProvizePanel({ services }: { services: Service[] }) {
  const [serviceId, setServiceId] = useState<string>(() => {
    try {
      return localStorage.getItem(KLIC_SERVISU) ?? "";
    } catch {
      return "";
    }
  });
  const [data, setData] = useState<Prehled | null>(null);
  const [nacitam, setNacitam] = useState(false);
  const [pracuji, setPracuji] = useState(false);
  const [filtr, setFiltr] = useState<"nevyuctovane" | "vse" | "vyloucene" | "kontrola" | number>("nevyuctovane");
  /** Rozhodnuté nejasné zakázky, u kterých majitel otevřel „Změnit“. */
  const [otevrene, setOtevrene] = useState<Set<number>>(new Set());
  /** Rozepsané vlastní částky podle id řádku. */
  /** Odhad z rozpracovaných zakázek, které ještě nejsou vydané (jen čtení, nic se nezapisuje). */
  const [cekajici, setCekajici] = useState<Cekajici | null>(null);
  const [castky, setCastky] = useState<Record<number, string>>({});
  const [rozhoduji, setRozhoduji] = useState<number | null>(null);
  const [hledat, setHledat] = useState("");
  const [vse, setVse] = useState(false);
  const [oznaceni, setOznaceni] = useState("");
  const [potvrditVyuctovani, setPotvrditVyuctovani] = useState(false);
  const [zrusit, setZrusit] = useState<Vyuctovani | null>(null);
  const [potvrditVyplacenoVse, setPotvrditVyplacenoVse] = useState(false);
  const [importRadky, setImportRadky] = useState<RadekImportuProvizi[] | null>(null);
  const [vysledek, setVysledek] = useState<string | null>(null);
  const [formSazba, setFormSazba] = useState("7,5");
  const [formOd, setFormOd] = useState("");
  const [formFiltr, setFormFiltr] = useState("");
  const [formJenZObjednavek, setFormJenZObjednavek] = useState(false);
  const [formVylouceno, setFormVylouceno] = useState("");
  const [formVPlatbe, setFormVPlatbe] = useState(false);
  const [formVyloucenaZarizeni, setFormVyloucenaZarizeni] = useState("");
  const [formBezOpravy, setFormBezOpravy] = useState(false);
  const [formBezOpravySlova, setFormBezOpravySlova] = useState(textSlovBezOpravy(null));
  const [formEmail, setFormEmail] = useState("");
  const [formMesicniCastka, setFormMesicniCastka] = useState("");
  const [formMesicniMena, setFormMesicniMena] = useState("USD");
  const [kurz, setKurz] = useState<KurzCnb | null>(null);
  const [chybaKurzu, setChybaKurzu] = useState<string | null>(null);
  const [pripisuji, setPripisuji] = useState(false);
  const [rucniCastka, setRucniCastka] = useState("");
  const [rucniPopis, setRucniPopis] = useState("");
  const [rucniUklada, setRucniUklada] = useState(false);
  const [posilamMail, setPosilamMail] = useState<number | null>(null);
  const { session } = useAuth();
  const [formStatusy, setFormStatusy] = useState<string[]>([]);
  const [clenove, setClenove] = useState<Clen[]>([]);
  const souborRef = useRef<HTMLInputElement>(null);
  const seznamRef = useRef<HTMLDetailsElement>(null);
  /* Seznam řádků je ve výchozím stavu sbalený; odkazy na něj (Zkontrolovat,
     vyúčtování ve statistice) ho otevřou a sjedou k němu. */
  const [seznamOtevren, setSeznamOtevren] = useState(false);
  const ukazSeznam = () => {
    setSeznamOtevren(true);
    window.setTimeout(() => seznamRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  };

  // deno-lint-ignore no-explicit-any
  const db = supabase as any;

  /* Servisy se zapnutými provizemi – mezi nimi se jen překlikává.
     Výběr ze všech servisů zůstane jen dokud žádné provize zapnuté nejsou. */
  const [sProvizemi, setSProvizemi] = useState<string[] | null>(null);
  useEffect(() => {
    let zruseno = false;
    void db.from("provize_nastaveni").select("service_id").eq("zapnuto", true).then(({ data: d }: { data: { service_id: string }[] | null }) => {
      if (!zruseno) setSProvizemi((d ?? []).map((x) => x.service_id));
    });
    return () => { zruseno = true; };
  }, [db]);
  const zalozky = useMemo(() => services.filter((s) => sProvizemi?.includes(s.service_id)), [services, sProvizemi]);
  useEffect(() => {
    if (zalozky.length > 0 && !zalozky.some((s) => s.service_id === serviceId)) setServiceId(zalozky[0].service_id);
  }, [zalozky, serviceId]);

  const nacti = useCallback(
    async (sid: string, sync: boolean) => {
      if (!db || !sid) return;
      setNacitam(true);
      try {
        if (sync) {
          const { error: eSync } = await db.rpc("provize_synchronizuj", { p_service_id: sid, p_nanecisto: false });
          if (eSync) throw eSync;
        }
        const { data: d, error } = await db.rpc("provize_prehled", { p_service_id: sid });
        if (error) throw error;
        const p = d as Prehled;
        setData(p);
        // Odhad je jen doplněk: kdyby selhal (starší databáze), přehled se ukáže i bez něj.
        const { data: ce, error: eCe } = await db.rpc("provize_cekajici", { p_service_id: sid });
        setCekajici(!eCe && ce && typeof ce === "object" ? (ce as Cekajici) : null);
        const { data: cl } = await db.rpc("provize_clenove", { p_service_id: sid });
        setClenove(Array.isArray(cl) ? (cl as Clen[]) : []);
        setFormSazba(String(Math.round((p.nastaveni?.sazba ?? 0.075) * 10000) / 100).replace(".", ","));
        setFormOd(p.nastaveni?.od ?? "");
        setFormFiltr(p.nastaveni?.filtr ?? "");
        setFormVPlatbe(p.nastaveni?.v_platbe ?? false);
        setFormVyloucenaZarizeni(textVyloucenych(p.nastaveni?.vyloucena_zarizeni));
        setFormJenZObjednavek(p.nastaveni?.jen_z_objednavek ?? false);
        setFormVylouceno(textVyloucenych(p.nastaveni?.vylouceny_opravy));
        setFormBezOpravy(p.nastaveni?.nepocitat_bez_opravy ?? false);
        setFormBezOpravySlova(textSlovBezOpravy(p.nastaveni?.bez_opravy_slova));
        setFormEmail(p.nastaveni?.email ?? "");
        setFormMesicniCastka(p.nastaveni?.mesicni_castka ? String(p.nastaveni.mesicni_castka).replace(".", ",") : "");
        setFormMesicniMena(p.nastaveni?.mesicni_mena ?? "USD");
        setFormStatusy(p.nastaveni?.statusy ?? ["Připraveno k převzetí", "Vydáno"]);
      } catch (e) {
        showToast(`Provize: ${e instanceof Error ? e.message : (e as { message?: string })?.message ?? String(e)}`, "error");
        setData(null);
      } finally {
        setNacitam(false);
      }
    },
    [db]
  );

  useEffect(() => {
    setData(null);
    setVysledek(null);
    setFiltr("nevyuctovane");
    if (!serviceId) return;
    try {
      localStorage.setItem(KLIC_SERVISU, serviceId);
    } catch {
      /* jen pohodlí */
    }
    void nacti(serviceId, true);
  }, [serviceId, nacti]);

  const nevyuctovane = useMemo(() => (data?.polozky ?? []).filter((p) => p.vyuctovani_id === null), [data]);
  /** Ke kontrole: do vyúčtování nejdou, dokud o nich majitel nerozhodne (stejně jako provize_vyuctuj). */
  const keKontrole = useMemo(() => nevyuctovane.filter((p) => p.ke_kontrole), [nevyuctovane]);
  const kVyuctovani = useMemo(() => nevyuctovane.filter((p) => !p.vyrazeno && !p.ke_kontrole), [nevyuctovane]);
  /** Zakázky, kde vyloučené opravy sebraly celý základ – a ty, kde majitel vyloučení přebil. */
  const jeVyloucena = (p: Polozka) =>
    // `!= null`: před nasazením migrace pole v přehledu chybí (undefined).
    p.poradi === 0 && (jeAutomatickyDuvod(p.poznamka) || p.pocitat_vse || p.rucni_zaklad != null);
  const vyloucene = useMemo(() => (data?.polozky ?? []).filter(jeVyloucena), [data]);
  const soucetZaklad = kVyuctovani.reduce((s, p) => s + Number(p.zaklad), 0);
  const soucetProvize = kVyuctovani.reduce((s, p) => s + Number(p.provize), 0);
  const vyuctovanoCelkem = (data?.vyuctovani ?? []).reduce((s, v) => s + Number(v.soucet_provize), 0);

  /* Měsíční připomínka: částka je v nastavení a tento měsíc ještě není připsaná. */
  const pripominkaMesice = useMemo(() => {
    const castka = Number(data?.nastaveni?.mesicni_castka) || 0;
    if (!data || castka <= 0 || jeMesicPripsan(data.polozky, new Date())) return null;
    return { castka, mena: data.nastaveni?.mesicni_mena ?? "USD" };
  }, [data]);
  const menaPripominky = pripominkaMesice?.mena ?? null;
  useEffect(() => {
    setKurz(null);
    setChybaKurzu(null);
    if (!menaPripominky || menaPripominky === "CZK") return;
    let zruseno = false;
    nactiKurzCnb(menaPripominky)
      .then((k) => { if (!zruseno) setKurz(k); })
      .catch((e) => { if (!zruseno) setChybaKurzu(e instanceof Error ? e.message : "Kurz se nepodařilo načíst."); });
    return () => { zruseno = true; };
  }, [menaPripominky]);

  const pripsatMesicni = async () => {
    if (!db || !serviceId || !pripominkaMesice || pripisuji) return;
    const czk = pripominkaMesice.mena === "CZK" ? pripominkaMesice.castka : kurz ? prepocetNaKc(pripominkaMesice.castka, kurz.kurz) : null;
    if (czk === null) return;
    setPripisuji(true);
    const { error } = await db.from("provize_polozky").insert({
      service_id: serviceId,
      zakazka_kod: kodMesicni(new Date()),
      poradi: 0,
      zaklad: 0,
      sazba: null,
      provize: czk,
      status: "Měsíční částka",
      poznamka: pripominkaMesice.mena === "CZK" ? "Měsíční částka" : poznamkaPrepoctu(pripominkaMesice.castka, pripominkaMesice.mena, kurz!.kurz, kurz!.platnost),
    });
    setPripisuji(false);
    if (error) {
      showToast(`Připsání selhalo: ${error.message}`, "error");
      return;
    }
    showToast(`Připsáno ${kc(czk)} – půjde do dalšího vyúčtování.`, "success");
    await nacti(serviceId, false);
  };
  const oznaceniPodleId = useMemo(() => new Map((data?.vyuctovani ?? []).map((v) => [v.id, v.oznaceni])), [data]);

  const zobrazene = useMemo(() => {
    const q = hledat.trim().toLowerCase();
    return (data?.polozky ?? []).filter((p) => {
      if (filtr === "nevyuctovane" && p.vyuctovani_id !== null) return false;
      if (filtr === "vyloucene" && !jeVyloucena(p)) return false;
      if (filtr === "kontrola" && !(p.ke_kontrole && p.vyuctovani_id === null)) return false;
      if (typeof filtr === "number" && p.vyuctovani_id !== filtr) return false;
      return !q || p.kod.toLowerCase().includes(q);
    });
  }, [data, filtr, hledat]);

  const vylouceneOpravy = useMemo(() => seznamVyloucenych(formVylouceno), [formVylouceno]);

  const ulozNastaveni = async (zapnuto: boolean) => {
    if (!db || !serviceId) return;
    const sazba = Number(formSazba.replace(",", ".")) / 100;
    if (!Number.isFinite(sazba) || sazba <= 0 || sazba >= 1) {
      showToast("Sazba musí být mezi 0 a 100 %.", "error");
      return;
    }
    if (formStatusy.length === 0) {
      showToast("Vyber aspoň jeden sledovaný status.", "error");
      return;
    }
    const mesicni = formMesicniCastka.trim() ? Number(formMesicniCastka.replace(/\s/g, "").replace(",", ".")) : null;
    if (mesicni !== null && (!Number.isFinite(mesicni) || mesicni <= 0)) {
      showToast("Měsíční částka musí být kladné číslo (nebo prázdná).", "error");
      return;
    }
    const vyloucenaZarizeni = seznamVyloucenych(formVyloucenaZarizeni);
    setPracuji(true);
    const { error } = await db
      .from("provize_nastaveni")
      .upsert({ service_id: serviceId, zapnuto, sazba, statusy: formStatusy, od: formOd || null, filtr: formFiltr.trim() || null, vyloucena_zarizeni: vyloucenaZarizeni.length ? vyloucenaZarizeni : null, jen_z_objednavek: formJenZObjednavek, v_platbe: formVPlatbe, vylouceny_opravy: vylouceneOpravy.length ? vylouceneOpravy : null, nepocitat_bez_opravy: formBezOpravy, bez_opravy_slova: seznamSlovBezOpravy(formBezOpravySlova), email: formEmail.trim() || null, mesicni_castka: mesicni, mesicni_mena: formMesicniMena, updated_at: new Date().toISOString() }, { onConflict: "service_id" });
    setPracuji(false);
    if (error) {
      showToast(`Uložení selhalo: ${error.message}`, "error");
      return;
    }
    showToast("Nastavení provizí uloženo", "success");
    await nacti(serviceId, zapnuto);
  };

  const vyuctuj = async () => {
    if (!db) return;
    setPracuji(true);
    const { data: r, error } = await db.rpc("provize_vyuctuj", { p_service_id: serviceId, p_oznaceni: oznaceni.trim() || null });
    setPracuji(false);
    setPotvrditVyuctovani(false);
    if (error) {
      showToast(`Vyúčtování selhalo: ${error.message}`, "error");
      return;
    }
    const ceka = Number(r?.ceka_na_kontrolu ?? 0);
    if (!r?.pocet) {
      showToast(ceka ? `Není co vyúčtovat – ${ceka} zakázek čeká na kontrolu.` : "Není co vyúčtovat.", "info");
    } else {
      setVysledek(`Vyúčtování ${r.oznaceni}\nPočet zakázek: ${r.pocet}\nSoučet cen: ${kc(r.soucet_zaklad)}\nSoučet provizí: ${kc(r.soucet_provize)}` + (ceka ? `\nČeká na kontrolu (nevyúčtováno): ${ceka}` : ""));
      setOznaceni("");
      if (r.id) void posliMail(r.id);
    }
    await nacti(serviceId, false);
  };

  const posliMail = async (id: number) => {
    if (!db) return;
    setPosilamMail(id);
    try {
      const { data: r, error } = await db.functions.invoke("provize-mail", { body: { vyuctovaniId: id } });
      if (error || r?.error) throw new Error(r?.error ?? error?.message ?? "neznámá chyba");
      showToast(`Souhrn vyúčtování odeslán na ${r.prijemce}`, "success");
    } catch (e) {
      showToast(`E-mail se nepodařilo odeslat: ${textChyby(e)}`, "error");
    } finally {
      setPosilamMail(null);
    }
  };

  const zrusVyuctovani = async () => {
    if (!db || !zrusit) return;
    const { error } = await db.rpc("provize_zrus_vyuctovani", { p_id: zrusit.id });
    setZrusit(null);
    if (error) {
      showToast(`Zrušení selhalo: ${error.message}`, "error");
      return;
    }
    showToast("Vyúčtování zrušeno, řádky jsou zpět mezi nevyúčtovanými", "success");
    await nacti(serviceId, false);
  };

  const nastavVyplaceno = async (id: number | null, vyplaceno: boolean) => {
    if (!db) return;
    let q = db.from("provize_vyuctovani").update({ vyplaceno_at: vyplaceno ? new Date().toISOString() : null }).eq("service_id", serviceId);
    // id = jedno vyúčtování; null = všechna, která ještě vyplacená nejsou
    q = id === null ? q.is("vyplaceno_at", null) : q.eq("id", id);
    const { error } = await q;
    setPotvrditVyplacenoVse(false);
    if (error) {
      showToast(`Změna selhala: ${error.message}`, "error");
      return;
    }
    await nacti(serviceId, false);
  };

  const prepniSdileni = async (c: Clen) => {
    if (!db || !serviceId) return;
    const { error } = c.sdileno
      ? await db.from("provize_sdileni").delete().eq("service_id", serviceId).eq("user_id", c.user_id)
      : await db.from("provize_sdileni").insert({ service_id: serviceId, user_id: c.user_id });
    if (error) {
      showToast(`Sdílení se nepodařilo změnit: ${error.message}`, "error");
      return;
    }
    setClenove((prev) => prev.map((x) => (x.user_id === c.user_id ? { ...x, sdileno: !c.sdileno } : x)));
    showToast(c.sdileno ? `${c.nickname || c.email} už provize nevidí` : `${c.nickname || c.email} teď vidí provize (jen pro čtení)`, "success");
  };

  const pocitatVse = async (p: Polozka, zapnout: boolean) => {
    if (!db) return;
    const { error } = await db.rpc("provize_pocitat_vse", { p_id: p.id, p_zapnout: zapnout });
    if (error) {
      showToast(`Změna selhala: ${error.message}`, "error");
      return;
    }
    showToast(zapnout ? `${p.kod}: počítá se plná cena ${kc(p.zaklad_plny ?? 0)}` : `${p.kod}: vyloučené opravy se zase nepočítají`, "success");
    await nacti(serviceId, false);
  };

  /** Rozhodnutí u nejasné zakázky: bez vyloučených položek, plně, nebo vlastní částkou. */
  const rozhodni = async (p: Polozka, volba: Exclude<RozhodnutiProvize, "ceka">) => {
    if (!db) return;
    let castka: number | null = null;
    if (volba === "castka") {
      const v = prectiCastku(castky[p.id] ?? "", p.zaklad_plny === null ? null : Number(p.zaklad_plny));
      if (!v.ok) {
        showToast(`${p.kod}: ${v.chyba}`, "error");
        return;
      }
      castka = v.castka;
    }
    setRozhoduji(p.id);
    const { error } = await db.rpc("provize_rozhodni", { p_id: p.id, p_volba: volba, p_zaklad: castka });
    setRozhoduji(null);
    if (error) {
      showToast(`Rozhodnutí se nepodařilo uložit: ${error.message}`, "error");
      return;
    }
    const popis =
      volba === "plne" ? `plná cena ${kc(p.zaklad_plny ?? 0)}` : volba === "castka" ? `vlastní základ ${kc(castka ?? 0)}` : `bez vyloučených položek ${kc(p.zaklad_auto ?? 0)}`;
    showToast(`${p.kod}: ${popis}`, "success");
    setOtevrene((prev) => {
      const s = new Set(prev);
      s.delete(p.id);
      return s;
    });
    await nacti(serviceId, false);
  };

  /** Ruční položka: + k vyplacení, − dluh. Jde do dalšího vyúčtování jako ostatní řádky. */
  const pridatRucni = async (znamenko: 1 | -1) => {
    if (!db || !serviceId || rucniUklada) return;
    const castka = ctiRucniCastku(rucniCastka);
    const popis = rucniPopis.trim();
    if (castka === null) { showToast("Zadejte částku (kladné číslo).", "error"); return; }
    if (!popis) { showToast("Napište, za co to je (poznámka).", "error"); return; }
    setRucniUklada(true);
    const { error } = await db.from("provize_polozky").insert({
      service_id: serviceId,
      zakazka_kod: kodRucni(),
      poradi: 0,
      zaklad: 0,
      sazba: null,
      provize: znamenko * castka,
      status: "Ruční položka",
      poznamka: popis,
    });
    setRucniUklada(false);
    if (error) {
      showToast(`Přidání selhalo: ${error.message}`, "error");
      return;
    }
    setRucniCastka("");
    setRucniPopis("");
    showToast(`${znamenko > 0 ? "Připsáno" : "Odečteno"} ${kc(castka)} – půjde do dalšího vyúčtování.`, "success");
    await nacti(serviceId, false);
  };

  /** Smazat nevyúčtovanou ruční nebo měsíční položku (omyl v částce). */
  const smazatRucni = async (p: Polozka) => {
    if (!db || p.vyuctovani_id !== null || !jePolozkaBezZakazky(p.kod)) return;
    const { error } = await db.from("provize_polozky").delete().eq("id", p.id).is("vyuctovani_id", null);
    if (error) {
      showToast(`Smazání selhalo: ${error.message}`, "error");
      return;
    }
    await nacti(serviceId, false);
  };

  const prepniVyrazeni = async (p: Polozka) => {
    if (!db) return;
    const { error } = await db.from("provize_polozky").update({ vyrazeno: !p.vyrazeno }).eq("id", p.id);
    if (error) {
      showToast(`Změna selhala: ${error.message}`, "error");
      return;
    }
    await nacti(serviceId, false);
  };

  const vyberSoubor = async (f: File | undefined) => {
    if (!f) return;
    const { radky } = radkyZCsv(dekodujText(new Uint8Array(await f.arrayBuffer())));
    if (souborRef.current) souborRef.current.value = "";
    if (radky.length === 0) {
      showToast("V souboru nejsou žádné řádky se zakázkami. Je to export listu RAW?", "error");
      return;
    }
    setImportRadky(radky);
  };

  const importuj = async () => {
    if (!db || !importRadky) return;
    setPracuji(true);
    const { data: r, error } = await db.rpc("provize_import", { p_service_id: serviceId, p_radky: importRadky, p_od: formOd || null, p_filtr: formFiltr.trim() || null });
    setPracuji(false);
    setImportRadky(null);
    if (error) {
      showToast(`Import selhal: ${error.message}`, "error");
      return;
    }
    showToast(`Import: ${r.vlozeno} řádků, ${r.vyuctovani} vyúčtování${r.preskoceno ? `, ${r.preskoceno} už tu bylo` : ""}${r.mimo_filtr ? `, ${r.mimo_filtr} vyřazeno (jiné zařízení)` : ""}`, "success");
    await nacti(serviceId, true);
  };

  const border = "1px solid var(--border)";
  const tlacitko: React.CSSProperties = { padding: "8px 14px", borderRadius: 10, border, background: "var(--panel)", color: "var(--text)", fontWeight: 700, fontSize: 13, cursor: "pointer" };
  const primarni: React.CSSProperties = { ...tlacitko, background: "var(--accent)", color: "var(--accent-fg)", border: "none" };
  const pole: React.CSSProperties = { padding: "8px 10px", borderRadius: 10, border, background: "var(--bg)", color: "var(--text)", fontSize: 13 };
  const dlazdice: React.CSSProperties = { flex: "1 1 160px", padding: 12, borderRadius: 12, border, background: "var(--panel-2)" };
  const n = data?.nastaveni ?? null;
  const tydnuVImportu = importRadky ? new Set(importRadky.map((r) => r.tyden).filter(Boolean)).size : 0;

  return (
    <Card>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
        <div>
          <div style={{ fontWeight: 950, fontSize: 14, marginBottom: 4, color: "var(--text)" }}>Provize</div>
          <div style={{ fontSize: 13, color: "var(--muted)" }}>Provize ze zakázek servisu. Vidí jen majitel aplikace – ani vlastník servisu k nim nemá přístup.</div>
        </div>
        {zalozky.length > 0 ? (
          <div role="tablist" aria-label="Servis" style={{ display: "inline-flex", gap: 4, padding: 4, borderRadius: 12, border, background: "var(--panel-2)", flexWrap: "wrap" }}>
            {zalozky.map((s) => {
              const vybrany = s.service_id === serviceId;
              return (
                <button
                  key={s.service_id}
                  type="button"
                  role="tab"
                  aria-selected={vybrany}
                  onClick={() => setServiceId(s.service_id)}
                  style={{ padding: "7px 14px", borderRadius: 9, border: "none", cursor: "pointer", fontSize: 13, fontWeight: 700, background: vybrany ? "var(--accent)" : "transparent", color: vybrany ? "var(--accent-fg)" : "var(--text)" }}
                >
                  {s.service_name}
                </button>
              );
            })}
          </div>
        ) : (
          <select value={serviceId} onChange={(e) => setServiceId(e.target.value)} style={{ ...pole, minWidth: 220 }}>
            <option value="">Vyber servis…</option>
            {services.map((s) => (
              <option key={s.service_id} value={s.service_id}>
                {s.service_name}
              </option>
            ))}
          </select>
        )}
      </div>

      {serviceId && nacitam && !data && <div style={{ fontSize: 13, color: "var(--muted)" }}>Načítám…</div>}

      {serviceId && data && (
        <>
          <details open={!n} style={{ marginBottom: 16 }}>
            <summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 700, color: "var(--text)" }}>
              Nastavení {n ? `· ${String(Math.round(n.sazba * 10000) / 100).replace(".", ",")} % · ${n.filtr ? `jen „${n.filtr}“` : "všechna zařízení"}${n.vyloucena_zarizeni?.length ? ` · bez zařízení „${textVyloucenych(n.vyloucena_zarizeni)}“` : ""}${n.v_platbe ? " · v měsíční platbě" : ""}${n.jen_z_objednavek ? " · jen z objednávkového formuláře" : ""}${n.vylouceny_opravy?.length ? ` · bez oprav „${textVyloucenych(n.vylouceny_opravy)}“` : ""}${n.nepocitat_bez_opravy ? " · bez zakázek bez opravy" : ""} · ${n.zapnuto ? "zapnuto" : "vypnuto"}` : "· provize pro tento servis zatím nejsou zapnuté"}
            </summary>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end", marginTop: 12 }}>
              <label style={{ fontSize: 12, color: "var(--muted)", display: "grid", gap: 4 }}>
                Sazba (%)
                <input value={formSazba} onChange={(e) => setFormSazba(e.target.value)} style={{ ...pole, width: 90 }} inputMode="decimal" />
              </label>
              <label style={{ fontSize: 12, color: "var(--muted)", display: "grid", gap: 4 }} title="Zakázky, které v provizích ještě nejsou, se přidají jen když se do sledovaného stavu dostaly od tohoto data. Prázdné = všechny.">
                Počítat od
                <input type="date" value={formOd} onChange={(e) => setFormOd(e.target.value)} style={pole} />
              </label>
              <label style={{ fontSize: 12, color: "var(--muted)", display: "grid", gap: 4 }} title="Provize jen ze zakázek, jejichž zařízení tenhle text obsahuje (název zakázky, zařízení, značka, model). Prázdné = všechny zakázky.">
                Jen zařízení obsahující
                <input value={formFiltr} onChange={(e) => setFormFiltr(e.target.value)} placeholder="např. dyson" style={{ ...pole, width: 140 }} />
              </label>
              <label style={{ fontSize: 12, color: "var(--muted)", display: "grid", gap: 4 }} title="Zařízení, ze kterých se provize vůbec nepočítá. Oddělují se čárkou, na velikosti písmen ani mezerách nezáleží. Hledá se v názvu zakázky, zařízení, značce a modelu. Vyúčtované řádky se nemění. Prázdné = počítají se všechna.">
                Nepočítat zařízení obsahující
                <input value={formVyloucenaZarizeni} onChange={(e) => setFormVyloucenaZarizeni(e.target.value)} placeholder="např. macbook" style={{ ...pole, width: 160 }} />
              </label>
              <label style={{ fontSize: 12, color: "var(--muted)", display: "flex", gap: 6, alignItems: "center", alignSelf: "center" }} title="Provize jen ze zakázek, které přišly objednávkovým formulářem na webu servisu (objednávky přes API převedené na zakázku). Zakázky přijaté na pobočce se nepočítají.">
                <input type="checkbox" checked={formJenZObjednavek} onChange={(e) => setFormJenZObjednavek(e.target.checked)} />
                Jen zakázky z objednávkového formuláře
              </label>
              <label style={{ fontSize: 12, color: "var(--muted)", display: "grid", gap: 4 }} title="Opravy, ze kterých se provize nepočítá – typicky výměny dílů. Oddělují se čárkou. Hledá se část názvu včetně diakritiky, na velikosti písmen nezáleží. Zakázka se počítá dál, jen se jí o tyhle opravy sníží základ; když na ní nic jiného není, do provizí se nedostane. Prázdné = počítají se všechny opravy.">
                Nepočítat opravy obsahující
                <input value={formVylouceno} onChange={(e) => setFormVylouceno(e.target.value)} placeholder="např. těl, bater" style={{ ...pole, width: 220 }} />
                <span style={{ fontSize: 11, maxWidth: 220 }}>
                  Kmen slova s diakritikou: „těl“ chytí tělo i těla, „tělo“ na „výměna těla“ nesedí.
                </span>
              </label>
              <div style={{ fontSize: 12, color: "var(--muted)", display: "grid", gap: 4 }}>
                <label style={{ display: "flex", gap: 6, alignItems: "center" }} title="Když technik zařízení neopraví a na zakázce je jen diagnostika a doprava (Zásilkovna, poštovné…), provize se z ní nepočítá – řádek se vyřadí se základem 0. Zakázka s aspoň jednou opravou se počítá celá, diagnostika i doprava včetně. Vyúčtované řádky se nemění.">
                  <input type="checkbox" checked={formBezOpravy} onChange={(e) => setFormBezOpravy(e.target.checked)} />
                  Nepočítat zakázky bez opravy
                </label>
                <label style={{ display: "grid", gap: 4 }} title="Začátky slov, podle kterých se pozná položka, která není oprava. Oddělují se čárkou, na velikosti písmen nezáleží. Slovo musí sedět na začátek slova v názvu („PPL“ nechytí „Apple“). Položka spojující víc úkonů („Diagnostika + výměna konektoru“) se bere jako oprava. Prázdné = výchozí slova.">
                  Za diagnostiku / dopravu považovat položky začínající
                  <input value={formBezOpravySlova} onChange={(e) => setFormBezOpravySlova(e.target.value)} disabled={!formBezOpravy} placeholder={textSlovBezOpravy(null)} style={{ ...pole, width: 260 }} aria-label="Slova pro položky, které nejsou oprava" />
                </label>
                <span style={{ fontSize: 11, maxWidth: 260 }}>
                  Zakázka jen s těmito položkami nemá provizi. S opravou se počítá celá, včetně diagnostiky a dopravy.
                </span>
              </div>
              <label style={{ fontSize: 12, color: "var(--muted)", display: "flex", gap: 6, alignItems: "center", alignSelf: "center" }} title="Provize zapsané před dnem platby se přičtou k měsíční platbě servisu za Jobi – v okně s QR kódem je jedna částka. Když servis klikne na Zaplaceno, uloží se jako vyúčtované. Okno i částku vidí vlastník a správci servisu. Platí jen u servisů, které mají měsíční platbu a nedostávají za Jobi faktury.">
                <input type="checkbox" checked={formVPlatbe} onChange={(e) => setFormVPlatbe(e.target.checked)} />
                Přičíst k měsíční platbě za jobi
              </label>
              <label style={{ fontSize: 12, color: "var(--muted)", display: "grid", gap: 4 }} title="Kam přijde souhrn po vyúčtování. Prázdné = tvůj přihlašovací e-mail.">
                E-mail pro vyúčtování
                <input type="email" value={formEmail} onChange={(e) => setFormEmail(e.target.value)} placeholder={session?.user?.email ?? "e-mail"} style={{ ...pole, width: 220 }} />
              </label>
              <label style={{ fontSize: 12, color: "var(--muted)", display: "grid", gap: 4 }} title="Pevná částka, kterou si každý měsíc připisuješ k provizím. Nahoře se pak objeví připomínka s přepočtem kurzem ČNB a tlačítkem Připsat. Prázdné = bez připomínky.">
                Měsíčně připsat
                <span style={{ display: "flex", gap: 6 }}>
                  <input value={formMesicniCastka} onChange={(e) => setFormMesicniCastka(e.target.value)} placeholder="např. 15" inputMode="decimal" style={{ ...pole, width: 90 }} />
                  <select value={formMesicniMena} onChange={(e) => setFormMesicniMena(e.target.value)} style={{ ...pole, width: 80 }} aria-label="Měna">
                    {["USD", "EUR", "GBP", "CZK"].map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                </span>
              </label>
              <div style={{ fontSize: 12, color: "var(--muted)", display: "grid", gap: 4 }}>
                Sledované statusy
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", maxWidth: 520 }}>
                  {data.statusy_servisu.map((s) => {
                    const on = formStatusy.includes(s);
                    return (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setFormStatusy((prev) => (on ? prev.filter((x) => x !== s) : [...prev, s]))}
                        style={{ ...tlacitko, padding: "5px 10px", fontSize: 12, fontWeight: on ? 800 : 500, background: on ? "var(--accent-soft)" : "var(--panel)", borderColor: on ? "var(--accent)" : "var(--border)" }}
                      >
                        {s}
                      </button>
                    );
                  })}
                </div>
              </div>
              <button type="button" style={primarni} disabled={pracuji} onClick={() => ulozNastaveni(true)}>
                {n?.zapnuto ? "Uložit" : "Zapnout provize"}
              </button>
              {n?.zapnuto && (
                <button type="button" style={tlacitko} disabled={pracuji} onClick={() => ulozNastaveni(false)}>
                  Vypnout
                </button>
              )}
              <button type="button" style={tlacitko} disabled={pracuji} onClick={() => souborRef.current?.click()} title="Export listu RAW z Google tabulky: Soubor → Stáhnout → CSV">
                Import z Google tabulky (CSV)
              </button>
              <input ref={souborRef} type="file" accept=".csv,text/csv" hidden onChange={(e) => void vyberSoubor(e.target.files?.[0])} />
            </div>
            <div style={{ marginTop: 14, paddingTop: 12, borderTop: border }}>
              <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 6 }}>
                Sdílet s kolegou (jen pro čtení) – uvidí záložku Provize se zakázkami spočítanými v jobi a s vyúčtováními z nich. Historii z tabulky, nastavení ani sazbu nevidí a nic nemění.
              </div>
              {clenove.length === 0 ? (
                <div style={{ fontSize: 12, color: "var(--muted)" }}>V servisu nejsou žádní další členové.</div>
              ) : (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {clenove.map((c) => (
                    <label key={c.user_id} style={{ ...tlacitko, display: "inline-flex", alignItems: "center", gap: 8, padding: "5px 10px", fontSize: 12, fontWeight: c.sdileno ? 800 : 500, background: c.sdileno ? "var(--accent-soft)" : "var(--panel)", borderColor: c.sdileno ? "var(--accent)" : "var(--border)", cursor: "pointer" }}>
                      <input type="checkbox" checked={c.sdileno} onChange={() => void prepniSdileni(c)} style={{ margin: 0 }} />
                      <span>{c.nickname || c.email || c.user_id.slice(0, 8)}</span>
                      {c.nickname && c.email && <span style={{ color: "var(--muted)", fontWeight: 500 }}>{c.email}</span>}
                    </label>
                  ))}
                </div>
              )}
            </div>
          </details>

          {n && (
            <>
              {pripominkaMesice && (
                <div
                  role="status"
                  style={{ marginBottom: 16, padding: 12, borderRadius: 12, border: "1px solid var(--accent)", background: "var(--accent-soft)", display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}
                >
                  <div style={{ flex: "1 1 260px", minWidth: 0 }}>
                    <div style={{ fontWeight: 800, color: "var(--text)" }}>
                      Připiš si {pripominkaMesice.castka.toLocaleString("cs-CZ")} {pripominkaMesice.mena} za {new Date().toLocaleDateString("cs-CZ", { month: "long", year: "numeric" })}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                      {pripominkaMesice.mena === "CZK"
                        ? "Měsíční částka z nastavení."
                        : kurz
                          ? `≈ ${kc(prepocetNaKc(pripominkaMesice.castka, kurz.kurz))} · ${poznamkaPrepoctu(pripominkaMesice.castka, pripominkaMesice.mena, kurz.kurz, kurz.platnost)}`
                          : chybaKurzu ?? "Načítám kurz ČNB…"}
                    </div>
                  </div>
                  <button type="button" style={primarni} disabled={pripisuji || (pripominkaMesice.mena !== "CZK" && !kurz)} onClick={() => void pripsatMesicni()}>
                    {pripisuji ? "Připisuji…" : kurz || pripominkaMesice.mena === "CZK" ? `Připsat ${kc(pripominkaMesice.mena === "CZK" ? pripominkaMesice.castka : prepocetNaKc(pripominkaMesice.castka, kurz!.kurz))}` : "Připsat"}
                  </button>
                </div>
              )}
              {keKontrole.length > 0 && (
                <div
                  role="alert"
                  data-tour="provize-ke-kontrole"
                  style={{ marginBottom: 16, padding: 12, borderRadius: 12, border: "1px solid var(--warning, #f59e0b)", background: "var(--warning-soft, rgba(245,158,11,0.12))", display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}
                >
                  <div style={{ flex: "1 1 280px", fontSize: 13, color: "var(--text)", lineHeight: 1.5 }}>
                    <strong>
                      {keKontrole.length === 1 ? "1 zakázka čeká" : `${keKontrole.length} ${keKontrole.length < 5 ? "zakázky čekají" : "zakázek čeká"}`} na kontrolu.
                    </strong>{" "}
                    Vyloučené slovo sedí na položku, ve které je i jiná práce (např. „baterie + servisní čištění“), takže nejde poznat, kolik z ceny se má počítat.
                    Rozhodněte u každé, jak ji započítat – do té doby se nevyúčtuje.
                  </div>
                  <button
                    type="button"
                    style={primarni}
                    onClick={() => {
                      setFiltr("kontrola");
                      setVse(false);
                      ukazSeznam();
                    }}
                  >
                    Zkontrolovat
                  </button>
                </div>
              )}

              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
                <div style={dlazdice}>
                  <div style={{ fontSize: 12, color: "var(--muted)" }}>K vyúčtování</div>
                  <div style={{ fontSize: 20, fontWeight: 900, color: "var(--text)" }}>{kc(soucetProvize)}</div>
                  <div style={{ fontSize: 12, color: "var(--muted)" }}>
                    {kVyuctovani.length} řádků · základ {kc(soucetZaklad)}
                    {keKontrole.length > 0 && ` · ${keKontrole.length} čeká na kontrolu`}
                  </div>
                </div>
                {cekajici && cekajici.pocet > 0 && (
                  <div
                    style={dlazdice}
                    title={cekajici.podle_stavu.map((x) => `${x.stav}: ${x.pocet} × · ${kc(x.provize)}`).join("\n")}
                  >
                    <div style={{ fontSize: 12, color: "var(--muted)" }}>Čeká na vydání (odhad)</div>
                    <div style={{ fontSize: 20, fontWeight: 900, color: "var(--text)" }}>{kc(cekajici.provize)}</div>
                    <div style={{ fontSize: 12, color: "var(--muted)" }}>
                      {cekajici.pocet} nevydaných zakázek · základ {kc(cekajici.zaklad)}
                      {cekajici.s_cenou < cekajici.pocet && ` · ${cekajici.pocet - cekajici.s_cenou} zatím bez ceny`}
                    </div>
                  </div>
                )}
                <div style={dlazdice}>
                  <div style={{ fontSize: 12, color: "var(--muted)" }}>Vyúčtováno celkem</div>
                  <div style={{ fontSize: 20, fontWeight: 900, color: "var(--text)" }}>{kc(vyuctovanoCelkem)}</div>
                  <div style={{ fontSize: 12, color: "var(--muted)" }}>{data.vyuctovani.length} vyúčtování</div>
                </div>
                <div style={{ ...dlazdice, display: "flex", flexDirection: "column", gap: 8, justifyContent: "center" }}>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input value={oznaceni} onChange={(e) => setOznaceni(e.target.value)} placeholder="označení (výchozí: dnešní datum)" style={{ ...pole, flex: 1, minWidth: 0 }} />
                    <button type="button" style={primarni} disabled={pracuji || kVyuctovani.length === 0} onClick={() => setPotvrditVyuctovani(true)}>
                      Vyúčtovat
                    </button>
                  </div>
                  <button type="button" style={{ ...tlacitko, fontSize: 12, padding: "5px 10px" }} disabled={nacitam} onClick={() => nacti(serviceId, true)}>
                    {nacitam ? "Přepočítávám…" : `Přepočítat ze zakázek${n.posledni_sync_at ? ` · naposledy ${new Date(n.posledni_sync_at).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}` : ""}`}
                  </button>
                </div>
              </div>

              {vysledek && (
                <div style={{ marginBottom: 16, padding: 12, borderRadius: 12, border: "1px solid var(--accent)", background: "var(--accent-soft)", display: "flex", gap: 8, alignItems: "flex-start" }}>
                  <pre style={{ margin: 0, fontFamily: "inherit", fontSize: 13, color: "var(--text)", whiteSpace: "pre-wrap", flex: 1 }}>{vysledek}</pre>
                  <CopyButton value={vysledek} label="souhrn vyúčtování" size={14} />
                </div>
              )}

              <details style={{ marginBottom: 16, border, borderRadius: 12, padding: "10px 14px" }}>
                <summary style={{ cursor: "pointer", fontWeight: 700, fontSize: 13, color: "var(--text)" }}>Ruční položka k vyplacení</summary>
                <div style={{ fontSize: 12, color: "var(--muted)", margin: "8px 0" }}>
                  Přičíst částku, kterou ti servis dluží (zaplacené předplatné), nebo odečíst dluh (vzal jsem iPhone od servisu). Půjde do dalšího vyúčtování, nevyúčtovanou jde smazat.
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <input value={rucniCastka} onChange={(e) => setRucniCastka(e.target.value)} placeholder="Částka v Kč" inputMode="decimal" aria-label="Částka ruční položky" style={{ ...pole, width: 130 }} onKeyDown={(e) => { if (e.key === "Enter") void pridatRucni(1); }} />
                  <input value={rucniPopis} onChange={(e) => setRucniPopis(e.target.value)} placeholder="Za co (např. iPhone 13 od servisu)" aria-label="Poznámka ruční položky" maxLength={200} style={{ ...pole, flex: "1 1 220px", minWidth: 0 }} onKeyDown={(e) => { if (e.key === "Enter") void pridatRucni(1); }} />
                  <button type="button" style={primarni} disabled={rucniUklada} onClick={() => void pridatRucni(1)}>+ Připsat</button>
                  <button type="button" style={{ ...tlacitko, color: "var(--danger-text, #dc2626)" }} disabled={rucniUklada} onClick={() => void pridatRucni(-1)}>− Odečíst</button>
                </div>
              </details>

              <ProvizeStatistiky
                polozky={data.polozky}
                vyuctovani={data.vyuctovani}
                posilamMail={posilamMail}
                onMail={(id) => void posliMail(id)}
                onVyplaceno={(id, vyplaceno) => void nastavVyplaceno(id, vyplaceno)}
                onVyplacenoVse={() => setPotvrditVyplacenoVse(true)}
                onVyber={(id) => {
                  setFiltr(id);
                  setVse(false);
                  ukazSeznam();
                }}
              />

              <details ref={seznamRef} open={seznamOtevren} onToggle={(e) => setSeznamOtevren((e.currentTarget as HTMLDetailsElement).open)} style={{ marginBottom: 16 }}>
              <summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 700, color: "var(--text)", marginBottom: 10 }}>
                Řádky provizí · {zobrazene.length} {zobrazene.length === 1 ? "řádek" : zobrazene.length >= 2 && zobrazene.length <= 4 ? "řádky" : "řádků"}
              </summary>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
                <select
                  value={String(filtr)}
                  onChange={(e) => {
                    const v = e.target.value;
                    setFiltr(v === "nevyuctovane" || v === "vse" || v === "vyloucene" || v === "kontrola" ? v : Number(v));
                    setVse(false);
                  }}
                  style={pole}
                >
                  {(keKontrole.length > 0 || filtr === "kontrola") && <option value="kontrola">Ke kontrole ({keKontrole.length})</option>}
                  <option value="nevyuctovane">Nevyúčtované ({nevyuctovane.length})</option>
                  <option value="vse">Vše ({data.polozky.length})</option>
                  {(vyloucene.length > 0 || n.filtr) && <option value="vyloucene">Vyloučené opravami ({vyloucene.length})</option>}
                  {data.vyuctovani.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.oznaceni} · {v.pocet} ř. · {kc(v.soucet_provize)}
                    </option>
                  ))}
                </select>
                <input value={hledat} onChange={(e) => setHledat(e.target.value)} placeholder="Hledat číslo zakázky…" style={{ ...pole, width: 200 }} />
                {typeof filtr === "number" && (
                  <button type="button" style={{ ...tlacitko, color: "var(--danger-text, #dc2626)" }} onClick={() => setZrusit(data.vyuctovani.find((v) => v.id === filtr) ?? null)}>
                    Zrušit toto vyúčtování
                  </button>
                )}
              </div>

              <div style={{ overflowX: "auto", border, borderRadius: 12 }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                  <thead>
                    <tr style={{ textAlign: "left", color: "var(--muted)", fontSize: 12 }}>
                      {["Zakázka", "Zařízení", "Stav teď", "Základ", "Provize", "Zapsáno", "Vyúčtování", ""].map((h) => (
                        <th key={h} style={{ padding: "8px 10px", borderBottom: border, fontWeight: 600, whiteSpace: "nowrap" }}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(vse ? zobrazene : zobrazene.slice(0, 100)).map((p) => {
                      const nejasna = p.poradi === 0 && p.vyuctovani_id === null && maNejasneOpravy(p);
                      const stav = rozhodnuti(p);
                      const rozbaleno = nejasna && (stav === "ceka" || otevrene.has(p.id));
                      return (
                      <Fragment key={p.id}>
                      <tr style={{ opacity: p.vyrazeno && !p.ke_kontrole ? 0.85 : 1, background: p.ke_kontrole ? "var(--warning-soft, rgba(245,158,11,0.08))" : undefined }}>
                        <td style={{ padding: "7px 10px", borderBottom: rozbaleno ? "none" : border, fontWeight: 700, whiteSpace: "nowrap" }}>
                          {jeRucniPolozka(p.kod) ? "Ruční položka" : p.kod}
                          {p.poradi > 0 && <span style={{ marginLeft: 6, fontSize: 11, fontWeight: 600, color: "var(--accent-pismo, var(--accent))" }}>doplatek</span>}
                          {p.ke_kontrole && p.vyuctovani_id === null && (
                            <span style={{ marginLeft: 6, fontSize: 11, fontWeight: 700, color: "var(--warning-text, #b45309)" }}>ke kontrole</span>
                          )}
                        </td>
                        <td style={{ padding: "7px 10px", borderBottom: border, color: "var(--muted)", maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={(jeRucniPolozka(p.kod) ? p.poznamka : p.zarizeni) ?? undefined}>{jeRucniPolozka(p.kod) ? p.poznamka ?? "—" : p.zarizeni ?? "—"}</td>
                        <td style={{ padding: "7px 10px", borderBottom: border, color: "var(--muted)" }}>{p.stav_ted ?? p.status ?? "—"}</td>
                        <td style={{ padding: "7px 10px", borderBottom: border, whiteSpace: "nowrap" }}>
                          {kc(p.zaklad)}
                          {p.poradi === 0 && p.zaklad_plny != null && Number(p.zaklad_plny) !== Number(p.zaklad) && (
                            <span style={{ marginLeft: 6, fontSize: 11, color: "var(--muted)" }} title="Cena zakázky včetně vyloučených oprav">plná {kc(p.zaklad_plny)}</span>
                          )}
                        </td>
                        <td style={{ padding: "7px 10px", borderBottom: border, whiteSpace: "nowrap", fontWeight: 700 }}>{kc(p.provize)}</td>
                        <td style={{ padding: "7px 10px", borderBottom: border, color: "var(--muted)", whiteSpace: "nowrap" }}>{datum(p.zapsano_at)}</td>
                        <td style={{ padding: "7px 10px", borderBottom: border, color: "var(--muted)", whiteSpace: "nowrap" }}>
                          {p.vyuctovani_id !== null ? oznaceniPodleId.get(p.vyuctovani_id) ?? "ano" : jePolozkaBezZakazky(p.kod) ? "—" : p.vyrazeno ? `vyřazeno${p.poznamka ? ` (${p.poznamka})` : ""}` : "—"}
                        </td>
                        <td style={{ padding: "7px 10px", borderBottom: rozbaleno ? "none" : border, textAlign: "right" }}>
                          {p.vyuctovani_id === null && (
                            <span style={{ display: "inline-flex", gap: 6 }}>
                              {nejasna && stav !== "ceka" && (
                                <button
                                  type="button"
                                  style={{ ...tlacitko, padding: "3px 9px", fontSize: 12, fontWeight: 600 }}
                                  aria-expanded={otevrene.has(p.id)}
                                  title="Změnit, jak se zakázka započítá"
                                  onClick={() =>
                                    setOtevrene((prev) => {
                                      const s = new Set(prev);
                                      if (s.has(p.id)) s.delete(p.id);
                                      else s.add(p.id);
                                      return s;
                                    })
                                  }
                                >
                                  {otevrene.has(p.id) ? "Zavřít" : "Změnit"}
                                </button>
                              )}
                              {jeVyloucena(p) && !nejasna && (
                                <button
                                  type="button"
                                  style={{ ...tlacitko, padding: "3px 9px", fontSize: 12, fontWeight: 600 }}
                                  title={p.pocitat_vse ? "Vrátit se k základu bez vyloučených oprav" : `Započítat plnou cenu ${kc(p.zaklad_plny ?? 0)} včetně vyloučených oprav`}
                                  onClick={() => pocitatVse(p, !p.pocitat_vse)}
                                >
                                  {p.pocitat_vse ? "Zase vyloučit" : "Započítat plně"}
                                </button>
                              )}
                              {jePolozkaBezZakazky(p.kod) && (
                                <button type="button" style={{ ...tlacitko, padding: "3px 9px", fontSize: 12, fontWeight: 600 }} title="Smazat položku (ještě není vyúčtovaná)" onClick={() => void smazatRucni(p)}>
                                  Smazat
                                </button>
                              )}
                              {!jeVyloucena(p) && !nejasna && !jePolozkaBezZakazky(p.kod) && (
                                <button type="button" style={{ ...tlacitko, padding: "3px 9px", fontSize: 12, fontWeight: 600 }} onClick={() => prepniVyrazeni(p)}>
                                  {p.vyrazeno ? "Vrátit" : "Vyřadit"}
                                </button>
                              )}
                            </span>
                          )}
                        </td>
                      </tr>
                      {rozbaleno && (
                        <tr style={{ background: p.ke_kontrole ? "var(--warning-soft, rgba(245,158,11,0.08))" : "var(--panel-2)" }}>
                          <td colSpan={8} style={{ padding: "4px 10px 12px", borderBottom: border }}>
                            <RozhodnutiZakazky
                              p={p}
                              stav={stav}
                              castka={castky[p.id] ?? (p.rucni_zaklad != null ? String(p.rucni_zaklad).replace(".", ",") : "")}
                              onCastka={(v) => setCastky((prev) => ({ ...prev, [p.id]: v }))}
                              pracuji={rozhoduji === p.id}
                              onRozhodni={(volba) => void rozhodni(p, volba)}
                              tlacitko={tlacitko}
                              pole={pole}
                            />
                          </td>
                        </tr>
                      )}
                      </Fragment>
                      );
                    })}
                    {zobrazene.length === 0 && (
                      <tr>
                        <td colSpan={8} style={{ padding: 16, textAlign: "center", color: "var(--muted)" }}>
                          Žádné řádky.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {!vse && zobrazene.length > 100 && (
                <button type="button" style={{ ...tlacitko, marginTop: 10 }} onClick={() => setVse(true)}>
                  Zobrazit všech {zobrazene.length}
                </button>
              )}
              </details>
            </>
          )}
        </>
      )}

      <ConfirmDialog
        open={potvrditVyuctovani}
        title="Vyúčtovat provize"
        message={`Uzavřít ${kVyuctovani.length} řádků pod označením „${oznaceni.trim() || "dnešní datum"}“?\nVyúčtuje se vše, co od minulého vyúčtování přibylo.\nZáklad ${kc(soucetZaklad)}, provize ${kc(soucetProvize)}.\nVyúčtované řádky se už nemění – pozdější zdražení půjde do doplatku.` + (keKontrole.length > 0 ? `\n\n${keKontrole.length} zakázek čeká na kontrolu – do tohoto vyúčtování nepůjdou, dokud o nich nerozhodnete.` : "")}
        confirmLabel="Vyúčtovat"
        onConfirm={vyuctuj}
        onCancel={() => setPotvrditVyuctovani(false)}
      />
      <ConfirmDialog
        open={potvrditVyplacenoVse}
        title="Označit jako vyplacené"
        message={`Všechna vyúčtování, která ještě nejsou vyplacená (${(data?.vyuctovani ?? []).filter((v) => !v.vyplaceno_at).length}), se označí jako vyplacená s dnešním datem. Jednotlivě to jde kdykoli vrátit.`}
        confirmLabel="Označit vše"
        onConfirm={() => nastavVyplaceno(null, true)}
        onCancel={() => setPotvrditVyplacenoVse(false)}
      />
      <ConfirmDialog
        open={!!zrusit}
        title="Zrušit vyúčtování"
        message={zrusit ? `Vyúčtování ${zrusit.oznaceni} (${zrusit.pocet} řádků, ${kc(zrusit.soucet_provize)}) se smaže a řádky se vrátí mezi nevyúčtované.` : ""}
        confirmLabel="Zrušit vyúčtování"
        variant="danger"
        onConfirm={zrusVyuctovani}
        onCancel={() => setZrusit(null)}
      />
      <ConfirmDialog
        open={!!importRadky}
        title="Import z Google tabulky"
        message={importRadky ? `Načteno ${importRadky.length} řádků (${importRadky.filter((r) => r.tyden).length} vyúčtovaných v ${tydnuVImportu} týdnech, ${importRadky.filter((r) => r.priznak.toLowerCase() === "a").length} vyřazených). Co už v provizích je, zůstane beze změny.` : ""}
        confirmLabel="Importovat"
        onConfirm={importuj}
        onCancel={() => setImportRadky(null)}
      />
    </Card>
  );
}

/**
 * Rozpis nejasné zakázky a volba, jak ji započítat. Tři možnosti, protože
 * u „Výměna baterie + servisní čištění“ za 2 000 Kč jde buď o díl (bez),
 * nebo o práci (plně), nebo se cena dá rozdělit ručně (vlastní částka).
 */
function RozhodnutiZakazky({
  p,
  stav,
  castka,
  onCastka,
  pracuji,
  onRozhodni,
  tlacitko,
  pole,
}: {
  p: Polozka;
  stav: RozhodnutiProvize;
  castka: string;
  onCastka: (v: string) => void;
  pracuji: boolean;
  onRozhodni: (volba: Exclude<RozhodnutiProvize, "ceka">) => void;
  tlacitko: React.CSSProperties;
  pole: React.CSSProperties;
}) {
  const volba = (aktivni: boolean): React.CSSProperties => ({
    ...tlacitko,
    padding: "5px 10px",
    fontSize: 12,
    fontWeight: aktivni ? 800 : 600,
    background: aktivni ? "var(--accent-soft)" : "var(--panel)",
    borderColor: aktivni ? "var(--accent)" : "var(--border)",
  });
  return (
    <div style={{ display: "grid", gap: 8, fontSize: 12 }}>
      <div style={{ color: "var(--muted)" }}>
        {stav === "ceka"
          ? "Vyloučené slovo sedí na položku, ve které je i jiná práce. Jak zakázku započítat?"
          : `Rozhodnuto${p.zkontrolovano_at ? ` ${new Date(p.zkontrolovano_at).toLocaleDateString("cs-CZ")}` : ""}. Když se nejasné položky na zakázce změní, objeví se tu znovu.`}
      </div>
      {p.opravy && p.opravy.length > 0 && (
        <div style={{ display: "grid", gap: 2 }}>
          {p.opravy.map((o, i) => (
            <div key={i} style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
              <span style={{ flex: "1 1 auto", minWidth: 0, color: "var(--text)", fontWeight: o.nejasna ? 700 : 400 }}>{o.nazev || "—"}</span>
              <span style={{ whiteSpace: "nowrap", color: "var(--text)" }}>{kc(Number(o.cena) || 0)}</span>
              <span style={{ whiteSpace: "nowrap", minWidth: 110, textAlign: "right", color: o.nejasna ? "var(--warning-text, #b45309)" : "var(--muted)" }}>
                {o.nejasna ? "nejasné" : o.pocita ? "počítá se" : "nepočítá se"}
              </span>
            </div>
          ))}
        </div>
      )}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        <button type="button" style={volba(stav === "bez")} disabled={pracuji} onClick={() => onRozhodni("bez")} title="Nejasné položky se nepočítají – jako by to byl jen díl">
          Bez nich · {kc(p.zaklad_auto ?? 0)}
        </button>
        <button type="button" style={volba(stav === "plne")} disabled={pracuji} onClick={() => onRozhodni("plne")} title="Počítá se celá cena zakázky včetně vyloučených položek">
          Plně · {kc(p.zaklad_plny ?? 0)}
        </button>
        <span style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
          <input
            value={castka}
            onChange={(e) => onCastka(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onRozhodni("castka");
            }}
            placeholder="vlastní základ"
            inputMode="decimal"
            aria-label={`Vlastní základ pro ${p.kod}`}
            style={{ ...pole, width: 120, padding: "5px 8px", fontSize: 12 }}
          />
          <button type="button" style={volba(stav === "castka")} disabled={pracuji || !castka.trim()} onClick={() => onRozhodni("castka")}>
            Použít částku
          </button>
        </span>
        {pracuji && <span style={{ color: "var(--muted)" }}>Ukládám…</span>}
      </div>
    </div>
  );
}
