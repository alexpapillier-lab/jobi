import { useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { useServiceVat, VYCHOZI_DPH } from "../../hooks/useServiceVat";
import { Card } from "../../lib/settingsUi";
import { Input, SettingRow, SettingRows, UnsavedBar } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { useRegisterUnsaved } from "./hooks/useUnsavedGuard";

/**
 * Nastavení DPH pro servis (sekce Fakturace a DPH).
 *
 * Ukládá se do tabulky services, ne do companyData v localStorage –
 * potřebuje to znát i dokument a veřejné API, ne jen tenhle prohlížeč.
 * Adresa servisu (public_slug) se nastavuje jen v Jobi Web a API.
 * Zápis je omezený sloupcovým GRANTem (migrace 20260902240000), takže
 * odsud nejde přepsat nic jiného než tyhle hodnoty.
 *
 * Ukládání: jedna lišta „Neuložené změny“ místo tlačítka pod formulářem
 * (stejné pravidlo jako u ostatních vícepolních formulářů v Nastavení).
 */
type Draft = { platce: boolean; sazba: string; cenySDph: boolean };

const stejne = (a: Draft, b: Draft) =>
  a.platce === b.platce && a.sazba.trim() === b.sazba.trim() && a.cenySDph === b.cenySDph;

export function DphNastaveni({ activeServiceId }: { activeServiceId: string | null }) {
  const ulozene = useServiceVat(activeServiceId);
  const [draft, setDraft] = useState<Draft>({
    platce: VYCHOZI_DPH.vatPayer, sazba: String(VYCHOZI_DPH.defaultVatRate), cenySDph: VYCHOZI_DPH.pricesIncludeVat,
  });
  const [snapshot, setSnapshot] = useState<Draft>(draft);
  const [uklada, setUklada] = useState(false);

  // Načtené hodnoty = nový výchozí stav i snímek pro porovnání.
  useEffect(() => {
    if (ulozene.loading) return;
    const nacteno: Draft = {
      platce: ulozene.vatPayer,
      sazba: String(ulozene.defaultVatRate),
      cenySDph: ulozene.pricesIncludeVat,
    };
    setDraft(nacteno);
    setSnapshot(nacteno);
  }, [ulozene.loading, ulozene.vatPayer, ulozene.defaultVatRate, ulozene.pricesIncludeVat]);

  const dirty = useMemo(() => !stejne(draft, snapshot), [draft, snapshot]);

  const uloz = async () => {
    if (!activeServiceId || !supabase) return;
    /* Když se nastavení nepodařilo načíst, jsou ve formuláři výchozí hodnoty
       (plátce, 21 %, ceny s DPH) – uložením by se z neplátce stal plátce
       a promítlo by se to do každé další faktury. */
    if (ulozene.chyba) {
      showToast("Nastavení se nepodařilo načíst, proto ho teď nejde uložit. Zkuste to za chvíli.", "error");
      throw new Error("Nastavení DPH není načtené.");
    }
    const cislo = Number(String(draft.sazba).replace(",", "."));
    if (!Number.isFinite(cislo) || cislo < 0 || cislo > 100) {
      showToast("Sazba DPH musí být mezi 0 a 100.", "error");
      throw new Error("Sazba DPH musí být mezi 0 a 100.");
    }
    setUklada(true);
    const { data: zmenene, error } = await supabase
      .from("services")
      .update({
        vat_payer: draft.platce,
        default_vat_rate: cislo,
        prices_include_vat: draft.cenySDph,
      } as never)
      .eq("id", activeServiceId)
      .select("id");
    setUklada(false);
    if (error) {
      showToast(`Uložení selhalo: ${error.message}`, "error");
      throw error;
    }
    // Odmítnutou změnu databáze nehlásí jako chybu – jen nic nezmění.
    if (!zmenene?.length) {
      showToast("Změna se neuložila – nemáte k ní oprávnění, nebo je servis jen pro čtení.", "error");
      throw new Error("Změna se neuložila – nemáte k ní oprávnění, nebo je servis jen pro čtení.");
    }
    const ulozeno: Draft = { ...draft, sazba: String(cislo) };
    setDraft(ulozeno);
    setSnapshot(ulozeno);
    showToast("Nastavení DPH uloženo", "success");
  };

  const zahod = () => setDraft(snapshot);

  useRegisterUnsaved({ dirty, save: uloz, discard: zahod });

  return (
    <>
      <Card>
        <div style={{ fontWeight: 900, fontSize: "var(--text-base)", marginBottom: "var(--space-1)", color: "var(--text)" }}>Fakturace a DPH</div>
        <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", marginBottom: "var(--space-3)" }}>
          Určuje sazbu u nových položek faktur a co se tiskne na dokumentu.
        </div>

        <SettingRows>
          <SettingRow
            clickable
            label="Jsme plátci DPH"
            description="Když vypnuto, nové položky faktur mají sazbu 0 a na dokumentu se netiskne rekapitulace DPH, jen poznámka „Nejsme plátci DPH“."
            control={
              <input
                type="checkbox"
                checked={draft.platce}
                onChange={(e) => setDraft((d) => ({ ...d, platce: e.target.checked }))}
              />
            }
          />
          {draft.platce && (
            <SettingRow
              label="Výchozí sazba"
              description="V procentech, pro nové položky faktur."
              control={
                <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
                  <Input
                    type="text"
                    inputMode="decimal"
                    value={draft.sazba}
                    onChange={(e) => setDraft((d) => ({ ...d, sazba: e.target.value }))}
                    aria-label="Výchozí sazba DPH v procentech"
                    placeholder="21"
                    style={{ width: 88, textAlign: "right" }}
                  />
                  <span style={{ color: "var(--muted)", fontSize: "var(--text-base)" }}>%</span>
                </div>
              }
            />
          )}
          <SettingRow
            clickable
            label="Ceny v ceníku a skladu zadávám včetně DPH"
            description="Podle toho jobi dopočítá cenu bez DPH (nebo s DPH) do ceníku na vašem webu a do API."
            control={
              <input
                type="checkbox"
                checked={draft.cenySDph}
                onChange={(e) => setDraft((d) => ({ ...d, cenySDph: e.target.checked }))}
              />
            }
          />
        </SettingRows>

      </Card>
      <UnsavedBar dirty={dirty} saving={uklada} onSave={() => { uloz().catch(() => {}); }} onDiscard={zahod} />
    </>
  );
}
