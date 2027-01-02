/** Send with others before and after it: what it says, its menu, and the choice under it */
import '@i18n';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { RequestFields } from '@shared/tools/bitsmixer/projection/request';
import type { RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { fakeRequests, type FakeReply } from '@shared/tools/bitsmixer/requests-test-utils';
import {
  openInStores,
  savedFromStores,
  sheetWith,
  type Fields,
} from '@/bitsmixer/features/document/newer-parts-test-utils';
import { useEngineStore, type StripResult } from '@/bitsmixer/stores/engine-store';
import { applyHistory, flushHistory, resetHistory } from '@/bitsmixer/stores/history';
import { clearOwn } from '@/bitsmixer/stores/own-requests';
import { clearReplies } from '@/bitsmixer/stores/replies';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { engineHas } from './engine-test-utils';
import { request, SITE, wire } from './request-sheet-test-utils';
import { requestKey } from './send';
import { SendRow } from './send-row';

jest.mock('@shared/ui/dialog-system/ask', () => ({ ask: () => Promise.resolve('always') }));

const FOLLOWS = { isAfter: true };
const SLOT = { slot: true };

const nodeOf = (id: string) =>
  useSheetStore.getState().nodes.find((n): n is RequestNode => n.id === id);
function Row({ id }: { id: string }) {
  const node = useSheetStore(s => s.nodes.find((n): n is RequestNode => n.id === id));
  return node ? (
    <section aria-label={id}>
      <SendRow node={node} />
    </section>
  ) : null;
}
const row = (id: string) => within(screen.getByRole('region', { name: id }));
const said = (id: string) => row(id).getByRole('status').textContent;
const settled = () => act(() => new Promise(resolve => setTimeout(resolve, 20)));
const click = async (element: HTMLElement) => {
  fireEvent.click(element);
  await settled();
};
const menu = async (id: string) => {
  await click(row(id).getByRole('button', { name: 'More ways to send' }));
  return screen.getAllByRole('menuitem');
};

let answers: Record<string, FakeReply>;
let host: ReturnType<typeof fakeRequests>;
const sent = () => host.sent.map(({ address }) => address.slice(SITE.length));

const show = (nodes: Fields[], wires: ReturnType<typeof wire>[]) => {
  act(() => {
    openInStores(sheetWith(nodes, wires));
    clearOwn();
    flushHistory();
    resetHistory();
  });
  return render(
    <>
      {nodes.map(({ id }) => (
        <Row key={String(id)} id={String(id)} />
      ))}
    </>
  );
};
const chain = () =>
  show(
    [request('Login'), request('Orders', FOLLOWS), request('Invoice', FOLLOWS)],
    [wire('Login', 'Orders'), wire('Orders', 'Invoice')]
  );

beforeEach(() => {
  clearReplies();
  answers = {};
  engineHas();
  useEngineStore.setState({ resultOf: () => ({}) as StripResult });
  host = fakeRequests({
    nodeValue: () => ({ value: 'T-1' }),
    answer: ({ address }) => answers[address.slice(SITE.length)] ?? {},
  });
  Object.assign(globalThis, host);
});
afterEach(() => void Reflect.deleteProperty(globalThis, 'bmRequests'));

it('has nothing more while it is alone', () => {
  show([request('Login'), request('Other')], []);
  expect(row('Login').getAllByRole('button')).toHaveLength(1);
  expect(said('Login')).toBe('Not sent yetPress Send to get the reply');
});

it('the choice is there with a request in front, one step of undo, and stays as its wire goes', async () => {
  show([request('Login'), request('Orders', SLOT)], [wire('Login', 'Orders')]);
  const choice = () => row('Orders').getByRole('button', { name: 'When to send it' });
  expect(choice()).toHaveTextContent('When I press Send');
  const before = nodeOf('Orders');
  await click(choice());
  await click(screen.getByRole('option', { name: 'After Login' }));
  expect(choice()).toHaveTextContent('After Login');
  expect(nodeOf('Orders')?.options.after).toBe(true);
  act(() => void applyHistory('undo'));
  expect(nodeOf('Orders')).toEqual(before);
  act(() => void applyHistory('redo'));
  act(() => void useSheetStore.getState().disconnect(wire('Login', 'Orders').to));
  expect(row('Orders').queryByRole('button', { name: 'When to send it' })).toBeNull();
  expect(nodeOf('Orders')?.options.after).toBe(true);
  act(() => void applyHistory('undo'));
  await click(choice());
  await click(screen.getByRole('option', { name: 'When I press Send' }));
  expect(nodeOf('Orders')?.options).not.toHaveProperty('after');
});

it('is saved only while it’s set, and the reply is still that of the same request', () => {
  const wires = [wire('Login', 'Orders')];
  const optionsOf = (isAfter: boolean) => {
    const made = request('Orders', { isAfter, slot: true });
    const sheet = sheetWith([request('Login'), made], wires);
    act(() => openInStores(sheet));
    const saved = savedFromStores(sheet).sheets[0].nodes.find(({ id }) => id === 'Orders');
    expect(saved).toEqual(made);
    return (made.request as RequestFields).options;
  };
  const [without, after] = [optionsOf(false), optionsOf(true)];
  expect(after).toEqual({ ...without, after: true });
  const node = nodeOf('Orders');
  if (!node) throw new Error('no node');
  const sheet = useSheetStore.getState();
  const plain = { ...node, options: without };
  expect(requestKey(node, sheet)).toBe(requestKey(plain, sheet));
});

it('says how many follow, and its menu sends it without them', async () => {
  chain();
  expect(said('Login')).toBe('Not sent yet2 requests follow');
  const [only, ...more] = await menu('Login');
  expect(only).toHaveTextContent('Send only this');
  expect(more).toEqual([]);
  await click(only);
  expect(sent()).toEqual(['Login']);
  expect(said('Login')).toMatch(/^200 OK2 requests follow · /);
});

it('sends from the start what it’s made from, and not what follows it', async () => {
  chain();
  const [only, start] = await menu('Orders');
  expect([only, start].map(item => item.textContent)).toEqual([
    'Send only this',
    'Send from the start',
  ]);
  await click(start);
  expect(sent()).toEqual(['Login', 'Orders']);
});

const going = () => {
  let arrive: () => void = () => undefined;
  return { until: new Promise<void>(done => (arrive = done)), arrive: () => arrive() };
};

it('the one that waits says for which, and its Cancel takes it out with what comes after it', async () => {
  const { until, arrive } = going();
  answers.Login = { until };
  chain();
  const send = row('Login').getByRole('button', { name: 'Send' });
  send.focus();
  await click(send);
  expect(said('Orders')).toBe('Waiting for LoginNot sent yet');
  expect(said('Invoice')).toBe('Waiting for OrdersNot sent yet');
  // The same button, which keeps the focus, and no second press
  expect(send).toHaveFocus();
  expect(send).toHaveTextContent('Cancel');
  await click(row('Orders').getByRole('button', { name: 'Cancel' }));
  expect(said('Orders')).toBe('CancelledNothing was sent · 1 request follows');
  expect(said('Invoice')).toBe('Not sent: Orders was cancelledNothing was sent');
  arrive();
  await settled();
  expect(sent()).toEqual(['Login']);
  expect(row('Login').getByRole('button', { name: 'Send' })).toBe(send);
});

it('the one that was pressed has Cancel until all of it is over, and says what is left', async () => {
  const { until } = going();
  answers.Orders = { until };
  chain();
  await click(row('Login').getByRole('button', { name: 'Send' }));
  expect(sent()).toEqual(['Login', 'Orders']);
  expect(said('Login')).toBe('200 OK2 requests still to come');
  await click(row('Login').getByRole('button', { name: 'Cancel' }));
  expect(said('Login')).toMatch(/^200 OK2 requests follow/);
  expect(said('Orders')).toMatch(/^Cancelled/);
  expect(said('Invoice')).toBe('CancelledNothing was sent');
});

it('says by name what stopped it, and the reply before it stays', async () => {
  chain();
  await click(row('Login').getByRole('button', { name: 'Send' }));
  answers.Login = { status: 401 };
  await click(row('Login').getByRole('button', { name: 'Send' }));
  expect(said('Orders')).toMatch(/^Not sent: Login answered 401Earlier reply: /);
  expect(said('Invoice')).toMatch(/^Not sent: Login answered 401Earlier reply: /);
});

it('where no host sends, the choice is there and no menu', () => {
  Reflect.deleteProperty(globalThis, 'bmRequests');
  chain();
  expect(row('Login').getAllByRole('button')).toHaveLength(1);
  expect(said('Login')).toBe('Not sent yetOnly the desktop app can send it');
  expect(row('Orders').getByRole('button', { name: 'When to send it' })).toHaveTextContent(
    'After Login'
  );
});
