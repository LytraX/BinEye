const FLOAT_ORDER = ['FLOAT', 'BF16', 'E5M2'];

/**
 * Where a format name sorts: the float formats first (`FLOAT`, `BF16`, `E5M2`), then other names,
 * then the `A` bases by base
 */
function sortRank(option: string): [number, number] {
  const name = option.toUpperCase();
  const float = FLOAT_ORDER.indexOf(name === 'F' ? 'FLOAT' : name);

  if (float >= 0) {
    return [0, float];
  }

  if (name.charAt(0) !== 'A') {
    return [1, 0];
  }

  return [2, parseInt(name.replace(/\D+/g, '') || '0', 10)];
}

/** The format names in the picker's order (stable for names of the same rank) */
export function sortConverterNames(options: readonly string[]): string[] {
  return [...options].sort((a, b) => {
    const [ga, na] = sortRank(a);
    const [gb, nb] = sortRank(b);
    return ga - gb || na - nb;
  });
}
