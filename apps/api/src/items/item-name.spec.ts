import { BadRequestException } from '@nestjs/common';
import { ItemsService } from './items.service';

const STOCK = [{ id: 'item-1', name: 'Milk 500ml' }, { id: 'item-2', name: 'Bread' }];

function make(current: { id: string; name: string; storeId?: string } = STOCK[1]) {
  const prisma: any = {
    item: {
      findMany: jest.fn().mockImplementation(async ({ where }: any) => STOCK.filter((i) => i.id !== where.id?.not)),
      findFirst: jest.fn().mockImplementation(async ({ where }: any) => (where.id === current.id ? { storeId: 'store-1', ...current } : null)),
      create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'new', ...data })),
      update: jest.fn().mockImplementation(async ({ data }: any) => ({ ...current, ...data })),
    },
    category: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
    inventoryMovement: { create: jest.fn() },
  };
  return { svc: new ItemsService(prisma, { createMovement: jest.fn() } as any), prisma };
}

const NEW: any = { businessId: 'biz-1', storeId: 'store-1', type: 'PRODUCT', retailPriceCents: 6500, trackStock: true };

describe('one item per name in a store, whatever the capitals or spacing', () => {
  it.each(['Milk 500ml', 'milk 500ml', 'MILK 500ML', '  Milk   500ml '])('refuses to create %p beside "Milk 500ml"', async (name) => {
    const { svc, prisma } = make();
    await expect(svc.create({ ...NEW, name })).rejects.toThrow('An item named "Milk 500ml" already exists');
    expect(prisma.item.create).not.toHaveBeenCalled();
  });

  it('looks only at live items of the same store', async () => {
    const { svc, prisma } = make();
    await svc.create({ ...NEW, name: 'Sugar' });
    expect(prisma.item.findMany.mock.calls[0][0].where).toEqual({ businessId: 'biz-1', storeId: 'store-1', deletedAt: null });
  });

  it('saves a new name without stray spaces', async () => {
    const { svc, prisma } = make();
    await svc.create({ ...NEW, name: '  Sugar   1kg ' });
    expect(prisma.item.create.mock.calls[0][0].data.name).toBe('Sugar 1kg');
  });

  it('refuses a blank name', async () => {
    const { svc } = make();
    await expect(svc.create({ ...NEW, name: '   ' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses renaming an item onto another one', async () => {
    const { svc, prisma } = make();
    await expect(svc.update('item-2', 'biz-1', { name: 'MILK 500ML' } as any)).rejects.toThrow(/already exists/);
    expect(prisma.item.update).not.toHaveBeenCalled();
  });

  it('allows an item to change the capitals of its own name', async () => {
    const { svc, prisma } = make();
    await svc.update('item-2', 'biz-1', { name: 'BREAD' } as any);
    expect(prisma.item.update.mock.calls[0][0].data.name).toBe('BREAD');
  });

  it('still lets an older duplicate be edited while its name is unchanged', async () => {
    const { svc, prisma } = make({ id: 'item-9', name: 'bread' });
    await svc.update('item-9', 'biz-1', { name: 'bread', retailPriceCents: 7000 } as any);
    expect(prisma.item.update).toHaveBeenCalled();
  });

  it('fails the duplicate rows of a CSV import, including repeats within the file', async () => {
    const { svc, prisma } = make();
    const res = await svc.importFromCsv('biz-1', 'store-1', [
      { name: 'bread', retailPrice: 50 },
      { name: 'Sugar', retailPrice: 130 },
      { name: 'SUGAR ', retailPrice: 130 },
    ]);
    expect(res.imported).toBe(1);
    expect(res.results.map((r) => r.success)).toEqual([false, true, false]);
    expect(prisma.item.create).toHaveBeenCalledTimes(1);
  });
});
