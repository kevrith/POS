/**
 * Every column in the database that can hold a catalogue item's id. A merge of two items walks this list, and
 * item-refs.spec.ts compares it with the Prisma schema, so a table added later cannot be missed without a test failing.
 *
 * 'move' rows are re-pointed as they are. 'special' ones need care (a unique key, quantities to add up, or ids held
 * in a JSON list) and have their own step in ItemMergeService.
 */
export const ITEM_REFS: ReadonlyArray<{ model: string; field: string; how: 'move' | 'special' }> = [
  ...[
    'ItemVariant', 'Batch', 'SaleItem', 'OrderItem', 'OrderVoid', 'InventoryMovement', 'POItem', 'SerialRecord',
    'TransferItem', 'SupplierReturnItem', 'VisitCharge', 'LabTest', 'AppointmentService', 'DeliveryOrderItem',
    'StocktakeCount', 'DamagedGoodsRecord', 'SupplierPriceAgreement', 'RFQItem', 'TaxConfiguration', 'FuelGrade',
    'FieldOrderItem',
  ].map((model) => ({ model, field: 'itemId', how: 'move' as const })),
  { model: 'InventoryMovement', field: 'recipeItemId', how: 'move' },
  { model: 'InventoryMovement', field: 'bundleItemId', how: 'move' },
  { model: 'Appointment', field: 'serviceItemId', how: 'move' },
  { model: 'ItemUOM', field: 'itemId', how: 'special' },
  { model: 'InsurerTariff', field: 'itemId', how: 'special' },
  { model: 'RecipeIngredient', field: 'recipeItemId', how: 'special' },
  { model: 'RecipeIngredient', field: 'ingredientItemId', how: 'special' },
  { model: 'BundleComponent', field: 'bundleItemId', how: 'special' },
  { model: 'BundleComponent', field: 'componentItemId', how: 'special' },
  { model: 'Prescription', field: 'items', how: 'special' },
  { model: 'Promotion', field: 'applicableItems', how: 'special' },
];

/** Columns that look like item ids but hold something else, so a merge leaves them alone. */
export const NOT_ITEM_REFS: Readonly<Record<string, string>> = {
  'OrderVoid.orderItemId': 'an order line',
  'GRNItem.poItemId': 'a purchase order line',
  'VoidRecord.voidedItemIds': 'sale lines',
  'Return.returnedItemIds': 'sale lines',
  'KOT.itemIds': 'order lines',
  'InventoryMovement.variantId': 'a variant, which keeps its own id when it moves',
  'DamagedGoodsRecord.variantId': 'a variant, which keeps its own id when it moves',
};
