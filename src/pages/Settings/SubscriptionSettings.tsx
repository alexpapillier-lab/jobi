import { zeptejSe } from "../../lib/potvrzeni";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Pill } from "../../components/ui";
import { Card } from "../../lib/settingsUi";
import { SectionHeading } from "../../components/SectionHeading";
import { showToast } from "../../components/Toast";
import { CheckIcon, XIcon } from "../../components/icons";
import { useEntitlements } from "../../hooks/useEntitlements";
import { PODPORA_EMAIL, TARIFY } from "../../lib/billing";
import {
  DOPLNKY,
  FUNKCE_TARIFU,
  NAZEV_MODULU,
  doplnekKDokoupeni,
  doplnekVCene,
  doporuceniTarifu,
  normalizujDoplnky,
  SMS_V_BALICKU,
  rozpisCeny,
  tarif as tarifCeniku,
  usporaRocne,
  type DoplnekKod,
} from "../../lib/cenik";
import {
  CENA_POBOCKY,
  CENA_SMS_BALICKU,
  POPIS_DRUHU_FAKTURY,
  POPIS_STAVU_FAKTURY,
  SLEVA_ROCNI_PCT,
  cenaRocni,
  cenaTarifu,
  nactiMojePredplatne,
  nahledObjednavky,
  nazevTarifu,
  pozadatOTarif,
  zrusitPredplatne,
  stahnoutFakturuPdf,
  stavFaktury,
  type MojePredplatne,
  type PlanObjednavky,
  type TarifKod,
} from "../../lib/fakturyJobi";
import { formatCurrency } from "../../lib/invoiceMath";
import { PrepinacPlatby } from "../../components/PrepinacPlatby";
import { textChyby } from "../../utils/errorNormalizer";
import { tr, trD, trN } from "../../i18n/preklad";
import { datumText } from "../../i18n/format";
import { vetaServeru } from "../../lib/vetyServeru";
import { clenuVeVete, pobocekVeVete } from "../../lib/limityServisu";

/**
 * Nastavení → Firma → Předplatné.
 *
 * Obrazovka odpovídá na tři otázky, každou ve své kartě: co mám teď zapnuté
 * a do kdy, jaké mi přišly faktury, a co bych dostal, kdybych si vybral jiný
 * tarif.
 *
 * Předplatné se platí fakturou převodem s QR platbou, měsíčně nebo ročně
 * se slevou (bez platební brány). Objednávka je závazná: první faktura přijde
 * 14 dní před koncem zkušební doby (nebo hned, je-li do konce méně), placené
 * funkce zapne až úhrada. Co přesně objednávka udělá (od kdy, doplatek, od
 * dalšího období), ukáže náhled z databáze – jobi_predplatne_objednat
 * s p_nanecisto. Bez ostrého automatu (nebo s individuální cenou) zůstává
 * objednávka žádostí, kterou potvrdí Jobi.
 */
const VSECHNY_MODULY = [
  "access", "invoices", "tym", "vice_ico", "pdf_reporty", "accounting",
  "web_formulare", "web_cenik", "rezervace_ceny", "api_catalog", "api_inventory",
  "sms", "branches", "consolidated",
] as const;

const kc = (n: number) => formatCurrency(Number(n) || 0, "CZK");
const datum = (iso: string | null) => (iso ? datumText(new Date(iso.length === 10 ? `${iso}T12:00:00` : iso), { day: "numeric", month: "numeric", year: "numeric" }) : "");
const hlaska = (e: unknown) => vetaServeru(textChyby(e));
/** Název položky rozpisu; ceník ho skládá česky i pro interní přehledy. */
const nazevPolozky = (p: { kod: string; nazev: string }) =>
  tarifCeniku(p.kod) ? tr("Tarif {tarif}", { tarif: nazevTarifu(p.kod) }) : p.kod === "sms" ? tr("{pocet} SMS segmentů", { pocet: SMS_V_BALICKU }) : trD(p.nazev);
/** „199 Kč / měsíc“ */
const zaMesic = (cena: number) => tr("{cena} / měsíc", { cena: kc(cena) });

export function SubscriptionSettings({ activeServiceId }: { activeServiceId: string }) {
  const { trialEndsAt, trialDaysLeft, has, quota } = useEntitlements(activeServiceId);
  const [predplatne, setPredplatne] = useState<MojePredplatne | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [tarif, setTarif] = useState<TarifKod>("business");
  const [pobockyNavic, setPobockyNavic] = useState(0);
  const [smsBalicky, setSmsBalicky] = useState(0);
  const [email, setEmail] = useState("");
  const [menim, setMenim] = useState(false);
  const [rocne, setRocne] = useState(false);
  const [doplnky, setDoplnky] = useState<DoplnekKod[]>([]);
  const [nahled, setNahled] = useState<PlanObjednavky | null>(null);
  const [chybaNahledu, setChybaNahledu] = useState<string | null>(null);

  const nacti = useCallback(async () => {
    const p = await nactiMojePredplatne(activeServiceId);
    setPredplatne(p);
    if (p?.tarif) setTarif(p.tarif);
    if (p) { setPobockyNavic(p.pobockyNavic ?? 0); setSmsBalicky(p.smsBalicky ?? 0); setDoplnky(p.doplnky ?? []); }
    if (p?.fakturacniEmail) setEmail(p.fakturacniEmail);
    if (p) setRocne(p.rocne === true);
    setLoading(false);
  }, [activeServiceId]);

  useEffect(() => { setLoading(true); void nacti(); }, [nacti]);

  const vybranyInfo = TARIFY.find((t) => t.tier === tarif)!;
  const maSmsVCene = vybranyInfo.modules.includes("sms");
  const maPobocky = vybranyInfo.modules.includes("branches");
  // Doplňky, které vybraný tarif má v ceně nebo které k němu nejdou, se neúčtují.
  const doplnkyVyberu = normalizujDoplnky(tarif, doplnky);
  const zdarma = predplatne?.doplnkyZdarma ?? [];
  const vyber = { tarif, pobocky: maPobocky ? pobockyNavic : 0, sms: smsBalicky, doplnky: doplnkyVyberu, zdarma };
  const rozpis = rozpisCeny(vyber);
  const cenaVyberu = cenaTarifu(tarif, vyber.pobocky, smsBalicky, doplnkyVyberu, zdarma);
  const doporuceni = doporuceniTarifu(vyber);
  const prepniDoplnek = (d: DoplnekKod, zapnout: boolean) =>
    setDoplnky((a) => (zapnout ? [...new Set([...a, d])] : a.filter((x) => x !== d)));
  const sleva = predplatne?.slevaRocniPct ?? SLEVA_ROCNI_PCT;

  const faktury = predplatne?.faktury ?? [];
  const zaplacenoDo = predplatne?.zaplacenoDo ?? null;
  const maPredplatne = (!!zaplacenoDo && new Date(zaplacenoDo) > new Date()) || (!!predplatne?.aktivni && faktury.some((f) => (f.druh ?? "predplatne") === "predplatne" && f.stav === "zaplacena"));
  const cekaNaFakturu = !maPredplatne && (!!predplatne?.zadostAt || !!predplatne?.objednanoAt);
  const zrusenoK = predplatne?.zrusenoK ?? null;
  const zmenaDalsi = predplatne?.zmenaDalsi ?? null;
  const kredit = Number(predplatne?.kredit ?? 0);
  const pobocek = quota("branches");
  const smsStrop = quota("sms");
  const dnyDoKonce = trialDaysLeft ?? 0;
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());

  const volby = useMemo(
    () => ({ pobocky: maPobocky ? pobockyNavic : 0, sms: smsBalicky, rocne, doplnky: doplnkyVyberu }),
    // doplnkyVyberu je nové pole při každém renderu – klíčem je jeho obsah.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [maPobocky, pobockyNavic, smsBalicky, rocne, doplnkyVyberu.join(",")]
  );

  // Náhled objednávky: co se stane a kolik se zaplatí. Nic nezapisuje.
  const ukazatVyber = !loading && (!maPredplatne || menim);
  useEffect(() => {
    if (!ukazatVyber) return;
    let platne = true;
    const t = setTimeout(() => {
      nahledObjednavky(activeServiceId, tarif, volby)
        .then((n) => { if (platne) { setNahled(n); setChybaNahledu(null); } })
        .catch((e) => {
          if (!platne) return;
          setNahled(null);
          // Databáze bez migrace automatu (web nasazený dřív): objednávka funguje postaru.
          const zprava = e instanceof Error ? e.message : String(e);
          setChybaNahledu(/schema cache|does not exist|Could not find the function/i.test(zprava) ? null : hlaska(e));
        });
    }, 300);
    return () => { platne = false; clearTimeout(t); };
  }, [activeServiceId, tarif, volby, ukazatVyber]);

  const zrusit = async (zrusitTo: boolean) => {
    if (zrusitTo && !await zeptejSe(tr("Zrušit předplatné? Platí do {zaplacenoDo}, pak zůstane přístup jen ke čtení a exportu dat. Nic se nesmaže a předplatné můžete kdykoli obnovit.", { zaplacenoDo: datum(zaplacenoDo) }))) return;
    setBusy("zrusit");
    try {
      const r = await zrusitPredplatne(activeServiceId, zrusitTo);
      showToast(r.zruseno ? tr("Předplatné skončí {datum}. Další faktura už nepřijde.", { datum: datum(r.k ?? zaplacenoDo) }) : tr("Předplatné pokračuje."), "success");
      await nacti();
    } catch (e) {
      showToast(hlaska(e), "error");
    } finally {
      setBusy(null);
    }
  };

  const objednat = async () => {
    if (!emailOk) { showToast(tr("Vyplňte e-mail, kam máme posílat faktury."), "error"); return; }
    setBusy("zadost");
    try {
      const r = await pozadatOTarif(activeServiceId, tarif, email, volby);
      const zprava: Record<PlanObjednavky["plan"], string> = {
        zadost: maPredplatne ? tr("Žádost o změnu jsme dostali – Jobi ji potvrdí.") : tr("Objednávku jsme dostali. Fakturu s QR platbou pošleme e-mailem."),
        ihned: r.cislo ? tr("Objednáno. Faktura {cislo} vám přijde e-mailem; předplatné začne po úhradě.", { cislo: r.cislo }) : tr("Objednáno. Fakturu pošleme e-mailem 14 dní před koncem zkušební doby."),
        doplatek: r.cislo ? tr("Faktura na doplatek {cislo} vám přijde e-mailem. Nový tarif se zapne hned po úhradě.", { cislo: r.cislo }) : tr("Faktura na doplatek vám přijde e-mailem. Nový tarif se zapne hned po úhradě."),
        od_dalsiho: tr("Změna platí od dalšího období – bude na příští faktuře."),
        beze_zmeny: tr("Předplatné zůstává beze změny."),
      };
      showToast(zprava[r.plan] ?? zprava.zadost, "success");
      setMenim(false);
      await nacti();
    } catch (e) {
      showToast(hlaska(e), "error");
    } finally {
      setBusy(null);
    }
  };

  const pdf = async (f: { id: string; cislo: string }) => {
    setBusy(`pdf:${f.id}`);
    try { await stahnoutFakturuPdf(f); } catch (e) { showToast(hlaska(e), "error"); } finally { setBusy(null); }
  };

  /** Řádky přehledu „co mám zapnuté". Vypnuté se ukazují taky – jinak není vidět, co si lze dokoupit. */
  const stavModulu = useMemo(
    () => VSECHNY_MODULY.map((m) => ({ modul: m, popis: trD(NAZEV_MODULU[m] ?? m), zapnuty: has(m) })),
    [has]
  );

  const textTlacitka = (() => {
    if (busy === "zadost") return tr("Odesílám…");
    switch (nahled?.plan) {
      case "doplatek": return tr("Změnit na {label} – doplatek {castka}", { label: vybranyInfo.label, castka: kc(nahled.doplatek ?? 0) });
      case "od_dalsiho": return tr("Změnit na {label} od {datum}", { label: vybranyInfo.label, datum: datum(nahled.odDne ?? null) });
      case "beze_zmeny": return tr("Beze změny");
      default: return maPredplatne ? tr("Změnit na {label}", { label: vybranyInfo.label }) : cekaNaFakturu ? tr("Upravit objednávku") : tr("Závazně objednat {label}", { label: vybranyInfo.label });
    }
  })();
  const popisPlanu = (() => {
    switch (nahled?.plan) {
      case "ihned": return tr("Objednávka je závazná. Fakturu pošleme 14 dní před koncem zkušební doby (nebo hned, je-li do konce méně). Placené funkce zapne až úhrada; zaplatíte-li včas, předplatné naváže na zkušební dobu.");
      case "doplatek": return tr("Za zbytek zaplaceného období do {datum} doplatíte poměrnou část rozdílu. Nový tarif se zapne hned po úhradě doplatku.", { datum: datum(nahled.zaplacenoDo ?? null) });
      case "od_dalsiho": return tr("Snížení se projeví od dalšího období ({datum}). Do té doby máte vše, co jste zaplatili. Rozdíl se automaticky nevrací.", { datum: datum(nahled.odDne ?? null) });
      case "zadost": return tr("Objednávku potvrdí Jobi a pošle fakturu.");
      default: return null;
    }
  })();

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <Card data-tour="predplatne-stav">
        <SectionHeading size="sm">{tr("Co máte zapnuté")}</SectionHeading>

        {loading ? (
          <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", marginTop: 14 }}>{tr("Načítání…")}</div>
        ) : (
          <div style={{ marginTop: 14, display: "grid", gap: 16 }}>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              {maPredplatne ? (
                <Pill color="var(--success-text, #16a34a)">
                  {predplatne?.tarif
                    ? predplatne.rocne ? tr("Předplatné · {tarif}, ročně fakturou", { tarif: nazevTarifu(predplatne.tarif) }) : tr("Předplatné · {tarif}, měsíčně fakturou", { tarif: nazevTarifu(predplatne.tarif) })
                    : predplatne?.rocne ? tr("Předplatné, ročně fakturou") : tr("Předplatné, měsíčně fakturou")}
                </Pill>
              ) : cekaNaFakturu ? (
                <Pill color="var(--accent-citelny, var(--accent))">{tr("Objednáno {tarif} · čeká na první fakturu", { tarif: nazevTarifu(predplatne?.tarif) })}</Pill>
              ) : trialEndsAt ? (
                <Pill color={dnyDoKonce > 0 ? "var(--warning-text)" : "var(--danger-text)"}>
                  {dnyDoKonce > 0 ? trN(dnyDoKonce, "Zkušební období, zbývá {n} den", "Zkušební období, zbývají {n} dny", "Zkušební období, zbývá {n} dní") : tr("Zkušební období skončilo")}
                </Pill>
              ) : (
                <Pill color="var(--success-text, #16a34a)">{tr("Aktivní bez omezení")}</Pill>
              )}
              {maPredplatne && !menim && !zrusenoK && (
                <Button size="sm" variant="soft" onClick={() => setMenim(true)}>{tr("Změnit tarif")}</Button>
              )}
              {maPredplatne && !menim && (
                zrusenoK
                  ? <Button size="sm" variant="soft" onClick={() => void zrusit(false)} disabled={busy !== null}>{tr("Obnovit předplatné")}</Button>
                  : <Button size="sm" variant="ghost" onClick={() => void zrusit(true)} disabled={busy !== null}>{tr("Zrušit předplatné")}</Button>
              )}
            </div>

            <dl style={{ display: "grid", gap: 8, margin: 0, fontSize: "var(--text-sm)" }}>
              {(maPredplatne || cekaNaFakturu) && predplatne?.cenaMesicne != null && (
                predplatne.rocne && predplatne.cenaRocne != null
                  ? <Radek popisek={tr("Ročně")} hodnota={tr("{cena} (sleva {sleva} %)", { cena: kc(predplatne.cenaRocne), sleva })} />
                  : <Radek popisek={tr("Měsíčně")} hodnota={kc(predplatne.cenaMesicne)} />
              )}
              {(maPredplatne || cekaNaFakturu) && predplatne?.cenaCenik != null && predplatne.cenaMesicne != null && predplatne.cenaCenik !== predplatne.cenaMesicne && (
                <Radek popisek={tr("Podle ceníku")} hodnota={tr("{cenaCenik} měsíčně (máte individuální cenu)", { cenaCenik: kc(predplatne.cenaCenik) })} />
              )}
              {(maPredplatne || cekaNaFakturu) && (predplatne?.doplnky.length ?? 0) > 0 && (
                <Radek
                  popisek={tr("Doplňky")}
                  hodnota={predplatne!.doplnky.map((d) => {
                    const doplnek = trD(DOPLNKY.find((x) => x.kod === d)?.nazev ?? d);
                    return predplatne!.doplnkyZdarma.includes(d) ? tr("{doplnek} (zdarma)", { doplnek }) : doplnek;
                  }).join(", ")}
                />
              )}
              {!trialEndsAt && predplatne?.platnostDo && (
                <Radek popisek={tr("Platí do")} hodnota={datum(predplatne.platnostDo)} />
              )}
              {maPredplatne && zaplacenoDo && (
                <Radek popisek={zrusenoK ? tr("Předplatné skončí") : tr("Zaplaceno do")} hodnota={datum(zrusenoK ?? zaplacenoDo)} />
              )}
              {zmenaDalsi && (
                <Radek popisek={tr("Od dalšího období")} hodnota={zmenaDalsi.rocne
                  ? tr("{tarif}, ročně od {datum}", { tarif: nazevTarifu(zmenaDalsi.tarif), datum: datum(zaplacenoDo) })
                  : tr("{tarif} od {datum}", { tarif: nazevTarifu(zmenaDalsi.tarif), datum: datum(zaplacenoDo) })} />
              )}
              {kredit > 0 && (
                <Radek popisek={tr("Kredit")} hodnota={tr("{kredit} – odečte se z příští faktury", { kredit: kc(kredit) })} />
              )}
              {(maPredplatne || cekaNaFakturu) && (
                <Radek popisek={tr("Faktury chodí na")} hodnota={predplatne?.fakturacniEmail || tr("e-mail z údajů firmy")} />
              )}
              {trialEndsAt && !maPredplatne && (
                <Radek popisek={tr("Zkušební období do")} hodnota={datum(trialEndsAt)} />
              )}
              <Radek popisek={tr("Pobočky")} hodnota={!has("branches") ? "1" : pobocek === null ? tr("bez omezení") : String(pobocek)} />
              {has("sms") && (
                <Radek popisek={tr("SMS za měsíc")} hodnota={smsStrop === null ? tr("bez omezení") : trN(smsStrop, "{n} zpráva", "{n} zprávy", "{n} zpráv")} />
              )}
            </dl>

            <div role="list" data-tour="predplatne-moduly" style={{ display: "grid", gap: 6 }}>
              {stavModulu.map(({ modul, popis, zapnuty }) => (
                <div
                  key={modul}
                  role="listitem"
                  aria-label={zapnuty ? tr("{popis}: zapnuto", { popis }) : tr("{popis}: vypnuto", { popis })}
                  style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--text-sm)" }}
                >
                  <span
                    aria-hidden
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: 999,
                      display: "grid",
                      placeItems: "center",
                      flexShrink: 0,
                      background: zapnuty ? "var(--success-soft, rgba(34,197,94,0.15))" : "var(--panel-2)",
                      color: zapnuty ? "var(--success-text, #16a34a)" : "var(--muted)",
                    }}
                  >
                    {zapnuty ? <CheckIcon size={11} /> : <XIcon size={11} />}
                  </span>
                  <span style={{ color: zapnuty ? "var(--text)" : "var(--muted)" }}>{popis}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {!loading && faktury.length > 0 && (
        <Card>
          <SectionHeading size="sm">{tr("Faktury")}</SectionHeading>
          <div style={{ marginTop: 12, display: "grid", gap: 8 }}>
            {faktury.map((f) => {
              const s = stavFaktury(f);
              const barva = s === "zaplacena" ? "var(--success-text, #16a34a)" : s === "po_splatnosti" ? "var(--danger-text)" : "var(--muted)";
              return (
                <div key={f.id} style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", padding: "10px 12px", borderRadius: 10, border: "1px solid var(--border)", fontSize: "var(--text-sm)" }}>
                  <div style={{ flex: "1 1 220px" }}>
                    <div style={{ fontWeight: 700, color: "var(--text)" }}>
                      {f.cislo} · {kc(f.castka)}
                      {f.druh && f.druh !== "predplatne" && <span style={{ fontWeight: 500, color: "var(--muted)" }}> · {trD(POPIS_DRUHU_FAKTURY[f.druh])}</span>}
                    </div>
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)" }}>{f.popis}</div>
                  </div>
                  <div style={{ fontSize: "var(--text-xs)", color: barva, fontWeight: 700, minWidth: 120 }}>
                    {trD(POPIS_STAVU_FAKTURY[s])}
                    <div style={{ fontWeight: 500, color: "var(--muted)" }}>{s === "zaplacena" ? tr("zaplaceno {zaplaceno}", { zaplaceno: datum(f.zaplaceno) }) : Number(f.uhrazeno) > 0 && f.druh !== "opravna" ? tr("zbývá {castka}, splatnost {splatnost}", { castka: kc(Number(f.castka) - Number(f.uhrazeno)), splatnost: datum(f.splatnost) }) : tr("splatnost {splatnost}", { splatnost: datum(f.splatnost) })}</div>
                  </div>
                  <Button size="sm" variant="soft" onClick={() => void pdf(f)} disabled={busy !== null}>
                    {busy === `pdf:${f.id}` ? tr("Stahuji…") : tr("PDF")}
                  </Button>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {ukazatVyber && (
        <Card data-tour="predplatne-tarif">
          <SectionHeading size="sm">{maPredplatne ? tr("Změnit tarif") : cekaNaFakturu ? tr("Objednaný tarif") : tr("Vyberte tarif")}</SectionHeading>
          <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", marginTop: "calc(-1 * var(--space-2))" }}>
            {rocne
              ? tr("Platí se jednou roční fakturou převodem s QR platbou na 12 měsíců, o {sleva} % levněji než měsíčně. Fakturu dostanete e-mailem 14 dní před začátkem období, splatnost 14 dní.", { sleva })
              : tr("Platí se měsíční fakturou převodem s QR platbou. Fakturu dostanete e-mailem 14 dní před začátkem období, splatnost 14 dní. Předplatné jde kdykoli zrušit ke konci zaplaceného období.")}
          </div>

          <div style={{ marginTop: 16, display: "grid", gap: 16 }}>
            <div style={{ maxWidth: 320 }}>
              <PrepinacPlatby rocne={rocne} onChange={setRocne} slevaPct={sleva} />
            </div>
            <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))" }}>
              {TARIFY.map((t) => {
                const vybrano = tarif === t.tier;
                return (
                  <button
                    key={t.tier}
                    type="button"
                    onClick={() => setTarif(t.tier)}
                    aria-pressed={vybrano}
                    style={{
                      textAlign: "left",
                      padding: 14,
                      borderRadius: 12,
                      border: `1px solid ${vybrano ? "var(--accent)" : "var(--border)"}`,
                      background: vybrano ? "var(--accent-soft)" : "var(--panel)",
                      cursor: "pointer",
                      display: "grid",
                      gap: 10,
                      alignContent: "start",
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 800, fontSize: "var(--text-md, 15px)", color: vybrano ? "var(--accent-pismo, var(--accent))" : "var(--text)" }}>
                        {t.label}
                      </div>
                      <div style={{ fontWeight: 800, fontSize: 20, color: "var(--text)", marginTop: 2 }}>
                        {kc(rocne ? cenaRocni(cenaTarifu(t.tier), sleva) : cenaTarifu(t.tier))}
                        <span style={{ fontWeight: 600, fontSize: "var(--text-xs)", color: "var(--muted)" }}>{` ${rocne ? tr("/ rok") : tr("/ měsíc")}`}</span>
                      </div>
                    </div>
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", lineHeight: 1.5 }}>{trD(tarifCeniku(t.tier)?.proKoho ?? t.popis)}</div>
                    <div style={{ display: "grid", gap: 4 }}>
                      {FUNKCE_TARIFU[t.tier].map((f) => (
                        <div key={f} style={{ display: "flex", gap: 6, alignItems: "flex-start", fontSize: "var(--text-xs)", color: "var(--text)" }}>
                          <CheckIcon size={11} />
                          <span>{trD(f)}</span>
                        </div>
                      ))}
                      <div style={{ display: "flex", gap: 6, alignItems: "center", fontSize: "var(--text-xs)", color: "var(--muted)" }}>
                        <CheckIcon size={11} />
                        <span>
                          {t.smsIncluded > 0
                            ? trN(t.branchesIncluded, "{n} pobočka v ceně, {sms} SMS měsíčně", "{n} pobočky v ceně, {sms} SMS měsíčně", "{n} poboček v ceně, {sms} SMS měsíčně", { sms: t.smsIncluded })
                            : trN(t.branchesIncluded, "{n} pobočka v ceně", "{n} pobočky v ceně", "{n} poboček v ceně")}
                        </span>
                      </div>
                      <div style={{ display: "flex", gap: 6, alignItems: "center", fontSize: "var(--text-xs)", color: "var(--muted)" }}>
                        <CheckIcon size={11} />
                        <span>
                          {t.membersIncluded == null
                            ? tr("libovolný počet členů týmu")
                            : t.membersIncluded === 1
                              ? tr("pro jednoho člověka (bez dalších členů)")
                              : tr("až {pocet} členů týmu", { pocet: t.membersIncluded })}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Přechod na menší tarif: nic se nemaže, jen se vybere, co zůstane aktivní. */}
            {(() => {
              const info = TARIFY.find((t) => t.tier === tarif);
              const limitClenu = info?.membersIncluded ?? null;
              const limitPobocek = info?.modules.includes("branches") ? info.branchesIncluded + pobockyNavic : 1;
              if (limitClenu == null) return null;
              return (
                <div style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--panel-2)", fontSize: "var(--text-xs)", color: "var(--text)", lineHeight: 1.5 }}>
                  {tr("{tarif} dovoluje {clenu} a {pobocek}.", { tarif: info!.label, clenu: clenuVeVete(limitClenu), pobocek: pobocekVeVete(limitPobocek) })}{" "}
                  {tr("Má-li servis víc, po začátku tarifu vlastník vybere, kdo a které pobočky zůstanou aktivní. Ostatní se pozastaví – nic se nesmaže a po přechodu na vyšší tarif je zase zapnete.")}
                </div>
              );
            })()}

            <div style={{ display: "grid", gap: 10, padding: "12px 14px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--panel-2)" }}>
              <div style={{ fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--text)" }}>{tr("Připlatit si")}</div>
              {maPobocky ? (
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--text-sm)", color: "var(--text)", flexWrap: "wrap" }}>
                  {tr("Pobočky navíc")}
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={pobockyNavic}
                    onChange={(e) => setPobockyNavic(Math.max(0, Math.min(50, Number(e.target.value) || 0)))}
                    className="ui-input"
                    style={{ width: 70, padding: "4px 8px", textAlign: "center" }}
                  />
                  <span style={{ color: "var(--muted)", fontSize: "var(--text-xs)" }}>
                    {tr("{cena} / měsíc za každou nad {pobocek} v tarifu", { cena: kc(CENA_POBOCKY), pobocek: pobocekVeVete(vybranyInfo.branchesIncluded) })}
                  </span>
                </label>
              ) : (
                <div style={{ color: "var(--muted)", fontSize: "var(--text-xs)" }}>
                  {tr("Tarif {label} má jednu pobočku a další se k němu dokoupit nedají. Víc poboček umí Business a vyšší.", { label: vybranyInfo.label })}
                </div>
              )}
              <div role="group" aria-label={tr("Doplňky")} data-tour="predplatne-doplnky" style={{ display: "grid", gap: 6 }}>
                {DOPLNKY.map((d) => {
                  const vCene = doplnekVCene(tarif, d.kod);
                  const lze = doplnekKDokoupeni(tarif, d.kod);
                  return (
                    <label key={d.kod} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--text-sm)", color: lze || vCene ? "var(--text)" : "var(--muted)", flexWrap: "wrap" }}>
                      <input
                        type="checkbox"
                        checked={vCene || (lze && doplnky.includes(d.kod))}
                        disabled={!lze}
                        onChange={(e) => prepniDoplnek(d.kod, e.target.checked)}
                      />
                      {trD(d.nazev)}
                      <span style={{ color: "var(--muted)", fontSize: "var(--text-xs)" }}>
                        {vCene
                          ? tr("v ceně tarifu")
                          : lze
                            ? zdarma.includes(d.kod) ? tr("{cena} / měsíc · máte zdarma", { cena: kc(d.cena) }) : zaMesic(d.cena)
                            : tr("jen k tarifu {tarify}", { tarify: d.dokoupitK.map((k) => nazevTarifu(k)).join(", ") })}
                      </span>
                    </label>
                  );
                })}
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--text-sm)", color: "var(--text)", flexWrap: "wrap" }}>
                {maSmsVCene ? tr("SMS navíc") : tr("SMS zákazníkům")}
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={smsBalicky}
                  onChange={(e) => setSmsBalicky(Math.max(0, Math.min(20, Number(e.target.value) || 0)))}
                  className="ui-input"
                  style={{ width: 70, padding: "4px 8px", textAlign: "center" }}
                />
                <span style={{ color: "var(--muted)", fontSize: "var(--text-xs)" }}>{tr("× balíček 100 zpráv měsíčně za {cena}", { cena: kc(CENA_SMS_BALICKU) })}</span>
              </label>
            </div>

            <div data-tour="predplatne-rozpis" style={{ display: "grid", gap: 4, fontSize: "var(--text-sm)" }}>
              {rozpis.polozky.map((p) => (
                <div key={p.kod} style={{ display: "flex", justifyContent: "space-between", gap: 12, color: "var(--text)" }}>
                  <span>{p.mnozstvi > 1 ? `${p.mnozstvi}× ` : ""}{nazevPolozky(p)}</span>
                  <span style={{ color: p.zdarma ? "var(--muted)" : "var(--text)" }}>{p.zdarma ? tr("zdarma") : kc(p.cena)}</span>
                </div>
              ))}
              <div style={{ color: "var(--muted)", fontSize: "var(--text-xs)" }}>
                {rocne
                  ? tr("Ročně {rocne} místo {bezSlevy} – ušetříte {uspora} (sleva {sleva} % platí i pro doplňky).", { rocne: kc(cenaRocni(cenaVyberu, sleva)), bezSlevy: kc(cenaVyberu * 12), uspora: kc(usporaRocne(cenaVyberu, sleva)), sleva })
                  : tr("Měsíčně {mesicne}. Při roční platbě {rocne} – ušetříte {uspora}.", { mesicne: kc(cenaVyberu), rocne: kc(cenaRocni(cenaVyberu, sleva)), uspora: kc(usporaRocne(cenaVyberu, sleva)) })}
              </div>
            </div>

            {predplatne?.cenaMesicne != null && (!predplatne.tarif || (predplatne.cenaCenik != null && predplatne.cenaCenik !== predplatne.cenaMesicne)) && (
              <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", lineHeight: 1.5 }}>
                {tr("Máte individuální cenu {cenaMesicne} měsíčně. Po změně zůstává, dokud ji jobi s vámi neupraví.", { cenaMesicne: kc(predplatne.cenaMesicne) })}
              </div>
            )}

            {doporuceni && (
              <div data-tour="predplatne-doporuceni" style={{ fontSize: "var(--text-xs)", color: "var(--muted)", lineHeight: 1.5 }}>
                {doporuceni.uspora > 0
                  ? tr("Tip: {tarif} by vyšel na {mesicne} měsíčně místo {soucasne} (o {uspora} méně) a má navíc {proc}.", { tarif: nazevTarifu(doporuceni.tarif), mesicne: kc(doporuceni.mesicne), soucasne: kc(doporuceni.soucasne), uspora: kc(doporuceni.uspora), proc: trD(doporuceni.proc) })
                  : tr("Tip: {tarif} by vyšel na {mesicne} měsíčně místo {soucasne} a má navíc {proc}.", { tarif: nazevTarifu(doporuceni.tarif), mesicne: kc(doporuceni.mesicne), soucasne: kc(doporuceni.soucasne), proc: trD(doporuceni.proc) })}{" "}
                <button type="button" onClick={() => setTarif(doporuceni.tarif)} style={{ background: "none", border: 0, padding: 0, color: "var(--accent-pismo, var(--accent))", cursor: "pointer", font: "inherit", textDecoration: "underline" }}>
                  {tr("Vybrat {tarif}", { tarif: nazevTarifu(doporuceni.tarif) })}
                </button>
              </div>
            )}

            <label style={{ display: "grid", gap: 4, fontSize: "var(--text-sm)", color: "var(--muted)", maxWidth: 360 }}>
              {tr("E-mail pro faktury")}
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={tr("faktury@vasservis.cz")} className="ui-input" />
            </label>

            {(popisPlanu || chybaNahledu) && (
              <div role={chybaNahledu ? "alert" : undefined} style={{ fontSize: "var(--text-xs)", lineHeight: 1.5, color: chybaNahledu ? "var(--danger-text)" : "var(--muted)" }}>
                {chybaNahledu ?? popisPlanu}
              </div>
            )}

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center" }}>
              <span style={{ marginRight: "auto", fontSize: "var(--text-sm)", color: "var(--text)", fontWeight: 700 }}>
                {rocne ? tr("Celkem {cena} / rok", { cena: kc(cenaRocni(cenaVyberu, sleva)) }) : tr("Celkem {cena} / měsíc", { cena: kc(cenaVyberu) })}
              </span>
              <a href={`mailto:${PODPORA_EMAIL}?subject=${encodeURIComponent(tr("Jobi – předplatné"))}`} style={{ color: "var(--muted)", fontSize: "var(--text-xs)" }}>{tr("Dotaz k ceně")}</a>
              {menim && <Button variant="soft" onClick={() => setMenim(false)}>{tr("Zrušit")}</Button>}
              <Button data-tour="predplatne-pokracovat" variant="primary" onClick={() => void objednat()} disabled={busy !== null || !!chybaNahledu || nahled?.plan === "beze_zmeny"}>
                {textTlacitka}
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

function Radek({ popisek, hodnota }: { popisek: string; hodnota: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
      <dt style={{ color: "var(--muted)" }}>{popisek}</dt>
      <dd style={{ margin: 0, color: "var(--text)", fontWeight: 600, textAlign: "right" }}>{hodnota}</dd>
    </div>
  );
}
