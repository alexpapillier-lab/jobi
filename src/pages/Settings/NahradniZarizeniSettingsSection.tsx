import { useCallback, useEffect, useRef, useState } from "react";
import { Card, Button, SettingRow, SettingRows } from "../../components/ui";
import { nactiServiceConfig, mergeServiceConfig, subscribeServiceConfig } from "../../lib/serviceSettingsSync";
import { useConfigNacteno } from "./useConfigNacteno";
import { KLIC_VRATIT_PRI_VYDANI, normalizujNahradni, pridejDoHistorie, vratitPriVydani, type NahradniZarizeni } from "../../lib/zapujcka";
import { useAuth } from "../../auth/AuthProvider";
import { useClenoveServisu } from "../../hooks/useClenoveServisu";
import { showToast } from "../../components/Toast";
import { supabase } from "../../lib/supabaseClient";
import { NahradniZarizeniDetail } from "./NahradniZarizeniDetail";
import { useBranches } from "../../context/BranchContext";
import { tr } from "../../i18n/preklad";

/**
 * Nastavení → Doplňkové služby → Náhradní zařízení: stálý seznam toho, co servis
 * půjčuje. V zakázce se pak zařízení jen vybere a vidí se, které je právě
 * u zákazníka. Ukládá se do service_settings.config.nahradniZarizeni.
 *
 * Servis s více pobočkami má u každého zařízení pobočku, kde fyzicky je:
 * v zakázce se pak napřed nabídnou zařízení z její pobočky. Bez pobočky
 * je zařízení společné.
 *
 * Seznam ukazuje jen název, sériové číslo, pobočku a stav (Půjčeno /
 * Volné). Klik na zařízení otevře detail (NahradniZarizeniDetail): úpravy,
 * aktuální stav s odkazem na zakázku, historie zápůjček (kdo půjčil, kdo
 * převzal zpět) a historie zařízení (přidání, přesuny).
 *
 * Přepínač „Při vydání zakázky označit náhradní zařízení jako vrácené“
 * (config.nahradni_vratit_pri_vydani, výchozí vypnuto) vyhodnocuje databáze
 * při změně stavu – trigger trg_tickets_zapujcka_vraceni.
 */
export function NahradniZarizeniSettingsSection({ activeServiceId }: { activeServiceId: string | null }) {
  const [seznam, setSeznam] = useState<NahradniZarizeni[]>([]);
  const [novy, setNovy] = useState<NahradniZarizeni>({ id: "", nazev: "" });
  const { isMulti: pobocky, branches } = useBranches();
  const { nacteno, oznacNacteno } = useConfigNacteno(activeServiceId);
  const [chybaNacteni, setChybaNacteni] = useState(false);
  const [vratitPriVydaniZap, setVratitPriVydaniZap] = useState(false);
  const { session } = useAuth();
  const mojeId = session?.user?.id ?? null;
  const { jmeno: jmenoClena } = useClenoveServisu(activeServiceId, true);
  /** Kdo a kdy – do historie zařízení (přidání, přesun mezi pobočkami). */
  const zaznam = (akce: "pridano" | "presun", branchId: string | undefined) => ({
    akce, kdy: new Date().toISOString(), kdo: mojeId ?? undefined, jmeno: jmenoClena(mojeId) ?? undefined, branchId,
  });
  const nazevPobocky = (id: string | undefined) => (id ? branches.find((b) => b.id === id)?.name ?? tr("smazaná pobočka") : tr("Společné"));
  /** Otevřený detail zařízení (id). */
  const [detailId, setDetailId] = useState<string | null>(null);
  const detail = seznam.find((z) => z.id === detailId) ?? null;
  /** id zařízení → kód zakázky, kde je právě půjčené (stav Půjčeno / Volné v seznamu). */
  const [pujcene, setPujcene] = useState<Record<string, string>>({});
  const [pujceneNacteno, setPujceneNacteno] = useState(false);
  /* Stránka Nastavení zůstává připojená i na jiných stránkách (jen skrytá),
     takže se stav musí načíst znovu pokaždé, když se sekce zase ukáže –
     mezitím mohl někdo v zakázce zařízení půjčit nebo vrátit. */
  const viditelnostRef = useRef<HTMLSpanElement | null>(null);
  const [zobrazeni, setZobrazeni] = useState(0);
  useEffect(() => {
    const el = viditelnostRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver((zaznamy) => {
      if (zaznamy.some((z) => z.isIntersecting)) setZobrazeni((n) => n + 1);
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!activeServiceId) return;
    let zruseno = false;
    nactiServiceConfig(activeServiceId).then((r) => {
      if (zruseno) return;
      if (r.stav === "chyba") {
        // Bez jistoty, co je v databázi, se nesmí ukládat – uložil by se
        // prázdný výchozí seznam přes ten skutečný.
        setChybaNacteni(true);
        return;
      }
      setChybaNacteni(false);
      setSeznam(normalizujNahradni(r.stav === "ok" ? (r.config as any)?.nahradniZarizeni : undefined));
      setVratitPriVydaniZap(vratitPriVydani(r.stav === "ok" ? (r.config as Record<string, unknown>) : undefined));
      oznacNacteno();
    });
    const unsubscribe = subscribeServiceConfig(activeServiceId, (config) => {
      setSeznam(normalizujNahradni(config.nahradniZarizeni));
      setVratitPriVydaniZap(vratitPriVydani(config as Record<string, unknown>));
    });
    return () => { zruseno = true; unsubscribe(); };
  }, [activeServiceId, oznacNacteno]);

  /* Která zařízení jsou právě u zákazníka. Filtr na serveru (jen zápůjčky
     ze seznamu, ještě nevrácené) – jednotky řádků, ne všechny zakázky.
     Obnoví se po zavření detailu a po každém zobrazení sekce. */
  useEffect(() => {
    if (!activeServiceId || !supabase || seznam.length === 0) return;
    let zruseno = false;
    void (supabase.from("tickets") as any)
      .select("id,code,loaner")
      .eq("service_id", activeServiceId)
      .is("deleted_at", null)
      .not("loaner->>katalogId", "is", null)
      .is("loaner->>vraceno", null)
      .limit(500)
      .then(({ data, error }: { data: any[] | null; error: unknown }) => {
        if (zruseno) return;
        if (error || !Array.isArray(data)) { console.error("[NahradniZarizeni] půjčená zařízení", error); return; }
        const out: Record<string, string> = {};
        for (const r of data) if (r?.loaner?.katalogId && !r.loaner.vraceno) out[r.loaner.katalogId] = r.code ?? tr("zakázka");
        setPujcene(out);
        setPujceneNacteno(true);
      });
    return () => { zruseno = true; };
  }, [activeServiceId, seznam.length, detailId, zobrazeni]);

  const ulozit = useCallback(async (next: NahradniZarizeni[]) => {
    // Dokud nevíme, co je na serveru, nesmí se ukládat – přepsalo by to seznam.
    if (!nacteno) return;
    setSeznam(next);
    if (!activeServiceId) return;
    try {
      // mergeServiceConfig chybu nevyhazuje, vrací ji – `catch` sám by ji minul.
      const r = await mergeServiceConfig(activeServiceId, { nahradniZarizeni: next });
      if (r.error) throw new Error(r.error);
    } catch (e) {
      console.error("[NahradniZarizeni] uložení selhalo", e);
      showToast(tr("Seznam se nepodařilo uložit"), "error");
    }
  }, [activeServiceId, nacteno]);

  const ulozVratitPriVydani = async (zapnuto: boolean) => {
    if (!nacteno || !activeServiceId) return;
    const predtim = vratitPriVydaniZap;
    setVratitPriVydaniZap(zapnuto);
    const r = await mergeServiceConfig(activeServiceId, { [KLIC_VRATIT_PRI_VYDANI]: zapnuto });
    if (r.error) {
      console.error("[NahradniZarizeni] uložení přepínače selhalo", r.error);
      setVratitPriVydaniZap(predtim);
      showToast(tr("Nastavení se nepodařilo uložit"), "error");
    }
  };

  const pridat = () => {
    if (!novy.nazev.trim()) return;
    const branchId = novy.branchId || undefined;
    void ulozit([...seznam, { ...novy, historie: [zaznam("pridano", branchId)], id: `n_${Date.now().toString(36)}`, nazev: novy.nazev.trim(), seriove: novy.seriove?.trim() || undefined, prislusenstvi: novy.prislusenstvi?.trim() || undefined, kauce: novy.kauce && novy.kauce > 0 ? novy.kauce : undefined, branchId }]);
    setNovy({ id: "", nazev: "", branchId: novy.branchId });
  };

  const input: React.CSSProperties = { width: "100%" };
  /* Seznam jako tabulka: stejné sloupce v každém řádku i v záhlaví, ať se
     sériová čísla, pobočky a stavy řadí pod sebe bez ohledu na délku názvu. */
  const radek: React.CSSProperties = {
    display: "grid",
    gridTemplateColumns: [
      "minmax(0, 2fr)",
      "minmax(0, 1.4fr)",
      ...(pobocky ? ["minmax(0, 1fr)"] : []),
      ...(pujceneNacteno ? ["200px"] : []),
    ].join(" "),
    columnGap: 16,
    alignItems: "center",
  };
  const bunka: React.CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
  const mrizka: React.CSSProperties = { display: "grid", gridTemplateColumns: pobocky ? "2fr 1.4fr 1.4fr 0.8fr 1.2fr auto" : "2fr 1.4fr 1.4fr 0.8fr auto", gap: 8, alignItems: "center" };
  const vyberPobocky = (hodnota: string | undefined, ariaLabel: string, onChange: (id: string | undefined) => void) => (
    <select className="ui-input ui-input--sm" value={hodnota ?? ""} aria-label={ariaLabel} onChange={(e) => onChange(e.target.value || undefined)} style={input}>
      <option value="">{tr("Společné")}</option>
      {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
    </select>
  );

  return (
    /* data-config-nacteno: než je seznam ze serveru, nesmí se ukládat.
       Testy podle toho poznají, že sekce má skutečná data, ne výchozí prázdno. */
    <Card data-config-nacteno={nacteno ? "1" : "0"}>
      <span ref={viditelnostRef} aria-hidden style={{ display: "block", height: 1 }} />
      <div style={{ marginBottom: 12 }}>
        <div style={{ fontWeight: 800, fontSize: 15 }}>{tr("Náhradní zařízení", undefined, "seznam")}</div>
        <div style={{ color: "var(--muted)", fontSize: 13, marginTop: 4 }}>
          {tr("Co půjčujete zákazníkům na dobu opravy. V zakázce se zařízení vybere ze seznamu, formulář se vyplní a u půjčeného je vidět, ve které zakázce právě je.")}
          {pobocky ? tr(" U zařízení vyberte pobočku, kde fyzicky je – v zakázce se napřed nabídnou zařízení z její pobočky. „Společné“ se nabízí všude.") : ""}
        </div>
      </div>
      {chybaNacteni && (
        <div style={{ marginBottom: 12, padding: 10, borderRadius: 8, border: "1px solid var(--danger, #dc2626)", color: "var(--danger-text, #dc2626)", fontSize: 13 }}>
          {tr("Seznam se nepodařilo načíst. Dokud se nenačte, nejde ho měnit – jinak by se uložil prázdný.")}
        </div>
      )}
      <div style={{ display: "grid", gap: 8 }}>
        {seznam.length > 0 && (
          <div aria-hidden className="nast-nahradni-zahlavi" style={{ ...radek, padding: "0 13px", fontSize: 11, fontWeight: 700, letterSpacing: 0.4, textTransform: "uppercase", color: "var(--muted)" }}>
            <span>{tr("Zařízení")}</span>
            <span>{tr("Sériové číslo")}</span>
            {pobocky && <span>{tr("Pobočka")}</span>}
            {pujceneNacteno && <span style={{ justifySelf: "end" }}>{tr("Stav")}</span>}
          </div>
        )}
        {seznam.map((z, i) => {
          const kod = pujcene[z.id];
          return (
            <button
              key={z.id}
              type="button"
              data-tour={i === 0 ? "settings-nahradni-prvni" : undefined}
              data-testid="nahradni-zarizeni"
              className="nast-nahradni-radek"
              data-nazev={z.nazev}
              onClick={() => setDetailId(z.id)}
              title={tr("Otevřít detail: stav, historie zápůjček, úpravy")}
              style={{ ...radek, width: "100%", textAlign: "left", padding: "9px 12px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--panel)", color: "var(--text)", fontFamily: "inherit", fontSize: 13, cursor: "pointer" }}
            >
              <span style={{ ...bunka, fontWeight: 700 }}>{z.nazev}</span>
              <span style={{ ...bunka, color: "var(--muted)", fontVariantNumeric: "tabular-nums" }}>{z.seriove ?? "—"}</span>
              {pobocky && <span style={{ ...bunka, color: "var(--muted)" }}>{nazevPobocky(z.branchId)}</span>}
              {pujceneNacteno && (
                <span
                  data-testid="nahradni-stav-seznam"
                  style={{ justifySelf: "end", whiteSpace: "nowrap", padding: "2px 8px", borderRadius: 999, fontSize: 11, fontWeight: 700, background: kod ? "var(--accent-soft)" : "var(--panel-2)", color: kod ? "var(--accent-citelny, var(--accent))" : "var(--muted)" }}
                >
                  {kod ? tr("Půjčeno – {kod}", { kod }) : tr("Volné")}
                </span>
              )}
            </button>
          );
        })}
        {seznam.length > 0 && <div style={{ fontSize: 12, color: "var(--muted)", padding: "4px 4px 0" }}>{tr("Nové zařízení:")}</div>}
        <div data-tour="settings-nahradni-nove" className="nast-nahradni-nove" style={mrizka}>
          <input className="ui-input ui-input--sm" type="text" value={novy.nazev} onChange={(e) => setNovy({ ...novy, nazev: e.target.value })} placeholder={tr("např. iPhone SE 2020, černý")} aria-label={tr("Nové zařízení")} style={input} onKeyDown={(e) => { if (e.key === "Enter") pridat(); }} />
          <input className="ui-input ui-input--sm" type="text" value={novy.seriove ?? ""} onChange={(e) => setNovy({ ...novy, seriove: e.target.value })} placeholder={tr("SN / IMEI")} aria-label={tr("Nové sériové číslo")} style={input} />
          <input className="ui-input ui-input--sm" type="text" value={novy.prislusenstvi ?? ""} onChange={(e) => setNovy({ ...novy, prislusenstvi: e.target.value })} placeholder={tr("nabíječka, kryt")} aria-label={tr("Nové příslušenství")} style={input} />
          <input className="ui-input ui-input--sm" type="number" min={0} step={100} value={novy.kauce ?? ""} onChange={(e) => setNovy({ ...novy, kauce: e.target.value === "" ? undefined : Number(e.target.value) })} placeholder={tr("kauce")} aria-label={tr("Nová kauce")} style={input} />
          {pobocky && vyberPobocky(novy.branchId, tr("Pobočka nového zařízení"), (id) => setNovy({ ...novy, branchId: id }))}
          <Button data-tour="settings-nahradni-pridat" size="sm" variant="soft" onClick={pridat} disabled={!novy.nazev.trim() || !nacteno}>{tr("Přidat")}</Button>
        </div>
      </div>
      <div style={{ marginTop: 12, paddingTop: 4, borderTop: "1px solid var(--border)" }}>
        <SettingRows>
          <SettingRow
            clickable
            label={tr("Při vydání zakázky označit náhradní zařízení jako vrácené")}
            description={tr("Když zakázku přepnete do koncového stavu vydání (ne storno ani vrácení bez opravy), doplní se u půjčeného zařízení datum vrácení. Platí i pro hromadnou změnu stavu, pokladnu a automatizace. Ručně zadané datum vrácení se nemění.")}
            control={<input type="checkbox" checked={vratitPriVydaniZap} disabled={!nacteno} aria-label={tr("Při vydání zakázky označit náhradní zařízení jako vrácené")} onChange={(e) => void ulozVratitPriVydani(e.target.checked)} />}
          />
        </SettingRows>
      </div>
      {detail && activeServiceId && (
        <NahradniZarizeniDetail
          key={detail.id}
          zarizeni={detail}
          serviceId={activeServiceId}
          pobocky={pobocky}
          branches={branches}
          nazevPobocky={nazevPobocky}
          jmenoClena={jmenoClena}
          upravy={nacteno}
          onUlozit={(zmena) => void ulozit(seznam.map((x) => (x.id === detail.id ? { ...x, ...zmena } : x)))}
          onPresun={(id) => void ulozit(seznam.map((x) => (x.id === detail.id ? pridejDoHistorie({ ...x, branchId: id }, zaznam("presun", id)) : x)))}
          onSmazat={() => { setDetailId(null); void ulozit(seznam.filter((x) => x.id !== detail.id)); }}
          onClose={() => setDetailId(null)}
        />
      )}
    </Card>
  );
}
