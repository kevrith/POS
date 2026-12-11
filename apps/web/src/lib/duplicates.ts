/** Types and the small rules of the Find duplicates screen. The merge itself is the server's (ItemMergeService). */
export interface DuplicateItem {
  id: string;
  name: string;
  barcode: string | null;
  retailPriceCents: number;
  costPriceCents: number | null;
  taxClass: string;
  category: string | null;
  stock: number;
  salesCount: number;
}

export interface DuplicateGroup {
  reason: 'NAME' | 'BARCODE';
  value: string;
  items: DuplicateItem[];
  storeName?: string;
}

export type DifferenceField = 'retailPriceCents' | 'costPriceCents' | 'taxClass' | 'category' | 'barcode';

export interface MergePreview {
  keep: DuplicateItem;
  remove: DuplicateItem;
  blockers: string[];
  differences: Array<{ field: DifferenceField; keep: string | number | null; remove: string | number | null }>;
  moves: { sales: number; movements: number; lots: number; recipeAndBundleLinks: number };
  stock: Array<{ storeId: string; storeName: string; keep: number; remove: number; total: number }>;
  /** Weighed or sold by part, so stock may be a fraction. */
  byPart: boolean;
}

/** A stock count as typed: zero or more, whole unless the goods are sold by part. Null if it is not that. */
export function parseShelf(text: string, fractional: boolean): number | null {
  if (!/^\s*(\d+(\.\d*)?|\.\d+)\s*$/.test(text)) return null;
  const n = Number(text);
  if (!Number.isFinite(n) || (!fractional && !Number.isInteger(n))) return null;
  return n;
}

/**
 * What to send: only the stores whose box was typed in. A store left out keeps the sum as it is when the merge runs,
 * so sales and deliveries made while the review was open are not undone. Null while any box shown is not a figure.
 */
export function shelfPayload(
  stock: MergePreview['stock'],
  typed: Record<string, string>,
  fractional: boolean,
): Array<{ storeId: string; quantity: number }> | null {
  const out: Array<{ storeId: string; quantity: number }> = [];
  for (const row of stock) {
    const quantity = parseShelf(typed[row.storeId] ?? String(row.total), fractional);
    if (quantity === null) return null;
    if (typed[row.storeId] !== undefined) out.push({ storeId: row.storeId, quantity });
  }
  return out;
}
