import { describe, expect, it } from "vitest";
import { overJpeg } from "../../supabase/functions/_shared/jpeg";

const seg = (z: number, data: number[]) => [0xff, z, (data.length + 2) >> 8, (data.length + 2) & 255, ...data];
const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const SOF = seg(0xc0, [8, 0, 30, 0, 40, 1, 1, 0x11, 0]);
const SKEN = [...seg(0xda, [1, 1, 0, 0, 63, 0]), 1, 2, 0xff, 0, 3, 0xff, 0xd0, 4];
const EXIF = seg(0xe1, text("Exif\0\0GPS 50.1 14.4"));
const jpeg = (...casti: number[][]) => new Uint8Array([0xff, 0xd8, ...casti.flat()]);
const obsahuje = (d: Uint8Array, s: string) => String.fromCharCode(...d).includes(s);

describe("overJpeg", () => {
  it("projde skutečný JPEG a vrátí rozměry", () => {
    const b = jpeg(seg(0xe0, text("JFIF\0")), SOF, SKEN, [0xff, 0xd9]);
    expect(overJpeg(b)).toEqual({ data: b, sirka: 40, vyska: 30 });
  });
  it("progresivní JPEG s víc skeny", () => {
    expect(overJpeg(jpeg(SOF, SKEN, seg(0xc4, [0, 1]), SKEN, [0xff, 0xd9]))).not.toBeNull();
  });
  it("zahodí polohu, komentář i data přilepená za obrázkem", () => {
    const v = overJpeg(jpeg(EXIF, seg(0xfe, text("tajne")), SOF, SKEN, [0xff, 0xd9], text("<script>alert(1)</script>"), [0xff, 0xd9]))!;
    expect(v.data).toEqual(jpeg(SOF, SKEN, [0xff, 0xd9]));
    for (const s of ["GPS", "tajne", "script"]) expect(obsahuje(v.data, s)).toBe(false);
  });
  it.each([
    ["SVG", new Uint8Array(text("<svg xmlns='x'><script/></svg>"))],
    ["HTML s hlavičkou JPEGu", new Uint8Array([0xff, 0xd8, 0xff, ...text("<html><script>")])],
    ["PNG", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 0])],
    ["useknutý soubor", jpeg(SOF, SKEN)],
    ["bez obrazových dat", jpeg(SOF, [0xff, 0xd9])],
    ["bez rozměrů", jpeg(SKEN, [0xff, 0xd9])],
    ["obří rozměry", jpeg(seg(0xc0, [8, 0xff, 0xff, 0xff, 0xff, 1, 1, 0x11, 0]), SKEN, [0xff, 0xd9])],
    ["prázdno", new Uint8Array()],
  ])("odmítne: %s", (_n, b) => expect(overJpeg(b)).toBeNull());
});
