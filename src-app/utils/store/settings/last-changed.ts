/** An object of entries by id with only the `max` last changed ones (`at`, in milliseconds) */
export function lastChanged<T extends { at: number }>(
  entries: Record<string, T>,
  max: number
): Record<string, T> {
  const all = Object.entries(entries);
  if (all.length <= max) return entries;
  // Of the same moment, the same ones go in every window
  const newestFirst = [...all].sort(([a, x], [b, y]) => y.at - x.at || (a < b ? -1 : 1));
  const kept = new Set(newestFirst.slice(0, max).map(([id]) => id));
  return Object.fromEntries(all.filter(([id]) => kept.has(id)));
}
