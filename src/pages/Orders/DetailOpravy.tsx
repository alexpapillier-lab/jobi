/**
 * Karta „Provedené opravy“ v detailu zakázky: řádky oprav s díly (rezervace,
 * objednání u dodavatele), součet se slevou a přidání další opravy.
 * Vyneseno z Orders.tsx beze změny obsahu; zápisy oprav drží kontejner.
 */
import { SectionHeading } from "../../components/SectionHeading";
import { WrenchIcon } from "../../components/icons";
import { PerformedRepairItem, PerformedRepairAdder, DiscountPicker, TlacitkaSlev, type PerformedRepair } from "../../components/orders";
import { DilyOpravy } from "../../components/orders/DilyOpravy";
import { showToast } from "../../components/Toast";
import { pridejOpravuDoCeniku, upravOpravuVCeniku } from "../../lib/devicesDb";
import { formatCurrency } from "../../lib/invoiceMath";
import { castkaSlevy, hrubaCena, konecnaCena } from "../../lib/slevaZakazky";
import { najdiPravidlo, type PravidloOdmeny } from "../../lib/odmeny";
import type { PrednastavenaSleva } from "../../lib/prednastaveneSlevy";
import { BARVA_SEKCE, stylSekce } from "../../lib/sekceDetailu";
import { type DevicesData, type InventoryData, type DeviceRepair } from "../../lib/catalogStorage";
import type { TicketReservation, TicketOrderItem } from "../../lib/purchaseOrders";
import type { Product as SkladProdukt } from "../../lib/inventoryDb";
import type { NovaProvedenaOprava, TicketEx } from "./typy";
import { card } from "./styly";
import { jeRootOwnerId } from "../../lib/rootOwner";
import { tr } from "../../i18n/preklad";

type Props = {
  detailedTicket: TicketEx;
  /** Rezervace dílů otevřené zakázky (klíčované id, ať pozdní odpověď nepřepíše jinou). */
  ticketReservations: { ticketId: string | null; rows: TicketReservation[] };
  removePerformedRepair: (ticketId: string, repairId: string) => void;
  updatePerformedRepairPrice: (ticketId: string, repairId: string, price: number) => void;
  updatePerformedRepairCosts: (ticketId: string, repairId: string, costs: number) => void;
  updatePerformedRepairTime: (ticketId: string, repairId: string, estimatedTime: number) => void;
  updatePerformedRepairProducts: (ticketId: string, repairId: string, productIds: string[]) => void;
  updatePerformedRepairFields: (ticketId: string, repairId: string, fields: Partial<PerformedRepair>) => void;
  devicesData: DevicesData;
  inventoryData: InventoryData;
  pravidlaOdmen: PravidloOdmeny[];
  activeServiceId: string | null;
  skladProdukty: ReadonlyMap<string, SkladProdukt>;
  rezervovanoCelkem: ReadonlyMap<string, number>;
  objednanoProZakazku: { ticketId: string | null; rows: TicketOrderItem[] };
  /** Oprávnění can_edit_inventory – smí objednat díly u dodavatele. */
  muzeObjednatDily: boolean;
  refreshObjednanoProZakazku: (ticketId: string) => Promise<void>;
  /** Sleva se ukládá hned (s krátkým odkladem při psaní) – viz useZapisyZakazky. */
  ulozSlevu: (ticketId: string, typ: "percentage" | "amount" | null, hodnota: number) => void;
  prednastaveneSlevy: PrednastavenaSleva[];
  availableRepairs: DeviceRepair[];
  addPerformedRepair: (ticketId: string, repair: NovaProvedenaOprava) => void;
  hodinovaSazba: number | null;
  currentUserNickname: string | null | undefined;
  currentUserId: string | undefined;
};

export function DetailOpravy({
  detailedTicket,
  ticketReservations,
  removePerformedRepair,
  updatePerformedRepairPrice,
  updatePerformedRepairCosts,
  updatePerformedRepairTime,
  updatePerformedRepairProducts,
  updatePerformedRepairFields,
  devicesData,
  inventoryData,
  pravidlaOdmen,
  activeServiceId,
  skladProdukty,
  rezervovanoCelkem,
  objednanoProZakazku,
  muzeObjednatDily,
  refreshObjednanoProZakazku,
  ulozSlevu,
  prednastaveneSlevy,
  availableRepairs,
  addPerformedRepair,
  hodinovaSazba,
  currentUserNickname,
  currentUserId,
}: Props) {
  return (
    <div id="detail-opravy" data-tour="detail-opravy" style={{ ...card, ...stylSekce("opravy"), marginTop: 16 }}>
      <SectionHeading icon={<WrenchIcon size={16} />} barva={BARVA_SEKCE.opravy}>{tr("Provedené opravy")}</SectionHeading>

      <div style={{ display: "grid", gap: 8, marginBottom: 12 }}>
        {(detailedTicket.performedRepairs ?? []).map((repair) => {
          // Rezervované/odečtené díly této opravy; uvolněné se neukazují.
          const dily = ticketReservations.ticketId === detailedTicket.id
            ? ticketReservations.rows.filter((r) => r.repairEntryId === repair.id && r.status !== "released")
            : [];
          return (
            <div key={repair.id} style={{ display: "grid", gap: 2 }}>
              <PerformedRepairItem
                repair={repair}
                onRemove={(repairId) => removePerformedRepair(detailedTicket.id, repairId)}
                onUpdatePrice={(repairId, price) => updatePerformedRepairPrice(detailedTicket.id, repairId, price)}
                onUpdateCosts={(repairId, costs) => updatePerformedRepairCosts(detailedTicket.id, repairId, costs)}
                onUpdateTime={(repairId, time) => updatePerformedRepairTime(detailedTicket.id, repairId, time)}
                onUpdateProducts={(repairId, productIds) => updatePerformedRepairProducts(detailedTicket.id, repairId, productIds)}
                onUpdateFields={(repairId, fields) => updatePerformedRepairFields(detailedTicket.id, repairId, fields)}
                onUlozDoCeniku={activeServiceId ? async (id, h) => {
                  const { error } = await upravOpravuVCeniku(activeServiceId, id, h);
                  if (error) showToast(tr("Na zakázce uloženo, do ceníku ne: {error}", { error }), "error");
                  else showToast(tr("Uloženo na zakázce i v ceníku"), "success");
                } : undefined}
                devicesData={devicesData}
                inventoryData={inventoryData}
                opravyZarizeni={availableRepairs}
                odmenaMozna={najdiPravidlo(pravidlaOdmen, repair.name) !== null}
              />
              <DilyOpravy
                ticketId={detailedTicket.id}
                serviceId={activeServiceId}
                rows={dily}
                produkty={skladProdukty}
                rezervovanoCelkem={rezervovanoCelkem}
                objednano={objednanoProZakazku.ticketId === detailedTicket.id ? objednanoProZakazku.rows : []}
                muzeObjednat={muzeObjednatDily}
                onObjednano={() => void refreshObjednanoProZakazku(detailedTicket.id)}
              />
            </div>
          );
        })}
        {(detailedTicket.performedRepairs ?? []).length === 0 && (
          <div style={{ color: "var(--muted)", fontSize: 13, padding: 12, textAlign: "center" }}>
            {tr("Zatím nebyly přidány žádné opravy")}
          </div>
        )}
        {(detailedTicket.performedRepairs ?? []).length > 0 && (() => {
          const totalPrice = hrubaCena(detailedTicket.performedRepairs);
          const discountType: "percentage" | "amount" | null = detailedTicket.discountType ?? null;
          const discountValue = detailedTicket.discountValue || 0;
          /* Sleva i konečná cena přes společný vzorec (slevaZakazky.ts).
             Vlastní kopie, která tu byla, neznala strop ani zaokrouhlení:
             sleva 5 000 Kč na zakázce za 1 500 Kč vypsala „Sleva −5 000,00
             Kč“ vedle „Finální cena 0,00 Kč“ – dvě čísla, která si na
             obrazovce odporují a na dokladu jsou pak jiná. */
          const discountAmount = castkaSlevy(totalPrice, discountType, discountValue);
          const finalPrice = konecnaCena(totalPrice, discountType, discountValue);
          
          return (
            <div style={{ 
              padding: 12, 
              borderRadius: 10,
              background: "var(--accent-soft)", 
              border: "1px solid var(--accent)",
              marginTop: 8,
            }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontWeight: 950, fontSize: 14, color: "var(--text)" }}>{tr("Celková cena oprav:")}</span>
                  <span style={{ fontWeight: 950, fontSize: 16, color: "var(--accent-citelny, var(--accent))" }}>
                    {formatCurrency(totalPrice)}
                  </span>
                </div>
                
                {/* Discount UI */}
                <div style={{ display: "flex", flexDirection: "column", gap: 6, paddingTop: 8, borderTop: "1px solid var(--border)" }}>
                  <DiscountPicker
                    discountType={discountType ?? null}
                    discountValue={discountValue || 0}
                    onChange={(type, value) => ulozSlevu(detailedTicket.id, type, value)}
                  />

                  {/* Přednastavené slevy (Nastavení → Ceny → Slevy): jedno
                      klepnutí místo výběru typu a vypisování hodnoty. Druhé
                      klepnutí na aktivní slevu ji zase sundá. */}
                  <TlacitkaSlev
                    slevy={prednastaveneSlevy}
                    discountType={discountType}
                    discountValue={discountValue}
                    onChange={(type, value) => ulozSlevu(detailedTicket.id, type, value)}
                  />

                  {discountAmount > 0 && (
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ fontSize: 12, color: "var(--muted)" }}>
                        {discountType === "percentage" ? tr("Sleva ({procent}%):", { procent: discountValue ?? 0 }) : tr("Sleva :")}
                      </span>
                      <span style={{ fontSize: 13, color: "var(--accent-citelny, var(--accent))", fontWeight: 700 }}>
                        −{formatCurrency(discountAmount)}
                      </span>
                    </div>
                  )}
                  
                  {discountAmount > 0 && (
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 4, borderTop: "1px solid var(--border)" }}>
                      <span style={{ fontWeight: 950, fontSize: 14, color: "var(--text)" }}>{tr("Finální cena:")}</span>
                      <span style={{ fontWeight: 950, fontSize: 18, color: "var(--accent-citelny, var(--accent))" }}>
                        {formatCurrency(finalPrice)}
                      </span>
            </div>
                  )}
                </div>
              </div>
            </div>
          );
        })()}
      </div>

      <PerformedRepairAdder
        // Rozepsaná oprava patří téhle zakázce – po přechodu rovnou na další se nesmí přidat k ní.
        key={detailedTicket.id}
        availableRepairs={availableRepairs} 
        onAdd={(repair) => addPerformedRepair(detailedTicket.id, repair)}
        deviceLabel={detailedTicket.deviceLabel}
        devicesData={devicesData}
        inventoryData={inventoryData}
        vychoziSazba={hodinovaSazba ?? undefined}
        /* Majitel aplikace se jako technik nepředvyplňuje: jméno hodinové
           práce jde na doklad zákazníkovi a majitel má být neviditelný. */
        vychoziTechnik={jeRootOwnerId(currentUserId) ? undefined : currentUserNickname ?? undefined}
        vychoziTechnikId={jeRootOwnerId(currentUserId) ? undefined : currentUserId ?? undefined}
        onAddToModel={async (r) => {
          if (!activeServiceId) return;
          const hodnoty = { price: r.price ?? 0, costs: r.costs, estimatedTime: r.estimatedTime ?? 0, productIds: r.productIds };
          const res = await pridejOpravuDoCeniku(activeServiceId, { ...hodnoty, name: r.name, modelId: r.modelId });
          // Na zakázku patří oprava tak jako tak – ceník je jen navíc.
          addPerformedRepair(detailedTicket.id, {
            name: r.name, type: res.id ? "selected" : "manual", repairId: res.id,
            price: r.price, costs: r.costs, estimatedTime: r.estimatedTime, productIds: r.productIds,
          });
          if (res.id) showToast(tr("Oprava „{name}“ je na zakázce i v ceníku.", { name: r.name }), "success");
          else showToast(tr("Oprava je na zakázce, do ceníku se neuložila: {error}", { error: res.error ?? "" }), "error");
        }}
      />
    </div>
  );
}
