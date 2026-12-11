import { ItemsService } from './items.service';

/** One barcode is held by an item, one by a variant and one by a pack size (UOM). */
function make() {
  const items = [{ id: 'item-1', name: 'Milk', barcode: 'ABC123' }, { id: 'item-2', name: 'Bread', barcode: '555' }];
  const variants = [{ id: 'var-1', name: 'Large', barcode: 'VAR1', item: { name: 'Soda' } }];
  const uoms = [{ id: 'uom-1', unitName: 'Crate', barcode: 'BOX9', item: { name: 'Beer' } }];
  const list = (rows: any[]) => jest.fn().mockImplementation(async ({ where }: any) =>
    rows.filter((r) => r.id !== where.id?.not && (!where.barcode || r.barcode.toLowerCase().includes(where.barcode.contains.toLowerCase()))));
  const prisma: any = {
    item: {
      findMany: list(items),
      findFirst: jest.fn().mockImplementation(async ({ where }: any) => {
        const found = items.find((i) => i.id === where.id);
        return found ? { storeId: 'store-1', ...found } : null;
      }),
      create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'new', ...data })),
      update: jest.fn().mockImplementation(async ({ data }: any) => data),
    },
    itemVariant: { findMany: list(variants), findFirst: jest.fn().mockResolvedValue(variants[0]), create: jest.fn(), update: jest.fn() },
    itemUOM: { findMany: list(uoms), findFirst: jest.fn().mockResolvedValue(uoms[0]), create: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    category: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
    inventoryMovement: { create: jest.fn() },
  };
  return { svc: new ItemsService(prisma, { createMovement: jest.fn() } as any), prisma };
}

const NEW: any = { businessId: 'biz-1', storeId: 'store-1', name: 'Sugar', type: 'PRODUCT', retailPriceCents: 100, trackStock: true };

describe('one barcode per thing that can be scanned', () => {
  it.each([
    ['ABC123', 'item: Milk'],
    ['abc123', 'item: Milk'],
    ['  Abc123 ', 'item: Milk'],
    ['var1', 'variant "Large" of item: Soda'],
    ['box9', 'UOM "Crate" of item: Beer'],
  ])('refuses a new item with barcode %p', async (barcode, holder) => {
    const { svc, prisma } = make();
    await expect(svc.create({ ...NEW, barcode })).rejects.toThrow(holder);
    expect(prisma.item.create).not.toHaveBeenCalled();
  });

  it('accepts a barcode that only contains a used one, and saves it trimmed', async () => {
    const { svc, prisma } = make();
    await svc.create({ ...NEW, barcode: ' ABC1234 ' });
    expect(prisma.item.create.mock.calls[0][0].data.barcode).toBe('ABC1234');
  });

  it('stores no barcode, not an empty one, when the field is blank', async () => {
    const { svc, prisma } = make();
    await svc.create({ ...NEW, barcode: '  ' });
    expect(prisma.item.create.mock.calls[0][0].data.barcode).toBeNull();
  });

  it('refuses changing an item to a used barcode', async () => {
    const { svc, prisma } = make();
    await expect(svc.update('item-2', 'biz-1', { barcode: 'abc123' } as any)).rejects.toThrow(/already used/);
    expect(prisma.item.update).not.toHaveBeenCalled();
  });

  it('lets an item be saved with the barcode it already has', async () => {
    const { svc, prisma } = make();
    await svc.update('item-1', 'biz-1', { barcode: 'ABC123' } as any);
    expect(prisma.item.update).toHaveBeenCalled();
  });

  it('refuses a variant or pack size with a used barcode', async () => {
    const { svc } = make();
    await expect(svc.createVariant('item-2', 'biz-1', { name: 'S', barcode: 'box9' } as any)).rejects.toThrow(/already used/);
    await expect(svc.createUOM('item-2', 'biz-1', { unitName: 'Dozen', unitAbbrev: 'dz', conversionFactor: 12, barcode: 'abc123' })).rejects.toThrow(/already used/);
  });

  it('fails CSV rows whose barcode is already used', async () => {
    const { svc, prisma } = make();
    const res = await svc.importFromCsv('biz-1', 'store-1', [
      { name: 'A', retailPrice: 1, barcode: 'abc123' },
      { name: 'B', retailPrice: 1, barcode: 'VAR1' },
    ]);
    expect(res.imported).toBe(0);
    expect(prisma.item.create).not.toHaveBeenCalled();
  });
});
