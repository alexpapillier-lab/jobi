import { supabase } from "./supabaseClient";
import { logError } from "./errorLog";
import { sloucSeznam } from "./sloucitSnimky";
import { tr } from "../i18n/preklad";

/**
 * Fronta neuložených zápisů do databáze.
 *
 * Proč to existuje: dokud tohle nebylo, každý zápis měl jen jeden pokus.
 * Když v tu vteřinu vypadla síť (uspaný notebook, přepnutá wifi, zaseknutý
 * HTTP klient v Tauri), změna zůstala jen v paměti prohlížeče a při zavření
 * detailu nebo aplikace se ztratila. Uživatel viděl nanejvýš toast, který
 * mezitím zmizel – a druhý den se divil, proč v zakázce chybí oprava.
 *
 * Fronta drží **cílový stav** řádku, ne rozdíl. Opakovaný zápis je proto
 * bezpečný: pošle se `update` podle `id` a poslední stav vyhraje. Vkládání
 * nových řádků sem nepatří – to by opakování mohlo zdvojit.
 *
 * Fronta se ukládá do localStorage, takže přežije i zavření aplikace.
 * Odesílá se při startu, po návratu sítě, při návratu do okna a jednou za
 * půl minuty, dokud v ní něco je.
 */

const KLIC = "jobi_neulozene_zmeny_v1";
/** Víc než tolik položek fronta nedrží – nejstarší se zahodí (a nahlásí). */
const MAX_POLOZEK = 200;
/** Po tolika dnech se položka vzdá; to už je stav v aplikaci dávno jiný. */
const MAX_STARI_MS = 7 * 24 * 60 * 60 * 1000;
/** Po tolika marných pokusech se položka označí za zaseknutou a sama se už nezkouší. */
const POKUSU_DO_ZASEKNUTI = 12;
const INTERVAL_MS = 30_000;
/** Odstupy mezi pokusy. Poslední hodnota platí pro všechny další pokusy. */
const ODSTUPY_MS = [0, 30_000, 60_000, 300_000, 900_000, 1_800_000];

function dalsiOdstup(pokusy: number): number {
  return ODSTUPY_MS[Math.min(pokusy, ODSTUPY_MS.length - 1)];
}

export type PolozkaFronty = {
  /** Stejný klíč = stejný cíl; novější zápis ten starší nahradí. */
  klic: string;
  tabulka: string;
  /** Hodnota sloupce `id` řádku, který se má přepsat. */
  id: string;
  /** Cílový stav sloupců. */
  data: Record<string, unknown>;
  /** Co to je lidsky, do výpisu neuložených změn: „Provedené opravy · E2E250001“. */
  popis: string;
  serviceId: string | null;
  vlozeno: number;
  /** Rozlišení dvou zápisů téhož klíče. `vlozeno` na to nestačí – dva zápisy
   *  ve stejné milisekundě by byly nerozlišitelné a novější by se smazal. */
  poradi?: string;
  pokusy: number;
  posledniChyba?: string;
  /** Opakování nepomáhá (chybí právo, řádek zmizel). Zůstává vidět, ať se to neztratí potichu. */
  zaseknuto?: boolean;
  /** Dřív se nezkouší. Roste s počtem marných pokusů, ať fronta nemlátí do sítě a baterie. */
  dalsiPokusOd?: number;
  /** Kdo změnu udělal. Pod jiným účtem se neodesílá – čeká, až se přihlásí. */
  userId?: string | null;
  /** Sloupce se seznamem: co v nich bylo, než jsem je začal měnit. Podle toho se spojí s databází. */
  zaklad?: Record<string, unknown>;
};

/** Poslední přihlášený. Drží se i chvíli po odhlášení, kdy ještě dobíhají zápisy odcházejícího. */
let prihlaseny: string | null = null;

/** Je to změna někoho jiného, než kdo je teď přihlášený? */
export function ciziZmena(p: PolozkaFronty): boolean {
  return !!p.userId && !!prihlaseny && p.userId !== prihlaseny;
}

const stejnyZaznam = (a: PolozkaFronty, b: PolozkaFronty) => a.klic === b.klic && (a.userId ?? null) === (b.userId ?? null);

/**
 * Základy sloupců, které drží celý seznam (provedené opravy). Fronta je může
 * odeslat o hodinu později; bez základu by přepsala i opravu, kterou mezitím
 * přidal kolega.
 */
const zaklady = new Map<string, unknown>();
const klicZakladu = (tabulka: string, id: string, sloupec: string) => `${tabulka}|${id}|${sloupec}`;

/** Zapamatuje stav z databáze před první neuloženou změnou; `prepsat` jen když žádná nečeká. */
export function zapamatujZaklad(tabulka: string, id: string, sloupec: string, hodnota: unknown, prepsat: boolean): void {
  const k = klicZakladu(tabulka, id, sloupec);
  if (prepsat || !zaklady.has(k)) zaklady.set(k, hodnota);
}

type Radek = { id: string };
const jeSeznam = (x: unknown): x is Radek[] => Array.isArray(x) && x.every((r) => !!r && typeof r === "object" && typeof (r as { id?: unknown }).id === "string");

type Posluchac = (polozky: PolozkaFronty[]) => void;

const posluchaci = new Set<Posluchac>();
/**
 * Čekání, které se nedá popsat jedním `update` řádku – typicky sklad, který
 * se ukládá jako několik závislých požadavků proti snímku z databáze.
 * Do localStorage se neukládá (opakovat by šlo jen s aktuálním snímkem),
 * ale v ukazateli je vidět stejně jako zbytek fronty, aby uživatel nevypnul
 * počítač s tím, že je hotovo.
 */
const mimoFrontu = new Map<string, PolozkaFronty>();
let odesilaSe = false;
let casovac: ReturnType<typeof setInterval> | null = null;
let hlidacSpusten = false;

function nacti(): PolozkaFronty[] {
  try {
    const raw = localStorage.getItem(KLIC);
    if (!raw) return [];
    const p = JSON.parse(raw);
    if (!Array.isArray(p)) return [];
    return p.filter((x): x is PolozkaFronty => !!x && typeof x.klic === "string" && typeof x.tabulka === "string" && typeof x.id === "string");
  } catch {
    return [];
  }
}

function zapis(polozky: PolozkaFronty[]): void {
  try {
    localStorage.setItem(KLIC, JSON.stringify(polozky));
  } catch (error) {
    // Plný localStorage je sám o sobě problém, ale fronta kvůli tomu nesmí spadnout.
    void logError({ code: "fronta.ulozeni_selhalo", error, source: "frontaZapisu.zapis" });
  }
  for (const p of posluchaci) {
    try {
      p([...polozky, ...mimoFrontu.values()]);
    } catch {
      /* posluchač si za svoje chyby může sám */
    }
  }
}

/** Vyhodí, co je staré nebo přeteklo. Vrací pročištěný seznam. */
function proberStare(polozky: PolozkaFronty[]): PolozkaFronty[] {
  const ted = Date.now();
  let zbyva = polozky.filter((p) => ted - p.vlozeno < MAX_STARI_MS);
  if (zbyva.length !== polozky.length) {
    void logError({
      code: "fronta.polozka_vyprsela",
      // bez-prekladu: jen do záznamu chyb
      error: new Error(`Neuložených změn starších než 7 dní: ${polozky.length - zbyva.length}`),
      source: "frontaZapisu.proberStare",
    });
  }
  if (zbyva.length > MAX_POLOZEK) {
    const prebytek = zbyva.length - MAX_POLOZEK;
    zbyva = zbyva.slice(prebytek);
    void logError({
      code: "fronta.pretekla",
      // bez-prekladu: jen do záznamu chyb
      error: new Error(`Fronta neuložených změn přetekla, zahozeno ${prebytek} nejstarších.`),
      source: "frontaZapisu.proberStare",
    });
  }
  return zbyva;
}

/**
 * Zařadí zápis, který se nepovedl, k pozdějšímu odeslání.
 *
 * Volá se z místa, kde `update` selhal. Stejný `klic` se spojí se starším
 * záznamem: u společných sloupců platí novější hodnota, ostatní zůstanou.
 * Zápisy posílají jen změněná pole – kdyby novější záznam starší nahradil,
 * první ze dvou úprav bez spojení by se ztratila.
 */
export function ulozNaPozdeji(vstup: {
  klic: string;
  tabulka: string;
  id: string;
  data: Record<string, unknown>;
  popis: string;
  serviceId?: string | null;
  chyba?: unknown;
}): void {
  const vse = proberStare(nacti());
  const mojeKlic = { klic: vstup.klic, userId: prihlaseny } as PolozkaFronty;
  const drivejsi = vse.find((p) => stejnyZaznam(p, mojeKlic) && p.tabulka === vstup.tabulka && p.id === vstup.id);
  const polozky = vse.filter((p) => !stejnyZaznam(p, mojeKlic));
  const zaklad: Record<string, unknown> = {};
  for (const sloupec of Object.keys(vstup.data)) {
    const k = klicZakladu(vstup.tabulka, vstup.id, sloupec);
    if (zaklady.has(k)) zaklad[sloupec] = zaklady.get(k);
  }
  Object.assign(zaklad, drivejsi?.zaklad);
  polozky.push({
    klic: vstup.klic,
    tabulka: vstup.tabulka,
    id: vstup.id,
    data: { ...drivejsi?.data, ...vstup.data },
    popis: vstup.popis,
    serviceId: vstup.serviceId ?? null,
    vlozeno: Date.now(),
    poradi: novePoradi(),
    pokusy: 0,
    posledniChyba: vstup.chyba ? textChyby(vstup.chyba) : undefined,
    userId: prihlaseny,
    ...(Object.keys(zaklad).length > 0 ? { zaklad } : {}),
  });
  zapis(polozky);
  naplanujOdeslani();
}

/**
 * Přímý zápis (mimo frontu) do řádku, který může mít ve frontě starší změnu.
 *
 * Fronta čeká na další pokus i půl hodiny. Kdo mezitím stav nebo jiné pole
 * změnil znovu a zápis už prošel, tomu by fronta novější hodnotu přepsala
 * starou. Zavolat před zápisem; vrácená funkce po úspěchu odebere zapsané
 * sloupce ze všeho, co ve frontě čekalo už před ním. Co přibylo až během
 * zápisu, je novější a zůstává.
 */
export function primyZapis(tabulka: string, id: string): (data: Record<string, unknown>) => void {
  const cekalo = new Set(nacti().filter((p) => p.tabulka === tabulka && p.id === id).map((p) => p.poradi));
  return (data) => {
    // Zapsaná hodnota je nový stav v databázi, ze kterého vychází další změna.
    for (const [sloupec, hodnota] of Object.entries(data)) {
      const k = klicZakladu(tabulka, id, sloupec);
      if (zaklady.has(k)) zaklady.set(k, hodnota);
    }
    if (cekalo.size === 0) return;
    const pred = nacti();
    const po = pred.flatMap((p) => {
      if (p.tabulka !== tabulka || p.id !== id || !p.poradi || !cekalo.has(p.poradi)) return [p];
      const zbytek = Object.fromEntries(Object.entries(p.data).filter(([k]) => !(k in data)));
      return Object.keys(zbytek).length > 0 ? [{ ...p, data: zbytek }] : [];
    });
    if (JSON.stringify(po) !== JSON.stringify(pred)) zapis(po);
  };
}

let citac = 0;
function novePoradi(): string {
  citac += 1;
  return `${Date.now().toString(36)}-${citac.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function textChyby(err: unknown): string {
  if (!err) return "";
  if (err instanceof Error) return err.message;
  if (typeof err === "object" && err !== null && "message" in err) return String((err as { message: unknown }).message);
  return String(err);
}

/** Chyba, kterou opakování nespraví: chybí právo, řádek už neexistuje, data neprojdou kontrolou. */
export function jeTrvalaChyba(err: unknown): boolean {
  const kod = typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code) : "";
  if (["42501", "PGRST116", "23503", "23514", "23505", "22P02"].includes(kod)) return true;
  const t = textChyby(err).toLowerCase();
  return t.includes("row-level security") || t.includes("not authorized") || t.includes("violates");
}

/** Výpadek spojení (ne odpověď databáze). Zkouší se dál, i kdyby trval celou noc. */
function jeVypadekSite(err: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return /failed to fetch|load failed|networkerror|network request|fetch failed|timed? ?out|connection/i.test(textChyby(err));
}

/** Zahodí změnu, kterou nejde uložit. Jen na výslovné kliknutí. */
export function zahodZmenu(polozka: PolozkaFronty): void {
  zapis(nacti().filter((p) => !(stejnyZaznam(p, polozka) && p.poradi === polozka.poradi)));
}

/** Kolik změn čeká na uložení (včetně čekání mimo frontu). */
export function neulozeneZmeny(): PolozkaFronty[] {
  return [...nacti(), ...mimoFrontu.values()];
}

/**
 * Ohlásí (nebo odvolá) čekání, které si opakování řídí samo – volající má
 * vlastní smyčku a jen chce, aby o něm uživatel věděl. `popis: null` čekání
 * odvolá, jakmile se uložení povede.
 */
export function nahlasCekani(klic: string, popis: string | null, chyba?: unknown): void {
  if (popis === null) {
    if (!mimoFrontu.delete(klic)) return;
  } else {
    mimoFrontu.set(klic, {
      klic,
      tabulka: "",
      id: "",
      data: {},
      popis,
      serviceId: null,
      vlozeno: mimoFrontu.get(klic)?.vlozeno ?? Date.now(),
      pokusy: (mimoFrontu.get(klic)?.pokusy ?? 0) + 1,
      posledniChyba: chyba ? textChyby(chyba) : undefined,
    });
  }
  for (const p of posluchaci) {
    try {
      p(neulozeneZmeny());
    } catch {
      /* posluchač si za svoje chyby může sám */
    }
  }
}

/** Přihlásí se k odběru změn fronty; vrací odhlášení. */
export function naFrontu(cb: Posluchac): () => void {
  posluchaci.add(cb);
  cb(neulozeneZmeny());
  return () => posluchaci.delete(cb);
}

/**
 * Pošle, co ve frontě je. Položky jdou po jedné a v pořadí vložení, ať se
 * dva zápisy do stejného řádku nepřetlačí.
 */
export async function odesliFrontu(vcetneZaseknutych = false): Promise<{ odeslano: number; zbyva: number; cekaNaSpojeni: number }> {
  /** `cekaNaSpojeni` = moje změny, které ještě projít můžou (ne zaseknuté ani cizí). */
  const vysledek = (odeslano: number) => {
    const vse = nacti();
    return { odeslano, zbyva: vse.length, cekaNaSpojeni: vse.filter((p) => !p.zaseknuto && !ciziZmena(p)).length };
  };
  if (odesilaSe) return vysledek(0);
  const klient = supabase;
  if (!klient) return vysledek(0);
  /*
   * Bez přihlášení se neodesílá. Odhlášený klient posílá zápis jen s anonym
   * klíčem, RLS ho zahodí a čekající změny by se spálily proti cizímu (nebo
   * žádnému) účtu. Fronta počká, až se přihlásí ten, komu data patří.
   */
  try {
    const { data } = await klient.auth.getSession();
    if (!data?.session) return vysledek(0);
    prihlaseny = data.session.user?.id ?? null;
  } catch {
    return vysledek(0);
  }
  odesilaSe = true;
  let odeslano = 0;
  try {
    const fronta = proberStare(nacti());
    if (fronta.length === 0) {
      zapis(fronta);
      return vysledek(0);
    }
    const ted = Date.now();
    for (const polozka of [...fronta]) {
      // Změnu odešle jen ten, kdo ji udělal – jinak by v historii stála pod cizím jménem.
      if (ciziZmena(polozka)) continue;
      // Zaseknutou položku sama od sebe nezkoušíme – opakování jí nepomůže
      // a uživatel ji vidí v ukazateli. Pustí ji tlačítkem „Zkusit hned“.
      if (polozka.zaseknuto && !vcetneZaseknutych) continue;
      if (!vcetneZaseknutych && polozka.dalsiPokusOd && polozka.dalsiPokusOd > ted) continue;
      let chyba: unknown = null;
      try {
        /*
         * `.select("id")` tu není pro data, ale pro důkaz.
         *
         * PostgREST na `update`, který nesedí na žádný řádek, odpoví 204 bez
         * chyby – tedy stejně jako na povedený zápis. Fronta pak položku
         * smazala jako uloženou, i když se nezapsalo nic: po odhlášení
         * (RLS nepustí anonyma), po přepnutí na účet bez práv k tomu servisu
         * nebo když zakázku mezitím někdo smazal. Přesně ta tichá ztráta,
         * kvůli které fronta vznikla. Vrácený řádek to rozhodne: když se
         * nevrátí, zápis se nekonal a položka zůstává (a je vidět).
         */
        const { data, error } = await (klient.from(polozka.tabulka) as any)
          .update(await spojSDatabazi(klient, polozka))
          .eq("id", polozka.id)
          .select("id");
        chyba = error ?? null;
        if (!chyba && (!Array.isArray(data) || data.length === 0)) {
          chyba = { code: "PGRST116", message: tr("Řádek se nezapsal – chybí právo, nebo už neexistuje.") };
        }
      } catch (err) {
        chyba = err;
      }

      // Mezitím mohl přibýt novější stav téhož řádku – ten se zahodit nesmí.
      const aktualni = nacti();
      const idx = aktualni.findIndex((p) => stejnyZaznam(p, polozka));
      if (idx < 0) continue;
      // Mezitím mohl přibýt novější stav téhož řádku – ten se zahodit nesmí.
      const stejnaPolozka = polozka.poradi
        ? aktualni[idx].poradi === polozka.poradi
        : aktualni[idx].vlozeno === polozka.vlozeno;
      if (!stejnaPolozka) continue;

      if (!chyba) {
        aktualni.splice(idx, 1);
        odeslano += 1;
        zapis(aktualni);
        continue;
      }

      const pokusy = aktualni[idx].pokusy + 1;
      aktualni[idx] = {
        ...aktualni[idx],
        pokusy,
        posledniChyba: textChyby(chyba),
        zaseknuto: jeTrvalaChyba(chyba) || (pokusy >= POKUSU_DO_ZASEKNUTI && !jeVypadekSite(chyba)),
        dalsiPokusOd: Date.now() + dalsiOdstup(pokusy),
      };
      zapis(aktualni);
      if (jeTrvalaChyba(chyba)) {
        void logError({
          code: "fronta.trvala_chyba",
          error: chyba,
          source: "frontaZapisu.odesliFrontu",
          serviceId: polozka.serviceId,
          context: { tabulka: polozka.tabulka, pokusy },
        });
        continue;
      }
      // Síť je zjevně pořád pryč; zbytek fronty čeká na další kolo.
      break;
    }
    return vysledek(odeslano);
  } finally {
    odesilaSe = false;
  }
}

/** Seznamové sloupce se známým základem spojí s tím, co je v databázi teď. */
async function spojSDatabazi(klient: NonNullable<typeof supabase>, polozka: PolozkaFronty): Promise<Record<string, unknown>> {
  const sloupce = Object.keys(polozka.zaklad ?? {}).filter((s) => s in polozka.data);
  if (sloupce.length === 0) return polozka.data;
  const { data, error } = await (klient.from(polozka.tabulka) as any).select(sloupce.join(",")).eq("id", polozka.id).maybeSingle();
  if (error) throw error;
  if (!data) return polozka.data; // řádek zmizel nebo na něj není právo – rozhodne zápis
  const spojeno = { ...polozka.data };
  for (const s of sloupce) {
    const [zaklad, moje, ted] = [polozka.zaklad?.[s] ?? [], polozka.data[s] ?? [], (data as Record<string, unknown>)[s] ?? []];
    if (jeSeznam(zaklad) && jeSeznam(moje) && jeSeznam(ted)) spojeno[s] = sloucSeznam(zaklad, moje, ted);
  }
  return spojeno;
}

let naplanovano: ReturnType<typeof setTimeout> | null = null;
function naplanujOdeslani(zpozdeniMs = 3000): void {
  if (naplanovano) return;
  naplanovano = setTimeout(() => {
    naplanovano = null;
    void odesliFrontu();
  }, zpozdeniMs);
}

/**
 * Spustí hlídač fronty. Volá se jednou při startu aplikace.
 *
 * Zkusí odeslat hned (po startu tam může být, co nestihl minulý běh), pak
 * po návratu sítě, po návratu do okna a v intervalu, dokud fronta není
 * prázdná.
 */
export function spustHlidacFronty(): void {
  if (hlidacSpusten || typeof window === "undefined") return;
  hlidacSpusten = true;

  try {
    supabase?.auth.onAuthStateChange((_udalost, session) => {
      if (!session?.user?.id || session.user.id === prihlaseny) return;
      prihlaseny = session.user.id;
      zapis(nacti()); // ukazatel přepočítá, které změny jsou cizí
      naplanujOdeslani(1500);
    });
  } catch {
    /* bez odběru se přihlášený zjistí při prvním odeslání */
  }
  naplanujOdeslani(1500);

  window.addEventListener("online", () => {
    // Spojení je zpátky: nečekat na odstup, který narostl během výpadku.
    const vse = nacti();
    if (vse.some((p) => p.dalsiPokusOd && !p.zaseknuto)) zapis(vse.map((p) => (p.zaseknuto ? p : { ...p, dalsiPokusOd: undefined })));
    naplanujOdeslani(500);
  });
  /*
   * Zavírané okno: odeslat, co ve frontě je, hned – naplánovaný `setTimeout`
   * by se už nespustil. Dokončit se to nemusí (odcházející stránka požadavek
   * utne), proto fronta zůstává v localStorage a dopíše se při dalším startu.
   */
  window.addEventListener("pagehide", () => {
    if (nacti().some((p) => !p.zaseknuto)) void odesliFrontu();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") naplanujOdeslani(500);
  });
  casovac = setInterval(() => {
    // Když je prohlížeč offline, nemá smysl budit síť; návrat řeší událost výš.
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    if (nacti().some((p) => !p.zaseknuto)) void odesliFrontu();
  }, INTERVAL_MS);
}

/** Jen pro testy a nouzové vyčištění z konzole. */
export function vycistiFrontu(): void {
  if (casovac) {
    clearInterval(casovac);
    casovac = null;
  }
  hlidacSpusten = false;
  mimoFrontu.clear();
  zaklady.clear();
  prihlaseny = null;
  zapis([]);
}
