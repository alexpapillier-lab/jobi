import { PoleCastky } from "../../components/ui/PoleCastky";
import { hledac } from "../../lib/bezDiakritiky";
import { useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { Button, Card, Input, Label } from "../../components/ui";
import { ChevronDownIcon, EditIcon, PlusIcon, SearchIcon, TrashIcon, WrenchIcon, XIcon } from "../../components/icons";
import { ApiPill, IconButton, formatKc, formatMinutes } from "./shared";
import { KIND_LABEL, type DevicesData, type InventoryProduct, type Repair, type RepairDraft, type Selection } from "./types";
import { duvodSkrytiOpravy, duvodZdedenehoSkryti, ucinneSkryteModely } from "./viditelnost";
import { showToast } from "../../components/Toast";
import { tr, trD, trN } from "../../i18n/preklad";

/**
 * Pravý panel: hlavička vybraného uzlu (drobečky, akce) a opravy pod ním.
 *
 * Stav drží kontejner (Devices.tsx) – panel jen kreslí a volá zpět.
 */
export type RepairsPaneProps = {
  data: DevicesData;
  /** Ceník se nepodařilo přečíst – prázdno neznamená „žádné značky“. */
  nenacteno?: boolean;
  products: InventoryProduct[];
  selection: Selection | null;
  onSelect: (sel: Selection | null) => void;
  onStartRename: (sel: Selection) => void;
  onToggleNodePublic: (sel: Selection) => void;
  showPublic: boolean;

  /** Opravy už zúžené podle výběru a hledání. */
  repairs: Repair[];
  search: string;
  onSearch: (q: string) => void;
  onToggleRepairPublic: (id: string) => void;
  onBulkPublic: (visible: boolean) => void;

  /** Import ceníku ze souboru – nabízí se v prázdném ceníku. */
  onOpenImport: () => void;

  /** Přidat opravu jde jen s vybraným modelem nebo kategorií. */
  canAdd: boolean;
  /** Vysvětlení, když přidat nejde – v bublině i v prázdném seznamu. */
  procNejdePridat: string;
  adding: boolean;
  onOpenAdd: () => void;
  onCancelAdd: () => void;
  newRepair: RepairDraft;
  setNewRepair: Dispatch<SetStateAction<RepairDraft>>;
  onSubmitAdd: () => void;

  editingId: string | null;
  editDraft: RepairDraft;
  setEditDraft: Dispatch<SetStateAction<RepairDraft>>;
  onStartEdit: (r: Repair) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onDeleteRepair: (r: Repair) => void;
  /** Posun opravy v pořadí (−1 nahoru, 1 dolů) – pořadí jde i do API a na web. */
  onMoveRepair: (id: string, smer: -1 | 1) => void;
  /** Přetažení opravy před/za jinou (drag and drop). */
  onDropRepair: (id: string, cilId: string, za: boolean) => void;
};

function ChevronRight({ size = 12 }: { size?: number }) {
  return (
    <span aria-hidden="true" style={{ display: "inline-flex", transform: "rotate(-90deg)", color: "var(--muted)" }}>
      <ChevronDownIcon size={size} />
    </span>
  );
}

export function RepairsPane(p: RepairsPaneProps) {
  const { data, selection } = p;
  /* Přetahování: co se táhne a kam by se pustilo (čára nad/pod kartou). */
  const [tazena, setTazena] = useState<string | null>(null);
  const [cil, setCil] = useState<{ id: string; za: boolean } | null>(null);
  const tahnoutJde = p.repairs.length > 1 && !p.editingId;

  /* Drobečky: značka › kategorie › model, poslední je vybraný uzel. */
  const crumbs = useMemo(() => {
    if (!selection) return [];
    const out: { sel: Selection; name: string; publicVisible?: boolean }[] = [];
    let model: DevicesData["models"][number] | undefined;
    let category: DevicesData["categories"][number] | undefined;
    let brand: DevicesData["brands"][number] | undefined;
    if (selection.kind === "model") {
      model = data.models.find((m) => m.id === selection.id);
      category = model && data.categories.find((c) => c.id === model!.categoryId);
    } else if (selection.kind === "category") {
      category = data.categories.find((c) => c.id === selection.id);
    }
    if (selection.kind === "brand") brand = data.brands.find((b) => b.id === selection.id);
    else if (category) brand = data.brands.find((b) => b.id === category!.brandId);
    if (brand) out.push({ sel: { kind: "brand", id: brand.id }, name: brand.name, publicVisible: brand.publicVisible });
    if (category) out.push({ sel: { kind: "category", id: category.id }, name: category.name, publicVisible: category.publicVisible });
    if (model) out.push({ sel: { kind: "model", id: model.id }, name: model.name, publicVisible: model.publicVisible });
    return out;
  }, [data, selection]);

  const current = crumbs[crumbs.length - 1];
  const parents = crumbs.slice(0, -1);
  const productsById = useMemo(() => new Map(p.products.map((x) => [x.id, x])), [p.products]);
  const modelsById = useMemo(() => new Map(data.models.map((m) => [m.id, m])), [data.models]);
  /* Co se do ceníku doopravdy nedostane, i když má vlastní štítek zapnutý. */
  const skryteModely = useMemo(() => (p.showPublic ? ucinneSkryteModely(data) : new Map()), [data, p.showPublic]);
  const nazvyModelu = useMemo(() => new Map(data.models.map((m) => [m.id, m.name])), [data.models]);
  const zdedenoUzlu = current && p.showPublic ? duvodZdedenehoSkryti(data, current.sel) : null;

  const emptyText = (() => {
    if (p.search.trim()) return tr("Žádné opravy neodpovídají hledání.");
    // Nový servis nemá v ceníku vůbec nic. „Vyberte značku“ ho posílalo vybrat
    // značku, která neexistuje – místo aby mu někdo řekl, že se první značka
    // zakládá vlevo ve stromu (a že jde ceník i naimportovat).
    if (data.brands.length === 0 && p.nenacteno) return tr("Ceník se nepodařilo načíst. Položky nezmizely, zkuste to nahoře znovu.");
    if (data.brands.length === 0) return tr("Ceník je zatím prázdný. Přidejte vlevo první značku a k jejím modelům opravy s cenou – při příjmu se pak nabídnou jedním klikem. Hotový ceník jde nahrát ze souboru.");
    if (!selection) return data.repairs.length === 0 ? tr("Vyberte značku nebo hledejte.") : tr("Žádné opravy.");
    if (selection.kind === "model") return tr("Tento model zatím nemá opravy.");
    if (selection.kind === "category") return tr("Tato kategorie zatím nemá opravy.");
    return tr("Tato značka zatím nemá opravy.");
  })();

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)", minWidth: 0 }}>
      <Card style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
        {/* Hlavička výběru */}
        <div style={{ display: "flex", alignItems: "flex-start", gap: "var(--space-3)", flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            {parents.length > 0 && (
              <nav aria-label={tr("Umístění")} style={{ display: "flex", alignItems: "center", gap: "var(--space-1)", flexWrap: "wrap", marginBottom: 2 }}>
                {parents.map((c, i) => (
                  <span key={c.sel.id} style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-1)" }}>
                    {i > 0 && <ChevronRight />}
                    <button
                      type="button"
                      onClick={() => p.onSelect(c.sel)}
                      style={{ border: "none", background: "none", padding: 0, cursor: "pointer", color: "var(--muted)", fontSize: "var(--text-sm)", fontWeight: 600, fontFamily: "inherit" }}
                    >
                      {c.name}
                    </button>
                  </span>
                ))}
                <ChevronRight />
              </nav>
            )}
            <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", minWidth: 0 }}>
              <span style={{ display: "flex", color: "var(--accent-pismo, var(--accent))", flexShrink: 0 }}>
                <WrenchIcon size={16} />
              </span>
              <span style={{ fontSize: "var(--text-lg)", fontWeight: 800, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {current ? current.name : tr("Všechny opravy")}
              </span>
              {current && (
                <span style={{ fontSize: "var(--text-xs)", color: "var(--muted)", fontWeight: 600, flexShrink: 0 }}>
                  {trD(KIND_LABEL[current.sel.kind], undefined, "jedna").toLowerCase()}
                </span>
              )}
            </div>
          </div>
          {current && (
            <div style={{ display: "flex", alignItems: "center", gap: "var(--space-1)", flexShrink: 0 }}>
              {p.showPublic && (
                <ApiPill
                  size="md"
                  hidden={current.publicVisible === false}
                  cascade={current.sel.kind !== "model"}
                  zdedeno={zdedenoUzlu}
                  onToggle={() => p.onToggleNodePublic(current.sel)}
                />
              )}
              <IconButton label={tr("Přejmenovat")} icon={<EditIcon size={15} />} onClick={() => p.onStartRename(current.sel)} />
              <IconButton label={tr("Zrušit výběr")} icon={<XIcon size={15} />} onClick={() => p.onSelect(null)} />
            </div>
          )}
        </div>

        {/* Lišta nad seznamem */}
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" }}>
          <div style={{ position: "relative", flex: 1, minWidth: 180 }}>
            <span aria-hidden="true" style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--muted)", display: "flex" }}>
              <SearchIcon size={14} />
            </span>
            <Input
              type="search"
              placeholder={tr("Hledat opravu (název, podrobnosti)…")}
              aria-label={tr("Hledat opravu")}
              value={p.search}
              onChange={(e) => p.onSearch(e.target.value)}
              style={{ padding: "8px 10px 8px 30px", boxShadow: "none" }}
            />
          </div>
          {p.showPublic && p.repairs.length > 0 && (
            <div style={{ display: "flex", gap: "var(--space-1)", alignItems: "center" }} title={tr("Působí na {pocet} zobrazených oprav", { pocet: p.repairs.length })}>
              <Button variant="ghost" size="sm" onClick={() => p.onBulkPublic(true)}>
                {tr("Zveřejnit vše")}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => p.onBulkPublic(false)}>
                {tr("Skrýt vše")}
              </Button>
            </div>
          )}
          <span title={p.canAdd ? undefined : p.procNejdePridat} style={{ display: "inline-flex" }}>
            <Button
              data-tour="devices-pridat-opravu"
              variant="primary"
              size="sm"
              icon={<PlusIcon size={14} />}
              disabled={p.adding}
              // Na telefonu bublina po najetí není: tlačítko zůstane klepnutelné a důvod řekne.
              aria-disabled={!p.canAdd || undefined}
              style={p.canAdd ? undefined : { opacity: 0.85 }}
              onClick={() => (p.canAdd ? p.onOpenAdd() : showToast(p.procNejdePridat, "info"))}
            >
              {tr("Přidat opravu")}
            </Button>
          </span>
        </div>

        {p.adding && (
          <div data-tour="devices-nova-oprava" style={{ border: "1px solid var(--accent)", borderRadius: "var(--radius-sm)", padding: "var(--space-4)", background: "var(--panel-2)" }}>
            <div style={{ fontWeight: 800, fontSize: "var(--text-base)", color: "var(--text)", marginBottom: "var(--space-3)" }}>{tr("Nová oprava")}</div>
            <RepairForm
              draft={p.newRepair}
              onChange={p.setNewRepair}
              models={data.models}
              products={p.products}
              showPublic={false}
              submitLabel={tr("Přidat opravu")}
              onSubmit={p.onSubmitAdd}
              onCancel={p.onCancelAdd}
            />
          </div>
        )}
      </Card>

      {/* Seznam oprav – řádky. */}
      <div data-tour="devices-opravy" style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
        {p.repairs.map((r, index) => {
          const isEditing = p.editingId === r.id;
          const repairModels = (r.modelIds ?? []).map((id) => modelsById.get(id)).filter((m): m is NonNullable<typeof m> => !!m);
          const showModels = selection?.kind !== "model" || repairModels.length > 1;
          const productNames = (r.productIds ?? []).map((id) => productsById.get(id)?.name).filter(Boolean) as string[];
          const caraNad = cil?.id === r.id && !cil.za && tazena !== r.id;
          const caraPod = cil?.id === r.id && cil.za && tazena !== r.id;
          return (
            <div
              key={r.id}
              draggable={tahnoutJde}
              onDragStart={(e) => {
                setTazena(r.id);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", r.id);
              }}
              onDragOver={(e) => {
                if (!tazena) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                const box = e.currentTarget.getBoundingClientRect();
                const za = e.clientY > box.top + box.height / 2;
                if (cil?.id !== r.id || cil.za !== za) setCil({ id: r.id, za });
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (tazena && cil) p.onDropRepair(tazena, cil.id, cil.za);
                setTazena(null);
                setCil(null);
              }}
              onDragEnd={() => { setTazena(null); setCil(null); }}
              style={{
                position: "relative",
                opacity: tazena === r.id ? 0.45 : 1,
                cursor: tahnoutJde ? "grab" : undefined,
                boxShadow: caraNad ? "0 -3px 0 0 var(--accent)" : caraPod ? "0 3px 0 0 var(--accent)" : undefined,
                borderRadius: 12,
              }}
            >
            <Card style={{ padding: isEditing ? "var(--space-4)" : "10px var(--space-4)" }}>
              {isEditing ? (
                <RepairForm
                  draft={p.editDraft}
                  onChange={p.setEditDraft}
                  models={data.models}
                  products={p.products}
                  showPublic={p.showPublic}
                  submitLabel={tr("Uložit")}
                  onSubmit={p.onSaveEdit}
                  onCancel={p.onCancelEdit}
                  compact
                />
              ) : (
                /* Na telefonu se cena a tlačítka zalomí pod název – vedle něj z něj zbývalo jedno písmeno. */
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: "var(--space-2) var(--space-4)" }}>
                  <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", minWidth: 0 }}>
                      {tahnoutJde && (
                        <span aria-hidden="true" title={tr("Přetáhněte pro změnu pořadí")} style={{ color: "var(--muted)", fontSize: 14, lineHeight: 1, letterSpacing: -2, userSelect: "none", flexShrink: 0 }}>⋮⋮</span>
                      )}
                      <span style={{ fontWeight: 800, fontSize: "var(--text-base)", color: "var(--text)", minWidth: 0, overflowWrap: "anywhere" }}>
                        {r.name}
                      </span>
                      {p.showPublic && (
                        <ApiPill
                          hidden={r.publicVisible === false}
                          zdedeno={duvodSkrytiOpravy(r, selection, skryteModely, nazvyModelu)}
                          onToggle={() => p.onToggleRepairPublic(r.id)}
                        />
                      )}
                    </div>
                    {showModels && repairModels.length > 0 && (
                      /* Výčet zkrácený – u opravy pro 40 modelů přebíjel všechno ostatní. Celý je v titulku. */
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", marginTop: 2 }} title={repairModels.map((m) => m.name).join(", ")}>
                        {repairModels.slice(0, 3).map((m) => m.name).join(", ")}
                        {repairModels.length > 3 && ` ${trN(repairModels.length - 3, "a {n} další", "a {n} další", "a {n} dalších")}`}
                      </div>
                    )}
                    {productNames.length > 0 && (
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", marginTop: 2 }}>{tr("Produkty: {produkty}", { produkty: productNames.join(", ") })}</div>
                    )}
                    {r.details && (
                      <div
                        style={{ fontSize: "var(--text-sm)", color: "var(--muted)", lineHeight: 1.4, marginTop: 4, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}
                      >
                        {r.details}
                      </div>
                    )}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: "var(--space-1) var(--space-3)", marginLeft: "auto", maxWidth: "100%" }}>
                    <div style={{ textAlign: "right" }}>
                      <div style={{ fontSize: "var(--text-base)", fontWeight: 800, color: "var(--text)", whiteSpace: "nowrap" }}>{formatKc(r.price)}</div>
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", whiteSpace: "nowrap" }}>
                        {formatMinutes(r.estimatedTime)}
                        {r.costs ? tr(" · náklady {castka}", { castka: formatKc(r.costs) }) : ""}
                        {r.warrantyMonths != null ? (r.warrantyMonths === 0 ? tr(" · záruka žádná") : tr(" · záruka {n} měs.", { n: r.warrantyMonths })) : ""}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 0 }}>
                      {p.repairs.length > 1 && (
                        <>
                          <IconButton
                            label={tr("Posunout výš")}
                            icon={<span aria-hidden="true" style={{ display: "inline-flex", transform: "rotate(180deg)" }}><ChevronDownIcon size={15} /></span>}
                            disabled={index === 0}
                            onClick={() => p.onMoveRepair(r.id, -1)}
                          />
                          <IconButton label={tr("Posunout níž")} icon={<ChevronDownIcon size={15} />} disabled={index === p.repairs.length - 1} onClick={() => p.onMoveRepair(r.id, 1)} />
                        </>
                      )}
                      <IconButton label={tr("Upravit")} icon={<EditIcon size={15} />} onClick={() => p.onStartEdit(r)} />
                      <IconButton label={tr("Smazat")} icon={<TrashIcon size={15} />} danger onClick={() => p.onDeleteRepair(r)} />
                    </div>
                  </div>
                </div>
              )}
            </Card>
            </div>
          );
        })}

        {p.repairs.length === 0 && (
          <Card style={{ padding: "var(--space-8) var(--space-4)", textAlign: "center", color: "var(--muted)", fontSize: "var(--text-base)", display: "flex", flexDirection: "column", alignItems: "center", gap: "var(--space-3)" }}>
            <span>{emptyText}</span>
            {!p.canAdd && data.brands.length > 0 && !p.nenacteno && !p.search.trim() && <span>{p.procNejdePridat}</span>}
            {/* Prázdný ceník: hromadný import, nebo průvodce (spouští App.tsx přes jobsheet:pruvodce). */}
            {data.brands.length === 0 && !p.nenacteno && !p.search.trim() && (
              <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap", justifyContent: "center" }}>
                <Button variant="primary" size="sm" onClick={p.onOpenImport}>
                  {tr("Import ceníku")}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => window.dispatchEvent(new CustomEvent("jobsheet:pruvodce", { detail: { id: "zarizeni" } }))}>
                  {tr("Ukázat, jak")}
                </Button>
              </div>
            )}
            {p.canAdd && !p.adding && !p.search.trim() && (
              <Button variant="soft" size="sm" icon={<PlusIcon size={14} />} onClick={p.onOpenAdd}>
                {tr("Přidat opravu")}
              </Button>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- */

/** Odebratelný štítek (vybraný model / produkt). */
function Chip({ children, muted = false, onRemove, extra }: { children: ReactNode; muted?: boolean; onRemove: () => void; extra?: ReactNode }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "var(--space-1)",
        padding: "3px 4px 3px 10px",
        background: muted ? "var(--panel)" : "var(--accent-soft)",
        border: muted ? "1px solid var(--warning)" : "1px solid transparent",
        borderRadius: "var(--radius-xs)",
        fontSize: "var(--text-sm)",
        color: muted ? "var(--muted)" : "var(--text)",
      }}
    >
      <span>{children}</span>
      {extra}
      <IconButton label={tr("Odebrat")} icon={<XIcon size={12} />} onClick={onRemove} />
    </span>
  );
}

const dropdown: React.CSSProperties = {
  position: "absolute",
  top: "100%",
  left: 0,
  right: 0,
  zIndex: 1000,
  background: "var(--panel)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius-xs)",
  marginTop: 4,
  maxHeight: 200,
  overflowY: "auto",
  boxShadow: "var(--shadow-soft)",
};

const suggestion: React.CSSProperties = {
  display: "block",
  width: "100%",
  textAlign: "left",
  padding: "8px 12px",
  cursor: "pointer",
  fontSize: "var(--text-base)",
  borderBottom: "1px solid var(--border)",
  background: "transparent",
  border: "none",
  color: "var(--text)",
  fontFamily: "inherit",
};

/**
 * Formulář opravy – společný pro přidání i úpravu.
 *
 * Modely a produkty se vybírají našeptávačem; našeptávač je position:absolute,
 * takže obal formuláře nesmí mít overflow: hidden.
 */
export function RepairForm({
  draft,
  onChange,
  models,
  products,
  showPublic,
  submitLabel,
  onSubmit,
  onCancel,
  compact = false,
}: {
  draft: RepairDraft;
  onChange: Dispatch<SetStateAction<RepairDraft>>;
  models: DevicesData["models"];
  products: InventoryProduct[];
  /** Ukázat u modelů štítek „v API / mimo API“ (jen při úpravě). */
  showPublic: boolean;
  submitLabel: string;
  onSubmit: () => void;
  onCancel: () => void;
  compact?: boolean;
}) {
  const inputStyle: React.CSSProperties = compact ? { padding: "8px 10px", boxShadow: "none" } : { boxShadow: "none" };
  const modelQ = draft.modelSearch.trim();
  const sediModel = hledac(modelQ);
  const productQ = draft.productSearch.trim();
  const sediProdukt = hledac(productQ);
  const modelSuggestions = modelQ
    ? models.filter((m) => sediModel(m.name) && !draft.modelIds.includes(m.id)).slice(0, 10)
    : [];
  const productSuggestions = productQ
    ? products
        .filter((x) => sediProdukt(x.name) && !draft.productIds.includes(x.id))
        /* Produkt bez vazby na vybraný model se dřív vůbec nenabídl, takže nově
           založený díl nešlo k opravě připojit. Nabízíme všechny; přiřazené první. */
        .sort(
          (a, b) =>
            Number(b.modelIds.some((m) => draft.modelIds.includes(m))) - Number(a.modelIds.some((m) => draft.modelIds.includes(m))),
        )
        .slice(0, 10)
    : [];
  const canSubmit = draft.name.trim().length > 0 && draft.modelIds.length > 0;

  return (
    <div
      style={{ display: "grid", gap: "var(--space-2)" }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onCancel();
        }
      }}
    >
      <div>
        <Label>{tr("Modely")}</Label>
        <div style={{ position: "relative" }}>
          <Input
            placeholder={tr("Hledat model…")}
            value={draft.modelSearch}
            onChange={(e) => onChange((d) => ({ ...d, modelSearch: e.target.value }))}
            style={inputStyle}
          />
          {modelSuggestions.length > 0 && (
            <div style={dropdown} role="listbox">
              {modelSuggestions.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="option"
                  aria-selected={false}
                  className="devrepair-suggestion"
                  style={suggestion}
                  onClick={() => onChange((d) => ({ ...d, modelIds: [...d.modelIds, m.id], modelSearch: "" }))}
                >
                  {m.name}
                </button>
              ))}
            </div>
          )}
        </div>
        {draft.modelIds.length > 0 && showPublic && (
          <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", marginTop: "var(--space-2)" }}>
            {tr("Štítkem u modelu určíte, zda se tato oprava posílá do veřejného ceníku právě u něj. V aplikaci se nabízí u všech.")}
          </div>
        )}
        {draft.modelIds.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-1)", marginTop: "var(--space-2)" }}>
            {draft.modelIds.map((mid) => {
              const model = models.find((m) => m.id === mid);
              if (!model) return null;
              const hidden = draft.hiddenModelIds.includes(mid);
              return (
                <Chip
                  key={mid}
                  muted={showPublic && hidden}
                  onRemove={() => onChange((d) => ({ ...d, modelIds: d.modelIds.filter((id) => id !== mid) }))}
                  extra={
                    showPublic ? (
                      <ApiPill
                        hidden={hidden}
                        onToggle={() =>
                          onChange((d) => ({
                            ...d,
                            hiddenModelIds: d.hiddenModelIds.includes(mid)
                              ? d.hiddenModelIds.filter((id) => id !== mid)
                              : [...d.hiddenModelIds, mid],
                          }))
                        }
                      />
                    ) : undefined
                  }
                >
                  {model.name}
                </Chip>
              );
            })}
          </div>
        )}
        {draft.modelIds.length === 0 && (
          <div style={{ fontSize: "var(--text-xs)", color: "var(--warning-text)", marginTop: "var(--space-1)" }}>{tr("Oprava musí mít alespoň jeden model.")}</div>
        )}
      </div>

      <div>
        <Label>{tr("Název")}</Label>
        <Input
          autoFocus
          placeholder={tr("Název opravy…")}
          value={draft.name}
          onChange={(e) => onChange((d) => ({ ...d, name: e.target.value }))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && canSubmit) {
              e.preventDefault();
              onSubmit();
            }
          }}
          style={inputStyle}
        />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 160px), 1fr))", gap: "var(--space-2)" }}>
        <div>
          <Label>{tr("Cena (Kč)")}</Label>
          <PoleCastky nezaporna className="ui-input" placeholder="0" value={draft.price} onChange={(e) => onChange((d) => ({ ...d, price: e.target.value }))} style={inputStyle} />
        </div>
        <div>
          <Label>{tr("Čas (min)")}</Label>
          <Input type="number" inputMode="numeric" placeholder="0" value={draft.time} onChange={(e) => onChange((d) => ({ ...d, time: e.target.value }))} style={inputStyle} />
        </div>
        <div>
          <Label>{tr("Náklady (Kč, volitelné)")}</Label>
          <PoleCastky nezaporna className="ui-input" placeholder="0" value={draft.costs} onChange={(e) => onChange((d) => ({ ...d, costs: e.target.value }))} style={inputStyle} />
        </div>
        <div>
          {/* Prázdné = výchozí záruka servisu (Nastavení → Průběh zakázky → Reklamace a záruka). */}
          <Label>{tr("Záruka (měsíců)")}</Label>
          <Input type="number" inputMode="numeric" min={0} max={120} placeholder={tr("výchozí")} title={tr("Prázdné = výchozí záruka servisu, 0 = bez záruky")} value={draft.warranty} onChange={(e) => onChange((d) => ({ ...d, warranty: e.target.value }))} style={inputStyle} />
        </div>
      </div>

      <div>
        <Label>{tr("Produkty")}</Label>
        <div style={{ position: "relative" }}>
          <Input
            placeholder={tr("Hledat produkt…")}
            value={draft.productSearch}
            onChange={(e) => onChange((d) => ({ ...d, productSearch: e.target.value }))}
            style={inputStyle}
          />
          {productSuggestions.length > 0 && (
            <div style={dropdown} role="listbox">
              {productSuggestions.map((x) => {
                const linked = draft.modelIds.length === 0 || x.modelIds.some((m) => draft.modelIds.includes(m));
                return (
                  <button
                    key={x.id}
                    type="button"
                    role="option"
                    aria-selected={false}
                    className="devrepair-suggestion"
                    style={suggestion}
                    onClick={() => onChange((d) => ({ ...d, productIds: [...d.productIds, x.id], productSearch: "" }))}
                  >
                    <div style={{ fontWeight: 600 }}>
                      {x.name}
                      {x.sku ? ` (${x.sku})` : ""}
                    </div>
                    {!linked && <div style={{ fontSize: "var(--text-xs)", color: "var(--warning-text)" }}>{tr("Není přiřazen k vybranému modelu")}</div>}
                    {x.modelIds.length > 0 && (
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)" }}>
                        {tr("Modely: {modely}", { modely: x.modelIds.map((mid) => models.find((m) => m.id === mid)?.name).filter(Boolean).join(", ") })}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        {draft.productIds.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-1)", marginTop: "var(--space-2)" }}>
            {draft.productIds.map((pid) => {
              const product = products.find((x) => x.id === pid);
              if (!product) return null;
              return (
                <Chip key={pid} onRemove={() => onChange((d) => ({ ...d, productIds: d.productIds.filter((id) => id !== pid) }))}>
                  {product.name}
                </Chip>
              );
            })}
          </div>
        )}
      </div>

      <div>
        <Label>{tr("Podrobnosti")}</Label>
        <textarea
          className="ui-input"
          placeholder={tr("Podrobnosti…")}
          value={draft.details}
          onChange={(e) => onChange((d) => ({ ...d, details: e.target.value }))}
          style={{ ...inputStyle, minHeight: compact ? 50 : 60, resize: "vertical" }}
        />
      </div>

      <div style={{ display: "flex", gap: "var(--space-2)", justifyContent: "flex-end" }}>
        <Button variant="soft" onClick={onCancel}>
          {tr("Zrušit")}
        </Button>
        <Button data-tour={compact ? undefined : "devices-ulozit-opravu"} variant="primary" onClick={onSubmit} disabled={!canSubmit}>
          {submitLabel}
        </Button>
      </div>
      <style>{`.devrepair-suggestion:hover, .devrepair-suggestion:focus-visible { background: var(--accent-soft); outline: none; }`}</style>
    </div>
  );
}
