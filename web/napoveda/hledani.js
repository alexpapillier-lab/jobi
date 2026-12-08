// Vygenerováno ze src/lib – needitovat, spusť npm run napoveda.
/**
 * Hledání v nápovědě – jeden kód pro web (appjobi.com/napoveda, generátor ho
 * přeloží do web/napoveda/hledani.js) i pro panel „?“ v aplikaci.
 *
 * Bez závislostí a bez serveru: index (web/napoveda/index.json) se načte
 * celý a hledá se v prohlížeči. Umí češtinu bez diakritiky, jednoduché
 * skloňování („faktura“ najde „fakturu“), synonyma ze slovníku
 * (docs/napoveda/synonyma.txt) a běžné překlepy (jedno písmeno, u dlouhých
 * slov dvě). Všechna slova dotazu musí něco najít; když nenajdou, zkusí se
 * méně přísně (aspoň polovina slov).
 *
 * Dotaz se nikam neposílá ani neukládá.
 */
export const MIN_DELKA = 2;
export function normalizuj(s) {
    return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}
/** Slova bez diakritiky; jednopísmenná a čistě spojovací vynechá. */
const STOP = new Set(["a", "i", "v", "s", "z", "k", "o", "u", "na", "do", "se", "si", "je", "to", "jak", "co", "kde", "pro", "ze", "po", "od", "za", "mi", "me", "muj", "moje"]);
export function tokeny(s) {
    return normalizuj(s).split(/[^a-z0-9]+/).filter((t) => t.length >= 2 && !STOP.has(t));
}
/** Hrubý český kmen: „faktury“, „fakturu“, „fakturou“ → „faktur“. */
export function kmen(t) {
    if (t.length < 5)
        return t;
    return t.replace(/(ovani|ami|ach|ech|emi|ove|ovi|ych|ymi|ou|em|um|ym|ho|mu|a|e|i|o|u|y)$/, "");
}
/** Damerau-Levenshtein se stropem; nad strop vrací strop + 1. */
export function vzdalenost(a, b, strop) {
    if (Math.abs(a.length - b.length) > strop)
        return strop + 1;
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++)
        d[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
        let min = Infinity;
        for (let j = 1; j <= b.length; j++) {
            const c = a[i - 1] === b[j - 1] ? 0 : 1;
            d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
                d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
            min = Math.min(min, d[i][j]);
        }
        if (min > strop)
            return strop + 1;
    }
    return d[a.length][b.length];
}
/** Jak dobře slovo dotazu odpovídá slovu dokumentu (0 = vůbec). */
export function shoda(q, t) {
    if (q === t)
        return 1;
    if (q.length >= 3 && t.startsWith(q))
        return 0.85;
    const kq = kmen(q);
    if (kq.length >= 4 && kq === kmen(t))
        return 0.9;
    if (q.length >= 4) {
        const strop = q.length >= 8 ? 2 : 1;
        if (vzdalenost(q, t, strop) <= strop)
            return 0.6;
        if (kq.length >= 4 && vzdalenost(kq, kmen(t), 1) <= 1)
            return 0.55;
    }
    return 0;
}
/**
 * Slovník synonym: každý řádek je skupina rovnocenných výrazů oddělených
 * čárkou („sms, esemeska, textovka“). Prázdné řádky a # komentáře se přeskočí.
 */
export function nactiSynonyma(text) {
    var _a;
    const mapa = new Map();
    for (const radek of text.split("\n")) {
        const r = radek.trim();
        if (!r || r.startsWith("#"))
            continue;
        const skupina = r.split(",").map((x) => tokeny(x).join(" ")).filter(Boolean);
        for (const v of skupina)
            mapa.set(v, [...new Set([...((_a = mapa.get(v)) !== null && _a !== void 0 ? _a : []), ...skupina.filter((x) => x !== v)])]);
    }
    return mapa;
}
export function pripravIndex(dokumenty, synonyma = new Map()) {
    return {
        synonyma: synonyma instanceof Map ? synonyma : new Map(synonyma),
        dokumenty: dokumenty.map((dok) => {
            var _a, _b, _c, _d;
            return ({
                dok,
                pole: [
                    { tokeny: tokeny(dok.nazev), vaha: 10 },
                    { tokeny: ((_a = dok.klicova_slova) !== null && _a !== void 0 ? _a : []).flatMap(tokeny), vaha: 7 },
                    { tokeny: ((_b = dok.sekce) !== null && _b !== void 0 ? _b : []).flatMap((s) => tokeny(s.nadpis)), vaha: 5 },
                    { tokeny: tokeny(dok.shrnuti), vaha: 4 },
                    { tokeny: ((_c = dok.sekce) !== null && _c !== void 0 ? _c : []).flatMap((s) => tokeny(s.text)), vaha: 1 },
                ],
                sekce: ((_d = dok.sekce) !== null && _d !== void 0 ? _d : []).filter((s) => s.id).map((s) => ({ id: s.id, nadpis: s.nadpis, tokeny: tokeny(`${s.nadpis} ${s.nadpis} ${s.text}`) })),
            });
        }),
    };
}
function nejlepsi(slova, seznam) {
    // slova = alternativy jednoho slova dotazu (slovo + synonyma)
    let m = 0;
    for (const alternativy of slova)
        for (const [i, q] of alternativy.entries()) {
            const koef = i === 0 ? 1 : 0.8;
            for (const t of seznam) {
                const s = shoda(q, t) * koef;
                if (s > m)
                    m = s;
                if (m === 1)
                    return 1;
            }
        }
    return m;
}
export function hledej(index, dotaz, limit = 8) {
    if (normalizuj(dotaz).trim().length < MIN_DELKA)
        return [];
    const slova = tokeny(dotaz);
    if (slova.length === 0)
        return [];
    // Víceslovná synonyma („denni uzaverka“) se hledají v celém dotazu.
    const celyDotaz = slova.join(" ");
    const alternativy = slova.map((w) => { var _a; return [w, ...((_a = index.synonyma.get(w)) !== null && _a !== void 0 ? _a : []).flatMap((x) => x.split(" "))]; });
    for (const [klic, syn] of index.synonyma)
        if (klic.includes(" ") && celyDotaz.includes(klic))
            alternativy.push([...syn.flatMap((x) => x.split(" "))]);
    const ohodnot = (minimum) => {
        const out = [];
        for (const d of index.dokumenty) {
            let skore = 0;
            let nalezenych = 0;
            for (const alt of alternativy) {
                let nej = 0;
                for (const p of d.pole)
                    nej = Math.max(nej, nejlepsi([alt], p.tokeny) * p.vaha);
                if (nej > 0)
                    nalezenych++;
                skore += nej;
            }
            if (nalezenych < Math.ceil(alternativy.length * minimum) || skore === 0)
                continue;
            let sekce;
            let sekceSkore = 0;
            for (const s of d.sekce) {
                const v = alternativy.reduce((a, alt) => a + nejlepsi([alt], s.tokeny), 0);
                if (v > sekceSkore) {
                    sekceSkore = v;
                    sekce = { id: s.id, nadpis: s.nadpis };
                }
            }
            out.push({ dokument: d.dok, skore: skore * (d.dok.typ === "clanek" ? 1 : 0.9), ...(sekce ? { sekce } : {}) });
        }
        return out.sort((a, b) => b.skore - a.skore).slice(0, limit);
    };
    const prisne = ohodnot(1);
    return prisne.length ? prisne : alternativy.length > 1 ? ohodnot(0.5) : [];
}
/** Dokumenty z web/napoveda/index.json (články a katalog průvodců). */
export function dokumentyZIndexu(index) {
    var _a;
    return [
        ...index.clanky.map((c) => ({ ...c, typ: "clanek" })),
        ...((_a = index.pruvodci) !== null && _a !== void 0 ? _a : []).map((p) => ({ typ: "pruvodce", id: p.id, nazev: p.nazev, shrnuti: p.popis, ...(p.clanek ? { url: `/napoveda/${p.clanek}` } : {}) })),
    ];
}
/**
 * Články k obrazovce, kde uživatel právě je (panel „?“). Klíč je stránka
 * z navigace (`orders`), v Nastavení `settings:<podsekce>`. Přednost mají
 * články vázané na méně obrazovek – jsou o téhle obrazovce konkrétněji.
 */
export function clankyKObrazovce(clanky, page, subsection, limit = 3) {
    const klic = page === "settings" ? (subsection ? `settings:${subsection}` : null) : page;
    if (!klic)
        return [];
    return clanky
        .map((c, i) => { var _a, _b; return ({ c, i, n: (_b = (_a = c.obrazovky) === null || _a === void 0 ? void 0 : _a.length) !== null && _b !== void 0 ? _b : 0 }); })
        .filter((x) => { var _a; return (_a = x.c.obrazovky) === null || _a === void 0 ? void 0 : _a.includes(klic); })
        .sort((a, b) => a.n - b.n || a.i - b.i)
        .slice(0, limit)
        .map((x) => x.c);
}
