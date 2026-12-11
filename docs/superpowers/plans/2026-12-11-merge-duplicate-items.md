# Merge Duplicate Items Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An owner or manager can find items entered twice in a store and merge each pair into one.

**Architecture:** One table of "where an item is referenced" drives the merge, and a schema test keeps it complete. The merge runs in a single Prisma transaction and records an `ITEM_MERGE` audit entry, which later lets a stale till's item id be redirected without a schema change.

**Tech Stack:** NestJS + Prisma (Postgres), Jest (`npx jest --watchman=false` in `apps/api`), React + TanStack Query, Vitest (`npm test` in `apps/web`).

**Spec:** `docs/superpowers/specs/2026-12-11-merge-duplicate-items-design.md`

## Global Constraints

- No schema migration.
- The live database allows one connection: inside `$transaction` use only `tx`, including `audit.createEntry(entry, tx)`. Never `this.prisma`.
- Never point tests or scripts at the `DATABASE_URL` in `apps/api/.env` (it is the live database). Real-database checks use a throwaway `postgres:16` container.
- Merge routes are OWNER, ADMIN and MANAGER only. Every query is scoped by `businessId`.
- Duplicate means same `nameKey` or same barcode (`apps/api/src/items/item-identity.ts`), within one store.
- Commit nothing: the user commits when they ask to. Stay on `main`, create no branch. No emoji; icons from `lucide-react`.

## Review Focus

1. Confirm pressed twice, or two managers merging the same pair: the second request must fail cleanly and move nothing (Task 3).
2. Another business's item id as `keepId` or `removeId`: not found, nothing read back (Task 2).
3. A sale lands between preview and confirm: the shelf figure typed must still end as the stock; the adjustment is computed inside the transaction (Task 3).
4. Both ids in one stale cart (removed and kept item): two lines for the kept item, stock deducted for both (Task 4).
5. A shelf quantity that is negative, blank or not a number: refused with a message; fractions only for fractional or weighed items (Task 3).

---

### Task 1: Find the duplicate groups

**Files:**
- Create: `apps/api/src/items/item-duplicates.ts`, `item-duplicates.spec.ts`, `item-merge.service.ts`
- Modify: `apps/api/src/items/items.controller.ts`, `items.module.ts`, `apps/api/src/auth/access-policy.ts`

**Interfaces:**
- Consumes: `nameKey`, `cleanBarcode` from `item-identity.ts`.
- Produces:
  - `interface DuplicateItem { id: string; name: string; barcode: string | null; retailPriceCents: number; costPriceCents: number | null; taxClass: string; category: string | null; stock: number; salesCount: number; createdAt: Date }`
  - `interface DuplicateGroup { reason: 'NAME' | 'BARCODE'; value: string; items: DuplicateItem[] }`
  - `groupDuplicates(items: DuplicateItem[]): DuplicateGroup[]`
  - `ItemMergeService.findDuplicates(businessId: string, storeId: string): Promise<DuplicateGroup[]>`
  - `GET /items/duplicates?businessId&storeId`, declared above `@Get(':id')`.

- [ ] **Step 1: Write the failing tests** (`item-duplicates.spec.ts`, with an `item(id, name, barcode, salesCount)` factory)

```ts
it('groups names that differ in capitals or spacing', () => {
  const g = groupDuplicates([item('a', 'Milk 500ml', null, 3), item('b', 'MILK  500ml ', null, 41), item('c', 'Bread', null, 0)]);
  expect(g).toHaveLength(1);
  expect(g[0].reason).toBe('NAME');
  expect(g[0].items.map((i) => i.id)).toEqual(['b', 'a']); // most sales first
});
it('groups the same barcode under different names, ignoring capitals', () => {
  const g = groupDuplicates([item('a', 'Soda', 'ab1'), item('b', 'Cola', ' AB1 ')]);
  expect(g).toEqual([expect.objectContaining({ reason: 'BARCODE', value: 'ab1' })]);
});
it('lists a pair once when both name and barcode match', () => {
  expect(groupDuplicates([item('a', 'Soda', '1'), item('b', 'soda', '1')])).toHaveLength(1);
});
it('ignores blank barcodes', () => {
  expect(groupDuplicates([item('a', 'Soda', ''), item('b', 'Cola', null)])).toEqual([]);
});
```

- [ ] **Step 2:** `npx jest src/items/item-duplicates --watchman=false`; expect FAIL (module missing).
- [ ] **Step 3:** Implement `groupDuplicates` and `findDuplicates` (live items of the store; stock from `InventoryService.getStockLevels`; `salesCount` from one `saleItem.groupBy` on `itemId`).
- [ ] **Step 4:** Add the controller route, register the service, and add `r('GET', '/items/duplicates', MGMT)` to `access-policy.ts` beside the `/items` rules (without it SALES_AGENT and DOCTOR reach it through their `/items/:id` rule). Add to the existing access-policy spec: CASHIER and SALES_AGENT refused, MANAGER allowed.
- [ ] **Step 5:** `npx jest src/items src/auth --watchman=false` and `npx tsc --noEmit -p tsconfig.json`; expect all pass.

---

### Task 2: Reference list, refusals and preview

**Files:**
- Create: `apps/api/src/items/item-refs.ts`, `item-refs.spec.ts`, `item-merge.spec.ts`
- Modify: `item-merge.service.ts`, `items.controller.ts`

**Interfaces:**
- Produces:
  - `ITEM_REFS: ReadonlyArray<{ model: string; field: string; how: 'move' | 'special' }>` and `NOT_ITEM_REFS: Readonly<Record<string, string>>` (`'Model.field'` to the reason it is left alone).
  - `interface MergePreview { keep: DuplicateItem; remove: DuplicateItem; blockers: string[]; differences: Array<{ field: 'retailPriceCents' | 'costPriceCents' | 'taxClass' | 'category' | 'barcode'; keep: string | number | null; remove: string | number | null }>; moves: { sales: number; movements: number; lots: number; recipeAndBundleLinks: number }; stock: Array<{ storeId: string; storeName: string; keep: number; remove: number; total: number }> }`
  - `ItemMergeService.preview(businessId: string, keepId: string, removeId: string): Promise<MergePreview>`
  - `POST /items/merge/preview?businessId` with body `{ keepId, removeId }`.

- [ ] **Step 1: Write the failing schema test**

```ts
import { Prisma } from '@prisma/client';
it('accounts for every column that can hold an item id', () => {
  const found = Prisma.dmmf.datamodel.models.flatMap((m) =>
    m.fields.filter((f) => f.kind === 'scalar' && /item.*ids?$|^(uom|variant)Id$/i.test(f.name)).map((f) => `${m.name}.${f.name}`));
  const known = [...ITEM_REFS.map((r) => `${r.model}.${r.field}`), ...Object.keys(NOT_ITEM_REFS)];
  expect(found.filter((x) => !known.includes(x))).toEqual([]);
});
```

`special` (own logic in Task 3): `ItemUOM.itemId`, `InsurerTariff.itemId`, `RecipeIngredient.recipeItemId` and `.ingredientItemId`, `BundleComponent.bundleItemId` and `.componentItemId`.
`move`: `itemId` on ItemVariant, Batch, SaleItem, OrderItem, OrderVoid, InventoryMovement, POItem, SerialRecord, TransferItem, SupplierReturnItem, VisitCharge, LabTest, AppointmentService, DeliveryOrderItem, StocktakeCount, DamagedGoodsRecord, SupplierPriceAgreement, RFQItem, TaxConfiguration, FuelGrade, FieldOrderItem; `InventoryMovement.recipeItemId` and `.bundleItemId`; `Appointment.serviceItemId`.
`NOT_ITEM_REFS`: ids of order, sale, PO or variant lines (`OrderVoid.orderItemId`, `GRNItem.poItemId`, `VoidRecord.voidedItemIds`, `Return.returnedItemIds`, `KOT.itemIds`, `*.variantId`). Confirm each by reading where it is written before listing it. `Prescription.items` is JSON and is handled in Task 3.

- [ ] **Step 2: Write the failing refusal tests** (`item-merge.spec.ts`, mocked Prisma). Each expects `preview().blockers` to contain a message matching:

| Case | Message matches |
| --- | --- |
| either item has a count in a stocktake whose status is not `FINALIZED` | `/stocktake/i` |
| `trackStock` differs | `/tracks stock/i` |
| `isFractional` or `isWeighed` differ, or both fractional with different `unitLabel`/`weightUnit` | `/unit/i` |
| `restrictedItems([remove])` non-empty and `keep` unrestricted, or remove controlled and keep not | `/prescription\|controlled/i` |
| one is a recipe or bundle component of the other | `/recipe or bundle/i` |

Also: `keepId === removeId` throws `BadRequestException`; an id from another business, a deleted item, or an item of a different store throws `NotFoundException` (store mismatch: `BadRequestException`, `/same store/`).

- [ ] **Step 3:** `npx jest src/items/item-refs src/items/item-merge --watchman=false`; expect FAIL.
- [ ] **Step 4:** Implement. The blocker check is a private method taking a client (`this.prisma` or `tx`), because Task 3 repeats it inside the transaction. `stock` is one row per store with movements for either item (`inventoryMovement.groupBy`).
- [ ] **Step 5:** Same command, then `tsc`; expect pass.

---

### Task 3: The merge

**Files:**
- Modify: `item-merge.service.ts`, `item-merge.spec.ts`, `items.controller.ts`, `items.module.ts` (import `AuditModule`)

**Interfaces:**
- Produces:
  - `interface MergeRequest { keepId: string; removeId: string; barcode?: string | null; shelf?: Array<{ storeId: string; quantity: number }> }`
  - `ItemMergeService.merge(businessId: string, actorId: string, req: MergeRequest): Promise<{ keptId: string; moved: Record<string, number> }>`
  - `POST /items/merge?businessId`; the actor is `req.user.id`.

- [ ] **Step 1: Write the failing tests.** The mock `tx` is a different object from `prisma`, and every `prisma.*` method throws, so any use of the wrong client fails.
  - every `move` entry gets `updateMany({ where: { [field]: removeId }, data: { [field]: keepId } })`
  - `ItemUOM` rows whose `unitName` the kept item has, and `InsurerTariff` rows whose `providerId` it has, are deleted; the rest move
  - a recipe listing both ingredients ends with one row whose `quantityGrams` is the sum (same for a bundle's `quantity`)
  - when both items have their own recipe or bundle contents, the removed item's rows are deleted
  - shelf equal to total writes no movement; total 24 with shelf 12 writes one `{ type: 'ADJUSTMENT', quantity: -12, source: 'Duplicate merge' }` for that store
  - shelf `-1`, `NaN`, `1.5` on a non-fractional item, or a store not in the preview: `BadRequestException`
  - `barcode` must be one of the two items' barcodes (`BadRequestException`); omitted means `keep.barcode ?? remove.barcode`
  - prescription lines naming `removeId` are rewritten for status not `CANCELLED` and not fully filled (`status !== 'DISPENSED' || refillsUsed < refillsAllowed + 1`); others untouched
  - removed item gets `deletedAt` and `isActive: false`
  - audit entry: `{ action: 'ITEM_MERGE', entity: 'Item', entityId: removeId, before: { keep, remove }, after: { mergedInto: keepId, moved } }`, written with `tx`
  - a blocker, or an already-deleted `removeId`, throws and nothing is written
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3: Implement** inside `this.prisma.$transaction(fn, { timeout: 60_000 })`, in this order (it matters):

```ts
// 1. take the removed item first, so a second merge of the same pair stops here
const claimed = await tx.item.updateMany({ where: { id: removeId, businessId, deletedAt: null }, data: { deletedAt: new Date(), isActive: false } });
if (claimed.count !== 1) throw new NotFoundException('Item not found. It may already have been merged.');
// 2. load both rows (remove no longer filtered by deletedAt), same store; run the blocker check with tx
// 3. read per-store totals of both items BEFORE moving anything
// 4. special tables, then every 'move' entry, then prescriptions
// 5. shelf adjustments: quantity - total, where total is from step 3
// 6. keep.barcode, then the audit entry
```

- [ ] **Step 4:** `npx jest src/items --watchman=false` and `tsc`; expect pass.
- [ ] **Step 5: Real database check** (scratch script, not committed). Start a throwaway `postgres:16`, `prisma db push --schema prisma/schema.prisma`, `connection_limit=1`. Seed two items with sales, movements, a lot, a variant, a shared UOM name and a recipe; merge. Expect: no timeout, kept item's stock equals the shelf figure, zero rows in any `ITEM_REFS` column still naming `removeId`. Stop the container.

---

### Task 4: Redirect ids from tills that have not refreshed

**Files:**
- Create: `apps/api/src/items/merged-items.ts`, `merged-items.spec.ts`
- Modify: `apps/api/src/sales/sales.service.ts` (`createSaleOnce`, `createProforma`), `apps/api/src/hospitality/hospitality.service.ts` (`priceLines`), and the specs whose mocks then need `auditLog.findMany`

**Interfaces:**
- Produces: `resolveMergedItemIds(db: Pick<Prisma.TransactionClient, 'auditLog'>, businessId: string, ids: string[]): Promise<Map<string, string>>` (old id to current id; empty when nothing was merged).

- [ ] **Step 1: Write the failing tests**

```ts
expect(await resolveMergedItemIds(db([]), 'biz', ['a'])).toEqual(new Map());
expect(await resolveMergedItemIds(db([['a', 'b']]), 'biz', ['a', 'x'])).toEqual(new Map([['a', 'b']]));
expect(await resolveMergedItemIds(db([['a', 'b'], ['b', 'c']]), 'biz', ['a'])).toEqual(new Map([['a', 'c']])); // merged twice
```

The query is `where: { businessId, entity: 'Item', action: 'ITEM_MERGE', entityId: { in } }`. Follow chains at most 10 times. Also add a sales test: a cart of `['removed', 'kept']` produces two lines with `itemId: 'kept'`; and a hospitality test: an order for `removed` is accepted as `kept`.

- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Implement, and map the incoming `dto.items` / `items` at the top of the three methods, before anything reads an item id. An order checkout (`dto.orderId`) needs nothing: its lines were moved.
- [ ] **Step 4:** `npx jest --watchman=false`; expect the whole API suite to pass.

---

### Task 5: The screen

**Files:**
- Create: `apps/web/src/lib/duplicates.ts`, `lib/__tests__/duplicates.test.ts`, `components/inventory/DuplicatesModal.tsx`
- Modify: `apps/web/src/pages/InventoryPage.tsx` (button for OWNER, ADMIN, MANAGER)

**Interfaces:**
- Consumes: the three routes and their types.
- Produces: `parseShelf(text: string, fractional: boolean): number | null`; `shelfPayload(stock: MergePreview['stock'], typed: Record<string, string>, fractional: boolean): Array<{ storeId: string; quantity: number }> | null` (null while any box is invalid).

- [ ] **Step 1: Write the failing tests**

```ts
expect(parseShelf('12', false)).toBe(12);
expect(parseShelf('1.5', false)).toBeNull();
expect(parseShelf('1.5', true)).toBe(1.5);
for (const bad of ['', ' ', '-1', 'abc']) expect(parseShelf(bad, false)).toBeNull();
```

- [ ] **Step 2:** `npm test -- duplicates`; expect FAIL. Implement; expect PASS.
- [ ] **Step 3:** Build the modal as in the spec's sketch: groups, a radio for the copy to keep (first preselected), **Review merge** per other copy, then differences, barcode choice, counts, one **Stock on the shelf** box per store prefilled with the total and the warning `If the same goods were entered twice, this total counts them twice. Enter what is really on the shelf.`, blockers (confirm disabled), and **Merge**. After success refetch `['items']` and the duplicates. Disable **Merge** while the request runs. Follow the modal and button styling already in `InventoryPage.tsx`, including its accessible close button.
- [ ] **Step 4:** `npx tsc --noEmit -p .` and `npm test`; expect pass.
- [ ] **Step 5:** Drive it in headless Chromium with the API faked (as for the PIN pads): groups render, Merge is disabled with a blocker or a blank shelf box, and the request body carries the chosen `keepId`, `barcode` and `shelf`. Take one screenshot and check it.

---

### Task 6: Documentation

**Files:**
- Modify: `docs/user-guide.md` (under "No duplicates"), `apps/api/README.md`, `apps/web/README.md`

- [ ] **Step 1:** Say in the user guide how to find and merge duplicates, that there is no undo, and what to type in the shelf box. Replace "rename or delete the extra one".
- [ ] **Step 2:** One short paragraph in each README: the routes, `ITEM_REFS` and its schema test, the audit-log redirect.
- [ ] **Step 3:** `scripts/build-docs.sh --html`; expect `Done.`
