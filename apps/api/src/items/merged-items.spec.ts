import { redirectMerged, resolveMergedItemIds } from './merged-items';

function db(merges: Array<[from: string, into: string]>) {
  return {
    auditLog: {
      findMany: jest.fn().mockImplementation(async ({ where }: any) => (where.businessId === 'biz' && where.action === 'ITEM_MERGE' && where.entity === 'Item'
        ? merges.filter(([from]) => where.entityId.in.includes(from)).map(([from, into]) => ({ entityId: from, after: JSON.stringify({ mergedInto: into }) }))
        : [])),
    },
  } as any;
}

describe('ids of items that were merged away', () => {
  it('are left alone when nothing was merged', async () => {
    expect(await resolveMergedItemIds(db([]), 'biz', ['a'])).toEqual(new Map());
  });

  it('point at the item that was kept', async () => {
    expect(await resolveMergedItemIds(db([['a', 'b']]), 'biz', ['a', 'x'])).toEqual(new Map([['a', 'b']]));
  });

  it('follow an item that was merged twice', async () => {
    expect(await resolveMergedItemIds(db([['a', 'b'], ['b', 'c']]), 'biz', ['a'])).toEqual(new Map([['a', 'c']]));
  });

  it('are looked up within the business only, and not at all for an empty cart', async () => {
    expect(await resolveMergedItemIds(db([['a', 'b']]), 'other', ['a'])).toEqual(new Map());
    const quiet = db([]);
    await resolveMergedItemIds(quiet, 'biz', []);
    expect(quiet.auditLog.findMany).not.toHaveBeenCalled();
  });

  it('are replaced on each line of a cart, keeping the rest of the line', async () => {
    const lines = [{ itemId: 'removed', quantity: 2 }, { itemId: 'kept', quantity: 1 }, { name: 'Free text', quantity: 1 } as any];
    expect(await redirectMerged(db([['removed', 'kept']]), 'biz', lines)).toEqual([
      { itemId: 'kept', quantity: 2 }, { itemId: 'kept', quantity: 1 }, { name: 'Free text', quantity: 1 },
    ]);
  });
});
