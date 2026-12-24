import { BoxIcon, CoinsIcon, OutboxIcon, WarningIcon } from "../../components/icons";
import { tr } from "../../i18n/preklad";
import { ksText } from "../../i18n/format";

/** Filtr seznamu dílů. Úkoly nahoře i čipy nad seznamem nastavují tentýž. */
export type FiltrZasoby = "all" | "inStock" | "dochazi" | "outOfStock" | "chybi" | "cesta" | "noModels";

const formatKc = new Intl.NumberFormat("cs-CZ", { style: "currency", currency: "CZK", maximumFractionDigits: 0 }); // bez-prekladu: měna servisu

/**
 * Čtyři úkoly nad seznamem: co dochází, co chybí na zakázky, co je na cestě
 * a hodnota skladu. První tři jsou zároveň filtr seznamu (`aria-pressed`).
 * Počítá se z celého skladu pobočky, ne z filtru – je to stav, ne shrnutí.
 */
export function PrehledSkladu({
  dochazi,
  vyprodano,
  chybiNaZakazky,
  naCesteDilu,
  naCesteKusu,
  hodnota,
  bezNakupniCeny,
  filtr,
  onFiltr,
}: {
  dochazi: number;
  vyprodano: number;
  chybiNaZakazky: number;
  naCesteDilu: number;
  naCesteKusu: number;
  hodnota: number;
  bezNakupniCeny: number;
  filtr: FiltrZasoby;
  onFiltr: (f: FiltrZasoby) => void;
}) {
  const prepni = (f: FiltrZasoby) => onFiltr(filtr === f ? "all" : f);
  return (
    <div className="sk-ukoly" data-tour="inventory-kpi">
      <button
        type="button"
        className="sk-ukol sk-ukol--warn"
        aria-pressed={filtr === "dochazi"}
        onClick={() => prepni("dochazi")}
        title={tr("Díly, kterých je skladem méně než jejich minimální zásoba (výchozí 5 ks), včetně vyprodaných")}
      >
        <span className="sk-ukol__ikona"><WarningIcon size={18} /></span>
        <div>
          <div className="sk-ukol__cislo">{dochazi}</div>
          <div className="sk-ukol__text">{tr("Dochází")}{vyprodano > 0 ? ` · ${tr("{pocet} vyprodáno", { pocet: vyprodano })}` : ""}</div>
        </div>
      </button>
      <button
        type="button"
        className="sk-ukol sk-ukol--res"
        aria-pressed={filtr === "chybi"}
        onClick={() => prepni("chybi")}
        title={tr("Díly rezervované pro zakázky, kterých není skladem dost")}
      >
        <span className="sk-ukol__ikona"><BoxIcon size={18} /></span>
        <div>
          <div className="sk-ukol__cislo">{chybiNaZakazky}</div>
          <div className="sk-ukol__text">{tr("Chybí na zakázky")}</div>
        </div>
      </button>
      <button
        type="button"
        className="sk-ukol sk-ukol--cesta"
        aria-pressed={filtr === "cesta"}
        onClick={() => prepni("cesta")}
        title={tr("Díly v objednávkách, které ještě nedorazily")}
      >
        <span className="sk-ukol__ikona"><OutboxIcon size={18} /></span>
        <div>
          <div className="sk-ukol__cislo">{naCesteDilu}</div>
          <div className="sk-ukol__text">{tr("Na cestě")}{naCesteKusu > 0 ? ` · ${ksText(naCesteKusu)}` : ""}</div>
        </div>
      </button>
      <button
        type="button"
        className="sk-ukol"
        disabled
        title={
          bezNakupniCeny > 0
            ? tr("Součet kusů × nákupní cena. U {pocet} dílů nákupní cena chybí, počítá se prodejní.", { pocet: bezNakupniCeny })
            : tr("Součet kusů × nákupní cena za zobrazené sklady.")
        }
      >
        <span className="sk-ukol__ikona"><CoinsIcon size={18} /></span>
        <div>
          <div className="sk-ukol__cislo">{formatKc.format(hodnota)}</div>
          <div className="sk-ukol__text">{tr("Hodnota skladu")}</div>
        </div>
      </button>
    </div>
  );
}
