/**
 * Veřejný ceník servisu z řádků databáze – čistá funkce bez Deno a bez sítě.
 *
 * Volá ji `public-catalog` (JSON pro widgety a API), `public-site` (web
 * servisu) a aplikace pro náhled webu v Nastavení. Jedno místo rozhoduje,
 * co z ceníku smí ven: žádné náklady, žádná interní pole, skryté větve pryč.
 *
 * Vstup jsou řádky UŽ profiltrované na public_visible = true a seřazené
 * (viz dotazy v public-catalog) – pořadí výstupu je pořadí vstupu.
 */
import { cenoveVarianty } from "./ceny.ts";
import { popisCasu } from "./cas.ts";
import { viditelneVetve } from "./viditelnost.ts";

export type RadekZnacky = { id: string; name: string };
export type RadekKategorie = { id: string; brand_id: string; name: string };
export type RadekModelu = { id: string; category_id: string; name: string };
export type RadekOpravy = {
  id: string;
  name: string;
  price: unknown;
  estimated_time: unknown;
  details?: unknown;
  model_ids?: unknown;
  public_hidden_model_ids?: unknown;
  model_order?: unknown;
};

export type DphServisu = { vat_payer?: boolean | null; default_vat_rate?: unknown; prices_include_vat?: boolean | null };

export type VerejnaOprava = {
  id: string;
  name: string;
  price: number;
  price_incl_vat: number;
  price_excl_vat: number;
  estimated_time: unknown;
  estimated_time_label: string | null;
  details: string;
  model_ids: string[];
  model_order: Record<string, number>;
};

export type VerejnyKatalog = {
  vat: { payer: boolean; rate: number; prices_include_vat: boolean };
  brands: RadekZnacky[];
  categories: RadekKategorie[];
  models: RadekModelu[];
  repairs: VerejnaOprava[];
};

export function sestavKatalog(
  dph: DphServisu,
  znacky: RadekZnacky[],
  kategorie: RadekKategorie[],
  modely: RadekModelu[],
  opravy: RadekOpravy[],
): VerejnyKatalog {
  const { kategorie: viditelneKategorie, modely: viditelneModely, idModelu } = viditelneVetve(znacky, kategorie, modely);

  // Modely, u kterých se oprava zveřejní: musí být samy viditelné a nesmí být
  // vyjmenované ve výjimkách té opravy. Výjimky řeší případ „reinstalaci
  // nabízíme u všech iPhonů kromě 6s“ – model_ids se kvůli tomu nesahá,
  // uvnitř aplikace se oprava na zakázce vybírá dál.
  const modelyOpravy = (r: RadekOpravy) => {
    const vsechny = Array.isArray(r.model_ids) ? (r.model_ids as string[]) : [];
    const vyjimky = new Set(
      Array.isArray(r.public_hidden_model_ids) ? (r.public_hidden_model_ids as string[]) : [],
    );
    return vsechny.filter((id) => idModelu.has(id) && !vyjimky.has(id));
  };

  /** {modelId: pozice} jen pro veřejné modely opravy. */
  const poradiModelu = (v: unknown, modelIds: string[]): Record<string, number> => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: Record<string, number> = {};
    for (const id of modelIds) {
      const n = (v as Record<string, unknown>)[id];
      if (typeof n === "number" && Number.isFinite(n)) out[id] = n;
    }
    return out;
  };

  const platce = dph.vat_payer !== false;
  const sazba = Number(dph.default_vat_rate ?? 21);
  const vcetne = dph.prices_include_vat !== false;

  return {
    vat: { payer: platce, rate: platce ? sazba : 0, prices_include_vat: vcetne },
    brands: znacky,
    categories: viditelneKategorie as RadekKategorie[],
    models: viditelneModely as RadekModelu[],
    // Oprava vázaná jen na skryté modely ven nepatří – jinak by u schované
    // větve zůstal veřejně viditelný název i cena, jen bez modelů. Opravy,
    // které model nemají od začátku (obecné úkony), se nechávají být.
    repairs: opravy.filter((r) => {
      const modelIds = Array.isArray(r.model_ids) ? r.model_ids : [];
      return modelIds.length === 0 || modelyOpravy(r).length > 0;
    }).map((r) => {
      const modelIds = modelyOpravy(r);
      return {
        id: r.id,
        name: r.name,
        ...cenoveVarianty(Number(r.price ?? 0), sazba, vcetne, platce),
        estimated_time: r.estimated_time,
        // Syrové minuty (10080) se na web napsat nedají – posíláme i podobu
        // pro člověka, ať to nemusí řešit každý web zvlášť.
        estimated_time_label: popisCasu(r.estimated_time),
        details: typeof r.details === "string" ? r.details : "",
        model_ids: modelIds,
        // Pozice opravy v seznamu konkrétního modelu. Seznam `repairs` je
        // řazený společně; kdo opravy skupinuje podle modelu, seřadí je podle
        // tohohle (model bez klíče = pořadí v seznamu).
        model_order: poradiModelu(r.model_order, modelIds),
      };
    }),
  };
}
