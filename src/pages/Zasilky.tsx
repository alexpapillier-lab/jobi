import { odebirejZmeny } from "../lib/zivyOdber";
import { useObnovaPoVypadku } from "../hooks/useObnovaPoVypadku";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, PageHeader } from "../components/ui";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { showToast } from "../components/Toast";
import { reportError } from "../lib/reportError";
import { supabase } from "../lib/supabaseClient";
import { nactiServiceConfig, subscribeServiceConfig } from "../lib/serviceSettingsSync";
import { printHtmlInBrowser } from "../lib/webPrint";
import { safeLoadCompanyData } from "../lib/companyData";
import { useBranches } from "../context/BranchContext";
import { useStatuses } from "../state/StatusesStore";
import { useIsNarrow } from "../hooks/useIsNarrow";
import { useClenoveServisu } from "../hooks/useClenoveServisu";
import { jdeZrusit, nactiNastaveniDpd, nactiObjednavkyDpd, zrusitDpd, type NastaveniDpd, type ObjednavkaDpd } from "../lib/prepravaDpd";
import { jdeZrusitPpl, jeZiva, nactiNastaveniPpl, nactiZasilkyPpl, zrusitPpl, type NastaveniPpl, type ZasilkaPpl } from "../lib/prepravaPpl";
import {
  cisloZasilky,
  htmlProtokolu,
  nactiZakazkyNaPobocce,
  nactiZakazkyPodleId,
  nactiZasilky,
  nepreveztePolozky,
  dopravceTrasy,
  normalizujNastaveniZasilek,
  odesliZasilku,
  pridejDoZasilkyVice,
  smazKoncept,
  stornujZasilku,
  subscribeZasilky,
  vytvorZasilku,
  type NastaveniZasilek,
  type Zasilka,
  type ZakazkaZasilky,
} from "../lib/zasilky";
import { chybiPriPrevzeti, filtrujZasilky, skupinyZasilek, trasyZasilek, ukolyZasilek, type FiltrSmeru, type FiltrStavu } from "../lib/zasilkyPrehled";
import { SeznamZasilek } from "./Zasilky/SeznamZasilek";
import { DetailZasilky } from "./Zasilky/DetailZasilky";
import { NovaZasilkaDialog } from "./Zasilky/NovaZasilkaDialog";
import { IkonaAuto, IkonaKrabice, IkonaPozor, IkonaPrijem, pocetZakazek } from "./Zasilky/spolecne";
import "./Zasilky/zasilky.css";
import { tr, trN } from "../i18n/preklad";

/**
 * Stránka Zásilky – modul „Přesuny mezi pobočkami“.
 *
 * Nahoře úkoly (převzít, odeslat, chybí), vlevo seznam zásilek ve
 * skupinách podle směru vůči vybrané pobočce, vpravo otevřená zásilka
 * (na mobilu místo seznamu). Odeslání a převzetí dělá databáze přes RPC.
 *
 * Načítají se jen zakázky, které stránka opravdu ukazuje: položky
 * zásilek a zakázky na pobočce odeslání otevřeného konceptu. Realtime
 * obnovuje se zpožděním a jen když je stránka vidět.
 */

const sbirejVse = (zasilky: readonly Zasilka[]) => zasilky.flatMap((z) => z.polozky.map((p) => p.ticketId));

export default function Zasilky({
  activeServiceId,
  onOpenTicket,
  aktivni = true,
  otevritZasilku = null,
}: {
  activeServiceId: string | null;
  onOpenTicket: (ticketId: string) => void;
  /** Je stránka právě vidět (zůstává připojená i na jiných stránkách). */
  aktivni?: boolean;
  /** Otevřít konkrétní zásilku (z detailu zakázky); n odliší opakovaný požadavek. */
  otevritZasilku?: { id: string; n: number } | null;
}) {
  const { branches, branchById, activeBranchId, branchForNew } = useBranches();
  const { getByKey, isFinal } = useStatuses();
  const isNarrow = useIsNarrow();
  const nazevPobocky = useCallback((id: string) => branchById(id)?.name ?? tr("jiná pobočka"), [branchById]);
  const { jmeno } = useClenoveServisu(activeServiceId, true);

  const [zasilky, setZasilky] = useState<Zasilka[]>([]);
  const [zakazky, setZakazky] = useState<Map<string, ZakazkaZasilky>>(new Map());
  const [objednavkyDpd, setObjednavkyDpd] = useState<Map<string, ObjednavkaDpd>>(new Map());
  const [dpd, setDpd] = useState<NastaveniDpd | null>(null);
  const [zasilkyPpl, setZasilkyPpl] = useState<Map<string, ZasilkaPpl>>(new Map());
  const [ppl, setPpl] = useState<NastaveniPpl | null>(null);
  /* Nastavení → Přesuny mezi pobočkami: stavy „může jet domů“, dopravce podle trasy. */
  const [nastaveni, setNastaveni] = useState<NastaveniZasilek>(() => normalizujNastaveniZasilek(undefined));
  const stavyDomu = nastaveni.stavyDomu;
  const [nacitam, setNacitam] = useState(true);
  /** Poslední načtení selhalo – prázdný seznam pak neznamená, že zásilky nejsou. */
  const [nenacteno, setNenacteno] = useState(false);
  const [verze, setVerze] = useState(0);

  const [stav, setStav] = useState<FiltrStavu>("aktivni");
  const [smer, setSmer] = useState<FiltrSmeru>("vse");
  const [trasa, setTrasa] = useState("");
  const [dotaz, setDotaz] = useState("");
  const [jenChybi, setJenChybi] = useState(false);
  const [otevrenaId, setOtevrenaId] = useState<string | null>(null);

  const [novaOtevrena, setNovaOtevrena] = useState(false);
  const [zauzlovano, setZauzlovano] = useState(false);
  const [potvrditSmazani, setPotvrditSmazani] = useState(false);
  const [potvrditStorno, setPotvrditStorno] = useState(false);
  /* Prázdná zásilka (díly, nářadí, dokumenty) jde odeslat, ale až po potvrzení. */
  const [potvrditPrazdnou, setPotvrditPrazdnou] = useState(false);

  /* Pro který servis už je nastavení dopravce načtené. Po výpadku zůstane
     prázdné a zkusí se to při dalším načtení zásilek – jinak by objednání
     u dopravce zmizelo, dokud se stránka neotevře znovu. */
  const dopravciNacteni = useRef<{ dpd?: string; ppl?: string }>({});

  /* Při přepnutí servisu začít načisto. */
  useEffect(() => {
    setZasilky([]);
    setZakazky(new Map());
    setObjednavkyDpd(new Map());
    setZasilkyPpl(new Map());
    setOtevrenaId(null);
    setNacitam(true);
    setNenacteno(false);
    setDpd(null);
    setPpl(null);
    setNastaveni(normalizujNastaveniZasilek(undefined));
    dopravciNacteni.current = {};
  }, [activeServiceId]);

  useEffect(() => {
    if (!activeServiceId) return;
    let zruseno = false;
    void nactiServiceConfig(activeServiceId).then((r) => {
      if (!zruseno && r.stav === "ok") setNastaveni(normalizujNastaveniZasilek(r.config));
    });
    const odhlasit = subscribeServiceConfig(activeServiceId, (config) => setNastaveni(normalizujNastaveniZasilek(config)), "zasilky-stranka");
    return () => { zruseno = true; odhlasit(); };
  }, [activeServiceId]);

  /* Zakázky už načtené (mapa) – načítání doplní jen chybějící a ty v živých zásilkách. */
  const zakazkyRef = useRef(zakazky);
  useEffect(() => { zakazkyRef.current = zakazky; }, [zakazky]);

  const servisRef = useRef(activeServiceId);
  useEffect(() => { servisRef.current = activeServiceId; }, [activeServiceId]);

  const nactiDopravce = useCallback((servis: string) => {
    const hotovo = dopravciNacteni.current;
    if (hotovo.dpd !== servis) {
      void nactiNastaveniDpd(servis).then((n) => { if (servisRef.current === servis) { dopravciNacteni.current.dpd = servis; setDpd(n); } }, () => undefined);
    }
    if (hotovo.ppl !== servis) {
      void nactiNastaveniPpl(servis).then((n) => { if (servisRef.current === servis) { dopravciNacteni.current.ppl = servis; setPpl(n); } }, () => undefined);
    }
  }, []);

  const nacti = useCallback(async () => {
    if (!activeServiceId || !supabase) return;
    const servis = activeServiceId;
    nactiDopravce(servis);
    try {
      const z = await nactiZasilky(servis);
      const zive = new Set(sbirejVse(z.filter((x) => x.status === "draft" || x.status === "sent")));
      const chybi = sbirejVse(z).filter((id) => zive.has(id) || !zakazkyRef.current.has(id));
      const [nove, dpdMapa, pplMapa] = await Promise.all([
        nactiZakazkyPodleId(servis, chybi),
        // Když objednávky dopravců selžou, zásilky se ukážou i bez nich a zůstane poslední známý stav
        // (prázdná mapa by z objednané zásilky udělala neobjednanou).
        nactiObjednavkyDpd(servis).catch(() => null),
        nactiZasilkyPpl(servis).catch(() => null),
      ]);
      if (servisRef.current !== servis) return; // odpověď předchozího servisu
      setZasilky(z);
      setZakazky((prev) => { const m = new Map(prev); for (const t of nove) m.set(t.id, t); return m; });
      if (dpdMapa) setObjednavkyDpd(dpdMapa);
      if (pplMapa) setZasilkyPpl(pplMapa);
      setVerze((v) => v + 1);
      setNenacteno(false);
    } catch (error) {
      if (servisRef.current !== servis) return;
      setNenacteno(true);
      reportError({ code: "zasilky.load_failed", error, userMessage: tr("Zásilky se nepodařilo načíst."), source: "Zasilky", serviceId: servis });
    } finally {
      if (servisRef.current === servis) setNacitam(false);
    }
  }, [activeServiceId, nactiDopravce]);

  /* Realtime: obnovit se zpožděním (dávka změn = jedno načtení) a jen když
     je stránka vidět; jinak si poznamenat a načíst po návratu. */
  const aktivniRef = useRef(aktivni);
  useEffect(() => { aktivniRef.current = aktivni; }, [aktivni]);
  const zastarale = useRef(false);
  const casovac = useRef<ReturnType<typeof setTimeout> | null>(null);
  const naplanuj = useCallback(() => {
    if (!aktivniRef.current) { zastarale.current = true; return; }
    if (casovac.current) clearTimeout(casovac.current);
    casovac.current = setTimeout(() => { casovac.current = null; void nacti(); }, 500);
  }, [nacti]);

  useEffect(() => {
    void nacti();
    if (!activeServiceId || !supabase) return;
    const odhlasit = subscribeZasilky(activeServiceId, naplanuj);
    // Zakázky se mění i mimo zásilky (stav, přesun pobočky).
    const odhlasitZakazky = odebirejZmeny(`zasilky-tickets:${activeServiceId}`, (kanal) =>
      kanal.on("postgres_changes", { event: "*", schema: "public", table: "tickets", filter: `service_id=eq.${activeServiceId}` }, naplanuj), naplanuj);
    return () => {
      odhlasit();
      odhlasitZakazky();
      if (casovac.current) clearTimeout(casovac.current);
    };
  }, [activeServiceId, nacti, naplanuj]);

  useEffect(() => {
    if (aktivni && zastarale.current) { zastarale.current = false; void nacti(); }
  }, [aktivni, nacti]);

  const otevrena = useMemo(() => zasilky.find((z) => z.id === otevrenaId) ?? null, [zasilky, otevrenaId]);

  /* Zakázky na pobočce odeslání otevřeného konceptu (nabídka a skener). */
  const [kandidati, setKandidati] = useState<ZakazkaZasilky[]>([]);
  const konceptOdkud = otevrena?.status === "draft" ? otevrena.fromBranchId : null;
  useEffect(() => {
    if (!activeServiceId || !konceptOdkud) { setKandidati([]); return; }
    let zruseno = false;
    nactiZakazkyNaPobocce(activeServiceId, konceptOdkud)
      .then((r) => { if (!zruseno) setKandidati(r); })
      .catch((error) => reportError({ code: "zasilky.candidates_failed", error, userMessage: tr("Zakázky na pobočce se nepodařilo načíst."), source: "Zasilky", serviceId: activeServiceId }));
    return () => { zruseno = true; };
  }, [activeServiceId, konceptOdkud, verze]);
  /* Položky konceptu znát i když nejsou mezi kandidáty (nová položka ze skeneru). */
  const zakazkyVse = useMemo(() => {
    if (kandidati.length === 0) return zakazky;
    const m = new Map(zakazky);
    for (const t of kandidati) if (!m.has(t.id)) m.set(t.id, t);
    return m;
  }, [zakazky, kandidati]);

  /* Otevření konkrétní zásilky odkazem (z detailu zakázky). */
  const vyrizenyOdkaz = useRef<number | null>(null);
  useEffect(() => {
    if (!otevritZasilku || vyrizenyOdkaz.current === otevritZasilku.n || nacitam) return;
    const z = zasilky.find((x) => x.id === otevritZasilku.id);
    vyrizenyOdkaz.current = otevritZasilku.n;
    if (!z) { showToast(tr("Zásilku se nepodařilo najít."), "error"); return; }
    setDotaz(""); setTrasa(""); setSmer("vse"); setJenChybi(false);
    setStav(z.status === "draft" || z.status === "sent" ? "aktivni" : z.status);
    setOtevrenaId(z.id);
  }, [otevritZasilku, zasilky, nacitam]);

  /* „Naše“ pobočka pro k nám / od nás = vybraná v liště; bez ní se směr nerozlišuje
     (stejně jako číslo u Zásilek v navigaci, které pak počítá všechny zásilky na cestě). */
  const mojePobocka = activeBranchId ?? null;
  useEffect(() => { if (!mojePobocka) setSmer("vse"); }, [mojePobocka]);

  const infoZakazky = useCallback((id: string) => zakazky.get(id), [zakazky]);
  const vyfiltrovane = useMemo(() => {
    const r = filtrujZasilky(zasilky, { stav, smer, trasa, dotaz, mojePobocka }, infoZakazky, nazevPobocky);
    return jenChybi ? r.filter(chybiPriPrevzeti) : r;
  }, [zasilky, stav, smer, trasa, dotaz, mojePobocka, infoZakazky, nazevPobocky, jenChybi]);
  const skupiny = useMemo(() => skupinyZasilek(vyfiltrovane, mojePobocka), [vyfiltrovane, mojePobocka]);
  const pocty = useMemo(() => {
    const p = (s: string) => zasilky.filter((z) => z.status === s).length;
    return { aktivni: p("draft") + p("sent"), draft: p("draft"), sent: p("sent"), received: p("received"), cancelled: p("cancelled") };
  }, [zasilky]);
  const trasy = useMemo(() => trasyZasilek(zasilky), [zasilky]);
  const ukoly = useMemo(() => ukolyZasilek(zasilky, mojePobocka), [zasilky, mojePobocka]);

  const akce = useCallback(async (co: () => Promise<void>, hotovo?: string): Promise<boolean> => {
    if (zauzlovano) return false;
    setZauzlovano(true);
    try {
      await co();
      if (hotovo) showToast(hotovo, "success");
      await nacti();
      return true;
    } catch (error) {
      reportError({ code: "zasilky.action_failed", error, userMessage: error instanceof Error ? error.message : tr("Akce se nepodařila."), source: "Zasilky", serviceId: activeServiceId });
      return false;
    } finally {
      setZauzlovano(false);
    }
  }, [zauzlovano, nacti, activeServiceId]);

  const otevrit = (id: string) => {
    setOtevrenaId(id);
    if (isNarrow) window.scrollTo({ top: 0 });
  };

  const zalozit = async (v: { odkud: string; kam: string; pridat: string[] }) => {
    if (!activeServiceId) return;
    const nova: { id: string | null } = { id: null };
    const ok = await akce(async () => {
      const z = await vytvorZasilku({ serviceId: activeServiceId, fromBranchId: v.odkud, toBranchId: v.kam });
      nova.id = z.id;
      if (v.pridat.length > 0) await pridejDoZasilkyVice(z.id, v.pridat);
    }, v.pridat.length > 0 ? tr("Zásilka založena, přidáno: {zakazky}.", { zakazky: pocetZakazek(v.pridat.length) }) : tr("Zásilka založena."));
    if (nova.id) {
      setNovaOtevrena(false);
      if (stav !== "aktivni" && stav !== "draft") setStav("aktivni");
      setDotaz(""); setTrasa(""); setJenChybi(false);
      otevrit(nova.id);
    } else if (!ok) {
      setNovaOtevrena(false);
    }
  };

  const tiskProtokolu = async (z: Zasilka) => {
    const firma = safeLoadCompanyData();
    const html = htmlProtokolu(z, {
      nazevPobocky,
      servis: firma?.name || undefined,
      zakazky: z.polozky.map((p) => {
        const t = zakazkyVse.get(p.ticketId);
        return { ticketId: p.ticketId, code: t?.code ?? "?", device: t?.title ?? "", customer: t?.customerName ?? "", serial: t?.serial || undefined };
      }),
    });
    try {
      await printHtmlInBrowser(html);
    } catch (error) {
      reportError({ code: "zasilky.print_failed", error, userMessage: tr("Protokol se nepodařilo vytisknout."), source: "Zasilky", serviceId: activeServiceId });
    }
  };

  const filtrUkolu = (co: "prevzit" | "odeslat" | "chybi") => {
    setDotaz(""); setTrasa("");
    if (co === "prevzit") { setStav("sent"); setSmer(mojePobocka ? "k_nam" : "vse"); setJenChybi(false); }
    if (co === "odeslat") { setStav("draft"); setSmer(mojePobocka ? "od_nas" : "vse"); setJenChybi(false); }
    if (co === "chybi") { setStav("sent"); setSmer(mojePobocka ? "k_nam" : "vse"); setJenChybi(true); }
  };
  const ukolZapnuty = (co: "prevzit" | "odeslat" | "chybi") =>
    !dotaz && !trasa && (co === "chybi" ? jenChybi : !jenChybi) &&
    (co === "odeslat" ? stav === "draft" && smer === (mojePobocka ? "od_nas" : "vse") : stav === "sent" && smer === (mojePobocka ? "k_nam" : "vse"));

  const dpdOtevrene = otevrena ? objednavkyDpd.get(otevrena.id) ?? null : null;
  const dpdZive = dpdOtevrene && dpdOtevrene.status !== "cancelled" ? dpdOtevrene : null;
  const pplOtevrene = otevrena ? zasilkyPpl.get(otevrena.id) ?? null : null;
  const pplZive = pplOtevrene && jeZiva(pplOtevrene) ? pplOtevrene : null;
  const vychoziOdkud = activeBranchId ?? branchForNew?.id ?? branches[0]?.id ?? "";
  const malo = branches.length < 2;

  useObnovaPoVypadku("zasilky", nenacteno && zasilky.length === 0, () => void nacti());

  const prazdnySeznam = (() => {
    if (nenacteno && zasilky.length === 0) {
      return (
        <div className="zs-prazdne">
          <div className="zs-prazdne__nadpis">{tr("Zásilky se nepodařilo načíst")}</div>
          <p>{tr("Nezmizely, jen se k nim teď aplikace nedostala. Zkontrolujte připojení.")}</p>
          <Button size="sm" variant="soft" onClick={() => { setNacitam(true); void nacti(); }}>{tr("Zkusit znovu")}</Button>
        </div>
      );
    }
    const filtrovano = !!dotaz || !!trasa || smer !== "vse" || jenChybi;
    if (filtrovano) {
      return (
        <div className="zs-prazdne">
          <div className="zs-prazdne__nadpis">{tr("Nic neodpovídá filtru")}</div>
          <Button size="sm" variant="soft" onClick={() => { setDotaz(""); setTrasa(""); setSmer("vse"); setJenChybi(false); }}>{tr("Zrušit filtry")}</Button>
        </div>
      );
    }
    const texty: Record<FiltrStavu, [string, string]> = {
      aktivni: [tr("Nic není rozpracované"), tr("Žádný koncept ani zásilka na cestě. Novou zásilku založíte tlačítkem nahoře.")],
      draft: [tr("Žádný koncept"), tr("Koncept vznikne tlačítkem + Nová zásilka nebo z detailu zakázky (karta Kde je zakázka).")],
      sent: [mojePobocka ? tr("K vám ani od vás nic nejede") : tr("Nic není na cestě"), tr("Až některá pobočka zásilku odešle, objeví se tady a u Zásilek v navigaci uvidíte číslo.")],
      received: [tr("Zatím žádná převzatá zásilka"), tr("Převzaté zásilky tu zůstanou pro dohledání.")],
      cancelled: [tr("Žádná stornovaná zásilka"), ""],
    };
    const [nadpis, text] = texty[stav];
    return (
      <div className="zs-prazdne">
        <span className="zs-prazdne__ikona"><IkonaAuto size={32} /></span>
        <div className="zs-prazdne__nadpis">{nadpis}</div>
        {text && <p>{text}</p>}
      </div>
    );
  })();

  const detail = otevrena ? (
    <DetailZasilky
      key={otevrena.id}
      z={otevrena}
      serviceId={activeServiceId}
      zakazky={zakazkyVse}
      kandidati={kandidati}
      nazevPobocky={nazevPobocky}
      jmeno={jmeno}
      stavZakazky={getByKey}
      jeHotova={isFinal}
      stavyDomu={stavyDomu}
      zaneprazdneno={zauzlovano}
      akce={akce}
      dpd={dpd}
      dpdObjednavka={dpdOtevrene}
      ppl={ppl}
      pplZasilka={pplOtevrene}
      pobockaMaSvozPpl={!!branchById(otevrena.fromBranchId)?.pplSvoz}
      dopravceTrasy={dopravceTrasy(nastaveni, otevrena.fromBranchId, otevrena.toBranchId)}
      onNacti={() => void nacti()}
      onOpenTicket={onOpenTicket}
      onProtokol={() => void tiskProtokolu(otevrena)}
      onOdeslat={() => (otevrena.polozky.length === 0 ? setPotvrditPrazdnou(true) : void akce(() => odesliZasilku(otevrena.id), tr("Zásilka odeslána.")))}
      onSmazat={() => setPotvrditSmazani(true)}
      onStorno={() => setPotvrditStorno(true)}
      onZpet={isNarrow ? () => setOtevrenaId(null) : undefined}
    />
  ) : null;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {!(isNarrow && otevrena) && (
        <PageHeader
          title={tr("Zásilky")}
          subtitle={mojePobocka
            ? tr("Zakázky na cestě mezi pobočkami. „K nám“ a „od nás“ se počítá vůči pobočce {pobocka}.", { pobocka: nazevPobocky(mojePobocka) })
            : tr("Zakázky na cestě mezi pobočkami. Pro rozlišení „k nám“ a „od nás“ vyberte pobočku v liště nahoře.")}
          actions={!malo ? <Button data-tour="zasilky-nova" variant="primary" onClick={() => setNovaOtevrena(true)} disabled={zauzlovano}>{tr("+ Nová zásilka")}</Button> : undefined}
        />
      )}

      {malo && zasilky.length === 0 && !nacitam && !nenacteno ? (
        <div className="zs-panel">
          <div className="zs-prazdne">
            <span className="zs-prazdne__ikona"><IkonaAuto size={36} /></span>
            <div className="zs-prazdne__nadpis">{tr("Zásilky potřebují aspoň dvě pobočky")}</div>
            <p>{tr("Zásilkou posíláte zakázky z jedné pobočky na druhou – na opravu a zpátky. Aplikace pak ví, kde zařízení fyzicky je.")}</p>
            <Button variant="primary" onClick={() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "service_branches" } }))}>{tr("Přidat pobočku")}</Button>
          </div>
        </div>
      ) : isNarrow && otevrena ? (
        detail
      ) : (
        <>
          <div className="zs-ukoly" data-tour="zasilky-ukoly">
            <button type="button" className={`zs-ukol${ukoly.kPrevzeti > 0 ? " zs-ukol--hot" : ""}`} aria-pressed={ukolZapnuty("prevzit")} disabled={ukoly.kPrevzeti === 0} onClick={() => filtrUkolu("prevzit")}>
              <span className="zs-ukol__ikona"><IkonaPrijem /></span>
              <span><span className="zs-ukol__cislo" style={{ display: "block" }}>{ukoly.kPrevzeti}</span><span className="zs-ukol__text">{mojePobocka ? tr("jede k nám – převzít") : tr("na cestě – převzít")}</span></span>
            </button>
            <button type="button" className="zs-ukol" aria-pressed={ukolZapnuty("odeslat")} disabled={ukoly.koncepty === 0} onClick={() => filtrUkolu("odeslat")}>
              <span className="zs-ukol__ikona"><IkonaKrabice /></span>
              <span><span className="zs-ukol__cislo" style={{ display: "block" }}>{ukoly.koncepty}</span><span className="zs-ukol__text">{trN(ukoly.koncepty, "koncept čeká na odeslání", "konceptů čeká na odeslání", "konceptů čeká na odeslání")}</span></span>
            </button>
            <button type="button" className={`zs-ukol${ukoly.chybi > 0 ? " zs-ukol--warn" : ""}`} aria-pressed={ukolZapnuty("chybi")} disabled={ukoly.chybi === 0} onClick={() => filtrUkolu("chybi")}>
              <span className="zs-ukol__ikona"><IkonaPozor /></span>
              <span><span className="zs-ukol__cislo" style={{ display: "block" }}>{ukoly.chybi}</span><span className="zs-ukol__text">{trN(ukoly.chybi, "zásilce něco chybí při převzetí", "zásilkám něco chybí při převzetí", "zásilkám něco chybí při převzetí")}</span></span>
            </button>
          </div>

          <div className="zs-rozlozeni">
            <SeznamZasilek
              skupiny={skupiny}
              pocty={pocty}
              stav={stav}
              onStav={(v) => { setStav(v); setJenChybi(false); }}
              smer={smer}
              onSmer={setSmer}
              trasa={trasa}
              onTrasa={setTrasa}
              trasy={trasy}
              dotaz={dotaz}
              onDotaz={setDotaz}
              mojePobocka={mojePobocka}
              otevrenaId={otevrenaId}
              onOtevrit={otevrit}
              nacitam={nacitam}
              nazevPobocky={nazevPobocky}
              objednavkyDpd={objednavkyDpd}
              zasilkyPpl={zasilkyPpl}
              prazdne={prazdnySeznam}
            />
            {!isNarrow && (
              detail ?? (
                <div className="zs-panel">
                  <div className="zs-prazdne">
                    <span className="zs-prazdne__ikona"><IkonaKrabice /></span>
                    <div className="zs-prazdne__nadpis">{tr("Vyberte zásilku vlevo")}</div>
                    <p>{tr("Nebo založte novou: vyberete odkud a kam, přidáte zakázky (třeba čtečkou čárových kódů), vytisknete předávací protokol a odešlete.")}</p>
                  </div>
                </div>
              )
            )}
          </div>
        </>
      )}

      <NovaZasilkaDialog
        open={novaOtevrena}
        serviceId={activeServiceId}
        branches={branches}
        vychoziOdkud={vychoziOdkud}
        zasilky={zasilky}
        nazevPobocky={nazevPobocky}
        stavyDomu={stavyDomu}
        zaneprazdneno={zauzlovano}
        onZavrit={() => setNovaOtevrena(false)}
        onOtevrit={(id) => { setNovaOtevrena(false); setStav("aktivni"); setDotaz(""); setTrasa(""); setJenChybi(false); otevrit(id); }}
        onZalozit={(v) => void zalozit(v)}
      />

      <ConfirmDialog
        open={potvrditSmazani}
        title={tr("Smazat koncept zásilky?")}
        message={tr("Zakázky v něm zůstanou, kde jsou – koncept se jich nedotýká.")}
        confirmLabel={tr("Smazat")}
        onCancel={() => setPotvrditSmazani(false)}
        onConfirm={async () => {
          setPotvrditSmazani(false);
          if (!otevrena) return;
          await akce(() => smazKoncept(otevrena.id), tr("Koncept smazán."));
          setOtevrenaId(null);
        }}
      />
      <ConfirmDialog
        open={potvrditPrazdnou}
        title={otevrena ? tr("Odeslat zásilku {cislo} bez zakázek?", { cislo: cisloZasilky(otevrena) }) : tr("Odeslat prázdnou zásilku?")}
        message={tr("Zásilka nemá žádné zakázky – hodí se, když vezete díly, nářadí nebo dokumenty. Co v ní je, napište do poznámky. Cílová pobočka pak jen potvrdí převzetí.")}
        confirmLabel={tr("Odeslat")}
        onCancel={() => setPotvrditPrazdnou(false)}
        onConfirm={async () => {
          setPotvrditPrazdnou(false);
          if (!otevrena) return;
          await akce(() => odesliZasilku(otevrena.id), tr("Zásilka odeslána."));
        }}
      />
      <ConfirmDialog
        open={potvrditStorno}
        title={otevrena ? tr("Stornovat zásilku {cislo}?", { cislo: cisloZasilky(otevrena) }) : tr("Stornovat zásilku?")}
        message={otevrena
          ? [
              tr("Nepřevzaté zakázky ({pocet}) se vrátí na pobočku {pobocka}, odkud zásilka vyjela. Už převzaté zůstanou, kde jsou. Zásilka zůstane v přehledu jako stornovaná.", { pocet: nepreveztePolozky(otevrena).length, pobocka: nazevPobocky(otevrena.fromBranchId) }),
              dpdZive && (!jdeZrusit(dpdZive) ? tr("Balík DPD už je na cestě – jeho vrácení řešte s DPD.") : dpdZive.pickupOrderId ? tr("Objednaná přeprava DPD se zruší i se svozem.") : tr("Objednaná přeprava DPD se zruší.")),
              pplZive && (jdeZrusitPpl(pplZive) ? tr("Zásilka PPL se u PPL stornuje.") : tr("PPL už zásilku převzalo – její vrácení řešte s PPL.")),
            ].filter(Boolean).join(" ")
          : ""}
        confirmLabel={tr("Stornovat")}
        // Anglicky by vedle sebe stálo dvakrát „Cancel“.
        cancelLabel={tr("Zrušit", undefined, "zpět")}
        onCancel={() => setPotvrditStorno(false)}
        onConfirm={async () => {
          setPotvrditStorno(false);
          if (!otevrena) return;
          await akce(async () => {
            // Nejdřív DPD: když zrušení svozu selže, zásilka zůstane, jak byla.
            const varovani = dpdZive && jdeZrusit(dpdZive) ? await zrusitDpd(otevrena.id) : null;
            if (pplZive && jdeZrusitPpl(pplZive)) await zrusitPpl(otevrena.id);
            await stornujZasilku(otevrena.id);
            if (varovani) showToast(varovani, "error");
          }, tr("Zásilka stornována."));
          setStav("cancelled");
        }}
      />
    </div>
  );
}
