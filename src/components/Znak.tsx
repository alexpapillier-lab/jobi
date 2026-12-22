import type { ReactNode } from "react";
import { useNovyVzhled } from "../theme/useNovyVzhled";

/**
 * Znak rozhraní, který je ve starém vzhledu emoji a v novém ikona.
 *
 * Emoji kreslí každý systém po svém, jsou barevná tam, kde má být
 * jednobarevná ikona, a nejdou obarvit podle motivu (viz úvod icons.tsx).
 * Nový vzhled (Nastavení → Rozhraní) je proto nahrazuje ikonami; starý
 * zůstává beze změny, dokud ho lidé mají zapnutý.
 *
 * `puvodni` je pro místa, kde starý vzhled nemá emoji, ale vlastní obrázek.
 */
export function Znak({ emoji, ikona, puvodni }: { emoji: string; ikona: ReactNode; puvodni?: ReactNode }) {
  if (useNovyVzhled()) return <>{ikona}</>;
  return <>{puvodni ?? emoji}</>;
}
