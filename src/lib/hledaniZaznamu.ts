import { podminkyHledani } from "./bezDiakritiky";

/**
 * Ve kterých sloupcích hledá ⌘K a našeptávač v chatu. Telefon až od šesti
 * číslic: „00050“ je konec čísla zakázky a shody uvnitř telefonů by ji
 * z krátkého seznamu vytlačily.
 */
export function sloupceHledani(dotaz: string): { zakazky: string[]; zakaznici: string[]; reklamace: string[] } {
  const maPismena = /\p{L}/u.test(dotaz);
  const telefon = !maPismena && dotaz.replace(/\D/g, "").length >= 6;
  return {
    zakazky: ["code", "customer_name", ...(maPismena ? ["title"] : []), ...(telefon ? ["customer_phone"] : [])],
    zakaznici: ["name", ...(telefon ? ["phone"] : [])],
    reklamace: ["code", "customer_name", ...(maPismena ? ["device_label"] : []), ...(telefon ? ["customer_phone"] : [])],
  };
}

/** Podmínky do `.or(…)`; v telefonu nezáleží na mezerách ani na předvolbě („777123456“ najde „+420 777 123 456“). */
export function podminkyZaznamu(sloupce: readonly string[], dotaz: string): string {
  const cislice = dotaz.replace(/\D/g, "");
  const bezPredvolby = /^\s*(\+|00)/.test(dotaz) ? cislice.replace(/^(00)?42[01](?=\d{6})/, "") : cislice;
  return sloupce
    .flatMap((s) => (s === "phone" || s === "customer_phone" ? [`${s}.imatch."${[...bezPredvolby].join(" ?")}"`] : podminkyHledani([s], dotaz)))
    .join(",");
}

export type NalezenaReklamace = { typ: "reklamace"; id: string; popis: string; detail: string };

/** Reklamace pro ⌘K. Chat je nenabízí – zmínka v chatu umí jen zakázku, zákazníka a člena. */
export async function najdiReklamace(serviceId: string, dotaz: string): Promise<NalezenaReklamace[]> {
  const { supabase } = await import("./supabaseClient");
  const d = dotaz.trim();
  if (!supabase || !d) return [];
  const { data, error } = await supabase
    .from("warranty_claims")
    .select("id, code, source_ticket_id, customer_name, device_label")
    .eq("service_id", serviceId)
    .or(podminkyZaznamu(sloupceHledani(d).reklamace, d))
    .order("created_at", { ascending: false })
    .limit(5);
  if (error) throw error;
  return ((data ?? []) as { id: string; code: string | null; customer_name: string | null; device_label: string | null }[]).map((r) => ({
    typ: "reklamace", id: r.id, popis: r.code ?? "", detail: [r.customer_name, r.device_label].filter(Boolean).join(" · "),
  }));
}
