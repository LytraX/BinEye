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

describe('of a node that the user cancelled', () => {
  it('what is out for it is withdrawn, and asked again once it isn’t cancelled', async () => {
    const asks = inStep();
    const [first, second, other] = [asked(), asked(), asked()];
    const send = jest.fn().mockReturnValueOnce(first.send()).mockReturnValueOnce(second.send());
    const { result } = asks.ask('a', 'a', undefined, send);
    void asks.ask('b', 'b', undefined, other.send);
    asks.cancels({ a: true });
    expect(first.cancel).toHaveBeenCalled();
    expect(other.cancel).not.toHaveBeenCalled();
    // An answer that was on its way isn't taken
    first.answer();
    asks.cancels({ a: true, b: true });
    expect(send).toHaveBeenCalledTimes(1);
    asks.cancels({});
    expect(send).toHaveBeenCalledTimes(2);
    let given = false;
    void result.then(() => (given = true));
    await new Promise(r => setTimeout(r));
    expect(given).toBe(false);
    second.answer();
    await expect(result).resolves.toBe(window);
  });

  it('nothing is asked meanwhile: a reader that comes waits, or gives up', async () => {
    const asks = inStep();
    asks.cancels({ a: true });
    const waits = asked(),
      givesUp = asked();
    const kept = asks.ask('a', 'a', undefined, waits.send);
    const left = asks.ask('a', 'a', undefined, givesUp.send);
    expect(waits.send).not.toHaveBeenCalled();
    left.cancel();
    await expect(left.result).rejects.toMatchObject({ code: 'cancelled' });
    asks.cancels({});
    expect(givesUp.send).not.toHaveBeenCalled();
    waits.answer();
    await expect(kept.result).resolves.toBe(window);
  });

  it('a waiting one ends with an edit of its value, and with the sheet', async () => {
    const asks = inStep();
    asks.cancels({ a: true, b: true });
    const edited = asks.ask('a', 'a', undefined, asked().send);
    const { send } = asked();
    const left = asks.ask('b', 'b', undefined, send);
    asks.engineGets(graph('02'));
    await expect(edited.result).rejects.toMatchObject({ code: 'stale' });
    asks.leaves();
    asks.cancels({});
    await expect(left.result).rejects.toMatchObject({ code: 'cancelled' });
    expect(send).not.toHaveBeenCalled();
  });
});

describe('while the page has no graph', () => {
  it('nothing is asked, and it ends once the page has one', async () => {
    const asks = inStep();
    asks.pageHas(null);
    const { send } = asked();
    const { result } = asks.ask('a', 'a', undefined, send);
    let ended = false;
    result.catch(() => (ended = true));
    asks.engineGets(null);
    await new Promise(r => setTimeout(r));
    expect(ended).toBe(false);
    asks.engineGets(graph('02'));
    asks.pageHas(graph('02'));
    await expect(result).rejects.toMatchObject({ code: 'stale' });
    expect(send).not.toHaveBeenCalled();
  });

  it('one that is given up, or left with the sheet, ends', async () => {
    const asks = new ValueAsks();
    const givenUp = asks.ask('a', 'a', undefined, asked().send);
    const left = asks.ask('a', 'a', undefined, asked().send);
    givenUp.cancel();
    await expect(givenUp.result).rejects.toMatchObject({ code: 'cancelled' });
    asks.leaves();
    await expect(left.result).rejects.toMatchObject({ code: 'cancelled' });
  });
});
