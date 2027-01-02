/** Presses of Send where the model test can't look: the questions, and another document */
import '@i18n';
import { newRequest } from '@shared/tools/bitsmixer/projection/request';
import { fakeRequests, type FakeReply } from '@shared/tools/bitsmixer/requests-test-utils';
import { templatePortId } from '@shared/tools/bitsmixer/projection/template';
import {
  openInStores,
  sheetWith,
  xy,
  type Fields,
} from '@/bitsmixer/features/document/newer-parts-test-utils';
import { useEngineStore, type StripResult } from '@/bitsmixer/stores/engine-store';
import { clearOwn } from '@/bitsmixer/stores/own-requests';
import { usePresses } from '@/bitsmixer/stores/presses';
import { clearReplies, factsOf, useReplies } from '@/bitsmixer/stores/replies';
import { engineHas } from './engine-test-utils';
import { press } from './press';

const mockAsk = jest.fn<Promise<'once' | 'always' | null>, [{ window: Window }]>();
jest.mock('@shared/ui/dialog-system/ask', () => ({
  ask: (asked: { window: Window }) => mockAsk(asked),
}));

const SITE = 'https://api.example.com/';
const request = (id: string, isAfter = false): Fields => ({
  ...{ id, type: 'request.http', kindVersion: 1, ...xy, name: id },
  request: {
    ...newRequest(),
    address: SITE + id,
    headers: isAfter ? [{ name: 'X-Token', value: '{{token}}' }] : [],
    options: { ...newRequest().options, ...(isAfter && { after: true }) },
  },
});
const wire = (from: string, to: string) => ({
  from: { node: from, port: 'out' },
  to: { node: to, port: templatePortId('token') },
});
/** Two side by side after a Login, and one more after the second */
const SHEET = () =>
  sheetWith(
    [request('Login'), request('Details', true), request('Orders', true), request('Invoice', true)],
    [wire('Login', 'Details'), wire('Login', 'Orders'), wire('Orders', 'Invoice')]
  );

let answers: Record<string, FakeReply>;
let host: ReturnType<typeof fakeRequests>;
const sent = () => host.sent.map(({ address }) => address.slice(SITE.length));

beforeEach(() => {
  clearReplies();
  answers = {};
  mockAsk.mockReset().mockResolvedValue('once');
  engineHas();
  useEngineStore.setState({ resultOf: () => ({}) as StripResult });
  host = fakeRequests({
    nodeValue: () => ({ value: 'T-1' }),
    answer: ({ address }) => answers[address.slice(SITE.length)] ?? {},
  });
  Object.assign(globalThis, host);
  openInStores(SHEET());
  clearOwn();
});
afterEach(() => void Reflect.deleteProperty(globalThis, 'bmRequests'));

it('asks in the window of the press, one after the other, and not for what was settled by then', async () => {
  let open = 0;
  mockAsk.mockImplementation(async () => {
    expect(++open).toBe(1);
    await new Promise(done => setTimeout(done));
    open--;
    return mockAsk.mock.calls.length === 2 ? 'always' : 'once';
  });
  const other = { closed: false } as Window;
  await press('Login', 'send', other);
  expect(sent()).toEqual(['Login', 'Details', 'Orders', 'Invoice']);
  // Login's, and that of the first of the two: the second was allowed with it, and what follows
  expect(mockAsk).toHaveBeenCalledTimes(2);
  expect(mockAsk.mock.calls.map(([{ window: one }]) => one)).toEqual([other, other]);
});

it('a no stops what comes after it, and not the one beside it', async () => {
  mockAsk.mockResolvedValueOnce('once').mockResolvedValueOnce('once').mockResolvedValueOnce(null);
  await press('Login', 'send', window);
  expect(sent()).toEqual(['Login', 'Details']);
  expect(factsOf('Orders')).toEqual({});
  expect(factsOf('Invoice')).toEqual({ notSent: { why: 'notSent', name: 'Orders' } });
});

it('an answer of 400 or more is told by all that come after it, until the next press', async () => {
  answers.Login = { status: 401 };
  await press('Login', 'send', window);
  expect(factsOf('Invoice').notSent).toEqual({ why: 'status', name: 'Login', status: 401 });
  // The next press takes it away
  answers.Login = {};
  await press('Login', 'send', window);
  expect(factsOf('Invoice').notSent).toBeUndefined();
  expect(sent().slice(1)).toEqual(['Login', 'Details', 'Orders', 'Invoice']);
});

it('another document has nothing of it', async () => {
  let arrive: () => void = () => undefined;
  answers.Login = { until: new Promise<void>(done => (arrive = done)) };
  const over = press('Login', 'send', window);
  await new Promise(done => setTimeout(done));
  expect(usePresses.getState().byNode.Login.left).toBe(3);
  clearReplies();
  openInStores(SHEET());
  arrive();
  await over;
  await new Promise(done => setTimeout(done));
  expect(sent()).toEqual(['Login']);
  expect(useReplies.getState().byNode).toEqual({});
  expect(usePresses.getState().byNode).toEqual({});
});
