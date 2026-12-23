/**
 * Adresy Jobi adminu (appjobi.com/servisadmin). Směrování je v hashi
 * (#/servisy/<id>/moduly?…): Cloudflare Pages tak nepotřebuje přepisy a každá
 * obrazovka, pohled i otevřený náhled má vlastní adresu.
 *
 * Tvar: #/<sekce>[/<část>][/<záložka>][?klíč=hodnota&…]
 */
export const SEKCE = ["prehled", "servisy", "obchod", "penize", "oznameni", "analytika", "provoz", "lide", "nastaveni"] as const;
export type Sekce = (typeof SEKCE)[number];

export const NAZEV_SEKCE: Record<Sekce, string> = {
  prehled: "Přehled",
  servisy: "Servisy",
  obchod: "Obchod",
  analytika: "Analytika",
  penize: "Peníze",
  oznameni: "Oznámení",
  lide: "Lidé a pravomoci",
  provoz: "Provoz",
  nastaveni: "Nastavení",
};

/** Podstránky sekcí (v navigaci odsazené pod sekcí). */
export const CASTI: Record<Sekce, readonly { id: string; nazev: string }[]> = {
  prehled: [],
  servisy: [],
  // Customer CRM (src/admin/crm/): zájemci a pipeline, interní úkoly, příležitosti, audit změn.
  obchod: [
    { id: "zajemci", nazev: "Zájemci" },
    { id: "ukoly", nazev: "Úkoly" },
    { id: "prilezitosti", nazev: "Příležitosti" },
    { id: "audit", nazev: "Audit změn" },
  ],
  analytika: [
    { id: "live", nazev: "Jobi Live" },
    { id: "adopce", nazev: "Využití funkcí" },
    { id: "onboarding", nazev: "Onboarding" },
    { id: "zdravi", nazev: "Zdraví zákazníků" },
    { id: "porovnani", nazev: "Porovnání servisů" },
    { id: "feedback", nazev: "Feedback Center" },
    { id: "report", nazev: "Měsíční report" },
  ],
  penize: [
    { id: "platby", nazev: "Platby" },
    { id: "faktury", nazev: "Faktury" },
    { id: "provize", nazev: "Provize" },
    { id: "ekonomika", nazev: "Ekonomika" },
  ],
  // Oznámení servisům bývalo podstránkou Analytiky (stará adresa #/analytika/oznameni funguje dál).
  oznameni: [],
  // Kdo má do adminu přístup a co smí (src/admin/lide/) – jen vlastník.
  lide: [],
  provoz: [
    { id: "stav", nazev: "Stav Jobi" },
    { id: "chyby", nazev: "Chyby" },
    { id: "diagnostika", nazev: "Diagnostika servisu" },
    { id: "verze", nazev: "Verze a vydání" },
    { id: "flagy", nazev: "Feature flags" },
    { id: "sms", nazev: "SMS infrastruktura" },
    { id: "spotreba", nazev: "Spotřeba" },
    { id: "incidenty", nazev: "Incidenty a integrita" },
    { id: "pojistky", nazev: "Pojistky odesílání" },
  ],
  nastaveni: [
    { id: "fakturace", nazev: "Fakturace a automat" },
    { id: "moduly", nazev: "Moduly hromadně" },
    { id: "doprava", nazev: "Přeprava DPD a PPL" },
  ],
};

/**
 * Navigace na telefonu: spodní lišta má sekce MOBIL_LISTA + „Další“; list „Další“ ukazuje
 * podstránky všech sekcí z MOBIL_DALSI (i těch ze spodní lišty – např. Peníze → Provize).
 * Uvnitř sekce přepíná podstránky PodnavigaceSekce. Test hlídá, že je dosažitelné všechno.
 */
export const MOBIL_LISTA: readonly Sekce[] = ["prehled", "servisy", "obchod", "penize"];
export const MOBIL_DALSI: readonly Sekce[] = ["penize", "obchod", "oznameni", "analytika", "provoz", "lide", "nastaveni"];

/** Záložky detailu servisu. */
export const ZALOZKY_SERVISU = [
  { id: "souhrn", nazev: "Profil" },
  { id: "moduly", nazev: "Předplatné a moduly" },
  { id: "tym", nazev: "Tým a integrace" },
  { id: "analytika", nazev: "Aktivita" },
  { id: "diagnostika", nazev: "Diagnostika" },
] as const;

/** Starší adresy záložek (odkazy a záložky v prohlížeči fungují dál). */
const ALIAS_ZALOZEK: Record<string, string> = { integrace: "tym", sprava: "souhrn" };

export type Cesta = {
  sekce: Sekce;
  /** Podstránka sekce (penize/provoz/nastaveni). */
  cast?: string;
  /** Jen v sekci servisy: id servisu, nebo „novy“ pro založení. */
  servis?: string;
  /** Jen u detailu servisu. */
  zalozka?: string;
  /** Stav obrazovky: pohled, řazení, hledání, otevřený náhled… */
  parametry?: Record<string, string>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function dekoduj(c: string): string {
  try { return decodeURIComponent(c); } catch { return ""; }
}

/** Neznámá nebo poškozená adresa vede na Přehled – nikdy nespadne. */
export function parseCestu(hash: string): Cesta {
  const [cestaText, dotaz = ""] = hash.replace(/^#\/?/, "").split("?");
  const casti = cestaText.split("/").filter(Boolean).map(dekoduj);
  const parametry: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(dotaz)) if (k && v) parametry[k] = v;
  const p = Object.keys(parametry).length ? { parametry } : {};

  // Oznámení bývalo pod Analytikou – staré odkazy a záložky v prohlížeči vedou na nové místo.
  if (casti[0] === "analytika" && casti[1] === "oznameni") return { sekce: "oznameni", ...p };
  const sekce = (SEKCE as readonly string[]).includes(casti[0]) ? (casti[0] as Sekce) : "prehled";
  if (sekce === "servisy") {
    const servis = casti[1];
    if (servis === "novy") return { sekce, servis: "novy" };
    if (servis && UUID.test(servis)) {
      const z = ALIAS_ZALOZEK[casti[2]] ?? casti[2];
      const zalozka = ZALOZKY_SERVISU.some((x) => x.id === z) ? z : "souhrn";
      return { sekce, servis: servis.toLowerCase(), zalozka, ...p };
    }
    return { sekce, ...p };
  }
  const seznam = CASTI[sekce];
  if (seznam.length === 0) return { sekce, ...p };
  const cast = seznam.some((c) => c.id === casti[1]) ? casti[1] : seznam[0].id;
  return { sekce, cast, ...p };
}

/**
 * Kód pozvánky do adminu z adresy #/pozvanka/<kód> (64 šestnáctkových znaků), jinak null.
 * Kód je za „#“, takže ho prohlížeč neposílá serveru.
 */
export function kodPozvanky(hash: string): string | null {
  const m = /^#\/?pozvanka\/([0-9a-f]{64})$/i.exec(hash.split("?")[0]);
  return m ? m[1].toLowerCase() : null;
}

export function sestavHash(c: Cesta): string {
  const casti: string[] = [c.sekce];
  if (c.sekce === "servisy") {
    if (c.servis) casti.push(c.servis);
    if (c.servis && c.servis !== "novy" && c.zalozka && c.zalozka !== "souhrn") casti.push(c.zalozka);
  } else if (c.cast && CASTI[c.sekce].length) {
    casti.push(c.cast);
  }
  const dotaz = new URLSearchParams(Object.entries(c.parametry ?? {}).filter(([, v]) => v !== "")).toString();
  return "#/" + casti.join("/") + (dotaz ? `?${dotaz}` : "");
}

/** Změní parametry aktuální obrazovky bez nového záznamu v historii. */
export function nastavParametry(cesta: Cesta, zmeny: Record<string, string | null>): void {
  const parametry = { ...(cesta.parametry ?? {}) };
  for (const [k, v] of Object.entries(zmeny)) { if (v === null || v === "") delete parametry[k]; else parametry[k] = v; }
  const novy = sestavHash({ ...cesta, parametry });
  if (novy === window.location.hash) return;
  window.history.replaceState(null, "", novy);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}
