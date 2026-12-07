/**
 * Rychlý přístup k oblíbeným servisům v postranním panelu. Oblíbené spravuje
 * proud B (hvězdička v profilu, src/admin/servis/oblibene.ts) – tady se jen čtou.
 * Nejvýš 5 posledních, na telefonu skryté (zbytek najde ⌘K).
 *
 * API: <OblibeneVNavigaci servisy=… aktivni=… />
 */
import { sestavHash } from "../smerovani";
import { useOblibene } from "../servis/oblibene";

export function OblibeneVNavigaci({ servisy, aktivni }: { servisy: readonly { id: string; nazev: string }[]; aktivni: string | null }) {
  const { oblibene } = useOblibene();
  const nazvy = new Map(servisy.map((s) => [s.id, s.nazev]));
  const videt = oblibene.filter((id) => nazvy.has(id)).slice(-5).reverse();
  if (!videt.length) return null;
  return (
    <div className="ow-nav-group crm-oblibene ow-skryt-mobil">
      <div className="ow-nav-label">Oblíbené</div>
      {videt.map((id) => (
        <a key={id} className="ow-nav-item ow-nav-sub" href={sestavHash({ sekce: "servisy", servis: id })} aria-current={aktivni === id ? "page" : undefined} title={nazvy.get(id)}>
          <span className="crm-oblibeny-nazev">{nazvy.get(id)}</span>
        </a>
      ))}
    </div>
  );
}
