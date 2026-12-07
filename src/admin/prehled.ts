/**
 * Čistá logika Přehledu a seznamu servisů: z dat, která už dnes načítají
 * jednotlivé panely (services-list, entitlements-manage, platby_prehled,
 * error-logs-list, sms_owner_prehled), poskládá jeden stav na servis a seznam
 * věcí k vyřízení. Nic nezapisuje a nepotřebuje žádnou novou funkci na serveru.
 */
import { dniPoSplatnosti, stavPlatby, type PlatbaServisu } from "../lib/platbyServisu";
import type { Cesta } from "./smerovani";

export type Servis = { service_id: string; service_name: string; role?: string; active?: boolean; member_count?: number };
export type Narok = { service_id: string; module: string; active: boolean; valid_until: string | null; zdroj?: string | null };
export type Chyba = { service_id: string | null; service_name: string | null; code: string; created_at: string };
export type SmsPrehled = { kolize: unknown[]; neprirazene: unknown[] };

export type Ton = "ok" | "pozor" | "problem" | "klid";
export type StavServisu = "v_poradku" | "k_zaplaceni" | "po_splatnosti" | "zkusebni" | "bez_pristupu" | "vypnuty";

export type SouhrnServisu = {
  id: string;
  nazev: string;
  stav: StavServisu;
  ton: Ton;
  stitek: string;
  /** Druhý řádek v seznamu: co servis platí a kolik má členů a modulů. */
  popis: string;
  clenu: number | null;
  modulu: number;
  cenaMesicne: number | null;
  zkusebniDo: string | null;
};

const DEN = 86_400_000;

export function platnyNarok(n: Narok, ted: Date): boolean {
  return n.active && (!n.valid_until || new Date(n.valid_until).getTime() > ted.getTime());
}

function kratkeDatum(iso: string): string {
  const d = new Date(iso);
  return `${d.getDate()}. ${d.getMonth() + 1}.`;
}

function sklonuj(n: number, jeden: string, dva: string, pet: string): string {
  return `${n} ${n === 1 ? jeden : n >= 2 && n <= 4 ? dva : pet}`;
}

export function souhrnServisu(s: Servis, naroky: Narok[], platba: PlatbaServisu | undefined, ted: Date): SouhrnServisu {
  const moje = naroky.filter((n) => n.service_id === s.service_id && platnyNarok(n, ted));
  const pristup = moje.find((n) => n.module === "access");
  const modulu = moje.filter((n) => n.module !== "access").length;
  const stavP = platba ? stavPlatby(platba, ted) : "neaktivni";
  const plati = !!platba && platba.aktivni && platba.cenaMesicne > 0;

  let stav: StavServisu = "v_poradku";
  let ton: Ton = "ok";
  let stitek = "V pořádku";
  if (s.active === false) { stav = "vypnuty"; ton = "klid"; stitek = "Vypnutý"; }
  else if (stavP === "po_splatnosti") { stav = "po_splatnosti"; ton = "problem"; stitek = "Po splatnosti"; }
  else if (!pristup) { stav = "bez_pristupu"; ton = "klid"; stitek = "Bez přístupu"; }
  else if (pristup.valid_until && !plati) { stav = "zkusebni"; ton = "pozor"; stitek = `Zkušební do ${kratkeDatum(pristup.valid_until)}`; }
  else if (stavP === "splatne") { stav = "k_zaplaceni"; ton = "pozor"; stitek = "K zaplacení"; }

  const casti: string[] = [];
  casti.push(plati ? `${Math.round(platba!.cenaMesicne).toLocaleString("cs-CZ")} Kč měsíčně` : stav === "zkusebni" ? "Zkušební období" : "Neplatí");
  if (modulu > 0) casti.push(sklonuj(modulu, "modul", "moduly", "modulů"));
  if (typeof s.member_count === "number") casti.push(sklonuj(s.member_count, "člen", "členové", "členů"));

  return {
    id: s.service_id,
    nazev: s.service_name || "Bez názvu",
    stav, ton, stitek,
    popis: casti.join(" · "),
    clenu: typeof s.member_count === "number" ? s.member_count : null,
    modulu,
    cenaMesicne: plati ? platba!.cenaMesicne : null,
    zkusebniDo: stav === "zkusebni" ? pristup!.valid_until : null,
  };
}

export type Filtr = "aktivni" | "k_reseni" | "zkusebni" | "vypnute" | "vse";

export const NAZEV_FILTRU: Record<Filtr, string> = {
  aktivni: "Aktivní",
  k_reseni: "K řešení",
  zkusebni: "Zkušební",
  vypnute: "Vypnuté a bez přístupu",
  vse: "Všechny",
};

export function odpovidaFiltru(s: SouhrnServisu, f: Filtr): boolean {
  switch (f) {
    case "vse": return true;
    case "k_reseni": return s.stav === "po_splatnosti" || s.stav === "k_zaplaceni";
    case "zkusebni": return s.stav === "zkusebni";
    case "vypnute": return s.stav === "vypnuty" || s.stav === "bez_pristupu";
    case "aktivni": return s.stav === "v_poradku" || s.stav === "k_zaplaceni" || s.stav === "po_splatnosti";
  }
}

/** Hledání bez diakritiky a velikosti písmen; hledá i v začátku ID. */
export function bezDiakritiky(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}
export function odpovidaHledani(s: { id: string; nazev: string }, dotaz: string): boolean {
  const d = bezDiakritiky(dotaz);
  if (!d) return true;
  return bezDiakritiky(s.nazev).includes(d) || s.id.replace(/-/g, "").startsWith(d.replace(/-/g, ""));
}

export type Ukol = {
  klic: string;
  ton: Exclude<Ton, "ok">;
  druh: "Platba" | "Zkušební" | "SMS" | "Chyba";
  text: string;
  detail: string;
  akce: string;
  cil: Cesta;
};

const PORADI: Record<Ukol["ton"], number> = { problem: 0, pozor: 1, klid: 2 };

export function sestavUkoly(
  vstup: { servisy: Servis[]; naroky: Narok[]; platby: PlatbaServisu[]; chyby: Chyba[]; sms: SmsPrehled | null },
  ted: Date,
): Ukol[] {
  const ukoly: Ukol[] = [];
  const existuje = new Set(vstup.servisy.filter((s) => s.active !== false).map((s) => s.service_id));

  for (const p of vstup.platby) {
    if (!existuje.has(p.serviceId)) continue;
    const stav = stavPlatby(p, ted);
    const dni = dniPoSplatnosti(p.denPlatby, p.obdobi, ted);
    const castka = `${Math.round(p.cenaMesicne).toLocaleString("cs-CZ")} Kč`;
    if (stav === "po_splatnosti") {
      ukoly.push({ klic: `platba:${p.serviceId}`, ton: "problem", druh: "Platba", text: `${p.nazev} je ${sklonuj(dni, "den", "dny", "dní")} po splatnosti`, detail: p.nahlasenoAt ? `${castka} · servis nahlásil zaplacení, ověřte v bance` : castka, akce: "Otevřít platby", cil: { sekce: "finance", zalozka: "platby" } });
    } else if (stav === "splatne") {
      ukoly.push({ klic: `platba:${p.serviceId}`, ton: "pozor", druh: "Platba", text: `${p.nazev} má zaplatit`, detail: p.nahlasenoAt ? `${castka} · servis nahlásil zaplacení, ověřte v bance` : castka, akce: "Otevřít platby", cil: { sekce: "finance", zalozka: "platby" } });
    }
  }

  const plati = new Set(vstup.platby.filter((p) => p.aktivni && p.cenaMesicne > 0).map((p) => p.serviceId));
  for (const n of vstup.naroky) {
    if (n.module !== "access" || !n.active || !n.valid_until || !existuje.has(n.service_id) || plati.has(n.service_id)) continue;
    const zbyva = Math.ceil((new Date(n.valid_until).getTime() - ted.getTime()) / DEN);
    if (zbyva < 0 || zbyva > 7) continue;
    const nazev = vstup.servisy.find((s) => s.service_id === n.service_id)?.service_name || "Servis";
    ukoly.push({ klic: `zkusebni:${n.service_id}`, ton: "pozor", druh: "Zkušební", text: zbyva === 0 ? `${nazev}: zkušební období končí dnes` : `${nazev}: zkušební období končí za ${sklonuj(zbyva, "den", "dny", "dní")}`, detail: "Zatím bez placeného tarifu", akce: "Nastavit tarif", cil: { sekce: "servisy", servis: n.service_id, zalozka: "moduly" } });
  }

  const zadrzene = vstup.sms?.neprirazene.length ?? 0;
  if (zadrzene > 0) ukoly.push({ klic: "sms:zadrzene", ton: "pozor", druh: "SMS", text: `${sklonuj(zadrzene, "zadržená zpráva čeká", "zadržené zprávy čekají", "zadržených zpráv čeká")} na rozhodnutí`, detail: "Příchozí SMS, které nešly bezpečně přiřadit servisu", akce: "Rozhodnout", cil: { sekce: "provoz", zalozka: "sms" } });
  const kolizi = vstup.sms?.kolize.length ?? 0;
  if (kolizi > 0) ukoly.push({ klic: "sms:kolize", ton: "pozor", druh: "SMS", text: `${sklonuj(kolizi, "kolize telefonu", "kolize telefonů", "kolizí telefonů")} mezi servisy`, detail: "Stejný zákazník u více servisů na sdíleném čísle", akce: "Zobrazit", cil: { sekce: "provoz", zalozka: "sms" } });

  const od = ted.getTime() - DEN;
  const podleKodu = new Map<string, { pocet: number; posledni: string; servis: string | null }>();
  for (const ch of vstup.chyby) {
    if (new Date(ch.created_at).getTime() < od) continue;
    const z = podleKodu.get(ch.code);
    if (!z) podleKodu.set(ch.code, { pocet: 1, posledni: ch.created_at, servis: ch.service_name });
    else { z.pocet += 1; if (ch.created_at > z.posledni) { z.posledni = ch.created_at; z.servis = ch.service_name; } }
  }
  [...podleKodu.entries()].sort((a, b) => b[1].pocet - a[1].pocet).slice(0, 4).forEach(([kod, z]) => {
    const vazna = kod.startsWith("edge.") || kod.startsWith("zaloha.");
    ukoly.push({ klic: `chyba:${kod}`, ton: vazna ? "problem" : "klid", druh: "Chyba", text: `${kod} · ${z.pocet}× za 24 h`, detail: z.servis ? `Naposledy ${z.servis}` : "Bez servisu", akce: "Zobrazit chyby", cil: { sekce: "provoz", zalozka: "chyby" } });
  });

  return ukoly.sort((a, b) => PORADI[a.ton] - PORADI[b.ton]);
}

export function cisla(vstup: { souhrny: SouhrnServisu[]; platby: PlatbaServisu[]; chyby: Chyba[] }, ted: Date) {
  const od = ted.getTime() - DEN;
  return {
    prijem: vstup.platby.filter((p) => p.aktivni && p.aktivniServis).reduce((s, p) => s + (Number(p.cenaMesicne) || 0), 0),
    platicich: vstup.souhrny.filter((s) => s.cenaMesicne !== null && s.stav !== "vypnuty").length,
    zkusebnich: vstup.souhrny.filter((s) => s.stav === "zkusebni").length,
    poSplatnosti: vstup.souhrny.filter((s) => s.stav === "po_splatnosti").length,
    chyb24h: vstup.chyby.filter((ch) => new Date(ch.created_at).getTime() >= od).length,
  };
}
