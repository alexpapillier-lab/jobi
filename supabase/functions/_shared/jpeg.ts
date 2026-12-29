/**
 * Je to opravdu JPEG? Projde soubor značku po značce až na konec obrázku.
 *
 * Vrací jen obrazová data: polohu a údaje o telefonu (EXIF, XMP), komentáře
 * a cokoli přilepeného za konec obrázku zahodí. Jiný formát, SVG, HTML nebo
 * nedokončený soubor = null.
 */
export function overJpeg(b: Uint8Array, maxStrana = 4096): { data: Uint8Array; sirka: number; vyska: number } | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const casti: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2, sirka = 0, vyska = 0, sken = false;
  while (i + 1 < b.length) {
    if (b[i] !== 0xff) return null;
    const z = b[i + 1];
    if (z === 0xff) { i++; continue; } // výplň před značkou
    if (z === 0xd9) {
      if (!sken) return null;
      casti.push(b.subarray(i, i + 2));
      const data = new Uint8Array(casti.reduce((n, c) => n + c.length, 0));
      let kam = 0;
      for (const c of casti) { data.set(c, kam); kam += c.length; }
      return { data, sirka, vyska };
    }
    if (z < 0xc0 || (z >= 0xd0 && z <= 0xd8) || i + 3 >= b.length) return null;
    const konec = i + 2 + ((b[i + 2] << 8) | b[i + 3]);
    if (konec < i + 4 || konec > b.length) return null;
    if (z >= 0xc0 && z <= 0xcf && z !== 0xc4 && z !== 0xc8 && z !== 0xcc) {
      if (konec < i + 10) return null;
      vyska = (b[i + 5] << 8) | b[i + 6];
      sirka = (b[i + 7] << 8) | b[i + 8];
      if (!vyska || !sirka || vyska > maxStrana || sirka > maxStrana) return null;
    }
    const barvy = z === 0xe2 && String.fromCharCode(...b.subarray(i + 4, i + 15)) === "ICC_PROFILE";
    const udaje = (z >= 0xe1 && z <= 0xef && z !== 0xee && !barvy) || z === 0xfe;
    let dal = konec;
    if (z === 0xda) {
      if (!sirka) return null;
      sken = true;
      // Komprimovaná data: FF 00 a FF D0–D7 k nim patří, jiná značka je konec skenu.
      while (dal + 1 < b.length && !(b[dal] === 0xff && b[dal + 1] !== 0 && !(b[dal + 1] >= 0xd0 && b[dal + 1] <= 0xd7))) dal++;
    }
    if (!udaje) casti.push(b.subarray(i, dal));
    i = dal;
  }
  return null;
}
