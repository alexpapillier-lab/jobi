/**
 * Pravidla odesílání automatizací, která jdou ověřit bez databáze:
 * klíč proti dvojímu odeslání, denní doba, minutový strop a výběr událostí.
 */
import { RECENZE_VYCHOZI, dalsiCasOdeslani, platneOkno } from "./recenze.ts";

/** Kolikrát se zkusí akce po události portálu, když skončí chybou. */
export const MAX_POKUSU_UDALOSTI = 3;
/** Starší nepošle ani servis, který připomínky zapnul až teď. */
export const OPOZDENI_PRIPOMINKY_DNI = 14;

/**
 * Klíč rezervace SMS (a Idempotency-Key e-mailu). Stejné pravidlo, zakázka
 * a výskyt = stejný klíč, takže souběh ani opakování po pádu nepošle druhou.
 */
export function klicOdeslani(pravidlo: string, zakazka: string, vyskyt: string): string {
  return `auto:${pravidlo}:${zakazka}:${vyskyt}`;
}

/** Mimo 9–19 h místního času se automaticky nepíše. */
export function vecerniKlid(ted: Date, zona?: string | null): boolean {
  const okno = platneOkno(RECENZE_VYCHOZI.oknoOd, RECENZE_VYCHOZI.oknoDo);
  return dalsiCasOdeslani(ted, okno, zona).getTime() > ted.getTime();
}

/** Strop za minutu pomine sám – na rozdíl od denního se zpráva jen odloží. */
export function jeMinutovyStrop(duvod: string | null | undefined): boolean {
  return /strop_minuta/.test(duvod ?? "");
}

/**
 * Události, které pravidlo ještě má zpracovat. Úspěch a přeskočení jsou
 * konečné, chyba se zkusí znovu. Události starší než pravidlo se neberou.
 */
export function udalostiKeZpracovani<T extends { id: string; created_at: string }>(
  udalosti: T[],
  behy: Array<{ detail: string | null; result: string }>,
  pravidloOd: string | null,
  maxPokusu: number = MAX_POKUSU_UDALOSTI,
): T[] {
  const hotove = new Set<string>();
  const chyb = new Map<string, number>();
  for (const b of behy) {
    const id = /^event:([0-9a-f-]{36})/i.exec(b.detail ?? "")?.[1]?.toLowerCase();
    if (!id) continue;
    if (b.result !== "error") hotove.add(id);
    else chyb.set(id, (chyb.get(id) ?? 0) + 1);
  }
  const od = pravidloOd ? new Date(pravidloOd).getTime() : 0;
  return udalosti.filter((u) => {
    const id = u.id.toLowerCase();
    return !hotove.has(id) && (chyb.get(id) ?? 0) < maxPokusu && new Date(u.created_at).getTime() >= od;
  });
}
