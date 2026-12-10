import { BoxIcon, CoinsIcon, OutboxIcon, WarningIcon } from "../../components/icons";

/** Filtr seznamu dílů. Úkoly nahoře i čipy nad seznamem nastavují tentýž. */
export type FiltrZasoby = "all" | "inStock" | "dochazi" | "outOfStock" | "chybi" | "cesta" | "noModels";

const formatKc = new Intl.NumberFormat("cs-CZ", { style: "currency", currency: "CZK", maximumFractionDigits: 0 });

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
        title="Díly, kterých je skladem méně než jejich minimální zásoba (výchozí 5 ks), včetně vyprodaných"
      >
        <span className="sk-ukol__ikona"><WarningIcon size={18} /></span>
        <div>
          <div className="sk-ukol__cislo">{dochazi}</div>
          <div className="sk-ukol__text">Dochází{vyprodano > 0 ? ` · ${vyprodano} vyprodáno` : ""}</div>
        </div>
      </button>
      <button
        type="button"
        className="sk-ukol sk-ukol--res"
        aria-pressed={filtr === "chybi"}
        onClick={() => prepni("chybi")}
        title="Díly rezervované pro zakázky, kterých není skladem dost"
      >
        <span className="sk-ukol__ikona"><BoxIcon size={18} /></span>
        <div>
          <div className="sk-ukol__cislo">{chybiNaZakazky}</div>
          <div className="sk-ukol__text">Chybí na zakázky</div>
        </div>
      </button>
      <button
        type="button"
        className="sk-ukol sk-ukol--cesta"
        aria-pressed={filtr === "cesta"}
        onClick={() => prepni("cesta")}
        title="Díly v objednávkách, které ještě nedorazily"
      >
        <span className="sk-ukol__ikona"><OutboxIcon size={18} /></span>
        <div>
          <div className="sk-ukol__cislo">{naCesteDilu}</div>
          <div className="sk-ukol__text">Na cestě{naCesteKusu > 0 ? ` · ${naCesteKusu} ks` : ""}</div>
        </div>
      </button>
      <button
        type="button"
        className="sk-ukol"
        disabled
        title={
          bezNakupniCeny > 0
            ? `Součet kusů × nákupní cena. U ${bezNakupniCeny} dílů nákupní cena chybí, počítá se prodejní.`
            : "Součet kusů × nákupní cena za zobrazené sklady."
        }
      >
        <span className="sk-ukol__ikona"><CoinsIcon size={18} /></span>
        <div>
          <div className="sk-ukol__cislo">{formatKc.format(hodnota)}</div>
          <div className="sk-ukol__text">Hodnota skladu</div>
        </div>
      </button>
    </div>
  );
}
