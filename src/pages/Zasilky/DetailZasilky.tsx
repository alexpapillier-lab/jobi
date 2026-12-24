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
import { DOPRAVCI, najdiPodleKodu, odkazSledovani } from "../../lib/zasilkyPrehled";
import { datumZasilky, PoleCisla, pocetZakazek, pocetZakazek4, StitekStavu } from "./spolecne";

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
      ariaLabel="Dopravce přepravy"
      value={dopravce ?? "ppl"}
      onChange={setZvolenyDopravce}
      options={[
        { value: "ppl", label: pobockaMaSvozPpl ? "PPL (svoz)" : "PPL" },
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
      if (vZasilce) return { ok: true, text: `${vZasilce.code} už v zásilce je.` };
      let t = najdiPodleKodu(kod, kandidati);
      if (!t && serviceId) {
        const nalezena = await nactiZakazkuPodleKodu(serviceId, kod).catch(() => "vypadek" as const);
        if (nalezena === "vypadek") return { ok: false, text: `Zakázku „${kod}“ se nepodařilo ověřit. Zkontrolujte připojení a načtěte ji znovu.` };
        if (!nalezena) return { ok: false, text: `Zakázku „${kod}“ jsme nenašli.` };
        const u = umisteniZakazky(nalezena);
        if (u.druh === "na_ceste") return { ok: false, text: `${nalezena.code} právě cestuje v jiné zásilce.` };
        const kde = u.druh === "jinde" ? u.branchId : nalezena.branchId;
        if (kde !== z.fromBranchId) return { ok: false, text: `${nalezena.code} není na pobočce ${nazevPobocky(z.fromBranchId)}${kde ? ` (je v pobočce ${nazevPobocky(kde)})` : ""}.` };
        t = nalezena;
      }
      if (!t) return { ok: false, text: `Zakázku „${kod}“ jsme nenašli.` };
      const pridana = t;
      const ok = await akce(() => pridejDoZasilky(z.id, pridana.id));
      return ok ? { ok: true, text: `Přidáno: ${pridana.code} ${pridana.title}` } : { ok: false, text: `${pridana.code} se nepodařilo přidat.` };
    }
    const polozkyZakazky = z.polozky.map((p) => zakazky.get(p.ticketId)).filter((t): t is ZakazkaZasilky => !!t);
    const t = najdiPodleKodu(kod, polozkyZakazky);
    if (!t) return { ok: false, text: `„${kod}“ v této zásilce není.` };
    if (!chybi.some((p) => p.ticketId === t.id)) return { ok: true, text: `${t.code} už je převzatá.` };
    const n = new Set(vybraneKPrevzeti).add(t.id);
    setVybraneKPrevzeti(n);
    return { ok: true, text: `${t.code} označena k převzetí (${n.size} z ${chybi.length}).` };
  };

  const radek = (ticketId: string, t: ZakazkaZasilky | undefined, opts: { vybrano?: boolean; onVyber?: (v: boolean) => void; vpravo?: React.ReactNode; domu?: boolean }) => {
    const meta = t?.status ? stavZakazky(t.status) : undefined;
    const domu = opts.domu ?? (!!t?.branchId && t.branchId === z.toBranchId);
    const cizi = !domu && !!t?.branchId && t.branchId !== z.fromBranchId;
    return (
      <div key={ticketId} className={["zs-polozka", opts.vybrano ? "zs-polozka--vybrana" : domu ? "zs-polozka--domu" : ""].filter(Boolean).join(" ")}>
        {opts.onVyber && (
          <input type="checkbox" checked={!!opts.vybrano} onChange={(e) => opts.onVyber?.(e.target.checked)} aria-label={`Vybrat ${t?.code ?? "zakázku"}`} />
        )}
        <div className="zs-polozka__text">
          <span className="zs-polozka__zarizeni">
            <button type="button" className="zs-polozka__kod" onClick={() => onOpenTicket(ticketId)} title="Otevřít zakázku">{t?.code || "zakázka"}</button>{" "}
            {t ? t.title : "zakázka mimo váš přístup"}
          </span>
          {t && <span className="zs-polozka__sub">{[t.customerName, t.serial].filter(Boolean).join(" · ")}</span>}
        </div>
        <div className="zs-polozka__vpravo">
          {domu && t?.branchId ? (
            <span className="zs-stitek zs-stitek--domu" title={`Zakázka z pobočky ${nazevPobocky(t.branchId)} – touhle zásilkou se vrací domů`}>domů → {nazevPobocky(t.branchId)}</span>
          ) : cizi && t?.branchId ? (
            <span className="zs-stitek zs-stitek--koncept" title={`Přijato na pobočce ${nazevPobocky(t.branchId)}`}>{nazevPobocky(t.branchId)}</span>
          ) : null}
          {meta && <StatusBadge label={meta.label} bg={meta.bg ?? "var(--muted)"} fg={meta.fg} isFinal={meta.isFinal} size="sm" />}
          {opts.vpravo}
        </div>
      </div>
    );
  };

  /* Kroky nahoře. */
  const kroky: Array<{ nazev: string; kdy: string | null; kdo: string | null; stav: "hotovo" | "ted" | "ceka" | "storno" }> = [
    { nazev: "Koncept", kdy: z.createdAt, kdo: z.createdBy, stav: koncept ? "ted" : "hotovo" },
    { nazev: "Na cestě", kdy: z.sentAt, kdo: z.sentBy, stav: koncept ? "ceka" : naCeste ? "ted" : z.sentAt ? "hotovo" : "ceka" },
    z.status === "cancelled"
      ? { nazev: "Stornováno", kdy: z.cancelledAt, kdo: z.cancelledBy, stav: "storno" }
      : { nazev: `Převzato v pobočce ${nazevPobocky(z.toBranchId)}`, kdy: z.receivedAt, kdo: z.receivedBy, stav: z.status === "received" ? "hotovo" : "ceka" },
  ];

  const vybraneVidet = [...vybraneKPridani].filter((id) => nabidka.domu.some((t) => t.id === id) || nabidka.ostatni.some((t) => t.id === id));

  return (
    <div className="zs-panel" data-tour="zasilky-detail">
      <div className="zs-detail__hlava">
        <div style={{ minWidth: 0 }}>
          {onZpet && <button type="button" data-zpet className="zs-zpet" onClick={onZpet}>‹ Zásilky</button>}
          <div className="zs-detail__nazev">
            {cisloZasilky(z)} · {nazevPobocky(z.fromBranchId)} → {nazevPobocky(z.toBranchId)} <StitekStavu z={z} />
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            {pocetZakazek(z.polozky.length)}{z.note ? ` · ${z.note}` : ""}
            {koncept ? " · obsah jde měnit, dokud zásilku neodešlete" : ""}
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <Button data-tour="zasilky-protokol" size="sm" variant="soft" onClick={onProtokol} disabled={z.polozky.length === 0}>Předávací protokol</Button>
          {naCeste && (
            <Button size="sm" variant="ghost" onClick={onStorno} disabled={zaneprazdneno} title="Zásilka nikam nejede – nepřevzaté zakázky se vrátí na pobočku odeslání">Stornovat</Button>
          )}
          {koncept && (
            <Button size="sm" variant="ghost" onClick={onSmazat} disabled={zaneprazdneno || !!dpdZive || !!pplZive}
              title={dpdZive ? "Koncept má objednanou přepravu DPD – nejdřív ji zrušte" : pplZive ? "Koncept má založenou přepravu PPL – nejdřív ji zrušte" : undefined}>Smazat koncept</Button>
          )}
        </div>
      </div>

      <ol className="zs-kroky" aria-label="Průběh zásilky" style={{ listStyle: "none", margin: 0 }}>
        {kroky.map((k, i) => (
          <li key={k.nazev} style={{ display: "contents" }}>
            {i > 0 && <span className={`zs-kroky__cara${k.stav === "hotovo" || k.stav === "ted" ? " zs-kroky__cara--hotovo" : ""}`} aria-hidden="true" />}
            <span className={`zs-krok zs-krok--${k.stav}`} aria-current={k.stav === "ted" ? "step" : undefined}>
              <span className="zs-krok__bod">{k.stav === "hotovo" ? "✓" : k.stav === "storno" ? "×" : i + 1}</span>
              <span>
                <span className="zs-krok__nazev" style={{ display: "block" }}>{k.nazev}</span>
                <span className="zs-krok__kdy">
                  {k.kdy && k.stav !== "ceka" ? `${datumZasilky(k.kdy)}${k.kdo ? ` · ${jmeno(k.kdo) ?? "člen týmu"}` : ""}` : k.stav === "ceka" && i === 2 && naCeste ? "čeká na převzetí" : "—"}
                </span>
              </span>
            </span>
          </li>
        ))}
      </ol>

      <div className="zs-hlavicka" data-tour="zasilky-hlavicka">
        <div>
          <span className="zs-popisek">Dopravce</span>
          {upravitHlavicku ? (
            <>
              <div className="zs-dopravci" role="group" aria-label="Dopravce">
                {DOPRAVCI.map((d) => (
                  <button key={d} type="button" className="zs-dopravce" aria-pressed={z.carrier.toLowerCase() === d.toLowerCase()} disabled={zaneprazdneno}
                    onClick={() => { setJinyDopravce(false); ulozHlavicku({ carrier: z.carrier.toLowerCase() === d.toLowerCase() ? "" : d }); }}>
                    {d}
                  </button>
                ))}
                <button type="button" className="zs-dopravce" aria-pressed={vlastniDopravce || jinyDopravce} onClick={() => setJinyDopravce(true)}>Jiný…</button>
              </div>
              {(vlastniDopravce || jinyDopravce) && (
                <Input key={`${z.id}-c-${z.carrier}`} defaultValue={vlastniDopravce ? z.carrier : ""} placeholder="název dopravce" aria-label="Jiný dopravce" autoFocus={jinyDopravce && !vlastniDopravce}
                  onBlur={(e) => { if (e.target.value.trim() !== z.carrier) ulozHlavicku({ carrier: e.target.value }); }} />
              )}
            </>
          ) : (
            <span style={{ fontWeight: 650 }}>{z.carrier || "—"}</span>
          )}
        </div>
        <div>
          <span className="zs-popisek">Sledovací číslo</span>
          {upravitHlavicku ? (
            <Input key={`${z.id}-t-${z.trackingNumber}`} defaultValue={z.trackingNumber} placeholder={koncept ? "vyplníte i po odeslání" : "číslo balíku"} aria-label="Sledovací číslo"
              onBlur={(e) => { if (e.target.value.trim() !== z.trackingNumber) ulozHlavicku({ trackingNumber: e.target.value }); }} />
          ) : (
            <span style={{ fontWeight: 650 }}>{z.trackingNumber || "—"}</span>
          )}
          {odkaz && <a href={odkaz} target="_blank" rel="noreferrer" style={{ fontSize: 12, fontWeight: 700, color: "var(--accent)" }}>Sledovat u dopravce ↗</a>}
        </div>
        <div>
          <span className="zs-popisek">Poznámka</span>
          {upravitHlavicku ? (
            <Input key={`${z.id}-n-${z.note}`} defaultValue={z.note} placeholder="např. 2 krabice, křehké" aria-label="Poznámka"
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
            <span><b>{pocetZakazek(nabidka.domu.length)} z pobočky {nazevPobocky(z.toBranchId)}</b> leží v pobočce {nazevPobocky(z.fromBranchId)} a {nabidka.domu.length === 1 ? "může" : "můžou"} jet domů.</span>
            <Button size="sm" variant="primary" disabled={zaneprazdneno} onClick={() => void akce(() => pridejDoZasilkyVice(z.id, nabidka.domu.map((t) => t.id)), `Přidáno: ${pocetZakazek(nabidka.domu.length)}.`)}>
              Přidat {nabidka.domu.length === 1 ? "ji" : `všechny ${nabidka.domu.length}`}
            </Button>
          </div>
          {!stavyDomu && (
            <div className="zs-navrh__pozn" data-tour="zasilky-stavy-domu-tip">
              Nabízíme všechny zakázky pobočky {nazevPobocky(z.toBranchId)} bez ohledu na stav.{" "}
              <button type="button" className="zs-odkaz" onClick={() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "orders_zasilky" } }))}>
                Vyberte stavy, ve kterých posíláte domů
              </button>{" "}
              (např. „K otestování“).
            </div>
          )}
        </div>
      )}

      <div className="zs-sekce">
        {(koncept || chybi.length > 0) && (
          <PoleCisla
            dataTour="zasilky-sken"
            popis={koncept ? "Naskenujte nebo napište číslo zakázky a stiskněte Enter" : "Naskenujte nebo napište číslo zakázky, kterou máte v ruce"}
            akce={koncept ? "Přidat" : "Označit"}
            onKod={naKod}
            disabled={zaneprazdneno}
          />
        )}
        <div className="zs-sekce__nadpis">
          <span>{koncept ? "V zásilce" : "Zakázky v zásilce"} ({z.polozky.length})</span>
          {naCeste && chybi.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setVybraneKPrevzeti(vybraneKPrevzeti.size === chybi.length ? new Set() : new Set(chybi.map((p) => p.ticketId)))}>
              {vybraneKPrevzeti.size === chybi.length ? "Zrušit výběr" : "Vybrat vše"}
            </Button>
          )}
        </div>
        <div data-tour="zasilky-polozky">
          {z.polozky.length === 0 ? (
            <div className="zs-prazdne" style={{ padding: 16 }}>
              {koncept ? "Zatím prázdná. Naskenujte číslo zakázky, nebo ji vyberte níže." : "Zásilka bez zakázek (díly, nářadí, dokumenty)."}
            </div>
          ) : (
            <div className="zs-polozky">
              {z.polozky.map((p) => {
                const t = zakazky.get(p.ticketId);
                if (koncept) {
                  return radek(p.ticketId, t, { vpravo: <Button size="sm" variant="ghost" disabled={zaneprazdneno} onClick={() => void akce(() => odeberZeZasilky(z.id, p.ticketId))}>Odebrat</Button> });
                }
                if (p.receivedAt || !naCeste) {
                  return radek(p.ticketId, t, { vpravo: p.receivedAt ? <span style={{ fontSize: 12, color: "var(--success-text)", whiteSpace: "nowrap" }}>✓ převzato {datumZasilky(p.receivedAt)}</span> : null });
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
            <span>Další zakázky na pobočce {nazevPobocky(z.fromBranchId)}</span>
            <Segmented<"rozpracovane" | "vse">
              size="sm"
              ariaLabel="Které zakázky nabízet"
              value={iHotove ? "vse" : "rozpracovane"}
              onChange={(v) => setIHotove(v === "vse")}
              options={[{ value: "rozpracovane", label: "Rozpracované" }, { value: "vse", label: "I hotové" }]}
            />
          </div>
          <Input data-tour="zasilky-hledat" type="search" value={hledat} onChange={(e) => setHledat(e.target.value)} placeholder="Hledat podle čísla, zařízení, zákazníka nebo IMEI…" aria-label="Hledat zakázku" />
          {nabidka.domu.length === 0 && nabidka.ostatni.length === 0 ? (
            <div className="zs-prazdne" style={{ padding: 16 }}>{hledat ? "Nic neodpovídá hledání." : "Žádná další zakázka na této pobočce k odeslání."}</div>
          ) : (
            <div className="zs-polozky" style={{ maxHeight: 440, overflowY: "auto" }}>
              {[...nabidka.domu, ...nabidka.ostatni].slice(0, LIMIT).map((t) =>
                radek(t.id, t, {
                  domu: muzeJetDomu(t, z.toBranchId, stavyDomu),
                  vybrano: vybraneKPridani.has(t.id),
                  onVyber: (v) => setVybraneKPridani((prev) => { const n = new Set(prev); if (v) n.add(t.id); else n.delete(t.id); return n; }),
                  vpravo: <Button size="sm" variant="soft" disabled={zaneprazdneno} onClick={() => void akce(() => pridejDoZasilky(z.id, t.id))}>Přidat</Button>,
                }),
              )}
            </div>
          )}
          {nabidka.domu.length + nabidka.ostatni.length > LIMIT && (
            <div style={{ fontSize: 12, color: "var(--muted)" }}>Zobrazeno {LIMIT} z {nabidka.domu.length + nabidka.ostatni.length}. Upřesněte hledání.</div>
          )}
          {vybraneVidet.length > 0 && (
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <Button size="sm" variant="ghost" onClick={() => setVybraneKPridani(new Set())}>Zrušit výběr</Button>
              <Button size="sm" variant="primary" disabled={zaneprazdneno}
                onClick={() => void akce(() => pridejDoZasilkyVice(z.id, vybraneVidet), `Přidáno: ${pocetZakazek(vybraneVidet.length)}.`).then((ok) => { if (ok) setVybraneKPridani(new Set()); })}>
                Přidat vybrané ({vybraneVidet.length})
              </Button>
            </div>
          )}
        </div>
      )}

      {koncept && (
        <div className="zs-pata">
          <span className="zs-pata__text">Po odeslání se zakázky označí „na cestě“ a pobočka {nazevPobocky(z.toBranchId)} uvidí zásilku u Zásilek v navigaci.</span>
          <Button data-tour="zasilky-odeslat" variant="primary" disabled={zaneprazdneno} onClick={onOdeslat}
            title={z.polozky.length === 0 ? "Odeslat bez zakázek – vezete jiné věci (díly, nářadí, dokumenty)" : undefined}>
            Odeslat zásilku ({z.polozky.length})
          </Button>
        </div>
      )}
      {naCeste && chybi.length > 0 && (
        <div className="zs-pata" data-tour="zasilky-prevzeti">
          <span className="zs-pata__text">
            Vybráno <b style={{ color: "var(--text)" }}>{vybraneKPrevzeti.size} z {chybi.length}</b>. Zaškrtněte, co v krabici je – nezaškrtnuté zůstane „na cestě“ a půjde převzít později.
          </span>
          <Button data-tour="zasilky-prevzit" variant="primary" disabled={zaneprazdneno || vybraneKPrevzeti.size === 0}
            onClick={() => void akce(() => prevezmiZasilku(z.id, [...vybraneKPrevzeti]), "Zakázky převzaty.").then((ok) => { if (ok) setVybraneKPrevzeti(new Set()); })}>
            Převzít {vybraneKPrevzeti.size > 0 ? pocetZakazek4(vybraneKPrevzeti.size) : "vybrané"}
          </Button>
        </div>
      )}
      {naCeste && z.polozky.length === 0 && (
        <div className="zs-pata">
          <span className="zs-pata__text">Zásilka bez zakázek{z.note ? ` (${z.note})` : ""}. Až dorazí na pobočku {nazevPobocky(z.toBranchId)}, potvrďte převzetí.</span>
          <Button variant="primary" disabled={zaneprazdneno} onClick={() => void akce(() => prevezmiZasilku(z.id, []), "Zásilka převzata.")}>Potvrdit převzetí</Button>
        </div>
      )}

      <details className="zs-historie" open={!koncept}>
        <summary>Historie zásilky ({historie.length})</summary>
        <ol>
          {historie.map((u, i) => (
            <li key={`${u.kdy}-${i}`}>
              <span>{datumZasilky(u.kdy)}</span>
              <span style={{ minWidth: 0 }}>{u.text}</span>
              <span>{u.kdo ? jmeno(u.kdo) ?? "člen týmu" : ""}</span>
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}
