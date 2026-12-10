/**
 * „Co se změnilo“ – pár vět z porovnání s minulým obdobím.
 *
 * Společné pro stránku Statistiky (`src/pages/Statistics/coSeZmenilo.ts`)
 * a e-mailový report (`statistics-report-send`) – e-mail tak napíše tytéž
 * věty, které majitel uvidí po otevření Statistik.
 *
 * Majitel nemá čas číst tabulky; chce vědět, co roste, co klesá a kde
 * přichází o peníze. Věty se skládají jen z čísel, která stránka už má
 * (žebříčky oprav a poboček za obě období, klíčová čísla), takže nic
 * nového se ze serveru netahá a nic se nevymýšlí.
 *
 * Prahy jsou schválně hrubé: malý servis s pěti zakázkami za týden by jinak
 * dostával „Výměna baterie +100 %“ ze dvou kusů.
 *
 * Čisté funkce bez Deno API, aby šly testovat ve vitestu.
 */

/** Řádek žebříčku marží – stejná pole jako `MarginRow` stránky. */
export type RadekPostrehu = {
  key: string;
  name: string;
  count: number;
  revenue: number;
  cost: number;
  margin: number;
  marginPct: number;
  noCostData: boolean;
};

/** Z klíčových čísel stačí varování o chybějících nákladech. */
export type KpiPostrehu = { entriesWithoutCost: number; entriesMissingPurchasePrice: number };

function cislo(n: number, desetinnych = 1): string {
  return n.toLocaleString("cs-CZ", { minimumFractionDigits: desetinnych, maximumFractionDigits: desetinnych });
}

function formatCurrencyRounded(amount: number): string {
  return new Intl.NumberFormat("cs-CZ", { style: "currency", currency: "CZK", minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(amount);
}

export type Postreh = {
  typ: "up" | "down" | "warn";
  nadpis: string;
  text: string;
  /** Kam vede odkaz u varování. */
  akce?: "cenik" | "sklad";
  /** Klik zúží statistiky na tuhle opravu. */
  oprava?: string;
};

export type VstupPostrehu = {
  /** „oproti říjnu“; null = porovnání vypnuté. */
  porovnani: string | null;
  opravy: RadekPostrehu[];
  opravyPred: RadekPostrehu[];
  pobocky: RadekPostrehu[];
  pobockyPred: RadekPostrehu[];
  kpi: KpiPostrehu;
  kpiPred: KpiPostrehu | null;
};

/** Nejmenší změna počtu oprav, o které má smysl psát. */
const MIN_ZMENA_KUSU = 3;
const MIN_ZMENA_PODILU = 0.2;
/** Pokles marže opravy v procentních bodech. */
const MIN_POKLES_MARZE = 5;
const MIN_KUSU_PRO_MARZI = 3;
/** Změna tržeb pobočky. */
const MIN_ZMENA_POBOCKY = 0.15;
const MIN_TRZBY_POBOCKY = 1000;

function kusy(n: number): string {
  return `${n.toLocaleString("cs-CZ")}×`;
}

function procenta(p: number): string {
  return `${cislo(p, Math.abs(p) < 10 ? 1 : 0)} %`;
}

function znamenko(n: number, f: (x: number) => string): string {
  return `${n > 0 ? "+" : "−"}${f(Math.abs(n))}`;
}

export function sestavPostrehy(v: VstupPostrehu, limit = 4): Postreh[] {
  const vysledek: Postreh[] = [];
  const kp = v.porovnani;

  if (kp) {
    const pred = new Map(v.opravyPred.map((r) => [r.key, r]));
    // Opravy: největší nárůst a pokles počtu.
    const zmeny = v.opravy
      .map((r) => ({ r, p: pred.get(r.key) }))
      .concat(v.opravyPred.filter((p) => !v.opravy.some((r) => r.key === p.key)).map((p) => ({ r: { ...p, count: 0, revenue: 0, cost: 0, margin: 0 }, p })))
      .map(({ r, p }) => ({ r, p, d: r.count - (p?.count ?? 0) }))
      .filter(({ p, d }) => Math.abs(d) >= MIN_ZMENA_KUSU && Math.abs(d) >= MIN_ZMENA_PODILU * Math.max(1, p?.count ?? 0));
    const rust = [...zmeny].filter((z) => z.d > 0).sort((a, b) => b.d - a.d)[0];
    const pokles = [...zmeny].filter((z) => z.d < 0).sort((a, b) => a.d - b.d)[0];
    if (rust) {
      const dt = rust.r.revenue - (rust.p?.revenue ?? 0);
      vysledek.push({
        typ: "up",
        nadpis: `${rust.r.name} roste`,
        text: `${kusy(rust.r.count)} místo ${kusy(rust.p?.count ?? 0)} ${kp}${Math.abs(dt) >= 1 ? `, tržby ${znamenko(dt, formatCurrencyRounded)}` : ""}.`,
        oprava: rust.r.name,
      });
    }

    // Marže opravy klesla (jen u oprav s náklady a dost kusy v obou obdobích).
    const marze = v.opravy
      .map((r) => ({ r, p: pred.get(r.key) }))
      .filter(({ r, p }) => p && !r.noCostData && !p.noCostData && r.count >= MIN_KUSU_PRO_MARZI && p.count >= MIN_KUSU_PRO_MARZI && r.revenue > 0 && p.revenue > 0)
      .map(({ r, p }) => ({ r, p: p!, d: r.marginPct - p!.marginPct }))
      .filter((z) => z.d <= -MIN_POKLES_MARZE)
      .sort((a, b) => a.d - b.d)[0];
    if (marze) {
      vysledek.push({
        typ: "down",
        nadpis: `${marze.r.name} ztrácí marži`,
        text: `${procenta(marze.r.marginPct)} místo ${procenta(marze.p.marginPct)} ${kp}. Zkontrolujte cenu opravy a nákupní ceny dílů.`,
        oprava: marze.r.name,
      });
    }

    // Pobočky: největší změna tržeb.
    const predPob = new Map(v.pobockyPred.map((r) => [r.key, r]));
    const pob = v.pobocky
      .map((r) => ({ r, p: predPob.get(r.key) }))
      .filter(({ p }) => p && p.revenue >= MIN_TRZBY_POBOCKY)
      .map(({ r, p }) => ({ r, podil: (r.revenue - p!.revenue) / p!.revenue }))
      .filter((z) => Math.abs(z.podil) >= MIN_ZMENA_POBOCKY)
      .sort((a, b) => Math.abs(b.podil) - Math.abs(a.podil))[0];
    if (pob) {
      vysledek.push({
        typ: pob.podil > 0 ? "up" : "down",
        nadpis: `Pobočka ${pob.r.name}`,
        text: `tržby ${znamenko(pob.podil * 100, procenta)} ${kp}, marže ${procenta(pob.r.marginPct)}.`,
      });
    }

    if (pokles) {
      vysledek.push({
        typ: "down",
        nadpis: `${pokles.r.name} ubývá`,
        text: `${kusy(pokles.r.count)} místo ${kusy(pokles.p?.count ?? 0)} ${kp}.`,
        oprava: pokles.r.count > 0 ? pokles.r.name : undefined,
      });
    }
  }

  // Varování platí i bez porovnání – bez nákladů je zisk jen odhad.
  if (v.kpi.entriesWithoutCost > 0) {
    const n = v.kpi.entriesWithoutCost;
    vysledek.push({
      typ: "warn",
      nadpis: `U ${n.toLocaleString("cs-CZ")} ${n === 1 ? "opravy" : "oprav"} chybí náklady`,
      text: "zisk a marže jsou proto vyšší, než ve skutečnosti. Doplňte náklady v ceníku oprav.",
      akce: "cenik",
    });
  }
  if (v.kpi.entriesMissingPurchasePrice > 0) {
    const n = v.kpi.entriesMissingPurchasePrice;
    vysledek.push({
      typ: "warn",
      nadpis: `${n.toLocaleString("cs-CZ")} ${n === 1 ? "oprava má" : n < 5 ? "opravy mají" : "oprav má"} díl bez nákupní ceny`,
      text: "díl se počítá jako 0 Kč. Doplňte nákupní cenu ve skladu.",
      akce: "sklad",
    });
  }

  // Varování ať se vždy vejdou: nejdřív změny, ale aspoň jedno varování.
  const varovani = vysledek.filter((p) => p.typ === "warn");
  const zmenyVety = vysledek.filter((p) => p.typ !== "warn");
  const mistoProZmeny = Math.max(0, limit - Math.min(varovani.length, 1));
  return [...zmenyVety.slice(0, mistoProZmeny), ...varovani].slice(0, limit);
}
