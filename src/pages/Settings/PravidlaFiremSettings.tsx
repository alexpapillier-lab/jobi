import { podminkyHledani } from "../../lib/bezDiakritiky";
import { useEffect, useMemo, useState } from "react";
import { useRegisterUnsaved } from "./hooks/useUnsavedGuard";
import { Button, Card } from "../../components/ui";
import { SectionHeading } from "../../components/SectionHeading";
import { PlusIcon, TrashIcon } from "../../components/icons";
import { showToast } from "../../components/Toast";
import { useBranches } from "../../context/BranchContext";
import { supabase } from "../../lib/supabaseClient";
import { formatCurrency } from "../../lib/invoiceMath";
import type { Firma } from "../../lib/firmy";
import {
  bezPodminek,
  dnesVPraze,
  firmyBezIco,
  nactiOdhad,
  nactiPravidla,
  nactiPrehledVychozi,
  ulozPravidla,
  KODY_ZARIZENI,
  POPIS_ZARIZENI,
  type KodZarizeni,
  type NastaveniPrirazeni,
  type OdhadPravidla,
  type PrehledVychozi,
  type Pravidlo,
} from "../../lib/firmyPravidla";
import { DRUH_PREDANI_LABELS, DRUHY_PREDANI, type DruhPredani } from "../../lib/automations";
import { FieldLabel, TextInput } from "../../lib/settingsUi";
import { datumText } from "../../i18n/format";
import { tr, trD, trN } from "../../i18n/preklad";
import { Tr } from "../../i18n/Tr";

const kc = (n: number) => formatCurrency(n, "CZK");

/** Skupiny kódů zařízení pro výběr (pořadí jako KODY_ZARIZENI). Název se nezobrazuje. */
// bez-prekladu-od: název skupiny slouží jen jako klíč
const SKUPINY_VYBERU: { nazev: string; kody: KodZarizeni[] }[] = [
  { nazev: "Apple", kody: KODY_ZARIZENI.filter((k) => k.startsWith("apple")) as KodZarizeni[] },
  { nazev: "Dyson", kody: KODY_ZARIZENI.filter((k) => k.startsWith("dyson")) as KodZarizeni[] },
  { nazev: "Ostatní", kody: ["ostatni"] },
];
// bez-prekladu-do

function novePravidlo(firmaId: string | null): Pravidlo {
  return { id: crypto.randomUUID(), poradi: 0, nazev: "", aktivni: true, pobocky: [], zakaznici: [], jenB2b: false, zarizeni: [], predani: [], firmaId };
}

function Prepinac({ zapnuto, onClick, children, title }: { zapnuto: boolean; onClick: () => void; children: React.ReactNode; title?: string }) {
  return (
    <button
      type="button"
      aria-pressed={zapnuto}
      title={title}
      onClick={onClick}
      style={{
        padding: "3px 10px", borderRadius: 999, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit",
        border: `1px solid ${zapnuto ? "var(--accent)" : "var(--border)"}`,
        background: zapnuto ? "var(--accent-soft)" : "var(--panel)",
        color: zapnuto ? "var(--accent-citelny, var(--accent))" : "var(--muted)",
      }}
    >
      {children}
    </button>
  );
}

/** Výběr konkrétních zákazníků: hledání podle jména / firmy, vybraní jako štítky. */
function VyberZakazniku({ serviceId, ids, jmena, jmenaNactena, onZmena }: { serviceId: string; ids: string[]; jmena: Record<string, string>; jmenaNactena: boolean; onZmena: (ids: string[], nova: Record<string, string>) => void }) {
  const [hledat, setHledat] = useState("");
  const [nalezeno, setNalezeno] = useState<{ id: string; jmeno: string }[]>([]);
  const [vypadek, setVypadek] = useState(false);
  useEffect(() => {
    setVypadek(false);
    const q = hledat.trim();
    if (q.length < 2 || !supabase) { setNalezeno([]); return; }
    let zruseno = false;
    const t = setTimeout(() => {
      void (supabase!.from("customers") as any)
        .select("id, name, company")
        .eq("service_id", serviceId)
        .or(podminkyHledani(["name", "company"], q).join(","))
        .limit(8)
        .then(({ data, error }: { data: { id: string; name: string | null; company: string | null }[] | null; error: unknown }) => {
          if (zruseno) return;
          setVypadek(!!error);
          setNalezeno((data ?? []).map((c) => ({ id: c.id, jmeno: [c.name, c.company].filter(Boolean).join(" · ") || tr("Bez jména") })));
        });
    }, 250);
    return () => { zruseno = true; clearTimeout(t); };
  }, [hledat, serviceId]);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 6 }}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {ids.map((id) => (
          <span key={id} className="ui-pill" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            {jmena[id] ?? (jmenaNactena ? tr("Smazaný zákazník") : tr("Jméno se nenačetlo"))}
            <button type="button" aria-label={jmena[id] ? tr("Odebrat {nazev}", { nazev: jmena[id] }) : tr("Odebrat zákazníka")} onClick={() => onZmena(ids.filter((x) => x !== id), {})}
              style={{ border: 0, background: "none", cursor: "pointer", color: "var(--muted)", padding: 0, fontSize: 14, lineHeight: 1 }}>×</button>
          </span>
        ))}
      </div>
      <div style={{ position: "relative", maxWidth: 320 }}>
        <TextInput value={hledat} onChange={(e) => setHledat(e.target.value)} placeholder={tr("Přidat zákazníka – jméno nebo firma")} aria-label={tr("Hledat zákazníka pro pravidlo")} style={{ width: "100%", padding: "6px 10px", fontSize: 13 }} />
        {vypadek && <div role="status" style={{ marginTop: 4, fontSize: 13, color: "var(--warning-text)" }}>{tr("Zákazníky se teď nepodařilo prohledat. Zkuste to za chvíli znovu.")}</div>}
        {nalezeno.length > 0 && (
          <div role="listbox" style={{ position: "absolute", zIndex: 5, top: "100%", left: 0, right: 0, background: "var(--panel)", border: "1px solid var(--border)", borderRadius: 10, boxShadow: "var(--shadow-md, 0 6px 20px rgba(0,0,0,.12))", marginTop: 4, overflow: "hidden" }}>
            {nalezeno.map((c) => (
              <button key={c.id} type="button" role="option" aria-selected={ids.includes(c.id)} disabled={ids.includes(c.id)}
                onClick={() => { onZmena([...ids, c.id], { [c.id]: c.jmeno }); setHledat(""); }}
                style={{ display: "block", width: "100%", textAlign: "left", padding: "7px 10px", border: 0, background: "none", cursor: "pointer", color: "var(--text)", fontSize: 13, fontFamily: "inherit" }}>
                {c.jmeno}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function UpozorneniBezIco({ firmy }: { firmy: Firma[] }) {
  if (firmy.length === 0) return null;
  return (
    <div role="alert" data-testid="firma-bez-ico" style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid var(--danger)", background: "var(--danger-soft, rgba(220,38,38,.08))", color: "var(--danger-text)", fontSize: "var(--text-sm)", lineHeight: 1.5 }}>
      {firmy.length === 1
        ? <Tr t="<strong>Na dokladech bude chybět IČO.</strong> {firma} nemá vyplněné IČO, a přesto na ni pravidla posílají zakázky. Zakázkový list, faktura i portál vyjdou bez IČO. Doplňte ho v úpravě firmy hned, jak ho firma dostane." strong={(o) => <strong>{o}</strong>} firma={firmy[0].nazev} />
        : <Tr t="<strong>Na dokladech bude chybět IČO.</strong> {firmy} nemají vyplněné IČO, a přesto na ně pravidla posílají zakázky. Zakázkový list, faktura i portál vyjdou bez IČO. Doplňte ho v úpravě firmy hned, jak ho firma dostane." strong={(o) => <strong>{o}</strong>} firmy={firmy.map((f) => f.nazev).join(", ")} />}
    </div>
  );
}

/**
 * Nastavení → Firmy → Pravidla přiřazení. Seřazený seznam „podmínky →
 * firma“, první shoda vyhrává; podmínky v jednom pravidle platí zároveň.
 * Rozhoduje server (migrace 20270115100000), tady se pravidla jen upravují.
 */
export function PravidlaFiremSettings({ activeServiceId, firmy, nazevHlavni }: { activeServiceId: string; firmy: Firma[]; nazevHlavni: string }) {
  const { branches, isMulti } = useBranches();
  const [stav, setStav] = useState<"nacitam" | "ok" | "chyba">("nacitam");
  const [nastaveni, setNastaveni] = useState<NastaveniPrirazeni | null>(null);
  const [pravidla, setPravidla] = useState<Pravidlo[]>([]);
  const [ulozene, setUlozene] = useState<string>("");
  const [puvodniIds, setPuvodniIds] = useState<string[]>([]);
  const [jmena, setJmena] = useState<Record<string, string>>({});
  /** Bez načtených jmen nejde říct, že zákazník je smazaný. */
  const [jmenaNactena, setJmenaNactena] = useState(false);
  const [ukladam, setUkladam] = useState(false);
  const [odhad, setOdhad] = useState<OdhadPravidla[] | null>(null);
  const [odhadNacitam, setOdhadNacitam] = useState(false);
  const [verze, setVerze] = useState(0);
  const [prehled, setPrehled] = useState<PrehledVychozi | null>(null);

  useEffect(() => {
    let zruseno = false;
    setStav("nacitam");
    void nactiPravidla(activeServiceId).then((r) => {
      if (zruseno) return;
      // Bez načtení se neukládá – uložení by přepsalo pravidla v databázi.
      if (!r.data) { setStav("chyba"); return; }
      setNastaveni(r.data.nastaveni);
      setPravidla(r.data.pravidla);
      setPuvodniIds(r.data.pravidla.map((p) => p.id));
      setUlozene(JSON.stringify([r.data.nastaveni, r.data.pravidla]));
      setStav("ok");
      // Skutečnost od „platí od“: kolik zakázek skončilo ve výchozí firmě.
      if (r.data.nastaveni) void nactiPrehledVychozi(activeServiceId).then((p) => { if (!zruseno) setPrehled(p.prehled); });
      else setPrehled(null);
      const ids = [...new Set(r.data.pravidla.flatMap((p) => p.zakaznici))];
      if (ids.length > 0 && supabase) {
        void (supabase.from("customers") as any).select("id, name, company").in("id", ids).then(({ data, error }: { data: { id: string; name: string | null; company: string | null }[] | null; error: unknown }) => {
          if (zruseno || error) return;
          setJmenaNactena(true);
          setJmena(Object.fromEntries((data ?? []).map((c) => [c.id, [c.name, c.company].filter(Boolean).join(" · ") || tr("Bez jména")])));
        });
      }
    });
    return () => { zruseno = true; };
  }, [activeServiceId, verze]);

  const zmeneno = stav === "ok" && JSON.stringify([nastaveni, pravidla]) !== ulozene;
  const aktivniFirmy = firmy.filter((f) => !f.archivovana);
  const bezIco = useMemo(() => firmyBezIco(firmy, pravidla, nastaveni), [firmy, pravidla, nastaveni]);
  const nazevFirmy = (id: string | null) => (id ? (firmy.find((f) => f.id === id)?.nazev ?? tr("Smazaná firma")) : (nazevHlavni || tr("Hlavní firma")));

  const uprav = (id: string, zmena: Partial<Pravidlo>) => setPravidla((ps) => ps.map((p) => (p.id === id ? { ...p, ...zmena } : p)));
  const prepni = <T,>(seznam: T[], x: T): T[] => (seznam.includes(x) ? seznam.filter((y) => y !== x) : [...seznam, x]);
  const posun = (i: number, o: number) => setPravidla((ps) => {
    const j = i + o;
    if (j < 0 || j >= ps.length) return ps;
    const n = [...ps];
    [n[i], n[j]] = [n[j], n[i]];
    return n;
  });

  const uloz = async () => {
    if (nastaveni && !nastaveni.platneOd) { showToast(tr("Vyplňte, od kdy pravidla platí."), "error"); return false; }
    setUkladam(true);
    const r = await ulozPravidla(activeServiceId, nastaveni, pravidla, puvodniIds);
    setUkladam(false);
    if (r.error) { showToast(tr("Uložení selhalo: {error}", { error: r.error }), "error"); return false; }
    showToast(tr("Pravidla uložena."), "success");
    setOdhad(null);
    setVerze((v) => v + 1);
    return true;
  };

  const zahod = () => { const [n, ps] = JSON.parse(ulozene) as [NastaveniPrirazeni | null, Pravidlo[]]; setNastaveni(n); setPravidla(ps); };
  useRegisterUnsaved({ dirty: zmeneno, save: async () => { if (!(await uloz())) throw new Error(tr("Změny se neuložily.")); }, discard: zahod });

  const spocitejOdhad = async () => {
    setOdhadNacitam(true);
    const r = await nactiOdhad(activeServiceId);
    setOdhadNacitam(false);
    if (r.error) { showToast(tr("Odhad se nepodařilo spočítat: {error}", { error: r.error }), "error"); return; }
    setOdhad(r.odhad);
  };
  const odhadPravidla = (pravidloId: string | null) => odhad?.filter((o) => o.pravidloId === pravidloId).reduce((a, o) => ({ zakazek: a.zakazek + o.zakazek, castka: a.castka + o.castka, neurceno: a.neurceno + o.neurceno }), { zakazek: 0, castka: 0, neurceno: 0 });
  const odhadFirem = useMemo(() => {
    if (!odhad) return [];
    const m = new Map<string | null, { zakazek: number; castka: number }>();
    for (const o of odhad) {
      const x = m.get(o.firmaId) ?? { zakazek: 0, castka: 0 };
      m.set(o.firmaId, { zakazek: x.zakazek + o.zakazek, castka: x.castka + o.castka });
    }
    return [...m.entries()].sort((a, b) => b[1].castka - a[1].castka);
  }, [odhad]);

  const pole: React.CSSProperties = { width: "auto", minWidth: 0, maxWidth: "100%", padding: "6px 10px", fontSize: 13 };
  // Na telefonu se popisek zalomí nad volby, na počítači stojí vlevo.
  const radekPodminky: React.CSSProperties = { display: "flex", flexWrap: "wrap", gap: "4px 8px", alignItems: "flex-start" };
  const obsahPodminky: React.CSSProperties = { flex: "1 1 260px", minWidth: 0 };
  const popisPodminky: React.CSSProperties = { color: "var(--muted)", fontSize: 12, fontWeight: 600, paddingTop: 4, flex: "0 0 110px" };

  const vybraneZarizeni = (p: Pravidlo) => p.zarizeni.map((k) => trD(POPIS_ZARIZENI[k])).join(", ");
  const shrnuti = (p: Pravidlo): string => {
    const casti: string[] = [];
    const nebo = ` ${tr("nebo")} `;
    if (p.pobocky.length) casti.push(tr("pobočka {pobocky}", { pobocky: p.pobocky.map((id) => branches.find((b) => b.id === id)?.name ?? tr("smazaná", undefined, "pobočka")).join(nebo) }));
    if (p.zakaznici.length) casti.push(tr("zákazník {zakaznici}", { zakaznici: p.zakaznici.map((id) => jmena[id] ?? (jmenaNactena ? tr("smazaný", undefined, "zákazník") : "…")).join(nebo) }));
    if (p.jenB2b) casti.push(tr("B2B zákazník"));
    if (p.zarizeni.length) casti.push(vybraneZarizeni(p));
    if (p.predani.length) casti.push(p.predani.map((d) => trD(DRUH_PREDANI_LABELS[d]).toLowerCase()).join(nebo));
    return casti.length ? casti.join(` ${tr("a zároveň")} `) : tr("každá zakázka");
  };

  return (
    <Card data-tour="firmy-pravidla">
      <SectionHeading size="sm">{tr("Automatické přiřazení firmy")}</SectionHeading>
      <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", marginTop: "calc(-1 * var(--space-2))", lineHeight: 1.5 }}>
        <Tr t="Firma se zakázce přiřadí sama při vzniku – i u objednávky z webu, rezervace nebo importu – a znovu při změně pobočky, zákazníka, zařízení nebo způsobu předání, dokud zakázka nemá doklad (fakturu, podepsané převzetí, souhlas z webu). Pravidla se zkoušejí shora dolů a platí <strong>první, které sedí</strong>. Podmínky v jednom pravidle musí platit všechny najednou; pro „A nebo B“ přidejte dvě pravidla. Ruční výběr firmy u zakázky má vždy přednost." strong={(o) => <strong>{o}</strong>} />
      </div>

      {stav === "nacitam" && <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", marginTop: 12 }}>{tr("Načítání…")}</div>}
      {stav === "chyba" && <div style={{ color: "var(--danger-text)", fontSize: "var(--text-sm)", marginTop: 12 }}>{tr("Pravidla se nepodařilo načíst. Obnovte stránku – bez načtení je nejde uložit.")}</div>}

      {stav === "ok" && !nastaveni && pravidla.length === 0 && (
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginTop: 12 }}>
          <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", flex: "1 1 260px" }}>{tr("Přiřazení je vypnuté – firmu vybíráte u zakázky ručně, jinak připadne hlavní firmě.")}</div>
          <Button data-tour="firmy-pravidla-zapnout" size="sm" variant="primary" onClick={() => { setNastaveni({ zapnuto: true, platneOd: dnesVPraze(), vychoziFirmaId: null }); setPravidla([novePravidlo(aktivniFirmy[0]?.id ?? null)]); }}>
            {tr("Nastavit pravidla")}
          </Button>
        </div>
      )}

      {stav === "ok" && (nastaveni || pravidla.length > 0) && (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12, marginTop: 12 }}>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "flex-end", padding: "10px 12px", borderRadius: 10, border: "1px solid var(--border)" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 600, color: "var(--text)", cursor: "pointer" }}>
              <input type="checkbox" checked={nastaveni?.zapnuto ?? false} onChange={(e) => setNastaveni((n) => ({ platneOd: dnesVPraze(), vychoziFirmaId: null, ...n, zapnuto: e.target.checked }))} />
              {tr("Přiřazovat automaticky")}
            </label>
            <div style={{ minWidth: 0, maxWidth: "100%" }}>
              <FieldLabel>{tr("Platí od")}</FieldLabel>
              <TextInput type="date" aria-label={tr("Pravidla platí od")} value={nastaveni?.platneOd ?? ""} onChange={(e) => setNastaveni((n) => ({ zapnuto: true, vychoziFirmaId: null, ...n, platneOd: e.target.value }))} style={pole} />
            </div>
            <div style={{ minWidth: 0, maxWidth: "100%" }}>
              <FieldLabel>{tr("Když žádné pravidlo nesedí")}</FieldLabel>
              <select className="ui-input" aria-label={tr("Výchozí firma")} value={nastaveni?.vychoziFirmaId ?? ""} onChange={(e) => setNastaveni((n) => ({ zapnuto: true, platneOd: dnesVPraze(), ...n, vychoziFirmaId: e.target.value || null }))} style={pole}>
                <option value="">{nazevHlavni || tr("Hlavní firma")}</option>
                {aktivniFirmy.map((f) => <option key={f.id} value={f.id}>{f.ico ? f.nazev : tr("{nazev} – bez IČO", { nazev: f.nazev })}</option>)}
              </select>
            </div>
            <div style={{ color: "var(--muted)", fontSize: 12, flex: "1 1 220px", lineHeight: 1.4 }}>
              {tr("Zakázky založené před tímto dnem se nemění. Firma, která má vyplněné „Platí od“ později, dostane zakázky až od toho dne.")}
            </div>
          </div>

          <UpozorneniBezIco firmy={bezIco} />

          {pravidla.map((p, i) => {
            const firma = firmy.find((f) => f.id === p.firmaId);
            const o = odhadPravidla(p.id);
            const zakryva = bezPodminek(p) && p.aktivni && i < pravidla.length - 1;
            return (
              <div key={p.id} data-testid="pravidlo-firmy" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 8, padding: "10px 12px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--panel-2)", opacity: p.aktivni ? 1 : 0.85 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontWeight: 700, color: "var(--muted)", minWidth: 22 }}>{i + 1}.</span>
                  <TextInput value={p.nazev} onChange={(e) => uprav(p.id, { nazev: e.target.value })} placeholder={tr("Název (nepovinné), např. Apple a B2B")} aria-label={tr("Název pravidla")} style={{ ...pole, flex: "1 1 200px" }} maxLength={120} />
                  <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--muted)", cursor: "pointer" }}>
                    <input type="checkbox" checked={p.aktivni} onChange={(e) => uprav(p.id, { aktivni: e.target.checked })} /> {tr("Zapnuté")}
                  </label>
                  <span style={{ display: "flex", gap: 4 }}>
                    <Button size="sm" variant="ghost" iconOnly aria-label={tr("Posunout nahoru")} icon={<span aria-hidden>▲</span>} disabled={i === 0} onClick={() => posun(i, -1)} />
                    <Button size="sm" variant="ghost" iconOnly aria-label={tr("Posunout dolů")} icon={<span aria-hidden>▼</span>} disabled={i === pravidla.length - 1} onClick={() => posun(i, 1)} />
                    <Button size="sm" variant="ghost" iconOnly aria-label={tr("Smazat pravidlo")} icon={<TrashIcon size={13} />} onClick={() => setPravidla((ps) => ps.filter((x) => x.id !== p.id))} />
                  </span>
                </div>

                {isMulti && (
                  <div style={radekPodminky}>
                    <span style={popisPodminky}>{tr("Pobočka")}</span>
                    <div style={{ ...obsahPodminky, display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {branches.map((b) => <Prepinac key={b.id} zapnuto={p.pobocky.includes(b.id)} onClick={() => uprav(p.id, { pobocky: prepni(p.pobocky, b.id) })}>{b.name}</Prepinac>)}
                    </div>
                  </div>
                )}
                <div style={radekPodminky}>
                  <span style={popisPodminky}>{tr("Zákazník")}</span>
                  <div style={{ ...obsahPodminky, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 6 }}>
                    <VyberZakazniku serviceId={activeServiceId} ids={p.zakaznici} jmena={jmena} jmenaNactena={jmenaNactena}
                      onZmena={(ids, nova) => { setJmena((j) => ({ ...j, ...nova })); uprav(p.id, { zakaznici: ids }); }} />
                    <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "var(--text)", cursor: "pointer" }}>
                      <input type="checkbox" checked={p.jenB2b} onChange={(e) => uprav(p.id, { jenB2b: e.target.checked })} />
                      <Tr t="Jen B2B zákazník <span>(příznak B2B na kartě, nebo „B2B“ ve jméně či firmě)</span>" span={(o) => <span style={{ color: "var(--muted)", fontSize: 12 }}>{o}</span>} />
                    </label>
                  </div>
                </div>
                <div style={radekPodminky}>
                  <span style={popisPodminky}>{tr("Zařízení", undefined, "jedno")}</span>
                  <div style={{ ...obsahPodminky, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 6 }}>
                    {SKUPINY_VYBERU.map((s) => (
                      <div key={s.nazev} style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                        {s.kody.map((k) => <Prepinac key={k} zapnuto={p.zarizeni.includes(k)} onClick={() => uprav(p.id, { zarizeni: prepni(p.zarizeni, k) })}>{trD(POPIS_ZARIZENI[k])}</Prepinac>)}
                      </div>
                    ))}
                  </div>
                </div>
                <div style={radekPodminky}>
                  <span style={popisPodminky}>{tr("Předání", undefined, "způsob")}</span>
                  <div style={{ ...obsahPodminky, display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {DRUHY_PREDANI.map((d: DruhPredani) => <Prepinac key={d} zapnuto={p.predani.includes(d)} onClick={() => uprav(p.id, { predani: prepni(p.predani, d) })}>{trD(DRUH_PREDANI_LABELS[d])}</Prepinac>)}
                  </div>
                </div>
                <div style={radekPodminky}>
                  <span style={{ ...popisPodminky, color: "var(--text)" }}>{tr("→ Firma")}</span>
                  <div style={{ ...obsahPodminky, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <select className="ui-input" aria-label={tr("Firma pravidla")} value={p.firmaId ?? ""} onChange={(e) => uprav(p.id, { firmaId: e.target.value || null })} style={pole}>
                      <option value="">{nazevHlavni || tr("Hlavní firma")}</option>
                      {aktivniFirmy.map((f) => <option key={f.id} value={f.id}>{f.ico ? f.nazev : tr("{nazev} – bez IČO", { nazev: f.nazev })}</option>)}
                      {p.firmaId && !aktivniFirmy.some((f) => f.id === p.firmaId) && <option value={p.firmaId}>{firma ? tr("{nazev} (archivovaná – pravidlo se přeskočí)", { nazev: firma.nazev }) : tr("Smazaná firma")}</option>}
                    </select>
                    {firma && !firma.ico.trim() && <span style={{ color: "var(--danger-text)", fontSize: 12, fontWeight: 700 }}>{tr("Bez IČO")}</span>}
                  </div>
                </div>
                <div style={{ color: "var(--muted)", fontSize: 12, lineHeight: 1.5 }}>
                  {tr("Když {podminky} →", { podminky: shrnuti(p) })} <strong style={{ color: "var(--text)" }}>{nazevFirmy(p.firmaId)}</strong>
                  {o && <> {trN(o.zakazek, "· za 12 měsíců by to byla", "· za 12 měsíců by to byly", "· za 12 měsíců by to bylo")} <strong>{o.zakazek}</strong> {trN(o.zakazek, "zakázka za", "zakázky za", "zakázek za")} <strong>{kc(o.castka)}</strong></>}
                </div>
                {zakryva && <div style={{ color: "var(--warning-text)", fontSize: 12 }}>{tr("Pravidlo bez podmínek sedí na každou zakázku – pravidla pod ním se nikdy nepoužijí.")}</div>}
              </div>
            );
          })}

          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", padding: "8px 12px", borderRadius: 10, border: "1px dashed var(--border)", color: "var(--muted)", fontSize: 13 }}>
            {tr("Ostatní zakázky →")} <strong style={{ color: "var(--text)" }}>{nazevFirmy(nastaveni?.vychoziFirmaId ?? null)}</strong>
            {odhad && (() => { const o = odhadPravidla(null); return o ? <span>{trN(o.zakazek, "· za 12 měsíců {n} zakázka za {castka}", "· za 12 měsíců {n} zakázky za {castka}", "· za 12 měsíců {n} zakázek za {castka}", { castka: kc(o.castka) })}{o.neurceno > 0 ? tr(", z toho {pocet} s neurčeným zařízením", { pocet: o.neurceno }) : ""}</span> : null; })()}
            {prehled && (
              <div data-testid="vychozi-prehled" style={{ flexBasis: "100%", fontSize: 12 }}>
                {trN(prehled.zakazek, "Od {datum} skončila ve výchozí firmě", "Od {datum} skončily ve výchozí firmě", "Od {datum} skončilo ve výchozí firmě", { datum: datumText(new Date(prehled.od), { day: "numeric", month: "numeric", year: "numeric" }) })} <strong style={{ color: "var(--text)" }}>{prehled.zakazek}</strong> {trN(prehled.zakazek, "zakázka", "zakázky", "zakázek")}
                {prehled.neurceno > 0 && <span style={{ color: "var(--warning-text)" }}>{tr(", z toho {pocet} s neurčeným zařízením („Ostatní“, „Jiné“, Dyson bez řady) – doplňte u nich zařízení", { pocet: prehled.neurceno })}</span>}.
              </div>
            )}
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "space-between", marginTop: 4 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Button size="sm" variant="soft" icon={<PlusIcon size={13} />} onClick={() => setPravidla((ps) => [...ps, novePravidlo(aktivniFirmy[0]?.id ?? null)])}>{tr("Přidat pravidlo")}</Button>
              <Button size="sm" variant="ghost" disabled={odhadNacitam || zmeneno} title={zmeneno ? tr("Nejdřív pravidla uložte") : tr("Podle vydaných zakázek za posledních 12 měsíců")} onClick={() => void spocitejOdhad()}>
                {odhadNacitam ? tr("Počítám…") : tr("Odhad za 12 měsíců")}
              </Button>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              {zmeneno && (
                <Button size="sm" variant="ghost" disabled={ukladam} onClick={zahod}>{tr("Zahodit změny")}</Button>
              )}
              <Button data-tour="firmy-pravidla-ulozit" size="sm" variant="primary" onClick={() => void uloz()} disabled={!zmeneno || ukladam}>{ukladam ? tr("Ukládám…") : tr("Uložit pravidla")}</Button>
            </div>
          </div>

          {odhad && (
            <div data-testid="odhad-firem" style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid var(--border)", fontSize: 13, display: "grid", gap: 4 }}>
              <div style={{ fontWeight: 700, color: "var(--text)" }}>{tr("Odhad podle dnešních pravidel – vydané zakázky za posledních 12 měsíců")}</div>
              {odhadFirem.length === 0 && <div style={{ color: "var(--muted)" }}>{tr("Žádné vydané zakázky.")}</div>}
              {odhadFirem.map(([fid, x]) => (
                <div key={fid ?? "hlavni"} style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                  <span>{nazevFirmy(fid)}</span>
                  <span style={{ fontVariantNumeric: "tabular-nums" }}>{trN(x.zakazek, "{n} zakázka", "{n} zakázky", "{n} zakázek")} · <strong>{kc(x.castka)}</strong></span>
                </div>
              ))}
              <div style={{ color: "var(--muted)", fontSize: 12 }}>{tr("Jen orientačně: nepočítá ruční výběr ani faktury bez zakázky. Limit plátce DPH je {limit} za kalendářní rok – stav obratu je v přehledu níž.", { limit: kc(2_000_000) })}</div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
