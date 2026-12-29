import { vsechnyRadky } from "../../../supabase/functions/_shared/vsechnyRadky";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { showToast } from "../../components/Toast";
import { Card, ColorField, Field, Input, Segmented, Select, Switch, Textarea } from "../../components/ui";
import { useRegisterUnsaved } from "./hooks/useUnsavedGuard";
import { ulozZmenuCasti } from "../../lib/serviceSettingsSync";
import { nastaveniFormulare } from "../../../supabase/functions/_shared/objednavky";
import { nastaveniZConfigu } from "../../../supabase/functions/_shared/rezervaceServis";
import { sestavKatalog, type VerejnyKatalog } from "../../../supabase/functions/_shared/verejnyKatalog";
import {
  AKCENT_SABLONY, MAX, NAZVY_SABLON, NAZVY_SEKCI, SABLONY, adresaWebu, jeBarva, normalizujWeb, prekazkaAdresyWebu, profilWebu,
  type PismoNadpisu, type ProfilWebu, type RadekPobocky, type SekceWebu, type WebNastaveni,
} from "../../../supabase/functions/_shared/webServisu/nastaveni";
import { vykresliWeb } from "../../../supabase/functions/_shared/webServisu/vykresli";
import { HlavickaKarty, OdkazTlacitko, Stav, Tlacitko, stylChyba, stylPopis } from "./apiNastaveniUi";
import { tr, trD, trText } from "../../i18n/preklad";
import { vetaServeru } from "../../lib/vetyServeru";

type Zarizeni = "pocitac" | "telefon";
const SIRKA: Record<Zarizeni, number> = { pocitac: 1200, telefon: 390 };
const VYSKA_NAHLEDU = 620;
const PRAZDNY_KATALOG: VerejnyKatalog = sestavKatalog({}, [], [], [], []);

const PISMA: { value: PismoNadpisu; label: string }[] = [
  { value: "sablona", label: trText("Podle šablony") },
  { value: "bezpatkove", label: trText("Bezpatkové") },
  { value: "patkove", label: trText("Patkové") },
  { value: "technicke", label: trText("Technické") },
];

/**
 * Nastavení → Jobi Web a API → Web servisu.
 *
 * Hotový web servisu na adrese <adresa servisu>.appjobi.com. Vlevo nastavení,
 * vpravo náhled – skládá ho stejná funkce (`vykresliWeb`), kterou veřejný web
 * vykresluje edge funkce public-site, takže náhled odpovídá výsledku. Ukládá
 * se výslovně tlačítkem; dokud servis web nezveřejní, adresa vrací 404.
 */
export function WebServisu({ activeServiceId, slug, config, onConfig, maFormular, onNastavitAdresu }: {
  activeServiceId: string | null;
  slug: string | null;
  config: Record<string, unknown> | null;
  onConfig: (c: Record<string, unknown> | null) => void;
  maFormular: boolean;
  onNastavitAdresu: () => void;
}) {
  const ulozene = useMemo(() => normalizujWeb(config?.web), [config]);
  const [web, setWeb] = useState<WebNastaveni>(ulozene);
  const [akcentText, setAkcentText] = useState(ulozene.akcent ?? "");
  const [ukladam, setUkladam] = useState(false);
  const [zarizeni, setZarizeni] = useState<Zarizeni>("pocitac");
  const [data, setData] = useState<{ profil: ProfilWebu; katalog: VerejnyKatalog } | null>(null);
  const [chybaDat, setChybaDat] = useState(false);

  useEffect(() => { setWeb(ulozene); setAkcentText(ulozene.akcent ?? ""); }, [ulozene]);

  // Podklady náhledu: stejné dotazy jako public-site, jen přes přihlášeného uživatele.
  useEffect(() => {
    if (!activeServiceId || !supabase) return;
    let zruseno = false;
    (async () => {
      const db = supabase as any;
      const [servis, pobocky, znacky, kategorie, modely, opravy] = await Promise.all([
        db.from("services").select("name, vat_payer, default_vat_rate, prices_include_vat").eq("id", activeServiceId).maybeSingle(),
        db.from("branches").select("name, address_street, address_city, address_zip, phone, email, opening_hours, is_default")
          .eq("service_id", activeServiceId).order("is_default", { ascending: false }).order("order_index").order("id"),
        db.from("device_brands").select("id, name").eq("service_id", activeServiceId).eq("public_visible", true).order("name").order("id"),
        db.from("device_categories").select("id, brand_id, name").eq("service_id", activeServiceId).eq("public_visible", true).order("order_index").order("id"),
        vsechnyRadky<any>((od, po) => db.from("device_models").select("id, category_id, name").eq("service_id", activeServiceId).eq("public_visible", true).order("order_index").order("id").range(od, po)),
        vsechnyRadky<any>((od, po) => db.from("repairs").select("id, name, price, estimated_time, details, model_ids, public_hidden_model_ids, model_order")
          .eq("service_id", activeServiceId).eq("public_visible", true).order("order_index").order("id").range(od, po)),
      ]);
      if (zruseno) return;
      const selhalo = [servis, pobocky, znacky, kategorie, modely, opravy].some((r) => r.error);
      setChybaDat(selhalo);
      setData({
        profil: profilWebu(servis.data?.name, config ?? {}, (pobocky.data ?? []) as RadekPobocky[]),
        katalog: selhalo ? PRAZDNY_KATALOG : sestavKatalog(servis.data ?? {}, znacky.data ?? [], kategorie.data ?? [], modely.data ?? [], opravy.data ?? []),
      });
    })();
    return () => { zruseno = true; };
    // Config se tu čte jen kvůli kontaktům firmy; uložení webu je nemění.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeServiceId]);

  const formularZapnuty = maFormular && nastaveniFormulare((config?.objednavky as Record<string, unknown> | undefined)?.formular).zapnuto;
  const rezervaceZapnute = nastaveniZConfigu(config?.rezervace).zapnuto;
  const prekazka = vetaServeru(prekazkaAdresyWebu(slug));
  const adresa = slug && !prekazka ? adresaWebu(slug) : null;

  // Náhled se překresluje se zpožděním, ať při psaní neproblikává.
  const [html, setHtml] = useState("");
  useEffect(() => {
    if (!data) return;
    const t = setTimeout(() => {
      setHtml(vykresliWeb({
        profil: data.profil,
        web: normalizujWeb(web),
        katalog: data.katalog,
        adresa: adresa ?? "https://vase-adresa.appjobi.com",
        objednavkaSkript: formularZapnuty ? "nahled" : null,
        rezervaceSkript: rezervaceZapnute ? "nahled" : null,
        fonty: "https://appjobi.com/fonts/",
        nahled: true,
      }));
    }, 250);
    return () => clearTimeout(t);
  }, [data, web, adresa, formularZapnuty, rezervaceZapnute]);

  const zmeneno = JSON.stringify(normalizujWeb(web)) !== JSON.stringify(ulozene);
  const uprav = (zmena: Partial<WebNastaveni>) => setWeb((w) => ({ ...w, ...zmena }));

  const zahod = () => { setWeb(ulozene); setAkcentText(ulozene.akcent ?? ""); };
  // Rozepsané texty webu se při přepnutí sekce nesmí tiše zahodit.
  useRegisterUnsaved({ dirty: zmeneno, save: async () => { if (!(await uloz())) throw new Error(tr("Změny se neuložily.")); }, discard: zahod });

  async function uloz() {
    if (!activeServiceId || config === null) return false;
    if (akcentText.trim() && !jeBarva(akcentText.trim())) {
      showToast(tr("Barva musí být ve tvaru #rrggbb, třeba #ff4f1a."), "error");
      return false;
    }
    const cisty = normalizujWeb(web);
    if (cisty.zverejneno && prekazka) {
      showToast(prekazka, "error");
      return false;
    }
    setUkladam(true);
    const { error, hodnota } = await ulozZmenuCasti(activeServiceId, "web", ulozene, cisty);
    setUkladam(false);
    if (error) {
      showToast(tr("Uložení se nepovedlo: {error}", { error }), "error");
      return false;
    }
    onConfig({ ...config, web: hodnota ?? cisty });
    showToast(cisty.zverejneno ? tr("Uloženo. Na webu se změna projeví do pěti minut.") : tr("Uloženo. Web zatím není zveřejněný."), "success");
    return true;
  }

  function posun(k: SekceWebu, o: -1 | 1) {
    const i = web.poradi.indexOf(k);
    const j = i + o;
    if (i < 0 || j < 0 || j >= web.poradi.length) return;
    const poradi = [...web.poradi];
    [poradi[i], poradi[j]] = [poradi[j], poradi[i]];
    uprav({ poradi });
  }

  const upravOtazku = (i: number, zmena: Partial<{ q: string; a: string }>) =>
    uprav({ faq: web.faq.map((o, x) => (x === i ? { ...o, ...zmena } : o)) });

  if (config === null) {
    return <Card><div style={{ color: stylChyba, fontSize: 13 }}>{tr("Nastavení servisu se nepodařilo načíst, web teď nejde upravit. Zkuste stránku načíst znovu.")}</div></Card>;
  }

  const stav = ulozene.zverejneno && !prekazka
    ? <Stav druh="ok">{tr("Zveřejněný")}</Stav>
    : ulozene.zverejneno ? <Stav druh="pozor">{tr("Chybí adresa")}</Stav> : <Stav druh="vypnuto">{tr("Nezveřejněný")}</Stav>;

  return (
    <div style={{ display: "grid", gap: "var(--space-4)", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 380px), 1fr))", alignItems: "start" }}>
      <div style={{ display: "grid", gap: "var(--space-4)" }}>
        <Card>
          <HlavickaKarty
            title={tr("Web servisu")}
            description={tr("Hotový web s vaším ceníkem, kontakty a objednávkou opravy. Ceník a kontakty se berou z jobi – co změníte tam, změní se i na webu.")}
            right={stav}
          />
          {prekazka ? (
            <div style={{ fontSize: 13, color: "var(--warning-text)", lineHeight: 1.6, marginBottom: 10 }}>
              {prekazka}{" "}
              <button type="button" onClick={onNastavitAdresu} style={{ border: 0, background: "none", color: "var(--accent-pismo, var(--accent))", cursor: "pointer", padding: 0, font: "inherit", fontWeight: 600 }}>{tr("Otevřít Přehled")}</button>
            </div>
          ) : (
            <p style={stylPopis}>
              {tr("Adresa webu:")} <strong style={{ color: "var(--text)" }}>{adresa}</strong>
            </p>
          )}
          <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14, fontWeight: 600, cursor: "pointer" }}>
            <Switch checked={web.zverejneno} onChange={(e) => uprav({ zverejneno: e.target.checked })} disabled={!!prekazka && !web.zverejneno} />
            {tr("Zveřejnit web")}
          </label>
          <p style={{ ...stylPopis, margin: "8px 0 0" }}>
            {tr("Zveřejněním bude na internetu vidět název servisu, telefon, e-mail, adresy a otevírací doby poboček a veřejný ceník. Dokud web nezveřejníte, adresa nic neukazuje.")}
          </p>
          {ulozene.zverejneno && adresa ? <div style={{ marginTop: 10 }}><OdkazTlacitko href={adresa}>{tr("Otevřít web")}</OdkazTlacitko></div> : null}
        </Card>

        <Card>
          <HlavickaKarty title={tr("Vzhled")} description={tr("Šablona určuje rozvržení a celkový dojem; barvu, tvar tlačítek a písmo nadpisů si doladíte.")} />
          <div style={{ display: "grid", gap: "var(--space-3)" }}>
            <Field label={tr("Šablona")} hint={trD(NAZVY_SABLON[web.sablona].popis)}>
              <Segmented
                value={web.sablona}
                options={SABLONY.map((s) => ({ value: s, label: trD(NAZVY_SABLON[s].nazev) }))}
                onChange={(sablona) => uprav({ sablona })}
                ariaLabel={tr("Šablona webu")}
              />
            </Field>
            <Field label={tr("Hlavní barva")} hint={tr("Prázdné pole = barva šablony.")}>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <ColorField
                  value={akcentText}
                  fallback={AKCENT_SABLONY[web.sablona]}
                  ariaLabel={tr("Hlavní barva webu")}
                  onChange={(hex) => { setAkcentText(hex); uprav({ akcent: jeBarva(hex) ? hex.toLowerCase() : null }); }}
                />
                {akcentText ? <Tlacitko onClick={() => { setAkcentText(""); uprav({ akcent: null }); }}>{tr("Barva šablony")}</Tlacitko> : null}
              </div>
            </Field>
            <Field label={tr("Zaoblení rohů: {rohy} px", { rohy: web.rohy })}>
              {({ id }) => <input id={id} type="range" min={0} max={20} step={1} value={web.rohy} onChange={(e) => uprav({ rohy: Number(e.target.value) })} style={{ width: "100%" }} />}
            </Field>
            <Field label={tr("Písmo nadpisů")}>
              {({ id }) => (
                <Select id={id} value={web.pismo} onChange={(e) => uprav({ pismo: e.target.value as PismoNadpisu })}>
                  {PISMA.map((p) => <option key={p.value} value={p.value}>{trD(p.label)}</option>)}
                </Select>
              )}
            </Field>
          </div>
        </Card>

        <Card>
          <HlavickaKarty title={tr("Texty")} description={tr("Prázdná pole doplní jobi z názvu a města servisu.")} />
          <div style={{ display: "grid", gap: "var(--space-3)" }}>
            <Field label={tr("Čím se zabýváte")} hint={tr("Krátce, třeba „Servis telefonů a tabletů“.")}>
              {({ id }) => <Input id={id} value={web.obor} maxLength={MAX.obor} onChange={(e) => uprav({ obor: e.target.value })} />}
            </Field>
            <Field label={tr("Hlavní nadpis")}>
              {({ id }) => <Input id={id} value={web.nadpis} maxLength={MAX.nadpis} onChange={(e) => uprav({ nadpis: e.target.value })} />}
            </Field>
            <Field label={tr("Text pod nadpisem")}>
              {({ id }) => <Textarea id={id} rows={3} value={web.podtitul} maxLength={MAX.podtitul} onChange={(e) => uprav({ podtitul: e.target.value })} />}
            </Field>
            <Field label={tr("O nás")} hint={tr("Bez textu se sekce O nás na webu neukáže.")}>
              {({ id }) => <Textarea id={id} rows={5} value={web.onas} maxLength={MAX.onas} onChange={(e) => uprav({ onas: e.target.value })} />}
            </Field>
          </div>
        </Card>

        <Card>
          <HlavickaKarty title={tr("Časté otázky")} description={tr("Otázka se na webu ukáže, jen když má i odpověď.")} />
          <div style={{ display: "grid", gap: "var(--space-3)" }}>
            {web.faq.map((o, i) => (
              <div key={i} style={{ display: "grid", gap: 6, paddingBottom: "var(--space-3)", borderBottom: "1px solid var(--border)" }}>
                <Input value={o.q} maxLength={MAX.otazka} placeholder={tr("Otázka")} aria-label={tr("Otázka {i}", { i: i + 1 })} onChange={(e) => upravOtazku(i, { q: e.target.value })} />
                <Textarea rows={2} value={o.a} maxLength={MAX.odpoved} placeholder={tr("Odpověď")} aria-label={tr("Odpověď {i}", { i: i + 1 })} onChange={(e) => upravOtazku(i, { a: e.target.value })} />
                <div><Tlacitko onClick={() => uprav({ faq: web.faq.filter((_, x) => x !== i) })}>{tr("Odebrat")}</Tlacitko></div>
              </div>
            ))}
            {web.faq.length < MAX.otazek ? <div><Tlacitko onClick={() => uprav({ faq: [...web.faq, { q: "", a: "" }] })}>{tr("Přidat otázku")}</Tlacitko></div> : null}
          </div>
        </Card>

        <Card>
          <HlavickaKarty title={tr("Sekce a pořadí")} description={tr("Úvod a patička jsou na webu vždy.")} />
          <div style={{ display: "grid", gap: 6 }}>
            {web.poradi.map((k, i) => (
              <div key={k} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <Switch checked={web.sekce[k]} onChange={(e) => uprav({ sekce: { ...web.sekce, [k]: e.target.checked } })} aria-label={trD(NAZVY_SEKCI[k])} />
                <span style={{ flex: 1, fontSize: 14 }}>{trD(NAZVY_SEKCI[k])}</span>
                <Tlacitko onClick={() => posun(k, -1)} disabled={i === 0}><span aria-label={tr("Posunout {sekce} výš", { sekce: trD(NAZVY_SEKCI[k]) })}>↑</span></Tlacitko>
                <Tlacitko onClick={() => posun(k, 1)} disabled={i === web.poradi.length - 1}><span aria-label={tr("Posunout {sekce} níž", { sekce: trD(NAZVY_SEKCI[k]) })}>↓</span></Tlacitko>
              </div>
            ))}
          </div>
          <p style={{ ...stylPopis, margin: "12px 0 0" }}>
            {formularZapnuty && rezervaceZapnute
              ? tr("Zákazník si na webu vybere: přijde osobně a zvolí termín (vaše online rezervace), nebo pošle objednávku formulářem.")
              : formularZapnuty
                ? tr("Objednává se formulářem objednávky. Když zapnete online rezervace (Komunikace se zákazníkem), přibude i výběr termínu.")
                : rezervaceZapnute
                  ? tr("Objednává se výběrem termínu z vašich online rezervací. Formulář objednávky (i pro zaslání poštou) zapnete v záložce Na váš web.")
                  : tr("Objednat na webu teď nejde: formulář objednávky i online rezervace máte vypnuté. Web ukazuje ceník a kontakty.")}
          </p>
        </Card>

        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", position: "sticky", bottom: 0, padding: "10px 0", background: "var(--bg)" }}>
          <Tlacitko hlavni onClick={() => void uloz()} disabled={!zmeneno || ukladam}>{ukladam ? tr("Ukládám…") : tr("Uložit web")}</Tlacitko>
          {zmeneno ? <Tlacitko onClick={zahod} disabled={ukladam}>{tr("Zahodit změny")}</Tlacitko> : null}
          {zmeneno ? <span style={{ fontSize: 13, color: "var(--muted)" }}>{tr("Neuložené změny")}</span> : null}
        </div>
      </div>

      <div style={{ position: "sticky", top: 12, display: "grid", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <div style={{ fontWeight: 800, fontSize: "var(--text-sm)" }}>{tr("Náhled")}</div>
          <Segmented
            value={zarizeni}
            options={[{ value: "pocitac", label: tr("Počítač") }, { value: "telefon", label: tr("Telefon") }]}
            onChange={setZarizeni}
            ariaLabel={tr("Šířka náhledu")}
          />
        </div>
        <Nahled html={html} sirka={SIRKA[zarizeni]} />
        {chybaDat ? <div style={{ fontSize: 12, color: stylChyba }}>{tr("Ceník se pro náhled nepodařilo načíst.")}</div> : null}
        <div style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.5 }}>
          {tr("Náhled ukazuje i neuložené změny. Hledání v ceníku, formulář objednávky a rezervace v něm nefungují.")}
        </div>
      </div>
    </div>
  );
}

/** Stránka v rámu bez skriptů, zmenšená na šířku sloupce. */
function Nahled({ html, sirka }: { html: string; sirka: number }) {
  const obal = useRef<HTMLDivElement>(null);
  const [mista, setMista] = useState(0);
  useEffect(() => {
    const el = obal.current;
    if (!el) return;
    const meric = new ResizeObserver(() => setMista(el.clientWidth));
    meric.observe(el);
    setMista(el.clientWidth);
    return () => meric.disconnect();
  }, []);
  const meritko = mista > 0 ? Math.min(1, mista / sirka) : 1;
  return (
    <div ref={obal} style={{ height: VYSKA_NAHLEDU, overflow: "hidden", border: "1px solid var(--border)", borderRadius: 12, background: "var(--panel-2)" }}>
      {html ? (
        <iframe
          title={tr("Náhled webu servisu")}
          sandbox=""
          srcDoc={html}
          style={{
            width: sirka, height: VYSKA_NAHLEDU / meritko, border: 0, display: "block", background: "#fff",
            transform: `scale(${meritko})`, transformOrigin: "0 0", marginLeft: Math.max(0, (mista - sirka * meritko) / 2),
          }}
        />
      ) : (
        <div style={{ padding: 20, color: "var(--muted)", fontSize: 13 }}>{tr("Načítám náhled…")}</div>
      )}
    </div>
  );
}
