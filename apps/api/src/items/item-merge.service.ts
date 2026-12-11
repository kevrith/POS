import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { InventoryMovementType } from '@pos/shared';
import { PrismaService } from '../prisma/prisma.service';
import { InventoryService } from '../inventory/inventory.service';
import { AuditService } from '../audit/audit.service';
import { groupDuplicates, type DuplicateGroup, type DuplicateItem } from './item-duplicates';
import { restrictedItems } from '../sales/restricted-sale';
import { roundQty } from '../common/quantity';
import { ITEM_REFS } from './item-refs';
import { cleanBarcode, sameBarcode } from './item-identity';

type Db = Prisma.TransactionClient;

const DIFFERENCE_FIELDS = ['retailPriceCents', 'costPriceCents', 'taxClass', 'category', 'barcode'] as const;

export interface MergePreview {
  keep: DuplicateItem;
  remove: DuplicateItem;
  blockers: string[];
  differences: Array<{ field: (typeof DIFFERENCE_FIELDS)[number]; keep: string | number | null; remove: string | number | null }>;
  moves: { sales: number; movements: number; lots: number; recipeAndBundleLinks: number };
  /** One row per store holding either item's stock. Empty when stock is not tracked. */
  stock: Array<{ storeId: string; storeName: string; keep: number; remove: number; total: number }>;
  /** Weighed or sold by part, so stock may be a fraction. */
  byPart: boolean;
}

export interface MergeRequest {
  keepId: string;
  removeId: string;
  barcode?: string | null;
  /** What is really on the shelf, per store. A store left out keeps the sum of the two. */
  shelf?: Array<{ storeId: string; quantity: number }>;
}

type ItemRow = Omit<DuplicateItem, 'stock' | 'salesCount' | 'category'> & {
  category: string | null;
  itemCategory?: { name: string } | null;
};

/** Finding items that were entered twice, and making each pair one. */
@Injectable()
export class ItemMergeService {
  constructor(
    private prisma: PrismaService,
    private inventory: InventoryService,
    private audit: AuditService,
  ) {}

  /** Without a store (an owner who is not tied to one), every store is searched, each on its own. */
  async findDuplicates(businessId: string, storeId?: string): Promise<DuplicateGroup[]> {
    const rows = await this.prisma.item.findMany({
      where: { businessId, ...(storeId && { storeId }), deletedAt: null },
      include: { itemCategory: { select: { name: true } } },
    });
    const out: DuplicateGroup[] = [];
    for (const store of [...new Set(rows.map((r) => r.storeId))]) {
      const own = rows.filter((r) => r.storeId === store);
      // Group first: stock and sales are only worth counting for the few items that have a twin.
      const ids = [...new Set(groupDuplicates(own.map((r) => this.describe(r, 0, 0))).flatMap((g) => g.items.map((i) => i.id)))];
      if (ids.length === 0) continue;
      const stock = await this.inventory.getStockLevels(ids, store, businessId);
      const sales = await this.salesCounts(ids);
      const found = groupDuplicates(own.filter((r) => ids.includes(r.id)).map((r) => this.describe(r, stock.get(r.id) ?? 0, sales.get(r.id) ?? 0)));
      const name = (await this.prisma.store.findFirst({ where: { id: store, businessId }, select: { name: true } }))?.name;
      out.push(...found.map((g) => ({ ...g, storeName: name })));
    }
    return out;
  }

  async preview(businessId: string, keepId: string, removeId: string): Promise<MergePreview> {
    const db = this.prisma as unknown as Db;
    const { keep, remove } = await this.loadPair(db, businessId, keepId, removeId);
    const stock = await this.stockByStore(db, businessId, keep, remove);
    const total = (pick: 'keep' | 'remove') => roundQty(stock.reduce((sum, s) => sum + s[pick], 0));
    const sales = await this.salesCounts([keep.id, remove.id]);
    const a = this.describe(keep, total('keep'), sales.get(keep.id) ?? 0);
    const b = this.describe(remove, total('remove'), sales.get(remove.id) ?? 0);

    return {
      keep: a,
      remove: b,
      blockers: await this.blockers(db, keep, remove),
      differences: DIFFERENCE_FIELDS.filter((f) => (a[f] ?? null) !== (b[f] ?? null)).map((field) => ({ field, keep: a[field], remove: b[field] })),
      moves: {
        sales: b.salesCount,
        movements: await db.inventoryMovement.count({ where: { itemId: remove.id } }),
        lots: await db.batch.count({ where: { itemId: remove.id } }),
        recipeAndBundleLinks:
          (await db.recipeIngredient.count({ where: { OR: [{ recipeItemId: remove.id }, { ingredientItemId: remove.id }] } })) +
          (await db.bundleComponent.count({ where: { OR: [{ bundleItemId: remove.id }, { componentItemId: remove.id }] } })),
      },
      stock,
      byPart: keep.isFractional || keep.isWeighed,
    };
  }

  /**
   * Folds `removeId` into `keepId`, all or nothing. Only `tx` may be used inside the transaction: the live database
   * allows one connection, so a query on `this.prisma` there would wait for itself until it timed out.
   */
  async merge(businessId: string, actorId: string, req: MergeRequest): Promise<{ keptId: string; moved: Record<string, number> }> {
    const { keepId, removeId } = req;
    if (!keepId || !removeId || keepId === removeId) throw new BadRequestException('Choose two different items');

    return this.prisma.$transaction(async (tx) => {
      // Both rows are written first, which locks them: a second merge of either item waits here and then finds it gone.
      await this.claim(tx, businessId, keepId, {});
      const before = await tx.item.findFirst({ where: { id: removeId, businessId, deletedAt: null } });
      await this.claim(tx, businessId, removeId, { deletedAt: new Date(), isActive: false });

      const keep = await tx.item.findFirst({ where: { id: keepId, businessId } });
      if (!keep || !before) throw this.gone();
      if (keep.storeId !== before.storeId) throw new BadRequestException('Only items of the same store can be merged');
      const blockers = await this.blockers(tx, keep, before);
      if (blockers.length > 0) throw new BadRequestException(blockers.join(' '));

      const barcode = this.chosenBarcode(req.barcode, keep.barcode, before.barcode);
      // Totals are read before anything moves, and inside the transaction, so a sale made since the preview counts.
      const stock = await this.stockByStore(tx, businessId, keep, before);
      const shelf = this.checkShelf(req.shelf ?? [], stock, keep.isFractional || keep.isWeighed);

      const moved: Record<string, number> = {};
      await this.dropClashes(tx, keepId, removeId);
      await this.mergeContents(tx, keepId, removeId);
      for (const ref of ITEM_REFS.filter((r) => r.how === 'move')) {
        const table = (tx as any)[ref.model[0].toLowerCase() + ref.model.slice(1)];
        const { count } = await table.updateMany({ where: { [ref.field]: removeId }, data: { [ref.field]: keepId } });
        if (count > 0) moved[`${ref.model}.${ref.field}`] = count;
      }
      await this.repointPrescriptions(tx, businessId, keepId, removeId);
      await this.repointPromotions(tx, businessId, keepId, removeId);

      for (const { storeId, quantity } of shelf) {
        const difference = roundQty(quantity - stock.find((x) => x.storeId === storeId)!.total);
        if (difference === 0) continue;
        await this.inventory.createMovement(
          { itemId: keepId, storeId, businessId, type: InventoryMovementType.ADJUSTMENT, quantity: difference, source: 'Duplicate merge' },
          tx as any,
        );
      }

      await tx.item.update({ where: { id: keepId }, data: { barcode } });
      await this.audit.createEntry({
        businessId,
        actor: actorId,
        actorType: 'USER',
        action: 'ITEM_MERGE',
        entity: 'Item',
        entityId: removeId,
        before: { keep, remove: before },
        after: { mergedInto: keepId, moved, shelf },
      }, tx);

      return { keptId: keepId, moved };
    }, { timeout: 60_000 });
  }

  private gone() {
    return new NotFoundException('Item not found. It may already have been merged.');
  }

  private async claim(tx: Db, businessId: string, id: string, data: Prisma.ItemUpdateManyMutationInput) {
    const { count } = await tx.item.updateMany({ where: { id, businessId, deletedAt: null }, data: { updatedAt: new Date(), ...data } });
    if (count !== 1) throw this.gone();
  }

  /** The barcode the kept item ends with: one of the two it could have had, never a new one. */
  private chosenBarcode(wanted: string | null | undefined, keep: string | null, remove: string | null): string | null {
    const mine = cleanBarcode(keep);
    const theirs = cleanBarcode(remove);
    if (wanted === undefined) return mine || theirs || null;
    const found = [mine, theirs].find((code) => code && sameBarcode(code, wanted));
    if (found) return found;
    if (wanted === null && !mine && !theirs) return null;
    throw new BadRequestException('Choose the barcode of one of the two items');
  }

  private checkShelf(shelf: Array<{ storeId: string; quantity: number }>, stock: MergePreview['stock'], byPart: boolean) {
    if (!Array.isArray(shelf)) throw new BadRequestException('shelf must be a list');
    const seen = new Set<string>();
    for (const row of shelf) {
      const store = stock.find((x) => x.storeId === row?.storeId);
      if (!store || seen.has(row.storeId)) throw new BadRequestException('Give one stock figure for each store listed');
      seen.add(row.storeId);
      if (!Number.isFinite(row.quantity) || row.quantity < 0 || (!byPart && !Number.isInteger(row.quantity))) {
        throw new BadRequestException(`Stock for ${store.storeName} must be ${byPart ? 'a number' : 'a whole number'}, zero or more`);
      }
    }
    return shelf.map(({ storeId, quantity }) => ({ storeId, quantity }));
  }

  /** Rows with a unique key per item: where both copies have one, the kept item's stays. */
  private async dropClashes(tx: Db, keepId: string, removeId: string) {
    const units = await tx.itemUOM.findMany({ where: { itemId: keepId } });
    await tx.itemUOM.deleteMany({ where: { itemId: removeId, unitName: { in: units.map((u) => u.unitName) } } });
    // An item has one base unit, so a pack size that moves over stops being one if the kept item has its own.
    const hasBase = units.some((u) => u.isBaseUnit);
    await tx.itemUOM.updateMany({ where: { itemId: removeId }, data: { itemId: keepId, ...(hasBase && { isBaseUnit: false }) } });

    const tariffs = await tx.insurerTariff.findMany({ where: { itemId: keepId } });
    await tx.insurerTariff.deleteMany({ where: { itemId: removeId, providerId: { in: tariffs.map((t) => t.providerId) } } });
    await tx.insurerTariff.updateMany({ where: { itemId: removeId }, data: { itemId: keepId } });
  }

  /** Recipes and bundles: first what each copy is made of, then where each copy is used as a part. */
  private async mergeContents(tx: Db, keepId: string, removeId: string) {
    if ((await tx.recipeIngredient.count({ where: { recipeItemId: keepId } })) > 0) {
      await tx.recipeIngredient.deleteMany({ where: { recipeItemId: removeId } });
    } else {
      await tx.recipeIngredient.updateMany({ where: { recipeItemId: removeId }, data: { recipeItemId: keepId } });
    }
    for (const row of await tx.recipeIngredient.findMany({ where: { ingredientItemId: removeId } })) {
      const mine = await tx.recipeIngredient.findFirst({ where: { recipeItemId: row.recipeItemId, ingredientItemId: keepId } });
      if (mine) {
        await tx.recipeIngredient.update({ where: { id: mine.id }, data: { quantityGrams: mine.quantityGrams + row.quantityGrams } });
        await tx.recipeIngredient.deleteMany({ where: { id: row.id } });
      } else {
        await tx.recipeIngredient.update({ where: { id: row.id }, data: { ingredientItemId: keepId } });
      }
    }

    if ((await tx.bundleComponent.count({ where: { bundleItemId: keepId } })) > 0) {
      await tx.bundleComponent.deleteMany({ where: { bundleItemId: removeId } });
    } else {
      await tx.bundleComponent.updateMany({ where: { bundleItemId: removeId }, data: { bundleItemId: keepId } });
    }
    for (const row of await tx.bundleComponent.findMany({ where: { componentItemId: removeId } })) {
      const mine = await tx.bundleComponent.findFirst({ where: { bundleItemId: row.bundleItemId, componentItemId: keepId } });
      if (mine) {
        await tx.bundleComponent.update({ where: { id: mine.id }, data: { quantity: mine.quantity + row.quantity } });
        await tx.bundleComponent.deleteMany({ where: { id: row.id } });
      } else {
        await tx.bundleComponent.update({ where: { id: row.id }, data: { componentItemId: keepId } });
      }
    }
  }

  /** A prescription keeps its lines as JSON. Those that can still be dispensed must name the item that now exists. */
  private async repointPrescriptions(tx: Db, businessId: string, keepId: string, removeId: string) {
    const open = await tx.prescription.findMany({
      where: { businessId, status: { not: 'CANCELLED' }, items: { contains: removeId } },
      select: { id: true, items: true, status: true, refillsUsed: true, refillsAllowed: true },
    });
    for (const rx of open) {
      if (rx.status === 'DISPENSED' && rx.refillsUsed >= rx.refillsAllowed + 1) continue;
      const lines = (JSON.parse(rx.items) as Array<{ itemId?: string }>).map((l) => (l.itemId === removeId ? { ...l, itemId: keepId } : l));
      await tx.prescription.update({ where: { id: rx.id }, data: { items: JSON.stringify(lines) } });
    }
  }

  /** A promotion names its items in a JSON list, so the till would stop applying it to the kept item. */
  private async repointPromotions(tx: Db, businessId: string, keepId: string, removeId: string) {
    const naming = await tx.promotion.findMany({
      where: { businessId, applicableItems: { contains: removeId } },
      select: { id: true, applicableItems: true },
    });
    for (const promo of naming) {
      const ids = (JSON.parse(promo.applicableItems) as string[]).map((id) => (id === removeId ? keepId : id));
      await tx.promotion.update({ where: { id: promo.id }, data: { applicableItems: JSON.stringify([...new Set(ids)]) } });
    }
  }

  /** The two live items, checked to be this business's and of one store. */
  private async loadPair(db: Db, businessId: string, keepId: string, removeId: string) {
    if (!keepId || !removeId || keepId === removeId) throw new BadRequestException('Choose two different items');
    const load = (id: string) => db.item.findFirst({ where: { id, businessId, deletedAt: null }, include: { itemCategory: { select: { name: true } } } });
    const keep = await load(keepId);
    const remove = await load(removeId);
    if (!keep || !remove) throw new NotFoundException('Item not found. It may already have been merged.');
    if (keep.storeId !== remove.storeId) throw new BadRequestException('Only items of the same store can be merged');
    return { keep, remove };
  }

  /** Why these two may not be merged, in words for the person doing it. */
  private async blockers(db: Db, keep: Prisma.ItemGetPayload<object>, remove: Prisma.ItemGetPayload<object>): Promise<string[]> {
    const out: string[] = [];
    const both = [keep.id, remove.id];

    const counting = await db.stocktakeCount.findFirst({
      where: { itemId: { in: both }, session: { status: { not: 'FINALIZED' } } },
      select: { session: { select: { name: true } } },
    });
    if (counting) out.push(`One of these is on the stocktake "${counting.session.name}". Finalise or delete that stocktake first.`);

    if (keep.trackStock !== remove.trackStock) out.push('One tracks stock and the other does not. Edit one so they match first.');

    const byPart = (i: typeof keep) => i.isFractional || i.isWeighed;
    const unit = (i: typeof keep) => (byPart(i) ? `${i.isWeighed}|${i.unitLabel ?? ''}|${i.weightUnit ?? ''}` : 'each');
    if (keep.isFractional !== remove.isFractional || keep.isWeighed !== remove.isWeighed || unit(keep) !== unit(remove)) {
      out.push('They are sold in different units, so their stock figures cannot be added together.');
    }

    const [dropped] = restrictedItems([remove]);
    const [kept] = restrictedItems([keep]);
    if (dropped && (!kept || (dropped.controlled && !kept.controlled))) {
      out.push(`"${remove.name}" is a prescription or controlled medicine and the item you are keeping is less strict. Keep the stricter one.`);
    }

    // Lot tracking cannot be edited later, so only the harmful way round is refused.
    if (remove.trackBatches && !keep.trackBatches) {
      out.push(`"${remove.name}" keeps stock by lot and the item you are keeping does not, so its lots would never be used up. Keep the one with lots.`);
    }

    const recipe = await db.recipeIngredient.findFirst({
      where: { OR: [{ recipeItemId: keep.id, ingredientItemId: remove.id }, { recipeItemId: remove.id, ingredientItemId: keep.id }] },
    });
    const bundle = await db.bundleComponent.findFirst({
      where: { OR: [{ bundleItemId: keep.id, componentItemId: remove.id }, { bundleItemId: remove.id, componentItemId: keep.id }] },
    });
    if (recipe || bundle) out.push('One is part of the other\'s recipe or bundle, so they are not the same thing.');

    return out;
  }

  /** Stock of each item per store, from the movement ledger. The item's own store is always listed. */
  private async stockByStore(db: Db, businessId: string, keep: { id: string; storeId: string; trackStock: boolean }, remove: { id: string; trackStock: boolean }) {
    if (!keep.trackStock && !remove.trackStock) return [];
    const sums = await db.inventoryMovement.groupBy({
      by: ['itemId', 'storeId'],
      where: { businessId, itemId: { in: [keep.id, remove.id] } },
      _sum: { quantity: true },
    });
    const storeIds = [keep.storeId, ...new Set(sums.map((s) => s.storeId).filter((id) => id !== keep.storeId))];
    const stores = await db.store.findMany({ where: { id: { in: storeIds } }, select: { id: true, name: true } });
    return storeIds.map((storeId) => {
      const of = (itemId: string) => roundQty(sums.find((s) => s.itemId === itemId && s.storeId === storeId)?._sum.quantity ?? 0);
      return {
        storeId,
        storeName: stores.find((s) => s.id === storeId)?.name ?? storeId,
        keep: of(keep.id),
        remove: of(remove.id),
        total: roundQty(of(keep.id) + of(remove.id)),
      };
    });
  }

  private async salesCounts(ids: string[]): Promise<Map<string, number>> {
    const rows = await this.prisma.saleItem.groupBy({ by: ['itemId'], where: { itemId: { in: ids } }, _count: { _all: true } });
    return new Map(rows.map((r) => [r.itemId as string, r._count._all]));
  }

  private describe(r: ItemRow, stock: number, salesCount: number): DuplicateItem {
    return {
      id: r.id,
      name: r.name,
      barcode: r.barcode,
      retailPriceCents: r.retailPriceCents,
      costPriceCents: r.costPriceCents,
      taxClass: r.taxClass,
      category: r.itemCategory?.name ?? r.category,
      stock,
      salesCount,
      createdAt: r.createdAt,
    };
  }
}
