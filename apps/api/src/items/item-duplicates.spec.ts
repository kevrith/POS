import { groupDuplicates, type DuplicateItem } from './item-duplicates';

function item(id: string, name: string, barcode: string | null = null, salesCount = 0): DuplicateItem {
  return { id, name, barcode, salesCount, retailPriceCents: 100, costPriceCents: null, taxClass: 'B', category: null, stock: 0, createdAt: new Date(2026, 0, 1) };
}

describe('groupDuplicates', () => {
  it('groups names that differ in capitals or spacing, most sold first', () => {
    const g = groupDuplicates([item('a', 'Milk 500ml', null, 3), item('b', 'MILK  500ml ', null, 41), item('c', 'Bread')]);
    expect(g).toHaveLength(1);
    expect(g[0].reason).toBe('NAME');
    expect(g[0].value).toBe('milk 500ml');
    expect(g[0].items.map((i) => i.id)).toEqual(['b', 'a']);
  });

  it('groups the same barcode under different names, ignoring capitals', () => {
    const g = groupDuplicates([item('a', 'Soda', 'ab1'), item('b', 'Cola', ' AB1 ')]);
    expect(g).toEqual([expect.objectContaining({ reason: 'BARCODE', value: 'ab1' })]);
  });

  it('lists a pair once when both name and barcode match', () => {
    expect(groupDuplicates([item('a', 'Soda', '1'), item('b', 'soda', '1')])).toHaveLength(1);
  });

  it('ignores blank barcodes', () => {
    expect(groupDuplicates([item('a', 'Soda', ''), item('b', 'Cola', null), item('c', 'Tea', '  ')])).toEqual([]);
  });
});
