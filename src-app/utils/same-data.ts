/**
 * Whether two plain values (objects, arrays, primitives, `bigint`) hold the same data. A part that
 * is the same object on both sides is not looked into, so two states of a document that share all
 * but one sheet cost that sheet. A field that is `undefined` equals one that is absent.
 */
export function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((value, i) => sameData(value, b[i]));
  return changedFields(a, b).length === 0;
}

/** The names of the fields that differ between two objects */
export function changedFields(a: object, b: object): string[] {
  const first = a as Record<string, unknown>;
  const second = b as Record<string, unknown>;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
    key => !sameData(first[key], second[key])
  );
}
