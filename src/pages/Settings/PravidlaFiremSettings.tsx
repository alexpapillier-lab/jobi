import { useEffect, useMemo, useState } from "react";
import { Button, Card } from "../../components/ui";
import { SectionHeading } from "../../components/SectionHeading";
import { PlusIcon, TrashIcon } from "../../components/icons";
import { showToast } from "../../components/Toast";
import { useBranches } from "../../context/BranchContext";
import { loadDevicesFromDb, type DevicesData } from "../../lib/devicesDb";
import type { Firma } from "../../lib/firmy";
import { KLIC_PRAVIDEL, normalizujPravidla, POPIS_TYPU, type PravidloFirmy, type TypPravidla } from "../../lib/firmyPravidla";
import { mergeServiceConfig, nactiServiceConfig } from "../../lib/serviceSettingsSync";

/**
 * Pravidla přiřazení firmy podle zařízení (Nastavení → Firmy). Při příjmu
 * se firma zakázky předvyplní podle nejpřesnějšího pravidla (model >
 * kategorie > značka > vše ostatní; pravidlo pobočky před „všemi pobočkami“).
 * Ukládá se celý seznam do configu servisu (`firmyPravidla`).
 */
export function PravidlaFiremSettings({ activeServiceId, firmy, nazevHlavni }: { activeServiceId: string; firmy: Firma[]; nazevHlavni: string }) {
  const { branches, isMulti } = useBranches();
  const [pravidla, setPravidla] = useState<PravidloFirmy[]>([]);
  const [ulozene, setUlozene] = useState("[]");
  const [stav, setStav] = useState<"nacitam" | "ok" | "chyba">("nacitam");
  const [katalog, setKatalog] = useState<DevicesData | null>(null);
  const [ukladam, setUkladam] = useState(false);

  useEffect(() => {
    let zruseno = false;
    setStav("nacitam");
    void nactiServiceConfig(activeServiceId).then((r) => {
      if (zruseno) return;
      // Při chybě načtení se neukládá – uložení by přepsalo pravidla v databázi prázdnými.
      if (r.stav === "chyba") { setStav("chyba"); return; }
      const p = normalizujPravidla(r.stav === "ok" ? r.config[KLIC_PRAVIDEL] : []);
      setPravidla(p);
      setUlozene(JSON.stringify(p));
      setStav("ok");
    });
    void loadDevicesFromDb(activeServiceId).then((r) => { if (!zruseno) setKatalog(r.data); });
    return () => { zruseno = true; };
  }, [activeServiceId]);

  const nazvyCilu = useMemo(() => {
    const znacky = new Map((katalog?.brands ?? []).map((b) => [b.id, b.name]));
    const kategorie = new Map((katalog?.categories ?? []).map((c) => [c.id, `${znacky.get(c.brandId) ?? ""} › ${c.name}`]));
    const modely = (katalog?.models ?? []).map((m) => ({ id: m.id, nazev: `${kategorie.get(m.categoryId) ?? ""} › ${m.name}` }));
    return {
      znacka: [...znacky.entries()].map(([id, nazev]) => ({ id, nazev })).sort((a, b) => a.nazev.localeCompare(b.nazev, "cs")),
      kategorie: [...kategorie.entries()].map(([id, nazev]) => ({ id, nazev })).sort((a, b) => a.nazev.localeCompare(b.nazev, "cs")),
      model: modely.sort((a, b) => a.nazev.localeCompare(b.nazev, "cs")),
    } as Record<Exclude<TypPravidla, "vse">, { id: string; nazev: string }[]>;
  }, [katalog]);

  const zmeneno = JSON.stringify(pravidla) !== ulozene;
  const nekompletni = pravidla.some((p) => p.typ !== "vse" && !p.cilId);

  const uprav = (id: string, zmena: Partial<PravidloFirmy>) =>
    setPravidla((ps) => ps.map((p) => (p.id === id ? { ...p, ...zmena, ...(zmena.typ ? { cilId: null } : {}) } : p)));
  const posun = (i: number, o: number) => setPravidla((ps) => {
    const j = i + o;
    if (j < 0 || j >= ps.length) return ps;
    const n = [...ps];
    [n[i], n[j]] = [n[j], n[i]];
    return n;
  });

  const uloz = async () => {
    if (nekompletni) { showToast("U každého pravidla vyberte značku, kategorii nebo model.", "error"); return; }
    setUkladam(true);
    const r = await mergeServiceConfig(activeServiceId, { [KLIC_PRAVIDEL]: pravidla });
    setUkladam(false);
    if (r.error) { showToast(`Uložení selhalo: ${r.error}`, "error"); return; }
    setUlozene(JSON.stringify(pravidla));
    showToast("Pravidla uložena.", "success");
  };

  const pole: React.CSSProperties = { width: "auto", minWidth: 0, padding: "6px 10px", fontSize: 13 };
  const aktivniFirmy = firmy.filter((f) => !f.archivovana);

  return (
    <Card data-tour="firmy-pravidla">
      <SectionHeading size="sm">Pravidla přiřazení podle zařízení</SectionHeading>
      <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", marginTop: "calc(-1 * var(--space-2))", lineHeight: 1.5 }}>
        Při příjmu se firma zakázky vyplní sama podle zařízení z katalogu. Platí nejpřesnější pravidlo: model, pak kategorie,
        pak značka, nakonec „vše ostatní“; pravidlo pro pobočku má přednost před pravidlem pro všechny pobočky. Ručně jde firmu
        u zakázky vždy změnit. Zařízení, na které nesedí žádné pravidlo, připadne hlavní firmě.
      </div>

      {stav === "nacitam" && <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", marginTop: 12 }}>Načítání…</div>}
      {stav === "chyba" && <div style={{ color: "var(--danger-text)", fontSize: "var(--text-sm)", marginTop: 12 }}>Pravidla se nepodařilo načíst. Obnovte stránku – bez načtení je nejde uložit.</div>}

      {stav === "ok" && (
        <div style={{ display: "grid", gap: 8, marginTop: 12 }}>
          {pravidla.length === 0 && <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)" }}>Zatím žádné pravidlo – všechny zakázky připadnou hlavní firmě, pokud firmu nevyberete ručně.</div>}
          {pravidla.map((p, i) => (
            <div key={p.id} data-testid="pravidlo-firmy" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", padding: "8px 10px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--panel-2)" }}>
              {isMulti && (
                <select className="ui-input" aria-label="Pobočka pravidla" value={p.pobockaId ?? ""} onChange={(e) => uprav(p.id, { pobockaId: e.target.value || null })} style={pole}>
                  <option value="">Všechny pobočky</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              )}
              <select className="ui-input" aria-label="Druh pravidla" value={p.typ} onChange={(e) => uprav(p.id, { typ: e.target.value as TypPravidla })} style={pole}>
                {(["znacka", "kategorie", "model", "vse"] as TypPravidla[]).map((t) => <option key={t} value={t}>{POPIS_TYPU[t]}</option>)}
              </select>
              {p.typ !== "vse" && (
                <select className="ui-input" aria-label="Zařízení pravidla" value={p.cilId ?? ""} onChange={(e) => uprav(p.id, { cilId: e.target.value || null })} style={{ ...pole, maxWidth: 320, borderColor: p.cilId ? undefined : "var(--warning)" }}>
                  <option value="">Vyberte…</option>
                  {nazvyCilu[p.typ].map((c) => <option key={c.id} value={c.id}>{c.nazev}</option>)}
                  {p.cilId && !nazvyCilu[p.typ].some((c) => c.id === p.cilId) && <option value={p.cilId}>Smazané z katalogu</option>}
                </select>
              )}
              <span style={{ color: "var(--muted)" }}>→</span>
              <select className="ui-input" aria-label="Firma pravidla" value={p.firmaId ?? ""} onChange={(e) => uprav(p.id, { firmaId: e.target.value || null })} style={pole}>
                <option value="">{nazevHlavni || "Hlavní firma"}</option>
                {aktivniFirmy.map((f) => <option key={f.id} value={f.id}>{f.nazev}</option>)}
                {p.firmaId && !aktivniFirmy.some((f) => f.id === p.firmaId) && <option value={p.firmaId}>Archivovaná / smazaná firma</option>}
              </select>
              <span style={{ marginLeft: "auto", display: "flex", gap: 4 }}>
                <Button size="sm" variant="ghost" iconOnly aria-label="Posunout nahoru" icon={<span aria-hidden>▲</span>} disabled={i === 0} onClick={() => posun(i, -1)} />
                <Button size="sm" variant="ghost" iconOnly aria-label="Posunout dolů" icon={<span aria-hidden>▼</span>} disabled={i === pravidla.length - 1} onClick={() => posun(i, 1)} />
                <Button size="sm" variant="ghost" iconOnly aria-label="Smazat pravidlo" icon={<TrashIcon size={13} />} onClick={() => setPravidla((ps) => ps.filter((x) => x.id !== p.id))} />
              </span>
            </div>
          ))}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "space-between", marginTop: 4 }}>
            <Button size="sm" variant="soft" icon={<PlusIcon size={13} />} onClick={() => setPravidla((ps) => [...ps, { id: crypto.randomUUID(), pobockaId: null, typ: "znacka", cilId: null, firmaId: aktivniFirmy[0]?.id ?? null }])}>
              Přidat pravidlo
            </Button>
            <div style={{ display: "flex", gap: 8 }}>
              {zmeneno && <Button size="sm" variant="ghost" onClick={() => setPravidla(JSON.parse(ulozene))} disabled={ukladam}>Zahodit změny</Button>}
              <Button data-tour="firmy-pravidla-ulozit" size="sm" variant="primary" onClick={() => void uloz()} disabled={!zmeneno || ukladam}>{ukladam ? "Ukládám…" : "Uložit pravidla"}</Button>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
