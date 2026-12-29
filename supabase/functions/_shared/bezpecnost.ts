/**
 * Bezpečnostní poplachy pro `alerts-check` (migrace 20261229100000).
 *
 * Databáze (`bezpecnost_podnety`) vrací jen počty a identifikátory. Tady se
 * rozhoduje, co z toho stojí za e-mail – čistá funkce bez sítě a databáze,
 * takže ji testuje vitest (`src/lib/bezpecnost.test.ts`).
 *
 * Každý podnět má stálý `druh`: alerts-check podle něj tlumí opakování přes
 * `alert_events` (stejný druh nejvýš jednou za 6 h). Druhy začínají
 * „bezpecnost:“, ať jdou v alert_events odfiltrovat.
 *
 * Neúspěšná přihlášení tu nejsou: v databázi o nich nic není
 * (`auth.audit_log_entries` je prázdná, logy Auth drží Supabase 7 dní mimo DB).
 */

export type PodkladyBezpecnosti = {
  okno_minut?: number;
  sms?: { okno: number; tyden: number; prah: number | null; vypnuto: boolean } | null;
  email?: { okno: number; tyden: number; prah: number | null; vypnuto: boolean } | null;
  zablokovano?: { kanal: string; duvod: string; pocet: number; servisu: number }[];
  api_tokeny?: { service_id: string; nazev: string; scopes: string[] | null; at: string }[];
  role?: { service_id: string; user_id: string; akce: string; pred: string | null; po: string | null; kdo_role: string | null; at: string }[];
  sms_bez_stropu?: { service_id: string; kdo_role: string | null; at: string }[];
  hlidac?: { posledni: string | null; max_minut: number | null } | null;
};

export type PodnetBezpecnosti = { druh: string; nadpis: string; podrobnosti: string[] };

/** Náhlý nárůst: aspoň tolik (absolutně) a zároveň násobek běžného provozu. */
export const NARUST_MIN = 10;
export const NARUST_NASOBEK = 5;

const NAZEV_KANALU: Record<string, string> = { sms: "SMS", email: "e-mailů" };
const NAZEV_DUVODU: Record<string, string> = {
  vypnuto: "vypínač",
  strop_den_platforma: "denní strop platformy",
  strop_den_servis: "denní strop servisu",
  strop_minuta_platforma: "minutový strop platformy",
  strop_minuta_servis: "minutový strop servisu",
};

const kratce = (id: string | null | undefined) => (id ? `${String(id).slice(0, 8)}…` : "–");

/**
 * Je to náhlý nárůst? `okno` = počet za okno, `tyden` = počet za 7 dní před
 * oknem. Průměr za stejně dlouhé okno se počítá z týdne.
 */
export function jeNarust(okno: number, tyden: number, oknoMinut: number, prah: number | null): boolean {
  if (prah != null && okno >= prah) return true;
  const prumer = tyden / ((7 * 24 * 60) / Math.max(1, oknoMinut));
  return okno >= NARUST_MIN && okno > NARUST_NASOBEK * prumer;
}

/** Kolik minut uplynulo od posledního běhu hlídače (null = nikdy). */
export function minutOdHlidace(posledni: string | null | undefined, ted: Date): number | null {
  if (!posledni) return null;
  const t = new Date(posledni).getTime();
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.round((ted.getTime() - t) / 60_000));
}

export function podnetyBezpecnosti(d: PodkladyBezpecnosti, ted: Date = new Date()): PodnetBezpecnosti[] {
  const podnety: PodnetBezpecnosti[] = [];
  const oknoMinut = d.okno_minut && d.okno_minut > 0 ? d.okno_minut : 60;

  for (const kanal of ["sms", "email"] as const) {
    const k = d[kanal];
    if (!k) continue;
    if (jeNarust(Number(k.okno) || 0, Number(k.tyden) || 0, oknoMinut, k.prah)) {
      const prumer = (Number(k.tyden) || 0) / ((7 * 24 * 60) / oknoMinut);
      podnety.push({
        druh: `bezpecnost:narust_${kanal}`,
        nadpis: `Náhlý nárůst ${NAZEV_KANALU[kanal]}: ${k.okno} za posledních ${oknoMinut} minut`,
        podrobnosti: [
          `Běžně ${prumer.toFixed(1).replace(".", ",")} za stejnou dobu (průměr posledních 7 dní)${k.prah != null ? `, práh poplachu ${k.prah}` : ""}.`,
          kanal === "sms"
            ? "Může jít o zneužití (SMS pumping). Odesílání zastavíte v Owner → Provoz → Pojistky."
            : "Může jít o zneužití formuláře nebo účtu. Odesílání zastavíte v Owner → Provoz → Pojistky.",
        ],
      });
    }
  }

  const zablokovano = (d.zablokovano ?? []).filter((z) => z.pocet > 0);
  // Vypínač je úmysl majitele – poplach jen u stropů.
  const nadStropem = zablokovano.filter((z) => z.duvod !== "vypnuto");
  if (nadStropem.length > 0) {
    const celkem = nadStropem.reduce((n, z) => n + z.pocet, 0);
    podnety.push({
      druh: "bezpecnost:pojistka",
      nadpis: `Pojistka zastavila ${celkem}× odeslání (strop SMS nebo e-mailů)`,
      podrobnosti: nadStropem.map((z) => `${z.pocet}× ${NAZEV_KANALU[z.kanal] ?? z.kanal}: ${NAZEV_DUVODU[z.duvod] ?? z.duvod} (${z.servisu} servisů)`)
        .concat("Owner → Provoz → Pojistky ukáže poslední zastavení; strop jde zvednout nebo dát servisu výjimku."),
    });
  }

  const tokeny = d.api_tokeny ?? [];
  if (tokeny.length > 0) {
    podnety.push({
      druh: "bezpecnost:api_token",
      nadpis: tokeny.length === 1 ? "Vznikl nový API token" : `Vzniklo ${tokeny.length} nových API tokenů`,
      podrobnosti: tokeny.map((t) => `servis ${kratce(t.service_id)}: „${t.nazev}“${t.scopes?.length ? ` (${t.scopes.join(", ")})` : ""}`)
        .concat("Pokud o tom servis neví, token odvolejte (Nastavení → API) a prověřte účet, který ho vytvořil."),
    });
  }

  const role = d.role ?? [];
  if (role.length > 0) {
    podnety.push({
      druh: "bezpecnost:role",
      nadpis: role.length === 1 ? "Nová role správce nebo majitele servisu" : `${role.length} nových rolí správce nebo majitele servisu`,
      podrobnosti: role.map((r) => `servis ${kratce(r.service_id)}, uživatel ${kratce(r.user_id)}: ${r.akce === "insert" ? `nový člen jako ${r.po}` : `${r.pred ?? "?"} → ${r.po}`}${r.kdo_role ? ` (přes ${r.kdo_role})` : ""}`)
        .concat("Podrobnosti: tabulka bezpecnostni_audit (čte jen majitel aplikace)."),
    });
  }

  const bezStropu = d.sms_bez_stropu ?? [];
  if (bezStropu.length > 0) {
    podnety.push({
      druh: "bezpecnost:sms_bez_stropu",
      nadpis: "Servis dostal SMS bez měsíčního stropu",
      podrobnosti: bezStropu.map((e) => `servis ${kratce(e.service_id)}${e.kdo_role ? ` (přes ${e.kdo_role})` : ""}`)
        .concat("Kvóta null smí vzniknout jen ruční správou. Pokud jste to nebyli vy, vraťte strop a prověřte přístupy."),
    });
  }

  const h = d.hlidac;
  if (h && h.max_minut != null && h.max_minut > 0) {
    const minut = minutOdHlidace(h.posledni, ted);
    if (minut === null || minut > h.max_minut) {
      podnety.push({
        druh: "bezpecnost:hlidac_nebezi",
        nadpis: minut === null ? "Syntetický hlídač zatím nikdy neproběhl" : `Syntetický hlídač neproběhl ${minut} minut`,
        podrobnosti: [
          `Má běžet každých 15 minut, poplach je po ${h.max_minut} minutách ticha.`,
          "Spouští ho Cloudflare Worker jobi-api (Cron Trigger) přes GitHub Actions. Zkontrolujte Worker, token GITHUB_DISPATCH_TOKEN a běhy workflow hlidac.yml.",
        ],
      });
    }
  }

  return podnety;
}

/** Porovnání tajemství v čase, který neprozradí, kolik znaků sedí. */
export function tajemstviSedi(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
