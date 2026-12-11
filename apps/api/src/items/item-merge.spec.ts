import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { InventoryService } from '../inventory/inventory.service';
import { ItemMergeService } from './item-merge.service';
import { ITEM_REFS } from './item-refs';

// ── A small in-memory database ─────────────────────────────────────────────
// It enforces the one-connection rule of the live database: while a transaction is open, only its client may be used.

type Row = Record<string, any>;
type Tables = Record<string, Row[]>;

function match(row: Row, where: Row | undefined): boolean {
  return Object.entries(where ?? {}).every(([key, want]) => {
    if (want === undefined) return true;
    if (key === 'OR') return (want as Row[]).some((w) => match(row, w));
    if (want !== null && typeof want === 'object' && !(want instanceof Date)) {
      if ('in' in want) return (want as any).in.includes(row[key]);
      if ('not' in want) return (row[key] ?? null) !== (want as any).not;
      if ('contains' in want) return String(row[key] ?? '').includes((want as any).contains);
      return match(row[key] ?? {}, want as Row);
    }
    return (row[key] ?? null) === want;
  });
}

// Prisma hands dates back as Date objects, so the copy does too.
const copy = (json: string): Tables => JSON.parse(json, (key, v) => (key === 'createdAt' && typeof v === 'string' ? new Date(v) : v));

function fakeDb(seed: Tables) {
  const tables: Tables = copy(JSON.stringify(seed));
  let inTransaction = false;
  let ids = 0;

  const model = (name: string) => {
    const rows = () => (tables[name] ??= []);
    const found = (where?: Row) => rows().filter((r) => match(r, where));
    return {
      findMany: async ({ where }: any = {}) => found(where).map((r) => ({ ...r })),
      findFirst: async ({ where }: any = {}) => { const r = found(where)[0]; return r ? { ...r } : null; },
      count: async ({ where }: any = {}) => found(where).length,
      create: async ({ data }: any) => { const row = { id: `new-${++ids}`, ...data }; rows().push(row); return row; },
      update: async ({ where, data }: any) => { const row = found(where)[0]; Object.assign(row, data); return { ...row }; },
      updateMany: async ({ where, data }: any) => { const hit = found(where); hit.forEach((r) => Object.assign(r, data)); return { count: hit.length }; },
      deleteMany: async ({ where }: any) => { const hit = found(where); tables[name] = rows().filter((r) => !hit.includes(r)); return { count: hit.length }; },
      groupBy: async ({ by, where }: any) => {
        const groups = new Map<string, Row>();
        for (const r of found(where)) {
          const key = by.map((k: string) => r[k]).join('|');
          const g = groups.get(key) ?? { ...Object.fromEntries(by.map((k: string) => [k, r[k]])), _sum: { quantity: 0 }, _count: { _all: 0 } };
          g._sum.quantity += r.quantity ?? 0;
          g._count._all += 1;
          groups.set(key, g);
        }
        return [...groups.values()];
      },
    };
  };

  const client = (isTx: boolean): any => new Proxy({}, {
    get: (_t, name: string) => {
      if (name === '$transaction') {
        return async (fn: any) => {
          const before = JSON.stringify(tables);
          inTransaction = true;
          try { return await fn(client(true)); } catch (e) {
            for (const k of Object.keys(tables)) delete tables[k];
            Object.assign(tables, copy(before));
            throw e;
          } finally { inTransaction = false; }
        };
      }
      if (inTransaction && !isTx) throw new Error(`used ${name} outside the open transaction`);
      return model(name);
    },
  });

  return { tables, prisma: client(false) };
}

// ── The data ───────────────────────────────────────────────────────────────

const item = (id: string, extra: Row = {}): Row => ({
  id, businessId: 'biz', storeId: 'store', name: 'Milk', barcode: null, category: null, itemCategory: null,
  retailPriceCents: 100, costPriceCents: null, taxClass: 'B', trackStock: true, isFractional: false, isWeighed: false,
  unitLabel: null, weightUnit: null, requiresPrescription: false, scheduleClass: null, deletedAt: null, isActive: true,
  createdAt: '2026-01-01', ...extra,
});
const move = (itemId: string, quantity: number, storeId = 'store'): Row => ({ id: `m-${itemId}-${storeId}-${quantity}`, businessId: 'biz', itemId, storeId, quantity });

const base = (keep: Row = {}, remove: Row = {}, more: Tables = {}): Tables => ({
  item: [item('keep', keep), item('gone', { name: 'MILK', ...remove })],
  store: [{ id: 'store', businessId: 'biz', name: 'Main' }, { id: 'branch', businessId: 'biz', name: 'Branch' }],
  inventoryMovement: [move('keep', 12), move('gone', 12)],
  ...more,
});

function make(seed: Tables = base()) {
  const db = fakeDb(seed);
  const svc = new ItemMergeService(db.prisma, new InventoryService(db.prisma), new AuditService(db.prisma));
  return { ...db, svc };
}

const blockersFor = async (seed: Tables) => (await make(seed).svc.preview('biz', 'keep', 'gone')).blockers.join(' | ');

describe('when a merge is refused', () => {
  it('has no blockers for two plain copies', async () => {
    expect(await blockersFor(base())).toBe('');
  });

  it('an item still on an unfinished stocktake', async () => {
    const seed = base({}, {}, { stocktakeCount: [{ id: 'c', itemId: 'gone', session: { status: 'IN_PROGRESS', name: 'Friday' } }] });
    expect(await blockersFor(seed)).toMatch(/stocktake "Friday"/);
  });

  it('but not one on a finished stocktake', async () => {
    const seed = base({}, {}, { stocktakeCount: [{ id: 'c', itemId: 'gone', session: { status: 'FINALIZED', name: 'Old' } }] });
    expect(await blockersFor(seed)).toBe('');
  });

  it('one tracks stock and the other does not', async () => {
    expect(await blockersFor(base({}, { trackStock: false }))).toMatch(/tracks stock/i);
  });

  it.each([
    [{}, { isFractional: true }],
    [{}, { isWeighed: true }],
    [{ isFractional: true, unitLabel: 'kg' }, { isFractional: true, unitLabel: 'litre' }],
  ])('different units: %p and %p', async (keep, remove) => {
    expect(await blockersFor(base(keep, remove))).toMatch(/unit/i);
  });

  it.each([
    [{}, { requiresPrescription: true }],
    [{}, { scheduleClass: 'II' }],
    [{ requiresPrescription: true }, { scheduleClass: 'IV' }],
  ])('would drop a medicine rule: keeping %p, removing %p', async (keep, remove) => {
    expect(await blockersFor(base(keep, remove))).toMatch(/prescription|controlled/i);
  });

  it('allows removing the less strict copy', async () => {
    expect(await blockersFor(base({ scheduleClass: 'II' }, { requiresPrescription: true }))).toBe('');
  });

  it('removing a copy that keeps lots into one that does not, which would never use them up', async () => {
    expect(await blockersFor(base({ trackBatches: false }, { trackBatches: true }))).toMatch(/keep the one with lots/i);
  });

  it('allows removing the copy without lots', async () => {
    expect(await blockersFor(base({ trackBatches: true }, { trackBatches: false }))).toBe('');
  });

  it('one is an ingredient of the other', async () => {
    const seed = base({}, {}, { recipeIngredient: [{ id: 'r', recipeItemId: 'keep', ingredientItemId: 'gone', quantityGrams: 1 }] });
    expect(await blockersFor(seed)).toMatch(/recipe or bundle/i);
  });

  it('refuses an item merged with itself', async () => {
    await expect(make().svc.preview('biz', 'keep', 'keep')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('does not see another business\'s item, or a deleted one', async () => {
    await expect(make(base({}, { businessId: 'other' })).svc.preview('biz', 'keep', 'gone')).rejects.toBeInstanceOf(NotFoundException);
    await expect(make(base({}, { deletedAt: '2026-01-02' })).svc.preview('biz', 'keep', 'gone')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses items of two different stores', async () => {
    await expect(make(base({}, { storeId: 'branch' })).svc.preview('biz', 'keep', 'gone')).rejects.toThrow(/same store/);
  });
});

describe('the preview', () => {
  it('shows what differs, what will move and the stock in each store', async () => {
    const seed = base({ barcode: '1' }, { barcode: '2', retailPriceCents: 150 }, {
      inventoryMovement: [move('keep', 12), move('gone', 5), move('gone', 3, 'branch')],
      saleItem: [{ id: 's', itemId: 'gone' }],
      batch: [{ id: 'b', itemId: 'gone' }],
      bundleComponent: [{ id: 'bc', bundleItemId: 'hamper', componentItemId: 'gone', quantity: 1 }],
    });
    const p = await make(seed).svc.preview('biz', 'keep', 'gone');
    expect(p.differences).toEqual([
      { field: 'retailPriceCents', keep: 100, remove: 150 },
      { field: 'barcode', keep: '1', remove: '2' },
    ]);
    expect(p.moves).toEqual({ sales: 1, movements: 2, lots: 1, recipeAndBundleLinks: 1 });
    expect(p.stock).toEqual([
      { storeId: 'store', storeName: 'Main', keep: 12, remove: 5, total: 17 },
      { storeId: 'branch', storeName: 'Branch', keep: 0, remove: 3, total: 3 },
    ]);
  });

  it('says whether stock may be a fraction', async () => {
    expect((await make().svc.preview('biz', 'keep', 'gone')).byPart).toBe(false);
    expect((await make(base({ isWeighed: true }, { isWeighed: true })).svc.preview('biz', 'keep', 'gone')).byPart).toBe(true);
  });

  it('asks for no shelf figure when neither item tracks stock', async () => {
    const p = await make(base({ trackStock: false }, { trackStock: false }, { inventoryMovement: [] })).svc.preview('biz', 'keep', 'gone');
    expect(p.stock).toEqual([]);
  });
});

// ── The merge ──────────────────────────────────────────────────────────────

const live = (t: Tables) => t.item.filter((i) => !i.deletedAt).map((i) => i.id);
const stockOf = (t: Tables, id: string, storeId = 'store') =>
  t.inventoryMovement.filter((m) => m.itemId === id && m.storeId === storeId).reduce((s, m) => s + m.quantity, 0);
const merge = (svc: ItemMergeService, extra: Row = {}) => svc.merge('biz', 'user-1', { keepId: 'keep', removeId: 'gone', ...extra });

describe('merging', () => {
  it('moves every kind of record to the kept item', async () => {
    const seed = base();
    for (const ref of ITEM_REFS.filter((r) => r.how === 'move')) {
      const name = ref.model[0].toLowerCase() + ref.model.slice(1);
      // A stocktake count always has a session; only counts on finished ones may be merged.
      const session = name === 'stocktakeCount' ? { session: { status: 'FINALIZED', name: 'Old' } } : {};
      (seed[name] ??= []).push({ id: `${name}-${ref.field}`, businessId: 'biz', storeId: 'store', quantity: 0, [ref.field]: 'gone', ...session });
    }
    const { svc, tables } = make(seed);
    await merge(svc);
    for (const ref of ITEM_REFS.filter((r) => r.how === 'move')) {
      const name = ref.model[0].toLowerCase() + ref.model.slice(1);
      expect([name, ref.field, tables[name].filter((r) => r[ref.field] === 'gone')]).toEqual([name, ref.field, []]);
    }
    expect(live(tables)).toEqual(['keep']);
    expect(tables.item.find((i) => i.id === 'gone')).toEqual(expect.objectContaining({ isActive: false }));
  });

  it('keeps one pack size and one insurer price where both copies had one', async () => {
    const { svc, tables } = make(base({}, {}, {
      itemUOM: [
        { id: 'u1', itemId: 'keep', unitName: 'Piece', isBaseUnit: true },
        { id: 'u2', itemId: 'gone', unitName: 'Piece', isBaseUnit: true },
        { id: 'u3', itemId: 'gone', unitName: 'Crate', isBaseUnit: true },
      ],
      insurerTariff: [
        { id: 't1', providerId: 'sha', itemId: 'keep', priceCents: 1 },
        { id: 't2', providerId: 'sha', itemId: 'gone', priceCents: 2 },
        { id: 't3', providerId: 'aar', itemId: 'gone', priceCents: 3 },
      ],
    }));
    await merge(svc);
    expect(tables.itemUOM.map((u) => [u.id, u.itemId, u.isBaseUnit])).toEqual([['u1', 'keep', true], ['u3', 'keep', false]]);
    expect(tables.insurerTariff.map((t) => [t.id, t.itemId])).toEqual([['t1', 'keep'], ['t3', 'keep']]);
  });

  it('adds the quantities where a recipe or bundle listed both copies', async () => {
    const { svc, tables } = make(base({}, {}, {
      recipeIngredient: [
        { id: 'r1', recipeItemId: 'latte', ingredientItemId: 'keep', quantityGrams: 100 },
        { id: 'r2', recipeItemId: 'latte', ingredientItemId: 'gone', quantityGrams: 50 },
        { id: 'r3', recipeItemId: 'chai', ingredientItemId: 'gone', quantityGrams: 80 },
      ],
      bundleComponent: [
        { id: 'b1', bundleItemId: 'hamper', componentItemId: 'keep', quantity: 2 },
        { id: 'b2', bundleItemId: 'hamper', componentItemId: 'gone', quantity: 3 },
      ],
    }));
    await merge(svc);
    expect(tables.recipeIngredient.map((r) => [r.id, r.ingredientItemId, r.quantityGrams])).toEqual([['r1', 'keep', 150], ['r3', 'keep', 80]]);
    expect(tables.bundleComponent.map((b) => [b.id, b.componentItemId, b.quantity])).toEqual([['b1', 'keep', 5]]);
  });

  it('keeps the kept item\'s own recipe, and takes the other\'s only when it had none', async () => {
    const both = make(base({}, {}, { recipeIngredient: [
      { id: 'k', recipeItemId: 'keep', ingredientItemId: 'tea', quantityGrams: 1 },
      { id: 'g', recipeItemId: 'gone', ingredientItemId: 'sugar', quantityGrams: 2 },
    ] }));
    await merge(both.svc);
    expect(both.tables.recipeIngredient.map((r) => r.id)).toEqual(['k']);

    const only = make(base({}, {}, { bundleComponent: [{ id: 'g', bundleItemId: 'gone', componentItemId: 'tea', quantity: 1 }] }));
    await merge(only.svc);
    expect(only.tables.bundleComponent.map((b) => b.bundleItemId)).toEqual(['keep']);
  });

  describe('stock on the shelf', () => {
    it('is the sum when nothing else is said', async () => {
      const { svc, tables } = make();
      await merge(svc);
      expect(stockOf(tables, 'keep')).toBe(24);
      expect(tables.inventoryMovement).toHaveLength(2);
    });

    it('is the figure entered, with one adjustment saying why', async () => {
      const { svc, tables } = make();
      await merge(svc, { shelf: [{ storeId: 'store', quantity: 12 }] });
      expect(stockOf(tables, 'keep')).toBe(12);
      expect(tables.inventoryMovement.filter((m) => m.type === 'ADJUSTMENT')).toEqual([
        expect.objectContaining({ itemId: 'keep', storeId: 'store', quantity: -12, source: 'Duplicate merge' }),
      ]);
    });

    it('is still the figure entered after a sale that happened since the preview', async () => {
      const { svc, tables } = make();
      await svc.preview('biz', 'keep', 'gone');
      tables.inventoryMovement.push(move('gone', -2));
      await merge(svc, { shelf: [{ storeId: 'store', quantity: 12 }] });
      expect(stockOf(tables, 'keep')).toBe(12);
    });

    it.each([-1, Number.NaN, 1.5, Infinity, '12'])('refuses %p and changes nothing', async (quantity) => {
      const { svc, tables } = make();
      await expect(merge(svc, { shelf: [{ storeId: 'store', quantity }] })).rejects.toBeInstanceOf(BadRequestException);
      expect(live(tables)).toEqual(['keep', 'gone']);
    });

    it('allows a fraction for goods sold by part', async () => {
      const { svc, tables } = make(base({ isWeighed: true }, { isWeighed: true }));
      await merge(svc, { shelf: [{ storeId: 'store', quantity: 1.5 }] });
      expect(stockOf(tables, 'keep')).toBe(1.5);
    });

    it('refuses a store neither item is in, or the same store twice', async () => {
      await expect(merge(make().svc, { shelf: [{ storeId: 'branch', quantity: 1 }] })).rejects.toBeInstanceOf(BadRequestException);
      await expect(merge(make().svc, { shelf: [{ storeId: 'store', quantity: 1 }, { storeId: 'store', quantity: 2 }] })).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('barcode', () => {
    const copies = () => make(base({ barcode: '111' }, { barcode: '222' }));
    const barcodeOfKept = (t: Tables) => t.item.find((i) => i.id === 'keep')!.barcode;

    it('stays the kept item\'s unless the other is chosen', async () => {
      const a = copies();
      await merge(a.svc);
      expect(barcodeOfKept(a.tables)).toBe('111');
      const b = copies();
      await merge(b.svc, { barcode: '222' });
      expect(barcodeOfKept(b.tables)).toBe('222');
    });

    it('is taken from the other copy when the kept one has none', async () => {
      const { svc, tables } = make(base({}, { barcode: '222' }));
      await merge(svc);
      expect(barcodeOfKept(tables)).toBe('222');
    });

    it.each(['999', null])('refuses %p, which neither copy has', async (barcode) => {
      await expect(merge(copies().svc, { barcode })).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  it('re-points prescriptions that can still be dispensed, and leaves finished ones', async () => {
    const lines = JSON.stringify([{ itemId: 'gone', name: 'Milk', quantity: 1 }, { itemId: 'other', quantity: 2 }]);
    const rx = (id: string, status: string, refillsUsed = 0, refillsAllowed = 0) => ({ id, businessId: 'biz', status, refillsUsed, refillsAllowed, items: lines });
    const { svc, tables } = make(base({}, {}, { prescription: [
      rx('pending', 'PENDING'), rx('refillable', 'DISPENSED', 1, 1), rx('used-up', 'DISPENSED', 2, 1), rx('cancelled', 'CANCELLED'),
    ] }));
    await merge(svc);
    const first = Object.fromEntries(tables.prescription.map((p) => [p.id, JSON.parse(p.items)[0].itemId]));
    expect(first).toEqual({ pending: 'keep', refillable: 'keep', 'used-up': 'gone', cancelled: 'gone' });
    expect(JSON.parse(tables.prescription[0].items)[1]).toEqual({ itemId: 'other', quantity: 2 });
  });

  it('re-points this business\'s promotions, without listing the kept item twice', async () => {
    const promo = (id: string, ids: string[], businessId = 'biz') => ({ id, businessId, applicableItems: JSON.stringify(ids) });
    const { svc, tables } = make(base({}, {}, { promotion: [
      promo('only-removed', ['gone', 'other']), promo('both', ['keep', 'gone']), promo('neither', ['other']), promo('theirs', ['gone'], 'other-biz'),
    ] }));
    await merge(svc);
    expect(Object.fromEntries(tables.promotion.map((p) => [p.id, JSON.parse(p.applicableItems)]))).toEqual({
      'only-removed': ['keep', 'other'], both: ['keep'], neither: ['other'], theirs: ['gone'],
    });
  });

  it('records who merged what, so a till that has not refreshed can be redirected', async () => {
    const { svc, tables } = make();
    await merge(svc);
    expect(tables.auditLog).toHaveLength(1);
    const entry = tables.auditLog[0];
    expect(entry).toEqual(expect.objectContaining({ actor: 'user-1', action: 'ITEM_MERGE', entity: 'Item', entityId: 'gone', businessId: 'biz' }));
    expect(JSON.parse(entry.after).mergedInto).toBe('keep');
    expect(JSON.parse(entry.before).remove).toEqual(expect.objectContaining({ id: 'gone', name: 'MILK', deletedAt: null }));
  });

  it('does nothing at all when the merge is blocked', async () => {
    const seed = base({}, { trackStock: false });
    const { svc, tables } = make(seed);
    await expect(merge(svc)).rejects.toThrow(/tracks stock/);
    expect(live(tables)).toEqual(['keep', 'gone']);
    expect(tables.inventoryMovement).toHaveLength(2);
    expect(tables.auditLog ?? []).toEqual([]);
  });

  it('refuses the same pair a second time and moves nothing', async () => {
    const { svc, tables } = make();
    await merge(svc);
    const after = JSON.stringify(tables);
    await expect(merge(svc, { shelf: [{ storeId: 'store', quantity: 0 }] })).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.merge('biz', 'user-2', { keepId: 'gone', removeId: 'keep' })).rejects.toBeInstanceOf(NotFoundException);
    expect(JSON.stringify(tables)).toBe(after);
  });
});

describe('finding duplicates', () => {
  const shop = (id: string, storeId: string, name = 'Milk') => item(id, { storeId, name });

  it('looks in one store when told which', async () => {
    const { svc } = make({ ...base(), item: [shop('a', 'store'), shop('b', 'store', 'milk'), shop('c', 'branch'), shop('d', 'branch')] });
    const groups = await svc.findDuplicates('biz', 'branch');
    expect(groups.map((g) => g.items.map((i) => i.id).sort())).toEqual([['c', 'd']]);
  });

  it('without a store, searches each one separately and never pairs across stores', async () => {
    const { svc } = make({ ...base(), item: [shop('a', 'store'), shop('b', 'store', 'milk'), shop('c', 'branch')], inventoryMovement: [move('a', 4)] });
    const groups = await svc.findDuplicates('biz');
    expect(groups.map((g) => [g.storeName, g.items.map((i) => [i.id, i.stock])])).toEqual([['Main', [['a', 4], ['b', 0]]]]);
  });
});
