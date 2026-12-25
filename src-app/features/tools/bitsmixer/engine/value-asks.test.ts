import type { BmGraph, BmRequest, BmWindow } from '@shared/tools/bitsmixer/client/types';
import { ValueAsks } from './value-asks';

/** An input into two nodes, one with this parameter; `other` left out where it's null */
const graph = (key: string, other: string | null = '01'): BmGraph => ({
  nodes: {
    i: { type: 'input', value: { hex: '00' } },
    a: { type: 'op', op: 'bits.logic.xor', params: { key: { hex: key } } },
    ...(other === null
      ? {}
      : { b: { type: 'op', op: 'bits.logic.xor', params: { key: { hex: other } } } }),
  },
  wires: [
    { from: 'i.out', to: 'a.in' },
    ...(other === null ? [] : [{ from: 'i.out', to: 'b.in' }]),
  ],
});
const window = { size: 1 } as BmWindow;

function asked() {
  let answer!: (w: BmWindow) => void;
  const cancel = jest.fn();
  const request: BmRequest = {
    id: 1,
    result: new Promise(resolve => (answer = resolve)),
    cancel,
  };
  return { cancel, send: jest.fn(() => request), answer: () => answer(window) };
}

/** The page and the engine have `graph('01')` */
function inStep(): ValueAsks {
  const asks = new ValueAsks();
  asks.engineGets(graph('01'));
  asks.pageHas(graph('01'));
  return asks;
}

it('gives the answer of a value that no edit changed', async () => {
  const asks = inStep();
  const { send, answer } = asked();
  const { result } = asks.ask('b', 'b', undefined, send);
  asks.engineGets(graph('02'));
  answer();
  await expect(result).resolves.toBe(window);
  expect(asks.ended.size).toBe(0);
});

it('ends a request as stale at the edit that changes its value, also one changed back', async () => {
  const asks = inStep();
  const { cancel, send, answer } = asked();
  const { result } = asks.ask('a', 'a', undefined, send);
  asks.engineGets(graph('02'));
  asks.engineGets(graph('01'));
  answer();
  await expect(result).rejects.toMatchObject({ code: 'stale' });
  expect(cancel).toHaveBeenCalled();
  expect([...asks.ended]).toEqual(['a']);
  asks.pageHas(graph('01'));
  expect(asks.ended.size).toBe(0);
});

it('sends nothing while the engine’s value isn’t the page’s', async () => {
  const asks = inStep();
  asks.engineGets(graph('02', null));
  const { send } = asked();
  for (const id of ['a', 'b'])
    await expect(asks.ask(id, id, undefined, send).result).rejects.toMatchObject({ code: 'stale' });
  expect(send).not.toHaveBeenCalled();
  // The edit refused: the engine has what it had
  asks.engineGets(graph('01'));
  asks.ask('a', 'a', undefined, send);
  expect(send).toHaveBeenCalledTimes(1);
});

it('sends nothing for a node whose key the page is without for the moment', async () => {
  const asks = inStep();
  asks.pageHas(graph('01'), new Set(['a']));
  const { send } = asked();
  await expect(asks.ask('a', 'a', undefined, send).result).rejects.toMatchObject({ code: 'stale' });
  asks.ask('b', 'b', undefined, send);
  expect(send).toHaveBeenCalledTimes(1);
});
