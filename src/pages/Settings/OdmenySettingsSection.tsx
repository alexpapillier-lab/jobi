import { tr } from "../../i18n/preklad";
import { srozumitelnaChyba } from "../../lib/srozumitelnaChyba";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Advanced, Button, Card, Input, SettingRow, SettingRows, Switch, useSavedHint } from "../../components/ui";
import { nactiServiceConfig, mergeServiceConfig, subscribeServiceConfig } from "../../lib/serviceSettingsSync";
import { PoleCastky } from "../../components/ui/PoleCastky";
import { TrashIcon } from "../../components/icons";
import { useConfigNacteno } from "./useConfigNacteno";
import { showToast } from "../../components/Toast";
import { formatCurrency } from "../../lib/invoiceMath";
import { supabase } from "../../lib/supabaseClient";
import { useClenoveServisu } from "../../hooks/useClenoveServisu";
import { useStatuses } from "../../state/StatusesStore";
import {
  MAX_PRAVIDEL_ODMEN,
  VOLBY_KDY_ODMENY,
  VYCHOZI_NASTAVENI_ODMEN,
  castkaOdmeny,
  normalizujOdmeny,
  noveIdPravidla,
  stavyProOdmeny,
  vychoziStavOdmen,
  type KdyOdmeny,
  type KomuOdmena,
  type RezimOdmen,
  type NastaveniOdmen,
  type PravidloOdmeny,
  type TypOdmeny,
} from "../../lib/odmeny";

/** Stejná hlavička karty jako v Settings.tsx (tam je jen lokální). */
function CardHeader({ title, description, right }: { title: ReactNode; description?: ReactNode; right?: ReactNode }) {
  return (
    <div style={{ marginBottom: "var(--space-3)" }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "var(--space-2)" }}>
        <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)" }}>{title}</div>
        {right}
      </div>
      {description ? <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginTop: 2, lineHeight: 1.5 }}>{description}</div> : null}
    </div>
  );
}

const pole: React.CSSProperties = { width: "auto" };

/**
 * Nastavení → Tým → Odměny za opravy.
 *
 * Pravidlo = text v názvu opravy + částka (Kč nebo % z ceny) + komu
 * (kdo opravu na zakázku přidal, nebo přidělený technik). Ukládá se do
 * service_settings.config.odmeny; počítá databáze (odmeny_prehled),
 * výsledek je na stránce Odměny. Kdy se odměna připočítá (po vydání, po
 * přidání opravy, nebo po dosažení stavu) určuje `odmeny.kdy` – blok
 * „Kdy se odměna připočítá“ níž. Sekce je jen pro majitele a správce
 * (Settings.tsx, isAdmin), stejně jako pravidla.
 */
export function OdmenySettingsSection({ activeServiceId, onOtevritOdmeny }: { activeServiceId: string | null; onOtevritOdmeny?: () => void }) {
  const [nastaveni, setNastaveni] = useState<NastaveniOdmen>(VYCHOZI_NASTAVENI_ODMEN);
  const { statuses } = useStatuses();
  const stavyKVyberu = stavyProOdmeny(statuses);
  const { nacteno, oznacNacteno } = useConfigNacteno(activeServiceId);
  const [chybaNacteni, setChybaNacteni] = useState(false);
  const hint = useSavedHint();
  const [nove, setNove] = useState<{ nazev: string; hledat: string; typ: TypOdmeny; hodnota: string; komu: KomuOdmena }>({ nazev: "", hledat: "", typ: "castka", hodnota: "", komu: "pridal" });
  const [zkouska, setZkouska] = useState("");
  const hodnotaPred = useRef(0);
  const [formularNovy, setFormularNovy] = useState(false);

  useEffect(() => {
    if (!activeServiceId) return;
    let zruseno = false;
    nactiServiceConfig(activeServiceId).then((r) => {
      if (zruseno) return;
      if (r.stav === "chyba") {
        // Bez jistoty, co je v databázi, se nesmí ukládat – přepsal by se
        // celý seznam pravidel prázdným.
        setChybaNacteni(true);
        return;
      }
      setChybaNacteni(false);
      setNastaveni(normalizujOdmeny(r.stav === "ok" ? r.config.odmeny : undefined));
      oznacNacteno();
    });
    const unsubscribe = subscribeServiceConfig(activeServiceId, (config) => setNastaveni(normalizujOdmeny(config.odmeny)), "odmeny-nastaveni");
    return () => { zruseno = true; unsubscribe(); };
  }, [activeServiceId, oznacNacteno]);

  const ulozit = useCallback(async (next: NastaveniOdmen) => {
    if (!nacteno || !activeServiceId) return;
    setNastaveni(next);
    const r = await mergeServiceConfig(activeServiceId, { odmeny: next });
    if (r.error) {
      showToast(`Uložení selhalo: ${r.error}`, "error");
      return;
    }
    hint.show();
  }, [nacteno, activeServiceId, hint]);

  /** Přidá pravidlo z formuláře; vrací, jestli prošlo kontrolou. */
  const pridat = (): boolean => {
    const hledat = nove.hledat.trim();
    const hodnota = Number(nove.hodnota.replace(/\s/g, "").replace(",", "."));
    if (!hledat) { showToast("Zadejte, co má být v názvu opravy.", "error"); return false; }
    if (!Number.isFinite(hodnota) || hodnota <= 0) { showToast("Zadejte kladnou částku nebo procento.", "error"); return false; }
    if (nastaveni.pravidla.length >= MAX_PRAVIDEL_ODMEN) { showToast(`Nejvýš ${MAX_PRAVIDEL_ODMEN} pravidel.`, "error"); return false; }
    const pravidlo: PravidloOdmeny = { id: noveIdPravidla(), nazev: nove.nazev.trim(), hledat, typ: nove.typ, hodnota, komu: nove.komu, aktivni: true };
    void ulozit({ ...nastaveni, pravidla: [...nastaveni.pravidla, pravidlo] });
    setNove({ nazev: "", hledat: "", typ: "castka", hodnota: "", komu: "pridal" });
    return true;
  };

  const uprav = (id: string, zmena: Partial<PravidloOdmeny>) => {
    void ulozit({ ...nastaveni, pravidla: nastaveni.pravidla.map((p) => (p.id === id ? { ...p, ...zmena } : p)) });
  };
  const smazat = (id: string) => {
    if (!window.confirm(tr("Smazat pravidlo? Vyplacené měsíce zůstanou beze změny, nevyplacené se přepočítají bez něj."))) return;
    void ulozit({ ...nastaveni, pravidla: nastaveni.pravidla.filter((p) => p.id !== id) });
  };
  const posun = (id: string, smer: -1 | 1) => {
    const i = nastaveni.pravidla.findIndex((p) => p.id === id);
    const j = i + smer;
    if (i < 0 || j < 0 || j >= nastaveni.pravidla.length) return;
    const next = [...nastaveni.pravidla];
    [next[i], next[j]] = [next[j], next[i]];
    void ulozit({ ...nastaveni, pravidla: next });
  };

  const nastavKdy = (kdy: KdyOdmeny) => void ulozit({ ...nastaveni, kdy });
  const zvolRezim = (rezim: RezimOdmen) => {
    if (rezim === "stav") {
      const stav = nastaveni.kdy.stav ?? vychoziStavOdmen(statuses);
      if (!stav) { showToast("Servis nemá žádný stav, který by šel vybrat.", "error"); return; }
      nastavKdy({ rezim: "stav", stav });
      return;
    }
    nastavKdy({ rezim });
  };
  // Uložený stav, který mezitím někdo smazal nebo přejmenoval na storno – databáze pak počítá po vydání.
  const stavNeplatny = nastaveni.kdy.rezim === "stav" && !!nastaveni.kdy.stav && statuses.length > 0 && !stavyKVyberu.some((s) => s.key === nastaveni.kdy.stav);

  const zkouskaVysledek = (() => {
    const t = zkouska.trim();
    if (!t) return null;
    const p = nastaveni.pravidla.find((x) => x.aktivni && t.toLowerCase().includes(x.hledat.toLowerCase()));
    return p
      ? { sedi: true, text: `Sedí pravidlo „${p.nazev || p.hledat}“ – ${p.typ === "procento" ? `${p.hodnota} % z ceny` : formatCurrency(castkaOdmeny(p, 0), "CZK")}.` }
      : { sedi: false, text: "Žádné pravidlo nesedí." };
  })();

  const zamceno = !nacteno || chybaNacteni;
  // Formulář nového pravidla: bez pravidel rovnou otevřený, jinak za tlačítkem.
  const formularOtevreny = formularNovy || nastaveni.pravidla.length === 0;
  const td: React.CSSProperties = { padding: "6px", borderBottom: "1px solid var(--border)" };

  return (
    // minmax(0, …): široká tabulka pravidel se posouvá uvnitř karty a neroztáhne na telefonu celou stránku.
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: "var(--space-4)" }}>
      {chybaNacteni && (
        <div role="alert" style={{ padding: 12, borderRadius: 10, border: "1px solid rgba(239,68,68,0.3)", background: "rgba(239,68,68,0.08)", fontSize: 13 }}>
          Nastavení se nepodařilo načíst – změny se teď neukládají, ať se nepřepíše, co je v databázi.
        </div>
      )}

      <Card>
        <CardHeader
          title="Pravidla"
          description="Odměna se připíše za opravu, jejíž název obsahuje zadaný text a která je na zakázce označená „Nabídnuto navíc“. Když sedí víc pravidel, platí první."
          right={
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
              {hint.node}
              {onOtevritOdmeny && <Button size="sm" variant="soft" onClick={onOtevritOdmeny}>Otevřít Odměny</Button>}
              {!formularOtevreny && (
                // Kotvy průvodce: zavřený formulář zastupuje tohle tlačítko.
                <span data-tour="odmeny-nove-pravidlo">
                  <Button data-tour="odmeny-pridat-pravidlo" size="sm" variant="primary" onClick={() => setFormularNovy(true)} disabled={zamceno}>+ Nové pravidlo</Button>
                </span>
              )}
            </span>
          }
        />

        {nastaveni.pravidla.length > 0 && (
          <div style={{ overflowX: "auto", border: "1px solid var(--border)", borderRadius: 12, marginBottom: 12 }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr>
                  {["Název", "Když název opravy obsahuje", "Odměna", "Komu", "Aktivní", ""].map((h) => (
                    <th key={h} style={{ textAlign: "left", padding: "8px 6px", borderBottom: "1px solid var(--border)", color: "var(--muted)", fontSize: 12, fontWeight: 600, whiteSpace: "nowrap" }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {nastaveni.pravidla.map((p, i) => (
                  <tr key={p.id} style={{ opacity: p.aktivni ? 1 : 0.55 }}>
                    <td style={td}>
                      <input className="ui-input ui-input--sm" aria-label="Název pravidla" value={p.nazev} placeholder={p.hledat} onChange={(e) => setNastaveni((n) => ({ ...n, pravidla: n.pravidla.map((x) => (x.id === p.id ? { ...x, nazev: e.target.value } : x)) }))} onBlur={(e) => uprav(p.id, { nazev: e.target.value.trim() })} style={{ ...pole, width: "100%", minWidth: 110 }} />
                    </td>
                    <td style={td}>
                      <input className="ui-input ui-input--sm" aria-label="Text v názvu opravy" value={p.hledat} onChange={(e) => setNastaveni((n) => ({ ...n, pravidla: n.pravidla.map((x) => (x.id === p.id ? { ...x, hledat: e.target.value } : x)) }))} onBlur={(e) => { const v = e.target.value.trim(); if (v) uprav(p.id, { hledat: v }); }} style={{ ...pole, width: "100%", minWidth: 120 }} />
                    </td>
                    <td style={{ ...td, whiteSpace: "nowrap" }}>
                      <PoleCastky className="ui-input ui-input--sm" aria-label="Hodnota odměny" nezaporna value={p.hodnota}
                        onFocus={() => { hodnotaPred.current = p.hodnota; }}
                        onChange={(e) => setNastaveni((n) => ({ ...n, pravidla: n.pravidla.map((x) => (x.id === p.id ? { ...x, hodnota: Number(e.target.value) || 0 } : x)) }))}
                        onBlur={() => {
                          // Prázdné pole není odměna 0 Kč: vrátí se hodnota, která tam byla.
                          if (p.hodnota <= 0) { setNastaveni((n) => ({ ...n, pravidla: n.pravidla.map((x) => (x.id === p.id ? { ...x, hodnota: hodnotaPred.current } : x)) })); return; }
                          if (p.hodnota !== hodnotaPred.current) uprav(p.id, { hodnota: p.hodnota });
                        }}
                        style={{ ...pole, width: 64, textAlign: "right" }} />
                      <select className="ui-input ui-input--sm" aria-label="Typ odměny" value={p.typ} onChange={(e) => uprav(p.id, { typ: e.target.value as TypOdmeny })} style={{ ...pole, marginLeft: 6 }}>
                        <option value="castka">Kč</option>
                        <option value="procento">% z ceny</option>
                      </select>
                    </td>
                    <td style={td}>
                      <select className="ui-input ui-input--sm" aria-label="Komu" value={p.komu} onChange={(e) => uprav(p.id, { komu: e.target.value as KomuOdmena })} style={pole}>
                        <option value="pridal">Kdo opravu přidal</option>
                        <option value="technik">Přidělený technik</option>
                      </select>
                    </td>
                    <td style={{ ...td, textAlign: "center" }}>
                      <Switch aria-label="Aktivní" checked={p.aktivni} onChange={(e) => uprav(p.id, { aktivni: e.target.checked })} disabled={zamceno} />
                    </td>
                    {/* V užším okně se tabulka posouvá – akce zůstávají vidět u kraje. */}
                    <td style={{ ...td, whiteSpace: "nowrap", position: "sticky", right: 0, background: "linear-gradient(var(--panel), var(--panel)), var(--bg)" }}>
                      <Button size="sm" variant="ghost" onClick={() => posun(p.id, -1)} disabled={i === 0} title="Výš (pořadí rozhoduje, když sedí víc pravidel)" aria-label="Posunout výš" style={{ padding: "4px 6px" }}>↑</Button>
                      <Button size="sm" variant="ghost" onClick={() => posun(p.id, 1)} disabled={i === nastaveni.pravidla.length - 1} title="Níž" aria-label="Posunout níž" style={{ padding: "4px 6px" }}>↓</Button>
                      <Button size="sm" variant="ghost" onClick={() => smazat(p.id)} title="Smazat pravidlo" aria-label="Smazat pravidlo" style={{ padding: "4px 6px" }}><TrashIcon size={15} /></Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {formularOtevreny && (
          <div data-tour="odmeny-nove-pravidlo" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end", marginBottom: 12, padding: 12, borderRadius: 12, background: "var(--panel-2)" }}>
            <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" }}>
              Název (nepovinné)
              <Input value={nove.nazev} onChange={(e) => setNove((n) => ({ ...n, nazev: e.target.value }))} placeholder="Servisní čištění" style={{ width: 170 }} />
            </label>
            <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" }}>
              Když název opravy obsahuje
              <Input value={nove.hledat} onChange={(e) => setNove((n) => ({ ...n, hledat: e.target.value }))} placeholder="servisní čištění" style={{ width: 190 }} />
            </label>
            <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" }}>
              Odměna
              <span style={{ display: "inline-flex", gap: 6 }}>
                <Input inputMode="decimal" value={nove.hodnota} onChange={(e) => setNove((n) => ({ ...n, hodnota: e.target.value }))} placeholder="100" style={{ width: 90, textAlign: "right" }} />
                <select className="ui-input ui-input--sm" value={nove.typ} onChange={(e) => setNove((n) => ({ ...n, typ: e.target.value as TypOdmeny }))} style={pole}>
                  <option value="castka">Kč</option>
                  <option value="procento">% z ceny</option>
                </select>
              </span>
            </label>
            <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" }}>
              Komu
              <select className="ui-input ui-input--sm" value={nove.komu} onChange={(e) => setNove((n) => ({ ...n, komu: e.target.value as KomuOdmena }))} style={pole}>
                <option value="pridal">Kdo opravu přidal</option>
                <option value="technik">Přidělený technik</option>
              </select>
            </label>
            <Button data-tour="odmeny-pridat-pravidlo" variant="primary" size="sm" onClick={() => { if (pridat()) setFormularNovy(false); }} disabled={zamceno}>Přidat pravidlo</Button>
            {formularNovy && nastaveni.pravidla.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => setFormularNovy(false)}>Zrušit</Button>
            )}
          </div>
        )}

        <div data-tour="odmeny-vyzkouset" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <Input value={zkouska} onChange={(e) => setZkouska(e.target.value)} placeholder="Vyzkoušet název opravy, např. Servisní čištění + výměna filtru" aria-label="Vyzkoušet název opravy" style={{ flex: "1 1 280px", maxWidth: 460 }} />
          {zkouskaVysledek
            ? <span style={{ fontSize: 13, fontWeight: 600, color: zkouskaVysledek.sedi ? "var(--accent)" : "var(--muted)" }}>{zkouskaVysledek.text}</span>
            : <span style={{ fontSize: 12, color: "var(--muted)" }}>Napište název opravy a uvidíte, které pravidlo by platilo.</span>}
        </div>
      </Card>

      <Card>
        <CardHeader title="Kdy se odměna připočítá" />
        <div data-tour="settings-odmeny-kdy" role="radiogroup" aria-label="Kdy se odměna připočítá" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 8 }}>
          {VOLBY_KDY_ODMENY.map((v) => {
            const zvoleno = nastaveni.kdy.rezim === v.rezim;
            return (
              <label key={v.rezim} style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13, cursor: zamceno ? "default" : "pointer", padding: "10px 12px", borderRadius: 10, border: `1px solid ${zvoleno ? "var(--accent)" : "var(--border)"}`, background: zvoleno ? "var(--accent-soft)" : "transparent" }}>
                <input type="radio" name="odmeny-kdy" checked={zvoleno} onChange={() => zvolRezim(v.rezim)} disabled={zamceno} style={{ marginTop: 3 }} />
                <span>
                  <b>{v.nazev}</b>
                  <div style={{ color: "var(--muted)", fontSize: 12, lineHeight: 1.5 }}>{v.popis}</div>
                  {v.rezim === "stav" && zvoleno && (
                    <div style={{ display: "grid", gap: 4, marginTop: 6 }}>
                      <select className="ui-input ui-input--sm"
                        aria-label="Stav, ve kterém se odměna připočítá"
                        value={nastaveni.kdy.stav ?? ""}
                        onChange={(e) => { if (e.target.value) nastavKdy({ rezim: "stav", stav: e.target.value }); }}
                        disabled={zamceno}
                        style={pole}
                      >
                        {stavNeplatny && <option value={nastaveni.kdy.stav}>{nastaveni.kdy.stav} (stav už neexistuje)</option>}
                        {stavyKVyberu.map((s) => (
                          <option key={s.key} value={s.key}>{s.label}{s.isFinal ? " (koncový)" : ""}</option>
                        ))}
                      </select>
                      {stavNeplatny && <span style={{ fontSize: 12, color: "var(--muted)" }}>Vybraný stav v servisu není – dokud nevyberete jiný, počítá se po vydání.</span>}
                    </div>
                  )}
                </span>
              </label>
            );
          })}
        </div>
      </Card>

      <Card>
        <CardHeader title="Kdo co vidí" />
        <SettingRows>
          <SettingRow
            clickable
            dataTour="odmeny-v-navigaci"
            label="Odměny v menu pro celý tým"
            description="Majitel a správce je vidí vždy (tlačítko Otevřít Odměny)."
            control={<Switch checked={nastaveni.zobrazit_v_navigaci} onChange={(e) => void ulozit({ ...nastaveni, zobrazit_v_navigaci: e.target.checked })} disabled={zamceno} />}
          />
          <SettingRow
            clickable
            label="Kolegové vidí celý žebříček"
            description="Vypnuto: každý vidí jen své odměny."
            control={<Switch checked={nastaveni.verejny_zebricek} onChange={(e) => void ulozit({ ...nastaveni, verejny_zebricek: e.target.checked })} disabled={zamceno} />}
          />
        </SettingRows>
      </Card>

      <AutoSchvalovani activeServiceId={activeServiceId} />

      <Card>
        <Advanced label="Jak se to počítá">
          <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 13, color: "var(--muted)", lineHeight: 1.6, display: "grid", gap: 4 }}>
            <li>Odměna je za opravu nabídnutou zákazníkovi navíc. U opravy, na kterou sedí pravidlo, se v detailu zakázky ukáže přepínač „Nabídnuto navíc?“ – výchozí je nenabídnuto, kdo opravu prodal, ho zapne. Když zákazník s opravou přišel sám, odměna není.</li>
            <li>„Kdo opravu přidal“ = kdo opravu na zakázku zapsal (u starších zakázek podle historie, jinak kdo zakázku založil). „Přidělený technik“ = technik z karty Technik.</li>
            <li>Na stránce Odměny jde u každého řádku změnit příjemce nebo řádek vyřadit. Starší zakázky bez příznaku se nepočítají.</li>
            <li>Podle stejných pravidel si zaměstnanec může na stránce Odměny přidat odměnu ručně (tlačítkem s názvem pravidla, nebo s poznámkou a číslem zakázky). Do součtů se započítá po schválení; vaše ruční odměny platí hned.</li>
          </ul>
        </Advanced>
      </Card>
    </div>
  );
}

/**
 * Automatické schvalování ručních odměn (tabulka odmeny_auto_schvaleni,
 * migrace 20261009100000). Zapnutému členovi se jeho ruční odměny na
 * stránce Odměny uloží rovnou jako schválené. Zapisovat smí jen majitel
 * a správce (RLS) – proto samostatná tabulka, ne klíč v configu servisu.
 */
function AutoSchvalovani({ activeServiceId }: { activeServiceId: string | null }) {
  const { clenove } = useClenoveServisu(activeServiceId, !!activeServiceId);
  const [zapnuti, setZapnuti] = useState<Set<string>>(new Set());
  const [nacteno, setNacteno] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);
  const [ukladam, setUkladam] = useState<string | null>(null);

  useEffect(() => {
    if (!activeServiceId || !supabase) return;
    let zruseno = false;
    // deno-lint-ignore no-explicit-any
    void (supabase as any).from("odmeny_auto_schvaleni").select("user_id").eq("service_id", activeServiceId)
      .then(({ data, error }: { data: { user_id: string }[] | null; error: { message: string } | null }) => {
        if (zruseno) return;
        if (error) { setChyba(srozumitelnaChyba(error.message)); setNacteno(false); return; }
        setChyba(null);
        setZapnuti(new Set((data ?? []).map((r) => String(r.user_id))));
        setNacteno(true);
      });
    return () => { zruseno = true; };
  }, [activeServiceId]);

  const prepni = async (userId: string, zapnout: boolean) => {
    if (!activeServiceId || !supabase) return;
    setUkladam(userId);
    // deno-lint-ignore no-explicit-any
    const tab = (supabase as any).from("odmeny_auto_schvaleni");
    const { error } = zapnout
      ? await tab.upsert({ service_id: activeServiceId, user_id: userId }, { onConflict: "service_id,user_id", ignoreDuplicates: true })
      : await tab.delete().eq("service_id", activeServiceId).eq("user_id", userId);
    setUkladam(null);
    if (error) { showToast(`Uložení selhalo: ${error.message}`, "error"); return; }
    setZapnuti((s) => {
      const n = new Set(s);
      if (zapnout) n.add(userId); else n.delete(userId);
      return n;
    });
  };

  // Majitel a správce mají své ruční odměny schválené vždy – přepínač u nich nedává smysl.
  const clenoveBezSpravcu = clenove.filter((c) => c.role !== "owner" && c.role !== "admin");

  return (
    <Card>
      <div data-tour="odmeny-auto-schvaleni">
        <CardHeader
          title="Ruční odměny bez schvalování"
          description="Komu zaškrtnete, tomu se ručně přidaná odměna rovnou schválí (v přehledu se štítkem „schváleno automaticky“). Ostatním čeká, dokud ji neschválíte na stránce Odměny."
        />
        {chyba && <div style={{ fontSize: 13, color: "var(--muted)" }}>Nepodařilo se načíst: {chyba}</div>}
        {!chyba && clenoveBezSpravcu.length === 0 && <div style={{ fontSize: 13, color: "var(--muted)" }}>V týmu zatím nejsou členové bez role správce.</div>}
        <div style={{ display: "grid", gap: 6 }}>
          {clenoveBezSpravcu.map((c) => (
            <label key={c.userId} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
              <input type="checkbox" checked={zapnuti.has(c.userId)} disabled={!nacteno || ukladam === c.userId} onChange={(e) => void prepni(c.userId, e.target.checked)} />
              <span>{c.jmeno}</span>
            </label>
          ))}
        </div>
      </div>
    </Card>
  );
}
