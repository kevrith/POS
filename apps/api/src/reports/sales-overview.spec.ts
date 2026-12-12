import { ReportsService } from './reports.service';

/**
 * The Dashboard polls the sales figures every minute. salesReport loads every sale in the range with all its line
 * items and payments, which is what filled the database's disk-I/O budget; salesOverview is the same totals from
 * narrow rows only.
 */

type Row = {
  id: string; receiptNumber: string; totalCents: number; createdAt: Date; cashierId: string; status: string;
  vatCents: number; subtotalCents: number; discountCents: number; taxClassified: boolean; totCents: number;
  items?: unknown[]; payments?: unknown[];
};

const sale = (n: number, over: Partial<Row> = {}): Row => ({
  id: `sale-${n}`, receiptNumber: `R-${n}`, totalCents: 11_600, createdAt: new Date(Date.UTC(2026, 11, 1, n % 24)),
  cashierId: 'c1', status: 'PAID', vatCents: 1_856, subtotalCents: 11_600, discountCents: 0, taxClassified: false, totCents: 0,
  ...over,
});

function service(rows: Row[]) {
  const findMany = jest.fn().mockResolvedValue(rows);
  const count = jest.fn().mockResolvedValue(rows.length);
  const aggregate = jest.fn().mockResolvedValue({ _sum: { totalCents: rows.reduce((s, r) => s + r.totalCents, 0) } });
  const prisma = { sale: { findMany, count, aggregate } };
  return { svc: new ReportsService(prisma as never, {} as never), findMany };
}

describe('ReportsService.salesOverview', () => {
  const start = new Date('2026-12-01T00:00:00Z');
  const end = new Date('2026-12-31T23:59:59Z');

  it('never loads line items or payments', async () => {
    const { svc, findMany } = service([sale(1)]);
    await svc.salesOverview('b1', 'st1', start, end);
    expect(findMany).toHaveBeenCalledTimes(1);
    const args = findMany.mock.calls[0][0];
    expect(args.include).toBeUndefined();
    expect(args.select).toBeDefined();
    expect(args.select.items).toBeUndefined();
    expect(args.select.payments).toBeUndefined();
  });

  it('asks only for paid sales of this business, store and period', async () => {
    const { svc, findMany } = service([]);
    await svc.salesOverview('b1', 'st1', start, end);
    expect(findMany.mock.calls[0][0].where).toEqual({
      businessId: 'b1', storeId: 'st1', status: { in: ['PAID', 'AMENDED'] }, createdAt: { gte: start, lte: end },
    });
  });

  it('gives the same totals as the full sales report on the same sales', async () => {
    const rows = [
      sale(1),
      sale(2, { totalCents: 31_600, subtotalCents: 31_600, vatCents: 2_757, taxClassified: true }), // taxed line by line
      sale(3, { totalCents: 5_000, subtotalCents: 5_000, vatCents: 0 }),                              // carried no VAT
      sale(4, { totalCents: 10_000, subtotalCents: 11_000, discountCents: 1_000, totCents: 300 }),
    ];
    const { svc } = service(rows);
    const full = await svc.salesReport('b1', 'st1', start, end);
    const light = await svc.salesOverview('b1', 'st1', start, end);
    expect(light.summary).toEqual(full.summary);
  });

  it('returns only the newest N sales when asked, and still totals every sale', async () => {
    const rows = Array.from({ length: 12 }, (_, i) => sale(i + 1, { createdAt: new Date(Date.UTC(2026, 11, 1 + i)) }))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()); // the database hands them back newest first
    const { svc } = service(rows);
    const out = await svc.salesOverview('b1', 'st1', start, end, 8);
    expect(out.sales).toHaveLength(8);
    expect(out.sales[0].id).toBe('sale-12');
    expect(out.summary.totalSales).toBe(12);
    expect(out.summary.totalRevenueCents).toBe(12 * 11_600);
  });

  it('returns no sales at all for recent=0 but keeps the totals', async () => {
    const { svc } = service([sale(1), sale(2)]);
    const out = await svc.salesOverview('b1', undefined, start, end, 0);
    expect(out.sales).toEqual([]);
    expect(out.summary.totalSales).toBe(2);
  });

  it('hands back only the fields a screen shows, not the tax working columns', async () => {
    const { svc } = service([sale(1)]);
    const out = await svc.salesOverview('b1', 'st1', start, end);
    expect(Object.keys(out.sales[0]).sort()).toEqual(['cashierId', 'createdAt', 'id', 'receiptNumber', 'status', 'totalCents']);
  });
});
