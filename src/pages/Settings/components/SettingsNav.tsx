import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Input, MenuItem } from "../../../components/ui";
import { SearchIcon } from "../../../components/icons";
import { hledatStranky, type SettingsSubsection, type SkupinaDef, type StrankaDef } from "../strukturaNastaveni";
import type { StavPodsekci } from "../stavNastaveni";
import { NavIkona } from "./NavIkona";
import { volneMistoSloupce } from "./vyskaNavigace";
import { tr } from "../../../i18n/preklad";

/**
 * Navigace Nastavení: hledání + skupiny stránek.
 *
 * Na širokém displeji levý sloupec (lepí se při rolování), na telefonu
 * rozbalovací <details> s názvem aktuální stránky, aby nezabíral celou
 * obrazovku. Při hledání se skupiny nahradí plochým seznamem shod.
 *
 * U stránek, které mají něco důležitého k nastavení (údaje firmy, sazba…),
 * je tečka: zelená = nastaveno, oranžová = chybí, modrá = doporučujeme doplnit. Tečka je `aria-hidden`
 * a stav je v `title`, aby se neměnil přístupný název tlačítka – podle
 * něj stránky hledají E2E testy i odečítač obrazovky.
 */
export function SettingsNav({
  categories,
  aktivni,
  onSelect,
  query,
  onQueryChange,
  isNarrow,
  stav,
}: {
  categories: SkupinaDef[];
  aktivni: SettingsSubsection;
  onSelect: (sub: SettingsSubsection) => void;
  query: string;
  onQueryChange: (q: string) => void;
  isNarrow: boolean;
  stav: StavPodsekci;
}) {
  const [open, setOpen] = useState(false);
  /*
   * Výška sloupce se měří, ne počítá z `100vh`.
   *
   * Nastavení se vykresluje uvnitř aplikace, která má nad sebou vlastní lištu,
   * takže `calc(100vh - …)` vyšlo vždycky o kus víc, než kolik je pod sloupcem
   * doopravdy místa. Poslední položka tak končila pod spodní hranou okna a
   * nedalo se na ni doscrollovat ani kliknout. Skutečnou mezeru zná jen
   * prohlížeč, proto se odečítá od horní hrany sloupce.
   */
  const navRef = useRef<HTMLElement | null>(null);
  const [vyskaSloupce, setVyskaSloupce] = useState<number | undefined>(undefined);

  /*
   * Je v menu nad / pod viditelnou částí ještě něco? Podle toho se na okraji
   * ukáže přechod (nastaveni.css), jinak není poznat, že menu jde posouvat.
   */
  const [okraje, setOkraje] = useState({ nahore: false, dole: false });
  const zmerOkraje = useCallback(() => {
    const el = navRef.current;
    if (!el) return;
    const nahore = el.scrollTop > 1;
    const dole = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    setOkraje((p) => (p.nahore === nahore && p.dole === dole ? p : { nahore, dole }));
  }, []);
  // Po každém vykreslení (jiná stránka, hledání, nová výška) se obsah menu mění.
  useLayoutEffect(() => { if (!isNarrow) zmerOkraje(); });
  /*
   * Otevřená stránka má být v menu vidět i tehdy, když ji neotevřel klik v něm
   * (odkaz z Přehledu, průvodce, hledání). Jen jednou pro každou stránku –
   * jinak by menu při ručním posouvání skákalo zpátky.
   */
  const srovnanoPro = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = navRef.current;
    if (isNarrow || !el || !vyskaSloupce || srovnanoPro.current === aktivni) return;
    const polozka = el.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!polozka) return;
    srovnanoPro.current = aktivni;
    const s = el.getBoundingClientRect();
    const p = polozka.getBoundingClientRect();
    if (p.top < s.top || p.bottom > s.bottom) el.scrollTop += p.top - s.top - s.height / 2;
  }, [aktivni, isNarrow, vyskaSloupce]);
  useEffect(() => {
    if (isNarrow) { setVyskaSloupce(undefined); return; }
    let naplanovano = 0;
    const zmer = () => {
      naplanovano = 0;
      const el = navRef.current;
      if (!el) return;
      /*
       * Velikost rozhraní se dělá `zoom`em na `<html>` a ten míchá dvě
       * soustavy: `getBoundingClientRect()` i `window.innerHeight` jsou
       * v pixelech okna, ale `max-height` se zapisuje v pixelech rozvržení,
       * které zoom teprve zvětší. Volné místo se proto měří v pixelech okna
       * a teprve výsledek se dělí měřítkem. Měřítko drží App.tsx v `--ui-scale`.
       */
      const meritko = Number(getComputedStyle(document.documentElement).getPropertyValue("--ui-scale")) || 1;
      const volnoVOkne = volneMistoSloupce(el, meritko);
      // Sloupec sahá až ke spodku okna; odstup poslední položky od hrany
      // dělá jeho vlastní spodní padding (nastaveni.css).
      setVyskaSloupce(Math.max(200, Math.round(volnoVOkne / meritko)));
      zmerOkraje();
    };
    const naplanuj = () => {
      if (naplanovano) return;
      naplanovano = requestAnimationFrame(zmer);
    };
    zmer();
    window.addEventListener("resize", naplanuj);
    // Sloupec je přilepený: než se přilepí, jeho horní hrana se scrollem mění.
    window.addEventListener("scroll", naplanuj, true);
    // Jiná stránka nastavení = jinak vysoký obsah = jiná rezerva pod mřížkou.
    const pozorovatel = typeof ResizeObserver !== "undefined" ? new ResizeObserver(naplanuj) : null;
    const mrizka = navRef.current?.parentElement;
    if (pozorovatel && mrizka) pozorovatel.observe(mrizka);
    if (pozorovatel && navRef.current) pozorovatel.observe(navRef.current);
    return () => {
      pozorovatel?.disconnect();
      if (naplanovano) cancelAnimationFrame(naplanovano);
      window.removeEventListener("resize", naplanuj);
      window.removeEventListener("scroll", naplanuj, true);
    };
  }, [isNarrow, zmerOkraje]);

  const hleda = query.trim().length > 0;
  const matches = hleda ? hledatStranky(categories, query) : [];

  const select = (sub: StrankaDef) => {
    onSelect(sub.key);
    onQueryChange("");
    setOpen(false);
  };

  const currentCat = categories.find((c) => c.stranky.some((s) => s.key === aktivni));
  const currentSub = currentCat?.stranky.find((s) => s.key === aktivni);

  const tecka = (key: SettingsSubsection) => {
    const st = stav[key];
    if (!st) return null;
    return (
      <span
        aria-hidden="true"
        title={st === "hotovo" ? tr("Nastaveno") : st === "chybi" ? tr("Chybí doplnit") : tr("Doporučujeme doplnit")}
        className={`settings-nav__tecka settings-nav__tecka--${st}`}
      />
    );
  };

  const badge = (n: number) => <span className="settings-nav__badge">{n}</span>;

  const body = (
    <div className="settings-nav">
      <div className="settings-nav__hledani">
        <span className="settings-nav__lupa"><SearchIcon size={14} /></span>
        <Input
          type="search"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder={tr("Hledat v nastavení…")}
          aria-label={tr("Hledat v nastavení")}
          autoComplete="off"
          style={{ paddingLeft: 32 }}
          onKeyDown={(e) => {
            if (e.key === "Escape") { e.preventDefault(); onQueryChange(""); }
            if (e.key === "Enter" && matches[0]) { e.preventDefault(); select(matches[0].stranka); }
          }}
        />
      </div>

      {hleda ? (
        matches.length === 0 ? (
          <div className="settings-nav__nic">
            {tr("Nic nenalezeno. Zkuste jiné slovo – třeba „sazba“, „sms“ nebo „tisk“.")}
          </div>
        ) : (
          matches.map(({ skupina, stranka }) => (
            <MenuItem key={stranka.key} selected={aktivni === stranka.key} onClick={() => select(stranka)}>
              <span style={{ color: "var(--muted)", fontSize: "var(--text-xs)", display: "block" }}>{skupina.label} ›</span>
              {stranka.label}
            </MenuItem>
          ))
        )
      ) : (
        categories.map((cat) => (
          <div key={cat.category} data-tour={`settings-cat-${cat.category}`} className="settings-nav__skupina">
            <div className="settings-nav__nadpis" title={cat.popis}>
              <NavIkona druh={cat.ikona} />
              <span>{cat.label}</span>
              {cat.category === "mine" && <span className="settings-nav__jen-vy">{tr("jen pro vás")}</span>}
            </div>
            {cat.stranky.map((sub) => (
              <MenuItem
                key={sub.key}
                data-tour={`settings-sub-${sub.key}`}
                layout="between"
                selected={aktivni === sub.key}
                onClick={() => select(sub)}
              >
                <span>{sub.label}</span>
                {sub.badge ? badge(sub.badge) : tecka(sub.key)}
              </MenuItem>
            ))}
          </div>
        ))
      )}
    </div>
  );

  if (isNarrow) {
    return (
      <details
        data-tour="settings-categories"
        open={open}
        onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
        className="settings-nav__mobil"
      >
        <summary className="ui-summary settings-nav__mobil-souhrn">
          <span style={{ minWidth: 0 }}>
            <span style={{ color: "var(--muted)", fontWeight: 600 }}>{currentCat?.label} › </span>
            {currentSub?.label}
          </span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0, transform: open ? "rotate(180deg)" : "none", transition: "transform 0.15s" }}>
            <path d="M6 9l6 6 6-6" />
          </svg>
        </summary>
        <div style={{ paddingTop: "var(--space-3)" }}>{body}</div>
      </details>
    );
  }

  return (
    <nav
      ref={navRef}
      data-tour="settings-categories"
      aria-label={tr("Sekce nastavení")}
      className={[
        "settings-nav__sloupec",
        okraje.nahore ? "settings-nav__sloupec--dal-nahore" : "",
        okraje.dole ? "settings-nav__sloupec--dal-dole" : "",
      ].filter(Boolean).join(" ")}
      onScroll={zmerOkraje}
      style={{
        // Vlastní posuvník; výška se měří (viz `vyskaSloupce`), protože `100vh`
        // nezná lištu aplikace nad stránkou.
        maxHeight: vyskaSloupce ? `${vyskaSloupce}px` : "calc(100vh - var(--space-6))",
      }}
    >
      {body}
    </nav>
  );
}
