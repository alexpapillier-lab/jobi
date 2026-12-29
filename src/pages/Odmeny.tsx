import { useObnovaPoVypadku } from "../hooks/useObnovaPoVypadku";
import { useCallback, useEffect, useRef, useState } from "react";
import { GiftIcon } from "../components/icons";
import { Button } from "../components/ui";
import { showToast } from "../components/Toast";
import { useClenoveServisu } from "../hooks/useClenoveServisu";
import { useBranches } from "../context/BranchContext";
import { kdyPripiseOdmenu, klicMesice, mesicOdmen, nadpisCekajicich, posunKlicMesice, vetaCekajiciJinde, vetaPobockyOdmen } from "../lib/odmeny";
import { vychoziMesicSpravce } from "../lib/odmenyVyplaty";
import { Sbalitelna } from "./Odmeny/Casti";
import { CekaNaVydani } from "./Odmeny/CekaNaVydani";
import { KeSchvaleni } from "./Odmeny/KeSchvaleni";
import { MojeOdmeny } from "./Odmeny/MojeOdmeny";
import { PridatOdmenuDialog } from "./Odmeny/PridatOdmenuDialog";
import { Rozpis } from "./Odmeny/Rozpis";
import { Vyplaceni } from "./Odmeny/Vyplaceni";
import { Zebricek } from "./Odmeny/Zebricek";
import { border, odkaz, pole, popisek } from "./Odmeny/styly";
import { kc } from "./Odmeny/typy";
import { useOdmenyAkce } from "./Odmeny/useOdmenyAkce";
import { useOdmenyData } from "./Odmeny/useOdmenyData";
import { tr } from "../i18n/preklad";

/**
 * Odměny týmu – kdo má za měsíc kolik za nabídnuté opravy.
 *
 * Data dává RPC odmeny_prehled (migrace 20260926190000 a novější), pravidla
 * se nastavují v Nastavení → Tým → Odměny za opravy.
 *
 * Rozvržení (2. 12. 2026, majitel: „je to hodně neintuitivní, člověk neví,
 * kde tam co má hledat a udělat“): nahoře jen to, co se dělá, zbytek sbalený.
 *   Správce: měsíc v hlavičce, Ke schválení (jen když něco čeká), Vyplácení
 *   (člověk, částka, Označit vyplaceno). Otevře se minulý měsíc, dokud není
 *   celý vyplacený.
 *   Člen: Moje odměny (částka a stav výplaty) a přidání odměny.
 *   Sbalené: rozpis měsíce, Čeká na vydání, žebříček a síň slávy.
 *
 * Vyplácení (migrace 20261202100000): volitelný výdej z pokladny a převod
 * rozdílů vzniklých po vyplacení do další výplaty (lib/odmenyVyplaty).
 *
 * Pobočka (migrace 20261023190000): rozpis, čekající a žebříček se řídí
 * pobočkou z horní lišty; vyplácení a „moje“ částka jsou za celý servis.
 */

type Oddil = "rozpis" | "ceka" | "zebricek";
const KLIC_ODDILU = "jobi.odmeny.otevrene";

function nactiOtevrene(): Partial<Record<Oddil, boolean>> {
  try {
    return JSON.parse(localStorage.getItem(KLIC_ODDILU) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

export function Odmeny({ activeServiceId, aktivni = true, onOpenTicket, onOtevritNastaveni, pokladnaDostupna = false }: {
  activeServiceId: string | null;
  onOpenTicket?: (ticketId: string) => void;
  onOtevritNastaveni?: () => void;
  /** Modul Pokladna je zapnutý a uživatel do ní smí. */
  pokladnaDostupna?: boolean;
  /** Stránka je právě vidět (navštívené zůstávají na pozadí). */
  aktivni?: boolean;
}) {
  const tentoMesic = klicMesice(new Date());
  const [mesic, setMesic] = useState(tentoMesic);
  /** Pobočka z horní lišty (null = všechny) – stejný filtr jako Zakázky a Statistiky. */
  const { activeBranchId, isMulti: vicePobocek, branchById } = useBranches();
  const { stav, chyba, nacitam, nacti } = useOdmenyData(activeServiceId, mesic, activeBranchId);
  /* Mezitím mohl někdo vydat zakázku nebo změnit pravidlo v Nastavení –
     při návratu na stránku se částky načtou znovu. */
  const bylaAktivni = useRef(aktivni);
  useEffect(() => {
    if (aktivni && !bylaAktivni.current) void nacti();
    bylaAktivni.current = aktivni;
  }, [aktivni, nacti]);
  const data = stav?.data ?? null;
  const admin = !!data?.admin;
  const { clenove } = useClenoveServisu(activeServiceId, admin);
  const akce = useOdmenyAkce(activeServiceId, data, nacti);
  useObnovaPoVypadku("odmeny", !!chyba && !nacitam, () => void nacti());

  /** Správci se jednou pro každý servis vybere měsíc k vyplacení; ruční volba má přednost. */
  const vybranoPro = useRef<string | null>(null);
  useEffect(() => { setMesic(klicMesice(new Date())); }, [activeServiceId]);
  useEffect(() => {
    if (!stav || !stav.celek.admin || vybranoPro.current === stav.serviceId) return;
    vybranoPro.current = stav.serviceId;
    if (stav.mesic === tentoMesic) setMesic(vychoziMesicSpravce(tentoMesic, stav.celek.mesice, stav.vyplaty));
  }, [stav, tentoMesic]);
  const zvolMesic = useCallback((m: string) => { vybranoPro.current = activeServiceId; setMesic(m); }, [activeServiceId]);

  /** Filtr rozpisu: null = výchozí (správce všichni, člen sám sebe). */
  const [filtr, setFiltr] = useState<string | null>(null);
  useEffect(() => { setFiltr(null); }, [activeServiceId, activeBranchId]);
  /** Správce: ukázat i opravy podle pravidla, které nebyly nabídnuté navíc (kandidáti k označení). */
  const [ukazatNenabidnute, setUkazatNenabidnute] = useState(false);
  const [otevrene, setOtevrene] = useState(nactiOtevrene);
  const nastavOddil = useCallback((oddil: Oddil, hodnota: boolean) => {
    setOtevrene((o) => {
      const dalsi = { ...o, [oddil]: hodnota };
      try { localStorage.setItem(KLIC_ODDILU, JSON.stringify(dalsi)); } catch { /* jen pohodlí */ }
      return dalsi;
    });
  }, []);
  const [napoveda, setNapoveda] = useState(false);
  const [pridavam, setPridavam] = useState<{ pravidloId?: string } | null>(null);
  const pridat = useCallback((pravidloId?: string) => setPridavam({ pravidloId }), []);

  const otevriZakazku = useCallback((ticketId: string) => {
    if (onOpenTicket) { onOpenTicket(ticketId); return; }
    window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders", openTicketId: ticketId, returnToPage: "odmeny" } }));
  }, [onOpenTicket]);

  const nazevPobockyDat = data?.pobocka ? (branchById(data.pobocka)?.name ?? tr("vybraná pobočka")) : null;
  const zaPobocku = nazevPobockyDat ? ` · ${nazevPobockyDat}` : "";
  const vetaPobocky = vetaPobockyOdmen({
    vicePobocek,
    nazev: activeBranchId ? (branchById(activeBranchId)?.name ?? tr("vybraná pobočka")) : null,
    serverUmi: !data?.pobockaNeumi,
  });
  const cekajiciJinde = data ? vetaCekajiciJinde(data.cekajiciJinde) : null;

  const filtrRozpisu = filtr ?? (admin ? "vse" : (data?.ja ?? "vse"));
  const patriFiltru = (userId: string | null) => filtrRozpisu === "vse" || (userId ?? "") === filtrRozpisu;
  const pocetVRozpisu = data
    ? data.radky.filter((r) => r.nabidnuto && !r.vyrazeno && patriFiltru(r.userId)).length + data.rucni.filter((r) => r.stav === "schvaleno" && patriFiltru(r.userId)).length
    : 0;
  const pocetNenabidnutych = data?.radky.filter((r) => !r.nabidnuto).length ?? 0;
  const cekajici = (data?.cekajiciNaZapocteni ?? []).filter((c) => admin || c.userId === data?.ja);
  const cekajiciPlatne = cekajici.filter((c) => !c.vyrazeno);

  return (
    <div style={{ display: "grid", gap: 14, padding: "0 0 24px", gridTemplateColumns: "minmax(0, 1fr)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div style={{ fontSize: 22, fontWeight: 950, color: "var(--text)", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <GiftIcon size={22} /> {tr("Odměny")}
          {vicePobocek && (
            <span data-testid="odmeny-nadpis-pobocka" style={{ fontSize: 15, fontWeight: 800, color: activeBranchId ? "var(--accent-pismo, var(--accent))" : "var(--muted)" }}>
              · {activeBranchId ? (branchById(activeBranchId)?.name ?? tr("vybraná pobočka")) : tr("Všechny pobočky")}
            </span>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div data-tour="odmeny-mesic" style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Button size="sm" variant="soft" onClick={() => zvolMesic(posunKlicMesice(mesic, -1))} aria-label={tr("Předchozí měsíc")}>‹</Button>
            <span data-testid="odmeny-nazev-mesice" style={{ fontWeight: 800, minWidth: 130, textAlign: "center", color: "var(--text)" }}>{mesicOdmen(mesic)}</span>
            <Button size="sm" variant="soft" onClick={() => zvolMesic(posunKlicMesice(mesic, 1))} disabled={mesic >= tentoMesic} aria-label={tr("Další měsíc")}>›</Button>
          </div>
          <Button data-tour="odmeny-obnovit" size="sm" variant="ghost" onClick={() => void nacti()} disabled={nacitam}>{nacitam ? tr("Načítám…") : tr("Obnovit")}</Button>
          {admin && onOtevritNastaveni && <Button size="sm" variant="ghost" onClick={onOtevritNastaveni}>{tr("Pravidla")}</Button>}
          {admin && (
            <Button data-tour="odmeny-pridat" size="sm" variant="primary" onClick={() => pridat()} disabled={data?.pravidla.length === 0} title={data?.pravidla.length === 0 ? tr("Servis nemá žádné aktivní pravidlo odměn") : tr("Přidat odměnu, která na zakázce není")}>{tr("+ Přidat odměnu")}</Button>
          )}
        </div>
      </div>

      <div style={{ ...popisek, marginTop: -8, lineHeight: 1.5 }}>
        {vetaPobocky && <span data-testid="odmeny-pobocka" style={{ color: data?.pobockaNeumi ? "var(--text)" : "var(--muted)", marginRight: 10 }}>{vetaPobocky}</span>}
        <button type="button" className="ui-dotyk" aria-expanded={napoveda} onClick={() => setNapoveda((n) => !n)} style={{ ...odkaz, fontWeight: 500, textDecoration: "underline" }}>{tr("Jak odměny fungují?")}</button>
        {napoveda && data && (
          <div style={{ marginTop: 6, padding: 10, borderRadius: 10, border, background: "var(--panel)", color: "var(--text)" }}>
            {tr("Prémie za opravy nabídnuté zákazníkovi navíc. Oprava označená na zakázce „Nabídnuto navíc“ se připíše sama {kdy}. Ručně se přidává jen to, co na zakázce není – takovou odměnu od zaměstnance schvaluje majitel nebo správce.", { kdy: kdyPripiseOdmenu(data.kdy.rezim, data.kdy.stavNazev) })}
            {admin ? ` ${tr("Vyplacený měsíc je uzavřený: změna pravidel ani zakázky jeho částky nezmění. Co do něj přibude až po vyplacení, přičte se k další výplatě.")}` : ""}
          </div>
        )}
      </div>

      {chyba && <div style={{ padding: 16, borderRadius: 12, border: "1px solid rgba(239,68,68,0.3)", background: "rgba(239,68,68,0.08)", color: "var(--text)", fontSize: 13 }}>{chyba}</div>}
      {!chyba && !stav && <div style={popisek}>{tr("Načítám…")}</div>}

      {data && !data.zapnuto && (
        <div style={{ padding: 16, borderRadius: 12, border, background: "var(--panel)", fontSize: 13, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <span>{tr("Servis zatím nemá žádné pravidlo odměn.")}</span>
          {admin && onOtevritNastaveni && <Button size="sm" variant="primary" onClick={onOtevritNastaveni}>{tr("Nastavit pravidla")}</Button>}
        </div>
      )}

      {stav && data && (
        <>
          {admin && <KeSchvaleni data={data} akce={akce} cekajiciJinde={cekajiciJinde} otevriZakazku={otevriZakazku} />}

          <div data-tour="odmeny-hlavni" style={{ display: "grid", gap: 14, gridTemplateColumns: "minmax(0, 1fr)" }}>
            {admin ? (
              <Vyplaceni
                key={`${stav.serviceId}-${stav.mesic}`}
                stav={stav}
                tentoMesic={tentoMesic}
                clenove={clenove}
                akce={akce}
                nacti={nacti}
                otevriZakazku={otevriZakazku}
                onMesic={zvolMesic}
                pokladnaDostupna={pokladnaDostupna}
                pobockaId={activeBranchId}
                pobockaNazev={nazevPobockyDat}
              />
            ) : (
              <MojeOdmeny stav={stav} tentoMesic={tentoMesic} pobockaId={activeBranchId} nacti={nacti} onPridat={pridat} />
            )}
          </div>

          {!admin && <KeSchvaleni data={data} akce={akce} cekajiciJinde={cekajiciJinde} otevriZakazku={otevriZakazku} />}

          <Sbalitelna
            klic="rozpis"
            dataTour="odmeny-zapoctene"
            nadpis={`${admin ? tr("Všechny odměny") : tr("Rozpis")} – ${mesicOdmen(mesic, true)}${zaPobocku}`}
            pocet={pocetVRozpisu}
            otevreno={!!otevrene.rozpis}
            onPrepnout={() => nastavOddil("rozpis", !otevrene.rozpis)}
          >
            <div data-tour="odmeny-filtr" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <select value={filtrRozpisu} onChange={(e) => setFiltr(e.target.value)} style={pole} aria-label={tr("Filtr podle člověka")}>
                <option value="vse">{tr("Všichni ({pocet})", { pocet: data.radky.length })}</option>
                {!admin && data.ja && !data.lide.some((l) => l.userId === data.ja) && <option value={data.ja}>{tr("Moje (0)")}</option>}
                {data.lide.map((l) => (
                  <option key={l.userId ?? "nikdo"} value={l.userId ?? ""}>{l.jmeno} ({l.pocet})</option>
                ))}
              </select>
              {admin && pocetNenabidnutych > 0 && (
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, cursor: "pointer" }} title={tr("Opravy podle pravidla, které nebyly nabídnuté navíc (zákazník s nimi přišel, nebo jde o starší zakázku bez příznaku). Jdou označit ručně.")}>
                  <input type="checkbox" checked={ukazatNenabidnute} onChange={(e) => setUkazatNenabidnute(e.target.checked)} />
                  <span>{tr("Ukázat i nenabídnuté ({pocet})", { pocet: pocetNenabidnutych })}</span>
                </label>
              )}
            </div>
            <Rozpis data={data} filtr={filtrRozpisu} ukazatNenabidnute={ukazatNenabidnute} clenove={clenove} akce={akce} otevriZakazku={otevriZakazku} kotvy />
          </Sbalitelna>

          {cekajici.length > 0 && (
            <Sbalitelna
              klic="ceka"
              dataTour="odmeny-ceka"
              nadpis={nadpisCekajicich(data.kdy.rezim, data.kdy.stavNazev)}
              pocet={cekajiciPlatne.length}
              souhrn={kc(cekajiciPlatne.reduce((s, c) => s + c.castka, 0))}
              otevreno={!!otevrene.ceka}
              onPrepnout={() => nastavOddil("ceka", !otevrene.ceka)}
            >
              <CekaNaVydani data={data} polozky={cekajici} akce={akce} otevriZakazku={otevriZakazku} />
            </Sbalitelna>
          )}

          {(admin || data.verejny) && (
            <Sbalitelna
              klic="zebricek"
              dataTour="odmeny-soucty"
              nadpis={tr("Žebříček a síň slávy – {mesic}{zaPobocku}", { mesic: mesicOdmen(mesic, true), zaPobocku })}
              otevreno={!!otevrene.zebricek}
              onPrepnout={() => nastavOddil("zebricek", !otevrene.zebricek)}
            >
              <Zebricek data={data} mesic={mesic} zaPobocku={zaPobocku} onMesic={zvolMesic} onVybratCloveka={(id) => { setFiltr(id); nastavOddil("rozpis", true); }} />
            </Sbalitelna>
          )}
        </>
      )}

      {/* Montuje se při každém otevření znovu = čistý formulář s měsícem ze stránky. */}
      {data && activeServiceId && pridavam && (
        <PridatOdmenuDialog
          open
          onClose={() => setPridavam(null)}
          onUlozeno={(vysledek) => {
            setPridavam(null);
            showToast(vysledek === "schvaleno" ? tr("Odměna přidána.") : tr("Odměna odeslána ke schválení."), "success");
            void nacti();
          }}
          serviceId={activeServiceId}
          branchId={activeBranchId}
          pravidla={data.pravidla}
          vychoziMesic={mesic}
          vychoziPravidloId={pridavam.pravidloId}
          admin={admin}
          ja={data.ja}
          clenove={clenove}
          autoSchvalovani={!!data.ja && data.autoSchvaleni.includes(data.ja)}
        />
      )}
    </div>
  );
}
