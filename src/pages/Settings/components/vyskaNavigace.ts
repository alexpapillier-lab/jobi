/**
 * Výška přilepeného sloupce s navigací Nastavení.
 *
 * Sloupec je `position: sticky` uvnitř mřížky, která se posouvá s obsahem.
 * Dřív se volné místo počítalo od aktuální horní hrany sloupce k dolní hraně
 * okna. Na konci posunu ale mřížka končí nad spodkem okna (pod ní je ještě
 * rezerva stránky), prohlížeč přilepený sloupec vytlačí nahoru, horní hrana
 * vyjde záporná, sloupec se tím „zvětší“ a vytlačí se ještě víc. Vypadalo to,
 * že se po dojetí obsahu na konec začne posouvat i menu.
 *
 * Proto:
 * - horní hrana se bere nejvýš v přilepené poloze (nikdy výš),
 * - spodní hranice je spodek posuvné oblasti minus rezerva, která je v ní
 *   pod mřížkou – tam mřížka na konci posunu opravdu končí.
 * Výsledná výška se při posunu nezvětšuje nad to, kam se sloupec vejde,
 * takže ho mřížka nikdy nevytlačí.
 *
 * Všechny hodnoty jsou v pixelech okna (stejně jako getBoundingClientRect).
 */
export type MistoSloupce = {
  /** Aktuální horní hrana sloupce. */
  navTop: number;
  /** Horní hrana, ke které se sloupec přilepuje (posuvná oblast + její padding; u okna 0). */
  oblastTop: number;
  /** Dolní hrana viditelné části posuvné oblasti. */
  oblastBottom: number;
  /** CSS `top` přilepeného sloupce, převedené na pixely okna. */
  stickyTop: number;
  /** Kolik obsahu je v posuvné oblasti pod mřížkou se sloupcem. */
  rezervaPod: number;
};

export function volneMisto(m: MistoSloupce): number {
  const horni = Math.max(m.navTop, m.oblastTop + m.stickyTop);
  const dolni = m.oblastBottom - Math.max(0, m.rezervaPod);
  return dolni - horni;
}

function posuvnyRodic(el: HTMLElement): HTMLElement | null {
  let p = el.parentElement;
  while (p && p !== document.body && p !== document.documentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === "auto" || o === "scroll" || o === "overlay") return p;
    p = p.parentElement;
  }
  return null;
}

/** Volné místo pro sloupec v pixelech okna (viz `volneMisto`). */
export function volneMistoSloupce(el: HTMLElement, meritko: number): number {
  const mrizka = el.parentElement;
  const oblast = posuvnyRodic(el);
  const navTop = el.getBoundingClientRect().top;
  const stickyTop = (parseFloat(getComputedStyle(el).top) || 0) * meritko;
  const mrizkaBottom = mrizka ? mrizka.getBoundingClientRect().bottom : navTop;
  if (oblast) {
    const r = oblast.getBoundingClientRect();
    const vnitrekTop = r.top + oblast.clientTop * meritko;
    const oblastBottom = vnitrekTop + oblast.clientHeight * meritko;
    // Prohlížeč přilepuje k hraně zmenšené o padding posuvné oblasti.
    const paddingTop = (parseFloat(getComputedStyle(oblast).paddingTop) || 0) * meritko;
    // Když obsah přetéká, rezerva = co je pod mřížkou až do konce obsahu
    // (včetně spodního paddingu oblasti). Mřížka Nastavení do spodního
    // paddingu <main> zasahuje (nastaveni.css, .settings-mrizka--pocitac),
    // takže tu vychází nula a menu sahá až dolů. Když obsah nepřetéká, je
    // scrollHeight jen výška oblasti a rozdíl by zahrnul i prázdné místo –
    // sloupec by se pak zmenšoval sám sebou; mřížka pak stejně končí nad
    // spodkem, rezerva je nula.
    const pretece = oblast.scrollHeight > oblast.clientHeight + 1;
    const konecObsahu = vnitrekTop + (oblast.scrollHeight - oblast.scrollTop) * meritko;
    const rezervaPod = pretece ? konecObsahu - mrizkaBottom : 0;
    return volneMisto({ navTop, oblastTop: vnitrekTop + paddingTop, oblastBottom, stickyTop, rezervaPod });
  }
  const doc = document.documentElement;
  const pretece = doc.scrollHeight > window.innerHeight / meritko + 1;
  const konecObsahu = (doc.scrollHeight - window.scrollY) * meritko;
  return volneMisto({ navTop, oblastTop: 0, oblastBottom: window.innerHeight, stickyTop, rezervaPod: pretece ? konecObsahu - mrizkaBottom : 0 });
}
