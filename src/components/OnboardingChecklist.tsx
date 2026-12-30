import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { loadServiceConfig, mergeServiceConfig, subscribeServiceConfig, type ServiceConfig } from "../lib/serviceSettingsSync";
import { CheckIcon, XIcon } from "./icons";
import { demoStopa, smazatDemoData, vytvoritDemoData } from "../lib/demoData";
import { showToast } from "./Toast";
import { isDesktop } from "../lib/platform";
import { zaznamenejOnboarding } from "../lib/telemetrie";
import { isJobiDocsRunning, JOBIDOCS_DOWNLOAD_URL } from "../lib/jobidocs";
import { TABULKA_SABLON } from "../lib/tabulkaSablon";
import { NAPOVEDA_WEB, onboardingKroky, pocetHotovych, vsePovinneHotovo as vsePovinneHotovoZ } from "../lib/onboardingKroky";
import { rootOwnerId } from "../lib/rootOwner";
import { useNovyVzhled } from "../theme/useNovyVzhled";
import { tr, trD, trText } from "../i18n/preklad";

const KLIC_ROZBALENO = "jobsheet_prvni_kroky_rozbaleno";

/** Kde jde ukázka smazat, i když jsou První kroky zavřené (HelpSupportSettings). */
export const KDE_SMAZAT_UKAZKU = trText("Nastavení → Nápověda a podpora");

/**
 * První kroky nového servisu.
 *
 * Po založení servisu je aplikace prázdná a není poznat, čím začít – hlavně
 * firemní údaje chybí tam, kde jsou nejvíc vidět, totiž na vytištěné
 * příjemce. Seznam se ukazuje jen majiteli a správci, sám se odškrtává
 * podle skutečného stavu a po dokončení (nebo skrytí) se schová natrvalo.
 * Příznak leží v nastavení servisu, ne v prohlížeči, takže se kolegům
 * neukazuje znovu na každém počítači.
 */
export function OnboardingChecklist({ activeServiceId, ticketIds }: { activeServiceId: string; ticketIds: string[] }) {
  const [config, setConfig] = useState<ServiceConfig | null>(null);
  const ticketCount = ticketIds.length;
  /* Ukázkové zakázky podle stopy v configu (demo_data.ticketIds) – krok
     „první zakázka“ se má splnit až tou, kterou zákazník založil sám. */
  const ukazkovych = useMemo(() => {
    const demo = config?.demo_data as { ticketIds?: unknown } | null | undefined;
    const ids = new Set(Array.isArray(demo?.ticketIds) ? demo.ticketIds.filter((x): x is string => typeof x === "string") : []);
    return ids.size === 0 ? 0 : ticketIds.filter((id) => ids.has(id)).length;
  }, [config, ticketIds]);
  const [clenu, setClenu] = useState(1);
  const [skryto, setSkryto] = useState(false);
  const [maDemo, setMaDemo] = useState(false);
  const [demoBezi, setDemoBezi] = useState(false);
  const [jobiDocsBezi, setJobiDocsBezi] = useState(false);
  const novyVzhled = useNovyVzhled();
  /* Nový vzhled: karta ukazuje jen další krok, celý seznam je na rozbalení. */
  const [rozbaleno, setRozbaleno] = useState<boolean>(() => { try { return localStorage.getItem(KLIC_ROZBALENO) === "1"; } catch { return false; } });
  const prepniRozbaleni = useCallback(() => setRozbaleno((v) => { try { localStorage.setItem(KLIC_ROZBALENO, v ? "0" : "1"); } catch { /* soukromý režim */ } return !v; }), []);

  // Tisk dokumentů jde jen přes JobiDocs a nový servis o něm nemá jak vědět –
  // první tisk zakázkového listu pak skončí u dialogu prohlížeče. Krok se
  // odškrtne sám, jakmile JobiDocs běží. Ve webové verzi se dotaz na
  // localhost přeskakuje (viz jobidocs.ts), takže tam zůstane nesplněný.
  useEffect(() => {
    if (!isDesktop()) return;
    let cancelled = false;
    const zjisti = () => { void isJobiDocsRunning().then((ok) => { if (!cancelled) setJobiDocsBezi(ok); }); };
    zjisti();
    const t = window.setInterval(zjisti, 15_000);
    return () => { cancelled = true; window.clearInterval(t); };
  }, []);

  /* Ve webové verzi se krok o dokumentech odškrtne, jakmile má servis uložené
     vlastní šablony. Editor je v Nastavení a tahle karta mezitím zůstává
     namontovaná, proto se stav přečte znovu při každém návratu do okna
     a jednou za čas – dokud hotovo není. */
  const [sablonyUlozene, setSablonyUlozene] = useState(false);
  useEffect(() => {
    if (isDesktop() || !supabase || sablonyUlozene) return;
    let cancelled = false;
    const zjisti = () => {
      void (supabase!.from(TABULKA_SABLON) as any)
        .select("service_id", { count: "exact", head: true })
        .eq("service_id", activeServiceId)
        .then(({ count }: { count: number | null }) => { if (!cancelled && (count ?? 0) > 0) setSablonyUlozene(true); }, () => {});
    };
    zjisti();
    const t = window.setInterval(zjisti, 20_000);
    window.addEventListener("focus", zjisti);
    return () => { cancelled = true; window.clearInterval(t); window.removeEventListener("focus", zjisti); };
  }, [activeServiceId, sablonyUlozene]);

  useEffect(() => {
    let cancelled = false;
    void loadServiceConfig(activeServiceId).then((c) => { if (!cancelled) setConfig(c ?? {}); });
    const off = subscribeServiceConfig(activeServiceId, (c) => setConfig(c));
    return () => { cancelled = true; off(); };
  }, [activeServiceId]);

  useEffect(() => {
    if (!supabase) return;
    let cancelled = false;
    let dotaz = (supabase.from("service_memberships") as any)
      .select("user_id", { count: "exact", head: true })
      .eq("service_id", activeServiceId)
      // Skryté členství majitele aplikace se do „kolik nás tu je" nepočítá.
      .eq("skryty", false);
    // Majitel aplikace se nepočítá ani tam, kde má viditelné členství
    // (ostatním ho schová databáze, tady jde o pohled jeho samotného).
    const root = rootOwnerId();
    if (root) dotaz = dotaz.neq("user_id", root);
    void dotaz
      .then(({ count }: { count: number | null }) => { if (!cancelled) setClenu(count ?? 1); }, () => {});
    return () => { cancelled = true; };
  }, [activeServiceId]);

  useEffect(() => {
    let cancelled = false;
    void demoStopa(activeServiceId).then((st) => { if (!cancelled) setMaDemo(!!st); });
    return () => { cancelled = true; };
  }, [activeServiceId, config]);

  /* Ukázková data se zakládají jen na kliknutí (tlačítko níž), nikdy sama:
     dřív je nový servis dostal automaticky (příznak demo_auto) a míchala se
     mu do statistik a automatizací. Viz lib/demoData a tickets.ukazka. */

  const prepnoutDemo = useCallback(async () => {
    setDemoBezi(true);
    const res = maDemo ? await smazatDemoData(activeServiceId) : await vytvoritDemoData(activeServiceId);
    setDemoBezi(false);
    if (res.error) {
      showToast(res.error, "error");
      return;
    }
    setMaDemo((p) => !p);
    showToast(maDemo ? tr("Ukázková data smazána") : tr("Ukázkové zakázky přidány – najdete je v Zakázkách. Nic se z nich neodešle ani nezapočítá."), "success");
    // Ceník i seznam zakázek se překreslí z realtime; sklad si načte své.
  }, [activeServiceId, maDemo]);

  const kroky = useMemo(
    () =>
      onboardingKroky({
        config,
        zakazek: ticketCount,
        ukazkovych,
        clenu,
        jobiDocsBezi,
        desktop: isDesktop(),
        odkazJobiDocs: JOBIDOCS_DOWNLOAD_URL,
        sablonyUlozene,
      }),
    [config, ticketCount, ukazkovych, clenu, jobiDocsBezi, sablonyUlozene],
  );

  // Kdy servis poprvé splnil krok – jen po načtení nastavení, ať se nehlásí stav „před načtením“.
  useEffect(() => {
    if (config) zaznamenejOnboarding(activeServiceId, kroky.filter((k) => k.hotovo).map((k) => k.id));
  }, [activeServiceId, config, kroky]);

  const hotovych = pocetHotovych(kroky);
  const vsePovinneHotovo = vsePovinneHotovoZ(kroky);

  const schovat = useCallback(async () => {
    setSkryto(true);
    // S kartou mizí i tlačítko na smazání ukázky – říct, kde zůstává.
    if (maDemo) showToast(tr("Ukázková data zůstávají. Smažete je v {KDE_SMAZAT_UKAZKU}.", { KDE_SMAZAT_UKAZKU: trD(KDE_SMAZAT_UKAZKU) }), "info");
    await mergeServiceConfig(activeServiceId, { onboarding_hidden: true });
  }, [activeServiceId, maDemo]);

  // Jakmile je hotovo všechno povinné, seznam se schová sám (a už se nevrátí).
  useEffect(() => {
    if (config && vsePovinneHotovo && config.onboarding_hidden !== true) {
      void mergeServiceConfig(activeServiceId, { onboarding_hidden: true });
    }
  }, [config, vsePovinneHotovo, activeServiceId]);

  if (!config || skryto || config.onboarding_hidden === true) return null;

  const jdi = (subsection?: string) => {
    if (!subsection) return;
    window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection } }));
  };
  /* „Ukázat, jak“: místo odskoku do nastavení spustí průvodce na kroku,
     který se týká právě téhle věci (posluchač je v App.tsx). */
  const ukazJak = (pruvodce: { id: string; krok?: number }) => {
    window.dispatchEvent(new CustomEvent("jobsheet:pruvodce", { detail: pruvodce }));
  };

  const dalsi = kroky.find((k) => !k.hotovo && !k.volitelny) ?? kroky.find((k) => !k.hotovo);
  if (novyVzhled) {
    const akceKroku = (k: (typeof kroky)[number], hlavni: boolean) => (
      <span className="pk__akce">
        {(k.cil || k.odkaz) && (
          <button type="button" className={`pk__tl${hlavni ? " pk__tl--hlavni" : ""}`} onClick={() => (k.odkaz ? window.open(k.odkaz, "_blank", "noopener") : jdi(k.cil))}>{k.akce ?? tr("Otevřít")}</button>
        )}
        <button type="button" className="pk__odkaz" title={tr("Spustit průvodce k tomuto kroku")} onClick={() => ukazJak(k.pruvodce)}>{tr("Ukázat, jak")}</button>
        {k.napoveda && <button type="button" className="pk__odkaz" title={tr("Otevřít návod v nápovědě")} onClick={() => window.open(NAPOVEDA_WEB + k.napoveda, "_blank", "noopener")}>{tr("Návod")}</button>}
      </span>
    );
    return (
      <section className="pk" data-prvni-kroky="" aria-label={tr("První kroky")}>
        <div className="pk__hlava">
          <strong>{tr("První kroky")}</strong>
          <span className="pk__kolik">{tr("{hotovych} z {celkem}", { hotovych, celkem: kroky.length })}</span>
          <span className="pk__postup" aria-hidden="true"><i style={{ width: `${(hotovych / Math.max(1, kroky.length)) * 100}%` }} /></span>
          <button type="button" className="pk__odkaz" aria-expanded={rozbaleno} onClick={prepniRozbaleni}>{rozbaleno ? tr("Jen další krok") : tr("Všechny kroky")}</button>
          <button type="button" className="pk__x" onClick={() => void schovat()} title={tr("Skrýt první kroky")} aria-label={tr("Skrýt první kroky")}><XIcon size={16} /></button>
        </div>
        {!rozbaleno && dalsi && (
          <div className="pk__dalsi">
            <div>
              <small>{tr("Další krok")}</small>
              <b>{dalsi.label}</b>
              <span>{dalsi.popis}</span>
            </div>
            {akceKroku(dalsi, true)}
          </div>
        )}
        {rozbaleno && (
          <>
            <ol className="pk__seznam">
              {kroky.map((k) => (
                <li key={k.id} data-hotovo={k.hotovo ? "" : undefined}>
                  <span className="pk__znak" aria-hidden="true">{k.hotovo && <CheckIcon size={12} />}</span>
                  <div>
                    <b>{k.label}{k.volitelny && <em> {tr("· nepovinné")}</em>}</b>
                    <span>{k.popis}</span>
                  </div>
                  {!k.hotovo && akceKroku(k, k.id === dalsi?.id)}
                </li>
              ))}
            </ol>
            <div className="pk__ukazka">
              <span>
                {maDemo
                  ? tr("Ukázkové zakázky jsou v aplikaci. Nic se z nich neodešle ani nezapočítá. Až si vše vyzkoušíte, smažte je jedním klikem.")
                  : tr("Nechcete zkoušet na ostrých datech? Přidáme několik vzorových zakázek, ze kterých se nic neodešle ani nezapočítá.")}
              </span>
              <button type="button" className="pk__tl" onClick={() => void prepnoutDemo()} disabled={demoBezi}>{demoBezi ? tr("Pracuji…") : maDemo ? tr("Smazat ukázková data") : tr("Přidat ukázková data")}</button>
            </div>
          </>
        )}
      </section>
    );
  }

  /* Původní vzhled ukazuje taky jen další krok: celý seznam zabral na telefonu
     obrazovku a na notebooku odsunul zakázky pod okraj. */
  const viditelne = rozbaleno || !dalsi ? kroky : [dalsi];
  return (
    <div
      data-prvni-kroky=""
      style={{
        border: "1px solid var(--accent)",
        background: "var(--accent-soft)",
        borderRadius: 14,
        padding: "14px 16px",
        display: "flex",
        flexDirection: "column",
        gap: 10,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ fontWeight: 900, fontSize: 15, color: "var(--text)", flex: 1, minWidth: 0 }}>
          {tr("První kroky")}
          <span style={{ marginLeft: 8, fontWeight: 700, fontSize: 13, color: "var(--muted)", fontVariantNumeric: "tabular-nums" }}>
            {tr("{hotovych} z {celkem}", { hotovych, celkem: kroky.length })}
          </span>
        </div>
        <button
          type="button"
          aria-expanded={rozbaleno}
          onClick={prepniRozbaleni}
          style={{ border: "none", background: "transparent", color: "var(--muted)", fontSize: 12, fontWeight: 600, cursor: "pointer", padding: "7px 4px", textDecoration: "underline", textUnderlineOffset: 3, fontFamily: "inherit" }}
        >
          {rozbaleno ? tr("Jen další krok") : tr("Všechny kroky")}
        </button>
        <button
          type="button"
          onClick={() => void schovat()}
          title={tr("Skrýt první kroky")}
          className="ui-dotyk ui-dotyk--ikona"
          aria-label={tr("Skrýt první kroky")}
          style={{ border: "none", background: "transparent", color: "var(--muted)", cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", padding: 4 }}
        >
          <XIcon size={16} />
        </button>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {viditelne.map((k) => (
          <div key={k.id} style={{ display: "flex", alignItems: "center", gap: 10, /* Na telefonu se akce zalomí pod text; dřív text kroku zbyl na pár písmen na řádek. */ flexWrap: "wrap", opacity: k.hotovo ? 0.85 : 1 }}>
            <span
              aria-hidden
              style={{
                width: 20,
                height: 20,
                borderRadius: "50%",
                flex: "0 0 auto",
                display: "grid",
                placeItems: "center",
                background: k.hotovo ? "var(--accent)" : "transparent",
                border: k.hotovo ? "none" : "2px solid var(--border)",
                color: "#fff",
              }}
            >
              {k.hotovo && <CheckIcon size={12} color="#fff" />}
            </span>
            <span style={{ flex: "1 1 200px", minWidth: 0 }}>
              <span style={{ display: "block", fontSize: 13, fontWeight: 700, color: "var(--text)", textDecoration: k.hotovo ? "line-through" : "none" }}>
                {k.label}
                {k.volitelny && <span style={{ fontWeight: 500, color: "var(--muted)" }}> {tr("· nepovinné")}</span>}
              </span>
              <span style={{ display: "block", fontSize: 12, color: "var(--muted)" }}>{k.popis}</span>
            </span>
            {!k.hotovo && (
              <span style={{ flex: "0 1 auto", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", justifyContent: "flex-end", marginLeft: "auto" }}>
                <button
                  type="button"
                  onClick={() => ukazJak(k.pruvodce)}
                  title={tr("Spustit průvodce k tomuto kroku")}
                  style={{ border: "none", background: "transparent", color: "var(--muted)", fontSize: 12, fontWeight: 600, cursor: "pointer", padding: "7px 4px", textDecoration: "underline", textUnderlineOffset: 3, fontFamily: "inherit" }}
                >
                  {tr("Ukázat, jak")}
                </button>
                {k.napoveda && (
                  <button
                    type="button"
                    onClick={() => window.open(NAPOVEDA_WEB + k.napoveda, "_blank", "noopener")}
                    title={tr("Otevřít návod v nápovědě")}
                    style={{ border: "none", background: "transparent", color: "var(--muted)", fontSize: 12, fontWeight: 600, cursor: "pointer", padding: "7px 4px", textDecoration: "underline", textUnderlineOffset: 3, fontFamily: "inherit" }}
                  >
                    {tr("Návod")}
                  </button>
                )}
                {(k.cil || k.odkaz) && (
                  <button
                    type="button"
                    onClick={() => (k.odkaz ? window.open(k.odkaz, "_blank", "noopener") : jdi(k.cil))}
                    className="ui-dotyk" style={{ padding: "5px 12px", borderRadius: 999, border: "1px solid var(--accent)", background: "var(--panel)", color: "var(--accent-pismo, var(--accent))", fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    {k.akce ?? tr("Otevřít")}
                  </button>
                )}
              </span>
            )}
          </div>
        ))}
      </div>

      {rozbaleno && <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 10 }}>
        <span style={{ fontSize: 12, color: "var(--muted)", flex: 1, minWidth: 180 }}>
          {maDemo
            ? tr("Ukázkové zakázky jsou v aplikaci. Nic se z nich neodešle ani nezapočítá. Až si vše vyzkoušíte, smažte je jedním klikem.")
            : tr("Nechcete zkoušet na ostrých datech? Přidáme několik vzorových zakázek, ze kterých se nic neodešle ani nezapočítá.")}
        </span>
        <button
          type="button"
          onClick={() => void prepnoutDemo()}
          disabled={demoBezi}
          style={{ padding: "5px 12px", borderRadius: 999, border: "1px solid var(--border)", background: "var(--panel)", color: "var(--text)", fontSize: 12, fontWeight: 700, cursor: demoBezi ? "wait" : "pointer" }}
        >
          {demoBezi ? tr("Pracuji…") : maDemo ? tr("Smazat ukázková data") : tr("Přidat ukázková data")}
        </button>
      </div>}
    </div>
  );
}
