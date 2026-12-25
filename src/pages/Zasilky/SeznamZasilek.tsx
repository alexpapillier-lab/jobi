import { Input, Segmented } from "../../components/ui";
import { cisloZasilky, nepreveztePolozky, type Zasilka } from "../../lib/zasilky";
import { chybiPriPrevzeti, nazevDopravce, prubehPrevzeti, smerZasilky, type FiltrSmeru, type FiltrStavu, type SkupinaZasilek } from "../../lib/zasilkyPrehled";
import { stavDpdText, type ObjednavkaDpd } from "../../lib/prepravaDpd";
import { jeZiva, stavPplText, type ZasilkaPpl } from "../../lib/prepravaPpl";
import { datumZasilky, pocetZakazek, StitekStavu } from "./spolecne";
import { tr } from "../../i18n/preklad";

/**
 * Levý panel: hledání, stav, směr a trasa nahoře, pod tím zásilky ve
 * skupinách (k převzetí u nás, odesláno od nás, koncepty…).
 */
export function SeznamZasilek({
  skupiny,
  pocty,
  stav,
  onStav,
  smer,
  onSmer,
  trasa,
  onTrasa,
  trasy,
  dotaz,
  onDotaz,
  mojePobocka,
  otevrenaId,
  onOtevrit,
  nacitam,
  nazevPobocky,
  objednavkyDpd,
  zasilkyPpl,
  prazdne,
}: {
  skupiny: SkupinaZasilek[];
  pocty: Record<FiltrStavu, number>;
  stav: FiltrStavu;
  onStav: (v: FiltrStavu) => void;
  smer: FiltrSmeru;
  onSmer: (v: FiltrSmeru) => void;
  trasa: string;
  onTrasa: (v: string) => void;
  trasy: string[];
  dotaz: string;
  onDotaz: (v: string) => void;
  mojePobocka: string | null;
  otevrenaId: string | null;
  onOtevrit: (id: string) => void;
  nacitam: boolean;
  nazevPobocky: (id: string) => string;
  objednavkyDpd: Map<string, ObjednavkaDpd>;
  zasilkyPpl: Map<string, ZasilkaPpl>;
  prazdne: React.ReactNode;
}) {
  const nazevTrasy = (t: string) => { const [a, b] = t.split(">"); return `${nazevPobocky(a)} → ${nazevPobocky(b)}`; };
  const prvniId = skupiny[0]?.zasilky[0]?.id;
  return (
    <div className="zs-panel">
      <div className="zs-panel__hlava">
        <Input data-tour="zasilky-hledat-zasilku" type="search" value={dotaz} onChange={(e) => onDotaz(e.target.value)} placeholder={tr("Číslo zásilky, zakázky, zákazník, sledovací číslo…")} aria-label={tr("Hledat zásilku")} />
        <Segmented<FiltrStavu>
          size="sm"
          ariaLabel={tr("Stav zásilek")}
          dataTour="zasilky-zalozky"
          value={stav}
          onChange={onStav}
          options={[
            { value: "aktivni", label: tr("Aktivní {pocet}", { pocet: pocty.aktivni }) },
            { value: "draft", label: tr("Koncepty {pocet}", { pocet: pocty.draft }), dataTour: "zasilky-zalozka-koncepty" },
            { value: "sent", label: tr("Na cestě {pocet}", { pocet: pocty.sent }), dataTour: "zasilky-zalozka-na-ceste" },
            { value: "received", label: tr("Převzaté {pocet}", { pocet: pocty.received }), dataTour: "zasilky-zalozka-prevzate" },
            // Stornované jen když nějaké jsou – běžně se nestornuje.
            ...(pocty.cancelled > 0 || stav === "cancelled" ? [{ value: "cancelled" as FiltrStavu, label: tr("Storno {pocet}", { pocet: pocty.cancelled }) }] : []),
          ]}
        />
        {(mojePobocka || trasy.length > 1) && (
          <div className="zs-filtry">
            {mojePobocka && (
              <Segmented<FiltrSmeru>
                size="sm"
                ariaLabel={tr("Směr")}
                value={smer}
                onChange={onSmer}
                options={[
                  { value: "vse", label: tr("Vše") },
                  { value: "k_nam", label: tr("K nám") },
                  { value: "od_nas", label: tr("Od nás") },
                ]}
              />
            )}
            {trasy.length > 1 && (
              <select className="ui-input" aria-label={tr("Trasa")} value={trasa} onChange={(e) => onTrasa(e.target.value)} style={{ width: "auto", fontSize: 12, padding: "4px 8px" }}>
                <option value="">{tr("Všechny trasy")}</option>
                {trasy.map((t) => <option key={t} value={t}>{nazevTrasy(t)}</option>)}
              </select>
            )}
          </div>
        )}
      </div>

      {nacitam ? (
        <div className="zs-prazdne">{tr("Načítám…")}</div>
      ) : skupiny.length === 0 ? (
        prazdne
      ) : (
        <div data-tour="zasilky-seznam">
          {skupiny.map((g) => (
            <div key={g.klic} role="group" aria-label={g.nazev}>
              {skupiny.length > 1 && <div className="zs-skupina">{g.nazev} ({g.zasilky.length})</div>}
              {g.zasilky.map((z) => {
                // Průvodce otevře první zásilku v seznamu, když uživatel žádnou nevybral.
                return <RadekZasilky key={z.id} z={z} dataTour={z.id === prvniId ? "zasilky-prvni" : undefined} aktivni={z.id === otevrenaId} onOtevrit={onOtevrit} mojePobocka={mojePobocka} nazevPobocky={nazevPobocky} dpd={objednavkyDpd.get(z.id) ?? null} ppl={zasilkyPpl.get(z.id) ?? null} />;
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function RadekZasilky({ z, dataTour, aktivni, onOtevrit, mojePobocka, nazevPobocky, dpd, ppl }: {
  z: Zasilka;
  dataTour: string | undefined;
  aktivni: boolean;
  onOtevrit: (id: string) => void;
  mojePobocka: string | null;
  nazevPobocky: (id: string) => string;
  dpd: ObjednavkaDpd | null;
  ppl: ZasilkaPpl | null;
}) {
  const smer = smerZasilky(z, mojePobocka);
  const { prevzato, celkem } = prubehPrevzeti(z);
  const chybi = nepreveztePolozky(z).length;
  const dopravce = dpd && dpd.status !== "cancelled" ? `DPD ${stavDpdText(dpd)}`
    : ppl && jeZiva(ppl) ? `PPL ${stavPplText(ppl)}`
    : [nazevDopravce(z.carrier), z.trackingNumber].filter(Boolean).join(" · ");
  const kdy = z.status === "draft" ? tr("založeno {kdy}", { kdy: datumZasilky(z.createdAt) }) : z.status === "sent" ? tr("odesláno {kdy}", { kdy: datumZasilky(z.sentAt) }) : z.status === "cancelled" ? tr("stornováno {kdy}", { kdy: datumZasilky(z.cancelledAt) }) : tr("převzato {kdy}", { kdy: datumZasilky(z.receivedAt) });
  return (
    <button type="button" className="zs-radek" data-tour={dataTour} aria-current={aktivni} onClick={() => onOtevrit(z.id)}>
      <span className="zs-radek__horni">
        <span className="zs-radek__trasa">
          <span className="zs-radek__cislo">{cisloZasilky(z)}</span>
          {nazevPobocky(z.fromBranchId)} → {nazevPobocky(z.toBranchId)}
        </span>
        {z.status === "sent" && chybiPriPrevzeti(z) ? (
          <span className="zs-stitek zs-stitek--chybi">{tr("chybí {pocet}", { pocet: chybi })}</span>
        ) : z.status === "sent" && smer === "k_nam" ? (
          <span className="zs-stitek zs-stitek--knam">{tr("k nám")}</span>
        ) : z.status === "sent" && smer === "od_nas" ? (
          <span className="zs-stitek zs-stitek--koncept">{tr("od nás")}</span>
        ) : (
          <StitekStavu z={z} />
        )}
      </span>
      <span className="zs-radek__meta">
        {pocetZakazek(celkem)} · {kdy}{dopravce ? ` · ${dopravce}` : ""}
      </span>
      {z.status === "sent" && celkem > 0 && (
        <span className="zs-prubeh">
          <span className="zs-prubeh__pruh"><i style={{ width: `${Math.round((prevzato / celkem) * 100)}%` }} /></span>
          {tr("{prevzato} / {celkem} převzato", { prevzato, celkem })}
        </span>
      )}
    </button>
  );
}
