/** What a press of Send sends and in which order, by the sheet alone */
import { newRequest } from './request';
import { pressGroups, pressOrder, requestsInFront, turnOf, type PressKind } from './request-press';
import type { StepState } from './request-press';
import type { BmEdge, BmUiNode } from './sheet';

const request = (id: string, after = true): BmUiNode => {
  const fields = newRequest();
  const options = { ...fields.options, ...(after && { after: true as const }) };
  return { ...fields, options, id, x: 0, y: 0, kind: 'request.http', name: id };
};
const op = (id: string): BmUiNode => ({ id, x: 0, y: 0, kind: 'op', op: 'a.b.c', params: {} });
const wires = (text: string): BmEdge[] =>
  text
    .split(' ')
    .filter(Boolean)
    .map((one, at) => {
      const [from, to] = one.split('>');
      return { from: { node: from, port: 'out' }, to: { node: to, port: `slot:s${at}` } };
    });
const sheetOf = (nodes: BmUiNode[], text: string) => ({ nodes, edges: wires(text) });

const said = (sheet: ReturnType<typeof sheetOf>, id: string, kind: PressKind, busy = '') =>
  pressOrder(sheet, id, kind, one => busy.split(' ').includes(one))
    .map(step => `${step.id}(${step.waitsFor.join()})`)
    .join(' ');

/** A login, two side by side after it, and one after the second of them */
const SHOP = sheetOf(
  [request('invoice'), op('query'), request('orders'), request('user'), request('login', false)],
  'login>query query>user query>orders orders>invoice'
);

describe('what goes', () => {
  it.each<[PressKind, string, string]>([
    ['send', 'login', 'login() orders(login) user(login) invoice(orders)'],
    ['send', 'orders', 'orders() invoice(orders)'],
    ['send', 'invoice', 'invoice()'],
    ['only', 'login', 'login()'],
    ['only', 'orders', 'orders()'],
    ['start', 'invoice', 'login() orders(login) invoice(orders)'],
    ['start', 'login', 'login()'],
  ])('%s on %s', (kind, id, steps) => expect(said(SHOP, id, kind)).toBe(steps));

  it('never one that wasn’t set to follow, nor what follows that one alone', () => {
    const nodes = SHOP.nodes.map(node => (node.id === 'orders' ? request('orders', false) : node));
    expect(said({ ...SHOP, nodes }, 'login', 'send')).toBe('login() user(login)');
    // From the start the wires alone count
    expect(said({ ...SHOP, nodes }, 'invoice', 'start')).toBe(
      'login() orders(login) invoice(orders)'
    );
  });

  it('waits for both only where both are part of it', () => {
    const sheet = sheetOf(
      [request('login', false), request('cart', false), request('pay')],
      'login>pay cart>pay'
    );
    expect(said(sheet, 'login', 'send')).toBe('login() pay(login)');
    expect(said(sheet, 'pay', 'start')).toBe('login() cart() pay(login,cart)');
  });

  it('leaves out what is part of another press', () => {
    expect(said(SHOP, 'login', 'send', 'orders')).toBe('login() user(login)');
    expect(said(SHOP, 'login', 'send', 'invoice')).toBe('login() orders(login) user(login)');
  });

  it('is nothing for a node that isn’t a Request, and ends on a loop', () => {
    expect(said(SHOP, 'query', 'send')).toBe('');
    const loop = sheetOf([request('a'), request('b')], 'a>b b>a');
    expect(pressOrder(loop, 'a', 'send').map(({ id }) => id)).toEqual(['a', 'b']);
  });

  it('is said in groups of those side by side', () =>
    expect(pressGroups(pressOrder(SHOP, 'login', 'send'))).toEqual([
      ['login'],
      ['orders', 'user'],
      ['invoice'],
    ]));
});

describe('whose turn it is', () => {
  const turn = (id: string, states: Record<string, StepState>, sheet = SHOP) => {
    const order = pressOrder(SHOP, 'login', 'send');
    const steps = new Map(
      order.map(({ id: one, waitsFor }) => [one, { waitsFor, state: states[one] ?? 'waiting' }])
    );
    return turnOf(sheet, { pressed: 'login', kind: 'send', steps }, id);
  };
  const without = (wire: number) => ({
    ...SHOP,
    edges: SHOP.edges.filter((_, at) => at !== wire),
  });

  it('comes once those in front are over, and never after one that failed', () => {
    expect(turn('orders', { login: 'going' })).toBe('wait');
    expect(turn('orders', { login: 'good' })).toBe('go');
    expect(turn('invoice', { login: 'good', orders: 'going' })).toBe('wait');
    expect(turn('orders', { login: 'stopped' })).toEqual({ after: 'login' });
  });

  it('goes by the sheet as it is then', () => {
    const unwired = without(2);
    expect(turn('orders', { login: 'going' }, unwired)).toBe('wait');
    expect(turn('orders', { login: 'good' }, unwired)).toBe('leave');
    expect(turn('orders', { login: 'stopped' }, unwired)).toBe('leave');
    const gone = { ...SHOP, nodes: SHOP.nodes.filter(({ id }) => id !== 'orders') };
    expect(turn('orders', { login: 'good' }, gone)).toBe('leave');
  });
});

it('finds the nearest on each way, not one behind another', () => {
  const sheet = sheetOf(
    [request('a'), op('x'), request('b'), op('y'), request('c'), request('d')],
    'a>x x>b x>y b>y y>c d>c'
  );
  expect(requestsInFront(sheet, 'c')).toEqual(['a', 'b', 'd']);
  expect(requestsInFront(sheet, 'b')).toEqual(['a']);
  expect(requestsInFront(sheet, 'a')).toEqual([]);
});
