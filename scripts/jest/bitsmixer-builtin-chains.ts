/**
 * Jest's engine/builtin-chains.ts (jest.config.ts): the app's bundle globs folders with Vite, which
 * Jest can't. No chain is built in until a test says which (`setBuiltInChainsForTests`), as in a
 * build that ships none.
 */
let entries: readonly Record<string, unknown>[] = [];

export function builtInChains(): readonly Record<string, unknown>[] {
  return entries;
}

/** The built-in chains the next reads give: document entries, as the app's bundle makes them */
export function setBuiltInChainsForTests(next: readonly Record<string, unknown>[]): void {
  entries = [...next].sort((a, b) => String(a.id).localeCompare(String(b.id)));
}
