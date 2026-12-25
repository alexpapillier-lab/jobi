/**
 * Okno „Nová zakázka“ (příjem): portál do body s pozadím, lepivou hlavičkou
 * s výběrem pobočky, kartou Zákazník (našeptávač, telefon s dohledáním
 * zákazníka, další údaje), kartou Zařízení (NovaZakazkaZarizeni), sbalenými
 * dalšími údaji (přijímací fotky, QR focení) a lepivou patičkou.
 *
 * Vyneseno z Orders.tsx beze změny obsahu; stav konceptu, ověření a založení
 * zakázky drží kontejner a přicházejí jako props. Okno je vždy namontované
 * (jen se skrývá), takže rozepsané údaje přežijí zavření.
 */
import { UpozorneniIco } from "../../components/UpozorneniIco";
import type { TypZarizeni } from "../../../supabase/functions/_shared/obory";
import type { DeviceOptions } from "../../lib/deviceOptions";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { useHlaskyPodHlavickou } from "../../hooks/useHlaskyPodHlavickou";
import { VyberFirmy } from "../../components/orders/VyberFirmy";
import type { Firma } from "../../lib/firmy";
import { zarizeniNeurcene, type VysledekVyberu } from "../../lib/firmyPravidla";
import { createPortal } from "react-dom";
import { Button } from "../../components/ui";
import { SectionHeading } from "../../components/SectionHeading";
import { CameraIcon, ChevronDownIcon, DeviceIcon, SearchIcon, UserIcon, XIcon } from "../../components/icons";
import { ZapujckaKarta } from "../../components/orders/ZapujckaKarta";
import { CustomerAutocomplete, type CustomerMatch } from "../../components/orders";
import { FotkaZakazky } from "../../components/FotkaZakazky";
import { VyberFotek } from "../../components/orders/VyberFotek";
import { showToast } from "../../components/Toast";
import { supabase, supabaseUrl, supabaseAnonKey, supabaseFetch } from "../../lib/supabaseClient";
import { normalizePhone } from "../../lib/phone";
import { normalizeError } from "../../utils/errorNormalizer";
import { popisDoOdkazu } from "../../lib/diagnosticPhotoWatermark";
import { BARVA_SEKCE, stylSekce } from "../../lib/sekceDetailu";
import type { Branch } from "../../lib/branches";
import type { DeviceRepair } from "../../lib/catalogStorage";
import type { KdyOdmenyText, PravidloOdmeny } from "../../lib/odmeny";
import type { PrednastavenaSleva } from "../../lib/prednastaveneSlevy";
import type { Aktor, NahradniZarizeni } from "../../lib/zapujcka";
import type { SkrytelnaSekce } from "../../lib/sekceDetailu";
import type { ModelWithHierarchy, NewOrderDraft, ShodaZakaznika, TicketEx } from "./typy";
import { formatIco, formatPhoneNumber, formatZipCode } from "./formatovani";
import { border, borderError, card, fieldLabel, fieldHint, fieldMuted, subHeading, baseFieldInput, baseFieldTextArea } from "./styly";
import { NovaZakazkaZarizeni } from "./NovaZakazkaZarizeni";
import { useNavrhTerminu } from "./hooks/useNavrhTerminu";
import { useNazevServisuProSms } from "../../lib/smsNahled";
import { DRUHY_SOUHLASU, NAZEV_DRUHU, zneniSouhlasu } from "../../../supabase/functions/_shared/smsSouhlas";
import { useDotazeniZakazek } from "./hooks/useDotazeniZakazek";
import { loadServiceConfig } from "../../lib/serviceSettingsSync";
import { druhyKZaskrtnuti, jeRecenzePredvyplnena, platneSouhlasy, predemZaskrtnuteDruhy, sPredvyplnenymiSouhlasy, souhlasyPredvyplnit, zneniPredvyplnene } from "../../lib/souhlasyPriPrijmu";
import { normalizeE164 } from "../../../supabase/functions/_shared/sms";
import { krokyPrijmu } from "./krokyPrijmu";
import { useNovyVzhled } from "../../theme/useNovyVzhled";
import { CheckIcon } from "../../components/icons";
import { tr, trD } from "../../i18n/preklad";
import { jazyk } from "../../i18n/jazyk";
import { datumText } from "../../i18n/format";
import { Tr } from "../../i18n/Tr";

const ZADNE_SOUHLASY: ReturnType<typeof platneSouhlasy> = {};

type Props = {
  /** Typy zařízení a jejich pole (config.typyZarizeni). */
  typyZarizeni: TypZarizeni[];
  /** Nabídka stavu zařízení a příslušenství servisu (config.deviceOptions). */
  moznostiZarizeni: DeviceOptions;
  isNewOpen: boolean;
  setIsNewOpen: React.Dispatch<React.SetStateAction<boolean>>;
  newDraft: NewOrderDraft;
  setNewDraft: React.Dispatch<React.SetStateAction<NewOrderDraft>>;
  isNarrow: boolean;
  naTelefonu: boolean;
  activeServiceId: string | null;
  serviceName: string | null;
  hasBranches: boolean;
  branches: Branch[];
  branchForNew: Branch | null;
  /** Další firmy servisu (Nastavení → Firmy); prázdné = výběr se neukáže. */
  firmy: Firma[];
  nazevHlavniFirmy: string;
  /** Náhled firmy podle pravidel (Nastavení → Firmy); bez zapnutých pravidel undefined. Rozhoduje server. */
  firmaPodlePravidel?: (dev: { label: string; predani: string | null }) => VysledekVyberu;
  closeNewOrder: () => void;
  discardNewOrder: () => void;
  createTicket: () => void;
  /** Založení právě běží – tlačítko je vypnuté, aby nevznikla zakázka dvakrát. */
  zakladaSe?: boolean;
  canCreate: boolean;
  submitAttempted: boolean;
  createBlockedReason: string | null;
  errors: Record<string, string>;
  showError: (field: string) => boolean;
  showDeviceError: (idx: number) => boolean;
  newOrderBodyRef: React.MutableRefObject<HTMLDivElement | null>;
  newOrderPhotosBeforeInputRef: React.RefObject<HTMLInputElement | null>;
  /** Telefon je povinný (customerPhoneRequired). */
  customerPhoneRequired: boolean;
  searchCustomers: (q: string) => Promise<CustomerMatch[]>;
  applyCustomerMatch: (m: CustomerMatch & { ico?: string | null; address_street?: string | null; address_zip?: string | null; note?: string | null }) => void;
  lookupCustomer: (phone?: string, name?: string) => Promise<void>;
  matchedCustomer: ShodaZakaznika | null;
  setMatchedCustomer: React.Dispatch<React.SetStateAction<ShodaZakaznika | null>>;
  customerMatchDecision: "undecided" | "accepted" | "rejected";
  setCustomerMatchDecision: React.Dispatch<React.SetStateAction<"undecided" | "accepted" | "rejected">>;
  lastLookupPhoneNormRef: React.MutableRefObject<string | null>;
  phoneLookupDebounceTimerRef: React.MutableRefObject<NodeJS.Timeout | null>;
  newOrderMoreOpen: boolean;
  setNewOrderMoreOpen: React.Dispatch<React.SetStateAction<boolean>>;
  newOrderCustomerMoreOpen: boolean;
  setNewOrderCustomerMoreOpen: React.Dispatch<React.SetStateAction<boolean>>;
  newOrderDeviceMoreOpen: boolean;
  setNewOrderDeviceMoreOpen: React.Dispatch<React.SetStateAction<boolean>>;
  expandedDeviceIdx: number;
  setExpandedDeviceIdx: React.Dispatch<React.SetStateAction<number>>;
  modelsWithHierarchy: ModelWithHierarchy[];
  repairsForDeviceLabel: (label: string | undefined | null) => DeviceRepair[];
  dalsiOprava: Record<number, { name: string; price: string }>;
  setDalsiOprava: React.Dispatch<React.SetStateAction<Record<number, { name: string; price: string }>>>;
  addManualPlannedRepair: (idx: number, nazev: string, cenaText: string) => boolean;
  catalogShowAll: Record<number, boolean>;
  setCatalogShowAll: React.Dispatch<React.SetStateAction<Record<number, boolean>>>;
  togglePlannedRepair: (idx: number, repair: DeviceRepair) => void;
  removePlannedRepair: (idx: number, id: string) => void;
  nastavPlannedNabidnuto: (idx: number, id: string, nabidnuto: boolean) => void;
  pravidlaOdmen: PravidloOdmeny[];
  kdyOdmen: KdyOdmenyText;
  prednastaveneSlevy: PrednastavenaSleva[];
  cloudTickets: TicketEx[];
  /** Serverové stránkování: dotáhne zakázky k hledanému textu (jinak chybí). */
  dotahniZakazky?: (hledani: string) => Promise<void>;
  /** Fotky z telefonu k rozepsanému příjmu (QR focení ke konceptu). */
  draftCapturePreviewUrls: string[];
  setDraftCapturePreviewUrls: React.Dispatch<React.SetStateAction<string[]>>;
  setDraftCaptureLiveCount: React.Dispatch<React.SetStateAction<number>>;
  draftCaptureTokenRef: React.MutableRefObject<string | null>;
  setCaptureQRItems: React.Dispatch<React.SetStateAction<Array<{ deviceLabel: string; url: string }> | null>>;
  captureQRLoading: boolean;
  setCaptureQRLoading: React.Dispatch<React.SetStateAction<boolean>>;
  /** Seznam náhradních zařízení servisu (Nastavení → Zakázky) a co je právě půjčené – pro výběr zápůjčky už při příjmu. */
  nahradniZarizeni: NahradniZarizeni[];
  pujceneKusy: { id: string; code: string | null; katalogId: string }[];
  /** Přihlášený uživatel – do zápůjčky se uloží jako ten, kdo půjčil. */
  aktor?: Aktor | null;
  skryteSekce: Set<SkrytelnaSekce>;
};

export function NovaZakazkaPanel({
  typyZarizeni,
  moznostiZarizeni,
  isNewOpen,
  setIsNewOpen,
  newDraft,
  setNewDraft,
  isNarrow,
  naTelefonu,
  activeServiceId,
  serviceName,
  hasBranches,
  branches,
  branchForNew,
  firmy,
  nazevHlavniFirmy,
  firmaPodlePravidel,
  closeNewOrder,
  discardNewOrder,
  createTicket,
  zakladaSe = false,
  canCreate,
  submitAttempted,
  createBlockedReason,
  errors,
  showError,
  showDeviceError,
  newOrderBodyRef,
  newOrderPhotosBeforeInputRef,
  customerPhoneRequired,
  searchCustomers,
  applyCustomerMatch,
  lookupCustomer,
  matchedCustomer,
  setMatchedCustomer,
  customerMatchDecision,
  setCustomerMatchDecision,
  lastLookupPhoneNormRef,
  phoneLookupDebounceTimerRef,
  newOrderMoreOpen,
  setNewOrderMoreOpen,
  newOrderCustomerMoreOpen,
  setNewOrderCustomerMoreOpen,
  newOrderDeviceMoreOpen,
  setNewOrderDeviceMoreOpen,
  expandedDeviceIdx,
  setExpandedDeviceIdx,
  modelsWithHierarchy,
  repairsForDeviceLabel,
  dalsiOprava,
  setDalsiOprava,
  addManualPlannedRepair,
  catalogShowAll,
  setCatalogShowAll,
  togglePlannedRepair,
  removePlannedRepair,
  nastavPlannedNabidnuto,
  pravidlaOdmen,
  kdyOdmen,
  prednastaveneSlevy,
  cloudTickets,
  dotahniZakazky,
  draftCapturePreviewUrls,
  setDraftCapturePreviewUrls,
  setDraftCaptureLiveCount,
  draftCaptureTokenRef,
  setCaptureQRItems,
  captureQRLoading,
  setCaptureQRLoading,
  nahradniZarizeni,
  pujceneKusy,
  aktor = null,
  skryteSekce,
}: Props) {
  const nazevSms = useNazevServisuProSms(activeServiceId);
  /** Návrh „Obvykle hotovo do…“ u termínu dokončení (lib/navrhTerminu). */
  const navrhTerminu = useNavrhTerminu(activeServiceId, isNewOpen);
  // „Tenhle telefon už tu byl“ hledá v paměti – při stránkování se dotáhne.
  useDotazeniZakazek(dotahniZakazky, (newDraft.devices ?? []).map((d) => d.serialOrImei));

  /* Servis si v Nastavení může zapnout zobrazení dříve udělených souhlasů
     (config.souhlasyPriPrijmuZaskrtnute). Načtou se z evidence (poslední
     událost, takže sedí odvolání i STOP) a jen se ukážou – znovu se
     nezapisují. Nový souhlas vznikne jen výslovným zaškrtnutím obsluhou. */
  const [predvyplnit, setPredvyplnit] = useState(false);
  /* Druhy, které servis předem zaškrtává (config.souhlasServisniPriPrijmuPredem,
     config.souhlasRecenzePriPrijmuPredem): nejvýš servisní SMS a žádost
     o hodnocení (jako možnost odmítnout), marketing nikdy – hlídá predemZaskrtnuteDruhy. */
  const [servisConfig, setServisConfig] = useState<Record<string, unknown> | null>(null);
  useEffect(() => {
    if (!isNewOpen || !activeServiceId) return;
    let zruseno = false;
    setServisConfig(null);
    void loadServiceConfig(activeServiceId).then((c) => {
      if (zruseno) return;
      setPredvyplnit(souhlasyPredvyplnit(c));
      setServisConfig((c ?? {}) as Record<string, unknown>);
    });
    return () => { zruseno = true; };
  }, [isNewOpen, activeServiceId]);
  const telefonE164 = newDraft.customerPhone.trim() ? normalizeE164(newDraft.customerPhone) : null;
  const telefonPlatny = !!telefonE164 && /^\+[0-9]{8,15}$/.test(telefonE164);
  const [drivejsi, setDrivejsi] = useState<{ telefon: string; souhlasy: ReturnType<typeof platneSouhlasy> } | null>(null);
  useEffect(() => {
    if (!predvyplnit || !activeServiceId || !telefonPlatny || !telefonE164 || !supabase) return;
    let zruseno = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- RPC nejsou v generovaných typech
    void ((supabase as any).rpc("sms_souhlasy_stav", { p_service: activeServiceId, p_telefon: telefonE164 }) as Promise<{ data: unknown; error: unknown }>)
      .then(({ data, error }) => { if (!zruseno) setDrivejsi({ telefon: telefonE164, souhlasy: error ? {} : platneSouhlasy(data) }); });
    return () => { zruseno = true; };
  }, [predvyplnit, activeServiceId, telefonPlatny, telefonE164]);
  const platne = predvyplnit && drivejsi && drivejsi.telefon === telefonE164 ? drivejsi.souhlasy : ZADNE_SOUHLASY;
  // Co už platí, se při příjmu znovu nezapisuje (ani když to obsluha zaškrtla dřív, než se stav načetl).
  useEffect(() => {
    const druhy = Object.keys(platne) as (keyof typeof platne)[];
    if (!druhy.length) return;
    setNewDraft((p) => {
      if (!p.smsSouhlasy || !druhy.some((d) => p.smsSouhlasy?.[d])) return p;
      const dalsi = { ...p.smsSouhlasy };
      for (const d of druhy) delete dalsi[d];
      return { ...p, smsSouhlasy: dalsi };
    });
  }, [platne, setNewDraft]);
  // Předem zaškrtnutý servisní souhlas: jednou za koncept, po zadání telefonu.
  // Odškrtnutí obsluhou platí – znovu se nezaškrtne a nic se neuloží.
  const maTelefon = !!newDraft.customerPhone.trim();
  const predemDruhy = servisConfig ? predemZaskrtnuteDruhy(servisConfig, platne, !!newDraft.objednavkaId) : [];
  const predemKlic = predemDruhy.join(",");
  useEffect(() => {
    if (!maTelefon || !predemKlic || nazevSms === null) return;
    const druhy = predemKlic.split(",") as typeof predemDruhy;
    setNewDraft((p) => sPredvyplnenymiSouhlasy(p, druhy, (d) => zneniPredvyplnene(d, nazevSms)));
    // Příznak se ruší při výběru zákazníka s jiným číslem – pak se předvyplní znovu.
  }, [maTelefon, predemKlic, nazevSms, setNewDraft, newDraft.smsSouhlasyPredvyplneno]);
  const kZaskrtnuti = druhyKZaskrtnuti(platne, newDraft.smsSouhlasy);
  /* Nový vzhled (Nastavení → Rozhraní): pruh kroků pod hlavičkou. */
  const novyVzhled = useNovyVzhled();
  const panelRef = useRef<HTMLDivElement>(null);
  useHlaskyPodHlavickou(isNewOpen, panelRef);
  // Okno je pořád namontované: bez toho by se otevřelo odrolované tam, kde skončil minulý příjem.
  useEffect(() => {
    if (isNewOpen && panelRef.current) panelRef.current.scrollTop = 0;
  }, [isNewOpen]);
  const kroky = krokyPrijmu(newDraft, errors);
  const sjetNaKrok = (cil: string) => {
    if (cil === "nova-dalsi-udaje") setNewOrderMoreOpen(true);
    newOrderBodyRef.current?.querySelector(`[data-tour="${cil}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  /* Kroky příjmu jsou v obou vzhledech: nový je má jako řádek pod hlavičkou,
     původní jako tři malé odznaky v řádku hlavičky – formulář se neposune. */
  const pruhKroku = (
    <nav className={`zk-kroky${novyVzhled ? "" : ` zk-kroky--vradku${hasBranches && firmy.length > 0 ? " zk-kroky--jen-kola" : ""}`}`} aria-label={tr("Kroky příjmu")}>
      {kroky.map((k, i) => (
        <button
          key={k.id}
          type="button"
          className="zk-krok"
          data-stav={k.stav}
          data-krok={k.id}
          onClick={() => sjetNaKrok(k.cil)}
          title={k.stav === "hotovo" ? tr("Vyplněno – přejít na krok") : k.stav === "nepovinne" ? tr("Nepovinné – přejít na krok") : tr("Chybí povinné údaje – přejít na krok")}
        >
          <span className="zk-krok__cislo" aria-hidden="true">{k.stav === "hotovo" ? <CheckIcon size={12} /> : i + 1}</span>
          <span className="zk-krok__nazev">{k.nazev}</span>
          {k.shrnuti && <span className="zk-krok__shrnuti">{k.shrnuti}</span>}
          <span className="zk-krok__stav">{k.stav === "hotovo" ? tr("vyplněno") : k.stav === "nepovinne" ? tr("nepovinné") : tr("chybí údaje")}</span>
        </button>
      ))}
    </nav>
  );
  return createPortal(
    <>
  <div
    onClick={() => {
      setIsNewOpen(false);
      setCustomerMatchDecision("undecided");
      setMatchedCustomer(null);
      lastLookupPhoneNormRef.current = null;
      if (phoneLookupDebounceTimerRef.current) {
        clearTimeout(phoneLookupDebounceTimerRef.current);
        phoneLookupDebounceTimerRef.current = null;
      }
    }}
    style={{
      position: "fixed",
      inset: 0,
      background: "rgba(0,0,0,0.35)",
      opacity: isNewOpen ? 1 : 0,
      pointerEvents: isNewOpen ? "auto" : "none",
      transition: "opacity 180ms ease",
      zIndex: 1140,
    }}
  />
  <div
    // Rozdělaná práce: tichá obnova webu (lib/aktualizaceWebu) čeká, dokud je panel otevřený.
    data-jobi-rozdelano={isNewOpen ? "" : undefined}
    // Zavřený panel je jen průhledný. Bez inert do něj vedl Tab a Enter uměl
    // potvrdit neviditelné tlačítko; čtečka ho četla jako součást stránky.
    inert={!isNewOpen}
    ref={panelRef}
    className={`zk-prijem${novyVzhled ? "" : " zk-prijem--puvodni"}`}
    style={{
      position: "fixed",
      // Vystředění okraji, ne translate(-50%, -50%) – viz detail zakázky níž (rozmazaný text ve WebKitu).
      inset: 0,
      margin: "auto",
      height: "fit-content",
      transform: isNewOpen ? "none" : "translateY(2%) scale(0.98)",
      opacity: isNewOpen ? 1 : 0,
      pointerEvents: isNewOpen ? "auto" : "none",
      transition: "transform 180ms ease, opacity 180ms ease",
      width: 920,
      maxWidth: "calc(100vw - 24px)",
      maxHeight: "calc(100dvh / var(--ui-scale, 1) - 24px)",
      overflow: "auto",
      background: "var(--panel)",
      backdropFilter: "var(--blur)",
      WebkitBackdropFilter: "var(--blur)",
      border,
      borderRadius: "var(--radius-lg)",
      boxShadow: "var(--shadow)",
      /* Zdola bez odsazení: patička je lepivá a drží se dna posuvné
         oblasti, ale to dno bylo o 18 px níž než patička. V tom pruhu
         se pod tlačítky „Zrušit / Vytvořit zakázku" posouval formulář
         a byl vidět. Odsazení odspodu si patička dělá sama svým
         vlastním paddingem. */
      padding: "0 18px",
      zIndex: 1150,
    }}
    onClick={(e) => e.stopPropagation()}
  >
    <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center", position: "sticky", top: 0, left: 0, right: 0, zIndex: 3, background: "linear-gradient(var(--panel), var(--panel)), var(--bg)", margin: "0 -18px 0", padding: "18px 18px 12px", borderBottom: "1px solid var(--border)", flexWrap: novyVzhled ? "wrap" : undefined }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 950, fontSize: 16, color: "var(--text)" }}>{tr("Nová zakázka")}</div>
        {/* Hlavička je lepivá, takže tenhle popisek na telefonu ukrajoval
            řádky z každé obrazovky formuláře. Na širokém displeji zůstává. */}
        {!isNarrow && (
          <div style={{ color: "var(--muted)", fontSize: 12, marginTop: 4 }}>
            <Tr t="Stav se automaticky nastaví na <b>Přijato</b>." b={(o) => <b>{o}</b>} />
          </div>
        )}
      </div>
      {!novyVzhled && !isNarrow && pruhKroku}
      {hasBranches && (
        <select
          className="ui-input"
          aria-label={tr("Pobočka nové zakázky")}
          title={tr("Pobočka – určí zkratku v čísle zakázky a údaje na dokumentech")}
          value={newDraft.branchId ?? branchForNew?.id ?? ""}
          onChange={(e) => setNewDraft((p) => ({ ...p, branchId: e.target.value || null }))}
          style={{ width: "auto", maxWidth: 200, padding: "6px 10px", fontSize: 12, fontWeight: 600 }}
        >
          {branches.map((b) => (
            <option key={b.id} value={b.id}>{b.name}</option>
          ))}
        </select>
      )}
      <VyberFirmy
        firmy={firmy}
        hodnota={newDraft.firmaId}
        nazevHlavni={nazevHlavniFirmy}
        ariaLabel={tr("Firma nové zakázky")}
        onZmena={(firmaId) => setNewDraft((p) => ({ ...p, firmaId }))}
        auto={firmaPodlePravidel ? { jeVybrana: newDraft.firmaId === undefined, onVyber: () => setNewDraft((p) => { const { firmaId: _f, ...bez } = p; return bez; }) } : undefined}
      />
      <Button variant="soft" iconOnly icon={<XIcon size={16} />} aria-label={tr("Zavřít")} title={tr("Zavřít (rozpracované údaje zůstanou uložené)")} onClick={closeNewOrder} />
      {novyVzhled && pruhKroku}
    </div>

    <div ref={newOrderBodyRef} style={{ marginTop: 14, display: "grid", gap: 14 }}>
      {/* Firma podle pravidel: u každého zařízení je vidět, na kterou firmu připadne (náhled – rozhodne server). */}
      {firmaPodlePravidel && newDraft.firmaId === undefined && (() => {
        const radky = (newDraft.devices ?? [])
          .map((d) => ({ label: (d.deviceLabel || "").trim(), predani: d.handoffMethod || null }))
          .filter((d) => d.label)
          .map((d) => {
            const v = firmaPodlePravidel(d);
            if (!v.pouzit) return { text: tr("{label} → pravidla ještě neplatí ({firma})", { label: d.label, firma: nazevHlavniFirmy || tr("hlavní firma") }), bezIco: null as string | null, neurcene: false };
            const f = v.firmaId ? firmy.find((x) => x.id === v.firmaId) : null;
            // Žádné pravidlo nesedělo, protože zařízení je jen „Ostatní“ / „Jiné“ nebo Dyson bez řady.
            const neurcene = v.pravidloId === null && zarizeniNeurcene({ label: d.label });
            return { text: `${d.label} → ${v.firmaId ? (f?.nazev ?? tr("neznámá firma")) : (nazevHlavniFirmy || tr("hlavní firma"))}`, bezIco: f && !f.ico.trim() ? f.nazev : null, neurcene };
          });
        const bezIco = [...new Set(radky.map((r) => r.bezIco).filter((x): x is string => !!x))];
        const neurcene = radky.some((r) => r.neurcene);
        return radky.length > 0 ? (
          <div data-testid="firma-podle-pravidel" style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.5 }}>
            {tr("Firma podle pravidel: {radky}", { radky: radky.map((r) => r.text).join(" · ") })}
            {neurcene && (
              <div data-testid="firma-doplnte-zarizeni" style={{ color: "var(--warning-text)" }}>
                {tr("Firma podle výchozího pravidla – doplňte zařízení (značku a model), ať se zakázka přiřadí správně.")}
              </div>
            )}
            {bezIco.length > 0 && (
              <div role="alert" style={{ color: "var(--danger-text)", fontWeight: 700 }}>
                {tr("Pozor: {firmy} nemá IČO – na zakázkovém listu bude chybět.", { firmy: bezIco.join(", ") })}
              </div>
            )}
          </div>
        ) : null;
      })()}
      {/* ===== ZÁKAZNÍK – rychlá část ===== */}
      <div data-tour="nova-zakaznik" style={{ ...card, ...stylSekce("zakaznik") }}>
        <SectionHeading icon={<UserIcon size={16} />} size="sm" barva={BARVA_SEKCE.zakaznik}>{tr("Zákazník")}</SectionHeading>
        <div style={{ display: "grid", gridTemplateColumns: isNarrow ? "1fr" : "1fr 1fr", gap: 10 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ ...fieldLabel, marginTop: 0 }}>{tr("Jméno")}</div>
            {newDraft.customerId ? (
              <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", border: "1px solid var(--accent)", borderRadius: 12, background: "var(--accent-soft)", minHeight: 40 }}>
                <span style={{ color: "var(--accent-citelny, var(--accent))", display: "inline-flex", flex: "0 0 auto" }}><UserIcon size={15} /></span>
                <div style={{ flex: 1, minWidth: 0, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  <span style={{ fontWeight: 700 }}>{newDraft.customerName.trim() || tr("Bez jména")}</span>
                  {newDraft.customerPhone.trim() && <span style={{ color: "var(--muted)" }}> · {formatPhoneNumber(newDraft.customerPhone)}</span>}
                  {newDraft.customerEmail.trim() && <span style={{ color: "var(--muted)" }}> · {newDraft.customerEmail.trim()}</span>}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setNewDraft((p) => ({ ...p, customerId: undefined }));
                    setCustomerMatchDecision("undecided");
                    setMatchedCustomer(null);
                  }}
                  style={{ background: "none", border: "none", padding: 0, color: "var(--accent-citelny, var(--accent))", fontWeight: 700, fontSize: 12, cursor: "pointer", flex: "0 0 auto" }}
                  title={tr("Vybrat jiného zákazníka nebo zadat nového")}
                >
                  {tr("Změnit")}
                </button>
              </div>
            ) : (
              <>
                <CustomerAutocomplete aria-label={tr("Jméno")}
                  id="new-order-name"
                  value={newDraft.customerName}
                  autoFocus
                  placeholder={tr("Jan Novák")}
                  inputStyle={baseFieldInput}
                  search={searchCustomers}
                  onSelect={(m) => applyCustomerMatch(m as CustomerMatch & { ico?: string | null; address_street?: string | null; address_zip?: string | null; note?: string | null })}
                  onChange={(text) => {
                    setNewDraft((p) => ({ ...p, customerName: text }));
                    setCustomerMatchDecision("undecided");
                  }}
                />
                <div style={fieldMuted}>{tr("Bez jména bude zakázka anonymní. Začněte psát – existující zákazníky nabídneme.")}</div>
              </>
            )}
          </div>

          <div style={{ minWidth: 0 }}>
            <div style={{ ...fieldLabel, marginTop: 0 }}>{tr("Telefon")}{customerPhoneRequired ? " *" : ""}</div>
            <input aria-label={tr("Telefon")}
              id="new-order-phone"
              value={formatPhoneNumber(newDraft.customerPhone)}
              inputMode="tel"
              onChange={(e) => {
                const cleaned = e.target.value.replace(/[^\d+]/g, "");
                setNewDraft((p) => ({ ...p, customerPhone: cleaned }));
                // Vybraný zákazník zůstává vybraný – u něj se hledání podle telefonu nespouští.
                if (newDraft.customerId) return;
                // Clear matched customer and reset decision when phone changes
                if (matchedCustomer) setMatchedCustomer(null);
                setCustomerMatchDecision("undecided");

                // Clear any existing debounce timer
                if (phoneLookupDebounceTimerRef.current) {
                  clearTimeout(phoneLookupDebounceTimerRef.current);
                  phoneLookupDebounceTimerRef.current = null;
                }

                // Don't lookup if user explicitly rejected
                if (customerMatchDecision === "rejected") {
                  return;
                }

                // Calculate normalized phone
                const phoneNorm = normalizePhone(cleaned);

                // Reset lastLookupPhoneNormRef if phone is empty or invalid
                if (!cleaned.trim() || !phoneNorm) {
                  lastLookupPhoneNormRef.current = null;
                }

                // If phone is valid and different from last lookup, trigger lookup
                if (phoneNorm && phoneNorm !== lastLookupPhoneNormRef.current && customerMatchDecision === "undecided") {
                  // Immediate lookup for valid, new phone number
                  lookupCustomer(cleaned, newDraft.customerName);
                } else if (cleaned.trim()) {
                  // Debounce for intermediate states or invalid numbers
                  phoneLookupDebounceTimerRef.current = setTimeout(async () => {
                    const finalPhoneNorm = normalizePhone(cleaned);
                    if (finalPhoneNorm && finalPhoneNorm !== lastLookupPhoneNormRef.current && customerMatchDecision === "undecided") {
                      await lookupCustomer(cleaned, newDraft.customerName);
                    }
                    phoneLookupDebounceTimerRef.current = null;
                  }, 200);
                }
              }}
              onKeyDown={async (e) => {
                if (e.key === "Enter" && !newDraft.customerId) {
                  const phone = newDraft.customerPhone.trim();
                  const name = newDraft.customerName.trim();
                  if (phone || name) {
                    await lookupCustomer(phone || undefined, name || undefined);
                  }
                }
              }}
              onBlur={async () => {
                if (newDraft.customerId) return;
                await lookupCustomer(
                  newDraft.customerPhone.trim() || undefined,
                  newDraft.customerName.trim() || undefined
                );
              }}
              style={{ ...baseFieldInput, border: showError("customerPhone") ? borderError : border }}
              placeholder="+420 777 123 456"
              data-tour="nova-telefon"
            />
            {showError("customerPhone") && <div style={fieldHint}>{errors.customerPhone}</div>}

            {/* Souhlasy se SMS při příjmu. Výchozí stav: nic předem zaškrtnuté.
                Nastavení → Průběh zakázky → Povinná pole a souhlasy: servis si může předem
                zaškrtávat servisní SMS a žádost o hodnocení (marketing nikdy) a nechat
                ukázat dříve udělené platné souhlasy jen pro čtení. Nově
                zaškrtnuté se uloží po založení zakázky (doklad = zakázka). */}
            {newDraft.customerPhone.trim() && (
              <div style={{ marginTop: 8, fontSize: 12 }} data-tour="nova-sms-souhlasy">
                <div style={{ ...fieldMuted, marginBottom: 4 }}>
                  {tr("Zákazník souhlasí (nepovinné, zaškrtněte jen na jeho výslovný pokyn):")}
                </div>
                {DRUHY_SOUHLASU.map((druh) => {
                  const zneni = zneniSouhlasu(druh, nazevSms ?? "");
                  const platnyOd = platne[druh];
                  return (
                    <label key={druh} style={{ display: "flex", gap: 6, alignItems: "flex-start", marginTop: 2, cursor: platnyOd ? "default" : "pointer" }}>
                      <input
                        type="checkbox"
                        checked={!!platnyOd || !!newDraft.smsSouhlasy?.[druh]}
                        disabled={!!platnyOd}
                        onChange={(e) => {
                          const zaskrtnuto = e.target.checked;
                          setNewDraft((p) => {
                            const dalsi = { ...(p.smsSouhlasy ?? {}) };
                            if (zaskrtnuto) dalsi[druh] = zneni; else delete dalsi[druh];
                            return { ...p, smsSouhlasy: dalsi };
                          });
                        }}
                      />
                      <span>
                        {/* Znění se ukládá do evidence přesně tak, jak platí; v jiném jazyce se jen řekne, o který souhlas jde. */}
                        {jazyk() !== "cs" && <b>{trD(NAZEV_DRUHU[druh])}: </b>}
                        {zneni}
                        {!platnyOd && druh === "recenze" && jeRecenzePredvyplnena(newDraft.smsSouhlasy?.recenze) && (
                          <span style={fieldMuted}>
                            {" "}{tr("– předvyplněno, zákazníkovi řekněte, že to může odmítnout (pak odškrtněte)")}
                          </span>
                        )}
                        {platnyOd && (
                          <span style={fieldMuted}>
                            {" "}{tr("– platný souhlas z {datum}, odvolat jde v kartě zákazníka", { datum: datumText(new Date(platnyOd), { day: "numeric", month: "numeric", year: "numeric" }) })}
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
                {kZaskrtnuti.length > 0 && (
                  <button
                    type="button"
                    data-tour="nova-sms-souhlasy-vse"
                    onClick={() => {
                      // Vědomý úkon obsluhy na výslovný pokyn zákazníka – zaškrtne
                      // jen druhy bez platného souhlasu, nic se nezaškrtává samo.
                      setNewDraft((p) => {
                        const dalsi = { ...(p.smsSouhlasy ?? {}) };
                        for (const d of druhyKZaskrtnuti(platne, p.smsSouhlasy)) dalsi[d] = zneniSouhlasu(d, nazevSms ?? "");
                        return { ...p, smsSouhlasy: dalsi };
                      });
                    }}
                    style={{
                      marginTop: 6,
                      padding: "4px 10px",
                      fontSize: 12,
                      borderRadius: 6,
                      border: "1px solid var(--border)",
                      background: "var(--panel)",
                      color: "var(--text)",
                      cursor: "pointer",
                    }}
                  >
                    {tr("Zákazník souhlasí se vším")}
                  </button>
                )}
              </div>
            )}

            {/* Nalezený zákazník podle telefonu (jen když ještě žádný není vybraný) */}
            {!newDraft.customerId && matchedCustomer && customerMatchDecision === "undecided" && (
              <div
                style={{
                  marginTop: 10,
                  padding: 12,
                  background: "var(--accent-light)",
                  borderRadius: 8,
                  border: "1px solid var(--accent)",
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text)", marginBottom: 8 }}>
                  {tr("Chcete zákazníka přiřadit k této zakázce?")}
                </div>
                <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 10 }}>
                  <div><strong>{tr("Jméno:")}</strong> {matchedCustomer.name}</div>
                  {matchedCustomer.phone && <div><strong>{tr("Telefon:")}</strong> {matchedCustomer.phone}</div>}
                  {matchedCustomer.email && <div><strong>{tr("E-mail:")}</strong> {matchedCustomer.email}</div>}
                  {matchedCustomer.company && <div><strong>{tr("Firma:")}</strong> {matchedCustomer.company}</div>}
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      // Load full customer data for prefill
                      (async () => {
                        if (!supabase || !activeServiceId) return;
                        const { data, error } = await (supabase
                          .from("customers") as any)
                          .select("id,name,phone,email,company,ico,address_street,address_city,address_zip,note")
                          .eq("id", matchedCustomer.id)
                          .eq("service_id", activeServiceId)
                          .single();

                        // Bez načtené karty nic nepřiřazovat ani nabídku nezavírat.
                        if (error || !data) {
                          showToast(tr("Zákazníka se nepodařilo načíst. Zkuste to prosím znovu."), "error");
                          return;
                        }
                        // Prefill only empty fields
                        setNewDraft((prev) => ({
                          ...prev,
                          customerId: data.id,
                          customerName: !prev.customerName.trim() ? (data.name || "") : prev.customerName,
                          customerPhone: !prev.customerPhone.trim() ? (data.phone || "") : prev.customerPhone,
                          customerEmail: !prev.customerEmail.trim() ? (data.email || "") : prev.customerEmail,
                          addressStreet: !prev.addressStreet.trim() ? (data.address_street || "") : prev.addressStreet,
                          addressCity: !prev.addressCity.trim() ? (data.address_city || "") : prev.addressCity,
                          addressZip: !prev.addressZip.trim() ? (data.address_zip || "") : prev.addressZip,
                          company: !prev.company.trim() ? (data.company || "") : prev.company,
                          ico: !prev.ico.trim() ? (data.ico || "") : prev.ico,
                          customerInfo: !prev.customerInfo.trim() ? (data.note || "") : prev.customerInfo,
                        }));
                        setCustomerMatchDecision("accepted");
                        setMatchedCustomer(null);
                      })();
                    }}
                  >
                    {tr("Přiřadit zákazníka")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setCustomerMatchDecision("rejected");
                      setMatchedCustomer(null);
                    }}
                  >
                    {tr("Ne, pokračovat bez přiřazení")}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>

          {/* Další údaje zákazníka (e-mail, firma, IČO, adresa, poznámka).
              Dřív ležely až dole v sekci „Další údaje“ – při příjmu se pak
              přeskakovalo mezi zákazníkem nahoře a jeho údaji o obrazovku
              níž. Patří k zákazníkovi, tak jsou u něj; sbalení si aplikace
              pamatuje stejně jako u zařízení. */}
          <div style={{ marginTop: 12, borderTop: "1px dashed var(--border)", paddingTop: 6 }}>
            <button
              type="button"
              onClick={() => setNewOrderCustomerMoreOpen((v) => !v)}
              aria-expanded={newOrderCustomerMoreOpen}
              aria-controls="new-order-customer-more"
              className="prijem-rozbalit"
              style={{ width: "100%", display: "flex", alignItems: "center", gap: 8, padding: "6px 0", background: "none", border: "none", cursor: "pointer", color: "var(--text)", textAlign: "left" }}
            >
              <span style={{ display: "inline-flex", color: "var(--muted)", transform: newOrderCustomerMoreOpen ? "rotate(180deg)" : "none", transition: "transform 120ms ease" }}><ChevronDownIcon size={14} /></span>
              <span style={{ ...subHeading, marginBottom: 0 }}>{tr("Další údaje zákazníka")}</span>
              {!newOrderCustomerMoreOpen && (
                <span style={{ color: "var(--muted)", fontSize: 12, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {tr("e-mail, firma, IČO, adresa, poznámka")}
                </span>
              )}
            </button>
            {newOrderCustomerMoreOpen && (
              <div id="new-order-customer-more">
                <div style={{ display: "grid", gridTemplateColumns: isNarrow ? "1fr" : "1fr 1fr 160px", gap: 10 }}>
                  <div>
                    <div style={{ ...fieldLabel, marginTop: 0 }}>{tr("E-mail")}</div>
                    <input aria-label={tr("E-mail")}
                      id="new-order-email"
                      type="email"
                      value={newDraft.customerEmail}
                      onChange={(e) => setNewDraft((p) => ({ ...p, customerEmail: e.target.value }))}
                      style={{ ...baseFieldInput, border: showError("customerEmail") ? borderError : border }}
                      placeholder={tr("jan.novak@email.cz")}
                    />
                    {showError("customerEmail") && <div style={fieldHint}>{errors.customerEmail}</div>}
                  </div>
                  <div>
                    <div style={{ ...fieldLabel, marginTop: 0 }}>{tr("Firma")}</div>
                    <input aria-label={tr("Firma")}
                      value={newDraft.company}
                      onChange={(e) => setNewDraft((p) => ({ ...p, company: e.target.value }))}
                      style={baseFieldInput}
                      placeholder={tr("Novák s.r.o.")}
                    />
                  </div>
                  <div>
                    <div style={{ ...fieldLabel, marginTop: 0 }}>{tr("IČO")}</div>
                    <input aria-label={tr("IČO")}
                      id="new-order-ico"
                      inputMode="numeric"
                      value={formatIco(newDraft.ico)}
                      onChange={(e) => {
                        const cleaned = e.target.value.replace(/[^\d]/g, "");
                        setNewDraft((p) => ({ ...p, ico: cleaned }));
                      }}
                      style={{ ...baseFieldInput, border: showError("ico") ? borderError : border }}
                      placeholder="1234 5678"
                      maxLength={9}
                    />
                    {showError("ico") && <div style={fieldHint}>{errors.ico}</div>}
                    <UpozorneniIco ico={newDraft.ico} />
                  </div>
                </div>

                {/* Třetí sloupec je na desktopu rezerva pro PSČ. Na telefonu
                    by sebral půlku šířky, proto tam jsou dva sloupce. */}
                <div style={{ display: "grid", gridTemplateColumns: isNarrow ? "1fr 1fr" : "2fr 1fr 160px", gap: 10 }}>
                  <div style={{ gridColumn: isNarrow ? "1 / -1" : "auto" }}>
                    <div style={fieldLabel}>{tr("Ulice")}</div>
                    <input aria-label={tr("Ulice")}
                      value={newDraft.addressStreet}
                      onChange={(e) => setNewDraft((p) => ({ ...p, addressStreet: e.target.value }))}
                      style={baseFieldInput}
                      placeholder={tr("Dlouhá 12")}
                    />
                  </div>
                  <div>
                    <div style={fieldLabel}>{tr("Město")}</div>
                    <input aria-label={tr("Město")}
                      value={newDraft.addressCity}
                      onChange={(e) => setNewDraft((p) => ({ ...p, addressCity: e.target.value }))}
                      style={baseFieldInput}
                      placeholder={tr("Praha")}
                    />
                  </div>
                  <div>
                    <div style={fieldLabel}>{tr("PSČ")}</div>
                    <input aria-label={tr("PSČ")}
                      id="new-order-zip"
                      inputMode="numeric"
                      value={formatZipCode(newDraft.addressZip)}
                      onChange={(e) => {
                        const cleaned = e.target.value.replace(/[^\d]/g, "");
                        setNewDraft((p) => ({ ...p, addressZip: cleaned }));
                      }}
                      style={{ ...baseFieldInput, border: showError("addressZip") ? borderError : border }}
                      placeholder="110 00"
                      maxLength={6}
                    />
                    {showError("addressZip") && <div style={fieldHint}>{errors.addressZip}</div>}
                  </div>
                </div>

                <div style={fieldLabel}>{tr("Poznámka k zákazníkovi")}</div>
                <textarea aria-label={tr("Poznámka k zákazníkovi")}
                  value={newDraft.customerInfo}
                  onChange={(e) => setNewDraft((p) => ({ ...p, customerInfo: e.target.value }))}
                  style={{ ...baseFieldTextArea, minHeight: 64 }}
                  placeholder={tr("Volá jen odpoledne, preferuje SMS")}
                />
              </div>
            )}
          </div>
      </div>

      {/* ===== ZAŘÍZENÍ – rychlá část (seznam sbalitelných karet) ===== */}
      <NovaZakazkaZarizeni
        newDraft={newDraft}
        setNewDraft={setNewDraft}
        expandedDeviceIdx={expandedDeviceIdx}
        setExpandedDeviceIdx={setExpandedDeviceIdx}
        errors={errors}
        showError={showError}
        showDeviceError={showDeviceError}
        isNarrow={isNarrow}
        modelsWithHierarchy={modelsWithHierarchy}
        repairsForDeviceLabel={repairsForDeviceLabel}
        dalsiOprava={dalsiOprava}
        setDalsiOprava={setDalsiOprava}
        addManualPlannedRepair={addManualPlannedRepair}
        catalogShowAll={catalogShowAll}
        setCatalogShowAll={setCatalogShowAll}
        togglePlannedRepair={togglePlannedRepair}
        removePlannedRepair={removePlannedRepair}
        nastavPlannedNabidnuto={nastavPlannedNabidnuto}
        pravidlaOdmen={pravidlaOdmen}
        kdyOdmen={kdyOdmen}
        prednastaveneSlevy={prednastaveneSlevy}
        newOrderDeviceMoreOpen={newOrderDeviceMoreOpen}
        setNewOrderDeviceMoreOpen={setNewOrderDeviceMoreOpen}
        cloudTickets={cloudTickets}
        typyZarizeni={typyZarizeni}
        moznostiZarizeni={moznostiZarizeni}
        navrhTerminu={navrhTerminu}
      />

      {/* ===== NÁHRADNÍ ZAŘÍZENÍ – zápůjčka už při příjmu, smlouva se vytiskne po založení ===== */}
      {!skryteSekce.has("nahradni") && (
        <div style={{ ...card, ...stylSekce("nahradni") }}>
          <SectionHeading icon={<DeviceIcon size={16} />} size="sm" barva={BARVA_SEKCE.nahradni}>{tr("Náhradní zařízení")}</SectionHeading>
          <ZapujckaKarta
            priZalozeni
            zapujcka={newDraft.zapujcka ?? undefined}
            onChange={(z) => setNewDraft((p) => ({ ...p, zapujcka: z }))}
            katalog={nahradniZarizeni}
            branchId={hasBranches ? (newDraft.branchId ?? branchForNew?.id ?? null) : null}
            nazevPobocky={(id) => branches.find((b) => b.id === id)?.name ?? tr("jiná pobočka")}
            pujcenaJinde={Object.fromEntries(pujceneKusy.map((p) => [p.katalogId, p.code ?? tr("jiná zakázka")]))}
            aktor={aktor}
          />
        </div>
      )}

      {/* ===== DALŠÍ ÚDAJE – sbalené, stav se pamatuje ===== */}
      <div style={{ ...card, ...stylSekce("diagnostika"), padding: 0, overflow: "hidden" }}>
        <button
          type="button"
          onClick={() => setNewOrderMoreOpen((v) => !v)}
          aria-expanded={newOrderMoreOpen}
          data-tour="nova-dalsi-udaje"
          aria-controls="new-order-more"
          style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, padding: 12, background: "none", border: "none", cursor: "pointer", color: "var(--text)", textAlign: "left" }}
        >
          <span style={{ display: "inline-flex", color: "var(--muted)", transform: newOrderMoreOpen ? "rotate(180deg)" : "none", transition: "transform 120ms ease" }}><ChevronDownIcon size={16} /></span>
          <span aria-hidden="true" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 22, height: 22, borderRadius: 6, background: `${BARVA_SEKCE.diagnostika}22`, color: BARVA_SEKCE.diagnostika, flexShrink: 0 }}><SearchIcon size={14} /></span>
          <span style={{ fontWeight: 950, fontSize: "var(--text-base)" }}>{tr("Další údaje")}</span>
          {!newOrderMoreOpen && (
            <span style={{ color: "var(--muted)", fontSize: 12, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {tr("přijímací fotky")}
            </span>
          )}
        </button>

        {newOrderMoreOpen && (
          <div id="new-order-more" style={{ padding: 12, paddingTop: 0, display: "grid", gap: 16 }}>
            {/* Přijímací fotky – nahrají se po vytvoření zakázky */}
            <div id="new-order-photos-before">
              <div style={subHeading}>{tr("Přijímací fotky")}</div>
              <div style={{ ...fieldMuted, marginTop: 0, marginBottom: 10 }}>{tr("Fotky se po vytvoření zakázky automaticky nahrají a připojí k zakázce.")}</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
                {(newDraft.diagnosticPhotosBefore || []).map((dataUrl, idx) => (
                  <div key={idx} style={{ position: "relative" }}>
                    <img
                      src={dataUrl}
                      alt={tr("Fotka {n}", { n: idx + 1 })}
                      style={{
                        width: 80,
                        height: 80,
                        objectFit: "cover",
                        borderRadius: 8,
                        border: "1px solid var(--border)",
                      }}
                    />
                    <button
                      type="button"
                      aria-label={tr("Odebrat fotku")}
                      onClick={() =>
                        setNewDraft((p) => ({
                          ...p,
                          diagnosticPhotosBefore: (p.diagnosticPhotosBefore || []).filter((_, i) => i !== idx),
                        }))
                      }
                      style={{
                        position: "absolute",
                        top: 4,
                        right: 4,
                        width: 22,
                        height: 22,
                        borderRadius: "50%",
                        background: "rgba(239, 68, 68, 0.9)",
                        color: "white",
                        border: "none",
                        cursor: "pointer",
                        display: "grid",
                        placeItems: "center",
                        padding: 0,
                      }}
                    >
                      <XIcon size={12} />
                    </button>
                  </div>
                ))}
                {draftCapturePreviewUrls.map((photoUrl, idx) => (
                  <div key={`draft-${idx}`} style={{ position: "relative" }}>
                    <FotkaZakazky
                      url={photoUrl}
                      alt={tr("QR fotka {n}", { n: idx + 1 })}
                      style={{
                        width: 80,
                        height: 80,
                        objectFit: "cover",
                        borderRadius: 8,
                        border: "1px solid var(--border)",
                      }}
                    />
                    <div
                      style={{
                        position: "absolute",
                        left: 4,
                        right: 4,
                        bottom: 4,
                        fontSize: "var(--text-xs)",
                        fontWeight: 700,
                        borderRadius: 6,
                        background: "rgba(0,0,0,0.55)",
                        color: "white",
                        textAlign: "center",
                        padding: "2px 4px",
                      }}
                    >
                      {tr("z mobilu")}
                    </div>
                  </div>
                ))}
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8, alignItems: "center" }}>
                <VyberFotek popisek={<><CameraIcon size={14} /> {tr("Nahrát fotky")}</>} style={{ ...baseFieldInput, width: "auto", padding: "6px 12px", display: "inline-flex", alignItems: "center", gap: 6, fontSize: "var(--text-sm)", fontWeight: 600 }}>
                  <input
                    ref={newOrderPhotosBeforeInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    style={{ display: "none" }}
                    onChange={(e) => {
                      const files = Array.from(e.target.files || []);
                      e.target.value = "";
                      if (!files.length) return;
                      const reader = (f: File) =>
                        new Promise<string>((resolve, reject) => {
                          const r = new FileReader();
                          r.onload = () => resolve(r.result as string);
                          r.onerror = () => reject(new Error(tr("Načtení selhalo")));
                          r.readAsDataURL(f);
                        });
                      Promise.all(files.map(reader)).then((urls) => {
                        setNewDraft((p) => ({
                          ...p,
                          diagnosticPhotosBefore: [...(p.diagnosticPhotosBefore || []), ...urls],
                        }));
                      });
                    }}
                  />
                </VyberFotek>
                {!naTelefonu && (
                <Button
                  variant="soft"
                  size="sm"
                  onClick={async () => {
                    if (!supabase || !supabaseUrl || !supabaseAnonKey || !activeServiceId) {
                      showToast(tr("Chybí připojení nebo aktivní služba."), "error");
                      return;
                    }
                    setCaptureQRLoading(true);
                    try {
                      const { data: refreshData, error: refreshErr } = await supabase.auth.refreshSession();
                      if (refreshErr) throw new Error(tr("Session vypršela."));
                      const authToken = refreshData?.session?.access_token ?? (await supabase.auth.getSession()).data?.session?.access_token;
                      if (!authToken) throw new Error(tr("Nejste přihlášeni."));
                      const res = await supabaseFetch(`${supabaseUrl}/functions/v1/capture-create-token`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}`, apikey: supabaseAnonKey },
                        body: JSON.stringify({ draft: true, serviceId: activeServiceId, isBefore: true, token: draftCaptureTokenRef.current ?? undefined }),
                      });
                      const raw = await res.text();
                      const data: { url?: string; token?: string; error?: string } = raw ? JSON.parse(raw) : {};
                      if (!res.ok) throw new Error(data.error || res.statusText);
                      if (data.token && data.token !== draftCaptureTokenRef.current) {
                        setDraftCapturePreviewUrls([]);
                        setDraftCaptureLiveCount(0);
                        draftCaptureTokenRef.current = data.token;
                        const fotoToken = data.token;
                        setNewDraft((p) => ({ ...p, fotoToken }));
                      }
                      if (data.url) {
                        setCaptureQRItems([{ deviceLabel: tr("Přijímací fotky (před vytvořením zakázky)"), url: popisDoOdkazu(data.url, { servis: serviceName }) }]);
                      }
                    } catch (err) {
                      showToast(normalizeError(err) || tr("Nepodařilo se vytvořit QR pro focení."), "error");
                    } finally {
                      setCaptureQRLoading(false);
                    }
                  }}
                  disabled={captureQRLoading}
                  title={tr("Zobrazit QR kód pro nafocení přijímacích fotek z telefonu. Zakázka se nevytvoří – fotky se připojí po kliknutí na „Vytvořit zakázku“.")}
                >
                  {captureQRLoading ? tr("Vytvářím…") : tr("Vyfotit z telefonu (QR)")}
                </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>

    {/* ===== Patička – lepivá ===== */}
    <div style={{ display: "flex", flexDirection: isNarrow ? "column" : "row", alignItems: isNarrow ? "stretch" : "center", gap: 10, justifyContent: "space-between", position: "sticky", bottom: 0, left: 0, right: 0, zIndex: 3, background: "linear-gradient(var(--panel), var(--panel)), var(--bg)", margin: "14px -18px 0", padding: 18, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
      {!isNarrow && <span style={{ fontSize: 12, color: "var(--muted)" }}>{tr("Rozpracované údaje se ukládají automaticky")}</span>}
      <div style={{ display: "flex", alignItems: "center", gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
        {submitAttempted && createBlockedReason && (
          <span role="status" style={{ fontSize: 12, color: "var(--muted)" }}>{createBlockedReason}</span>
        )}
        <Button variant="soft" onClick={discardNewOrder} title={tr("Zahodit rozpracovanou zakázku")}>
          {tr("Zrušit")}
        </Button>
        <Button variant="primary" onClick={createTicket} disabled={zakladaSe} aria-disabled={!canCreate} title={tr("Vytvořit zakázku (⌘/Ctrl+Enter)")} data-tour="nova-vytvorit">
          {zakladaSe ? tr("Zakládám…") : tr("Vytvořit zakázku")}
        </Button>
      </div>
    </div>
  </div>
    </>,
    document.body
  );
}
