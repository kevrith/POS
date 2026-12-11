import { describe, expect, it } from 'vitest';
import { parseShelf, shelfPayload } from '../duplicates';

describe('parseShelf', () => {
  it('takes whole numbers for goods counted one by one', () => {
    expect(parseShelf('12', false)).toBe(12);
    expect(parseShelf(' 0 ', false)).toBe(0);
    expect(parseShelf('1.5', false)).toBeNull();
  });

  it('takes fractions for goods sold by part', () => {
    expect(parseShelf('1.5', true)).toBe(1.5);
  });

  it.each(['', ' ', '-1', 'abc', '1e999', '0x10'])('refuses %j', (bad) => {
    expect(parseShelf(bad, true)).toBeNull();
  });
});

describe('shelfPayload', () => {
  const stock = [
    { storeId: 's1', storeName: 'Main', keep: 12, remove: 12, total: 24 },
    { storeId: 's2', storeName: 'Branch', keep: 0, remove: 3, total: 3 },
  ];

  it('sends only the figures typed in, so the server keeps the live sum for the rest', () => {
    expect(shelfPayload(stock, { s1: '12' }, false)).toEqual([{ storeId: 's1', quantity: 12 }]);
    expect(shelfPayload(stock, {}, false)).toEqual([]);
  });

  it('sends a typed figure even when it matches the sum, because someone counted it', () => {
    expect(shelfPayload(stock, { s1: '24' }, false)).toEqual([{ storeId: 's1', quantity: 24 }]);
  });

  it('is null while any box is not a valid figure', () => {
    expect(shelfPayload(stock, { s1: '' }, false)).toBeNull();
    expect(shelfPayload(stock, { s2: '-4' }, false)).toBeNull();
  });

  it('is empty when stock is not tracked', () => {
    expect(shelfPayload([], {}, false)).toEqual([]);
  });

  it('shows a negative sum as it is, and asks for a real figure', () => {
    expect(shelfPayload([{ ...stock[0], total: -2 }], {}, false)).toBeNull();
  });
});
