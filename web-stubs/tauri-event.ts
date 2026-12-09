/** Stub @tauri-apps/api/event pro web – události Tauri v prohlížeči nejsou (deep link přihlášení). */
import type * as Skutecny from "@tauri-apps/api/event";

export const listen: typeof Skutecny.listen = async () => {
  throw new Error("Události Tauri nejsou ve webové verzi dostupné.");
};
