/**
 * Adresy nového adminu (appjobi.com/servisadmin). Směrování je v hashi
 * (#/servisy/<id>/moduly): Cloudflare Pages tak nepotřebuje žádné přepisy
 * a každá obrazovka má vlastní adresu do záložek a odkazů z e-mailů.
 */
export const SEKCE = ["prehled", "servisy", "provize", "finance", "provoz", "platforma"] as const;
export type Sekce = (typeof SEKCE)[number];

export const ZALOZKY: Record<Sekce, readonly { id: string; nazev: string }[]> = {
  prehled: [],
  servisy: [
    { id: "souhrn", nazev: "Souhrn" },
    { id: "moduly", nazev: "Tarif a moduly" },
    { id: "integrace", nazev: "Integrace" },
    { id: "sprava", nazev: "Tým a správa" },
  ],
  provize: [],
  finance: [
    { id: "prehled", nazev: "Přehled a automat" },
    { id: "faktury", nazev: "Faktury" },
    { id: "platby", nazev: "Platby" },
  ],
  provoz: [
    { id: "chyby", nazev: "Chyby" },
    { id: "sms", nazev: "SMS čísla" },
    { id: "spotreba", nazev: "Spotřeba" },
  ],
  platforma: [
    { id: "moduly", nazev: "Moduly všech servisů" },
    { id: "doprava", nazev: "Přeprava DPD" },
  ],
};

export type Cesta = {
  sekce: Sekce;
  /** Jen v sekci servisy: id servisu, nebo „novy“ pro založení. */
  servis?: string;
  zalozka?: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function platnaZalozka(sekce: Sekce, id: string | undefined): string | undefined {
  const seznam = ZALOZKY[sekce];
  if (seznam.length === 0) return undefined;
  return seznam.some((z) => z.id === id) ? id : seznam[0].id;
}

/** Neznámá nebo poškozená adresa vede na Přehled – nikdy nespadne. */
export function parseCestu(hash: string): Cesta {
  const casti = hash.replace(/^#\/?/, "").split("?")[0].split("/").filter(Boolean).map((c) => {
    try { return decodeURIComponent(c); } catch { return ""; }
  });
  const sekce = (SEKCE as readonly string[]).includes(casti[0]) ? (casti[0] as Sekce) : "prehled";
  if (sekce === "servisy") {
    const servis = casti[1];
    if (servis === "novy") return { sekce, servis: "novy" };
    if (servis && UUID.test(servis)) return { sekce, servis: servis.toLowerCase(), zalozka: platnaZalozka(sekce, casti[2]) };
    return { sekce };
  }
  return { sekce, zalozka: platnaZalozka(sekce, casti[1]) };
}

export function sestavHash(c: Cesta): string {
  const casti: string[] = [c.sekce];
  if (c.sekce === "servisy") {
    if (c.servis) casti.push(c.servis);
    if (c.servis && c.servis !== "novy" && c.zalozka && c.zalozka !== ZALOZKY.servisy[0].id) casti.push(c.zalozka);
  } else if (c.zalozka && c.zalozka !== ZALOZKY[c.sekce][0]?.id) {
    casti.push(c.zalozka);
  }
  return "#/" + casti.join("/");
}

export const NAZEV_SEKCE: Record<Sekce, string> = {
  prehled: "Přehled",
  servisy: "Servisy",
  provize: "Provize",
  finance: "Finance",
  provoz: "Provoz",
  platforma: "Platforma",
};
