/** Soubory pro překladatele (ChatGPT) a jejich čtení zpátky. */
import { chybyPrekladu, podezreni, type Heslo } from "./slovnik.ts";

export type Radek = { klic: string; cs: string; kontext: string; max?: number; en: string };

/** Kolik toho ChatGPT zvládne najednou, aniž začne vynechávat. */
export const NEJVIC_TEXTU = 250;
export const NEJVIC_ZNAKU = 13000;

/** Český text tak, jak ho vidí překladatel (bez přívěsku s významem, ten je v kontextu). */
const proPrekladatele = (h: Heslo) => h.cs.join("|");

export function radek(h: Heslo): Radek {
  const kontext = [h.kde.join(" / "), h.vyznam && `význam: ${h.vyznam}`, h.cs.length === 3 && "množné číslo", h.oblast.poznamka].filter(Boolean).join("; ");
  return { klic: h.id, cs: proPrekladatele(h), kontext, ...(h.limit ? { max: h.limit } : {}), en: "" };
}

/** Rozdělí hesla do souborů podle části aplikace; texty jedné části drží pohromadě. */
export function rozdel(hesla: Heslo[]): { oblast: string; skupina: number; radky: Radek[] }[] {
  const skupiny = new Map<string, Heslo[]>();
  for (const h of hesla) skupiny.set(h.oblast.id, [...(skupiny.get(h.oblast.id) ?? []), h]);
  const out: { oblast: string; skupina: number; radky: Radek[] }[] = [];
  const poradi = [...skupiny.values()].sort((a, b) => a[0].oblast.skupina - b[0].oblast.skupina || (a[0].oblast.nazev < b[0].oblast.nazev ? -1 : 1));
  for (const s of poradi) {
    s.sort((a, b) => (a.soubory[0] < b.soubory[0] ? -1 : a.soubory[0] > b.soubory[0] ? 1 : 0));
    let radky: Radek[] = [], znaku = 0;
    const uzavri = () => { if (radky.length) out.push({ oblast: s[0].oblast.nazev, skupina: s[0].oblast.skupina, radky }); radky = []; znaku = 0; };
    for (const h of s) {
      const delka = proPrekladatele(h).length;
      if (radky.length >= NEJVIC_TEXTU || (radky.length && znaku + delka > NEJVIC_ZNAKU)) uzavri();
      radky.push(radek(h));
      znaku += delka;
    }
    uzavri();
  }
  return out;
}

/** Přečte odpověď: naše řádky, `{ "k_…": "English" }`, i zabalené do ``` nebo s řečí kolem. */
export function prectiOdpoved(text: string): Map<string, string> {
  const bloky = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  // Čistý JSON se nedělí: ``` může být i uvnitř překladu.
  let cely = false;
  try { JSON.parse(text); cely = true; } catch { /* odpověď s řečí kolem */ }
  const kusy = bloky.length && !cely ? bloky : [text];
  const out = new Map<string, string>();
  for (const kus of kusy) {
    const od = kus.search(/[[{]/), po = Math.max(kus.lastIndexOf("]"), kus.lastIndexOf("}"));
    if (od < 0) continue;
    let data: unknown;
    try { data = JSON.parse(kus.slice(od, po + 1)); } catch (e) {
      // Odpověď useknutá v půlce: celé řádky se vezmou, zbytek se objeví v příštím exportu.
      const cele = [...kus.matchAll(/"(k_[0-9a-f]{10})"\s*(?::|,(?:(?!"klic"\s*:)[\s\S])*?"en"\s*:)\s*("(?:[^"\\]|\\.)*")\s*[,}]/g)];
      if (!cele.length) throw new Error(`Soubor není platný JSON (${(e as Error).message}).`);
      for (const [, id, v] of cele) out.set(id, JSON.parse(v) as string);
      continue;
    }
    const projdi = (v: unknown) => {
      if (Array.isArray(v)) return v.forEach(projdi);
      if (!v || typeof v !== "object") return;
      const o = v as Record<string, unknown>;
      if (typeof o.klic === "string" && typeof o.en === "string") { out.set(o.klic, o.en); return; }
      for (const [k, x] of Object.entries(o)) if (/^k_[0-9a-f]{10}$/.test(k) && typeof x === "string") out.set(k, x); else projdi(x);
    };
    projdi(data);
  }
  return out;
}

export type VysledekImportu = { prijate: Record<string, string>; chyby: string[]; podezrele: string[]; nezname: string[]; prazdne: string[] };

/** Zkontroluje překlady; chybné se nepřijmou a zůstanou česky. */
export function zkontroluj(odpoved: Map<string, string>, podleId: Map<string, Heslo>): VysledekImportu {
  const v: VysledekImportu = { prijate: {}, chyby: [], podezrele: [], nezname: [], prazdne: [] };
  for (const [id, surove] of odpoved) {
    const h = podleId.get(id);
    if (!h) { v.nezname.push(id); continue; }
    if (!surove.trim()) { v.prazdne.push(id); continue; }
    // Mezery na krajích ChatGPT rád ořízne; patří k textu, tak se vrátí podle češtiny.
    const en = h.cs.length === 3 ? surove.split("|").map((t) => t.trim()).join("|")
      : /^\s*/.exec(h.cs[0])![0] + surove.trim() + /\s*$/.exec(h.cs[0])![0];
    const ch = chybyPrekladu(h.klic, en);
    if (ch.length) { v.chyby.push(`${id} „${h.cs.join("|")}“ → „${en}“: ${ch.join("; ")}`); continue; }
    v.prijate[h.klic] = en;
    for (const p of podezreni(h, en)) v.podezrele.push(`${id} „${h.cs.join("|")}“ → „${en}“: ${p}`);
  }
  return v;
}
