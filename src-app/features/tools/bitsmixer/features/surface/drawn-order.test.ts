import { placeInOrder } from './drawn-order';

/** The order after a tab is put at each place among those drawn; `hidden` isn't drawn */
function orders(order: string, hidden: string, id: string): string[] {
  const all = [...order];
  const drawn = all.filter(tab => tab !== hidden);
  const at = drawn.indexOf(id);
  return drawn.flatMap((_, index) => {
    if (index === at) return [];
    const next = all.filter(tab => tab !== id);
    next.splice(placeInOrder(all, drawn, id, index), 0, id);
    return [next.join('')];
  });
}

it('is the place among the tabs, when all are drawn', () => {
  expect(orders('abcd', '', 'b')).toEqual(['bacd', 'acbd', 'acdb']);
});

it('is beside the tab passed last, when one isn’t drawn', () => {
  // The open chain's sheet is x
  expect(orders('axbc', 'x', 'a')).toEqual(['xbac', 'xbca']);
  expect(orders('axbc', 'x', 'c')).toEqual(['caxb', 'axcb']);
  expect(orders('axbc', 'x', 'b')).toEqual(['baxc', 'axcb']);
  expect(orders('xabc', 'x', 'c')).toEqual(['xcab', 'xacb']);
  expect(orders('abcx', 'x', 'a')).toEqual(['bacx', 'bcax']);
});

it('gives the order the strip then draws, whichever is left out', () => {
  for (const hidden of 'abcde')
    for (const id of 'abcde'.replace(hidden, '')) {
      const drawn = [...'abcde'.replace(hidden, '')];
      const others = drawn.filter(tab => tab !== id);
      const wanted = drawn.map((_, index) => [
        ...others.slice(0, index),
        id,
        ...others.slice(index),
      ]);
      expect(orders('abcde', hidden, id).map(order => order.replace(hidden, ''))).toEqual(
        wanted.map(order => order.join('')).filter(order => order !== drawn.join(''))
      );
    }
});
