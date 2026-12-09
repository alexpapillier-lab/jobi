// Vygenerováno ze src/lib – needitovat, spusť npm run napoveda.
/**
 * Hledací pole na appjobi.com/napoveda. Generátor (scripts/napoveda/sestav.ts)
 * ho přeloží do web/napoveda/hledani-web.js; samotné hledání je
 * v napovedaHledani.ts, stejné jako v aplikaci. Výsledky se skládají přes
 * textContent – nic z indexu ani z dotazu se nevkládá jako HTML.
 */
import { dokumentyZIndexu, hledej, pripravIndex } from "./hledani.js";
export function spustHledaniNaWebu() {
    var _a;
    const pole = document.getElementById("napoveda-hledani");
    const vystup = document.getElementById("napoveda-vysledky");
    if (!pole || !vystup)
        return;
    let index = null;
    let nacitani = null;
    const nacti = () => (nacitani !== null && nacitani !== void 0 ? nacitani : (nacitani = fetch("/napoveda/index.json")
        .then((r) => r.json())
        .then((d) => { var _a; index = pripravIndex(dokumentyZIndexu(d), (_a = d.synonyma) !== null && _a !== void 0 ? _a : []); })
        .catch(() => { vystup.textContent = "Hledání se nepodařilo načíst. Zkontrolujte připojení a obnovte stránku."; })));
    const el = (tag, text, attrs = {}) => {
        const e = document.createElement(tag);
        if (text)
            e.textContent = text;
        for (const [k, v] of Object.entries(attrs))
            e.setAttribute(k, v);
        return e;
    };
    const odkaz = (v) => {
        var _a, _b;
        const d = v.dokument;
        if (d.typ === "pruvodce")
            return (_a = d.url) !== null && _a !== void 0 ? _a : "/napoveda";
        return `${(_b = d.url) !== null && _b !== void 0 ? _b : `/napoveda/${d.id}`}${v.sekce ? `#${v.sekce.id}` : ""}`;
    };
    const vykresli = (dotaz) => {
        vystup.replaceChildren();
        if (!index || dotaz.trim().length < 2)
            return;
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
            if (v.sekce && v.dokument.typ === "clanek")
                a.append(` › ${v.sekce.nadpis}`);
            li.append(a, ` – ${v.dokument.shrnuti}`);
            ul.append(li);
        }
        vystup.append(ul);
    };
    let casovac = 0;
    pole.addEventListener("focus", () => void nacti(), { once: true });
    pole.addEventListener("input", () => {
        window.clearTimeout(casovac);
        casovac = window.setTimeout(() => { var _a; return void ((_a = nacti()) === null || _a === void 0 ? void 0 : _a.then(() => vykresli(pole.value))); }, 120);
    });
    const q = new URLSearchParams(location.search).get("q");
    if (q) {
        pole.value = q;
        void ((_a = nacti()) === null || _a === void 0 ? void 0 : _a.then(() => vykresli(q)));
    }
}
if (typeof document !== "undefined")
    spustHledaniNaWebu();
