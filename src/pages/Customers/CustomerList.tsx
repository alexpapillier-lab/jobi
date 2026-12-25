import { formatPhone } from "../../components/tickets/types";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui";
import {
  barvaAvataru, FILTRY, inicialy, pocetZakazek, pocetZakazniku, RAZENI, relativneDatum,
  type FiltrZakazniku, type RazeniZakazniku, type SouhrnZakazek,
} from "./zakaznici";
import { seraditStitky, type Stitek } from "./slouceni";
import { StitekPill } from "./StitkyZakaznika";
import { tr, trD } from "../../i18n/preklad";
import { cisloText } from "../../i18n/format";
import { Tr } from "../../i18n/Tr";

export type CustomerRecord = {
  id: string;
  name: string;
  phone?: string;
  email?: string;
  addressStreet?: string;
  addressCity?: string;
  addressZip?: string;
  company?: string;
  ico?: string;
  dic?: string;
  info?: string;
  ticketIds: string[];
  createdAt: string;
  updatedAt: string;
  version?: number;
};

/** Řádek seznamu: zákazník + proč ho hledání našlo (když to není vidět). */
export type RadekSeznamu = { zakaznik: CustomerRecord; duvod: string | null };

/** Kolik řádků se vykreslí najednou. 3 000 tlačítek v DOM zpomalovalo hlavně starší telefony. */
const DAVKA = 100;

type CustomerListProps = {
  radky: RadekSeznamu[];
  selectedCustomerId: string | null;
  onSelect: (customerId: string) => void;
  loading: boolean;
  error: string | null;
  onRetry?: () => void;
  /**
   * Kolik zákazníků servis má celkem, tedy před hledáním a filtrem. Prázdný
   * adresář („zatím žádní zákazníci“) je něco jiného než prázdný výsledek.
   */
  celkem: number;
  dotaz: string;
  onDotaz: (q: string) => void;
  filtr: FiltrZakazniku;
  onFiltr: (f: FiltrZakazniku) => void;
  poctyFiltru: Record<FiltrZakazniku, number>;
  razeni: RazeniZakazniku;
  onRazeni: (r: RazeniZakazniku) => void;
  souhrn: (id: string) => SouhrnZakazek;
  duplicity: ReadonlyMap<string, string[]>;
  /** Štítky servisu a štítky jednotlivého zákazníka. */
  stitky: readonly Stitek[];
  stitkyZakaznika: (id: string) => Stitek[];
  /** Filtr podle štítku (id), null = všichni. */
  stitekFiltr: string | null;
  onStitekFiltr: (id: string | null) => void;
  /** Prázdný adresář: založit první zakázku (zákazník z ní vznikne sám). */
  onNovaZakazka?: () => void;
  /** Prázdný adresář: import z CSV; bez oprávnění se tlačítko neukáže. */
  onImport?: () => void;
};

export function CustomerList({
  radky, selectedCustomerId, onSelect, loading, error, onRetry, celkem, dotaz, onDotaz,
  filtr, onFiltr, poctyFiltru, razeni, onRazeni, souhrn, duplicity, stitky, stitkyZakaznika, stitekFiltr, onStitekFiltr,
  onNovaZakazka, onImport,
}: CustomerListProps) {
  const [videt, setVidet] = useState(DAVKA);
  const konecRef = useRef<HTMLDivElement | null>(null);

  // Nové hledání nebo filtr = zase od začátku, jinak by se po hledání vykreslily tisíce řádků naráz.
  useEffect(() => setVidet(DAVKA), [dotaz, filtr, razeni, stitekFiltr]);

  useEffect(() => {
    const el = konecRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((z) => {
      if (z.some((x) => x.isIntersecting)) setVidet((v) => v + DAVKA);
    }, { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [radky.length, videt]);

  const zobrazene = radky.slice(0, videt);
  const filtrNazev = FILTRY.find((f) => f.id === filtr)?.nazev;
  const stitekNazev = stitky.find((s) => s.id === stitekFiltr)?.name ?? null;
  const filtruje = filtr !== "vse" || !!stitekFiltr;

  return (
    <div className="zk-panel zk-panel--seznam">
      <div className="zk-seznam-hlava">
        <label className="zk-hledani">
          <span className="zk-hledani__ikona" aria-hidden>⌕</span>
          <input
            data-tour="customers-search"
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            placeholder={tr("Jméno, telefon, IČO, zařízení…")}
            aria-label={tr("Hledat zákazníky")}
            value={dotaz}
            onChange={(e) => onDotaz(e.target.value)}
          />
          {dotaz && (
            <button type="button" className="zk-hledani__smazat" aria-label={tr("Vymazat hledání")} onClick={() => onDotaz("")}>×</button>
          )}
        </label>
        <div className="zk-cipy" role="group" aria-label={tr("Filtr zákazníků")}>
          {FILTRY.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`zk-cip${f.id === "duplicity" ? " zk-cip--pozor" : ""}`}
              aria-pressed={filtr === f.id}
              data-filtr={f.id}
              onClick={() => onFiltr(filtr === f.id && f.id !== "vse" ? "vse" : f.id)}
            >
              <span className="zk-cip__cele">{trD(f.nazev)}</span>
              <span className="zk-cip__kratce">{trD(f.kratce)}</span>
              <span className="zk-cip__pocet">{cisloText(poctyFiltru[f.id])}</span>
            </button>
          ))}
        </div>
        <div className="zk-meta">
          <span data-pocet-zakazniku>{dotaz || filtruje ? tr("Nalezeno {pocet}", { pocet: cisloText(radky.length) }) : pocetZakazniku(celkem)}</span>
          {stitky.length > 0 && (
            <select
              className="zk-razeni zk-filtr-stitek"
              aria-label={tr("Filtr podle štítku")}
              data-filtr-stitku
              value={stitekFiltr ?? ""}
              onChange={(e) => onStitekFiltr(e.target.value || null)}
            >
              <option value="">{tr("Všechny štítky")}</option>
              {seraditStitky(stitky).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
            {tr("Řadit:")}
            <select className="zk-razeni" aria-label={tr("Řazení zákazníků")} value={razeni} onChange={(e) => onRazeni(e.target.value as RazeniZakazniku)}>
              {RAZENI.map((r) => <option key={r.id} value={r.id}>{trD(r.nazev)}</option>)}
            </select>
          </label>
        </div>
      </div>

      {loading && radky.length === 0 && <div className="zk-prazdne">{tr("Načítání zákazníků…")}</div>}
      {error && (
        <div className="zk-chyba" role="alert">
          {tr("Zákazníky se nepodařilo načíst: {error}", { error })}
          {onRetry && <div style={{ marginTop: 8 }}><Button size="sm" onClick={onRetry}>{tr("Zkusit znovu")}</Button></div>}
        </div>
      )}

      {!error && !(loading && radky.length === 0) && (
        <div data-tour="customers-seznam" role="list" aria-label={tr("Zákazníci")}>
          {zobrazene.map(({ zakaznik: c, duvod }, i) => {
            const s = souhrn(c.id);
            const firma = c.company?.trim();
            const tagy = stitky.length > 0 ? stitkyZakaznika(c.id) : [];
            const radka = duvod ?? [c.phone ? formatPhone(c.phone) : null, !firma ? c.email : c.ico ? tr("IČO {ico}", { ico: c.ico }) : null, c.addressCity].filter(Boolean).join(" · ");
            return (
              <button
                key={c.id}
                type="button"
                role="listitem"
                className="zk-radek"
                data-tour={i === 0 ? "customers-prvni" : undefined}
                data-zakaznik-id={c.id}
                aria-current={c.id === selectedCustomerId ? "true" : undefined}
                onClick={() => onSelect(c.id)}
              >
                <span className="zk-avatar" data-barva={barvaAvataru(c.id)} aria-hidden>{inicialy(c.name || "?")}</span>
                <span style={{ minWidth: 0 }}>
                  <span className="zk-jmeno" style={{ display: "block" }}>
                    {c.name || tr("Bez jména")}
                    {firma && <small> · {firma}</small>}
                    {tagy.length > 0 && (
                      <span className="zk-radek-tagy">
                        {tagy.slice(0, 2).map((t) => <StitekPill key={t.id} stitek={t} maly />)}
                        {tagy.length > 2 && <small>+{tagy.length - 2}</small>}
                      </span>
                    )}
                  </span>
                  <span className="zk-radka" style={{ display: "block" }}>
                    {duvod ? <mark>{duvod}</mark> : radka || " "}
                  </span>
                </span>
                <span className="zk-vpravo">
                  {s.otevrene > 0 ? (
                    <span className="zk-stitek zk-stitek--otevrena">{s.otevrene === 1 ? tr("otevřená") : tr("{pocet} otevřené", { pocet: s.otevrene })}</span>
                  ) : duplicity.has(c.id) ? (
                    <span className="zk-stitek zk-stitek--pozor">{tr("duplicita?")}</span>
                  ) : !c.phone ? (
                    <span className="zk-stitek zk-stitek--pozor">{tr("bez telefonu")}</span>
                  ) : (
                    <b>{pocetZakazek(s.pocet)}</b>
                  )}
                  <span>{relativneDatum(s.posledni ?? c.createdAt)}</span>
                </span>
              </button>
            );
          })}

          {radky.length > videt && (
            <div ref={konecRef} className="zk-dalsi">
              <Button size="sm" variant="ghost" onClick={() => setVidet((v) => v + DAVKA * 5)}>
                {tr("Zobrazit další ({pocet})", { pocet: cisloText(radky.length - videt) })}
              </Button>
            </div>
          )}

          {radky.length === 0 && (
            celkem === 0 ? (
              <div className="zk-prazdne">
                <Tr t="<b>Zatím žádní zákazníci</b>Zákazník se do adresáře přidá sám, jakmile na něj založíte zakázku – jméno a telefon stačí zadat jednou. Hotový seznam odjinud nahrajete z Excelu nebo CSV." b={(o) => <b>{o}</b>} />
                {(onNovaZakazka || onImport) && (
                  <div className="zk-akce">
                    {onNovaZakazka && <Button variant="primary" size="sm" onClick={onNovaZakazka}>{tr("Založit zakázku")}</Button>}
                    {onImport && <Button size="sm" onClick={onImport}>{tr("Import ze souboru")}</Button>}
                  </div>
                )}
              </div>
            ) : (
              <div className="zk-prazdne" data-prazdny-vysledek>
                <b>{tr("Nic nenalezeno")}</b>
                {(() => {
                  const filtrem = filtr !== "vse" && filtrNazev ? trD(filtrNazev) : null;
                  if (!filtrem && !stitekNazev) return tr("Zkuste jiné jméno, telefon, IČO nebo zařízení.");
                  // Celé věty: každý jazyk skládá filtr a štítek jinak.
                  const h = { dotaz: dotaz.trim(), filtr: filtrem ?? "", stitek: stitekNazev ?? "" };
                  if (dotaz) {
                    if (filtrem && stitekNazev) return tr("Hledáte „{dotaz}“ jen ve filtru „{filtr}“ a se štítkem „{stitek}“.", h);
                    return filtrem ? tr("Hledáte „{dotaz}“ jen ve filtru „{filtr}“.", h) : tr("Hledáte „{dotaz}“ jen se štítkem „{stitek}“.", h);
                  }
                  if (filtrem && stitekNazev) return tr("Ve filtru „{filtr}“ a se štítkem „{stitek}“ teď nikdo není.", h);
                  return filtrem ? tr("Ve filtru „{filtr}“ teď nikdo není.", h) : tr("Se štítkem „{stitek}“ teď nikdo není.", h);
                })()}
                <div className="zk-akce">
                  {filtr !== "vse" && <Button size="sm" onClick={() => onFiltr("vse")}>{tr("Zrušit filtr")}</Button>}
                  {stitekFiltr && <Button size="sm" onClick={() => onStitekFiltr(null)}>{tr("Všechny štítky")}</Button>}
                  {dotaz && <Button size="sm" onClick={() => onDotaz("")}>{tr("Vymazat hledání")}</Button>}
                </div>
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}
