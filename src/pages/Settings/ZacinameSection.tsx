import { Button, Card } from "../../components/ui";
import { CheckIcon } from "../../components/icons";
import type { PolozkaZaciname } from "./stavNastaveni";
import type { SettingsSubsection, SkupinaDef } from "./strukturaNastaveni";
import { NavIkona } from "./components/NavIkona";

/**
 * Začínáme – první stránka Nastavení.
 *
 * Nastavení má přes 40 stránek a nebylo poznat, co z toho je potřeba a co
 * je jen možnost. Tady je kontrolní seznam podstatných věcí (hotovo / chybí,
 * s proklikem) a pod ním mapa skupin s jednou větou, co v které najdete.
 */
export function ZacinameSection({
  polozky,
  skupiny,
  onOtevrit,
  muzeSpravovat,
}: {
  polozky: PolozkaZaciname[];
  skupiny: SkupinaDef[];
  onOtevrit: (sub: SettingsSubsection) => void;
  /** Admin servisu – technik vidí jen osobní část. */
  muzeSpravovat: boolean;
}) {
  const nutne = polozky.filter((p) => p.dulezitost === "nutne");
  const doporucene = polozky.filter((p) => p.dulezitost === "doporucene");
  const hotovo = polozky.filter((p) => p.hotovo).length;
  const nutneChybi = nutne.filter((p) => !p.hotovo).length;
  const procent = polozky.length ? Math.round((hotovo / polozky.length) * 100) : 100;

  const radek = (p: PolozkaZaciname) => (
    <li key={p.id} className={`zaciname-radek${p.hotovo ? " zaciname-radek--hotovo" : ""}`} data-tour={`settings-zaciname-${p.id}`}>
      <span className={`zaciname-radek__znak zaciname-radek__znak--${p.hotovo ? "hotovo" : p.dulezitost}`} aria-hidden="true">
        {p.hotovo ? <CheckIcon size={13} /> : p.dulezitost === "nutne" ? "!" : ""}
      </span>
      <span className="zaciname-radek__text">
        <span className="zaciname-radek__nazev">
          {p.nazev}
          <span className="zaciname-radek__stav">{p.hotovo ? "Nastaveno" : p.dulezitost === "nutne" ? "Chybí" : "Doporučujeme"}</span>
        </span>
        <span className="zaciname-radek__popis">{p.popis}</span>
      </span>
      <Button size="sm" variant={p.hotovo ? "ghost" : p.dulezitost === "nutne" ? "primary" : "soft"} onClick={() => onOtevrit(p.cil)}>
        {p.hotovo ? "Upravit" : p.akce}
      </Button>
    </li>
  );

  return (
    <>
      {polozky.length > 0 && (
        <Card data-tour="settings-zaciname">
          <div className="zaciname-souhrn">
            <div>
              <div className="zaciname-souhrn__titulek">
                {nutneChybi > 0
                  ? `Zbývá doplnit ${nutneChybi} ${nutneChybi === 1 ? "důležitou věc" : nutneChybi < 5 ? "důležité věci" : "důležitých věcí"}`
                  : hotovo === polozky.length ? "Všechno podstatné je nastavené" : "Důležité máte hotové"}
              </div>
              <div className="zaciname-souhrn__popis">
                {nutneChybi > 0
                  ? "Bez nich nevyjdou správně doklady ani čísla zakázek."
                  : hotovo === polozky.length ? "Zbytek nastavení je volitelný – najdete ho níž podle témat." : "Doporučené věci ušetří práci, ale nespěchají."}
              </div>
            </div>
            <div className="zaciname-souhrn__cislo" aria-label={`Hotovo ${hotovo} z ${polozky.length}`}>
              <span>{hotovo}</span>/{polozky.length}
            </div>
          </div>
          <div className="zaciname-ukazatel" role="progressbar" aria-valuenow={procent} aria-valuemin={0} aria-valuemax={100} aria-label="Hotovo z nastavení">
            <div style={{ width: `${procent}%` }} />
          </div>

          {nutne.length > 0 && (
            <>
              <div className="zaciname-podnadpis">Důležité</div>
              <ul className="zaciname-seznam">{nutne.map(radek)}</ul>
            </>
          )}
          {doporucene.length > 0 && (
            <>
              <div className="zaciname-podnadpis">Doporučené</div>
              <ul className="zaciname-seznam">{doporucene.map(radek)}</ul>
            </>
          )}
        </Card>
      )}

      {!muzeSpravovat && (
        <Card>
          <div className="zaciname-souhrn__popis">
            Nastavení servisu (firma, ceny, stavy zakázek) spravuje majitel nebo správce. Vy si tady upravíte
            hlavně <strong>Moje aplikace</strong> – účet, vzhled a ovládání.
          </div>
        </Card>
      )}

      <div className="zaciname-mapa" aria-label="Části nastavení">
        {skupiny.filter((s) => s.category !== "start").map((s) => (
          <button
            key={s.category}
            type="button"
            className="zaciname-dlazdice"
            onClick={() => onOtevrit(s.stranky[0].key)}
          >
            <span className="zaciname-dlazdice__ikona"><NavIkona druh={s.ikona} size={18} /></span>
            <span className="zaciname-dlazdice__text">
              <span className="zaciname-dlazdice__nazev">
                {s.label}
                {s.category === "mine" && <span className="settings-nav__jen-vy">jen pro vás</span>}
              </span>
              <span className="zaciname-dlazdice__popis">{s.popis}</span>
              <span className="zaciname-dlazdice__stranky">{s.stranky.map((p) => p.label).join(" · ")}</span>
            </span>
          </button>
        ))}
      </div>
    </>
  );
}
