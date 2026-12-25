/**
 * Sběrač textů pro překlad aplikace (docs/PREKLAD.md).
 *
 * Projde zdrojový kód jako strom (TypeScript), ne jako text, a vrátí všechny
 * věty, které může vidět člověk. Používá ho export pro překladatele, převod
 * kódu na `tr(…)` i kontrola v testech – všichni tak mluví o týchž větách
 * a klíč z exportu sedí i poté, co se kód převede.
 *
 * Věta = celý kus textu i s proměnnými („Po termínu {n}“) a se značkami
 * („Klikněte na <b>Uložit</b>“), ne útržky mezi závorkami.
 */
import ts from "typescript";
import { createHash } from "node:crypto";

export const CESKA_PISMENA = /[ěščřžýáíéúůťďňĚŠČŘŽÝÁÍÉÚŮŤĎŇ]/;
const PISMENA = /\p{L}{2}/u;

/** Řádkem s touhle poznámkou (na něm nebo nad ním) se text z překladu vyjme. Důvod je povinný. */
export const VYJIMKA = /bez-prekladu:\s*\S+/;
/** Celý úsek: `// bez-prekladu-od: důvod` … `// bez-prekladu-do`. */
const VYJIMKA_OD = /bez-prekladu-od:\s*\S+/;
const VYJIMKA_DO = /bez-prekladu-do\b/;
/** Čísla řádků (od 0), kterých se překlad netýká. */
export function vyjmuteRadky(kod: string): Set<number> {
  const out = new Set<number>();
  let uvnitr = false;
  kod.split("\n").forEach((r, i) => {
    if (VYJIMKA_OD.test(r)) uvnitr = true;
    if (uvnitr) out.add(i);
    if (VYJIMKA_DO.test(r)) uvnitr = false;
    if (VYJIMKA.test(r)) out.add(i).add(i + 1);
  });
  return out;
}

/** Atributy, které člověk vidí nebo mu je přečte čtečka. */
const VIDITELNE_ATRIBUTY = new Set([
  "title", "label", "placeholder", "aria-label", "ariaLabel", "aria-description", "aria-roledescription", "aria-valuetext", "alt", "nadpis", "popis",
  "popisek", "hint", "nazev", "text", "subtitle", "description", "napoveda", "poznamka", "titulek", "potvrdit", "zrusit", "confirmLabel",
  "cancelLabel", "message", "zprava", "actionLabel", "emptyText", "prazdne", "header", "podnadpis",
]);
/** Inline značky: patří do věty, neruší ji. */
const VE_VETE = new Set(["strong", "b", "em", "i", "u", "a", "code", "kbd", "br", "span", "small", "sup", "sub", "mark"]);
/** Volání, jejichž textový argument rozhoduje (hledání, porovnání, databáze), ne zobrazuje. */
const ROZHODUJICI_VOLANI = new Set([
  "includes", "startsWith", "endsWith", "indexOf", "lastIndexOf", "has", "get", "delete", "test", "match", "matchAll", "split", "replace", "replaceAll",
  "localeCompare", "eq", "neq", "in", "is", "not", "or", "filter", "ilike", "like", "contains", "getItem", "setItem", "removeItem", "querySelector",
  "querySelectorAll", "getAttribute", "setAttribute", "addEventListener", "closest", "from", "select", "rpc", "RegExp",
]);

export type Druh = "retezec" | "sablona" | "jsx" | "mnozne" | "prevedene";

export type Dosazeni = { jmeno: string; kod: string };
export type Znacka = { jmeno: string; prvek: ts.JsxElement | ts.JsxSelfClosingElement };

export type Jednotka = {
  druh: Druh;
  /** Český text, u množného čísla tvary 1 | 2–4 | 5+. */
  cs: string[];
  /** Rozlišení stejných slov s různým významem (třetí argument `tr`). */
  vyznam?: string;
  dosazeni: Dosazeni[];
  znacky: Znacka[];
  soubor: string;
  radek: number;
  /** Kde se text ukazuje – věta pro překladatele. */
  kontext: string;
  /** Doporučená nejvyšší délka překladu (tlačítka, záložky, hlavičky sloupců). */
  limit?: number;
  uzel: ts.Node;
  /** U JSX: první a poslední potomek, kterých se věta týká. */
  potomci?: ts.JsxChild[];
  /** Počítaný výraz u množného čísla. */
  pocet?: ts.Expression;
};

export type Riziko = { soubor: string; radek: number; text: string; duvod: string };
export type Sber = { jednotky: Jednotka[]; rizika: Riziko[]; nejiste: Riziko[] };

/** Klíč ve slovníku: text, u množného čísla tvary oddělené `|`, případně význam za `§`. */
export function klicSlovniku(cs: readonly string[], vyznam?: string): string {
  return cs.join("|") + (vyznam ? `§${vyznam}` : "");
}
/** Stálé krátké označení do souborů pro překladatele. Mění se jen se změnou českého textu. */
export function idTextu(klic: string): string {
  return "k_" + createHash("sha256").update(klic, "utf8").digest("hex").slice(0, 10);
}
/** Proměnné a značky v textu: `{n}`, `{{total_price}}`, `<b>`, `</b>`, `<br/>`. */
export function vlozky(text: string): string[] {
  return [...text.matchAll(/\{\{[^{}]+\}\}|\{\w+\}|<\/?[a-z]\w*\s*\/?>/g)].map((m) => m[0].replace(/\s/g, "")).sort();
}

const ENTITY: Record<string, string> = { nbsp: "\u00a0", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", ndash: "–", mdash: "—", hellip: "…", times: "×", middot: "·", rarr: "→", larr: "←", bdquo: "„", ldquo: "“", rdquo: "”" };
export function dekodujEntity(s: string): string {
  return s.replace(/&(#x?[\da-f]+|\w+);/gi, (cele, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
    return ENTITY[e] ?? cele;
  });
}
/** Text v JSX tak, jak ho vykreslí React (odsazení a konce řádků zmizí). */
export function textJsx(raw: string): string {
  const radky = raw.split(/\r?\n/);
  const out = radky
    .map((r, i) => {
      let x = r;
      if (i > 0) x = x.replace(/^[ \t]+/, "");
      if (i < radky.length - 1) x = x.replace(/[ \t]+$/, "");
      return x;
    })
    .filter((x) => x !== "");
  return dekodujEntity(out.join(" "));
}

export function bezZavorek(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
  return e;
}
function jeText(e: ts.Expression): e is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral | ts.TemplateExpression {
  return ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) || ts.isTemplateExpression(e);
}

/** Čitelné jméno proměnné do věty podle výrazu: `subtitle.overdue` → overdue, `cislo(n)` → n. */
function navrhJmena(e0: ts.Expression): string {
  const e = bezZavorek(e0);
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text === "length" || e.name.text === "size" ? "pocet" : e.name.text;
  if (ts.isCallExpression(e)) {
    if (e.arguments.length === 1) {
      const a = bezZavorek(e.arguments[0]);
      if (ts.isIdentifier(a) || ts.isPropertyAccessExpression(a)) return navrhJmena(a);
    }
    if (ts.isPropertyAccessExpression(e.expression)) return navrhJmena(e.expression.expression);
    if (ts.isIdentifier(e.expression)) return e.expression.text;
  }
  if (ts.isElementAccessExpression(e)) return navrhJmena(e.expression);
  if (ts.isBinaryExpression(e)) return navrhJmena(e.left);
  if (ts.isPrefixUnaryExpression(e)) return navrhJmena(e.operand);
  return "x";
}
class Jmena {
  dosazeni: Dosazeni[] = [];
  znacky: Znacka[] = [];
  sf: ts.SourceFile;
  constructor(sf: ts.SourceFile) { this.sf = sf; }
  hodnota(e: ts.Expression): string {
    const kod = e.getText(this.sf);
    const uz = this.dosazeni.find((d) => d.kod === kod);
    if (uz) return `{${uz.jmeno}}`;
    const zaklad = navrhJmena(e).replace(/\W/g, "") || "x";
    let jmeno = zaklad;
    for (let i = 2; this.dosazeni.some((d) => d.jmeno === jmeno); i++) jmeno = `${zaklad}${i}`;
    this.dosazeni.push({ jmeno, kod });
    return `{${jmeno}}`;
  }
  znacka(tag: string, prvek: Znacka["prvek"]): string {
    let jmeno = tag;
    for (let i = 2; this.znacky.some((z) => z.jmeno === jmeno); i++) jmeno = `${tag}${i}`;
    this.znacky.push({ jmeno, prvek });
    return jmeno;
  }
}
function textVyrazu(e: ts.StringLiteral | ts.NoSubstitutionTemplateLiteral | ts.TemplateExpression, j: Jmena): string {
  if (!ts.isTemplateExpression(e)) return e.text;
  return e.head.text + e.templateSpans.map((s) => j.hodnota(s.expression) + s.literal.text).join("");
}

function obsahujeJsx(n: ts.Node): boolean {
  if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) return true;
  return !!ts.forEachChild(n, (c) => obsahujeJsx(c) || undefined);
}
function nazevZnacky(p: ts.JsxElement | ts.JsxSelfClosingElement, sf: ts.SourceFile): string {
  return (ts.isJsxElement(p) ? p.openingElement.tagName : p.tagName).getText(sf);
}
/** Prvek, který může stát uprostřed věty. */
function jeVeVete(c: ts.JsxChild, sf: ts.SourceFile): boolean {
  if (ts.isJsxSelfClosingElement(c)) return nazevZnacky(c, sf) === "br";
  if (!ts.isJsxElement(c) || !VE_VETE.has(nazevZnacky(c, sf))) return false;
  return c.children.every((d) => ts.isJsxText(d) || (ts.isJsxExpression(d) && !(d.expression && obsahujeJsx(d.expression))) || jeVeVete(d, sf));
}
function maPismena(c: ts.JsxChild): boolean {
  if (ts.isJsxText(c)) return PISMENA.test(textJsx(c.text));
  if (ts.isJsxElement(c)) return c.children.some(maPismena);
  return false;
}
function vetaZJsx(potomci: readonly ts.JsxChild[], j: Jmena, sf: ts.SourceFile): string {
  let s = "";
  for (const c of potomci) {
    if (ts.isJsxText(c)) s += textJsx(c.text);
    else if (ts.isJsxExpression(c)) {
      if (!c.expression) continue;
      const e = bezZavorek(c.expression);
      s += ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ? e.text : j.hodnota(c.expression);
    } else if (ts.isJsxSelfClosingElement(c)) s += `<${j.znacka(nazevZnacky(c, sf), c)}/>`;
    else if (ts.isJsxElement(c)) {
      const jm = j.znacka(nazevZnacky(c, sf), c);
      s += `<${jm}>${vetaZJsx(c.children, j, sf)}</${jm}>`;
    }
  }
  return s;
}

/** Tři tvary podle počtu: `n === 1 ? "…" : n < 5 ? "…" : "…"`. */
function mnozneZPodminky(e: ts.ConditionalExpression): { pocet: ts.Expression; tvary: ts.Expression[] } | null {
  const c = bezZavorek(e.condition);
  if (!ts.isBinaryExpression(c) || c.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken || c.right.getText() !== "1") return null;
  const dal = bezZavorek(e.whenFalse);
  if (!ts.isConditionalExpression(dal)) return null;
  const p = dal.condition.getText();
  if (!/<\s*5|<=\s*4/.test(p) || !p.includes(c.left.getText())) return null;
  const tvary = [e.whenTrue, dal.whenTrue, dal.whenFalse].map(bezZavorek);
  return tvary.every(jeText) ? { pocet: c.left, tvary } : null;
}
/** `plural(n, ["…", "…", "…"])` nebo `sklonuj(n, "…", "…", "…")`. */
function mnozneZVolani(e: ts.CallExpression): { pocet: ts.Expression; tvary: ts.Expression[] } | null {
  const jm = e.expression.getText();
  if (!/plural|sklon|tvar|slovo|mnozne/i.test(jm) || !e.arguments.length) return null;
  let tvary: ts.Expression[] = e.arguments.slice(1, 4);
  const pole = tvary.length === 1 ? bezZavorek(tvary[0]) : null;
  if (pole && ts.isArrayLiteralExpression(pole)) tvary = [...pole.elements];
  return tvary.length === 3 && tvary.every(jeText) ? { pocet: e.arguments[0], tvary } : null;
}

function komponenta(n: ts.Node): string {
  let jm = "";
  for (let p: ts.Node | undefined = n; p; p = p.parent) {
    if (ts.isFunctionDeclaration(p) && p.name) jm = p.name.text;
    else if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) jm = p.name.text;
  }
  return jm;
}
function mista(n: ts.Node, sf: ts.SourceFile): { co: string; uzke: boolean } {
  for (let p: ts.Node | undefined = n; p; p = p.parent) {
    if (ts.isJsxAttribute(p)) {
      const a = p.name.getText(sf);
      if (a === "placeholder") return { co: "šedý příklad v prázdném poli", uzke: true };
      if (/^aria-/.test(a)) return { co: "popisek pro čtečku obrazovky", uzke: false };
      if (a === "title") return { co: "nápověda po najetí myší nebo nadpis", uzke: false };
      if (a === "alt") return { co: "popis obrázku", uzke: false };
      if (/label|popisek|nazev/i.test(a)) return { co: "popisek", uzke: true };
      return { co: `text (${a})`, uzke: false };
    }
    if (ts.isJsxElement(p)) {
      const t = nazevZnacky(p, sf);
      if (t === "button" || t === "Button" || /Tlacitko/.test(t)) return { co: "tlačítko", uzke: true };
      if (/^h[1-6]$/.test(t) || /Nadpis|Heading/.test(t)) return { co: "nadpis", uzke: false };
      if (t === "th") return { co: "hlavička sloupce tabulky", uzke: true };
      if (t === "label") return { co: "popisek pole", uzke: false };
      if (t === "option") return { co: "položka výběru", uzke: true };
      if (t === "a") return { co: "odkaz", uzke: false };
      if (t === "p" || t === "li") return { co: "vysvětlující text", uzke: false };
    }
    if (ts.isCallExpression(p)) {
      const f = p.expression.getText(sf);
      if (/toast/i.test(f)) return { co: "krátká hláška v rohu obrazovky", uzke: false };
      if (/confirm|potvrd/i.test(f)) return { co: "potvrzovací okno", uzke: false };
      if (/Error$/.test(f)) return { co: "chybová hláška", uzke: false };
    }
    if (ts.isNewExpression(p) && /Error/.test(p.expression.getText(sf))) return { co: "chybová hláška", uzke: false };
    if (ts.isPropertyAssignment(p)) {
      const k = p.name.getText(sf).replace(/["']/g, "");
      if (/label|popisek|nazev|title|nadpis/i.test(k)) return { co: `popisek (${k})`, uzke: false };
      if (/message|zprava|chyba|error/i.test(k)) return { co: "hláška", uzke: false };
      return { co: `text (${k})`, uzke: false };
    }
    if (ts.isFunctionLike(p)) break;
  }
  return { co: "text", uzke: false };
}
export function doporucenaDelka(cs: string): number {
  return Math.max(cs.length + 6, Math.ceil(cs.length * 1.4));
}

/** Krátká čeština bez háčků („do {cas}“, „vy“) – sama od sebe nevypadá jako věta. */
const KRATKA_CESTINA = /^(vy|ano|ne|ks|celkem|zdarma)$|(^|[\s·(])(do|od|dnes|vy|ne|ano|na|za|pro|po|z|ze|ks|nebo) (?=[\p{L}\d{])|[\s·(](dnes|vy|ks)$/u;

type Verdikt = { ano: true } | { ano: false; riziko?: string; mozna?: boolean };

/** Je textový literál vidět, nebo jen něco řídí? */
function posud(n: ts.StringLiteral | ts.NoSubstitutionTemplateLiteral | ts.TemplateExpression, text: string, sf: ts.SourceFile): Verdikt {
  const cesky = CESKA_PISMENA.test(text);
  let p: ts.Node = n.parent;
  let dite: ts.Node = n;
  while (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p)) { dite = p; p = p.parent; }
  const riziko = (d: string): Verdikt => (cesky ? { ano: false, riziko: d } : { ano: false });
  if (ts.isLiteralTypeNode(p)) return riziko("typ vyjmenovává český text");
  if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isExternalModuleReference(p)) return { ano: false };
  if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.InKeyword].includes(p.operatorToken.kind))
    return riziko("porovnání s českým textem");
  if (ts.isCaseClause(p)) return riziko("větvení podle českého textu");
  if (ts.isPropertyAssignment(p) && p.name === dite) return riziko("český text je klíč objektu");
  if (ts.isElementAccessExpression(p) && p.argumentExpression === dite) return riziko("český text je klíč objektu");
  if (ts.isCallExpression(p) || ts.isNewExpression(p)) {
    const f = p.expression;
    const jm = ts.isPropertyAccessExpression(f) ? f.name.text : f.getText(sf);
    if (/^console\./.test(f.getText(sf)) || jm === "devLog") return { ano: false };
    if (ROZHODUJICI_VOLANI.has(jm) && (p.arguments as readonly ts.Node[] | undefined)?.includes(dite)) return riziko(`hledání nebo porovnání (${jm})`);
  }
  if (ts.isPropertyAssignment(p) && /^(code|source|key|id|className|kod|klic|type|typ|kind)$/.test(p.name.getText(sf)) && !cesky) return { ano: false };
  if (cesky) return { ano: true };
  if (dite.parent && ts.isJsxAttribute(dite.parent) && !VIDITELNE_ATRIBUTY.has(dite.parent.name.getText(sf))) return { ano: false };
  // Bez háčků a čárek: jen tam, kde je jisté, že to někdo uvidí.
  if (!PISMENA.test(text)) return { ano: false, mozna: KRATKA_CESTINA.test(text) };
  if (sourozenecCesky(dite, text, sf)) return { ano: true };
  for (let q: ts.Node = dite; q.parent; q = q.parent) {
    const r = q.parent;
    if (ts.isConditionalExpression(r) && r.condition !== q) continue;
    if (ts.isBinaryExpression(r) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(r.operatorToken.kind) && r.right === q) continue;
    if (ts.isParenthesizedExpression(r)) continue;
    if (ts.isJsxExpression(r)) {
      if (ts.isJsxAttribute(r.parent)) return { ano: VIDITELNE_ATRIBUTY.has(r.parent.name.getText(sf)) && vypadaJakoVeta(text) };
      return { ano: true };
    }
    if (ts.isJsxAttribute(r)) return { ano: VIDITELNE_ATRIBUTY.has(r.name.getText(sf)) };
    if (ts.isPropertyAssignment(r)) return { ano: VIDITELNE_ATRIBUTY.has(r.name.getText(sf).replace(/["']/g, "")) && vypadaJakoVeta(text) };
    if (ts.isCallExpression(r)) return { ano: /toast|confirm|alert|prompt/i.test(r.expression.getText(sf)) && vypadaJakoVeta(text) };
    break;
  }
  // Stín, okraj („0 2px 8px …“) je styl, ne text.
  if (/^[\d\s]*\dpx\b/.test(text)) return { ano: false };
  return { ano: false, mozna: MOZNA_VETA.test(text) || KRATKA_CESTINA.test(text) };
}
/** Slova bez háčků, u kterých stroj nepozná, jestli je někdo uvidí („Vyberte datum“). */
const MOZNA_VETA = /^[+·]?\s*[\p{Lu}\d][\p{L}\d]*( [\p{L}\d:-]+)+[.…?!]?$/u;
/** Všechny texty, které vrací tatáž funkce (bez vnořených funkcí). */
const textyFunkci = new WeakMap<ts.Node, boolean>();
function funkceVraciCesky(f: ts.Node): boolean {
  const uz = textyFunkci.get(f);
  if (uz !== undefined) return uz;
  let nalez = false;
  const vyraz = (e: ts.Expression): void => {
    e = bezZavorek(e);
    if (ts.isConditionalExpression(e)) { vyraz(e.whenTrue); vyraz(e.whenFalse); }
    else if (jeText(e) && CESKA_PISMENA.test(e.getText())) nalez = true;
  };
  const projdi = (n: ts.Node): void => {
    if (ts.isReturnStatement(n) && n.expression) vyraz(n.expression);
    if (!ts.isFunctionLike(n)) ts.forEachChild(n, projdi);
  };
  if (ts.isArrowFunction(f) && !ts.isBlock(f.body)) vyraz(f.body);
  else ts.forEachChild(f, projdi);
  textyFunkci.set(f, nalez);
  return nalez;
}
/** „dni“ vedle „týdnu“, „Po“ vedle „Út“, „1 rezervace“ vedle „5 rezervací“ – slovo bez háčků ve stejné řadě textů. */
function sourozenecCesky(n: ts.Node, text: string, sf: ts.SourceFile): boolean {
  if (/^[a-z][\w-]*$/.test(text) && (/[-_]/.test(text) || /^[a-z]+[A-Z]/.test(text)) || /var\(|--|[=;]|\dpx/.test(text)) return false;
  const p = n.parent;
  if (ts.isArrayLiteralExpression(p)) return p.elements.every(ts.isStringLiteral) && p.elements.some((e) => CESKA_PISMENA.test(e.getText(sf)));
  if (ts.isPropertyAssignment(p) && vypadaJakoVeta(text))
    return p.parent.properties.some((q) => ts.isPropertyAssignment(q) && q !== p && jeText(bezZavorek(q.initializer)) && CESKA_PISMENA.test(q.initializer.getText(sf)) && /^["'`][\p{Lu}]/u.test(q.initializer.getText(sf)));
  let q: ts.Node = n;
  while (ts.isParenthesizedExpression(q.parent) || (ts.isConditionalExpression(q.parent) && q.parent.condition !== q)) {
    q = q.parent;
    if (ts.isConditionalExpression(q)) {
      const vetve = (e: ts.Expression): ts.Expression[] => { e = bezZavorek(e); return ts.isConditionalExpression(e) ? [...vetve(e.whenTrue), ...vetve(e.whenFalse)] : [e]; };
      if (vetve(q).some((e) => jeText(e) && CESKA_PISMENA.test(e.getText(sf)))) return true;
    }
  }
  if (ts.isReturnStatement(q.parent) || (ts.isArrowFunction(q.parent) && q.parent.body === q)) {
    let f: ts.Node = q.parent;
    while (f && !ts.isFunctionLike(f)) f = f.parent;
    return !!f && funkceVraciCesky(f);
  }
  return false;
}
function vypadaJakoVeta(t: string): boolean {
  return /^\s*[+·]?\s*[\p{Lu}\d„(]/u.test(t) || /\p{L}+ \p{L}+/u.test(t);
}

export type VolbySberu = { oblast?: string };

export function seberTexty(soubor: string, kod: string, volby: VolbySberu = {}): Sber {
  const sf = ts.createSourceFile(soubor, kod, ts.ScriptTarget.Latest, true, /\.[jt]sx$/.test(soubor) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const vyjmute = vyjmuteRadky(kod);
  const vysl: Sber = { jednotky: [], rizika: [], nejiste: [] };
  const radekUzlu = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const vyjmuto = (n: ts.Node) => {
    const r = radekUzlu(n);
    return vyjmute.has(r - 1);
  };
  const pridej = (druh: Druh, uzel: ts.Node, cs: string[], j: Jmena, dalsi: Partial<Jednotka> = {}) => {
    if (vyjmuto(uzel)) return;
    const m = mista(ts.isJsxElement(uzel) || ts.isJsxFragment(uzel) ? uzel : uzel, sf);
    const kde = [volby.oblast, komponenta(uzel)].filter(Boolean).join(" › ");
    vysl.jednotky.push({
      druh, cs, dosazeni: j.dosazeni, znacky: j.znacky, soubor, radek: radekUzlu(uzel),
      kontext: `${kde ? `${kde}: ` : ""}${m.co}`, limit: m.uzke && cs[0].length <= 40 ? doporucenaDelka(cs[0]) : undefined, uzel, ...dalsi,
    });
  };
  const castVety = new Map<ts.Node, string>();

  const projdi = (n: ts.Node): void => {
    // Už převedené: tr("…"), trN(n, "…", "…", "…"), trText("…"), <Tr t="…"/>.
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && /^(tr|trN|trText)$/.test(n.expression.text)) {
      const f = n.expression.text;
      const argy = f === "trN" ? n.arguments.slice(1, 4) : n.arguments.slice(0, 1);
      if (argy.length && argy.every((a) => ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a))) {
        const v = n.arguments[f === "trN" ? 5 : f === "trText" ? 1 : 2];
        pridej("prevedene", n, argy.map((a) => (a as ts.StringLiteral).text), new Jmena(sf), v && ts.isStringLiteral(v) ? { vyznam: v.text } : {});
      } else vysl.nejiste.push({ soubor, radek: radekUzlu(n), text: n.getText(sf).slice(0, 80), duvod: `${f}() potřebuje přímo napsaný text; označenou konstantu překládá trD()` });
      n.arguments.forEach((a) => { if (!argy.includes(a) && !(ts.isStringLiteral(a) && a === n.arguments[f === "trN" ? 5 : f === "trText" ? 1 : 2])) projdi(a); });
      return;
    }
    if (ts.isJsxSelfClosingElement(n) && n.tagName.getText(sf) === "Tr") {
      let t: string | null = null, vyznam: string | undefined;
      for (const a of n.attributes.properties) {
        if (!ts.isJsxAttribute(a) || !a.initializer) continue;
        const h = ts.isJsxExpression(a.initializer) && a.initializer.expression ? a.initializer.expression : a.initializer;
        if (a.name.getText(sf) === "t" && (ts.isStringLiteral(h) || ts.isNoSubstitutionTemplateLiteral(h))) t = ts.isJsxExpression(a.initializer) ? h.text : dekodujEntity(h.text);
        else if (a.name.getText(sf) === "vyznam" && ts.isStringLiteral(h)) vyznam = h.text;
        else projdi(a.initializer);
      }
      if (t !== null) pridej("prevedene", n, [t], new Jmena(sf), { vyznam });
      return;
    }
    if (ts.isJsxElement(n) || ts.isJsxFragment(n)) {
      if (ts.isJsxElement(n)) projdi(n.openingElement);
      if (ts.isJsxElement(n) && nazevZnacky(n, sf) === "style") return;
      projdiPotomky(n);
      return;
    }
    const mn = ts.isConditionalExpression(n) ? mnozneZPodminky(n) : ts.isCallExpression(n) ? mnozneZVolani(n) : null;
    if (mn) {
      const j = new Jmena(sf);
      const tvary = mn.tvary.map((t) => textVyrazu(t as ts.StringLiteral, j));
      if (tvary.some((t) => PISMENA.test(t)) && tvary.some((t) => /\p{Ll}/u.test(t))) {
        pridej("mnozne", n, tvary, j, { pocet: mn.pocet });
        return;
      }
    }
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n)) {
      const j = new Jmena(sf);
      const text = ts.isStringLiteral(n) && ts.isJsxAttribute(n.parent) ? dekodujEntity(n.text) : textVyrazu(n, j);
      const v = posud(n, ts.isTemplateExpression(n) ? n.head.text + n.templateSpans.map((s) => s.literal.text).join(" ") : text, sf);
      if (v.ano) {
        const cely = castVety.get(n);
        pridej(ts.isTemplateExpression(n) ? "sablona" : "retezec", n, [text], j);
        if (cely && vysl.jednotky.length) vysl.jednotky[vysl.jednotky.length - 1].kontext += `; vkládá se do věty „${cely}“`;
      } else if (v.mozna && !vyjmuto(n)) vysl.nejiste.push({ soubor, radek: radekUzlu(n), text, duvod: "možná text pro člověka – obalte ho tr(), nebo označte bez-prekladu" });
      else if (v.riziko && !vyjmuto(n)) vysl.rizika.push({ soubor, radek: radekUzlu(n), text, duvod: v.riziko });
      if (ts.isTemplateExpression(n)) n.templateSpans.forEach((s) => { if (v.ano) oznacCasti(s.expression, text); projdi(s.expression); });
      return;
    }
    if (n.kind === ts.SyntaxKind.RegularExpressionLiteral && CESKA_PISMENA.test(n.getText(sf)) && !vyjmuto(n))
      vysl.rizika.push({ soubor, radek: radekUzlu(n), text: n.getText(sf).slice(0, 120), duvod: "vzor s českým textem" });
    if (ts.isPropertyAssignment(n) && ts.isStringLiteral(n.name) && CESKA_PISMENA.test(n.name.text) && !vyjmuto(n))
      vysl.rizika.push({ soubor, radek: radekUzlu(n), text: n.name.text, duvod: "český text je klíč objektu" });
    // Slova pro hledání se nezobrazují, překlad k nim patří zvlášť.
    if (ts.isPropertyAssignment(n)) { if (n.name.getText(sf) !== "keywords") projdi(n.initializer); return; }
    ts.forEachChild(n, projdi);
  };
  const oznacCasti = (n: ts.Node, veta: string): void => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n)) castVety.set(n, veta);
    if (ts.isFunctionLike(n) || ts.isTemplateExpression(n)) return;
    ts.forEachChild(n, (c) => oznacCasti(c, veta));
  };

  const projdiPotomky = (rodic: ts.JsxElement | ts.JsxFragment): void => {
    let beh: ts.JsxChild[] = [];
    const zavri = () => {
      let b = beh;
      beh = [];
      if (!b.some((c) => ts.isJsxText(c) && PISMENA.test(textJsx(c.text)))) { b.forEach(projdiPotomka); return; }
      // Ikona nebo číslo ve značce na kraji do věty nepatří.
      const okraj = (c: ts.JsxChild) => (ts.isJsxText(c) ? textJsx(c.text).trim() === "" : ts.isJsxExpression(c) ? !c.expression || ts.isStringLiteral(c.expression) : !maPismena(c));
      const pred: ts.JsxChild[] = [], za: ts.JsxChild[] = [];
      while (b.length && okraj(b[0])) { pred.push(b[0]); b = b.slice(1); }
      while (b.length && okraj(b[b.length - 1])) { za.unshift(b[b.length - 1]); b = b.slice(0, -1); }
      pred.forEach(projdiPotomka);
      const j = new Jmena(sf);
      const veta = vetaZJsx(b, j, sf);
      pridej("jsx", rodic, [veta.trim()], j, { potomci: b, radek: radekUzlu(b[0]) });
      for (const c of b) {
        if (ts.isJsxExpression(c) && c.expression && !ts.isStringLiteral(c.expression)) { oznacCasti(c.expression, veta.trim()); projdi(c.expression); }
        else if (ts.isJsxElement(c)) vnitrekZnacky(c, veta.trim());
      }
      za.forEach(projdiPotomka);
    };
    const vnitrekZnacky = (p: ts.JsxElement, veta: string): void => {
      projdi(p.openingElement);
      for (const c of p.children) {
        if (ts.isJsxExpression(c) && c.expression && !ts.isStringLiteral(c.expression)) { oznacCasti(c.expression, veta); projdi(c.expression); }
        else if (ts.isJsxElement(c)) vnitrekZnacky(c, veta);
      }
    };
    const projdiPotomka = (c: ts.JsxChild): void => { if (!ts.isJsxText(c)) projdi(c); };
    for (const c of rodic.children) {
      const doVety = ts.isJsxText(c) || (ts.isJsxExpression(c) ? !(c.expression && obsahujeJsx(c.expression)) : !ts.isJsxFragment(c) && jeVeVete(c, sf));
      if (doVety) beh.push(c);
      else { zavri(); projdiPotomka(c); }
    }
    zavri();
  };

  projdi(sf);
  return vysl;
}
