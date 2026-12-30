import { useMemo, useState } from "react";
import { Button, Input, Segmented } from "../../components/ui";
import { StatusBadge } from "../../components/tickets/StatusBadge";
import { PrepravaDpd } from "../../components/PrepravaDpd";
import { PrepravaPpl } from "../../components/PrepravaPpl";
import type { NastaveniDpd, ObjednavkaDpd } from "../../lib/prepravaDpd";
import { jeZiva, vychoziDopravce, type Dopravce, type NastaveniPpl, type ZasilkaPpl } from "../../lib/prepravaPpl";
import {
  cisloZasilky,
  historieZasilky,
  muzeJetDomu,
  nabidkaDoKonceptu,
  nactiZakazkuPodleKodu,
  nepreveztePolozky,
  odeberZeZasilky,
  pridejDoZasilky,
  pridejDoZasilkyVice,
  prevezmiZasilku,
  ulozHlavickuZasilky,
  umisteniZakazky,
  type Zasilka,
  type ZakazkaZasilky,
} from "../../lib/zasilky";
import { DOPRAVCI, najdiPodleKodu, nazevDopravce, odkazSledovani } from "../../lib/zasilkyPrehled";
import { datumZasilky, PoleCisla, pocetZakazek, StitekStavu } from "./spolecne";
import { tr, trN } from "../../i18n/preklad";
import { Tr } from "../../i18n/Tr";

type Akce = (co: () => Promise<void>, hotovo?: string) => Promise<boolean>;

/**
 * Pravý panel: jedna zásilka. Nahoře kroky Koncept → Na cestě → Převzato,
 * pod nimi dopravce, sledovací číslo a poznámka, potom podle stavu buď
 * plnění konceptu, nebo převzetí. Hlavní akce je vždycky dole v patě.
 * Komponenta se pro každou zásilku montuje znovu (key), výběry se nepřenáší.
 */
export function DetailZasilky({
  z,
  serviceId,
  zakazky,
  kandidati,
  nazevPobocky,
  jmeno,
  stavZakazky,
  jeHotova,
  stavyDomu,
  zaneprazdneno,
  akce,
  dpd,
  dpdObjednavka,
  ppl,
  pplZasilka,
  pobockaMaSvozPpl,
  dopravceTrasy,
  onNacti,
  onOpenTicket,
  onProtokol,
  onOdeslat,
  onSmazat,
  onStorno,
  onZpet,
}: {
  z: Zasilka;
  serviceId: string | null;
  zakazky: Map<string, ZakazkaZasilky>;
  /** Zakázky na pobočce odeslání, které jdou do konceptu (jen u konceptu). */
  kandidati: ZakazkaZasilky[];
  nazevPobocky: (id: string) => string;
  jmeno: (userId: string) => string | null | undefined;
  stavZakazky: (key: string) => { label: string; bg?: string; fg?: string; isFinal?: boolean } | undefined;
  jeHotova: (key: string) => boolean;
  /** Stavy, ve kterých zakázka může jet domů; null = servis nevybral (všechny). */
  stavyDomu: string[] | null;
  zaneprazdneno: boolean;
  akce: Akce;
  dpd: NastaveniDpd | null;
  dpdObjednavka: ObjednavkaDpd | null;
  ppl: NastaveniPpl | null;
  pplZasilka: ZasilkaPpl | null;
  /** Pobočka odeslání má pravidelný svoz PPL (výchozí dopravce PPL). */
  pobockaMaSvozPpl: boolean;
  /** Výchozí dopravce nastavený pro trasu zásilky; null = automaticky. */
  dopravceTrasy: Dopravce | null;
  onNacti: () => void;
  onOpenTicket: (ticketId: string) => void;
  onProtokol: () => void;
  onOdeslat: () => void;
  onSmazat: () => void;
  onStorno: () => void;
  /** Mobil: zpět na seznam. */
  onZpet?: () => void;
}) {
  const [vybraneKPrevzeti, setVybraneKPrevzeti] = useState<Set<string>>(new Set());
  const [vybraneKPridani, setVybraneKPridani] = useState<Set<string>>(new Set());
  const [hledat, setHledat] = useState("");
  const [iHotove, setIHotove] = useState(false);
  const [jinyDopravce, setJinyDopravce] = useState(false);

  const koncept = z.status === "draft";
  const naCeste = z.status === "sent";
  const upravitHlavicku = koncept || naCeste;
  const chybi = nepreveztePolozky(z);
  const dpdZive = dpdObjednavka && dpdObjednavka.status !== "cancelled" ? dpdObjednavka : null;
  const pplZive = pplZasilka && jeZiva(pplZasilka) ? pplZasilka : null;
  const historie = useMemo(
    () => historieZasilky(z, (id) => zakazky.get(id)?.code, dpdObjednavka, pplZasilka && pplZasilka.status !== "error" ? pplZasilka : null),
    [z, zakazky, dpdObjednavka, pplZasilka],
  );
  /* Dopravce: živá přeprava rozhoduje; jinak výchozí podle nastavení trasy,
     bez něj podle svozu pobočky odeslání (z pobočky se svozem PPL jede PPL,
     odjinud DPD), uživatel může přepnout. */
  const vychozi = vychoziDopravce({ dpd: !!dpd?.zapnuto, ppl: !!ppl?.zapnuto, pobockaMaSvozPpl, dopravceTrasy });
  const [zvolenyDopravce, setZvolenyDopravce] = useState<Dopravce | null>(null);
  const dopravce: Dopravce | null = dpdZive ? "dpd" : pplZive ? "ppl" : zvolenyDopravce ?? vychozi;
  const obaDopravci = !!dpd?.zapnuto && !!ppl?.zapnuto && !dpdZive && !pplZive && (koncept || naCeste);
  const prepinacDopravce = obaDopravci ? (
    <Segmented<Dopravce>
      size="sm"
      ariaLabel={tr("Dopravce přepravy")}
      value={dopravce ?? "ppl"}
      onChange={setZvolenyDopravce}
      options={[
        // bez-prekladu: jména dopravců
        { value: "ppl", label: pobockaMaSvozPpl ? tr("PPL (svoz)") : "PPL" },
        // bez-prekladu: jména dopravců
        { value: "dpd", label: "DPD" },
      ]}
    />
  ) : undefined;
  const odkaz = odkazSledovani(z.carrier, z.trackingNumber);
  const vlastniDopravce = !!z.carrier && !DOPRAVCI.some((d) => d.toLowerCase() === z.carrier.toLowerCase());

  /* Nabídka do konceptu: vracející se domů (zakázky cílové pobočky ve stavech,
     které servis vybral) zvlášť a nahoru, hotové napřed; ostatní bez hotových,
     pokud je uživatel nechce. */
  const nabidka = useMemo(() => {
    if (!koncept) return { domu: [] as ZakazkaZasilky[], ostatni: [] as ZakazkaZasilky[] };
    return nabidkaDoKonceptu(kandidati, {
      vZasilce: z.polozky.map((p) => p.ticketId),
      cilovaPobockaId: z.toBranchId,
      hledat,
      iHotove,
      jeHotova,
      stavyDomu,
    });
  }, [koncept, z, kandidati, hledat, iHotove, jeHotova, stavyDomu]);
  const LIMIT = 80;

  const ulozHlavicku = (patch: { carrier?: string; trackingNumber?: string; note?: string }) => void akce(() => ulozHlavickuZasilky(z.id, patch));

  /* Skener / číslo: v konceptu přidá, na cestě označí k převzetí. */
  const naKod = async (kod: string): Promise<{ ok: boolean; text: string }> => {
    if (koncept) {
      const vZasilce = najdiPodleKodu(kod, z.polozky.map((p) => zakazky.get(p.ticketId)).filter((t): t is ZakazkaZasilky => !!t));
      if (vZasilce) return { ok: true, text: tr("{kod} už v zásilce je.", { kod: vZasilce.code }) };
      let t = najdiPodleKodu(kod, kandidati);
      if (!t && serviceId) {
        const nalezena = await nactiZakazkuPodleKodu(serviceId, kod).catch(() => "vypadek" as const);
        if (nalezena === "vypadek") return { ok: false, text: tr("Zakázku „{kod}“ se nepodařilo ověřit. Zkontrolujte připojení a načtěte ji znovu.", { kod }) };
        if (!nalezena) return { ok: false, text: tr("Zakázku „{kod}“ jsme nenašli.", { kod }) };
        const u = umisteniZakazky(nalezena);
        if (u.druh === "na_ceste") return { ok: false, text: tr("{kod} právě cestuje v jiné zásilce.", { kod: nalezena.code }) };
        const kde = u.druh === "jinde" ? u.branchId : nalezena.branchId;
        if (kde !== z.fromBranchId) return { ok: false, text: kde
          ? tr("{kod} není na pobočce {pobocka} (je v pobočce {kde}).", { kod: nalezena.code, pobocka: nazevPobocky(z.fromBranchId), kde: nazevPobocky(kde) })
          : tr("{kod} není na pobočce {pobocka}.", { kod: nalezena.code, pobocka: nazevPobocky(z.fromBranchId) }) };
        t = nalezena;
      }
      if (!t) return { ok: false, text: tr("Zakázku „{kod}“ jsme nenašli.", { kod }) };
      const pridana = t;
      const ok = await akce(() => pridejDoZasilky(z.id, pridana.id));
      return ok ? { ok: true, text: tr("Přidáno: {kody}", { kody: `${pridana.code} ${pridana.title}` }) } : { ok: false, text: tr("{kod} se nepodařilo přidat.", { kod: pridana.code }) };
    }
    const polozkyZakazky = z.polozky.map((p) => zakazky.get(p.ticketId)).filter((t): t is ZakazkaZasilky => !!t);
    const t = najdiPodleKodu(kod, polozkyZakazky);
    if (!t) return { ok: false, text: tr("„{kod}“ v této zásilce není.", { kod }) };
    if (!chybi.some((p) => p.ticketId === t.id)) return { ok: true, text: tr("{kod} už je převzatá.", { kod: t.code }) };
    const n = new Set(vybraneKPrevzeti).add(t.id);
    setVybraneKPrevzeti(n);
    return { ok: true, text: tr("{kod} označena k převzetí ({vybrano} z {celkem}).", { kod: t.code, vybrano: n.size, celkem: chybi.length }) };
  };

  const radek = (ticketId: string, t: ZakazkaZasilky | undefined, opts: { vybrano?: boolean; onVyber?: (v: boolean) => void; vpravo?: React.ReactNode; domu?: boolean }) => {
    const meta = t?.status ? stavZakazky(t.status) : undefined;
    const domu = opts.domu ?? (!!t?.branchId && t.branchId === z.toBranchId);
    const cizi = !domu && !!t?.branchId && t.branchId !== z.fromBranchId;
    return (
      <div key={ticketId} className={["zs-polozka", opts.vybrano ? "zs-polozka--vybrana" : domu ? "zs-polozka--domu" : ""].filter(Boolean).join(" ")}>
        {opts.onVyber && (
          <input type="checkbox" checked={!!opts.vybrano} onChange={(e) => opts.onVyber?.(e.target.checked)} aria-label={t?.code ? tr("Vybrat {kod}", { kod: t.code }) : tr("Vybrat zakázku")} />
        )}
        <div className="zs-polozka__text">
          <span className="zs-polozka__zarizeni">
            <button type="button" className="zs-polozka__kod" onClick={() => onOpenTicket(ticketId)} title={tr("Otevřít zakázku")}>{t?.code || tr("zakázka")}</button>{" "}
            {t ? t.title : tr("zakázka mimo váš přístup")}
          </span>
          {t && <span className="zs-polozka__sub">{[t.customerName, t.serial].filter(Boolean).join(" · ")}</span>}
        </div>
        <div className="zs-polozka__vpravo">
          {domu && t?.branchId ? (
            <span className="zs-stitek zs-stitek--domu" title={tr("Zakázka z pobočky {pobocka} – touhle zásilkou se vrací domů", { pobocka: nazevPobocky(t.branchId) })}>{tr("domů → {pobocka}", { pobocka: nazevPobocky(t.branchId) })}</span>
          ) : cizi && t?.branchId ? (
            <span className="zs-stitek zs-stitek--koncept" title={tr("Přijato na pobočce {pobocka}", { pobocka: nazevPobocky(t.branchId) })}>{nazevPobocky(t.branchId)}</span>
          ) : null}
          {meta && <StatusBadge label={meta.label} bg={meta.bg ?? "var(--muted)"} fg={meta.fg} isFinal={meta.isFinal} size="sm" />}
          {opts.vpravo}
        </div>
      </div>
    );
  };

  /* Kroky nahoře. */
  const kroky: Array<{ nazev: string; kdy: string | null; kdo: string | null; stav: "hotovo" | "ted" | "ceka" | "storno" }> = [
    { nazev: tr("Koncept"), kdy: z.createdAt, kdo: z.createdBy, stav: koncept ? "ted" : "hotovo" },
    { nazev: tr("Na cestě"), kdy: z.sentAt, kdo: z.sentBy, stav: koncept ? "ceka" : naCeste ? "ted" : z.sentAt ? "hotovo" : "ceka" },
    z.status === "cancelled"
      ? { nazev: tr("Stornováno"), kdy: z.cancelledAt, kdo: z.cancelledBy, stav: "storno" }
      : { nazev: tr("Převzato v pobočce {cizi}", { cizi: nazevPobocky(z.toBranchId) }), kdy: z.receivedAt, kdo: z.receivedBy, stav: z.status === "received" ? "hotovo" : "ceka" },
  ];

  const vybraneVidet = [...vybraneKPridani].filter((id) => nabidka.domu.some((t) => t.id === id) || nabidka.ostatni.some((t) => t.id === id));

  return (
    <div className="zs-panel" data-tour="zasilky-detail">
      <div className="zs-detail__hlava">
        <div style={{ minWidth: 0 }}>
          {onZpet && <button type="button" data-zpet className="zs-zpet" onClick={onZpet}>{tr("‹ Zásilky")}</button>}
          <div className="zs-detail__nazev">
            {cisloZasilky(z)} · {nazevPobocky(z.fromBranchId)} → {nazevPobocky(z.toBranchId)} <StitekStavu z={z} />
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            {pocetZakazek(z.polozky.length)}{z.note ? ` · ${z.note}` : ""}
            {koncept ? tr(" · obsah jde měnit, dokud zásilku neodešlete") : ""}
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <Button data-tour="zasilky-protokol" size="sm" variant="soft" onClick={onProtokol} disabled={z.polozky.length === 0}>{tr("Předávací protokol")}</Button>
          {naCeste && (
            <Button size="sm" variant="ghost" onClick={onStorno} disabled={zaneprazdneno} title={tr("Zásilka nikam nejede – nepřevzaté zakázky se vrátí na pobočku odeslání")}>{tr("Stornovat")}</Button>
          )}
          {koncept && (
            <Button size="sm" variant="ghost" onClick={onSmazat} disabled={zaneprazdneno || !!dpdZive || !!pplZive}
              title={dpdZive ? tr("Koncept má objednanou přepravu DPD – nejdřív ji zrušte") : pplZive ? tr("Koncept má založenou přepravu PPL – nejdřív ji zrušte") : undefined}>{tr("Smazat koncept")}</Button>
          )}
        </div>
      </div>

      <ol className="zs-kroky" aria-label={tr("Průběh zásilky")} style={{ listStyle: "none", margin: 0 }}>
        {kroky.map((k, i) => (
          <li key={k.nazev} style={{ display: "contents" }}>
            {i > 0 && <span className={`zs-kroky__cara${k.stav === "hotovo" || k.stav === "ted" ? " zs-kroky__cara--hotovo" : ""}`} aria-hidden="true" />}
            <span className={`zs-krok zs-krok--${k.stav}`} aria-current={k.stav === "ted" ? "step" : undefined}>
              <span className="zs-krok__bod">{k.stav === "hotovo" ? "✓" : k.stav === "storno" ? "×" : i + 1}</span>
              <span>
                <span className="zs-krok__nazev" style={{ display: "block" }}>{k.nazev}</span>
                <span className="zs-krok__kdy">
                  {k.kdy && k.stav !== "ceka" ? `${datumZasilky(k.kdy)}${k.kdo ? ` · ${jmeno(k.kdo) ?? tr("člen týmu")}` : ""}` : k.stav === "ceka" && i === 2 && naCeste ? tr("čeká na převzetí") : "—"}
                </span>
              </span>
            </span>
          </li>
        ))}
      </ol>

      <div className="zs-hlavicka" data-tour="zasilky-hlavicka">
        <div>
          <span className="zs-popisek">{tr("Dopravce")}</span>
          {upravitHlavicku ? (
            <>
              <div className="zs-dopravci" role="group" aria-label={tr("Dopravce")}>
                {DOPRAVCI.map((d) => (
                  <button key={d} type="button" className="zs-dopravce" aria-pressed={z.carrier.toLowerCase() === d.toLowerCase()} disabled={zaneprazdneno}
                    onClick={() => { setJinyDopravce(false); ulozHlavicku({ carrier: z.carrier.toLowerCase() === d.toLowerCase() ? "" : d }); }}>
                    {nazevDopravce(d)}
                  </button>
                ))}
                <button type="button" className="zs-dopravce" aria-pressed={vlastniDopravce || jinyDopravce} onClick={() => setJinyDopravce(true)}>{tr("Jiný…")}</button>
              </div>
              {(vlastniDopravce || jinyDopravce) && (
                <Input key={`${z.id}-c-${z.carrier}`} defaultValue={vlastniDopravce ? z.carrier : ""} placeholder={tr("název dopravce")} aria-label={tr("Jiný dopravce")} autoFocus={jinyDopravce && !vlastniDopravce}
                  onBlur={(e) => { if (e.target.value.trim() !== z.carrier) ulozHlavicku({ carrier: e.target.value }); }} />
              )}
            </>
          ) : (
            <span style={{ fontWeight: 650 }}>{nazevDopravce(z.carrier) || "—"}</span>
          )}
        </div>
        <div>
          <span className="zs-popisek">{tr("Sledovací číslo")}</span>
          {upravitHlavicku ? (
            <Input key={`${z.id}-t-${z.trackingNumber}`} defaultValue={z.trackingNumber} placeholder={koncept ? tr("vyplníte i po odeslání") : tr("číslo balíku")} aria-label={tr("Sledovací číslo")}
              onBlur={(e) => { if (e.target.value.trim() !== z.trackingNumber) ulozHlavicku({ trackingNumber: e.target.value }); }} />
          ) : (
            <span style={{ fontWeight: 650 }}>{z.trackingNumber || "—"}</span>
          )}
          {odkaz && <a href={odkaz} target="_blank" rel="noreferrer" style={{ fontSize: 12, fontWeight: 700, color: "var(--accent-pismo, var(--accent))" }}>{tr("Sledovat u dopravce ↗")}</a>}
        </div>
        <div>
          <span className="zs-popisek">{tr("Poznámka")}</span>
          {upravitHlavicku ? (
            <Input key={`${z.id}-n-${z.note}`} defaultValue={z.note} placeholder={tr("např. 2 krabice, křehké")} aria-label={tr("Poznámka")}
              onBlur={(e) => { if (e.target.value.trim() !== z.note) ulozHlavicku({ note: e.target.value }); }} />
          ) : (
            <span>{z.note || "—"}</span>
          )}
        </div>
      </div>

      {dopravce === "dpd" && (dpd?.zapnuto || dpdZive) && (
        <div className="zs-sekce">
          <PrepravaDpd
            shipmentId={z.id}
            cislo={cisloZasilky(z)}
            objednavka={dpdObjednavka}
            muzeObjednat={(koncept || naCeste) && !!dpd?.zapnuto}
            testovaci={!!dpd?.testovaci}
            serviceId={serviceId}
            prepinac={prepinacDopravce}
            onZmena={onNacti}
          />
        </div>
      )}
      {dopravce === "ppl" && (ppl?.zapnuto || pplZive) && (
        <div className="zs-sekce">
          <PrepravaPpl
            shipmentId={z.id}
            cislo={cisloZasilky(z)}
            zasilka={pplZasilka}
            muzeObjednat={(koncept || naCeste) && !!ppl?.zapnuto}
            pobockaMaSvoz={pobockaMaSvozPpl}
            serviceId={serviceId}
            prepinac={prepinacDopravce}
            onZmena={onNacti}
          />
        </div>
      )}

      {koncept && nabidka.domu.length > 0 && !hledat && (
        <div className="zs-sekce">
          <div className="zs-navrh">
            <span><Tr t={trN(nabidka.domu.length, "<b>{n} zakázka z pobočky {domu}</b> leží v pobočce {tady} a může jet domů.", "<b>{n} zakázky z pobočky {domu}</b> leží v pobočce {tady} a můžou jet domů.", "<b>{n} zakázek z pobočky {domu}</b> leží v pobočce {tady} a můžou jet domů.")} b={(o) => <b>{o}</b>} domu={nazevPobocky(z.toBranchId)} tady={nazevPobocky(z.fromBranchId)} /></span>
            <Button size="sm" variant="primary" disabled={zaneprazdneno} onClick={() => void akce(() => pridejDoZasilkyVice(z.id, nabidka.domu.map((t) => t.id)), tr("Přidáno: {zakazky}.", { zakazky: pocetZakazek(nabidka.domu.length) }))}>
              {nabidka.domu.length === 1 ? tr("Přidat ji") : tr("Přidat všechny {pocet}", { pocet: nabidka.domu.length })}
            </Button>
          </div>
          {!stavyDomu && (
            <div className="zs-navrh__pozn" data-tour="zasilky-stavy-domu-tip">
              {tr("Nabízíme všechny zakázky pobočky {pobocka} bez ohledu na stav.", { pobocka: nazevPobocky(z.toBranchId) })}{" "}
              <button type="button" className="zs-odkaz" onClick={() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "orders_zasilky" } }))}>
                {tr("Vyberte stavy, ve kterých posíláte domů")}
              </button>{" "}
              {tr("(např. „K otestování“).")}
            </div>
          )}
        </div>
      )}

      <div className="zs-sekce">
        {(koncept || chybi.length > 0) && (
          <PoleCisla
            dataTour="zasilky-sken"
            popis={koncept ? tr("Naskenujte nebo napište číslo zakázky a stiskněte Enter") : tr("Naskenujte nebo napište číslo zakázky, kterou máte v ruce")}
            akce={koncept ? tr("Přidat") : tr("Označit")}
            onKod={naKod}
            disabled={zaneprazdneno}
          />
        )}
        <div className="zs-sekce__nadpis">
          <span>{koncept ? tr("V zásilce") : tr("Zakázky v zásilce")} ({z.polozky.length})</span>
          {naCeste && chybi.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setVybraneKPrevzeti(vybraneKPrevzeti.size === chybi.length ? new Set() : new Set(chybi.map((p) => p.ticketId)))}>
              {vybraneKPrevzeti.size === chybi.length ? tr("Zrušit výběr") : tr("Vybrat vše")}
            </Button>
          )}
        </div>
        <div data-tour="zasilky-polozky">
          {z.polozky.length === 0 ? (
            <div className="zs-prazdne" style={{ padding: 16 }}>
              {koncept ? tr("Zatím prázdná. Naskenujte číslo zakázky, nebo ji vyberte níže.") : tr("Zásilka bez zakázek (díly, nářadí, dokumenty).")}
            </div>
          ) : (
            <div className="zs-polozky">
              {z.polozky.map((p) => {
                const t = zakazky.get(p.ticketId);
                if (koncept) {
                  return radek(p.ticketId, t, { vpravo: <Button size="sm" variant="ghost" disabled={zaneprazdneno} onClick={() => void akce(() => odeberZeZasilky(z.id, p.ticketId))}>{tr("Odebrat")}</Button> });
                }
                if (p.receivedAt || !naCeste) {
                  return radek(p.ticketId, t, { vpravo: p.receivedAt ? <span style={{ fontSize: 12, color: "var(--success-text)", whiteSpace: "nowrap" }}>{tr("✓ převzato {kdy}", { kdy: datumZasilky(p.receivedAt) })}</span> : null });
                }
                return radek(p.ticketId, t, {
                  vybrano: vybraneKPrevzeti.has(p.ticketId),
                  onVyber: (v) => setVybraneKPrevzeti((prev) => { const n = new Set(prev); if (v) n.add(p.ticketId); else n.delete(p.ticketId); return n; }),
                });
              })}
            </div>
          )}
        </div>
      </div>

      {koncept && (
        <div className="zs-sekce" data-tour="zasilky-pridat-zakazky">
          <div className="zs-sekce__nadpis">
            <span>{tr("Další zakázky na pobočce {pobocka}", { pobocka: nazevPobocky(z.fromBranchId) })}</span>
            <Segmented<"rozpracovane" | "vse">
              size="sm"
              ariaLabel={tr("Které zakázky nabízet")}
              value={iHotove ? "vse" : "rozpracovane"}
              onChange={(v) => setIHotove(v === "vse")}
              options={[{ value: "rozpracovane", label: tr("Rozpracované") }, { value: "vse", label: tr("I hotové") }]}
            />
          </div>
          <Input data-tour="zasilky-hledat" type="search" value={hledat} onChange={(e) => setHledat(e.target.value)} placeholder={tr("Hledat podle čísla, zařízení, zákazníka nebo IMEI…")} aria-label={tr("Hledat zakázku")} />
          {nabidka.domu.length === 0 && nabidka.ostatni.length === 0 ? (
            <div className="zs-prazdne" style={{ padding: 16 }}>{hledat ? tr("Nic neodpovídá hledání.") : tr("Žádná další zakázka na této pobočce k odeslání.")}</div>
          ) : (
            <div className="zs-polozky" style={{ maxHeight: 440, overflowY: "auto" }}>
              {[...nabidka.domu, ...nabidka.ostatni].slice(0, LIMIT).map((t) =>
                radek(t.id, t, {
                  domu: muzeJetDomu(t, z.toBranchId, stavyDomu),
                  vybrano: vybraneKPridani.has(t.id),
                  onVyber: (v) => setVybraneKPridani((prev) => { const n = new Set(prev); if (v) n.add(t.id); else n.delete(t.id); return n; }),
                  vpravo: <Button size="sm" variant="soft" disabled={zaneprazdneno} onClick={() => void akce(() => pridejDoZasilky(z.id, t.id))}>{tr("Přidat")}</Button>,
                }),
              )}
            </div>
          )}
          {nabidka.domu.length + nabidka.ostatni.length > LIMIT && (
            <div style={{ fontSize: 12, color: "var(--muted)" }}>{tr("Zobrazeno {limit} z {pocet}. Upřesněte hledání.", { limit: LIMIT, pocet: nabidka.domu.length + nabidka.ostatni.length })}</div>
          )}
          {vybraneVidet.length > 0 && (
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <Button size="sm" variant="ghost" onClick={() => setVybraneKPridani(new Set())}>{tr("Zrušit výběr")}</Button>
              <Button size="sm" variant="primary" disabled={zaneprazdneno}
                onClick={() => void akce(() => pridejDoZasilkyVice(z.id, vybraneVidet), tr("Přidáno: {zakazky}.", { zakazky: pocetZakazek(vybraneVidet.length) })).then((ok) => { if (ok) setVybraneKPridani(new Set()); })}>
                {tr("Přidat vybrané ({pocet})", { pocet: vybraneVidet.length })}
              </Button>
            </div>
          )}
        </div>
      )}

      {koncept && (
        <div className="zs-pata">
          <span className="zs-pata__text">{tr("Po odeslání se zakázky označí „na cestě“ a pobočka {pobocka} uvidí zásilku u Zásilek v navigaci.", { pobocka: nazevPobocky(z.toBranchId) })}</span>
          <Button data-tour="zasilky-odeslat" variant="primary" disabled={zaneprazdneno} onClick={onOdeslat}
            title={z.polozky.length === 0 ? tr("Odeslat bez zakázek – vezete jiné věci (díly, nářadí, dokumenty)") : undefined}>
            {tr("Odeslat zásilku ({pocet})", { pocet: z.polozky.length })}
          </Button>
        </div>
      )}
      {naCeste && chybi.length > 0 && (
        <div className="zs-pata" data-tour="zasilky-prevzeti">
          <span className="zs-pata__text">
            <Tr t="Vybráno <b>{vybrano} z {celkem}</b>. Zaškrtněte, co v krabici je – nezaškrtnuté zůstane „na cestě“ a půjde převzít později." b={(o) => <b style={{ color: "var(--text)" }}>{o}</b>} vybrano={vybraneKPrevzeti.size} celkem={chybi.length} />
          </span>
          <Button data-tour="zasilky-prevzit" variant="primary" disabled={zaneprazdneno || vybraneKPrevzeti.size === 0}
            onClick={() => void akce(() => prevezmiZasilku(z.id, [...vybraneKPrevzeti]), tr("Zakázky převzaty.")).then((ok) => { if (ok) setVybraneKPrevzeti(new Set()); })}>
            {vybraneKPrevzeti.size > 0 ? trN(vybraneKPrevzeti.size, "Převzít {n} zakázku", "Převzít {n} zakázky", "Převzít {n} zakázek") : tr("Převzít vybrané")}
          </Button>
        </div>
      )}
      {naCeste && z.polozky.length === 0 && (
        <div className="zs-pata">
          <span className="zs-pata__text">{z.note
            ? tr("Zásilka bez zakázek ({poznamka}). Až dorazí na pobočku {pobocka}, potvrďte převzetí.", { poznamka: z.note, pobocka: nazevPobocky(z.toBranchId) })
            : tr("Zásilka bez zakázek. Až dorazí na pobočku {pobocka}, potvrďte převzetí.", { pobocka: nazevPobocky(z.toBranchId) })}</span>
          <Button variant="primary" disabled={zaneprazdneno} onClick={() => void akce(() => prevezmiZasilku(z.id, []), tr("Zásilka převzata."))}>{tr("Potvrdit převzetí")}</Button>
        </div>
      )}

      <details className="zs-historie" open={!koncept}>
        <summary>{tr("Historie zásilky ({pocet})", { pocet: historie.length })}</summary>
        <ol>
          {historie.map((u, i) => (
            <li key={`${u.kdy}-${i}`}>
              <span>{datumZasilky(u.kdy)}</span>
              <span style={{ minWidth: 0 }}>{u.text}</span>
              <span>{u.kdo ? jmeno(u.kdo) ?? tr("člen týmu") : ""}</span>
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}
