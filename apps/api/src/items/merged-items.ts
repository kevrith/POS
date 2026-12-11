import type { Prisma } from '@prisma/client';

/**
 * A till that has not refreshed, or a sale made offline, can still name an item that has since been merged into
 * another. The merge's audit entry says where it went.
 */
type Db = Pick<Prisma.TransactionClient, 'auditLog'>;

/** Old id to current id, for those of `ids` that were merged away. */
export async function resolveMergedItemIds(db: Db, businessId: string, ids: string[]): Promise<Map<string, string>> {
  const moved = new Map<string, string>();
  let wanted = [...new Set(ids.filter((id): id is string => typeof id === 'string' && id !== ''))];
  // An item kept by one merge may be removed by a later one, so each answer is looked up again.
  for (let step = 0; step < 10 && wanted.length > 0; step++) {
    const entries = await db.auditLog.findMany({
      where: { businessId, entity: 'Item', action: 'ITEM_MERGE', entityId: { in: wanted } },
      select: { entityId: true, after: true },
    });
    const next = new Map(entries.map((e) => [e.entityId, (JSON.parse(e.after ?? '{}') as { mergedInto?: string }).mergedInto]));
    for (const [from, to] of moved) {
      const further = next.get(to);
      if (further) moved.set(from, further);
    }
    if (step === 0) for (const [from, to] of next) if (to) moved.set(from, to);
    wanted = [...next.values()].filter((id): id is string => !!id);
  }
  return moved;
}

/** The same lines, with any merged-away item id replaced by the id of the item that was kept. */
export async function redirectMerged<T extends { itemId?: string }>(db: Db, businessId: string, lines: T[]): Promise<T[]> {
  const moved = await resolveMergedItemIds(db, businessId, lines.map((l) => l?.itemId as string));
  if (moved.size === 0) return lines;
  return lines.map((l) => (l?.itemId && moved.has(l.itemId) ? { ...l, itemId: moved.get(l.itemId) } : l));
}
