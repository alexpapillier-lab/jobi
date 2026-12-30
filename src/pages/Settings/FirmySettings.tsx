import { UpozorneniNaUcet } from "../../components/UpozorneniNaUcet";
import { useState } from "react";
import { Button, Card, Pill } from "../../components/ui";
import { SectionHeading } from "../../components/SectionHeading";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EditIcon, PlusIcon, TrashIcon } from "../../components/icons";
import { showToast } from "../../components/Toast";
import { useIsNarrow } from "../../hooks/useIsNarrow";
import { archivujFirmu, chybyFirmy, normalizujKodFirmy, prefixFaktury, smazFirmu, ulozFirmu, useFirmy, type Firma, type FirmaInput } from "../../lib/firmy";
import { FieldLabel, TextInput } from "../../lib/settingsUi";
import { PravidlaFiremSettings } from "./PravidlaFiremSettings";
import { ObratFiremSettings } from "./ObratFiremSettings";
import { datumText } from "../../i18n/format";
import { tr } from "../../i18n/preklad";

function prazdna(): FirmaInput {
  return { nazev: "", kod: "", ico: "", dic: "", adresaUlice: "", adresaMesto: "", adresaPsc: "", email: "", telefon: "", bankAccount: "", iban: "", swift: "", platnaOd: "", zapisRejstrik: "", platceDph: false };
}

function doFormulare(f: Firma): FirmaInput {
  const { serviceId: _s, ...zbytek } = f;
  return zbytek;
}

/**
 * Nastavení → Firma → Firmy (více IČO). Hlavní firma jsou Údaje firmy; tady
 * se přidávají další, které se pak volí u zakázky. Doklady zakázky (zakázkový
 * list, záruční list, reklamace, faktura, QR platba, portál) vyjdou na firmu
 * zakázky. Firmu s doklady nejde smazat, jen archivovat.
 */
export function FirmySettings({ activeServiceId, hlavniFirma }: { activeServiceId: string; hlavniFirma: { nazev: string; ico: string } }) {
  const narrow = useIsNarrow();
  const { firmy, nacteno, obnov } = useFirmy(activeServiceId);
  const [editace, setEditace] = useState<FirmaInput | null>(null);
  const [chyby, setChyby] = useState<ReturnType<typeof chybyFirmy>>({});
  const [ukladam, setUkladam] = useState(false);
  const [smazat, setSmazat] = useState<Firma | null>(null);
  const rok = new Date().getFullYear();

  const uloz = async () => {
    if (!editace) return;
    const c = chybyFirmy(editace, firmy.filter((f) => f.id !== editace.id).map((f) => f.kod));
    setChyby(c);
    if (Object.keys(c).length > 0) return;
    setUkladam(true);
    const r = await ulozFirmu(activeServiceId, { ...editace, poradi: editace.poradi ?? firmy.length });
    setUkladam(false);
    if (r.error) { showToast(r.error, "error"); return; }
    showToast(editace.id ? tr("Firma uložena") : tr("Firma přidána"), "success");
    setEditace(null);
    obnov();
  };

  const prepniArchiv = async (f: Firma) => {
    const r = await archivujFirmu(f.id, !f.archivovana);
    if (r.error) showToast(r.error, "error");
    else { showToast(f.archivovana ? tr("Firma je zase k výběru.") : tr("Firma archivovaná – k novým zakázkám už nejde vybrat."), "success"); obnov(); }
  };

  const odstran = async () => {
    if (!smazat) return;
    const r = await smazFirmu(smazat.id);
    setSmazat(null);
    if (r.error) showToast(r.error, "error");
    else { showToast(tr("Firma smazána."), "success"); obnov(); }
  };

  const pole = (klic: keyof FirmaInput, label: string, extra: { placeholder?: string; type?: string; poznamka?: string; chyba?: string } = {}) => (
    <div>
      <FieldLabel>{label}</FieldLabel>
      <TextInput
        type={extra.type}
        value={String(editace?.[klic] ?? "")}
        onChange={(e) => editace && setEditace({ ...editace, [klic]: klic === "kod" ? normalizujKodFirmy(e.target.value) : e.target.value })}
        placeholder={extra.placeholder}
        style={{ width: "100%", ...(extra.chyba ? { borderColor: "var(--danger)" } : {}) }}
      />
      {extra.chyba ? <div style={{ color: "var(--danger-text)", fontSize: "var(--text-xs)", marginTop: 4 }}>{extra.chyba}</div>
        : extra.poznamka ? <div style={{ color: "var(--muted)", fontSize: "var(--text-xs)", marginTop: 4 }}>{extra.poznamka}</div> : null}
    </div>
  );

  const radek: React.CSSProperties = { display: "flex", alignItems: narrow ? "stretch" : "center", flexDirection: narrow ? "column" : "row", gap: 10, padding: "10px 12px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--panel-2)" };

  return (
    <>
      <Card>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div style={{ minWidth: 0, flex: "1 1 320px" }}>
            <SectionHeading size="sm">{tr("Firmy")}</SectionHeading>
            <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", marginTop: "calc(-1 * var(--space-2))", lineHeight: 1.5 }}>
              {tr("Když zakázky vyřizuje víc firem (víc IČO), přidejte je tady. U zakázky pak vyberete firmu a všechny její doklady – zakázkový list, záruční list, reklamace, faktura, QR platba i zákaznický portál – vyjdou na ni. Zakázky bez vybrané firmy patří hlavní firmě z Údajů firmy.")}
            </div>
          </div>
          <Button data-tour="firmy-pridat" variant="primary" icon={<PlusIcon size={14} />} onClick={() => { setChyby({}); setEditace(prazdna()); }}>
            {tr("Přidat firmu")}
          </Button>
        </div>

        <div data-tour="firmy-seznam" style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 16 }}>
          <div style={radek}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontWeight: 700, color: "var(--text)" }}>{hlavniFirma.nazev || tr("Hlavní firma")}</span>
                <Pill color="var(--accent-citelny, var(--accent))">{tr("Hlavní")}</Pill>
              </div>
              <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", marginTop: 2 }}>
                {[...(hlavniFirma.ico ? [tr("IČO {ico}", { ico: hlavniFirma.ico })] : []), tr("údaje se mění v Údaje firmy"), tr("faktury {cislo}", { cislo: `${prefixFaktury("FV", null)}${rok}-0001` })].join(" · ")}
              </div>
            </div>
          </div>
          {!nacteno && firmy.length === 0 && <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)" }}>{tr("Načítání…")}</div>}
          {firmy.map((f) => (
            <div key={f.id} data-testid="firma-radek" style={{ ...radek, opacity: f.archivovana ? 0.85 : 1 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontWeight: 700, color: "var(--text)" }}>{f.nazev}</span>
                  <Pill>{f.kod}</Pill>
                  {f.archivovana && <Pill>{tr("Archivovaná")}</Pill>}
                </div>
                <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", marginTop: 2, display: "flex", gap: 10, flexWrap: "wrap" }}>
                  <span>{f.ico ? tr("IČO {ico}", { ico: f.ico }) : tr("bez IČO")}</span>
                  <span>{f.platceDph ? tr("plátce DPH") : tr("neplátce DPH")}</span>
                  {!f.zapisRejstrik.trim() && <span style={{ color: "var(--warning-text)" }}>{tr("bez zápisu v rejstříku")}</span>}
                  {(f.bankAccount || f.iban) ? <span>{tr("vlastní účet")}</span> : <span style={{ color: "var(--warning-text)" }}>{tr("bez účtu – QR platba se neukáže")}</span>}
                  {f.platnaOd && <span>{tr("od {datum}", { datum: datumText(new Date(f.platnaOd), { day: "numeric", month: "numeric", year: "numeric" }) })}</span>}
                  <span>{tr("faktury {cislo}", { cislo: `${prefixFaktury("FV", f)}${rok}-0001` })}</span>
                </div>
              </div>
              <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                <Button size="sm" variant="soft" icon={<EditIcon size={13} />} onClick={() => { setChyby({}); setEditace(doFormulare(f)); }}>{tr("Upravit")}</Button>
                <Button size="sm" variant="soft" onClick={() => void prepniArchiv(f)}>{f.archivovana ? tr("Obnovit", undefined, "z archivu") : tr("Archivovat")}</Button>
                <Button size="sm" variant="soft" iconOnly aria-label={tr("Smazat firmu")} title={tr("Smazat firmu (jen bez dokladů)")} icon={<TrashIcon size={13} />} onClick={() => setSmazat(f)} />
              </div>
            </div>
          ))}
        </div>
      </Card>

      {editace && (
        <Card data-tour="firmy-formular">
          <SectionHeading size="sm">{editace.id ? tr("Upravit firmu") : tr("Nová firma")}</SectionHeading>
          <div style={{ display: "grid", gap: 14 }}>
            <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : "2fr 1fr", gap: 14 }}>
              {pole("nazev", tr("Název firmy *"), { placeholder: tr("Opravy Dyson s.r.o."), chyba: chyby.nazev })}
              {pole("kod", tr("Zkratka *"), { placeholder: "B", chyba: chyby.kod, poznamka: tr("Do čísla faktury: {cislo}", { cislo: `${prefixFaktury("FV", { kod: editace.kod || "B" })}${rok}-0001` }) })}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : "1fr 1fr 1fr", gap: 14 }}>
              {pole("ico", tr("IČO"), { chyba: chyby.ico })}
              <div>
                {pole("dic", tr("DIČ"), { placeholder: editace.platceDph ? tr("CZ…") : tr("Neplátce – na doklad nejde") })}
                <label style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6, fontSize: 13, color: "var(--text)", cursor: "pointer" }}>
                  <input type="checkbox" aria-label={tr("Plátce DPH")} checked={editace.platceDph} onChange={(e) => setEditace({ ...editace, platceDph: e.target.checked })} />
                  {tr("Plátce DPH")}
                </label>
              </div>
              <div>
                <FieldLabel>{tr("Platí od")}</FieldLabel>
                <TextInput type="date" value={editace.platnaOd} onChange={(e) => setEditace({ ...editace, platnaOd: e.target.value })} style={{ width: "100%" }} />
              </div>
            </div>
            {pole("zapisRejstrik", tr("Zápis v rejstříku"), { placeholder: tr("zapsaná v obchodním rejstříku vedeném Krajským soudem v …, oddíl C, vložka …"), poznamka: tr("U s.r.o. je na faktuře povinný; u fyzické osoby „zapsán v živnostenském rejstříku“. Tiskne se na dokladech této firmy.") })}
            {!editace.platceDph && <div style={{ color: "var(--muted)", fontSize: 12, marginTop: -6 }}>{tr("Neplátce DPH: doklady firmy budou bez DIČ a bez rekapitulace DPH, s textem „Nejsme plátci DPH“.")}</div>}
            {pole("adresaUlice", tr("Sídlo – ulice a číslo"), { placeholder: tr("Prázdné = adresa pobočky") })}
            <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : "2fr 1fr", gap: 14 }}>
              {pole("adresaMesto", tr("Město"))}
              {pole("adresaPsc", tr("PSČ"))}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : "1fr 1fr", gap: 14 }}>
              {pole("telefon", tr("Telefon"), { type: "tel", placeholder: tr("Prázdné = telefon pobočky") })}
              {pole("email", tr("E-mail"), { type: "email", placeholder: tr("Prázdné = e-mail pobočky") })}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : "1fr 1fr 1fr", gap: 14 }}>
              {pole("bankAccount", tr("Číslo účtu"), { placeholder: "123456789/0100" })}
              {pole("iban", "IBAN", { placeholder: tr("CZ…") })}
              {pole("swift", "SWIFT")}
            </div>
            <UpozorneniNaUcet ucet={editace.bankAccount} iban={editace.iban} />
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <Button variant="soft" onClick={() => setEditace(null)} disabled={ukladam}>{tr("Zrušit")}</Button>
              <Button data-tour="firmy-ulozit" variant="primary" onClick={() => void uloz()} disabled={ukladam}>{ukladam ? tr("Ukládám…") : tr("Uložit firmu")}</Button>
            </div>
          </div>
        </Card>
      )}

      {firmy.length > 0 && <PravidlaFiremSettings activeServiceId={activeServiceId} firmy={firmy} nazevHlavni={hlavniFirma.nazev} />}
      {firmy.length > 0 && <ObratFiremSettings activeServiceId={activeServiceId} firmy={firmy} nazevHlavni={hlavniFirma.nazev} />}

      <ConfirmDialog
        open={!!smazat}
        title={tr("Smazat firmu?")}
        message={smazat ? tr("Firma „{nazev}“ se smaže. Jde to jen u firmy bez zakázek a dokladů – jinak ji archivujte.", { nazev: smazat.nazev }) : ""}
        confirmLabel={tr("Smazat")}
        variant="danger"
        onConfirm={() => void odstran()}
        onCancel={() => setSmazat(null)}
      />
    </>
  );
}
