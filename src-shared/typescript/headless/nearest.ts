/** The word someone meant, for "Did you mean …?" */

/** How many letters to add, drop, change or swap with the next one, from `a` to `b` */
function distance(a: string, b: string): number {
  let before: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        next[j] = Math.min(next[j], before[j - 2] + 1);
    }
    before = row;
    row = next;
  }
  return row[b.length];
}

/** Those of `known` that are near, nearest first: one slip in three letters */
function nearOnes(word: string, known: readonly string[]): string[] {
  return known
    .map(name => ({ name, far: distance(word, name.toLowerCase()) }))
    .filter(({ name, far }) => far <= Math.max(1, Math.floor(name.length / 3)))
    .sort((a, b) => a.far - b.far)
    .map(({ name }) => name);
}

/** The nearest of `known`, or undefined when none is near: one slip in three letters, or a start */
export function nearest(given: string, known: readonly string[]): string | undefined {
  const word = given.toLowerCase();
  const near = nearOnes(word, known);
  if (near.length) return near[0];
  return word ? known.find(name => name.toLowerCase().startsWith(word)) : undefined;
}

/** Up to `most` of `known` near `given`, nearest first; then those that have it in them */
export function nearestOnes(given: string, known: readonly string[], most: number): string[] {
  const word = given.toLowerCase();
  const holding = word ? known.filter(name => name.toLowerCase().includes(word)) : [];
  return [...new Set([...nearOnes(word, known), ...holding])].slice(0, most);
}
