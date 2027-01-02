/** What the engine has of a reply: a file where it's large, which goes with the reply */
import '@i18n';
import {
  fakeRequests,
  type FakeReply,
  type FakeRequests,
} from '@shared/tools/bitsmixer/requests-test-utils';
import { runtime } from '@/bitsmixer/engine/runtime';
import { clearReplies, factsOf } from '@/bitsmixer/stores/replies';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { send } from './send';

const mockClose = jest.fn();
jest.mock('@/bitsmixer/engine/close-unread', () => ({
  closeUnread: (file: string) => Promise.resolve(mockClose(file)),
}));
jest.mock('@shared/ui/dialog-system/ask', () => ({ ask: () => Promise.resolve('once') }));

const LARGE = 'x'.repeat(64 << 10);
const COOKIE = { 'Set-Cookie': 'sid=5f0c2b7ad9e84c1b' };
let host: FakeRequests;
let answer: FakeReply;
let id: string;
const parts = () => factsOf(id).kept?.values ?? {};
const closed = () => mockClose.mock.calls.flat() as string[];

beforeEach(() => {
  jest.spyOn(runtime, 'whenSynced').mockResolvedValue();
  clearReplies();
  mockClose.mockClear();
  host = fakeRequests({ answer: () => answer });
  Object.assign(globalThis, host);
  useSheetStore.getState().reset();
  useSheetStore.getState().addNode({ kind: 'request.http' }, { x: 0, y: 0 });
  ({ id } = useSheetStore.getState().nodes[0]);
  useSheetStore.getState().editRequest(id, { address: 'https://api.example.com/' });
});
afterEach(() => void Reflect.deleteProperty(globalThis, 'bmRequests'));

it('large parts are files, until another reply or the document’s close', async () => {
  answer = { body: LARGE };
  await send(id, window);
  const first = { body: { file: 'f1' }, raw: { file: 'f2' } };
  expect(parts()).toMatchObject(first);
  answer = { body: LARGE.slice(1) };
  await send(id, window);
  // All of it is still that large, with its headers
  expect(parts()).toMatchObject({ body: { hex: expect.any(String) }, raw: { file: 'f3' } });
  expect(closed()).toEqual(['f1', 'f2']);
  clearReplies();
  await new Promise(done => setTimeout(done));
  expect(closed()).toEqual(['f1', 'f2', 'f3']);
});

it('what is covered is never a file, and is left out when it’s too large', async () => {
  answer = { body: LARGE, headers: COOKIE };
  await send(id, window);
  expect(parts()).toMatchObject({ body: { file: 'f1' }, raw: { hex: expect.any(String) } });
  answer = { body: LARGE.repeat(33), covered: ['API_KEY'] };
  await send(id, window);
  expect(parts()).not.toHaveProperty('body');
  expect(parts()).not.toHaveProperty('raw');
});

it('the files of a reply that comes after the document’s close go too', async () => {
  answer = { body: LARGE };
  const own = host.bmRequests.bind(host);
  Object.assign(globalThis, {
    bmRequests: async (call: Parameters<typeof own>[0]) => {
      if (call.op === 'file' && call.part === 'raw') clearReplies();
      return own(call);
    },
  });
  await send(id, window);
  expect(factsOf(id)).toEqual({});
  expect(closed()).toHaveLength(2);
});
