/**
 * Inspektor: vlastnosti vybraného bloku / prvku slotu; bez výběru
 * nastavení stránky. Každá změna jde rovnou do šablony a hned se
 * vykreslí na ploše.
 */
import { useEffect, useId, useRef, type ReactNode } from "react";
import { DOC_TYPE_LABELS, SLOT_LABELS, SLOT_NAMES, type Block, type BlockWhen, type FieldRow, type ItemsColumn, type SlotItem, type SlotName, type Template, type TitleSize } from "../../core/index";
import { klavesaJakoKlik } from "../components/klavesy";
import type { Selection } from "./Canvas";
import { BLOCK_TYPE_LABELS, SLOT_ITEM_LABELS, fieldRowFromVariable, findBlock, findSlotItem, novyRadek } from "./templateOps";
import { VariablePicker, insertAtCursor } from "./VariablePicker";
import { tr, trText } from "../../../src/i18n/preklad";
import { popisekJadra } from "./prekladDokumentu";

type Props = {
  template: Template;
  selection: Selection;
  onTemplate: (updater: (t: Template) => Template) => void;
  onUpdateBlock: (id: string, updater: (b: Block) => Block) => void;
  onRemoveBlock: (id: string) => void;
  onDuplicateBlock: (id: string) => void;
  onMoveBlockBy: (id: string, delta: number) => void;
  onUpdateSlotItem: (id: string, updater: (i: SlotItem) => SlotItem) => void;
  onRemoveSlotItem: (id: string) => void;
  onMoveSlotItem: (id: string, toSlot: SlotName, index: number) => void;
  onAddBlock: () => void;
  onAddToColumn: (columnsId: string, side: "left" | "right") => void;
  onAddSlotItem: (slot: SlotName) => void;
  onSelect: (s: Selection) => void;
  onClose?: () => void;
};

function CloseBtn({ onClose }: { onClose?: () => void }) {
  if (!onClose) return null;
  return (
    <button type="button" className="icon-btn" title={tr("Skrýt panel")} onClick={onClose} style={{ marginLeft: "auto" }}>
      ✕
    </button>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const popisek = useRef<HTMLLabelElement>(null);
  const id = useId();
  // Popisek se spojí s polem pod sebou (klik dá fokus, odečítač pole pojmenuje).
  // Skupina víc polí nebo přepínač zůstává bez spojení.
  useEffect(() => {
    const dalsi = popisek.current?.nextElementSibling;
    if (!popisek.current || !dalsi) return;
    const vyber = 'input:not([type="checkbox"]):not([type="radio"]):not([type="color"]), select, textarea';
    const pole = dalsi.matches(vyber) ? [dalsi] : [...dalsi.querySelectorAll(vyber)];
    if (pole.length !== 1) return popisek.current.removeAttribute("for");
    if (!pole[0].id) pole[0].id = `vlastnost-${id}`;
    popisek.current.htmlFor = pole[0].id;
  });
  return (
    <div className="in-row">
      <label ref={popisek}>{label}</label>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

function TextWithVars({ value, onChange, multiline, placeholder }: { value: string; onChange: (v: string) => void; multiline?: boolean; placeholder?: string }) {
  const ref = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  return (
    <div>
      {multiline ? (
        <textarea ref={ref as React.RefObject<HTMLTextAreaElement>} className="ui-textarea" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input ref={ref as React.RefObject<HTMLInputElement>} className="ui-input" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
      <div style={{ marginTop: 4 }}>
        <VariablePicker onPick={(k) => onChange(insertAtCursor(ref.current, value, `{{${k}}}`))} />
      </div>
    </div>
  );
}

function WhenSelect({ value, onChange }: { value: BlockWhen | undefined; onChange: (v: BlockWhen) => void }) {
  return (
    <Row label={tr("Zobrazit", undefined, "editor dokumentů")} hint={tr("„Jen když jsou data“: blok se při tisku vynechá, když k němu jobi nepošle žádné hodnoty. „Jen když jsou položky“: blok se vynechá, když doklad nemá žádné položky.")}>
      <select className="ui-select" value={value ?? "always"} onChange={(e) => onChange(e.target.value as BlockWhen)}>
        <option value="always">{tr("Vždy")}</option>
        <option value="notEmpty">{tr("Jen když jsou data")}</option>
        <option value="hasItems">{tr("Jen když jsou položky")}</option>
      </select>
    </Row>
  );
}

const ITEM_COLUMNS: { key: ItemsColumn; label: string }[] = [
  { key: "name", label: trText("Název") },
  { key: "qty", label: trText("Množství") },
  { key: "unit", label: trText("Jednotka") },
  { key: "unitPrice", label: trText("Cena za jednotku") },
  { key: "vatRate", label: trText("Sazba DPH") },
  { key: "total", label: trText("Celkem") },
];

export function Inspector(p: Props) {
  const { template, selection } = p;

  if (selection.kind === "block") {
    const loc = findBlock(template, selection.id);
    if (loc) return <BlockPanel {...p} block={loc.block} nested={!!loc.parentId} />;
  }
  if (selection.kind === "slotItem") {
    const loc = findSlotItem(template, selection.id);
    if (loc) return <SlotItemPanel {...p} item={loc.item} slot={loc.slot} />;
  }
  if (selection.kind === "slot") return <SlotPanel {...p} slot={selection.id} />;
  return <DocumentPanel {...p} />;
}

function DocumentPanel({ template, onTemplate, onAddBlock, onAddSlotItem, onClose }: Props) {
  const m = template.page.margins;
  const setMargin = (k: keyof typeof m, v: number) => onTemplate((t) => ({ ...t, page: { ...t.page, margins: { ...t.page.margins, [k]: Math.max(5, Math.min(30, v || 0)) } } }));
  return (
    <div className="ed-pane">
      <div className="ed-pane-head">{tr("Dokument")}<CloseBtn onClose={onClose} /></div>
      <div className="ed-pane-body">
        <h3 className="in-title">{popisekJadra(DOC_TYPE_LABELS[template.docType])}</h3>
        <p className="in-sub">{tr("Klikněte na cokoli v dokumentu: dalším klikem text upravíte přímo, lišta u prvku ho přesune nebo odebere, plus mezi bloky vloží nový. Prvky hlavičky a spodku stránky lze tažením přesouvat mezi místy.")}</p>
        <Row label={tr("Rozsah")} hint={tr("Na jednu stranu: písmo a mezery se zmenší, dokud se dokument nevejde. Když ani to nestačí, pokračuje na další straně.")}>
          <select className="ui-select" value={template.page.fit} onChange={(e) => onTemplate((t) => ({ ...t, page: { ...t.page, fit: e.target.value as "onePage" | "auto" } }))}>
            <option value="onePage">{tr("Vejít se na jednu stranu")}</option>
            <option value="auto">{tr("Podle obsahu (více stran)")}</option>
          </select>
        </Row>
        <Row label={tr("Velikost písma (pt)")}>
          <input type="number" className="ui-input" min={7} max={14} step={0.5} value={template.page.fontSize} onChange={(e) => onTemplate((t) => ({ ...t, page: { ...t.page, fontSize: Math.max(7, Math.min(14, Number(e.target.value) || 10)) } }))} />
        </Row>
        <Row label={tr("Okraje stránky (mm)")}>
          <div className="in-inline">
            {(["top", "right", "bottom", "left"] as const).map((k) => (
              <label key={k} style={{ fontSize: 11, color: "var(--muted)", fontWeight: 500 }}>
                {{ top: tr("Nahoře"), right: tr("Vpravo"), bottom: tr("Dole"), left: tr("Vlevo") }[k]}
                <input type="number" className="ui-input" min={5} max={30} value={m[k]} onChange={(e) => setMargin(k, Number(e.target.value))} />
              </label>
            ))}
          </div>
        </Row>
        <div className="in-section">
          <div className="in-section-title">{tr("Přidat")}</div>
          <div className="in-actions">
            <button type="button" className="ui-btn ui-btn-primary" onClick={onAddBlock}>
              {tr("+ Blok do obsahu")}
            </button>
            <button type="button" className="ui-btn" onClick={() => onAddSlotItem("headerRight")}>
              {tr("+ Prvek do hlavičky")}
            </button>
            <button type="button" className="ui-btn" onClick={() => onAddSlotItem("bottomRight")}>
              {tr("+ Prvek dolů")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function SlotPanel({ template, slot, onAddSlotItem, onSelect, onClose }: Props & { slot: SlotName }) {
  const items = template.slots[slot];
  return (
    <div className="ed-pane">
      <div className="ed-pane-head">{tr("Místo")}<CloseBtn onClose={onClose} /></div>
      <div className="ed-pane-body">
        <h3 className="in-title">{popisekJadra(SLOT_LABELS[slot])}</h3>
        <p className="in-sub">{slot.startsWith("header") ? tr("Je nahoře na první straně dokumentu.") : tr("Sedí u spodního okraje poslední strany.")}</p>
        {items.length === 0 && <p className="in-sub">{tr("Zatím prázdné.")}</p>}
        {items.map((i) => (
          <div key={i.id} className="ol-item" onClick={() => onSelect({ kind: "slotItem", id: i.id })} role="button" tabIndex={0} onKeyDown={klavesaJakoKlik}>
            {popisekJadra(SLOT_ITEM_LABELS[i.type])}
          </div>
        ))}
        <div className="in-actions">
          <button type="button" className="ui-btn ui-btn-primary" onClick={() => onAddSlotItem(slot)}>
            {tr("+ Přidat prvek sem")}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Blok
// ---------------------------------------------------------------------------

function BlockPanel(p: Props & { block: Block; nested: boolean }) {
  const { block, onUpdateBlock, onRemoveBlock, onDuplicateBlock, onMoveBlockBy, nested } = p;
  const upd = <T extends Block>(patch: Partial<T>) => onUpdateBlock(block.id, (b) => ({ ...b, ...patch }) as Block);

  return (
    <div className="ed-pane">
      <div className="ed-pane-head">
        {tr("Blok")}
        <span className="spacer" />
        <button type="button" className="icon-btn" title={tr("Posunout výš")} onClick={() => onMoveBlockBy(block.id, -1)}>
          ↑
        </button>
        <button type="button" className="icon-btn" title={tr("Posunout níž")} onClick={() => onMoveBlockBy(block.id, 1)}>
          ↓
        </button>
        <button type="button" className="icon-btn" title={tr("Duplikovat")} onClick={() => onDuplicateBlock(block.id)}>
          ⧉
        </button>
        <button type="button" className="icon-btn danger" title={tr("Odebrat blok")} onClick={() => onRemoveBlock(block.id)}>
          ✕
        </button>
        <CloseBtn onClose={p.onClose} />
      </div>
      <div className="ed-pane-body">
        <h3 className="in-title">{popisekJadra(BLOCK_TYPE_LABELS[block.type])}</h3>
        <p className="in-sub">{nested ? tr("Blok ve sloupci.") : tr("Blok v hlavním toku dokumentu.")}</p>
        {block.type === "fields" && <FieldsEditor block={block} onChange={(b) => onUpdateBlock(block.id, () => b)} />}
        {block.type === "items" && (
          <>
            <Row label={tr("Nadpis")}>
              <input className="ui-input" value={block.title ?? ""} onChange={(e) => upd({ title: e.target.value })} />
            </Row>
            <Row label={tr("Sloupce")}>
              {ITEM_COLUMNS.map((c) => (
                <label key={c.key} style={{ display: "flex", gap: 8, alignItems: "center", fontWeight: 500, fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={block.columns.includes(c.key)}
                    onChange={(e) => {
                      const cols = e.target.checked ? [...block.columns, c.key] : block.columns.filter((x) => x !== c.key);
                      upd({ columns: ITEM_COLUMNS.map((x) => x.key).filter((k) => cols.includes(k)) });
                    }}
                  />
                  {popisekJadra(c.label)}
                </label>
              ))}
            </Row>
            <Row label={tr("Řádek Celkem")}>
              <select className="ui-select" value={block.showTotal === false ? "no" : "yes"} onChange={(e) => upd({ showTotal: e.target.value === "yes" })}>
                <option value="yes">{tr("Zobrazit", undefined, "editor dokumentů")}</option>
                <option value="no">{tr("Skrýt")}</option>
              </select>
            </Row>
            <WhenSelect value={block.when} onChange={(w) => upd({ when: w })} />
          </>
        )}
        {block.type === "text" && (
          <>
            <Row label={tr("Nadpis bloku")} hint={tr("Nepovinný.")}>
              <input className="ui-input" value={block.title ?? ""} onChange={(e) => upd({ title: e.target.value })} />
            </Row>
            <Row label={tr("Text")} hint={tr("Prázdný řádek odděluje odstavce. Tučně: <b>text</b>.")}>
              <TextWithVars multiline value={block.content} onChange={(v) => upd({ content: v })} />
            </Row>
            <div className="in-inline">
              <Row label={tr("Velikost")}>
                <select className="ui-select" value={block.size ?? "normal"} onChange={(e) => upd({ size: e.target.value as "normal" | "small" })}>
                  <option value="normal">{tr("Běžná")}</option>
                  <option value="small">{tr("Malá (právní text)")}</option>
                </select>
              </Row>
              <Row label={tr("Zarovnání")}>
                <select className="ui-select" value={block.align ?? "left"} onChange={(e) => upd({ align: e.target.value as "left" | "justify" | "center" })}>
                  <option value="left">{tr("Vlevo")}</option>
                  <option value="justify">{tr("Do bloku")}</option>
                  <option value="center">{tr("Na střed")}</option>
                </select>
              </Row>
              <Row label={tr("Sloupce")}>
                <select className="ui-select" value={String(block.columns ?? 1)} onChange={(e) => upd({ columns: Number(e.target.value) as 1 | 2 })}>
                  <option value="1">{tr("Jeden")}</option>
                  <option value="2">{tr("Dva (šetří místo)")}</option>
                </select>
              </Row>
            </div>
            <WhenSelect value={block.when} onChange={(w) => upd({ when: w })} />
          </>
        )}
        {block.type === "heading" && (
          <>
            <Row label={tr("Text nadpisu")}>
              <TextWithVars value={block.text} onChange={(v) => upd({ text: v })} />
            </Row>
            <Row label={tr("Velikost")}>
              <select className="ui-select" value={String(block.level ?? 2)} onChange={(e) => upd({ level: Number(e.target.value) as 1 | 2 })}>
                <option value="2">{tr("Nadpis oddílu")}</option>
                <option value="1">{tr("Velký nadpis")}</option>
              </select>
            </Row>
          </>
        )}
        {block.type === "spacer" && (
          <Row label={tr("Výška (mm)")}>
            <input type="number" className="ui-input" min={1} max={80} value={block.height} onChange={(e) => upd({ height: Math.max(1, Math.min(80, Number(e.target.value) || 1)) })} />
          </Row>
        )}
        {block.type === "divider" && <p className="in-sub">{tr("Tenká linka přes celou šířku. Nemá žádné nastavení.")}</p>}
        {block.type === "columns" && (
          <>
            <p className="in-sub">{tr("Bloky ve sloupcích upravíte kliknutím na ně v dokumentu nebo v osnově.")}</p>
            <div className="in-actions">
              <button type="button" className="ui-btn" onClick={() => p.onAddToColumn(block.id, "left")}>
                {tr("+ Blok vlevo")}
              </button>
              <button type="button" className="ui-btn" onClick={() => p.onAddToColumn(block.id, "right")}>
                {tr("+ Blok vpravo")}
              </button>
            </div>
          </>
        )}
        {block.type === "signature" && (
          <>
            <Row label={tr("Popisek pod čárou")}>
              <TextWithVars value={block.label} onChange={(v) => upd({ label: v })} />
            </Row>
            <div className="in-inline">
              <Row label={tr("Zarovnání")}>
                <select className="ui-select" value={block.align ?? "left"} onChange={(e) => upd({ align: e.target.value as "left" | "center" | "right" })}>
                  <option value="left">{tr("Vlevo")}</option>
                  <option value="center">{tr("Na střed")}</option>
                  <option value="right">{tr("Vpravo")}</option>
                </select>
              </Row>
              <Row label={tr("Šířka čáry (mm)")}>
                <input type="number" className="ui-input" min={20} max={120} value={block.width ?? 50} onChange={(e) => upd({ width: Math.max(20, Math.min(120, Number(e.target.value) || 50)) })} />
              </Row>
            </div>
          </>
        )}
        {block.type === "photos" && (
          <>
            <Row label={tr("Nadpis")} hint={tr("Výchozí „Fotodokumentace“.")}>
              <input className="ui-input" value={block.title ?? ""} onChange={(e) => upd({ title: e.target.value })} />
            </Row>
            <Row label={tr("Rozložení")}>
              <select className="ui-select" value={block.mode} onChange={(e) => upd({ mode: e.target.value as "pages" | "grid" })}>
                <option value="pages">{tr("Každá fotka na vlastní straně")}</option>
                <option value="grid">{tr("Mřížka v dokumentu")}</option>
              </select>
            </Row>
            <WhenSelect value={block.when} onChange={(w) => upd({ when: w })} />
          </>
        )}
        {block.type === "warranty" && (
          <>
            <Row label={tr("Nadpis")}>
              <input className="ui-input" value={block.title ?? ""} placeholder={"Záruka" /* bez-prekladu: co se na dokladu vytiskne */} onChange={(e) => upd({ title: e.target.value })} />
            </Row>
            <p className="in-sub">{tr("Délku záruky a datum posílá jobi ze zakázky. Nastavíte ji v Nastavení → Průběh zakázky → Reklamace a záruka.")}</p>
            <WhenSelect value={block.when} onChange={(w) => upd({ when: w })} />
          </>
        )}
        {block.type === "vatSummary" && <WhenSelect value={block.when} onChange={(w) => upd({ when: w })} />}
        {block.type === "payment" && (
          <>
            <Row label={tr("Nadpis")}>
              <input className="ui-input" value={block.title ?? ""} onChange={(e) => upd({ title: e.target.value })} />
            </Row>
            <Row label={tr("QR platba")}>
              <select className="ui-select" value={block.showQr === false ? "no" : "yes"} onChange={(e) => upd({ showQr: e.target.value === "yes" })}>
                <option value="yes">{tr("Zobrazit", undefined, "editor dokumentů")}</option>
                <option value="no">{tr("Skrýt")}</option>
              </select>
            </Row>
            <WhenSelect value={block.when} onChange={(w) => upd({ when: w })} />
          </>
        )}
      </div>
    </div>
  );
}

function FieldsEditor({ block, onChange }: { block: Extract<Block, { type: "fields" }>; onChange: (b: Block) => void }) {
  const setRows = (rows: FieldRow[]) => onChange({ ...block, rows });
  const setRow = (id: string, patch: Partial<FieldRow>) => setRows(block.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= block.rows.length) return;
    const rows = [...block.rows];
    [rows[i], rows[j]] = [rows[j], rows[i]];
    setRows(rows);
  };
  return (
    <>
      <Row label={tr("Nadpis tabulky")} hint={tr("Nepovinný.")}>
        <input className="ui-input" value={block.title ?? ""} onChange={(e) => onChange({ ...block, title: e.target.value })} />
      </Row>
      <Row label={tr("Řádky")} hint={tr("Řádek bez hodnoty se při tisku vynechá.")}>
        <div>
          {block.rows.map((r, i) => (
            <div key={r.id} className="fr-row">
              <div className="fr-fields">
                <input className="ui-input" value={r.label} placeholder={tr("Štítek (např. Číslo zakázky)")} onChange={(e) => setRow(r.id, { label: e.target.value })} />
                <RowValueInput value={r.value} onChange={(v) => setRow(r.id, { value: v })} />
              </div>
              <div className="btns">
                <button type="button" className="icon-btn" title={tr("Výš")} onClick={() => move(i, -1)}>
                  ↑
                </button>
                <button type="button" className="icon-btn" title={tr("Níž")} onClick={() => move(i, 1)}>
                  ↓
                </button>
                <button type="button" className="icon-btn danger" title={tr("Odebrat řádek")} onClick={() => setRows(block.rows.filter((x) => x.id !== r.id))}>
                  ✕
                </button>
              </div>
            </div>
          ))}
          <div className="in-actions">
            <VariablePicker label={tr("Přidat řádek z údaje")} onPick={(k) => setRows([...block.rows, fieldRowFromVariable(k)])} />
            <button type="button" className="ui-btn ui-btn-sm" onClick={() => setRows([...block.rows, novyRadek()])}>
              {tr("+ Vlastní řádek")}
            </button>
          </div>
        </div>
      </Row>
      <Row label={tr("Rozložení")}>
        <select className="ui-select" value={block.layout ?? "grid"} onChange={(e) => onChange({ ...block, layout: e.target.value as "grid" | "table" })}>
          <option value="grid">{tr("Mřížka (dva sloupce, štítek nad hodnotou)")}</option>
          <option value="table">{tr("Tabulka (štítek vlevo, hodnota vpravo)")}</option>
        </select>
      </Row>
      <WhenSelect value={block.when} onChange={(w) => onChange({ ...block, when: w })} />
    </>
  );
}

function RowValueInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="fr-value">
      <input ref={ref} className="ui-input" value={value} placeholder={tr("Hodnota nebo {{…}}")} onChange={(e) => onChange(e.target.value)} />
      <VariablePicker label="" align="right" onPick={(k) => onChange(insertAtCursor(ref.current, value, `{{${k}}}`))} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Prvek slotu
// ---------------------------------------------------------------------------

function SlotItemPanel(p: Props & { item: SlotItem; slot: SlotName }) {
  const { item, slot, onUpdateSlotItem, onRemoveSlotItem, onMoveSlotItem } = p;
  const upd = <T extends SlotItem>(patch: Partial<T>) => onUpdateSlotItem(item.id, (i) => ({ ...i, ...patch }) as SlotItem);
  return (
    <div className="ed-pane">
      <div className="ed-pane-head">
        {tr("Prvek")}
        <span className="spacer" />
        <button type="button" className="icon-btn danger" title={tr("Odebrat")} onClick={() => onRemoveSlotItem(item.id)}>
          ✕
        </button>
        <CloseBtn onClose={p.onClose} />
      </div>
      <div className="ed-pane-body">
        <h3 className="in-title">{popisekJadra(SLOT_ITEM_LABELS[item.type])}</h3>
        <Row label={tr("Umístění")} hint={tr("Nebo prvek přetáhněte přímo v dokumentu.")}>
          <select className="ui-select" value={slot} onChange={(e) => onMoveSlotItem(item.id, e.target.value as SlotName, 999)}>
            {SLOT_NAMES.map((s) => (
              <option key={s} value={s}>
                {popisekJadra(SLOT_LABELS[s])}
              </option>
            ))}
          </select>
        </Row>
        {item.type === "title" && (
          <>
            <Row label={tr("Text")} hint={tr("Prázdné = název typu dokumentu.")}>
              <TextWithVars value={item.text ?? ""} onChange={(v) => upd({ text: v })} />
            </Row>
            <Row label={tr("Styl")}>
              <select className="ui-select" value={item.style ?? "plain"} onChange={(e) => upd({ style: e.target.value as "box" | "plain" })}>
                <option value="plain">{tr("Bez rámečku")}</option>
                <option value="box">{tr("V rámečku")}</option>
              </select>
            </Row>
            <Row label={tr("Velikost názvu")} hint={tr("Jen text názvu (např. Zakázkový list); číslo dokumentu zůstává stejně velké.")}>
              <select className="ui-select" value={item.size ?? "m"} onChange={(e) => upd({ size: e.target.value as TitleSize })}>
                <option value="s">{tr("Malý")}</option>
                <option value="m">{tr("Střední (výchozí)")}</option>
                <option value="l">{tr("Velký")}</option>
                <option value="xl">{tr("Extra velký")}</option>
              </select>
            </Row>
            <Row label={tr("Číslo dokumentu")} hint={tr("Číslo zakázky, reklamace nebo faktury z jobi, velkým písmem.")}>
              <select className="ui-select" value={item.showNumber === false ? "no" : "yes"} onChange={(e) => upd({ showNumber: e.target.value === "yes" })}>
                <option value="yes">{tr("Zobrazit", undefined, "editor dokumentů")}</option>
                <option value="no">{tr("Skrýt")}</option>
              </select>
            </Row>
            <Row label={tr("Datum pod číslem")}>
              <select className="ui-select" value={item.showDate ? "yes" : "no"} onChange={(e) => upd({ showDate: e.target.value === "yes" })}>
                <option value="yes">{tr("Zobrazit", undefined, "editor dokumentů")}</option>
                <option value="no">{tr("Skrýt")}</option>
              </select>
            </Row>
          </>
        )}
        {item.type === "brand" && (
          <Row label={tr("Kontakty pod názvem")}>
            <select className="ui-select" value={item.showContact === false ? "no" : "yes"} onChange={(e) => upd({ showContact: e.target.value === "yes" })}>
              <option value="yes">{tr("Zobrazit", undefined, "editor dokumentů")}</option>
              <option value="no">{tr("Jen název")}</option>
            </select>
          </Row>
        )}
        {item.type === "logo" && (
          <Row label={tr("Výška (mm)")} hint={tr("Obrázek loga nastavíte ve Značce.")}>
            <input type="number" className="ui-input" min={6} max={40} value={item.height ?? 16} onChange={(e) => upd({ height: Math.max(6, Math.min(40, Number(e.target.value) || 16)) })} />
          </Row>
        )}
        {item.type === "stamp" && (
          <>
            <Row label={tr("Popisek pod čárou")}>
              <TextWithVars value={item.label ?? ""} onChange={(v) => upd({ label: v })} />
            </Row>
            <Row label={tr("Výška razítka (mm)")} hint={tr("Obrázek razítka nastavíte ve Značce.")}>
              <input type="number" className="ui-input" min={8} max={50} value={item.height ?? 22} onChange={(e) => upd({ height: Math.max(8, Math.min(50, Number(e.target.value) || 22)) })} />
            </Row>
          </>
        )}
        {item.type === "qr" && (
          <>
            <Row label={tr("Obsah QR kódu")} hint={tr("Stav zakázky online: odkaz na zákaznický portál, jobi ho doplní při tisku. Zákazník na něm vidí stav, fotky, nabídku ke schválení a podpis.")}>
              <select className="ui-input" value={item.source ?? "review"} onChange={(e) => upd({ source: e.target.value === "portal" ? "portal" : "review" })}>
                <option value="review">{tr("Hodnocení servisu (odkaz ze Značky)")}</option>
                <option value="portal">{tr("Stav zakázky online (zákaznický portál)")}</option>
              </select>
            </Row>
            <Row label={tr("Text vedle QR")} hint={item.source === "portal" ? tr("Prázdné = „Stav zakázky sledujte online – načtěte QR kód.“") : tr("Prázdné = text ze Značky.")}>
              <TextWithVars value={item.text ?? ""} onChange={(v) => upd({ text: v })} />
            </Row>
            <Row label={tr("Velikost (mm)")}>
              <input type="number" className="ui-input" min={12} max={40} value={item.size ?? 22} onChange={(e) => upd({ size: Math.max(12, Math.min(40, Number(e.target.value) || 22)) })} />
            </Row>
          </>
        )}
        {item.type === "signature" && (
          <>
            <Row label={tr("Popisek pod čárou")}>
              <TextWithVars value={item.label} onChange={(v) => upd({ label: v })} />
            </Row>
            <Row label={tr("Šířka čáry (mm)")}>
              <input type="number" className="ui-input" min={20} max={120} value={item.width ?? 50} onChange={(e) => upd({ width: Math.max(20, Math.min(120, Number(e.target.value) || 50)) })} />
            </Row>
          </>
        )}
        {item.type === "text" && (
          <>
            <Row label={tr("Text")}>
              <TextWithVars multiline value={item.content} onChange={(v) => upd({ content: v })} />
            </Row>
            <Row label={tr("Velikost")}>
              <select className="ui-select" value={item.size ?? "small"} onChange={(e) => upd({ size: e.target.value as "normal" | "small" })}>
                <option value="normal">{tr("Běžná")}</option>
                <option value="small">{tr("Malá")}</option>
              </select>
            </Row>
          </>
        )}
        {item.type === "contact" && <p className="in-sub">{tr("Název, telefon, e-mail a web servisu z jobi v jednom řádku.")}</p>}
        {item.type === "pageNumber" && <p className="in-sub">{tr("Číslo strany a celkový počet stran.")}</p>}
      </div>
    </div>
  );
}
