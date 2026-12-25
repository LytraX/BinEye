/**
 * The place in the whole order of a tab moved to `index` among the `drawn` ones, which can leave
 * some out: right beside the drawn tab it passed last, so it passes none that isn't seen but on its way
 */
export function placeInOrder(
  order: readonly string[],
  drawn: readonly string[],
  id: string,
  index: number
): number {
  const rest = order.filter(other => other !== id);
  const others = drawn.filter(other => other !== id);
  return index > drawn.indexOf(id)
    ? rest.indexOf(others[index - 1]) + 1
    : rest.indexOf(others[index]);
}
