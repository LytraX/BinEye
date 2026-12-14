/**
 * A value read from JSON without its `__proto__` keys, at any depth; the same value when it has
 * none. A copy made of an object with such a key, as a schema that keeps unknown fields makes one,
 * has the key's value as its prototype, and then shows the fields of it as if they were its own.
 */
export function withoutPrototypes<T>(value: T): T {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) {
    const items = value.map(withoutPrototypes);
    return items.some((item, i) => item !== value[i]) ? (items as T) : value;
  }
  let changed = false;
  const fields: [string, unknown][] = [];
  for (const [key, field] of Object.entries(value)) {
    const own = key === '__proto__' ? undefined : withoutPrototypes(field);
    changed ||= own !== field;
    if (key !== '__proto__') fields.push([key, own]);
  }
  return changed ? (Object.fromEntries(fields) as T) : value;
}
