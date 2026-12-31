import { walkDeep, type DeepWalk } from './deep-walk';

type Wires = Record<string, string[]>;

/** The order plain calls visit and leave the nodes in, and what they give */
function plain(wires: Wires, start: string) {
  const memo = new Map<string, number>();
  const order: string[] = [];
  const depth = (id: string): number => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    memo.set(id, -1);
    order.push(`+${id}`);
    let most = 0;
    for (const from of wires[id] ?? []) most = Math.max(most, depth(from) + 1);
    order.push(`-${id}`);
    memo.set(id, most);
    return most;
  };
  return { result: depth(start), order };
}

function deep(wires: Wires, start: string) {
  const memo = new Map<string, number>();
  const order: string[] = [];
  function* depth(id: string): DeepWalk<string, number> {
    memo.set(id, -1);
    order.push(`+${id}`);
    let most = 0;
    for (const from of wires[id] ?? []) most = Math.max(most, (yield from) + 1);
    order.push(`-${id}`);
    memo.set(id, most);
    return most;
  }
  return { result: walkDeep(depth(start), depth, id => memo.get(id)), order };
}

test('goes through the nodes as plain calls do, branches, joins and a loop included', () => {
  const wires = {
    a: ['b', 'c', 'b'],
    b: ['d', 'e'],
    c: ['e', 'a', 'f'],
    e: ['d', 'f'],
    f: ['c'],
  };
  expect(deep(wires, 'a')).toEqual(plain(wires, 'a'));
  expect(deep(wires, 'f')).toEqual(plain(wires, 'f'));
  expect(deep(wires, 'd')).toEqual({ result: 0, order: ['+d', '-d'] });
});

test('a row of 100,000 needs no deeper stack', () => {
  const row: Wires = {};
  for (let i = 1; i < 100_000; i++) row[i] = [String(i - 1)];
  expect(deep(row, '99999').result).toBe(99_999);
  expect(() => plain(row, '99999')).toThrow('Maximum call stack size exceeded');
});

test('an error in a step comes out', () => {
  function* walk(n: number): DeepWalk<number, number> {
    if (n === 3) throw new Error('at 3');
    return yield n + 1;
  }
  expect(() => walkDeep(walk(0), walk)).toThrow('at 3');
});
