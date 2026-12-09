export type StavSluzby = "ok" | "pozor" | "problem" | "nezname";
export function stavDnu(dni: number | null, meze?: { pozor?: number; problem?: number }): StavSluzby;
export function dniDo(iso: string, ted?: Date): number;
export function stavBuildu(pocet: number, limit: number, ted?: Date): { projekce: number; stav: StavSluzby };
export function nactiTerminy(text: string | undefined): { nazev: string; datum: string; pozor?: number; poznamka?: string }[];
export function klicZ(s: string): string;
export function limitBuildu(hodnota: number | string | null | undefined): { limit: number; vychozi: boolean };
export function zkontrolujSluzby(o: { hosty: string[]; domena: string; repo: string; githubToken?: string; terminy?: string; pagesLimit?: number | string | null; ted?: Date }): Promise<{ klic: string; nazev: string; hodnota: string; stav: StavSluzby; detail: string }[]>;
