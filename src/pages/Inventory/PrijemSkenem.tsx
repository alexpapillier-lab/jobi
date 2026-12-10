import { useState } from "react";
import { Button, Field, Select } from "../../components/ui";
import { PoleCisla } from "../Zasilky/spolecne";
import { InventoryDialog } from "./InventoryDialog";
import { najdiPodleKodu, odpovidaDotazu, vypadaJakoEan } from "../../lib/skladDily";
import { pohybSkladu, type NovyStav } from "../../lib/skladPohyby";
import type { DilSkladu } from "./SeznamDilu";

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
  return (
    <InventoryDialog
      open={open}
      onClose={onZavrit}
      title="Příjem zboží"
      subtitle="Naskenujte čárový kód nebo napište název. Každý sken přidá 1 kus."
      width={560}
    >
      {open && (
        <Formular
          onZavrit={onZavrit}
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
  );
}

function Formular({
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
  onZavrit: () => void;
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
      return { ok: true, text: `+1 ${dil.name} (v příjmu ${uz + 1} ks)` };
    }
    if (shody.length > 1) {
      setNavrhy(shody);
      setNeznamy(null);
      return { ok: false, text: "Víc dílů odpovídá – vyberte níže." };
    }
    setNavrhy([]);
    setNeznamy(vypadaJakoEan(kod) ? kod.replace(/\s+/g, "") : null);
    return { ok: false, text: `„${kod}“ ve skladu není.` };
  };

  const celkem = radky.reduce((a, r) => a + r.ks, 0);

  const prijmout = async () => {
    if (radky.length === 0 || pracuje) return;
    setPracuje(true);
    setChyba(null);
    try {
      /* Servis, který ještě nemá žádný sklad (výchozí zakládá trigger, ale
         na starších servisech chybí): sklad se založí tady, ne slepá ulička. */
      const kam = sklad || (await zajistiSklad());
      if (!kam) {
        setChyba("Sklad se ještě načítá, zkuste to za chvíli.");
        return;
      }
      await predZapisem();
      const r = await pohybSkladu(kam, radky.map((x) => ({ productId: x.dil.id, qty: x.ks })), "prijem", "Příjem skenem");
      if (!r.data) {
        setChyba(r.error);
        return;
      }
      const doSkladu = sklady.length > 1 ? ` do skladu ${sklady.find((s) => s.id === kam)?.name ?? ""}` : "";
      onHotovo(r.data, `Přijato ${celkem} ks (${radky.length} ${radky.length === 1 ? "díl" : radky.length < 5 ? "díly" : "dílů"})${doSkladu}`);
      onZavrit();
    } finally {
      setPracuje(false);
    }
  };

  if (dily.length === 0) {
    return (
      <div style={{ display: "grid", gap: 12, justifyItems: "start" }}>
        <div className="sk-rada sk-rada--info">
          Ve skladu zatím není žádný produkt. Nejdřív založte díl – pak ho tady najdete podle názvu, kódu nebo EAN a přidáte kusy.
        </div>
        <Button variant="ghost" onClick={onZavrit}>Zavřít</Button>
      </div>
    );
  }

  return (
    <div style={{ display: "grid", gap: 14 }}>
      {sklady.length > 1 && (
        <Field label="Do skladu">
          {({ id }) => (
            <Select id={id} value={sklad} onChange={(e) => setSklad(e.target.value)}>
              {sklady.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          )}
        </Field>
      )}

      <PoleCisla popis="Naskenujte EAN nebo napište název dílu" akce="Přidat" onKod={onKod} dataTour="inventory-restock-sken" />

      {navrhy.length > 0 && (
        <div className="sk-sken-seznam" aria-label="Nalezené díly">
          {navrhy.map((p) => (
            <button key={p.id} type="button" className="sk-sken-polozka" style={{ border: 0, borderBottom: "1px solid var(--border)", font: "inherit", textAlign: "left", cursor: "pointer", color: "var(--text)" }} onClick={() => pridat(p)}>
              <div>
                <div style={{ fontWeight: 700 }}>{p.name}</div>
                <div className="sk-tlumene">{[p.sku, p.barcode].filter(Boolean).join(" · ") || "bez kódu"} · skladem {p.stock} ks</div>
              </div>
              <span className="sk-stitek sk-stitek--cesta">+1</span>
            </button>
          ))}
        </div>
      )}

      {neznamy && onNovyDil && (
        <div className="sk-rada sk-rada--info" style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
          <span>Kód <span className="sk-kod">{neznamy}</span> zatím nemá žádný díl.</span>
          <Button size="sm" variant="soft" onClick={() => onNovyDil(neznamy)}>Založit díl s tímto EAN</Button>
        </div>
      )}

      {radky.length > 0 ? (
        <div className="sk-sken-seznam" aria-label="Díly v příjmu">
          {radky.map((r) => (
            <div key={r.dil.id} className={`sk-sken-polozka${posledni === r.dil.id ? " sk-sken-polozka--nova" : ""}`}>
              <div>
                <div style={{ fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.dil.name}</div>
                <div className="sk-tlumene">skladem {r.dil.stockByWarehouse[sklad] ?? 0} → {(r.dil.stockByWarehouse[sklad] ?? 0) + r.ks} ks</div>
              </div>
              <div className="sk-krokovac">
                <button type="button" aria-label={`O kus méně: ${r.dil.name}`} onClick={() => pridat(r.dil, -1)}>−</button>
                <strong>{r.ks}</strong>
                <button type="button" aria-label={`O kus více: ${r.dil.name}`} onClick={() => pridat(r.dil, 1)}>+</button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="sk-tlumene" style={{ textAlign: "center", padding: "12px 0" }}>Zatím nic naskenováno.</div>
      )}

      {chyba && <div className="sk-rada" role="alert" style={{ background: "var(--danger-soft)", color: "var(--danger-text)" }}>{chyba}</div>}

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
        <Button variant="ghost" onClick={onZavrit}>Zrušit</Button>
        <Button variant="primary" disabled={radky.length === 0 || pracuje} onClick={() => void prijmout()}>
          {pracuje ? "Přijímám…" : `Přijmout ${celkem} ks`}
        </Button>
      </div>
    </div>
  );
}
