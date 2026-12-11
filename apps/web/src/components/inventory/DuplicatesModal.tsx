import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, ArrowLeft, GitMerge, Loader2, X } from 'lucide-react';
import { formatKES, TAX_CLASS_INFO, type TaxClass } from '@pos/shared';
import { api } from '../../lib/api';
import { Button } from '../ui';
import { shelfPayload, type DifferenceField, type DuplicateGroup, type DuplicateItem, type MergePreview } from '../../lib/duplicates';

const FIELD_LABEL: Record<DifferenceField, string> = {
  retailPriceCents: 'Retail price',
  costPriceCents: 'Cost price',
  taxClass: 'Tax class',
  category: 'Category',
  barcode: 'Barcode',
};

function shown(field: DifferenceField, value: string | number | null): string {
  if (value === null || value === '') return 'none';
  if (field === 'retailPriceCents' || field === 'costPriceCents') return formatKES(Number(value));
  if (field === 'taxClass') return `${value} - ${TAX_CLASS_INFO[value as TaxClass]?.label ?? value}`;
  return String(value);
}

const describeItem = (i: DuplicateItem) =>
  `${i.barcode ? `barcode ${i.barcode}` : 'no barcode'} · ${formatKES(i.retailPriceCents)} · stock ${i.stock} · ${i.salesCount} ${i.salesCount === 1 ? 'sale' : 'sales'}`;

export function DuplicatesModal({ businessId, storeId, onClose }: { businessId: string; storeId?: string; onClose: () => void }) {
  const [keepChoice, setKeepChoice] = useState<Record<string, string>>({});
  const [pair, setPair] = useState<{ keepId: string; removeId: string } | null>(null);

  const groups = useQuery<DuplicateGroup[]>({
    queryKey: ['duplicates', businessId, storeId],
    queryFn: () => api.get(`/items/duplicates?businessId=${businessId}${storeId ? `&storeId=${storeId}` : ''}`),
    enabled: !!businessId,
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="duplicates-title" className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6">
        <div className="flex justify-between items-center mb-4">
          <h2 id="duplicates-title" className="text-lg font-semibold">{pair ? 'Review merge' : 'Duplicate items'}</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600" aria-label="Close"><X className="w-5 h-5" /></button>
        </div>

        {pair ? (
          <Review businessId={businessId} keepId={pair.keepId} removeId={pair.removeId} onBack={() => setPair(null)} />
        ) : groups.isLoading ? (
          <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="w-4 h-4 animate-spin" /> Looking for duplicates...</p>
        ) : groups.error ? (
          <div className="text-sm text-red-700">
            {(groups.error as Error).message}
            <Button size="sm" variant="secondary" className="ml-3" onClick={() => void groups.refetch()}>Try again</Button>
          </div>
        ) : !groups.data?.length ? (
          <p className="text-sm text-gray-600">No duplicates. No two items share a name or a barcode.</p>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-gray-600">Choose the copy to keep, then review what merging each other copy into it will do.</p>
            {groups.data.map((g) => {
              const key = `${g.storeName ?? ''}|${g.reason}|${g.value}`;
              const keepId = g.items.some((i) => i.id === keepChoice[key]) ? keepChoice[key] : g.items[0].id;
              return (
                <fieldset key={key} className="border rounded-lg p-3">
                  <legend className="px-1 text-sm font-medium text-gray-700">
                    Same {g.reason === 'NAME' ? 'name' : 'barcode'}: "{g.value}"{storeId || !g.storeName ? '' : ` (${g.storeName})`}
                  </legend>
                  {g.items.map((i) => (
                    <div key={i.id} className="flex flex-wrap items-center gap-2 py-1.5">
                      <label className="flex items-start gap-2 flex-1 min-w-0 cursor-pointer">
                        <input type="radio" name={key} className="mt-1" checked={i.id === keepId} onChange={() => setKeepChoice((c) => ({ ...c, [key]: i.id }))} />
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-gray-900">{i.name}</span>
                          <span className="block text-xs text-gray-500">{describeItem(i)}</span>
                        </span>
                      </label>
                      {i.id === keepId
                        ? <span className="text-xs font-medium text-green-700">Keeping</span>
                        : <Button size="sm" variant="secondary" aria-label={`Review merge of ${i.name}`} onClick={() => setPair({ keepId, removeId: i.id })}>Review merge</Button>}
                    </div>
                  ))}
                </fieldset>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function Review({ businessId, keepId, removeId, onBack }: { businessId: string; keepId: string; removeId: string; onBack: () => void }) {
  const qc = useQueryClient();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [barcodeChoice, setBarcodeChoice] = useState<string | null>(null);

  const preview = useQuery<MergePreview>({
    queryKey: ['merge-preview', businessId, keepId, removeId],
    queryFn: () => api.post(`/items/merge/preview?businessId=${businessId}`, { keepId, removeId }),
    gcTime: 0,
  });
  const p = preview.data;
  const twoBarcodes = !!p?.keep.barcode && !!p.remove.barcode && p.keep.barcode.toLowerCase() !== p.remove.barcode.toLowerCase();
  const barcode = barcodeChoice ?? p?.keep.barcode ?? null;
  const shelf = p ? shelfPayload(p.stock, typed, p.byPart) : null;

  const merge = useMutation({
    mutationFn: () => api.post(`/items/merge?businessId=${businessId}`, { keepId, removeId, shelf, ...(twoBarcodes && { barcode }) }),
    onSuccess: async () => {
      toast.success('Items merged');
      await Promise.all(['duplicates', 'items', 'low-stock', 'batches'].map((key) => qc.invalidateQueries({ queryKey: [key] })));
      onBack();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const back = (
    <button type="button" onClick={onBack} className="flex items-center gap-1 text-sm text-blue-600 hover:text-blue-800">
      <ArrowLeft className="w-4 h-4" /> Back to the list
    </button>
  );

  if (preview.isLoading) return <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="w-4 h-4 animate-spin" /> Checking...</p>;
  if (!p) return <div className="space-y-3">{back}<p className="text-sm text-red-700">{(preview.error as Error | null)?.message ?? 'Could not load these items.'}</p></div>;

  const differences = p.differences.filter((d) => !(d.field === 'barcode' && twoBarcodes));
  const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

  return (
    <div className="space-y-4 text-sm">
      {back}
      <p className="text-gray-700">
        <strong>{p.remove.name}</strong> will be merged into <strong>{p.keep.name}</strong> and then removed. This cannot be undone.
      </p>

      {p.blockers.length > 0 && (
        <ul className="rounded-lg bg-red-50 text-red-700 p-3 space-y-1">
          {p.blockers.map((b) => <li key={b} className="flex gap-2"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{b}</li>)}
        </ul>
      )}

      {differences.length > 0 && (
        <div>
          <h3 className="font-medium text-gray-800 mb-1">What differs (the kept item's details stay)</h3>
          <ul className="text-gray-600 space-y-0.5">
            {differences.map((d) => (
              <li key={d.field}>{FIELD_LABEL[d.field]}: keeping {shown(d.field, d.field === 'barcode' ? d.keep || d.remove : d.keep)}, other copy {shown(d.field, d.remove)}</li>
            ))}
          </ul>
        </div>
      )}

      {twoBarcodes && (
        <fieldset>
          <legend className="font-medium text-gray-800 mb-1">Barcode the item will have</legend>
          {[p.keep.barcode!, p.remove.barcode!].map((code) => (
            <label key={code} className="flex items-center gap-2 py-0.5">
              <input type="radio" name="barcode" checked={barcode === code} onChange={() => setBarcodeChoice(code)} />
              {code}
            </label>
          ))}
        </fieldset>
      )}

      <p className="text-gray-600">
        Moving: {counted(p.moves.sales, 'sale')}, {counted(p.moves.movements, 'stock movement')}, {counted(p.moves.lots, 'lot')}, {counted(p.moves.recipeAndBundleLinks, 'recipe or bundle link')}.
      </p>

      {p.stock.length > 0 && (
        <div>
          <h3 className="font-medium text-gray-800">Stock on the shelf</h3>
          <p className="text-amber-700 mb-2">If the same goods were entered twice, this total counts them twice. Enter what is really on the shelf. A box you do not change keeps the sum, including anything sold or received while you are here.</p>
          {p.stock.map((s) => {
            const value = typed[s.storeId] ?? String(s.total);
            return (
              <label key={s.storeId} className="flex flex-wrap items-center gap-2 py-1">
                {p.stock.length > 1 && <span className="w-28 truncate">{s.storeName}</span>}
                <input
                  inputMode={p.byPart ? 'decimal' : 'numeric'}
                  aria-label={`Stock on the shelf at ${s.storeName}`}
                  value={value}
                  onChange={(e) => setTyped((t) => ({ ...t, [s.storeId]: e.target.value }))}
                  className="w-28 border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <span className="text-xs text-gray-500">{s.keep} + {s.remove} = {s.total}</span>
              </label>
            );
          })}
          {shelf === null && <p className="text-red-600 text-xs">Enter {p.byPart ? 'a number' : 'a whole number'}, zero or more.</p>}
        </div>
      )}

      <div className="flex justify-end gap-2 pt-2">
        <Button variant="secondary" onClick={onBack}>Cancel</Button>
        <Button icon={<GitMerge className="w-4 h-4" />} loading={merge.isPending} disabled={p.blockers.length > 0 || shelf === null} onClick={() => merge.mutate()}>
          Merge
        </Button>
      </div>
    </div>
  );
}
