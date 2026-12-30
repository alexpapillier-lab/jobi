import { zeptejSe } from "../../lib/potvrzeni";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Input, Segmented, type SegmentedOption } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { getCachedFirmy } from "../../lib/firmy";
import { nactiNeshodyFirem, textNeshodyFirmy, type NeshodaFirmy } from "../../lib/objednavky";
import { useBranches } from "../../context/BranchContext";
import { otevriVProhlizeci } from "../../lib/platform";
import {
  POPIS_STAVU,
  jeOtevrena,
  nactiObjednavky,
  nactiOtevreneObjednavky,
  spojSOtevrenymi,
  objednavkaReklamace,
  objednavkaZakazky,
  nastavStavObjednavky,
  odpovidaHledani,
  sledovaciOdkazy,
  sledujObjednavky,
  type StavObjednavky,
  type WebObjednavka,
} from "../../lib/objednavky";
import { detailSouhlasu, mapujPodpisPrevzeti, nactiPodpisPrevzeti, textSouhlasu, type PodpisPrevzeti, type SouhlasZakazky } from "../../lib/souhlasPrevzeti";
import { tr, trD } from "../../i18n/preklad";
import { casText, datumText, datumCasText } from "../../i18n/format";
import { Tr } from "../../i18n/Tr";

/** Příjem předvyplněný z objednávky – App poslouchá a otevře Novou zakázku. */
export function zalozitZakazkuZObjednavky(objednavka: WebObjednavka) {
  window.dispatchEvent(new CustomEvent("jobsheet:zalozit-z-objednavky", { detail: { objednavka } }));
}

/**
 * Reklamace z objednávky – zařízení je u servisu v záruce (oprava dřív).
 * Zakázky otevřou okno Nová reklamace s údaji z objednávky a nabídnou
 * původní zakázku; App přepne na Zakázky.
 */
export function zalozitReklamaciZObjednavky(objednavka: WebObjednavka) {
  window.dispatchEvent(new CustomEvent("jobsheet:reklamace-z-objednavky", { detail: { objednavka } }));
}

/** Načtení + realtime + pojistky (návrat do okna, minutový interval) – sdílí Zakázky i Dnes. */
export function useObjednavky(activeServiceId: string | null, upozornitNaNove = false) {
  const [objednavky, setObjednavky] = useState<WebObjednavka[]>([]);
  const [nacteno, setNacteno] = useState(false);

  /** Pořadí dotazu a servis, jehož objednávky jsou vidět. */
  const dotaz = useRef(0);
  const zobrazenyServis = useRef<string | null>(null);
  /** Servis, u kterého se naposledy povedlo načíst vše (i vyřízené); jinak pravidelná kontrola načte všechno. */
  const kompletni = useRef<string | null>(null);
  const plneBezi = useRef(0);
  const aktualni = useRef(objednavky);
  useEffect(() => { aktualni.current = objednavky; }, [objednavky]);

  const nacti = useCallback(async () => {
    const moje = ++dotaz.current;
    kompletni.current = null;
    if (zobrazenyServis.current !== activeServiceId) {
      zobrazenyServis.current = activeServiceId;
      setObjednavky([]);
    }
    if (!activeServiceId) return;
    plneBezi.current += 1;
    try {
      const nove = await nactiObjednavky(activeServiceId);
      // Odpověď předchozího servisu nebo staršího dotazu už neplatí.
      if (moje === dotaz.current) {
        setObjednavky(nove);
        kompletni.current = activeServiceId;
      }
    } catch (e) {
      // Co už je vidět, zůstane: výpadek není „žádné objednávky“ a do minuty se načte znovu.
      console.warn("[objednavky] načtení selhalo", e);
    } finally {
      plneBezi.current -= 1;
      if (moje === dotaz.current) setNacteno(true);
    }
  }, [activeServiceId]);

  /** Pravidelná kontrola: jen nevyřízené. Vyřízené se mění jen s nimi, a pak se načte vše. */
  const zkontroluj = useCallback(async () => {
    if (!activeServiceId) return;
    if (plneBezi.current > 0) return;
    if (kompletni.current !== activeServiceId) return nacti();
    const moje = ++dotaz.current;
    try {
      const otevrene = await nactiOtevreneObjednavky(activeServiceId);
      if (moje !== dotaz.current) return;
      const spojene = spojSOtevrenymi(aktualni.current, otevrene);
      if (spojene) setObjednavky(spojene);
      else await nacti();
    } catch (e) {
      console.warn("[objednavky] kontrola selhala", e);
    }
  }, [activeServiceId, nacti]);

  useEffect(() => {
    void nacti();
    if (!activeServiceId) return;
    const odhlasit = sledujObjednavky(activeServiceId, (typ) => {
      if (typ === "INSERT" && upozornitNaNove) showToast(tr("Nová objednávka z webu"), "info");
      void nacti();
    }, () => void nacti());
    const onZmena = () => void nacti();
    const onViditelnost = () => { if (document.visibilityState === "visible") void zkontroluj(); };
    window.addEventListener("jobsheet:objednavky-zmena", onZmena);
    document.addEventListener("visibilitychange", onViditelnost);
    // Skrytá karta se neptá – při návratu do okna se načte hned (onViditelnost) a nové
    // objednávky hlásí realtime.
    const interval = window.setInterval(() => { if (document.visibilityState === "visible") void zkontroluj(); }, 60_000);
    return () => {
      odhlasit();
      window.removeEventListener("jobsheet:objednavky-zmena", onZmena);
      document.removeEventListener("visibilitychange", onViditelnost);
      window.clearInterval(interval);
    };
  }, [activeServiceId, nacti, zkontroluj, upozornitNaNove]);

  return { objednavky, setObjednavky, nacteno, nacti };
}

/**
 * Detail zakázky: „Z objednávky SRV-2026-0123 (servis.example.cz)“ a pod tím
 * „Elektronicky odsouhlaseno … (ID …)“ s rozbalitelným detailem (čas,
 * metoda, IP, prohlížeč, verze podmínek). Nic z toho = nic se neukáže.
 */
export function ZObjednavky({ ticketId, claim }: { ticketId?: string; claim?: { id: string; intake_consent?: unknown } }) {
  const [o, setO] = useState<{ externi_cislo: string; zdroj: string } | null>(null);
  const [souhlas, setSouhlas] = useState<SouhlasZakazky | null>(null);
  const [otevreno, setOtevreno] = useState(false);
  const claimId = claim?.id;
  // U reklamace je souhlas přímo na řádku reklamace, u zakázky se dotahuje.
  const souhlasReklamace = claim ? (mapujPodpisPrevzeti({ intake_consent: claim.intake_consent }).intakeConsent ?? null) : null;
  useEffect(() => {
    let zruseno = false;
    if (claimId) {
      void objednavkaReklamace(claimId).then((x) => {
        if (zruseno) return;
        setO(x);
        setOtevreno(false);
      });
      return () => { zruseno = true; };
    }
    if (!ticketId) return;
    void Promise.all([objednavkaZakazky(ticketId), nactiPodpisPrevzeti(ticketId).catch(() => ({}) as PodpisPrevzeti)]).then(([x, p]) => {
      if (zruseno) return;
      setO(x);
      setSouhlas(p.intakeConsent ?? null);
      setOtevreno(false);
    });
    return () => { zruseno = true; };
  }, [ticketId, claimId]);
  const zobrazSouhlas = claim ? souhlasReklamace : souhlas;
  if (!o && !zobrazSouhlas) return null;
  return (
    <div data-tour="detail-z-objednavky" style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--muted)", flexBasis: "100%", ...(claim ? { marginTop: 12 } : {}) }}>
      {o && (
        <div>
          <Tr t="Z objednávky <strong>{cislo}</strong>{zdroj}" strong={(o) => <strong style={{ color: "var(--text)" }}>{o}</strong>} cislo={o.externi_cislo} zdroj={o.zdroj ? ` (${o.zdroj})` : ""} />
        </div>
      )}
      {zobrazSouhlas && (
        <div>
          <button
            type="button"
            onClick={() => setOtevreno((v) => !v)}
            aria-expanded={otevreno}
            title={tr("Zobrazit detail elektronického odsouhlasení")}
            style={{ border: "none", background: "none", padding: 0, color: "var(--accent-citelny, var(--accent))", fontWeight: 700, cursor: "pointer", fontFamily: "inherit", fontSize: "inherit", textAlign: "left" }}
          >
            {otevreno ? "▾" : "▸"} {textSouhlasu(zobrazSouhlas)}
            {zobrazSouhlas.signature_url ? tr(" · s podpisem") : ""}
          </button>
          {otevreno && (
            <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "2px 10px", margin: "6px 0 0", padding: 8, borderRadius: 8, background: "var(--panel-2)" }}>
              {detailSouhlasu(zobrazSouhlas).map(([k, v]) => (
                <div key={k} style={{ display: "contents" }}>
                  <dt style={{ color: "var(--muted)" }}>{k}</dt>
                  <dd style={{ margin: 0, color: "var(--text)", overflowWrap: "anywhere" }}>{v}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
    </div>
  );
}

const casFmt = (iso: string) => datumCasText(new Date(iso), { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });

/** Štítek stavu objednávky. */
export function StitekObjednavky({ stav }: { stav: StavObjednavky }) {
  const barvy: Record<StavObjednavky, { bg: string; fg: string }> = {
    nova: { bg: "var(--accent-soft)", fg: "var(--accent-citelny, var(--accent))" },
    na_ceste: { bg: "rgba(234,179,8,0.14)", fg: "var(--warning-text, #a16207)" },
    dorazilo: { bg: "rgba(22,163,74,0.12)", fg: "var(--success-text, #16a34a)" },
    prevedeno: { bg: "var(--panel-2)", fg: "var(--muted)" },
    zrusena: { bg: "var(--panel-2)", fg: "var(--muted)" },
  };
  const b = barvy[stav] ?? barvy.nova;
  return <span style={{ display: "inline-block", padding: "2px 8px", borderRadius: 999, fontSize: 11, fontWeight: 700, background: b.bg, color: b.fg, whiteSpace: "nowrap" }}>{trD(POPIS_STAVU[stav] ?? stav)}</span>;
}

/** Sledovací čísla jako odkazy na sledování zásilky (DPD, Zásilkovna…). */
export function SledovaciCisla({ objednavka }: { objednavka: Pick<WebObjednavka, "sledovaci_cisla"> }) {
  const odkazy = sledovaciOdkazy(objednavka);
  if (odkazy.length === 0) return null;
  return (
    <span style={{ display: "inline-flex", gap: 8, flexWrap: "wrap" }}>
      {odkazy.map((o, i) =>
        o.url ? (
          <button
            key={i}
            type="button"
            onClick={(e) => { e.stopPropagation(); void otevriVProhlizeci(o.url!); }}
            title={o.smer === "zpet" ? tr("Sledovat zásilku zpět k zákazníkovi") : o.smer === "tam" ? tr("Sledovat zásilku do servisu") : tr("Sledovat zásilku")}
            style={{ border: "none", background: "none", padding: 0, color: "var(--accent-citelny, var(--accent))", fontWeight: 700, cursor: "pointer", fontFamily: "inherit", fontSize: "inherit", textDecoration: "underline" }}
          >
            {o.smer === "zpet" ? "↩ " : ""}{o.text}
          </button>
        ) : (
          <span key={i}>{o.smer === "zpet" ? "↩ " : ""}{o.text}</span>
        ),
      )}
    </span>
  );
}

/**
 * Zakázky → Příchozí objednávky: objednávky z webu servisu (API, formulář).
 *
 * Zařízení teprve jede, takže objednávka není zakázka – je to budoucí příjem.
 * Panel proto sedí nad seznamem zakázek (ne v Kalendáři jako rezervace,
 * které jsou o termínu): když zásilka dorazí, „Založit zakázku“ otevře příjem
 * předvyplněný z objednávky na stejné stránce. Bez objednávek se neukazuje.
 */
export function PrichoziObjednavky({
  activeServiceId,
  onOpenTicket,
  onOpenClaim,
}: {
  activeServiceId: string | null;
  onOpenTicket: (ticketId: string) => void;
  onOpenClaim?: (claimId: string) => void;
}) {
  const { objednavky, setObjednavky, nacti } = useObjednavky(activeServiceId, true);
  // Víc firem: objednávky, u kterých zákazník odsouhlasil list jiné firmy, než určují pravidla.
  // Seznam firem drží App (useFirmy) v synchronní cache – tady stačí číst.
  const firmy = getCachedFirmy(activeServiceId);
  const [neshody, setNeshody] = useState<Map<string, NeshodaFirmy>>(() => new Map());
  const maFirmy = firmy.length > 0;
  const pocetObjednavek = objednavky.length;
  useEffect(() => {
    if (!activeServiceId || !maFirmy) return;
    let zruseno = false;
    void nactiNeshodyFirem(activeServiceId).then((m) => { if (!zruseno) setNeshody(m); });
    return () => { zruseno = true; };
  }, [activeServiceId, maFirmy, pocetObjednavek]);
  const nazevFirmy = (id: string | null) => (id ? (firmy.find((f) => f.id === id)?.nazev ?? tr("jiná firma")) : tr("hlavní firma"));
  const { activeBranchId, branches } = useBranches();
  // Objednávka bez pobočky (smazaná pobočka) patří do výchozí, ne do všech.
  const vychoziPobocka = branches.find((b) => b.isDefault)?.id ?? null;
  const [filtr, setFiltr] = useState<FiltrObjednavek>("vse");
  const [vse, setVse] = useState(false);
  const [hledat, setHledat] = useState("");
  const [sbaleno, setSbalenoStav] = useState(nactiSbaleno);
  const setSbaleno = (v: boolean) => {
    setSbalenoStav(v);
    try { localStorage.setItem(KLIC_SBALENO, v ? "1" : "0"); } catch { /* jen pohodlí */ }
  };

  /** Bez nevyřízené objednávky je panel jen řádek; kdo hledá vyřízenou, si ho otevře. */
  const [prazdneOtevreno, setPrazdneOtevreno] = useState(false);

  const viditelne = useMemo(
    () => objednavky.filter((o) => !activeBranchId || (o.branch_id ?? vychoziPobocka ?? activeBranchId) === activeBranchId),
    [objednavky, activeBranchId, vychoziPobocka],
  );
  const otevrene = useMemo(
    () => viditelne.filter((o) => jeOtevrena(o.stav)).sort((a, b) => (PORADI[a.stav] ?? 9) - (PORADI[b.stav] ?? 9) || b.created_at.localeCompare(a.created_at)),
    [viditelne],
  );
  const vyrizene = useMemo(
    () => viditelne.filter((o) => !jeOtevrena(o.stav)).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 20),
    [viditelne],
  );
  if (viditelne.length === 0) return null;

  const prazdne = otevrene.length === 0;
  const zavreno = prazdne ? !prazdneOtevreno : sbaleno;
  const prepni = () => { if (prazdne) setPrazdneOtevreno(zavreno); else setSbaleno(!sbaleno); };

  const pocty = { dorazilo: 0, nova: 0, na_ceste: 0 } as Record<StavObjednavky, number>;
  for (const o of otevrene) pocty[o.stav] = (pocty[o.stav] ?? 0) + 1;
  const zdroje = new Set(viditelne.map((o) => o.zdroj).filter(Boolean));
  const jedenZdroj = zdroje.size === 1 ? [...zdroje][0] : null;

  // Hledání jde přes všechny objednávky (i vyřízené), filtr stavu se při něm neuplatní.
  const hleda = hledat.trim().length > 0;
  const seznam = hleda
    ? [...otevrene, ...vyrizene].filter((o) => odpovidaHledani(o, hledat))
    : filtr === "vyrizene" ? vyrizene : filtr === "vse" ? otevrene : otevrene.filter((o) => o.stav === filtr);
  const ukazane = vse ? seznam : seznam.slice(0, LIMIT);

  const volby: SegmentedOption<FiltrObjednavek>[] = [
    { value: "vse", label: tr("Vše {pocet}", { pocet: otevrene.length }) },
    ...(["dorazilo", "nova", "na_ceste"] as const)
      .filter((st) => pocty[st] > 0)
      .map((st) => ({ value: st as FiltrObjednavek, label: `${trD(POPIS_STAVU[st])} ${pocty[st]}` })),
    ...(vyrizene.length > 0 ? [{ value: "vyrizene" as FiltrObjednavek, label: tr("Vyřízené") }] : []),
  ];

  const zmenStav = async (o: WebObjednavka, stav: "na_ceste" | "dorazilo" | "zrusena") => {
    if (stav === "zrusena" && !await zeptejSe(tr("Zrušit objednávku {cislo}? Web dostane oznámení (webhook), pokud ho máte nastavený.", { cislo: o.externi_cislo }))) return;
    try {
      const ok = await nastavStavObjednavky(o.id, stav);
      if (!ok) {
        showToast(tr("Objednávku mezitím vyřídil někdo jiný"), "info");
        await nacti();
        return;
      }
      setObjednavky((prev) => prev.map((x) => (x.id === o.id ? { ...x, stav } : x)));
    } catch (e) {
      const zprava = e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : "";
      const jdeOPrava = zprava.includes("oprávnění"); // bez-prekladu: hláška serveru

      showToast(jdeOPrava ? trD(zprava) : tr("Změnu objednávky se nepodařilo uložit"), "error");
    }
  };

  const radek = (o: WebObjednavka) => {
    const zavada = o.pozadovana_oprava || o.popis_zavady || "";
    const otevrena = jeOtevrena(o.stav);
    return (
      <li key={o.id} data-objednavka={o.id} className="po-radek">
        <div className="po-cislo">
          <span className="po-mono">{o.externi_cislo}</span>
          <StitekObjednavky stav={o.stav} />
          {maFirmy && neshody.has(o.id) && (
            <span role="alert" data-testid="objednavka-neshoda-firmy" title={textNeshodyFirmy(neshody.get(o.id)!, nazevFirmy)}
              style={{ display: "inline-flex", alignItems: "center", padding: "2px 8px", borderRadius: 999, fontSize: 11, fontWeight: 700, border: "1px solid var(--warning)", background: "var(--warning-soft)", color: "var(--warning-text)" }}>
              {tr("Firma podle podpisu, ne podle pravidel")}
            </span>
          )}
        </div>
        <div className="po-zakaznik">
          <span className="po-silne po-jeden">{o.zakaznik_jmeno || tr("Zákazník")}</span>
          {o.zakaznik_telefon && <span className="po-tlumene po-jeden">{o.zakaznik_telefon}</span>}
        </div>
        <div className="po-zarizeni">
          <span className="po-jeden">
            <span className="po-silne">{o.zarizeni || tr("Zařízení neuvedeno")}</span>
            {o.sn_imei ? <span className="po-tlumene"> · {o.sn_imei}</span> : null}
          </span>
          {zavada && <span className="po-tlumene po-dva" title={zavada}>{zavada}</span>}
        </div>
        <div className="po-doprava po-tlumene">
          {o.doprava_tam && <span className="po-jeden" title={o.doprava_tam}>{o.doprava_tam}</span>}
          <SledovaciCisla objednavka={o} />
          <span className="po-jeden" title={casFmt(o.created_at)}>
            {datumFmt(o.created_at)}{!jedenZdroj && o.zdroj ? ` · ${o.zdroj}` : ""}
          </span>
        </div>
        <div className="po-akce">
          {otevrena && (
            <>
              <Button size="sm" variant="primary" onClick={() => zalozitZakazkuZObjednavky(o)}>{tr("Založit zakázku")}</Button>
              <Button size="sm" variant="soft" onClick={() => zalozitReklamaciZObjednavky(o)} title={tr("Zařízení je v záruce – založit reklamaci k původní zakázce")}>{tr("Reklamace")}</Button>
              {o.stav !== "dorazilo" && <Button size="sm" variant="soft" onClick={() => void zmenStav(o, "dorazilo")}>{tr("Dorazilo")}</Button>}
              <Button size="sm" variant="ghost" onClick={() => void zmenStav(o, "zrusena")} title={tr("Zrušit objednávku")}>{tr("Zrušit")}</Button>
            </>
          )}
          {o.stav === "prevedeno" && o.ticket_id && (
            <Button size="sm" variant="soft" onClick={() => onOpenTicket(o.ticket_id!)}>{tr("Otevřít zakázku")}</Button>
          )}
          {o.stav === "prevedeno" && !o.ticket_id && o.claim_id && onOpenClaim && (
            <Button size="sm" variant="soft" onClick={() => onOpenClaim(o.claim_id!)}>{tr("Otevřít reklamaci")}</Button>
          )}
        </div>
      </li>
    );
  };

  return (
    <section data-tour="orders-objednavky" aria-label={tr("Příchozí objednávky z webu")} className="po-panel">
      <style>{STYL}</style>
      <div className="po-hlavicka">
        <button type="button" className="po-titulek" onClick={prepni} aria-expanded={!zavreno}>
          <span aria-hidden="true" className="po-sipka" style={{ transform: zavreno ? "rotate(-90deg)" : undefined }}>▾</span>
          <span>{tr("Příchozí objednávky")}</span>
          {otevrene.length > 0 && <span className="po-pocet">{otevrene.length}</span>}
          {jedenZdroj && <span className="po-tlumene po-zdroj">z {jedenZdroj}</span>}
        </button>
        {zavreno ? (
          <span className="po-tlumene po-souhrn">
            {prazdne ? tr("Žádná nevyřízená") : (["dorazilo", "nova", "na_ceste"] as const).filter((st) => pocty[st] > 0).map((st) => `${trD(POPIS_STAVU[st])} ${pocty[st]}`).join(" · ")}
          </span>
        ) : (
          <div className="po-ovladani">
            <Input
              type="search"
              className="po-hledat"
              value={hledat}
              onChange={(e) => { setHledat(e.target.value); setVse(false); }}
              onKeyDown={(e) => { if (e.key === "Escape") setHledat(""); }}
              placeholder={tr("Hledat číslo, jméno, telefon, zařízení…")}
              aria-label={tr("Hledat v příchozích objednávkách")}
            />
            {!hleda && volby.length > 2 && (
              <Segmented
                size="sm"
                ariaLabel={tr("Filtr objednávek")}
                value={filtr}
                options={volby}
                onChange={(v) => { setFiltr(v); setVse(false); }}
              />
            )}
          </div>
        )}
      </div>
      {!zavreno && (
        <>
          {seznam.length === 0 ? (
            <div className="po-tlumene" style={{ fontSize: 13, padding: "6px 2px" }}>
              {hleda ? tr("Nic neodpovídá „{hledat}“.", { hledat: hledat.trim() }) : filtr === "vyrizene" ? tr("Žádná vyřízená objednávka.") : tr("Žádná nevyřízená objednávka.")}
            </div>
          ) : (
            <ul className="po-seznam">{ukazane.map(radek)}</ul>
          )}
          {seznam.length > LIMIT && (
            <button type="button" className="po-vice" onClick={() => setVse(!vse)}>
              {vse ? tr("Zobrazit méně") : tr("Zobrazit všech {pocet}", { pocet: seznam.length })}
            </button>
          )}
        </>
      )}
    </section>
  );
}

type FiltrObjednavek = "vse" | "vyrizene" | StavObjednavky;

/** Nahoře to, co čeká na akci: dorazilo → založit zakázku, nová → čeká na odeslání. */
const PORADI: Partial<Record<StavObjednavky, number>> = { dorazilo: 0, nova: 1, na_ceste: 2 };
const LIMIT = 5;
const KLIC_SBALENO = "jobi_objednavky_sbaleno_v1";

function nactiSbaleno(): boolean {
  try { return localStorage.getItem(KLIC_SBALENO) === "1"; } catch { return false; }
}

const datumFmt = (iso: string) => {
  const d = new Date(iso);
  const dnes = new Date();
  const vcera = new Date(dnes.getFullYear(), dnes.getMonth(), dnes.getDate() - 1);
  const cas = casText(d);
  if (d.toDateString() === dnes.toDateString()) return tr("dnes {cas}", { cas });
  if (d.toDateString() === vcera.toDateString()) return tr("včera {cas}", { cas });
  return datumText(d, { day: "numeric", month: "numeric" });
};

/** Řádek je mřížka, aby tlačítka seděla vpravo vždy na stejném místě. */
const STYL = `
.po-panel{padding:12px 14px;border-radius:12px;border:1px solid var(--border);background:var(--panel-2)}
.po-hlavicka{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.po-titulek{display:inline-flex;align-items:center;gap:8px;border:none;background:none;padding:0;font:inherit;font-weight:900;font-size:14px;color:var(--text);cursor:pointer}
.po-sipka{display:inline-block;font-size:12px;color:var(--muted);transition:transform .15s}
.po-pocet{min-width:20px;padding:1px 7px;border-radius:999px;background:var(--accent);color:var(--accent-fg);font-size:11px;font-weight:800;text-align:center}
.po-zdroj{font-weight:500;font-size:12px}
.po-souhrn{font-size:12px}
.po-ovladani{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.po-hledat{width:260px;max-width:100%;height:30px;font-size:13px}
.po-tlumene{color:var(--muted)}
.po-silne{font-weight:700;color:var(--text)}
.po-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:800;font-size:12px}
.po-jeden{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.po-dva{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.po-seznam{list-style:none;margin:10px 0 0;padding:0;border:1px solid var(--border);border-radius:10px;background:var(--panel);overflow:hidden}
.po-radek{display:grid;grid-template-columns:118px minmax(130px,1fr) minmax(180px,2.2fr) minmax(130px,1fr) auto;gap:14px;align-items:center;padding:10px 12px;font-size:13px}
.po-radek+.po-radek{border-top:1px solid var(--border)}
.po-radek:hover{background:var(--panel-2)}
.po-cislo,.po-zakaznik,.po-zarizeni,.po-doprava{display:grid;gap:3px;min-width:0}
.po-cislo,.po-doprava{justify-items:start}
.po-doprava{font-size:12px}
.po-akce{display:flex;gap:6px;justify-content:flex-end;flex-wrap:nowrap}
.po-vice{margin-top:8px;border:none;background:none;padding:2px;font:inherit;font-size:12px;font-weight:700;color:var(--accent-pismo, var(--accent));cursor:pointer}
@media (max-width:1100px){
  .po-radek{grid-template-columns:118px minmax(0,1fr) minmax(0,1.6fr) auto;}
  .po-doprava{display:none}
}
@media (max-width:760px){
  .po-ovladani,.po-hledat{width:100%}
  .po-radek{grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"cislo cislo" "zak zak" "zar zar" "akce akce";gap:6px}
  .po-cislo{grid-area:cislo;display:flex;gap:8px;align-items:center}
  .po-zakaznik{grid-area:zak;display:flex;flex-wrap:wrap;gap:0 8px}
  .po-zarizeni{grid-area:zar}
  .po-akce{grid-area:akce;justify-content:flex-start;flex-wrap:wrap}
}
`;
