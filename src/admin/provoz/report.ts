/**
 * Diagnostický report servisu pro vývojářského AI agenta (Markdown).
 *
 * Obsahuje jen technické údaje: platformy a verze, moduly a limity, stav integrací
 * (bez konfigurace), aktivitu (časy a počty), skupiny chyb s vyčištěnou ukázkou,
 * související problémy jiných servisů, nedávné administrativní změny (jen druh a čas)
 * a incidenty. NIKDY: tokeny, klíče, hesla, telefony, e-maily, obsah zakázek a zpráv.
 * Celý text projde na konci sanitizací; nic se nikam neodesílá – jen náhled, kopie, soubor.
 */
import type { SkupinaChyb } from "./model";
import { POPIS_ZAVAZNOSTI, PLATFORMY } from "./model";
import { obsahujeCitlive, sanitizuj } from "./sanitizace";

export type DiagnostikaData = {
  ted: string;
  servis: { id: string; nazev: string; aktivni: boolean; zalozen: string; zkusebniDo: string | null; portal: boolean; webhook: { posledni: string | null; stav: number | null } | null };
  predplatne: { tarif: string | null; aktivni: boolean; rezim: string | null; cenaMesicne: number | null; pobockyNavic: number | null; smsBalicky: number | null } | null;
  clenove: { celkem: number; pozastaveno: number; role: Record<string, number> };
  pobocek: number;
  moduly: { modul: string; aktivni: boolean; platnyDo: string | null; kvota: number | null; zdroj: string | null; platny: boolean }[];
  integrace: { poskytovatel: string; aktivni: boolean; posledniOk: string | null; chyba: boolean; nastaveno: boolean; zmeneno: string }[];
  sms: { cisel: number; segmentuMesic: number; odchozich30d: number; nedoruceno30d: number; posledniOdchozi: string | null };
  aktivita: { posledniZakazka: string | null; zakazek30d: number; posledniPortal: string | null; api7d: number; uloziste: number | null };
  telemetrie: { platforma: string; verze: string | null; clenu: number; posledniDen: string }[] | null;
  chybyVerze: { platforma: string; verze: string | null; posledni: string; pocet: number }[];
  zmeny: { kdy: string; zdroj: string; akce: string }[];
  incidenty: { id: string; nazev: string; zavaznost: string; stav: string; zacatek: string; konec: string | null; casti: string[] }[];
};

const d = (iso: string | null | undefined) => (iso ? new Date(iso).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "–");
const pl = (x: string) => PLATFORMY[x] ?? x;

export function sestavReport(x: DiagnostikaData, chyby: readonly SkupinaChyb[], poznamka?: string): string {
  const r: string[] = [];
  const s = x.servis;
  r.push(`# Diagnostický report servisu Jobi`);
  r.push("");
  r.push(`- Vygenerováno: ${d(x.ted)}`);
  r.push(`- Servis: ${s.nazev} (\`${s.id}\`), ${s.aktivni ? "aktivní" : "DEAKTIVOVANÝ"}, založen ${d(s.zalozen)}${s.zkusebniDo ? `, zkušební do ${d(s.zkusebniDo)}` : ""}`);
  if (x.predplatne) r.push(`- Předplatné: tarif ${x.predplatne.tarif ?? "–"}, ${x.predplatne.aktivni ? "aktivní" : "neaktivní"}, režim ${x.predplatne.rezim ?? "standard"}, pobočky navíc ${x.predplatne.pobockyNavic ?? 0}, SMS balíčky ${x.predplatne.smsBalicky ?? 0}`);
  else r.push(`- Předplatné: neevidováno`);
  r.push(`- Členové: ${x.clenove.celkem} (${Object.entries(x.clenove.role).map(([k, v]) => `${k} ${v}`).join(", ") || "–"}), pozastavení ${x.clenove.pozastaveno}; pobočky ${x.pobocek}`);
  if (poznamka?.trim()) { r.push(""); r.push(`## Popis potíže (od majitele Jobi)`); r.push(""); r.push(sanitizuj(poznamka, 1000)); }

  r.push(""); r.push(`## Platformy a verze`); r.push("");
  if (x.telemetrie === null) r.push(`- Telemetrie (clen_aktivita) není nasazená – verze níže jsou jen z hlášených chyb.`);
  else if (x.telemetrie.length === 0) r.push(`- Telemetrie: žádný záznam.`);
  else for (const t of x.telemetrie) r.push(`- ${pl(t.platforma)} ${t.verze ?? "(verze neuvedena)"}: ${t.clenu} členů, naposledy ${t.posledniDen} (poslední hlášená verze, ne nutně na všech zařízeních)`);
  for (const c of x.chybyVerze) r.push(`- Z chyb (30 dní): ${pl(c.platforma)} ${c.verze ?? "(verze neuvedena)"} – ${c.pocet} chyb, naposledy ${d(c.posledni)}`);

  r.push(""); r.push(`## Moduly a limity`); r.push("");
  if (!x.moduly.length) r.push(`- Žádné nároky.`);
  for (const m of x.moduly) r.push(`- ${m.modul}: ${m.platny ? "platný" : m.aktivni ? "aktivní, ale prošlý" : "vypnutý"}${m.platnyDo ? ` do ${d(m.platnyDo)}` : ""}${m.kvota !== null ? `, kvóta ${m.kvota}` : ""}${m.zdroj ? `, zdroj ${m.zdroj}` : ""}`);
  r.push(`- SMS: ${x.sms.cisel} vlastních čísel, ${x.sms.segmentuMesic} segmentů tento měsíc, odchozích za 30 dní ${x.sms.odchozich30d}, nedoručeno ${x.sms.nedoruceno30d}, poslední odchozí ${d(x.sms.posledniOdchozi)}`);

  r.push(""); r.push(`## Integrace`); r.push("");
  if (!x.integrace.length) r.push(`- Žádné účetní integrace.`);
  for (const i of x.integrace) r.push(`- ${i.poskytovatel}: ${i.aktivni ? "zapnutá" : "vypnutá"}, konfigurace ${i.nastaveno ? "vyplněná" : "CHYBÍ"}, poslední úspěch ${d(i.posledniOk)}${i.chyba ? ", poslední pokus SKONČIL CHYBOU" : ""}`);
  r.push(`- Portál: ${s.portal ? "zapnutý (veřejný katalog)" : "bez veřejného katalogu"}; webhook objednávek: ${s.webhook ? `poslední ${d(s.webhook.posledni)}, HTTP ${s.webhook.stav ?? "–"}` : "nenastaven"}`);

  r.push(""); r.push(`## Aktivita`); r.push("");
  r.push(`- Poslední zakázka: ${d(x.aktivita.posledniZakazka)}; zakázek za 30 dní: ${x.aktivita.zakazek30d}`);
  r.push(`- Poslední akce v zákaznickém portálu: ${d(x.aktivita.posledniPortal)}`);
  r.push(`- API požadavky za 7 dní: ${x.aktivita.api7d}; úložiště: ${x.aktivita.uloziste === null ? "neměřeno" : `${(x.aktivita.uloziste / 1024 ** 2).toFixed(1)} MB`}`);

  r.push(""); r.push(`## Chyby (posledních 30 dní, seskupené podle otisku)`); r.push("");
  if (!chyby.length) r.push(`- Žádné hlášené chyby. (Absence chyb neznamená, že vše funguje.)`);
  for (const c of chyby.slice(0, 25)) {
    r.push(`### \`${c.kod}\` – ${c.pocet}× (${POPIS_ZAVAZNOSTI[c.zavaznost]}, stav ${c.opakujeSe ? "opakuje se po vyřešení" : c.stav})`);
    r.push(`- Otisk: \`${c.otisk}\`; první ${d(c.prvni)}, poslední ${d(c.posledni)}; v evidenci od ${d(c.prvniVubec)}`);
    r.push(`- Platformy: ${c.platformy.map(pl).join(", ") || "–"}; verze: ${c.verze.join(", ") || "–"}; místo: ${c.zdroj || "–"}`);
    if (c.servisuVubec > 1) r.push(`- Související: stejná chyba je i v dalších ${c.servisuVubec - 1} servisech`);
    r.push(`- Ukázka hlášky (vyčištěná): ${c.ukazka || "–"}`);
  }

  r.push(""); r.push(`## Nedávné administrativní změny (90 dní)`); r.push("");
  if (!x.zmeny.length) r.push(`- Žádné.`);
  for (const z of x.zmeny.slice(0, 20)) r.push(`- ${d(z.kdy)}: ${z.zdroj} – ${z.akce}`);

  r.push(""); r.push(`## Incidenty`); r.push("");
  if (!x.incidenty.length) r.push(`- Žádné evidované.`);
  for (const i of x.incidenty) r.push(`- ${i.nazev} (${i.zavaznost}, ${i.stav}): ${d(i.zacatek)} – ${i.konec ? d(i.konec) : "trvá"}; části: ${i.casti.join(", ") || "–"}`);

  r.push(""); r.push(`## Co v reportu záměrně není`); r.push("");
  r.push(`Tokeny, klíče, hesla, konfigurace integrací, telefony a e-maily, obsah zakázek, texty SMS a zpráv, identifikátory uživatelů. Hlášky chyb jsou vyčištěné (e-maily, telefony, tokeny nahrazené značkami).`);
  return zajistiBezpecnost(r.join("\n"));
}

/** Poslední pojistka: celý text projde sanitizací; když něco zbude, report se nevydá. */
export function zajistiBezpecnost(text: string): string {
  const cisty = sanitizuj(text, Number.MAX_SAFE_INTEGER);
  if (obsahujeCitlive(cisty)) throw new Error("Report obsahuje údaj, který vypadá citlivě – nevydán.");
  return cisty;
}
