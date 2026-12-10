import { supabaseUrl } from "./supabaseClient";

/**
 * Kódy pro vložení na web servisu (Nastavení → Jobi Web a API → Na váš web
 * a Online rezervace). Jedno místo, ať se adresy skriptů nerozjedou.
 *
 * Na produkci jde ceník a rezervace přes api.appjobi.com (Cloudflare Worker:
 * adresa nezávislá na Supabase, skript z cache). Lokálně a ve stagingu přímo
 * na edge funkci. Formulář objednávky zůstává na adrese, kterou servisy už
 * mají vloženou (public-order-form/embed.js).
 */
const PRODUKCE = !!supabaseUrl?.includes("ijtvcgolsdsrquqbvjrz");
const FUNKCE = `${supabaseUrl ?? ""}/functions/v1`;

export const VEREJNE_API = "https://api.appjobi.com/v1";

const SKRIPT_CENIKU = PRODUKCE ? `${VEREJNE_API}/embed.js` : `${FUNKCE}/public-embed`;
const SKRIPT_REZERVACE = PRODUKCE ? `${VEREJNE_API}/booking.js` : `${FUNKCE}/public-booking/embed.js`;
const SKRIPT_FORMULARE = `${FUNKCE}/public-order-form/embed.js`;

const sluzba = (slug: string | null) => encodeURIComponent(slug || "vase-adresa");

export function kodCeniku(slug: string | null): string {
  return `<div id="jobi-cenik"></div>\n<script src="${SKRIPT_CENIKU}?service=${sluzba(slug)}"></script>`;
}

export function kodFormulare(slug: string | null): string {
  return `<div id="jobi-objednavka"></div>\n<script src="${SKRIPT_FORMULARE}?service=${sluzba(slug)}"></script>`;
}

export function kodRezervace(slug: string | null): string {
  return `<div id="jobi-rezervace"></div>\n<script src="${SKRIPT_REZERVACE}?service=${sluzba(slug)}"></script>`;
}
