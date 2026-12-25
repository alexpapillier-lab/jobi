export type PerformedRepair = {
  id: string;
  name: string;
  /** selected = z ceníku, manual = ručně, hourly = hodinová práce (cena = hodiny × sazba). */
  type: "selected" | "manual" | "hourly";
  repairId?: string;
  /** Hodinová práce: odpracované hodiny (i 0,25), sazba Kč/h a kdo pracoval. */
  hodiny?: number;
  sazba?: number;
  technik?: string;
  /** Účet technika, když je to přihlášený člověk (podle něj se počítají statistiky); po přepsání jména se účet odpojí. */
  technikUserId?: string;
  /** Hodinová práce vznikla z karty „Čas na opravě“ – aby se z měření nepřidala dvakrát. */
  zMereni?: boolean;
  price?: number; // cena opravy (lze upravit)
  costs?: number; // náklady (lze upravit)
  estimatedTime?: number; // čas (lze upravit)
  productIds?: string[]; // produkty (lze upravit)
  /** Kdo opravu na zakázku přidal (nabídl ji) – pro odměny týmu (lib/odmeny). */
  pridalUserId?: string;
  /** Kdy byla oprava na zakázku přidána (ISO) – odměny v režimu „po přidání opravy“ (lib/odmeny). */
  pridanoAt?: string;
  /** Nabídnuto zákazníkovi navíc (ne to, s čím přišel) – jen s tím vzniká odměna (lib/odmeny). */
  nabidnuto?: boolean;
};
