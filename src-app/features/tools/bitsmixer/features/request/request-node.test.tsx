/** The Request node: only a press of Send sends, and what the node says of it */
import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { newRequest, type RequestFields } from '@shared/tools/bitsmixer/projection/request';
import type { RequestNode as RequestModel } from '@shared/tools/bitsmixer/projection/sheet';
import {
  fakeRequests,
  type FakeReply,
  type FakeRequests,
} from '@shared/tools/bitsmixer/requests-test-utils';
import type { RequestsHost } from '@shared/tools/bitsmixer/requests';
import type { BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import { applyHistory, flushHistory, resetHistory } from '@/bitsmixer/stores/history';
import { clearReplies, factsOf } from '@/bitsmixer/stores/replies';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { RequestNode } from './request-node';
import { holdsText } from './request-words';

jest.mock('@/bitsmixer/features/nodes/bm-node-frame', () => ({
  BmNodeFrame: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@/bitsmixer/features/nodes/result-strip', () => ({ ResultStrip: () => null }));
const mockAsk = jest.fn();
jest.mock('@shared/ui/dialog-system/ask', () => ({ ask: (...a: unknown[]) => mockAsk(...a) }));

const page: RequestsHost = globalThis;
let host: FakeRequests;
let answer: FakeReply;

function Shown() {
  const node = useSheetStore(s => s.nodes.find((n): n is RequestModel => n.kind === 'request'));
  const props = { node } as BmNodeProps<RequestModel>;
  return node ? <RequestNode {...props} /> : null;
}

const idOf = (): string => useSheetStore.getState().nodes[0].id;
const edit = (fields: Partial<RequestFields>) =>
  act(() => useSheetStore.getState().editRequest(idOf(), fields));
const settled = () => act(() => new Promise(resolve => setTimeout(resolve, 0)));
const press = async (name: 'Send' | 'Cancel') => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settled();
};
const said = () => screen.getByRole('status').textContent;

beforeEach(() => {
  answer = { body: '{"ok":true}', headers: { 'Content-Type': 'application/json' } };
  host = fakeRequests({ answer: () => answer });
  page.bmRequests = call => host.bmRequests(call);
  mockAsk.mockReset().mockResolvedValue('once');
  act(() => {
    clearReplies();
    useSheetStore.getState().reset();
    useSheetStore.getState().addNode({ kind: 'request' }, { x: 0, y: 0 });
    flushHistory();
    resetHistory();
  });
});
afterEach(() => {
  delete page.bmRequests;
});

describe('sending', () => {
  test('only a press of Send does it', async () => {
    const shown = render(<Shown />);
    const address = screen.getByRole('textbox', { name: 'Address' });
    fireEvent.focus(address);
    fireEvent.input(address, { target: { value: 'https://api.example.com/items' } });
    fireEvent.keyDown(address, { key: 'Enter' });
    fireEvent.blur(address);
    edit({ method: 'POST', body: { ...newRequest().body, kind: 'text', text: '{}' } });
    act(() => {
      flushHistory();
      applyHistory('undo');
      applyHistory('redo');
    });
    shown.unmount();
    render(<Shown />);
    await settled();
    expect(mockAsk).not.toHaveBeenCalled();
    expect(host.questions).toEqual([]);

    await press('Send');
    expect(host.sent).toHaveLength(1);
    expect(host.sent[0]).toMatchObject({
      method: 'POST',
      address: 'https://api.example.com/items',
    });
    expect(said()).toMatch(/^200 .*11 B · Today/);
  });

  test('a question that is cancelled leaves all as it was', async () => {
    edit({ address: 'https://api.example.com/items' });
    mockAsk.mockResolvedValue(null);
    render(<Shown />);
    await press('Send');
    expect(host.sent).toEqual([]);
    expect(factsOf(idOf())).toEqual({});
    expect(said()).toBe('Not sent yetPress Send to get the reply');
  });

  test('cancelled under way, and a reply that is there stays', async () => {
    edit({ address: 'https://api.example.com/items' });
    render(<Shown />);
    await press('Send');
    answer = { until: new Promise(() => undefined) };
    await press('Send');
    await press('Cancel');
    expect(said()).toMatch(/^Cancelled.*from before: Today/);
    expect(factsOf(idOf()).kept?.reply.status).toBe(200);
  });

  test('a request that changed after its reply says so, until it is as it was', async () => {
    edit({ address: 'https://api.example.com/items' });
    render(<Shown />);
    await press('Send');
    edit({ method: 'DELETE' });
    expect(said()).toBe('200 OKThe request changed after this reply');
    edit({ method: 'GET' });
    expect(said()).toMatch(/Today/);
  });

  test('without an address Send says why it is off', async () => {
    render(<Shown />);
    await press('Send');
    expect(said()).toBe('Not sent yetType an address first');
    expect(host.questions).toEqual([]);
  });
});

test('what goes with the address, in a few words', () => {
  const fields: RequestFields = {
    ...newRequest(),
    address: 'https://api.example.com/?a=1&b=2&c=3',
    signIn: { ...newRequest().signIn, kind: 'bearer' },
    headers: [
      { name: 'If-Match', value: '1' },
      { name: 'X-Trace', value: '1', off: true },
    ],
    body: { ...newRequest().body, kind: 'text', text: '{"é":1}' },
  };
  expect(holdsText(newRequest(), () => false)).toBe('No parameters, headers or body');
  expect(holdsText(fields, () => false)).toBe('3 parameters · Bearer · 1 header · JSON, 8 B');
  expect(holdsText(fields, port => port === 'body')).toBe(
    '3 parameters · Bearer · 1 header · Body from a wire'
  );
});
