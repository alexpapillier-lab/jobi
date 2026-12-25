import { Button, Card } from "../../components/ui";
import { CheckIcon } from "../../components/icons";
import type { PolozkaZaciname } from "./stavNastaveni";
import type { SettingsSubsection, SkupinaDef } from "./strukturaNastaveni";
import { NavIkona } from "./components/NavIkona";
import { tr, trN } from "../../i18n/preklad";
import { Tr } from "../../i18n/Tr";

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
          <span className="zaciname-radek__stav">{p.hotovo ? tr("Nastaveno") : p.dulezitost === "nutne" ? tr("Chybí") : tr("Doporučujeme")}</span>
        </span>
        <span className="zaciname-radek__popis">{p.popis}</span>
      </span>
      <Button size="sm" variant={p.hotovo ? "ghost" : p.dulezitost === "nutne" ? "primary" : "soft"} onClick={() => onOtevrit(p.cil)}>
        {p.hotovo ? tr("Upravit") : p.akce}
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
                  ? trN(nutneChybi, "Zbývá doplnit {n} důležitou věc", "Zbývá doplnit {n} důležité věci", "Zbývá doplnit {n} důležitých věcí")
                  : hotovo === polozky.length ? tr("Všechno podstatné je nastavené") : tr("Důležité máte hotové")}
              </div>
              <div className="zaciname-souhrn__popis">
                {nutneChybi > 0
                  ? tr("Bez nich nevyjdou správně doklady ani čísla zakázek.")
                  : hotovo === polozky.length ? tr("Zbytek nastavení je volitelný – najdete ho níž podle témat.") : tr("Doporučené věci ušetří práci, ale nespěchají.")}
              </div>
            </div>
            <div className="zaciname-souhrn__cislo" aria-label={tr("Hotovo {hotovo} z {pocet}", { hotovo, pocet: polozky.length })}>
              <span>{hotovo}</span>/{polozky.length}
            </div>
          </div>
          <div className="zaciname-ukazatel" role="progressbar" aria-valuenow={procent} aria-valuemin={0} aria-valuemax={100} aria-label={tr("Hotovo z nastavení")}>
            <div style={{ width: `${procent}%` }} />
          </div>

          {nutne.length > 0 && (
            <>
              <div className="zaciname-podnadpis">{tr("Důležité")}</div>
              <ul className="zaciname-seznam">{nutne.map(radek)}</ul>
            </>
          )}
          {doporucene.length > 0 && (
            <>
              <div className="zaciname-podnadpis">{tr("Doporučené")}</div>
              <ul className="zaciname-seznam">{doporucene.map(radek)}</ul>
            </>
          )}
        </Card>
      )}

      {!muzeSpravovat && (
        <Card>
          <div className="zaciname-souhrn__popis">
            <Tr t="Nastavení servisu (firma, ceny, stavy zakázek) spravuje majitel nebo správce. Vy si tady upravíte hlavně <strong>Moje aplikace</strong> – účet, vzhled a ovládání." strong={(o) => <strong>{o}</strong>} />
          </div>
        </Card>
      )}

      <div className="zaciname-mapa" aria-label={tr("Části nastavení")}>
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
                {s.category === "mine" && <span className="settings-nav__jen-vy">{tr("jen pro vás")}</span>}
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
