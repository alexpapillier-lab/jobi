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
const datum = (iso: string | null) => (iso ? new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString("cs-CZ") : "");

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
          setChybaNahledu(/schema cache|does not exist|Could not find the function/i.test(zprava) ? null : textChyby(e));
        });
    }, 300);
    return () => { platne = false; clearTimeout(t); };
  }, [activeServiceId, tarif, volby, ukazatVyber]);

  const zrusit = async (zrusitTo: boolean) => {
    if (zrusitTo && !await zeptejSe(`Zrušit předplatné? Platí do ${datum(zaplacenoDo)}, pak zůstane přístup jen ke čtení a exportu dat. Nic se nesmaže a předplatné můžete kdykoli obnovit.`)) return;
    setBusy("zrusit");
    try {
      const r = await zrusitPredplatne(activeServiceId, zrusitTo);
      showToast(r.zruseno ? `Předplatné skončí ${datum(r.k ?? zaplacenoDo)}. Další faktura už nepřijde.` : "Předplatné pokračuje.", "success");
      await nacti();
    } catch (e) {
      showToast(textChyby(e), "error");
    } finally {
      setBusy(null);
    }
  };

  const objednat = async () => {
    if (!emailOk) { showToast("Vyplňte e-mail, kam máme posílat faktury.", "error"); return; }
    setBusy("zadost");
    try {
      const r = await pozadatOTarif(activeServiceId, tarif, email, volby);
      const zprava: Record<PlanObjednavky["plan"], string> = {
        zadost: maPredplatne ? "Žádost o změnu jsme dostali – Jobi ji potvrdí." : "Objednávku jsme dostali. Fakturu s QR platbou pošleme e-mailem.",
        ihned: r.cislo ? `Objednáno. Faktura ${r.cislo} vám přijde e-mailem; předplatné začne po úhradě.` : "Objednáno. Fakturu pošleme e-mailem 14 dní před koncem zkušební doby.",
        doplatek: `Faktura na doplatek${r.cislo ? ` ${r.cislo}` : ""} vám přijde e-mailem. Nový tarif se zapne hned po úhradě.`,
        od_dalsiho: "Změna platí od dalšího období – bude na příští faktuře.",
        beze_zmeny: "Předplatné zůstává beze změny.",
      };
      showToast(zprava[r.plan] ?? zprava.zadost, "success");
      setMenim(false);
      await nacti();
    } catch (e) {
      showToast(textChyby(e), "error");
    } finally {
      setBusy(null);
    }
  };

  const pdf = async (f: { id: string; cislo: string }) => {
    setBusy(`pdf:${f.id}`);
    try { await stahnoutFakturuPdf(f); } catch (e) { showToast(textChyby(e), "error"); } finally { setBusy(null); }
  };

  /** Řádky přehledu „co mám zapnuté". Vypnuté se ukazují taky – jinak není vidět, co si lze dokoupit. */
  const stavModulu = useMemo(
    () => VSECHNY_MODULY.map((m) => ({ modul: m, popis: NAZEV_MODULU[m] ?? m, zapnuty: has(m) })),
    [has]
  );

  const textTlacitka = (() => {
    if (busy === "zadost") return "Odesílám…";
    switch (nahled?.plan) {
      case "doplatek": return `Změnit na ${vybranyInfo.label} – doplatek ${kc(nahled.doplatek ?? 0)}`;
      case "od_dalsiho": return `Změnit na ${vybranyInfo.label} od ${datum(nahled.odDne ?? null)}`;
      case "beze_zmeny": return "Beze změny";
      default: return maPredplatne ? `Změnit na ${vybranyInfo.label}` : cekaNaFakturu ? "Upravit objednávku" : `Závazně objednat ${vybranyInfo.label}`;
    }
  })();
  const popisPlanu = (() => {
    switch (nahled?.plan) {
      case "ihned": return "Objednávka je závazná. Fakturu pošleme 14 dní před koncem zkušební doby (nebo hned, je-li do konce méně). Placené funkce zapne až úhrada; zaplatíte-li včas, předplatné naváže na zkušební dobu.";
      case "doplatek": return `Za zbytek zaplaceného období do ${datum(nahled.zaplacenoDo ?? null)} doplatíte poměrnou část rozdílu. Nový tarif se zapne hned po úhradě doplatku.`;
      case "od_dalsiho": return `Snížení se projeví od dalšího období (${datum(nahled.odDne ?? null)}). Do té doby máte vše, co jste zaplatili. Rozdíl se automaticky nevrací.`;
      case "zadost": return "Objednávku potvrdí Jobi a pošle fakturu.";
      default: return null;
    }
  })();

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <Card data-tour="predplatne-stav">
        <SectionHeading size="sm">Co máte zapnuté</SectionHeading>

        {loading ? (
          <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", marginTop: 14 }}>Načítání…</div>
        ) : (
          <div style={{ marginTop: 14, display: "grid", gap: 16 }}>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              {maPredplatne ? (
                <Pill color="var(--success-text, #16a34a)">
                  Předplatné{predplatne?.tarif ? ` · ${nazevTarifu(predplatne.tarif)}` : ""}, {predplatne?.rocne ? "ročně" : "měsíčně"} fakturou
                </Pill>
              ) : cekaNaFakturu ? (
                <Pill color="var(--accent)">Objednáno {nazevTarifu(predplatne?.tarif)} · čeká na první fakturu</Pill>
              ) : trialEndsAt ? (
                <Pill color={dnyDoKonce > 0 ? "var(--warning-text)" : "var(--danger-text)"}>
                  {dnyDoKonce > 0 ? `Zkušební období, ${dnyText(dnyDoKonce)}` : "Zkušební období skončilo"}
                </Pill>
              ) : (
                <Pill color="var(--success-text, #16a34a)">Aktivní bez omezení</Pill>
              )}
              {maPredplatne && !menim && !zrusenoK && (
                <Button size="sm" variant="soft" onClick={() => setMenim(true)}>Změnit tarif</Button>
              )}
              {maPredplatne && !menim && (
                zrusenoK
                  ? <Button size="sm" variant="soft" onClick={() => void zrusit(false)} disabled={busy !== null}>Obnovit předplatné</Button>
                  : <Button size="sm" variant="ghost" onClick={() => void zrusit(true)} disabled={busy !== null}>Zrušit předplatné</Button>
              )}
            </div>

            <dl style={{ display: "grid", gap: 8, margin: 0, fontSize: "var(--text-sm)" }}>
              {(maPredplatne || cekaNaFakturu) && predplatne?.cenaMesicne != null && (
                predplatne.rocne && predplatne.cenaRocne != null
                  ? <Radek popisek="Ročně" hodnota={`${kc(predplatne.cenaRocne)} (sleva ${sleva} %)`} />
                  : <Radek popisek="Měsíčně" hodnota={kc(predplatne.cenaMesicne)} />
              )}
              {(maPredplatne || cekaNaFakturu) && predplatne?.cenaCenik != null && predplatne.cenaMesicne != null && predplatne.cenaCenik !== predplatne.cenaMesicne && (
                <Radek popisek="Podle ceníku" hodnota={`${kc(predplatne.cenaCenik)} měsíčně (máte individuální cenu)`} />
              )}
              {(maPredplatne || cekaNaFakturu) && (predplatne?.doplnky.length ?? 0) > 0 && (
                <Radek
                  popisek="Doplňky"
                  hodnota={predplatne!.doplnky.map((d) => `${DOPLNKY.find((x) => x.kod === d)?.nazev ?? d}${predplatne!.doplnkyZdarma.includes(d) ? " (zdarma)" : ""}`).join(", ")}
                />
              )}
              {!trialEndsAt && predplatne?.platnostDo && (
                <Radek popisek="Platí do" hodnota={datum(predplatne.platnostDo)} />
              )}
              {maPredplatne && zaplacenoDo && (
                <Radek popisek={zrusenoK ? "Předplatné skončí" : "Zaplaceno do"} hodnota={datum(zrusenoK ?? zaplacenoDo)} />
              )}
              {zmenaDalsi && (
                <Radek popisek="Od dalšího období" hodnota={`${nazevTarifu(zmenaDalsi.tarif)}${zmenaDalsi.rocne ? ", ročně" : ""} od ${datum(zaplacenoDo)}`} />
              )}
              {kredit > 0 && (
                <Radek popisek="Kredit" hodnota={`${kc(kredit)} – odečte se z příští faktury`} />
              )}
              {(maPredplatne || cekaNaFakturu) && (
                <Radek popisek="Faktury chodí na" hodnota={predplatne?.fakturacniEmail || "e-mail z údajů firmy"} />
              )}
              {trialEndsAt && !maPredplatne && (
                <Radek popisek="Zkušební období do" hodnota={new Date(trialEndsAt).toLocaleDateString("cs-CZ")} />
              )}
              <Radek popisek="Pobočky" hodnota={!has("branches") ? "1" : pobocek === null ? "bez omezení" : String(pobocek)} />
              {has("sms") && (
                <Radek popisek="SMS za měsíc" hodnota={smsStrop === null ? "bez omezení" : `${smsStrop} zpráv`} />
              )}
            </dl>

            <div role="list" data-tour="predplatne-moduly" style={{ display: "grid", gap: 6 }}>
              {stavModulu.map(({ modul, popis, zapnuty }) => (
                <div
                  key={modul}
                  role="listitem"
                  aria-label={`${popis}: ${zapnuty ? "zapnuto" : "vypnuto"}`}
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
          <SectionHeading size="sm">Faktury</SectionHeading>
          <div style={{ marginTop: 12, display: "grid", gap: 8 }}>
            {faktury.map((f) => {
              const s = stavFaktury(f);
              const barva = s === "zaplacena" ? "var(--success-text, #16a34a)" : s === "po_splatnosti" ? "var(--danger-text)" : "var(--muted)";
              return (
                <div key={f.id} style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", padding: "10px 12px", borderRadius: 10, border: "1px solid var(--border)", fontSize: "var(--text-sm)" }}>
                  <div style={{ flex: "1 1 220px" }}>
                    <div style={{ fontWeight: 700, color: "var(--text)" }}>
                      {f.cislo} · {kc(f.castka)}
                      {f.druh && f.druh !== "predplatne" && <span style={{ fontWeight: 500, color: "var(--muted)" }}> · {POPIS_DRUHU_FAKTURY[f.druh]}</span>}
                    </div>
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)" }}>{f.popis}</div>
                  </div>
                  <div style={{ fontSize: "var(--text-xs)", color: barva, fontWeight: 700, minWidth: 120 }}>
                    {POPIS_STAVU_FAKTURY[s]}
                    <div style={{ fontWeight: 500, color: "var(--muted)" }}>{s === "zaplacena" ? `zaplaceno ${datum(f.zaplaceno)}` : Number(f.uhrazeno) > 0 && f.druh !== "opravna" ? `zbývá ${kc(Number(f.castka) - Number(f.uhrazeno))}, splatnost ${datum(f.splatnost)}` : `splatnost ${datum(f.splatnost)}`}</div>
                  </div>
                  <Button size="sm" variant="soft" onClick={() => void pdf(f)} disabled={busy !== null}>
                    {busy === `pdf:${f.id}` ? "Stahuji…" : "PDF"}
                  </Button>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {ukazatVyber && (
        <Card data-tour="predplatne-tarif">
          <SectionHeading size="sm">{maPredplatne ? "Změnit tarif" : cekaNaFakturu ? "Objednaný tarif" : "Vyberte tarif"}</SectionHeading>
          <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", marginTop: "calc(-1 * var(--space-2))" }}>
            {rocne
              ? `Platí se jednou roční fakturou převodem s QR platbou na 12 měsíců, o ${sleva} % levněji než měsíčně. Fakturu dostanete e-mailem 14 dní před začátkem období, splatnost 14 dní.`
              : "Platí se měsíční fakturou převodem s QR platbou. Fakturu dostanete e-mailem 14 dní před začátkem období, splatnost 14 dní. Předplatné jde kdykoli zrušit ke konci zaplaceného období."}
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
                      <div style={{ fontWeight: 800, fontSize: "var(--text-md, 15px)", color: vybrano ? "var(--accent)" : "var(--text)" }}>
                        {t.label}
                      </div>
                      <div style={{ fontWeight: 800, fontSize: 20, color: "var(--text)", marginTop: 2 }}>
                        {kc(rocne ? cenaRocni(cenaTarifu(t.tier), sleva) : cenaTarifu(t.tier))}
                        <span style={{ fontWeight: 600, fontSize: "var(--text-xs)", color: "var(--muted)" }}>{rocne ? " / rok" : " / měsíc"}</span>
                      </div>
                    </div>
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", lineHeight: 1.5 }}>{tarifCeniku(t.tier)?.proKoho ?? t.popis}</div>
                    <div style={{ display: "grid", gap: 4 }}>
                      {FUNKCE_TARIFU[t.tier].map((f) => (
                        <div key={f} style={{ display: "flex", gap: 6, alignItems: "flex-start", fontSize: "var(--text-xs)", color: "var(--text)" }}>
                          <CheckIcon size={11} />
                          <span>{f}</span>
                        </div>
                      ))}
                      <div style={{ display: "flex", gap: 6, alignItems: "center", fontSize: "var(--text-xs)", color: "var(--muted)" }}>
                        <CheckIcon size={11} />
                        <span>
                          {t.branchesIncluded === 1 ? "1 pobočka" : `${t.branchesIncluded} pobočky`} v ceně
                          {t.smsIncluded > 0 ? `, ${t.smsIncluded} SMS měsíčně` : ""}
                        </span>
                      </div>
                      <div style={{ display: "flex", gap: 6, alignItems: "center", fontSize: "var(--text-xs)", color: "var(--muted)" }}>
                        <CheckIcon size={11} />
                        <span>
                          {t.membersIncluded == null
                            ? "libovolný počet členů týmu"
                            : t.membersIncluded === 1
                              ? "pro jednoho člověka (bez dalších členů)"
                              : `až ${t.membersIncluded} členů týmu`}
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
                  {`${info?.label ?? "Tarif"} dovoluje ${limitClenu === 1 ? "jednoho aktivního člena" : `${limitClenu} aktivních členů`} a ${limitPobocek === 1 ? "jednu pobočku" : `${limitPobocek} pobočky`}.`}{" "}
                  Má-li servis víc, po začátku tarifu vlastník vybere, kdo a které pobočky zůstanou aktivní. Ostatní se pozastaví – nic se nesmaže a po přechodu na vyšší tarif je zase zapnete.
                </div>
              );
            })()}

            <div style={{ display: "grid", gap: 10, padding: "12px 14px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--panel-2)" }}>
              <div style={{ fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--text)" }}>Připlatit si</div>
              {maPobocky ? (
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--text-sm)", color: "var(--text)", flexWrap: "wrap" }}>
                  Pobočky navíc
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
                    {kc(CENA_POBOCKY)} / měsíc za každou nad {vybranyInfo.branchesIncluded === 1 ? "jednu pobočku" : `${vybranyInfo.branchesIncluded} pobočky`} v tarifu
                  </span>
                </label>
              ) : (
                <div style={{ color: "var(--muted)", fontSize: "var(--text-xs)" }}>
                  Tarif {vybranyInfo.label} má jednu pobočku a další se k němu dokoupit nedají. Víc poboček umí Business a vyšší.
                </div>
              )}
              <div role="group" aria-label="Doplňky" data-tour="predplatne-doplnky" style={{ display: "grid", gap: 6 }}>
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
                      {d.nazev}
                      <span style={{ color: "var(--muted)", fontSize: "var(--text-xs)" }}>
                        {vCene
                          ? "v ceně tarifu"
                          : lze
                            ? `${kc(d.cena)} / měsíc${zdarma.includes(d.kod) ? " · máte zdarma" : ""}`
                            : `jen k tarifu ${d.dokoupitK.map((k) => nazevTarifu(k)).join(", ")}`}
                      </span>
                    </label>
                  );
                })}
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--text-sm)", color: "var(--text)", flexWrap: "wrap" }}>
                {maSmsVCene ? "SMS navíc" : "SMS zákazníkům"}
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={smsBalicky}
                  onChange={(e) => setSmsBalicky(Math.max(0, Math.min(20, Number(e.target.value) || 0)))}
                  className="ui-input"
                  style={{ width: 70, padding: "4px 8px", textAlign: "center" }}
                />
                <span style={{ color: "var(--muted)", fontSize: "var(--text-xs)" }}>× balíček 100 zpráv měsíčně za {kc(CENA_SMS_BALICKU)}</span>
              </label>
            </div>

            <div data-tour="predplatne-rozpis" style={{ display: "grid", gap: 4, fontSize: "var(--text-sm)" }}>
              {rozpis.polozky.map((p) => (
                <div key={p.kod} style={{ display: "flex", justifyContent: "space-between", gap: 12, color: "var(--text)" }}>
                  <span>{p.mnozstvi > 1 ? `${p.mnozstvi}× ` : ""}{p.nazev}</span>
                  <span style={{ color: p.zdarma ? "var(--muted)" : "var(--text)" }}>{p.zdarma ? "zdarma" : kc(p.cena)}</span>
                </div>
              ))}
              <div style={{ color: "var(--muted)", fontSize: "var(--text-xs)" }}>
                {rocne
                  ? `Ročně ${kc(cenaRocni(cenaVyberu, sleva))} místo ${kc(cenaVyberu * 12)} – ušetříte ${kc(usporaRocne(cenaVyberu, sleva))} (sleva ${sleva} % platí i pro doplňky).`
                  : `Měsíčně ${kc(cenaVyberu)}. Při roční platbě ${kc(cenaRocni(cenaVyberu, sleva))} – ušetříte ${kc(usporaRocne(cenaVyberu, sleva))}.`}
              </div>
            </div>

            {predplatne?.cenaMesicne != null && (!predplatne.tarif || (predplatne.cenaCenik != null && predplatne.cenaCenik !== predplatne.cenaMesicne)) && (
              <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", lineHeight: 1.5 }}>
                Máte individuální cenu {kc(predplatne.cenaMesicne)} měsíčně. Po změně zůstává, dokud ji jobi s vámi neupraví.
              </div>
            )}

            {doporuceni && (
              <div data-tour="predplatne-doporuceni" style={{ fontSize: "var(--text-xs)", color: "var(--muted)", lineHeight: 1.5 }}>
                Tip: {nazevTarifu(doporuceni.tarif)} by vyšel na {kc(doporuceni.mesicne)} měsíčně místo {kc(doporuceni.soucasne)}
                {doporuceni.uspora > 0 ? ` (o ${kc(doporuceni.uspora)} méně)` : ""} a má navíc {doporuceni.proc}.{" "}
                <button type="button" onClick={() => setTarif(doporuceni.tarif)} style={{ background: "none", border: 0, padding: 0, color: "var(--accent)", cursor: "pointer", font: "inherit", textDecoration: "underline" }}>
                  Vybrat {nazevTarifu(doporuceni.tarif)}
                </button>
              </div>
            )}

            <label style={{ display: "grid", gap: 4, fontSize: "var(--text-sm)", color: "var(--muted)", maxWidth: 360 }}>
              E-mail pro faktury
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="faktury@vasservis.cz" className="ui-input" />
            </label>

            {(popisPlanu || chybaNahledu) && (
              <div role={chybaNahledu ? "alert" : undefined} style={{ fontSize: "var(--text-xs)", lineHeight: 1.5, color: chybaNahledu ? "var(--danger-text)" : "var(--muted)" }}>
                {chybaNahledu ?? popisPlanu}
              </div>
            )}

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center" }}>
              <span style={{ marginRight: "auto", fontSize: "var(--text-sm)", color: "var(--text)", fontWeight: 700 }}>
                {rocne ? `Celkem ${kc(cenaRocni(cenaVyberu, sleva))} / rok` : `Celkem ${kc(cenaVyberu)} / měsíc`}
              </span>
              <a href={`mailto:${PODPORA_EMAIL}?subject=Jobi%20%E2%80%93%20p%C5%99edplatn%C3%A9`} style={{ color: "var(--muted)", fontSize: "var(--text-xs)" }}>Dotaz k ceně</a>
              {menim && <Button variant="soft" onClick={() => setMenim(false)}>Zrušit</Button>}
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

/** 1 den zbývá / 2 dny zbývají / 5 dní zbývá */
function dnyText(n: number): string {
  if (n === 1) return "zbývá 1 den";
  if (n >= 2 && n <= 4) return `zbývají ${n} dny`;
  return `zbývá ${n} dní`;
}
