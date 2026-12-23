/**
 * Web servisu – nastavení a veřejný profil. Čisté funkce bez Deno a bez sítě,
 * sdílené edge funkcí `public-site` a aplikací (Nastavení → Jobi Web a API →
 * Web servisu, včetně náhledu).
 *
 * Nastavení leží v `service_settings.config.web`. Cokoli, co přijde z databáze
 * nebo z formuláře, projde `normalizujWeb` – šablona pak pracuje jen s tím,
 * co zná, a délky textů mají strop.
 */

export const SABLONY = ["dilna", "atelier", "puls"] as const;
export type Sablona = (typeof SABLONY)[number];

export const NAZVY_SABLON: Record<Sablona, { nazev: string; popis: string }> = {
  dilna: { nazev: "Dílna", popis: "Věcná a technická: mřížka, bezpatkové písmo, ceník jako tabulka." },
  atelier: { nazev: "Ateliér", popis: "Klidná a elegantní: patkové písmo, hodně místa, ceník jako lístek." },
  puls: { nazev: "Puls", popis: "Výrazná a tmavá: velké nadpisy, zaoblené panely, svítivá barva." },
};

/** „sablona“ = písmo, které k šabloně patří (Dílna bezpatkové, Ateliér patkové). */
export const PISMA = ["sablona", "bezpatkove", "patkove", "technicke"] as const;
export type PismoNadpisu = (typeof PISMA)[number];

/** Sekce, které jde vypnout a seřadit. Úvod a patička jsou vždy. */
export const SEKCE = ["cenik", "postup", "onas", "faq", "kontakt"] as const;
export type SekceWebu = (typeof SEKCE)[number];

export const NAZVY_SEKCI: Record<SekceWebu, string> = {
  cenik: "Ceník a objednávka",
  postup: "Jak oprava probíhá",
  onas: "O nás",
  faq: "Časté otázky",
  kontakt: "Kontakt a otevírací doba",
};

export type OtazkaWebu = { q: string; a: string };

export type WebNastaveni = {
  /** Dokud není true, web neexistuje – veřejná adresa vrací 404. */
  zverejneno: boolean;
  sablona: Sablona;
  /** #rrggbb, nebo null = barva šablony. */
  akcent: string | null;
  /** Zaoblení rohů v px (0–20). */
  rohy: number;
  pismo: PismoNadpisu;
  /** Řádek nad nadpisem, např. „Servis telefonů a tabletů“. */
  obor: string;
  nadpis: string;
  podtitul: string;
  onas: string;
  faq: OtazkaWebu[];
  sekce: Record<SekceWebu, boolean>;
  poradi: SekceWebu[];
};

export const AKCENT_SABLONY: Record<Sablona, string> = { dilna: "#ff4f1a", atelier: "#1f4d3a", puls: "#c8ff3e" };

export const MAX = { obor: 80, nadpis: 120, podtitul: 300, onas: 1500, otazka: 160, odpoved: 600, otazek: 12 } as const;

export const VYCHOZI_WEB: WebNastaveni = {
  zverejneno: false,
  sablona: "dilna",
  akcent: null,
  rohy: 3,
  pismo: "sablona",
  obor: "",
  nadpis: "",
  podtitul: "",
  onas: "",
  faq: [],
  sekce: { cenik: true, postup: true, onas: true, faq: true, kontakt: true },
  poradi: [...SEKCE],
};

// eslint-disable-next-line no-control-regex
const text = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max) : "";

export function jeBarva(v: unknown): v is string {
  return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
}

/** Z čehokoli udělá platné nastavení; neznámé hodnoty nahradí výchozími. */
export function normalizujWeb(raw: unknown): WebNastaveni {
  const r = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const sekceRaw = (r.sekce && typeof r.sekce === "object" ? r.sekce : {}) as Record<string, unknown>;
  const sekce = Object.fromEntries(SEKCE.map((k) => [k, sekceRaw[k] !== false])) as Record<SekceWebu, boolean>;
  // Pořadí: známé sekce bez opakování, chybějící se doplní na konec.
  const zadane = Array.isArray(r.poradi) ? r.poradi.filter((k): k is SekceWebu => (SEKCE as readonly unknown[]).includes(k)) : [];
  const poradi = [...new Set([...zadane, ...SEKCE])];
  const faq = (Array.isArray(r.faq) ? r.faq : [])
    .map((o) => {
      const x = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
      return { q: text(x.q, MAX.otazka), a: text(x.a, MAX.odpoved) };
    })
    .filter((o) => o.q && o.a)
    .slice(0, MAX.otazek);
  const rohy = typeof r.rohy === "number" && Number.isFinite(r.rohy) ? Math.min(20, Math.max(0, Math.round(r.rohy))) : VYCHOZI_WEB.rohy;
  return {
    zverejneno: r.zverejneno === true,
    sablona: (SABLONY as readonly unknown[]).includes(r.sablona) ? (r.sablona as Sablona) : "dilna",
    akcent: jeBarva(r.akcent) ? r.akcent.toLowerCase() : null,
    rohy,
    pismo: (PISMA as readonly unknown[]).includes(r.pismo) ? (r.pismo as PismoNadpisu) : "sablona",
    obor: text(r.obor, MAX.obor),
    nadpis: text(r.nadpis, MAX.nadpis),
    podtitul: text(r.podtitul, MAX.podtitul),
    onas: text(r.onas, MAX.onas),
    faq,
    sekce,
    poradi,
  };
}

/** Text na akcentu: tmavý na světlé barvě, bílý na tmavé. */
export function barvaTextuNa(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const jas = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return jas > 150 ? "#10141a" : "#ffffff";
}

/* ---------- adresa webu ---------- */

/** Doména, pod kterou weby servisů běží: <adresa servisu>.appjobi.com. */
export const DOMENA_WEBU = "appjobi.com";

/**
 * Adresy servisu, které web mít nemůžou – kolidují s vlastními adresami jobi
 * nebo by mátly („admin“, „login“). Servis s takovou adresou si ji nechá pro
 * widgety a API; web mu jen řekne, ať si zvolí jinou.
 *
 * Stejný seznam musí mít Worker (NE_WEB v infra/cloudflare/jobi-api-worker.js):
 * route *.appjobi.com/* chytá každou subdoménu a co v seznamu není, bere Worker
 * jako adresu servisu. Shodu hlídá test v src/lib/webServisu.test.ts.
 */
export const REZERVOVANE_ADRESY = new Set([
  // subdomény, na kterých jobi něco provozuje (capture = focení diagnostiky přes QR)
  "www", "api", "capture",
  // obecné názvy, které by na adrese jobi mátly nebo je jobi může potřebovat
  "app", "admin", "administrace", "servis", "servisadmin", "status", "mail", "email", "smtp", "imap", "mx", "ftp", "cdn", "static",
  "assets", "img", "media", "files", "upload", "download", "docs", "jobidocs", "napoveda", "help", "podpora", "support", "blog", "web", "weby",
  "test", "staging", "stage", "dev", "demo", "beta", "preview", "sandbox", "login", "prihlaseni", "auth", "sso", "ucet", "account",
  "jobi", "appjobi", "portal", "rezervace", "objednavka", "objednavky", "overeni", "foto", "fotky", "platby", "pay", "billing", "fakturace",
  "webhook", "webhooks", "ws", "db", "supabase", "git", "vpn", "internal", "interni", "root", "z", "ns", "ns1", "ns2", "autodiscover", "autoconfig",
]);

export function adresaWebu(slug: string): string {
  return `https://${slug}.${DOMENA_WEBU}`;
}

/** Proč servis s touhle adresou web mít nemůže, jinak null. */
export function prekazkaAdresyWebu(slug: string | null | undefined): string | null {
  if (!slug) return "Servis ještě nemá adresu. Nastavte ji v záložce Přehled.";
  if (REZERVOVANE_ADRESY.has(slug)) return `Adresa „${slug}“ je vyhrazená pro jobi. Pro web si v záložce Přehled zvolte jinou.`;
  // Doménové jméno nesmí končit ani začínat pomlčkou a tečku adresa servisu neobsahuje.
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(slug)) return "Adresa servisu nejde použít jako adresa webu.";
  return null;
}

/* ---------- veřejný profil ---------- */

export type RadekPobocky = {
  name?: unknown; address_street?: unknown; address_city?: unknown; address_zip?: unknown;
  phone?: unknown; email?: unknown; opening_hours?: unknown; is_default?: unknown;
};

export type PobockaWebu = {
  /** Název jen u vedlejších poboček; u jediné/výchozí null. */
  nazev: string | null;
  ulice: string | null;
  mesto: string | null;
  psc: string | null;
  telefon: string | null;
  email: string | null;
  /** Otevírací doba volným textem, jak ji servis napsal u pobočky. */
  oteviraci: string | null;
};

export type ProfilWebu = {
  nazev: string;
  telefon: string | null;
  email: string | null;
  mesto: string | null;
  pobocky: PobockaWebu[];
};

const neprazdny = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
/** Telefon jen když v něm je aspoň šest číslic – „abc“ nebo „viz web“ na web nepatří (odkaz tel: by nikam nevedl). */
const telefon = (v: unknown): string | null => { const t = neprazdny(v); return t && t.replace(/\D/g, "").length >= 6 ? t : null; };
/** E-mail jen když vypadá jako adresa. */
const email = (v: unknown): string | null => { const t = neprazdny(v); return t && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) ? t : null; };

/**
 * Co o servisu smí na web: název, kontakty a adresy poboček. Výčet je
 * jmenovitý – bankovní účty, IČO, DIČ ani nic dalšího z údajů firmy sem
 * nepatří (IČO na webu bude samostatná volba servisu).
 */
export function profilWebu(nazevServisu: unknown, config: Record<string, unknown>, pobocky: RadekPobocky[]): ProfilWebu {
  const cd = (config.companyData && typeof config.companyData === "object" ? config.companyData : {}) as Record<string, unknown>;
  const seznam = pobocky.map((p): PobockaWebu => {
    const maAdresu = !!(neprazdny(p.address_street) || neprazdny(p.address_city));
    return {
      nazev: pobocky.length > 1 ? neprazdny(p.name) : null,
      ulice: maAdresu ? neprazdny(p.address_street) : neprazdny(cd.addressStreet),
      mesto: maAdresu ? neprazdny(p.address_city) : neprazdny(cd.addressCity),
      psc: maAdresu ? neprazdny(p.address_zip) : neprazdny(cd.addressZip),
      telefon: telefon(p.phone) ?? telefon(cd.phone),
      email: email(p.email) ?? email(cd.email),
      oteviraci: neprazdny(p.opening_hours),
    };
  });
  if (seznam.length === 0) {
    seznam.push({
      nazev: null, ulice: neprazdny(cd.addressStreet), mesto: neprazdny(cd.addressCity), psc: neprazdny(cd.addressZip),
      telefon: telefon(cd.phone), email: email(cd.email), oteviraci: null,
    });
  }
  return {
    nazev: neprazdny(nazevServisu) ?? neprazdny(cd.name) ?? "Servis",
    telefon: seznam[0].telefon,
    email: seznam[0].email,
    mesto: seznam[0].mesto,
    pobocky: seznam,
  };
}

/* ---------- kdy web smí ven ---------- */

/**
 * Jediné místo, které rozhoduje, jestli `public-site` web vydá. Všechny
 * podmínky musí platit naráz; cokoli jiného je 404 se stejným tvarem, ať
 * se z odpovědi nedá poznat, jestli servis existuje nebo proč web nemá.
 */
export function smiWebVen(s: { slug: string | null | undefined; servisExistuje: boolean; narok: unknown; web: unknown; zamceno: boolean }): boolean {
  return !prekazkaAdresyWebu(s.slug) && s.servisExistuje && s.narok === true && normalizujWeb(s.web).zverejneno && !s.zamceno;
}
