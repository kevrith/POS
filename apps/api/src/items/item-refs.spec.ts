import { Prisma } from '@prisma/client';
import { ITEM_REFS, NOT_ITEM_REFS } from './item-refs';

const columns = Prisma.dmmf.datamodel.models.flatMap((m) =>
  m.fields.filter((f) => f.kind === 'scalar' && /item.*ids?$|items$|^(uom|variant)Id$/i.test(f.name)).map((f) => `${m.name}.${f.name}`));
const listed = ITEM_REFS.map((r) => `${r.model}.${r.field}`);

describe('every place an item is referenced is known to the merge', () => {
  it('accounts for every column that can hold an item id', () => {
    expect(columns.filter((c) => !listed.includes(c) && !(c in NOT_ITEM_REFS))).toEqual([]);
  });

  it('lists nothing the schema no longer has', () => {
    expect([...listed, ...Object.keys(NOT_ITEM_REFS)].filter((c) => !columns.includes(c))).toEqual([]);
  });
});
