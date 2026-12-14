export type QuotePoint = { index: number; blockId: string; paragraphId: string; offset: number };
export type QuoteSelection = { text: string; start: QuotePoint; end: QuotePoint };
export const quotePolicy: Readonly<{ min: number; max: number; visibility: 'public' }>;
export function normalizeQuote(text: string): string;
export function quoteBlockText(node: Node): string;
export function quoteSelection(scope: Element): QuoteSelection | null;
