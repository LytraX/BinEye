/**
 * @jest-environment node
 */
import type { Place } from './document';
import { assignmentsIn, nameOf, placesCalled } from './names';

const place = (sheetId: string, sheet: string, id: string, name?: string): Place => ({
  ...{ sheetId, sheet, id, ref: `${sheetId}/${id}`, title: 'Input' },
  ...(name === undefined ? {} : { name }),
});
const numberSheet = (id: string, name: string): Place => ({
  ...{ sheetId: id, sheet: name, id, ref: id, title: 'Number sheet' },
  ...{ name, isSheet: true as const },
});
const ids = (places: readonly Place[]) => places.map(({ ref }) => ref);

describe('an input by its name', () => {
  const key = place('s1', 'One', 'a', 'Key');
  const otherKey = place('s2', 'Two', 'a', 'Key');
  const data = place('s1', 'One', 'b', 'Data');
  const all = [key, otherKey, data];

  it.each([
    ['Data', ['s1/b']],
    ['One/Data', ['s1/b']],
    ['Two/Data', []],
    ['Key', ['s1/a', 's2/a']],
    ['Two/Key', ['s2/a']],
    ['key', []],
    [' Data ', ['s1/b']],
    ['s1/b', []],
  ])('%s', (text, found) => {
    expect(ids(placesCalled(text, all, 'name'))).toEqual(found);
  });

  it('is written with its sheet only where the name alone is not enough', () => {
    expect(all.map(one => nameOf(one, all).use)).toEqual(['One/Key', 'Two/Key', 'Data']);
  });

  it('is one however its letters are composed', () => {
    const cafe = place('s1', 'One', 'c', 'Café');
    expect(placesCalled('Café', [cafe], 'name')).toEqual([cafe]);
  });
});

describe('a name with a slash', () => {
  const whole = place('s1', 'One', 'a', 'A/B');
  const onSheetA = place('s2', 'A', 'b', 'B');

  it('can be the sheet and the name, or the name: both are found', () => {
    expect(ids(placesCalled('A/B', [whole, onSheetA], 'name'))).toEqual(['s1/a', 's2/b']);
    expect(ids(placesCalled('A/B', [whole], 'name'))).toEqual(['s1/a']);
    expect(ids(placesCalled('A/B', [onSheetA], 'name'))).toEqual(['s2/b']);
  });

  it('is written in the form that means one of them', () => {
    const all = [whole, onSheetA];
    expect(nameOf(whole, all)).toEqual({ by: 'name', use: 'One/A/B' });
    expect(nameOf(onSheetA, all)).toEqual({ by: 'name', use: 'B' });
  });
});

describe('two inputs no name tells apart', () => {
  it('on sheets of one name: both go by id', () => {
    const all = [place('s1', 'Same', 'a', 'Key'), place('s2', 'Same', 'a', 'Key')];
    expect(all.map(one => nameOf(one, all))).toEqual([
      { by: 'id', use: 's1/a' },
      { by: 'id', use: 's2/a' },
    ]);
  });

  it('a number sheet and a Number of its name: only the Number has a longer form', () => {
    const sheet = numberSheet('n1', 'Mask');
    const node = place('c1', 'Calculator', 'x', 'Mask');
    expect(nameOf(sheet, [sheet, node])).toEqual({ by: 'id', use: 'n1' });
    expect(nameOf(node, [sheet, node])).toEqual({ by: 'name', use: 'Calculator/Mask' });
    expect(placesCalled('n1', [sheet, node], 'id')).toEqual([sheet]);
  });
});

describe('NAME=VALUE', () => {
  const a = place('s', 'S', '1', 'a');
  const ab = place('s', 'S', '2', 'a=b');
  const read = (text: string, places: Place[]) =>
    assignmentsIn(text, places, 'name').map(({ place: { ref }, value }) => `${ref} ${value}`);

  it.each([
    ['a=b=c', [a], ['s/1 b=c']],
    ['a=b=c', [ab], ['s/2 c']],
    ['a=b=c', [a, ab], ['s/1 b=c', 's/2 c']],
    ['a=', [a], ['s/1 ']],
    ['S/a=1', [a], ['s/1 1']],
    ['=a', [a], []],
  ])('%s', (text, places, found) => {
    expect(read(text, places)).toEqual(found);
  });
});

describe('an output by its id', () => {
  const port = (id: string, name: string): Place => ({
    ...place('s', 'S', id),
    ref: `s/${id}.${name}`,
    port: name,
  });
  const tree = place('s', 'S', 'tree');
  const all = [port('op', 'out'), port('two', 'x'), port('two', 'y'), tree, port('tree', 'p1')];

  it.each([
    ['s/op.out', ['s/op.out']],
    ['s/op', ['s/op.out']],
    ['s/two', ['s/two.x', 's/two.y']],
    ['s/tree', ['s/tree']],
    ['s/tree.p1', ['s/tree.p1']],
    ['op', []],
  ])('%s', (text, found) => {
    expect(ids(placesCalled(text, all, 'id'))).toEqual(found);
  });
});
