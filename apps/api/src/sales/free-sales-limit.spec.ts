import { ForbiddenException } from '@nestjs/common';
import { SalesService } from './sales.service';
import { FREE_MONTHLY_SALES_LIMIT, SaleType } from '@pos/shared';
import { nairobiMonthRange } from '../common/dates';

/**
 * The Free plan allows FREE_MONTHLY_SALES_LIMIT sales a calendar month (Nairobi). The sale that reaches the limit still
 * goes through; the next one is refused. A paid plan is never counted.
 */

function makeStore(tier: string) {
  return {
    id: 'store-001', businessId: 'biz-001', storeCode: 'NRB01', receiptSequence: 0,
    business: { id: 'biz-001', taxType: 'VAT', serviceChargeRate: 0, negativePolicyDefault: 'ALLOW', subscriptionTier: tier },
  };
}

function setup(tier: string, salesThisMonth: number) {
  const store = makeStore(tier);
  const prisma: any = {
    store: { findUnique: jest.fn().mockResolvedValue(store), update: jest.fn().mockResolvedValue({ ...store, receiptSequence: 1 }) },
    item: { findMany: jest.fn().mockResolvedValue([{ id: 'item-001', name: 'Tea', retailPriceCents: 5000, wholesalePriceCents: 5000, vipPriceCents: 5000, trackStock: false }]) },
    auditLog: { findMany: jest.fn().mockResolvedValue([]) },
    sale: {
      create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'sale-001', receiptNumber: 'R-1', totalCents: data.totalCents, items: [], payments: [] })),
      findMany: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn().mockResolvedValue(null), update: jest.fn(),
      count: jest.fn().mockResolvedValue(salesThisMonth),
    },
    inventoryMovement: { create: jest.fn().mockResolvedValue({}) },
    order: { update: jest.fn() }, table: { update: jest.fn() },
    customer: { update: jest.fn(), findFirst: jest.fn() },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(async (fn: any) => fn(prisma));
  const noop = jest.fn().mockResolvedValue(undefined);
  const svc = new (SalesService as any)(
    prisma,
    { getStockLevel: jest.fn().mockResolvedValue(100) },
    { log: noop, createEntry: noop },
    {},
    { dispatch: noop },
    { submitSale: noop },
    { createNotification: noop },
    { sendToBusinessRoles: noop, sendToUser: noop },
    { emitToStore: jest.fn(), emitSaleCreated: jest.fn() },
    { earnPoints: jest.fn().mockResolvedValue({ points: 0, balance: 0 }) },
  ) as SalesService;
  return { svc, prisma };
}

const DTO = {
  storeId: 'store-001', cashierId: 'user-001', type: SaleType.NORMAL, priceLevel: 'RETAIL' as const,
  items: [{ itemId: 'item-001', quantity: 1 }], payments: [{ method: 'CASH', amountCents: 5000 }],
};

describe('Free plan monthly sales limit', () => {
  it('is 100 sales a month', () => {
    expect(FREE_MONTHLY_SALES_LIMIT).toBe(100);
  });

  it('lets the sale that reaches the limit go through and reports it', async () => {
    const { svc, prisma } = setup('FREE', FREE_MONTHLY_SALES_LIMIT - 1);
    const out: any = await (svc as any).createSale('biz-001', DTO);
    expect(prisma.sale.create).toHaveBeenCalledTimes(1);
    expect(out.monthlyTxCount).toBe(FREE_MONTHLY_SALES_LIMIT);
    expect(out.freeTxLimit).toBe(FREE_MONTHLY_SALES_LIMIT);
  });

  it('refuses the next sale, with a code the tills can act on, and records nothing', async () => {
    const { svc, prisma } = setup('FREE', FREE_MONTHLY_SALES_LIMIT);
    const err: any = await (svc as any).createSale('biz-001', DTO).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err.getResponse()).toMatchObject({ code: 'FREE_LIMIT_REACHED', limit: FREE_MONTHLY_SALES_LIMIT });
    expect(String(err.getResponse().message)).toMatch(/Starter/);
    expect(prisma.sale.create).not.toHaveBeenCalled();
    expect(prisma.store.update).not.toHaveBeenCalled(); // no receipt number was used up
  });

  it('does not refuse a sale the server already recorded (a till re-sending it after a lost reply)', async () => {
    const { svc, prisma } = setup('FREE', FREE_MONTHLY_SALES_LIMIT);
    prisma.sale.findFirst.mockResolvedValue({ id: 'sale-9', offlineId: 'offline-0001', customerId: null, type: SaleType.NORMAL, items: [], payments: [] });
    const out: any = await (svc as any).createSale('biz-001', { ...DTO, offlineId: 'offline-0001' });
    expect(out.replayed).toBe(true);
    expect(prisma.sale.create).not.toHaveBeenCalled();
  });

  it('never counts or limits a paid plan', async () => {
    const { svc, prisma } = setup('STARTER', 100_000);
    const out: any = await (svc as any).createSale('biz-001', DTO);
    expect(prisma.sale.count).not.toHaveBeenCalled();
    expect(prisma.sale.create).toHaveBeenCalledTimes(1);
    expect(out.monthlyTxCount).toBeNull();
    expect(out.freeTxLimit).toBeNull();
  });

  describe('the month it counts', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('runs from midnight Nairobi on the 1st, not midnight UTC', async () => {
      jest.setSystemTime(new Date('2026-12-31T22:00:00Z')); // 01:00 on 1 January in Nairobi
      const { svc, prisma } = setup('FREE', 0);
      await (svc as any).createSale('biz-001', DTO);
      const where = prisma.sale.count.mock.calls[0][0].where;
      expect(where.createdAt.gte).toEqual(new Date('2026-12-31T21:00:00.000Z'));
      expect(where.createdAt.lt).toEqual(new Date('2027-01-31T21:00:00.000Z'));
      expect(where.status).toEqual({ not: 'VOIDED' });
    });

    it('nairobiMonthRange covers the whole Nairobi month', () => {
      const r = nairobiMonthRange(new Date('2026-12-15T12:00:00Z'));
      expect(r.start).toEqual(new Date('2026-11-30T21:00:00.000Z'));
      expect(r.end).toEqual(new Date('2026-12-31T21:00:00.000Z'));
    });
  });
});
