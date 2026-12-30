import { UpozorneniNaUcet } from "../../components/UpozorneniNaUcet";
import { useEffect, useMemo, useState } from "react";
import { Button, Card, Pill } from "../../components/ui";
import { SectionHeading } from "../../components/SectionHeading";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EditIcon, PinIcon, PlusIcon, TrashIcon, CheckIcon } from "../../components/icons";
import { showToast } from "../../components/Toast";
import { supabase } from "../../lib/supabaseClient";
import { useIsNarrow } from "../../hooks/useIsNarrow";
import { useBranches } from "../../context/BranchContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { deleteBranch, normalizeBranchCode, saveBranch, setBranchDefault, type Branch, type BranchInput } from "../../lib/branches";
import { FieldLabel, TextInput } from "../../lib/settingsUi";
import { nactiNastaveniPpl } from "../../lib/prepravaPpl";
import { tr, trN } from "../../i18n/preklad";

type WarehouseOption = { id: string; name: string; branchId: string | null };

function emptyInput(): BranchInput {
  return {
    name: "",
    code: "",
    addressStreet: "",
    addressCity: "",
    addressZip: "",
    phone: "",
    email: "",
    openingHours: "",
    companyName: "",
    ico: "",
    dic: "",
    bankAccount: "",
    iban: "",
    defaultWarehouseId: null,
    isDefault: false,
  };
}

function toInput(b: Branch): BranchInput {
  return {
    id: b.id,
    name: b.name,
    code: b.code,
    addressStreet: b.addressStreet,
    addressCity: b.addressCity,
    addressZip: b.addressZip,
    phone: b.phone,
    email: b.email,
    openingHours: b.openingHours,
    companyName: b.companyName,
    ico: b.ico,
    dic: b.dic,
    bankAccount: b.bankAccount,
    iban: b.iban,
    defaultWarehouseId: b.defaultWarehouseId,
    isDefault: b.isDefault,
    orderIndex: b.orderIndex,
    pplSvoz: b.pplSvoz,
  };
}

function addressLine(b: Branch): string {
  return [b.addressStreet, [b.addressZip, b.addressCity].filter(Boolean).join(" ")].filter((s) => s && s.trim()).join(", ");
}

/**
 * Nastavení → Firma → Pobočky. Seznam poboček, editor a mazání.
 *
 * Pobočka doplní na dokumenty a do zákaznického portálu svou adresu,
 * telefon a e-mail (zbytek – název, IČO, banka – zůstává firemní),
 * vloží zkratku do čísla zakázky a slouží jako filtr napříč aplikací.
 */
export function BranchesSettings({ activeServiceId, abbreviation }: { activeServiceId: string; abbreviation: string }) {
  const narrow = useIsNarrow();
  const { branches, unavailable, loading, reload } = useBranches();
  // Kolik poboček má servis zaplaceno (nastavuje majitel v Owner panelu).
  const { quota } = useEntitlements(activeServiceId);
  const limit = quota("branches");
  const naLimitu = limit !== null && branches.length >= limit;
  const [editing, setEditing] = useState<BranchInput | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteFor, setDeleteFor] = useState<Branch | null>(null);
  const [warehouses, setWarehouses] = useState<WarehouseOption[]>([]);
  // Příznak svozu PPL má smysl, jen když servis přepravu PPL používá (nebo ho už má některá pobočka).
  const [pplZapnuto, setPplZapnuto] = useState<{ serviceId: string; zapnuto: boolean } | null>(null);
  useEffect(() => {
    let zruseno = false;
    if (activeServiceId) void nactiNastaveniPpl(activeServiceId).then((n) => { if (!zruseno) setPplZapnuto({ serviceId: activeServiceId, zapnuto: !!n?.zapnuto }); }, () => undefined);
    return () => { zruseno = true; };
  }, [activeServiceId]);
  const ukazatSvozPpl = (pplZapnuto?.serviceId === activeServiceId && pplZapnuto.zapnuto) || branches.some((b) => b.pplSvoz);

  useEffect(() => {
    if (!supabase || !activeServiceId) return;
    let cancelled = false;
    (async () => {
      const { data } = await (supabase!.from("inventory_warehouses") as any)
        .select("id, name, branch_id")
        .eq("service_id", activeServiceId)
        .order("order_index");
      if (cancelled || !Array.isArray(data)) return;
      setWarehouses(data.map((w: any) => ({ id: String(w.id), name: String(w.name), branchId: typeof w.branch_id === "string" ? w.branch_id : null })));
    })();
    return () => { cancelled = true; };
  }, [activeServiceId, branches.length]);

  const servicePrefix = useMemo(() => {
    const cleaned = abbreviation.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    return cleaned ? cleaned.slice(0, 6) : "SRV";
  }, [abbreviation]);
  const yy = String(new Date().getFullYear()).slice(-2);

  const codePreview = (code: string) => `${servicePrefix}${normalizeBranchCode(code)}${yy}000001`;

  const submit = async () => {
    if (!editing) return;
    if (!editing.name.trim()) {
      showToast(tr("Pobočka potřebuje název."), "error");
      return;
    }
    setSaving(true);
    const res = await saveBranch(activeServiceId, editing);
    setSaving(false);
    if (res.error) {
      showToast(res.error, "error");
      return;
    }
    showToast(editing.id ? tr("Pobočka uložena") : tr("Pobočka přidána"), "success");
    setEditing(null);
    void reload();
  };

  const makeDefault = async (b: Branch) => {
    const res = await setBranchDefault(b.id);
    if (res.error) showToast(res.error, "error");
    else void reload();
  };

  const remove = async () => {
    if (!deleteFor) return;
    const res = await deleteBranch(deleteFor.id);
    if (res.error) {
      showToast(res.error, "error");
      return;
    }
    showToast(tr("Pobočka smazána. Zakázky a sklady přešly pod výchozí pobočku."), "success");
    setDeleteFor(null);
    void reload();
  };

  if (unavailable) {
    return (
      <Card>
        <SectionHeading size="sm">{tr("Pobočky")}</SectionHeading>
        <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)" }}>
          {tr("Pobočky zatím nejsou na serveru dostupné. Po aktualizaci databáze se tady objeví.")}
        </div>
      </Card>
    );
  }

  const inputStyle: React.CSSProperties = { width: "100%" };

  return (
    <>
      <Card>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div style={{ minWidth: 0 }}>
            <SectionHeading size="sm">{tr("Pobočky")}</SectionHeading>
            <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", marginTop: "calc(-1 * var(--space-2))" }}>
              {tr("Pobočka doplní na dokumenty a do zákaznického portálu svou adresu a telefon, vloží zkratku do čísla zakázky a v Zakázkách, Kalendáři, Skladu a Statistikách funguje jako filtr. Když je pobočka jiný subjekt, může mít vlastní název, IČO, DIČ a bankovní účet; prázdná pole se berou z údajů firmy.")}
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {limit !== null && (
              <span style={{ fontSize: "var(--text-sm)", color: naLimitu ? "var(--danger-text)" : "var(--muted)", fontVariantNumeric: "tabular-nums" }}>
                {tr("{pocet} z {limit}", { pocet: branches.length, limit: limit })}
              </span>
            )}
            <Button
              data-tour="pobocky-pridat"
              variant="primary"
              icon={<PlusIcon size={14} />}
              onClick={() => setEditing(emptyInput())}
              disabled={naLimitu}
              title={naLimitu ? tr("Servis má zaplacené pobočky v počtu {limit}. Vyšší počet vám nastaví správce jobi.", { limit }) : undefined}
            >
              {tr("Přidat pobočku")}
            </Button>
          </div>
        </div>

        <div data-tour="pobocky-seznam" style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 16 }}>
          {loading && branches.length === 0 && <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)" }}>{tr("Načítání…")}</div>}
          {branches.map((b) => {
            const addr = addressLine(b);
            const wh = warehouses.filter((w) => w.branchId === b.id);
            return (
              <div
                key={b.id}
                style={{
                  display: "flex",
                  alignItems: narrow ? "stretch" : "center",
                  flexDirection: narrow ? "column" : "row",
                  gap: 10,
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                  background: "var(--panel-2)",
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span style={{ fontWeight: 700, color: "var(--text)" }}>{b.name}</span>
                    {b.isDefault && <Pill color="var(--accent-citelny, var(--accent))">{tr("Výchozí")}</Pill>}
                    {b.pozastavena && <Pill title={tr("Servis je nad limitem tarifu. Data zůstávají, nové zakázky do pobočky nejdou.")}>{tr("Pozastavená")}</Pill>}
                    {b.code && <Pill>{b.code}</Pill>}
                    {ukazatSvozPpl && b.pplSvoz && <Pill title={tr("Zásilky z této pobočky jedou v Zásilkách výchozím dopravcem PPL")}>{tr("svoz PPL")}</Pill>}
                  </div>
                  <div style={{ color: "var(--muted)", fontSize: "var(--text-sm)", marginTop: 2, display: "flex", gap: 10, flexWrap: "wrap" }}>
                    <span>{addr || tr("Adresa firmy")}</span>
                    {b.phone && <span>{b.phone}</span>}
                    {b.ico && <span>{tr("IČO {ico}", { ico: b.ico })}</span>}
                    {(b.bankAccount || b.iban) && <span>{tr("vlastní účet")}</span>}
                    {wh.length > 0 && <span>{trN(wh.length, "{n} sklad", "{n} sklady", "{n} skladů")}</span>}
                    <span>{tr("Číslo zakázky: {code}", { code: codePreview(b.code) })}</span>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                  {!b.isDefault && !b.pozastavena && (
                    <Button size="sm" variant="soft" icon={<CheckIcon size={13} />} title={tr("Nastavit jako výchozí")} onClick={() => makeDefault(b)}>
                      {tr("Výchozí")}
                    </Button>
                  )}
                  <Button size="sm" variant="soft" icon={<EditIcon size={13} />} onClick={() => setEditing(toInput(b))}>
                    {tr("Upravit")}
                  </Button>
                  {!b.isDefault && (
                    <Button size="sm" variant="soft" iconOnly aria-label={tr("Smazat pobočku")} title={tr("Smazat pobočku")} icon={<TrashIcon size={13} />} onClick={() => setDeleteFor(b)} />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {editing && (
        <Card data-tour="pobocky-formular">
          <SectionHeading size="sm" icon={<PinIcon size={16} />}>{editing.id ? tr("Upravit pobočku") : tr("Nová pobočka")}</SectionHeading>
          <div style={{ display: "grid", gap: 14 }}>
            <div data-tour="pobocky-nazev" style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : "2fr 1fr", gap: 14 }}>
              <div>
                <FieldLabel>{tr("Název *")}</FieldLabel>
                <TextInput value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder={tr("Praha 6 – Dejvice")} style={inputStyle} autoFocus />
              </div>
              <div>
                <FieldLabel>{tr("Zkratka do čísla zakázky")}</FieldLabel>
                <TextInput
                  value={editing.code}
                  onChange={(e) => setEditing({ ...editing, code: normalizeBranchCode(e.target.value) })}
                  placeholder={tr("PH")}
                  maxLength={3}
                  style={inputStyle}
                />
                <div style={{ color: "var(--muted)", fontSize: "var(--text-xs)", marginTop: 4 }}>
                  {tr("Jen písmena A–Z, nejvýš tři. Příklad: {code}", { code: codePreview(editing.code) })}
                </div>
              </div>
            </div>

            <div>
              <FieldLabel>{tr("Ulice a číslo")}</FieldLabel>
              <TextInput value={editing.addressStreet} onChange={(e) => setEditing({ ...editing, addressStreet: e.target.value })} placeholder={tr("Prázdné = adresa firmy")} style={inputStyle} />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : "2fr 1fr", gap: 14 }}>
              <div>
                <FieldLabel>{tr("Město")}</FieldLabel>
                <TextInput value={editing.addressCity} onChange={(e) => setEditing({ ...editing, addressCity: e.target.value })} style={inputStyle} />
              </div>
              <div>
                <FieldLabel>{tr("PSČ")}</FieldLabel>
                <TextInput value={editing.addressZip} onChange={(e) => setEditing({ ...editing, addressZip: e.target.value })} style={inputStyle} />
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : "1fr 1fr", gap: 14 }}>
              <div>
                <FieldLabel>{tr("Telefon")}</FieldLabel>
                <TextInput type="tel" value={editing.phone} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} placeholder={tr("Prázdné = telefon firmy")} style={inputStyle} />
              </div>
              <div>
                <FieldLabel>{tr("E-mail")}</FieldLabel>
                <TextInput type="email" value={editing.email} onChange={(e) => setEditing({ ...editing, email: e.target.value })} placeholder={tr("Prázdné = e-mail firmy")} style={inputStyle} />
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : "1fr 1fr", gap: 14 }}>
              <div>
                <FieldLabel>{tr("Otevírací doba")}</FieldLabel>
                <TextInput value={editing.openingHours} onChange={(e) => setEditing({ ...editing, openingHours: e.target.value })} placeholder={tr("Po–Pá 9–18")} style={inputStyle} />
              </div>
              <div>
                <FieldLabel>{tr("Výchozí sklad")}</FieldLabel>
                <select
                  className="ui-input"
                  value={editing.defaultWarehouseId ?? ""}
                  onChange={(e) => setEditing({ ...editing, defaultWarehouseId: e.target.value || null })}
                  style={{ width: "100%" }}
                >
                  <option value="">{tr("Podle servisu")}</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <div style={{ fontWeight: 700, fontSize: "var(--text-sm)", color: "var(--text)", marginTop: 4 }}>{tr("Vlastní subjekt pobočky")}</div>
            <div style={{ color: "var(--muted)", fontSize: "var(--text-xs)", marginTop: -10 }}>
              {tr("Vyplňte jen když pobočku provozuje jiná firma než hlavní. Na dokumentech, v portálu (QR platba) a na fakturách pak nahradí firemní údaje.")}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : "2fr 1fr 1fr", gap: 14 }}>
              <div>
                <FieldLabel>{tr("Název subjektu")}</FieldLabel>
                <TextInput value={editing.companyName} onChange={(e) => setEditing({ ...editing, companyName: e.target.value })} placeholder={tr("Prázdné = název firmy")} style={inputStyle} />
              </div>
              <div>
                <FieldLabel>{tr("IČO")}</FieldLabel>
                <TextInput value={editing.ico} onChange={(e) => setEditing({ ...editing, ico: e.target.value })} placeholder={tr("Prázdné = IČO firmy")} style={inputStyle} />
              </div>
              <div>
                <FieldLabel>{tr("DIČ")}</FieldLabel>
                <TextInput value={editing.dic} onChange={(e) => setEditing({ ...editing, dic: e.target.value })} placeholder={tr("CZ…")} style={inputStyle} />
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : "1fr 1fr", gap: 14 }}>
              <div>
                <FieldLabel>{tr("Číslo účtu")}</FieldLabel>
                <TextInput value={editing.bankAccount} onChange={(e) => setEditing({ ...editing, bankAccount: e.target.value })} placeholder={tr("Prázdné = účet firmy")} style={inputStyle} />
              </div>
              <div>
                <FieldLabel>{tr("IBAN")}</FieldLabel>
                <TextInput value={editing.iban} onChange={(e) => setEditing({ ...editing, iban: e.target.value })} placeholder={tr("CZ…")} style={inputStyle} />
              </div>
            </div>
            <UpozorneniNaUcet ucet={editing.bankAccount} iban={editing.iban} />
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--text-sm)", color: "var(--text)", cursor: "pointer" }}>
              <input type="checkbox" checked={editing.isDefault} onChange={(e) => setEditing({ ...editing, isDefault: e.target.checked })} />
              {tr("Výchozí pobočka (nové zakázky bez zvolené pobočky, starší klienti, API)")}
            </label>
            {ukazatSvozPpl && (
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--text-sm)", color: "var(--text)", cursor: "pointer" }}>
                <input type="checkbox" checked={editing.pplSvoz === true} onChange={(e) => setEditing({ ...editing, pplSvoz: e.target.checked })} />
                {tr("Pobočka má pravidelný svoz PPL (zásilky z ní jedou v Zásilkách přes PPL; balík vezme svoz)")}
              </label>
            )}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <Button variant="soft" onClick={() => setEditing(null)} disabled={saving}>{tr("Zrušit")}</Button>
              <Button data-tour="pobocky-ulozit" variant="primary" onClick={submit} disabled={saving}>{saving ? tr("Ukládám…") : tr("Uložit pobočku")}</Button>
            </div>
          </div>
        </Card>
      )}

      <ConfirmDialog
        open={!!deleteFor}
        title={tr("Smazat pobočku?")}
        message={deleteFor ? tr("Pobočka „{name}“ se smaže. Její zakázky, sklady a faktury přejdou pod výchozí pobočku.", { name: deleteFor.name }) : ""}
        confirmLabel={tr("Smazat")}
        variant="danger"
        onConfirm={remove}
        onCancel={() => setDeleteFor(null)}
      />
    </>
  );
}
