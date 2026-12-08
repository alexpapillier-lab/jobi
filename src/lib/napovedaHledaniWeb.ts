/**
 * Hledací pole na appjobi.com/napoveda. Generátor (scripts/napoveda/sestav.ts)
 * ho přeloží do web/napoveda/hledani-web.js; samotné hledání je
 * v napovedaHledani.ts, stejné jako v aplikaci. Výsledky se skládají přes
 * textContent – nic z indexu ani z dotazu se nevkládá jako HTML.
 */
import { dokumentyZIndexu, hledej, pripravIndex, type PripravenyIndex, type VysledekNapovedy } from "./napovedaHledani.ts";

export function spustHledaniNaWebu(): void {
  const pole = document.getElementById("napoveda-hledani") as HTMLInputElement | null;
  const vystup = document.getElementById("napoveda-vysledky");
  if (!pole || !vystup) return;
  let index: PripravenyIndex | null = null;
  let nacitani: Promise<void> | null = null;
  const nacti = () =>
    (nacitani ??= fetch("/napoveda/index.json")
      .then((r) => r.json())
      .then((d) => { index = pripravIndex(dokumentyZIndexu(d), d.synonyma ?? []); })
      .catch(() => { vystup.textContent = "Hledání se nepodařilo načíst. Zkontrolujte připojení a obnovte stránku."; }));

  const el = (tag: string, text?: string, attrs: Record<string, string> = {}) => {
    const e = document.createElement(tag);
    if (text) e.textContent = text;
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    return e;
  };
  const odkaz = (v: VysledekNapovedy) => {
    const d = v.dokument;
    if (d.typ === "pruvodce") return d.url ?? "/napoveda";
    return `${d.url ?? `/napoveda/${d.id}`}${v.sekce ? `#${v.sekce.id}` : ""}`;
  };
  const vykresli = (dotaz: string) => {
    vystup.replaceChildren();
    if (!index || dotaz.trim().length < 2) return;
    const vysledky = hledej(index, dotaz, 8);
    if (vysledky.length === 0) {
      const p = el("p", "Nic jsme nenašli. Zkuste jiné slovo, třeba „faktura“, „tisk“ nebo „SMS“. Nebo nám napište na ");
      p.append(el("a", "info@appjobi.com", { href: "mailto:info@appjobi.com" }), ". Chybu v aplikaci nahlaste raději přímo v jobi: Nastavení → Moje aplikace → Nápověda a podpora → Nahlásit chybu.");
      vystup.append(p);
      return;
    }
    const ul = el("ul");
    for (const v of vysledky) {
      const li = el("li");
      const a = el("a", undefined, { href: odkaz(v) });
      a.append(el("b", v.dokument.typ === "pruvodce" ? `Průvodce v aplikaci: ${v.dokument.nazev}` : v.dokument.nazev));
      if (v.sekce && v.dokument.typ === "clanek") a.append(` › ${v.sekce.nadpis}`);
      li.append(a, ` – ${v.dokument.shrnuti}`);
      ul.append(li);
    }
    vystup.append(ul);
  };
  let casovac = 0;
  pole.addEventListener("focus", () => void nacti(), { once: true });
  pole.addEventListener("input", () => {
    window.clearTimeout(casovac);
    casovac = window.setTimeout(() => void nacti()?.then(() => vykresli(pole.value)), 120);
  });
  const q = new URLSearchParams(location.search).get("q");
  if (q) { pole.value = q; void nacti()?.then(() => vykresli(q)); }
}

if (typeof document !== "undefined") spustHledaniNaWebu();
