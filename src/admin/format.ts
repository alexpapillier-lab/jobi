/** Jednotné formátování čísel a časů v Owneru. */
export const kc = (n: number): string => `${Math.round(n).toLocaleString("cs-CZ")}\u00a0Kč`;
export const cislo = (n: number): string => n.toLocaleString("cs-CZ");
export const datum = (iso: string): string => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric" });
export const kratkeDatum = (iso: string): string => { const d = new Date(iso); return `${d.getDate()}. ${d.getMonth() + 1}.`; };

/** „dnes“, „včera“, „před 5 dny“, starší jako datum. */
export function predCasem(iso: string, ted: Date = new Date()): string {
  const d = new Date(iso);
  const dni = Math.round((new Date(ted.getFullYear(), ted.getMonth(), ted.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86_400_000);
  if (dni <= 0) return "dnes";
  if (dni === 1) return "včera";
  if (dni < 60) return `před ${dni} dny`;
  return datum(iso);
}

/** Změna proti předchozímu období v procentech; null, když není s čím srovnat. */
export function zmena(ted: number, pred: number | null): { text: string; smer: "nahoru" | "dolu" | "stejne" } | null {
  if (pred === null || pred === 0) return null;
  const p = Math.round(((ted - pred) / pred) * 100);
  if (p === 0) return { text: "0 %", smer: "stejne" };
  return { text: `${p > 0 ? "+" : "−"}${Math.abs(p)} %`, smer: p > 0 ? "nahoru" : "dolu" };
}
