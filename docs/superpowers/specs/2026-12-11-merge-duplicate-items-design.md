# Find duplicate items and merge them

## Intent

Stock was added twice under names or barcodes that differ only in capitals or spacing. New duplicates are now
refused; this cleans up the ones already there, without losing sales history or leaving the stock figure wrong.

## Goals

- List the duplicates in a store.
- Let an owner or manager merge them, seeing what will change before it happens.
- Leave one item holding the history, and a stock figure that matches the shelf.

## Not in scope

- Automatic or bulk merging. Every group is confirmed by a person.
- Merging items from different stores.
- Matching look-alike names ("Milk 500ml" and "Milk 500 ml"). Only the same name or barcode, ignoring capitals and
  extra spaces, which is the rule that now stops new ones.
- Undo.
- The phone apps. The screen is in the web app, which the desktop app also uses.

It has failed if it can double the stock, move one business's records to another, half-finish a merge, or let a
medicine lose its prescription or controlled rule.

## Approaches

| Approach | Trade-off | Choice |
| --- | --- | --- |
| By hand: adjust stock on one copy, delete the other | No work, but lots, serials and recipe links stay behind and reports keep two entries | Still possible |
| Find duplicates screen with a merge | Real work: about 30 kinds of record point to an item | **Chosen** |
| Automatic clean-up | Would guess prices and stock, and could join two different products | Rejected |

## What the user sees

Inventory gets a **Find duplicates** button (owner and manager). It lists groups of items in one store that share a
name or a barcode:

```
Same name: "milk 500ml"                                     [Review merge]
  (o) Milk 500ml    barcode 6001   KES 65   stock 12   41 sales
  ( ) MILK 500ML    no barcode     KES 70   stock 12    3 sales
```

The copy with the most sales is preselected to keep. **Review merge** shows:

- what differs between the copies (price, cost, tax class, category, barcode) - the kept item's values stay;
- which barcode the item will have, chosen by the user when the copies carry different ones;
- how many sales, stock movements, lots and recipe or bundle links will move;
- **Stock on the shelf**, filled in with the two figures added together and editable, with a warning that if the same
  goods were entered twice the sum counts them twice. Where the stock sits in more than one store, one box per store.

Confirming merges that pair. A group of three is merged one pair at a time.

## What a merge does

All in one database transaction, so it happens completely or not at all.

- Everything that points at the removed item now points at the kept one: sales and order lines (their printed name
  and price do not change), stock movements, lots, serials, variants, purchasing, returns, transfers, damage records,
  closed stocktake counts, lab tests, visit charges, appointments, fuel grades, field and delivery orders, supplier
  price agreements, tax settings, promotions, and the lines of prescriptions not yet fully dispensed.
- Pack sizes and insurer prices that both copies have: the kept item's stays, the other's is dropped.
- Recipes and bundles that use the removed item use the kept one; if one listed both, the quantities are added. If
  both copies have their own recipe or bundle contents, the kept item's contents stay.
- A shelf box left unchanged is not sent, so sales made during the review stand.
- If the shelf figure differs from the sum, one stock adjustment is written with the note "Duplicate merge".
- The removed item is deleted the same soft way as today, so nothing is destroyed.
- An audit log entry records who did it, both items as they were, and how many records moved.

## When a merge is refused

The screen says why and what to do.

- Either item is on a stocktake that has not been finished.
- One tracks stock and the other does not.
- One is sold by weight or fraction in a different unit from the other.
- The removed item is prescription-only or controlled and the kept one is less strict. Keep the stricter one.
- The kept item is part of the removed item's recipe or bundle, or the other way round.
- The removed item keeps stock by lot and the kept one does not. Keep the one with lots.

## Tills that have not refreshed

A till, or an offline sale waiting to upload, can still name the removed item. The API looks up the merge in the
audit log and records the sale against the kept item. This needs no database migration.

## Constraints

- The live database allows one Prisma connection: everything inside the transaction must use the transaction client.
- No schema migration, so deploying cannot break on a database that has not been migrated.
- A test reads the Prisma schema and fails if any item reference is neither moved nor listed as deliberately left,
  so a table added later cannot be missed silently.

## Left to the builder

Wording, layout details, the names of the endpoints, and how the work splits into files.
