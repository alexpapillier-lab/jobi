import { useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Button, Field, Select } from "../../components/ui";
import { PoleCisla } from "../Zasilky/spolecne";
import { InventoryDialog } from "./InventoryDialog";
import { najdiPodleKodu, odpovidaDotazu, vypadaJakoEan } from "../../lib/skladDily";
import { pohybSkladu, POZNAMKA_SKENEM, type NovyStav } from "../../lib/skladPohyby";
import type { DilSkladu } from "./SeznamDilu";
import { tr, trN } from "../../i18n/preklad";
import { ksText } from "../../i18n/format";
import { Tr } from "../../i18n/Tr";

type Radek = { dil: DilSkladu; ks: number };

/**
 * Příjem zboží skenem: každé pípnutí čtečky přidá kus. Čtečka píše jako
 * klávesnice a končí Enterem (stejně jako v Zásilkách). Bez čtečky jde
 * napsat kus názvu. Neznámý EAN nabídne založit díl. Všechno se přijme
 * jednou transakcí (`sklad_pohyb`) a zapíše do historie pohybů.
 */
export function PrijemSkenem({
  open,
  onZavrit,
  dily,
  hledani,
  sklady,
  vychoziSkladId,
  predZapisem,
  onHotovo,
  onNovyDil,
  zajistiSklad,
}: {
  open: boolean;
  onZavrit: () => void;
  dily: DilSkladu[];
  /** Text pro hledání po dílech (název, kódy, modely). */
  hledani: Map<string, string>;
  sklady: { id: string; name: string }[];
  vychoziSkladId: string;
  predZapisem: () => Promise<void>;
  onHotovo: (stavy: NovyStav[], hlaska: string) => void;
  /** Založení dílu s naskenovaným EAN; bez práva upravovat sklad chybí. */
  onNovyDil?: (ean: string) => void;
  /** Servis bez skladu: založí výchozí a vrátí jeho id (null = nejde). */
  zajistiSklad: () => Promise<string | null>;
}) {
  /* Naskenovaný seznam nesmí zmizet omylem (Esc, klik vedle okna, Zrušit). */
  const [kusu, setKusu] = useState(0);
  const [zahodit, setZahodit] = useState(false);
  const zavrit = () => (kusu > 0 ? setZahodit(true) : onZavrit());
  const hotovo = () => { setKusu(0); setZahodit(false); onZavrit(); };
  return (
    <>
    <InventoryDialog
      open={open}
      onClose={zavrit}
      title={tr("Příjem zboží")}
      subtitle={tr("Naskenujte čárový kód nebo napište název. Každý sken přidá 1 kus.")}
      width={560}
    >
      {open && (
        <Formular
          onZavrit={zavrit}
          onPrijato={hotovo}
          onKusu={setKusu}
          dily={dily}
          hledani={hledani}
          sklady={sklady}
          vychoziSkladId={vychoziSkladId}
          predZapisem={predZapisem}
          onHotovo={onHotovo}
          onNovyDil={onNovyDil}
          zajistiSklad={zajistiSklad}
        />
      )}
    </InventoryDialog>
    <ConfirmDialog
      open={open && zahodit}
      title={tr("Zahodit naskenovaný příjem?")}
      message={trN(kusu, "Do skladu se zatím nic nezapsalo. V příjmu je {n} kus.", "Do skladu se zatím nic nezapsalo. V příjmu jsou {n} kusy.", "Do skladu se zatím nic nezapsalo. V příjmu je {n} kusů.")}
      confirmLabel={tr("Zahodit")}
      cancelLabel={tr("Pokračovat v příjmu")}
      variant="danger"
      onConfirm={hotovo}
      onCancel={() => setZahodit(false)}
    />
    </>
  );
}

function Formular({
  onZavrit,
  onPrijato,
  onKusu,
  dily,
  hledani,
  sklady,
  vychoziSkladId,
  predZapisem,
  onHotovo,
  onNovyDil,
  zajistiSklad,
}: {
  onZavrit: () => void;
  /** Přijato do skladu – zavřít bez ptaní. */
  onPrijato: () => void;
  /** Kolik kusů je v rozdělaném příjmu. */
  onKusu: (ks: number) => void;
  dily: DilSkladu[];
  hledani: Map<string, string>;
  sklady: { id: string; name: string }[];
  vychoziSkladId: string;
  predZapisem: () => Promise<void>;
  onHotovo: (stavy: NovyStav[], hlaska: string) => void;
  onNovyDil?: (ean: string) => void;
  zajistiSklad: () => Promise<string | null>;
}) {
  const [sklad, setSklad] = useState(vychoziSkladId || sklady[0]?.id || "");
  const [radky, setRadky] = useState<Radek[]>([]);
  const [posledni, setPosledni] = useState<string | null>(null);
  const [navrhy, setNavrhy] = useState<DilSkladu[]>([]);
  const [neznamy, setNeznamy] = useState<string | null>(null);
  const [pracuje, setPracuje] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);

  const pridat = (dil: DilSkladu, o = 1) => {
    setRadky((rs) => {
      const i = rs.findIndex((r) => r.dil.id === dil.id);
      if (i < 0) return o > 0 ? [{ dil, ks: o }, ...rs] : rs;
      const nove = [...rs];
      const ks = nove[i].ks + o;
      if (ks <= 0) nove.splice(i, 1);
      else nove[i] = { ...nove[i], ks };
      return nove;
    });
    setPosledni(dil.id);
    setNavrhy([]);
    setNeznamy(null);
  };

  const onKod = async (kod: string): Promise<{ ok: boolean; text: string }> => {
    const presne = najdiPodleKodu(kod, dily);
    const shody = presne ? [presne] : dily.filter((p) => odpovidaDotazu(hledani.get(p.id) ?? "", kod)).slice(0, 8);
    if (shody.length === 1) {
      const dil = shody[0];
      const uz = radky.find((r) => r.dil.id === dil.id)?.ks ?? 0;
      pridat(dil);
      return { ok: true, text: tr("+1 {name} (v příjmu {ks})", { name: dil.name, ks: ksText(uz + 1) }) };
    }
    if (shody.length > 1) {
      setNavrhy(shody);
      setNeznamy(null);
      return { ok: false, text: tr("Víc dílů odpovídá – vyberte níže.") };
    }
    setNavrhy([]);
    setNeznamy(vypadaJakoEan(kod) ? kod.replace(/\s+/g, "") : null);
    return { ok: false, text: tr("„{kod}“ ve skladu není.", { kod }) };
  };

  const celkem = radky.reduce((a, r) => a + r.ks, 0);
  useEffect(() => onKusu(celkem), [celkem, onKusu]);

  const prijmout = async () => {
    if (radky.length === 0 || pracuje) return;
    setPracuje(true);
    setChyba(null);
    try {
      /* Servis, který ještě nemá žádný sklad (výchozí zakládá trigger, ale
         na starších servisech chybí): sklad se založí tady, ne slepá ulička. */
      const kam = sklad || (await zajistiSklad());
      if (!kam) {
        setChyba(tr("Sklad se ještě načítá, zkuste to za chvíli."));
        return;
      }
      await predZapisem();
      const r = await pohybSkladu(kam, radky.map((x) => ({ productId: x.dil.id, qty: x.ks })), "prijem", POZNAMKA_SKENEM);
      if (!r.data) {
        setChyba(r.error);
        return;
      }
      const dilu = trN(radky.length, "{n} díl", "{n} díly", "{n} dílů");
      const nazev = sklady.find((s) => s.id === kam)?.name ?? "";
      onHotovo(r.data, sklady.length > 1 ? tr("Přijato {ks} ({dilu}) do skladu {sklad}", { ks: ksText(celkem), dilu, sklad: nazev }) : tr("Přijato {ks} ({dilu})", { ks: ksText(celkem), dilu }));
      onPrijato();
    } finally {
      setPracuje(false);
    }
  };

  if (dily.length === 0) {
    return (
      <div style={{ display: "grid", gap: 12, justifyItems: "start" }}>
        <div className="sk-rada sk-rada--info">
          {tr("Ve skladu zatím není žádný produkt. Nejdřív založte díl – pak ho tady najdete podle názvu, kódu nebo EAN a přidáte kusy.")}
        </div>
        <Button variant="ghost" onClick={onZavrit}>{tr("Zavřít")}</Button>
      </div>
    );
  }

  return (
    <div style={{ display: "grid", gap: 14 }}>
      {sklady.length > 1 && (
        <Field label={tr("Do skladu")}>
          {({ id }) => (
            <Select id={id} value={sklad} onChange={(e) => setSklad(e.target.value)}>
              {sklady.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          )}
        </Field>
      )}

      <PoleCisla popis={tr("Naskenujte EAN nebo napište název dílu")} akce={tr("Přidat")} onKod={onKod} dataTour="inventory-restock-sken" />

      {navrhy.length > 0 && (
        <div className="sk-sken-seznam" aria-label={tr("Nalezené díly")}>
          {navrhy.map((p) => (
            <button key={p.id} type="button" className="sk-sken-polozka" style={{ border: 0, borderBottom: "1px solid var(--border)", font: "inherit", textAlign: "left", cursor: "pointer", color: "var(--text)" }} onClick={() => pridat(p)}>
              <div>
                <div style={{ fontWeight: 700 }}>{p.name}</div>
                <div className="sk-tlumene">{[p.sku, p.barcode].filter(Boolean).join(" · ") || tr("bez kódu")} · {tr("skladem {ks}", { ks: ksText(p.stock) })}</div>
              </div>
              <span className="sk-stitek sk-stitek--cesta">+1</span>
            </button>
          ))}
        </div>
      )}

      {neznamy && onNovyDil && (
        <div className="sk-rada sk-rada--info" style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
          <span><Tr t="Kód <span>{neznamy}</span> zatím nemá žádný díl." span={(o) => <span className="sk-kod">{o}</span>} neznamy={neznamy} /></span>
          <Button size="sm" variant="soft" onClick={() => onNovyDil(neznamy)}>{tr("Založit díl s tímto EAN")}</Button>
        </div>
      )}

      {radky.length > 0 ? (
        <div className="sk-sken-seznam" aria-label={tr("Díly v příjmu")}>
          {radky.map((r) => (
            <div key={r.dil.id} className={`sk-sken-polozka${posledni === r.dil.id ? " sk-sken-polozka--nova" : ""}`}>
              <div>
                <div style={{ fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.dil.name}</div>
                <div className="sk-tlumene">{tr("skladem {ks} → {po}", { ks: r.dil.stockByWarehouse[sklad] ?? 0, po: ksText((r.dil.stockByWarehouse[sklad] ?? 0) + r.ks) })}</div>
              </div>
              <div className="sk-krokovac">
                <button type="button" aria-label={tr("O kus méně: {name}", { name: r.dil.name })} onClick={() => pridat(r.dil, -1)}>−</button>
                <strong>{r.ks}</strong>
                <button type="button" aria-label={tr("O kus více: {name}", { name: r.dil.name })} onClick={() => pridat(r.dil, 1)}>+</button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="sk-tlumene" style={{ textAlign: "center", padding: "12px 0" }}>{tr("Zatím nic naskenováno.")}</div>
      )}

      {chyba && <div className="sk-rada" role="alert" style={{ background: "var(--danger-soft)", color: "var(--danger-text)" }}>{chyba}</div>}

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
        <Button variant="ghost" onClick={onZavrit}>{tr("Zrušit")}</Button>
        <Button variant="primary" disabled={radky.length === 0 || pracuje} onClick={() => void prijmout()}>
          {pracuje ? tr("Přijímám…") : tr("Přijmout {ks}", { ks: ksText(celkem) })}
        </Button>
      </div>
    </div>
  );
}
