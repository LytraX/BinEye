/** The space around and between the chips, as in Joy's Autocomplete (`--Autocomplete-wrapperGap`) */
export const CHIP_GAP = 3;

/**
 * How many of the chips (`widths` px wide, in order) fit in `available` px: all of them when they
 * fit, else as many as fit with a `+N` chip `moreWidth` px wide after them (0 or more)
 */
export function chipsThatFit(widths: readonly number[], moreWidth: number, available: number) {
  const total = widths.reduce((sum, w) => sum + w, 0) + CHIP_GAP * Math.max(0, widths.length - 1);

  if (total <= available) {
    return widths.length;
  }

  let used = moreWidth;
  let count = 0;

  while (count < widths.length && used + CHIP_GAP + widths[count] <= available) {
    used += CHIP_GAP + widths[count];
    count++;
  }

  return count;
}
