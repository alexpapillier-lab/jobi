// Paleta různých barev pro statusy zakázek
import { trText } from "../i18n/preklad";
// Seřazeno podle barevného spektra (duha: červená → oranžová → žlutá → zelená → modrá → indigo → fialová → růžová → neutrální)
// V rámci každé kategorie od světlé k tmavé pro plynulý přechod
// Celkem: 75 barev
export const STATUS_COLOR_PALETTE = [
  // Červené (chyba, problém) - 6 barev (od světlé k tmavé)
  { bg: "#F87171", fg: "#7F1D1D", name: trText("Světle červená") },
  { bg: "#EF4444", fg: "#7F1D1D", name: trText("Červená") },
  { bg: "#F43F5E", fg: "#FFF1F2", name: "Rose" },
  { bg: "#DC2626", fg: "#FEF2F2", name: trText("Tmavě červená") },
  { bg: "#BE123C", fg: "#FFF1F2", name: trText("Červená růže") },
  { bg: "#B91C1C", fg: "#FEF2F2", name: trText("Červená krev") },
  
  // Oranžové (pozornost, varování) - 5 barev (od světlé k tmavé)
  { bg: "#FB923C", fg: "#7C2D12", name: trText("Světle oranžová") },
  { bg: "#FF6B35", fg: "#7C2D12", name: trText("Jasně oranžová") },
  { bg: "#F97316", fg: "#7C2D12", name: trText("Oranžová") },
  { bg: "#EA580C", fg: "#FFF7ED", name: trText("Tmavě oranžová") },
  { bg: "#C2410C", fg: "#FFF7ED", name: trText("Oranžová západ") },
  
  // Žluté/Amber (pozornost) - 5 barev (od světlé k tmavé)
  { bg: "#FCD34D", fg: "#78350F", name: trText("Jasně žlutá") },
  { bg: "#FBBF24", fg: "#78350F", name: trText("Zlatá") },
  { bg: "#F59E0B", fg: "#78350F", name: "Amber" },
  { bg: "#EAB308", fg: "#78350F", name: trText("Žlutá") },
  { bg: "#CA8A04", fg: "#FEF9C3", name: trText("Tmavě žlutá") },
  
  // Limetkové/Zelené světlé - 5 barev (od světlé k tmavé)
  { bg: "#D9F99D", fg: "#365314", name: trText("Limetková tráva") },
  { bg: "#BEF264", fg: "#365314", name: trText("Světle limetková") },
  { bg: "#A3E635", fg: "#365314", name: "Lime" },
  { bg: "#84CC16", fg: "#365314", name: trText("Limetková") },
  { bg: "#65A30D", fg: "#F7FEE7", name: trText("Tmavě limetková") },
  
  // Zelené (úspěch, hotovo) - 6 barev (od světlé k tmavé)
  { bg: "#4ADE80", fg: "#14532D", name: trText("Jasně zelená") },
  { bg: "#22C55E", fg: "#14532D", name: trText("Zelená") },
  { bg: "#16A34A", fg: "#14532D", name: trText("Zelená tráva") },
  { bg: "#10B981", fg: "#064E3B", name: "Emerald" },
  { bg: "#059669", fg: "#F0FDF4", name: trText("Tmavě zelená") },
  { bg: "#15803D", fg: "#F0FDF4", name: trText("Zelená les") },
  
  // Tyrkysové/Teal (modro-zelená) - 5 barev (od světlé k tmavé)
  { bg: "#2DD4BF", fg: "#134E4A", name: trText("Světle tyrkysová") },
  { bg: "#14B8A6", fg: "#F0FDFA", name: trText("Tyrkysová") },
  { bg: "#0D9488", fg: "#F0FDFA", name: "Teal" },
  { bg: "#0F766E", fg: "#F0FDFA", name: trText("Tmavě teal") },
  { bg: "#115E59", fg: "#F0FDFA", name: trText("Teal tmavá") },
  
  // Cyan/Sky (azurová, nebeská) - 5 barev (od světlé k tmavé)
  { bg: "#67E8F9", fg: "#164E63", name: trText("Světle cyan") },
  { bg: "#06B6D4", fg: "#F0F9FF", name: "Cyan" },
  { bg: "#0EA5E9", fg: "#F0F9FF", name: "Sky" },
  { bg: "#0891B2", fg: "#F0F9FF", name: trText("Tmavě cyan") },
  { bg: "#155E75", fg: "#F0F9FF", name: trText("Cyan tmavá") },
  
  // Modré (v procesu, aktivní) - 6 barev (od světlé k tmavé)
  { bg: "#93C5FD", fg: "#1E3A8A", name: trText("Nebeská modrá") },
  { bg: "#60A5FA", fg: "#1E40AF", name: trText("Světle modrá") },
  { bg: "#3B82F6", fg: "#1E3A8A", name: trText("Modrá") },
  { bg: "#2563EB", fg: "#1E3A8A", name: trText("Tmavě modrá") },
  { bg: "#1D4ED8", fg: "#EFF6FF", name: trText("Námořní modrá") },
  { bg: "#1E3A8A", fg: "#EFF6FF", name: trText("Tmavá modrá") },
  
  // Indigo (modro-fialová) - 5 barev (od světlé k tmavé)
  { bg: "#818CF8", fg: "#312E81", name: trText("Světle indigo") },
  { bg: "#6366F1", fg: "#EEF2FF", name: "Indigo" },
  { bg: "#4F46E5", fg: "#EEF2FF", name: trText("Tmavě indigo") },
  { bg: "#4338CA", fg: "#EEF2FF", name: trText("Indigo květ") },
  { bg: "#312E81", fg: "#EEF2FF", name: trText("Indigo tmavá") },
  
  // Fialové/Violet (čekání, pending) - 6 barev (od světlé k tmavé)
  { bg: "#C4B5FD", fg: "#4C1D95", name: trText("Lavendrová") },
  { bg: "#A855F7", fg: "#4C1D95", name: "Purple" },
  { bg: "#8B5CF6", fg: "#4C1D95", name: trText("Fialová") },
  { bg: "#7C3AED", fg: "#F5F3FF", name: "Violet" },
  { bg: "#9333EA", fg: "#F5F3FF", name: trText("Tmavě fialová") },
  { bg: "#6D28D9", fg: "#F5F3FF", name: trText("Fialová tmavá") },
  
  // Růžové (speciální) - 6 barev (od světlé k tmavé)
  { bg: "#F9A8D4", fg: "#831843", name: trText("Růžová světlá") },
  { bg: "#F472B6", fg: "#831843", name: trText("Světle růžová") },
  { bg: "#EC4899", fg: "#FFF1F2", name: trText("Růžová") },
  { bg: "#DB2777", fg: "#FFF1F2", name: trText("Tmavě růžová") },
  { bg: "#BE185D", fg: "#FFF1F2", name: trText("Růžová květ") },
  { bg: "#9F1239", fg: "#FFF1F2", name: trText("Růžová tmavá") },
  
  // Šedé/neutrální (od světlé k tmavé) - 15 barev
  { bg: "#FFFFFF", fg: "#111827", name: trText("Bílá") },
  { bg: "#F9FAFB", fg: "#111827", name: trText("Bílá šedá") },
  { bg: "#F3F4F6", fg: "#374151", name: trText("Světle šedá") },
  { bg: "#E5E7EB", fg: "#4B5563", name: trText("Šedá střední") },
  { bg: "#D1D5DB", fg: "#374151", name: trText("Šedá světlá") },
  { bg: "#9CA3AF", fg: "#F9FAFB", name: trText("Tmavě šedá") },
  { bg: "#6B7280", fg: "#F9FAFB", name: trText("Šedá") },
  { bg: "#4B5563", fg: "#F9FAFB", name: trText("Šedo-modrá") },
  { bg: "#475569", fg: "#F1F5F9", name: "Slate" },
  { bg: "#374151", fg: "#F9FAFB", name: trText("Šedá tmavá") },
  { bg: "#78716C", fg: "#FAFAF9", name: "Stone" },
  { bg: "#1F2937", fg: "#F9FAFB", name: trText("Šedo-černá") },
  { bg: "#111827", fg: "#F9FAFB", name: trText("Tmavě šedá") },
  { bg: "#0F172A", fg: "#F9FAFB", name: trText("Tmavě šedo-modrá") },
  { bg: "#000000", fg: "#FFFFFF", name: trText("Černá") },
];

// Funkce pro výpočet kontrastní barvy textu na základě pozadí
export function getContrastText(bgColor: string): string {
  // Pokud je barva světlá, vrať tmavý text, jinak světlý
  const hex = bgColor.replace("#", "");
  const r = parseInt(hex.substr(0, 2), 16);
  const g = parseInt(hex.substr(2, 2), 16);
  const b = parseInt(hex.substr(4, 2), 16);
  
  // Vypočti relativní luminance
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  
  return luminance > 0.5 ? "#111827" : "#F9FAFB";
}
