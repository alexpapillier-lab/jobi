import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { nactiServiceConfig } from "../lib/serviceSettingsSync";
import { normalizujOdmeny } from "../lib/odmeny";
import { SearchIcon, XIcon } from "./icons";
import { MIN_DELKA_DOTAZU, hledejVPruvodcich, type Pruvodce, type StavPruvodcu } from "../lib/pruvodci";
import { clankyKObrazovce, dokumentyZIndexu, hledej, pripravIndex, type DokumentNapovedy, type PripravenyIndex } from "../lib/napovedaHledani";
import { NAPOVEDA_WEB } from "../lib/napovedaOdkazy";
import { zdrojeZIndexu } from "../lib/napovedaZdroje";
import { otevriVProhlizeci } from "../lib/platform";

import { textChyby } from "../utils/errorNormalizer";
import { tr } from "../i18n/preklad";
import { Tr } from "../i18n/Tr";
/**
 * Panel nápovědy (otazník v postranním panelu).
 *
 * Nahoře hledání v průvodcích (názvy, popisy i jednotlivé kroky – výsledek
 * spustí průvodce rovnou na nalezeném kroku), pod ním průvodce k místu, kde
 * uživatel právě je, a neprošlé novinky; dole agent: otázka česky, odpověď
 * z katalogu průvodců a popisu funkcí (edge funkce napoveda-agent). Agent
 * umí rovnou spustit průvodce nebo otevřít nastavení – panel akci provede
 * a zavře se. Do modelu jde jen stránka, role, moduly a hrubá nastavení
 * servisu, nikdy zakázky ani zákazníci.
 *
 * Když agent není zapnutý (bez klíče na serveru), panel ukáže jen hledání
 * a průvodce.
 */

export type KontextAgenta = {
  role: string;
  web: boolean;
  moduly: string[];
  stranky: string[];
};

type Zprava = { role: "user" | "assistant"; content: string; akce?: Array<{ typ: string; [k: string]: unknown }>; zdroje?: Array<{ cislo: number; nazev: string; url: string }> };

const KLIC_NENASTAVENO = "jobsheet_napoveda_agent_vypnuty";

/**
 * Návody z veřejné nápovědy (docs/napoveda → web/napoveda/index.json).
 * Index je přibalený v aplikaci, takže hledání funguje i offline; samotný
 * návod se otevře v prohlížeči na appjobi.com a potřebuje internet.
 */
type ClanekIndexu = DokumentNapovedy & { obrazovky?: string[] };
type NactenyIndex = { index: PripravenyIndex; clanky: ClanekIndexu[] };
let indexClanku: Promise<NactenyIndex> | null = null;
/** Index se načte až s prvním otevřením panelu (samostatný chunk, ne v úvodním načtení aplikace). */
function nactiIndexClanku(): Promise<NactenyIndex> {
  indexClanku ??= import("../../web/napoveda/index.json").then((m) => {
    const d = (m.default ?? m) as unknown as Parameters<typeof dokumentyZIndexu>[0] & { synonyma?: Array<[string, string[]]> };
    // Průvodce panel hledá sám (umí skočit na krok), z indexu bere jen články.
    const clanky = dokumentyZIndexu({ clanky: d.clanky }) as ClanekIndexu[];
    return { index: pripravIndex(clanky, d.synonyma ?? []), clanky };
  });
  return indexClanku;
}

/**
 * Agent je vypnutý natvrdo: každý dotaz stojí peníze za Claude API a majitel
 * aplikace se rozhodl neplatit. Panel je tak jen rozcestník průvodců
 * a novinek. Zapnutí = VITE_NAPOVEDA_AGENT=1 při buildu a klíč
 * ANTHROPIC_API_KEY v secrets edge funkce napoveda-agent.
 */
const AGENT_ZAPNUTY = import.meta.env.VITE_NAPOVEDA_AGENT === "1";

export function NapovedaPanel({
  open,
  onClose,
  activeServiceId,
  page,
  subsection,
  pruvodciMista,
  stav,
  kontext,
  onSpustitPruvodce,
  onOtevritNastaveni,
  onOtevritStranku,
  onVsichniPruvodci,
  onZavritNovinky,
}: {
  open: boolean;
  onClose: () => void;
  activeServiceId: string | null;
  page: string;
  subsection: string | null;
  /** Průvodci k místu, kde uživatel je (první je hlavní). */
  pruvodciMista: Pruvodce[];
  stav: StavPruvodcu;
  kontext: KontextAgenta;
  /** `krok` = index kroku, od kterého průvodce spustit (výsledek hledání). */
  onSpustitPruvodce: (id: string, krok?: number) => void;
  onOtevritNastaveni: (subsection: string) => void;
  onOtevritStranku: (page: string) => void;
  onVsichniPruvodci: () => void;
  /** Zavřít novinky bez projití průvodce; bez `ids` všechny. */
  onZavritNovinky?: (ids?: readonly string[]) => void;
}) {
  const [zpravy, setZpravy] = useState<Zprava[]>([]);
  const [text, setText] = useState("");
  const [posilam, setPosilam] = useState(false);
  const [agentVypnuty, setAgentVypnuty] = useState(() => {
    if (!AGENT_ZAPNUTY) return true;
    try {
      const t = Number(localStorage.getItem(KLIC_NENASTAVENO) ?? 0);
      return Date.now() - t < 24 * 3600_000;
    } catch {
      return false;
    }
  });
  const seznamRef = useRef<HTMLDivElement>(null);
  const vstupRef = useRef<HTMLTextAreaElement>(null);
  const hledaniRef = useRef<HTMLInputElement>(null);
  const [dotaz, setDotaz] = useState("");
  const hleda = dotaz.trim().length >= MIN_DELKA_DOTAZU;
  const vysledky = useMemo(() => (hleda ? hledejVPruvodcich(stav.dostupne, dotaz) : []), [hleda, stav.dostupne, dotaz]);
  const [idxClanku, setIdxClanku] = useState<NactenyIndex | null>(null);
  useEffect(() => {
    if (!open || idxClanku) return;
    let zruseno = false;
    nactiIndexClanku().then((i) => { if (!zruseno) setIdxClanku(i); }, () => {});
    return () => { zruseno = true; };
  }, [open, idxClanku]);
  const clanky = useMemo(() => (hleda && idxClanku ? hledej(idxClanku.index, dotaz, 5) : []), [hleda, dotaz, idxClanku]);
  const clankyMista = useMemo(() => (idxClanku ? clankyKObrazovce(idxClanku.clanky, page, subsection) : []), [idxClanku, page, subsection]);
  const otevriClanek = (d: DokumentNapovedy, kotva?: string) => void otevriVProhlizeci(`${NAPOVEDA_WEB}${d.url ?? `/napoveda/${d.id}`}${kotva ? `#${kotva}` : ""}`);
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  useEffect(() => {
    const zmena = () => setOnline(navigator.onLine !== false);
    window.addEventListener("online", zmena);
    window.addEventListener("offline", zmena);
    return () => { window.removeEventListener("online", zmena); window.removeEventListener("offline", zmena); };
  }, []);

  // Esc zavře panel; v poli s textem nejdřív smaže hledání (viz onKeyDown pole).
  useEffect(() => {
    if (!open) return;
    const naKlavesu = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", naKlavesu);
    return () => window.removeEventListener("keydown", naKlavesu);
  }, [open, onClose]);

  // Bez agenta je hledání jediné pole v panelu – kurzor rovnou do něj.
  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => (agentVypnuty ? hledaniRef : vstupRef).current?.focus(), 50);
    return () => window.clearTimeout(t);
  }, [open, agentVypnuty]);

  // Zavřený panel zapomene dotaz; při dalším otevření uživatel hledá něco jiného.
  useEffect(() => {
    if (!open) setDotaz("");
  }, [open]);

  useEffect(() => {
    seznamRef.current?.scrollTo({ top: seznamRef.current.scrollHeight });
  }, [zpravy, posilam]);

  const provedAkce = useCallback((akce: Array<{ typ: string; [k: string]: unknown }> | undefined) => {
    if (!akce || akce.length === 0) return;
    const a = akce[0];
    if (a.typ === "spustit_pruvodce" && typeof a.id === "string") {
      onClose();
      onSpustitPruvodce(a.id);
    } else if (a.typ === "otevrit_nastaveni" && typeof a.subsection === "string") {
      onClose();
      onOtevritNastaveni(a.subsection);
    } else if (a.typ === "otevrit_stranku" && typeof a.page === "string") {
      onClose();
      onOtevritStranku(a.page);
    }
  }, [onClose, onSpustitPruvodce, onOtevritNastaveni, onOtevritStranku]);

  const odeslat = useCallback(async () => {
    const otazka = text.trim();
    if (!otazka || posilam || !supabase || !activeServiceId) return;
    setText("");
    const historie = zpravy.slice(-8).map((z) => ({ role: z.role, content: z.content }));
    setZpravy((z) => [...z, { role: "user", content: otazka }]);
    setPosilam(true);
    try {
      // Hrubá nastavení servisu pro kontext – žádná data zákazníků.
      const cfg = await nactiServiceConfig(activeServiceId);
      const c = cfg.stav === "ok" ? cfg.config : {};
      const nastaveni = {
        hodinova_prace: typeof c.hodinova_sazba === "number" && c.hodinova_sazba > 0,
        pridelovani_technika: c.pridelovani_technika !== false,
        cas_na_oprave: c.cas_na_oprave === true,
        chat_tymu: c.chat !== false,
        zasilky: c.zasilky === true,
        online_rezervace: !!(c.rezervace && typeof c.rezervace === "object" && (c.rezervace as { zapnuto?: boolean }).zapnuto),
        prednastavene_slevy: Array.isArray(c.prednastavene_slevy) ? c.prednastavene_slevy.length : 0,
        kontrolni_seznamy: Array.isArray(c.kontrolniSeznamy) ? c.kontrolniSeznamy.length : 0,
        nahradni_zarizeni: Array.isArray(c.nahradniZarizeni) ? c.nahradniZarizeni.length : 0,
        odmeny_pravidla: normalizujOdmeny(c.odmeny).pravidla.filter((p) => p.aktivni).length,
        report_statistik: !!(c.statistiky_report && typeof c.statistiky_report === "object" && (c.statistiky_report as { zapnuto?: boolean }).zapnuto),
        ukazkova_data: !!c.demo_data,
      };
      const pruvodci = stav.dostupne.map((p) => ({
        id: p.id, nazev: p.nazev, popis: p.popis, page: p.page, settingsSubsection: p.settingsSubsection,
        kroky: p.kroky.map((k) => ({ title: k.title, description: k.description })),
      }));
      const { data, error } = await supabase.functions.invoke("napoveda-agent", {
        // Zdroje = veřejné úseky nápovědy k dotazu; agent odpovídá jen z nich a cituje je (E6).
        body: { service_id: activeServiceId, otazka, historie, kontext: { page, subsection, ...kontext, nastaveni }, pruvodci, zdroje: idxClanku ? zdrojeZIndexu(idxClanku.index, otazka) : [] },
      });
      // deno-lint-ignore no-explicit-any
      const d = (data ?? {}) as any;
      if (error || d.error) {
        // Podrobnost chyby posílá funkce v těle i při ne-2xx; supabase-js ji schová do error.context.
        let telo = d;
        if (error && !d.error) {
          try {
            // deno-lint-ignore no-explicit-any
            telo = await (error as any).context?.json?.();
          } catch {
            telo = null;
          }
        }
        if (telo?.error === "nenastaveno") {
          setAgentVypnuty(true);
          try { localStorage.setItem(KLIC_NENASTAVENO, String(Date.now())); } catch { /* ignorovat */ }
          setZpravy((z) => [...z, { role: "assistant", content: tr("Agent nápovědy zatím není zapnutý. Použijte průvodce výše, nebo napište na info@appjobi.com.") }]);
          return;
        }
        const detail = telo?.detail ?? telo?.error ?? error?.message ?? tr("Neznámá chyba");
        setZpravy((z) => [...z, { role: "assistant", content: tr("Nepodařilo se odpovědět: {detail}", { detail }) }]);
        return;
      }
      const akce = Array.isArray(d.akce) ? d.akce : [];
      const zdroje = Array.isArray(d.zdroje) ? (d.zdroje as Zprava["zdroje"]) : undefined;
      setZpravy((z) => [...z, { role: "assistant", content: String(d.odpoved ?? ""), akce, zdroje }]);
      provedAkce(akce);
    } catch (e) {
      setZpravy((z) => [...z, { role: "assistant", content: tr("Nepodařilo se odpovědět: {detail}", { detail: textChyby(e) }) }]);
    } finally {
      setPosilam(false);
    }
  }, [text, posilam, activeServiceId, zpravy, stav.dostupne, page, subsection, kontext, provedAkce, idxClanku]);

  if (!open) return null;

  const border = "1px solid var(--border)";
  const novinky = stav.dostupne.filter((p) => stav.novinky.includes(p.id));
  const tlacitko: React.CSSProperties = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, width: "100%", padding: "10px 12px", borderRadius: 12, border, background: "var(--panel-2)", color: "var(--text)", fontSize: 13, fontWeight: 600, cursor: "pointer", textAlign: "left", fontFamily: "inherit" };
  const uzky = typeof window !== "undefined" && window.innerWidth < 720;

  return (
    <div
      role="dialog"
      aria-label={tr("Průvodce a nápověda")}
      style={{
        position: "fixed",
        zIndex: 1180,
        ...(uzky
          ? { left: 8, right: 8, bottom: "calc(var(--bottom-nav-h, 56px) + var(--safe-bottom, 0px) + 8px)", maxHeight: "75vh" }
          : { left: "50%", transform: "translateX(-50%)", bottom: 24, width: 420, maxWidth: "calc(100vw - 32px)", maxHeight: "72vh" }),
        display: "flex",
        flexDirection: "column",
        background: "var(--panel)",
        border,
        borderRadius: 16,
        boxShadow: "var(--shadow)",
        overflow: "hidden",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px", borderBottom: border }}>
        <div style={{ fontWeight: 900, fontSize: 14, flex: 1 }}>{tr("Průvodce a nápověda")}</div>
        <button type="button" onClick={onClose} aria-label={tr("Zavřít nápovědu")} style={{ border: "none", background: "transparent", color: "var(--muted)", cursor: "pointer", padding: 4, display: "inline-flex" }}>
          <XIcon size={16} />
        </button>
      </div>

      <div style={{ position: "relative", padding: "10px 12px 0" }}>
        <span aria-hidden="true" style={{ position: "absolute", left: 24, top: "50%", transform: "translateY(calc(-50% + 5px))", color: "var(--muted)", display: "inline-flex" }}>
          <SearchIcon size={14} />
        </span>
        <input
          ref={hledaniRef}
          type="search"
          value={dotaz}
          onChange={(e) => setDotaz(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && dotaz) {
              e.preventDefault();
              setDotaz("");
            }
          }}
          placeholder={tr("Hledat v nápovědě…")}
          aria-label={tr("Hledat v nápovědě")}
          style={{ width: "100%", boxSizing: "border-box", padding: "9px 12px 9px 34px", borderRadius: 12, border, background: "var(--panel-2)", color: "var(--text)", font: "inherit", fontSize: 13, outline: "none" }}
        />
      </div>

      <div ref={seznamRef} style={{ overflowY: "auto", padding: 12, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 8, flex: 1, minHeight: 0 }}>
        {hleda && vysledky.length === 0 && clanky.length === 0 && (
          <div style={{ fontSize: 13, color: "var(--muted)", padding: "6px 2px", display: "grid", gap: 8 }}>
            <span>{tr("Nic nenalezeno. Zkuste jiné slovo – třeba „tisk“, „sleva“ nebo „pozvat“.")}</span>
            <span>
              <Tr
                t="Pořád nevíte? Napište nám přes <a>Nahlásit chybu / dotaz</a>."
                a={(o) => <button type="button" onClick={() => { onClose(); onOtevritNastaveni("about_help"); }} style={{ background: "none", border: "none", padding: 0, color: "var(--accent-pismo, var(--accent))", font: "inherit", cursor: "pointer", textDecoration: "underline" }}>{o}</button>}
              />
            </span>
          </div>
        )}
        {hleda && vysledky.map((v) => {
          const krok = v.pruvodce.kroky[v.krok];
          return (
            <button
              key={`${v.pruvodce.id}:${v.krok}`}
              type="button"
              style={tlacitko}
              onClick={() => { onClose(); onSpustitPruvodce(v.pruvodce.id, v.krok); }}
              title={krok.description}
            >
              <span style={{ minWidth: 0 }}>
                <span style={{ display: "block", fontSize: 11, color: "var(--muted)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.04em" }}>{v.pruvodce.nazev}</span>
                <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  <span style={{ color: "var(--muted)", fontWeight: 500 }}>{tr("Průvodce ›")} </span>{krok.title}
                </span>
              </span>
              <span style={{ color: "var(--accent-pismo, var(--accent))", flex: "0 0 auto" }}>{tr("Spustit ›")}</span>
            </button>
          );
        })}
        {hleda && clanky.length > 0 && (
          <div style={{ fontSize: 11, color: "var(--muted)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.04em", padding: "6px 2px 0" }}>
            {online ? tr("Návody na appjobi.com") : tr("Návody na appjobi.com – teď jste offline, otevřou se po připojení")}
          </div>
        )}
        {hleda && clanky.map((v) => (
          <button
            key={`clanek:${v.dokument.id}`}
            type="button"
            style={tlacitko}
            title={v.dokument.shrnuti}
            onClick={() => otevriClanek(v.dokument, v.sekce?.id)}
          >
            <span style={{ minWidth: 0 }}>
              <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                <span style={{ color: "var(--muted)", fontWeight: 500 }}>{tr("Návod ›")} </span>{v.dokument.nazev}
              </span>
              {v.sekce && <span style={{ display: "block", fontSize: 12, color: "var(--muted)", fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{v.sekce.nadpis}</span>}
            </span>
            <span style={{ color: "var(--accent-pismo, var(--accent))", flex: "0 0 auto" }}>{tr("Otevřít ↗")}</span>
          </button>
        ))}
        {!hleda && pruvodciMista.map((p, i) => (
          <button key={p.id} type="button" style={tlacitko} onClick={() => { onClose(); onSpustitPruvodce(p.id); }} title={p.popis}>
            <span>
              {i === 0 && <span style={{ display: "block", fontSize: 11, color: "var(--muted)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.04em" }}>{pruvodciMista.length > 1 ? tr("Průvodci k této stránce") : tr("Průvodce touto stránkou")}</span>}
              {p.nazev}
            </span>
            <span style={{ color: "var(--accent-pismo, var(--accent))" }}>{tr("Spustit ›")}</span>
          </button>
        ))}
        {!hleda && clankyMista.map((c, i) => (
          <button key={`misto:${c.id}`} type="button" style={tlacitko} title={c.shrnuti} onClick={() => otevriClanek(c)}>
            <span style={{ minWidth: 0 }}>
              {i === 0 && <span style={{ display: "block", fontSize: 11, color: "var(--muted)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.04em" }}>{online ? tr("Návody k této obrazovce") : tr("Návody k této obrazovce – po připojení")}</span>}
              <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.nazev}</span>
            </span>
            <span style={{ color: "var(--accent-citelny, var(--accent))", flex: "0 0 auto" }}>{tr("Otevřít ↗")}</span>
          </button>
        ))}
        {!hleda && novinky.slice(0, 3).map((p) => (
          <div key={p.id} style={{ display: "flex", alignItems: "stretch", gap: 4 }}>
            <button type="button" style={{ ...tlacitko, flex: 1, background: "var(--accent-soft)", borderColor: "var(--accent)" }} onClick={() => { onClose(); onSpustitPruvodce(p.id); }}>
              <span>
                <span style={{ display: "block", fontSize: 11, color: "var(--accent-citelny, var(--accent))", fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.04em" }}>{tr("Novinka")}</span>
                {p.nazev}
                <span style={{ display: "block", fontSize: 12, color: "var(--muted)", fontWeight: 500 }}>{p.popis}</span>
              </span>
              <span style={{ color: "var(--accent-pismo, var(--accent))" }}>{tr("Projít ›")}</span>
            </button>
            {onZavritNovinky && (
              <button
                type="button"
                aria-label={tr("Zavřít novinku {nazev}", { nazev: p.nazev })}
                title={tr("Zavřít – průvodce zůstane mezi všemi průvodci")}
                onClick={() => onZavritNovinky([p.id])}
                style={{ flexShrink: 0, width: 32, border, borderRadius: 12, background: "var(--panel-2)", color: "var(--muted)", fontSize: 17, lineHeight: 1, cursor: "pointer", fontFamily: "inherit" }}
              >
                ×
              </button>
            )}
          </div>
        ))}
        {!hleda && novinky.length > 1 && onZavritNovinky && (
          <button
            type="button"
            onClick={() => onZavritNovinky()}
            style={{ alignSelf: "flex-end", border: "none", background: "transparent", color: "var(--muted)", fontSize: 12, fontWeight: 600, cursor: "pointer", padding: "2px 4px", fontFamily: "inherit" }}
          >
            {tr("Zavřít všechny novinky ({pocet})", { pocet: novinky.length })}
          </button>
        )}
        {!hleda && (
          <button type="button" style={{ ...tlacitko, background: "transparent" }} onClick={() => { onClose(); onVsichniPruvodci(); }}>
            <span>{tr("Všichni průvodci a novinky")}</span>
            <span style={{ color: "var(--muted)" }}>{stav.dostupne.length}</span>
          </button>
        )}

        {zpravy.length > 0 && <div style={{ borderTop: border, marginTop: 4 }} />}
        {zpravy.map((z, i) => (
          <div key={i} style={{ display: "flex", justifyContent: z.role === "user" ? "flex-end" : "flex-start" }}>
            <div style={{ maxWidth: "88%", padding: "8px 12px", borderRadius: 12, fontSize: 13, lineHeight: 1.45, whiteSpace: "pre-wrap", background: z.role === "user" ? "var(--accent)" : "var(--panel-2)", color: z.role === "user" ? "var(--accent-fg)" : "var(--text)" }}>
              {z.content}
              {z.zdroje && z.zdroje.length > 0 && (
                <div style={{ marginTop: 6, display: "grid", gap: 2, fontSize: 12 }}>
                  {z.zdroje.filter((x) => x.url.startsWith(`${NAPOVEDA_WEB}/napoveda/`)).map((x) => (
                    <button key={x.cislo} type="button" onClick={() => void otevriVProhlizeci(x.url)} style={{ background: "none", border: "none", padding: 0, textAlign: "left", color: "var(--accent-pismo, var(--accent))", cursor: "pointer", font: "inherit" }}>
                      [{x.cislo}] {x.nazev} ↗
                    </button>
                  ))}
                </div>
              )}
              {z.akce && z.akce.length > 0 && (
                <div style={{ marginTop: 6, display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {z.akce.map((a, j) => (
                    <button key={j} type="button" onClick={() => provedAkce([a])} style={{ padding: "4px 10px", borderRadius: 999, border: "1px solid var(--accent)", background: "transparent", color: "var(--accent-pismo, var(--accent))", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>
                      {a.typ === "spustit_pruvodce" ? tr("Spustit průvodce znovu") : a.typ === "otevrit_nastaveni" ? tr("Otevřít nastavení") : tr("Otevřít stránku")}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}
        {posilam && <div style={{ fontSize: 12, color: "var(--muted)" }}>{tr("Hledám odpověď…")}</div>}
      </div>

      {!agentVypnuty && (
        <div style={{ display: "flex", gap: 8, padding: 10, borderTop: border, alignItems: "flex-end" }}>
          <textarea
            ref={vstupRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void odeslat();
              }
            }}
            placeholder={tr("Zeptejte se, jak se v jobi něco dělá…")}
            rows={1}
            aria-label={tr("Dotaz na nápovědu")}
            style={{ flex: 1, resize: "none", padding: "9px 12px", borderRadius: 12, border, background: "var(--panel-2)", color: "var(--text)", font: "inherit", fontSize: 13, lineHeight: 1.35, outline: "none", maxHeight: 120 }}
          />
          <button
            type="button"
            onClick={() => void odeslat()}
            disabled={!text.trim() || posilam}
            aria-label={tr("Odeslat dotaz")}
            style={{ border: "none", borderRadius: 12, width: 38, height: 38, display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer", color: "#fff", background: text.trim() && !posilam ? "linear-gradient(135deg, var(--accent), var(--accent-hover))" : "color-mix(in srgb, var(--accent) 45%, var(--panel))", flex: "0 0 auto" }}
          >
            <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M22 2L11 13M22 2l-7 20-4-9-9-4z" />
            </svg>
          </button>
        </div>
      )}
      <div style={{ padding: "0 12px 8px", fontSize: 11, color: "var(--muted)" }}>
        {agentVypnuty ? tr("Nenašli jste odpověď? Napište nám v Nastavení → Nápověda a podpora.") : tr("Odpovídá z nápovědy jobi; nevidí vaše zakázky ani zákazníky.")}
      </div>
    </div>
  );
}
