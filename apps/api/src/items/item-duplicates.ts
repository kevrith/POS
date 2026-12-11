import { cleanBarcode, nameKey } from './item-identity';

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
  createdAt: Date;
}

export interface DuplicateGroup {
  reason: 'NAME' | 'BARCODE';
  /** The shared name or barcode, in the lower-case form it was compared in. */
  value: string;
  /** Most sold first, so the first is the natural one to keep. */
  items: DuplicateItem[];
  /** Which store's catalogue these are in. Filled in by the finder. */
  storeName?: string;
}

function shared(items: DuplicateItem[], keyOf: (i: DuplicateItem) => string): Array<[string, DuplicateItem[]]> {
  const byKey = new Map<string, DuplicateItem[]>();
  for (const item of items) {
    const key = keyOf(item);
    if (key) byKey.set(key, [...(byKey.get(key) ?? []), item]);
  }
  return [...byKey].filter(([, group]) => group.length > 1);
}

/** The items of ONE store that share a name or a barcode, each set listed once. */
export function groupDuplicates(items: DuplicateItem[]): DuplicateGroup[] {
  const sorted = [...items].sort((a, b) => b.salesCount - a.salesCount || a.createdAt.getTime() - b.createdAt.getTime());
  const groups: DuplicateGroup[] = shared(sorted, (i) => nameKey(i.name)).map(([value, group]) => ({ reason: 'NAME', value, items: group }));
  for (const [value, group] of shared(sorted, (i) => cleanBarcode(i.barcode).toLowerCase())) {
    const listed = groups.some((g) => group.every((i) => g.items.includes(i)));
    if (!listed) groups.push({ reason: 'BARCODE', value, items: group });
  }
  return groups.sort((a, b) => a.value.localeCompare(b.value));
}
