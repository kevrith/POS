/**
 * What makes two items "the same" to the person adding stock: the name or barcode as they read it, so capitals and
 * stray spaces make no difference.
 */
export function cleanName(name: unknown): string {
  return typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
}

export function nameKey(name: unknown): string {
  return cleanName(name).toLowerCase();
}

export function cleanBarcode(barcode: unknown): string {
  return typeof barcode === 'string' ? barcode.trim() : '';
}

export function sameBarcode(a: unknown, b: unknown): boolean {
  return cleanBarcode(a).toLowerCase() === cleanBarcode(b).toLowerCase();
}
