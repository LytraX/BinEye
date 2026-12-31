/**
 * An op with several outputs whose one output failed on its own: that one's strip says why, and the
 * others keep their values, whichever output it is.
 */
import '@i18n';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { registerOpTexts, specOf } from '@shared/tools/bitsmixer/ops';
import { converterId } from '@shared/tools/bitsmixer/projection/converters';
import { recordJsonId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { useEngineStore, type StripResult } from '@/bitsmixer/stores/engine-store';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { ResultStrip } from './result-strip';

const mockRequest = jest.fn();
jest.mock('@/bitsmixer/engine/runtime', () => ({
  ...jest.requireActual<object>('@/bitsmixer/engine/runtime'),
  runtime: { ensureClient: () => Promise.resolve({ request: mockRequest }), run: jest.fn() },
}));

const mockMissing = jest.fn<string | null, []>(() => null);
jest.mock('@/bitsmixer/stores/ports', () => ({
  ...jest.requireActual<object>('@/bitsmixer/stores/ports'),
  missingInput: () => mockMissing(),
}));

const JWT = 'token.jwt.decode';
const LEB = 'bridge.leb128.decode';
const utf8 = (s: string) => new TextEncoder().encode(s);
const failed = (key: string, node?: string) => ({
  head: new Uint8Array(0),
  size: null,
  known: 0,
  state: 'error' as const,
  error: { key, values: {}, ...(node ? { node } : {}) },
});

/**
 * A node of the op whose first output is `first`; `ports`: what the engine gives for the others;
 * `instance`: the sheet is open from it
 */
function strips(
  op: string,
  first: StripResult | null,
  ports: Record<string, unknown>,
  instance?: string
) {
  cleanup();
  const id = useSheetStore.getState().addNode({ kind: 'op', op }, { x: 0, y: 0 });
  // Set after the node is made: the sheet of an instance can't be changed
  if (instance)
    useOpenChain.setState({
      levels: [{ chain: { id: 'a.b.c', hash: 'sha256:0' }, instance, sourceIds: new Map() }],
    });
  useEngineStore.getState().setKeys({ [id]: 'k1' });
  if (first) useEngineStore.getState().setResult(id, { ...first, key: 'k1' });
  mockRequest.mockImplementation((_node: string, port: string) => {
    const answer = ports[port];
    return {
      result: ArrayBuffer.isView(answer)
        ? Promise.resolve({ bytes: answer, size: answer.byteLength, state: 'done' })
        : answer instanceof Error
          ? Promise.reject(answer)
          : new Promise(() => undefined),
      cancel: jest.fn(),
    };
  });
  const outputs = specOf(op)?.outputs ?? [];
  const { container } = render(
    <>
      {outputs.map((o, i) => (
        <ResultStrip key={o.id} nodeId={id} opId={op} {...(i ? { port: o.id } : {})} />
      ))}
    </>
  );
  return {
    id,
    text: (port: string) =>
      container.querySelector(`[data-bm-result-port="${port}"]`)?.textContent ?? null,
    isOld: (port: string) =>
      container.querySelector(`[data-bm-result-port="${port}"][data-bm-old]`) !== null,
  };
}

const own = (key: string, node?: string) => new BmError('op-error', key, { key, values: {}, node });
const value = (head: Uint8Array): StripResult => ({
  head,
  size: head.length,
  known: head.length,
  state: 'done',
});

beforeAll(() => registerOpTexts());
beforeEach(() => {
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  mockRequest.mockReset();
  mockMissing.mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  useOpenChain.setState({ levels: [] });
});

describe('the strip of one output of several', () => {
  it('says its own error when it alone failed', async () => {
    const s = strips(JWT, value(utf8('{"alg":"none"}')), {
      payload: own('token.jwt.decode.errors.payloadNotJson'),
    });
    await waitFor(() => expect(s.text('payload')).toMatch(/JSON/));
    expect(s.text('payload')).not.toContain('working');
  });

  it('says it inside an open instance too, where the engine names the node by its path', async () => {
    const s = strips(
      JWT,
      value(utf8('{}')),
      { payload: own('token.jwt.decode.errors.payloadNotJson', 'i1/n1') },
      'i1'
    );
    expect(s.id).toBe('n1');
    await waitFor(() => expect(s.text('payload')).toMatch(/JSON/));
    expect(s.text('payload')).not.toContain('n1');
  });

  it('keeps its value when the first output alone failed', async () => {
    const s = strips(LEB, failed('bridge.leb128.decode.errors.noNumbers'), {
      rest: utf8('ab'),
    });
    expect(s.text('first')).toMatch(/There are no bytes/);
    await waitFor(() => expect(s.text('rest')).toContain('61 62'));
  });

  it('says the node’s error when the whole node failed, and an upstream one as such', async () => {
    const key = 'token.jwt.decode.errors.payloadNotJson';
    const s = strips(JWT, failed(key), { payload: own(key) });
    await waitFor(() => expect(mockRequest).toHaveBeenCalled());
    expect(s.text('payload')).toMatch(/JSON/);

    mockRequest.mockClear();
    const other = strips(JWT, failed('engine.errors.ioError', 'n99'), {});
    expect(other.text('payload')).toContain('n99');
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('drops an old error with the other’s, when both failed and the next value takes long', async () => {
    const key = 'token.jwt.decode.errors.payloadNotJson';
    const s = strips(JWT, failed(key), { payload: own(key) });
    await waitFor(() => expect(mockRequest).toHaveBeenCalled());
    mockRequest.mockReturnValue({ result: new Promise(() => undefined), cancel: jest.fn() });
    const both = () => ['header', 'payload'].map(port => /working/.test(s.text(port) ?? ''));
    expect(both()).toEqual([false, false]);
    act(() => useEngineStore.getState().setKeys({ [s.id]: 'k2' }));
    expect(both()).toEqual([false, false]);
    const isOld = () => ['header', 'payload'].map(port => s.isOld(port));
    expect(isOld()).toEqual([false, false]);
    const seen = new Set<string>();
    const timeout = 3000;
    await waitFor(
      () => {
        seen.add(String([...both(), ...isOld()]));
        expect(both()).toEqual([true, true]);
      },
      { timeout }
    );
    // As it was, then shown as old, then gone
    expect(seen).toContain('false,false,true,true');
    expect([...seen].at(-1)).toBe('true,true,false,false');
    // One that comes again is said again
    act(() => useEngineStore.getState().setResult(s.id, { ...failed(key), key: 'k2' }));
    expect(both()[0]).toBe(false);
  });

  it('works while its value is on its way', async () => {
    const s = strips(LEB, value(new Uint8Array([0, 0, 8, 0, 5])), {});
    await act(async () => {
      await Promise.resolve();
    });
    expect(s.text('rest')).toContain('working');
    expect(strips(LEB, null, {}).text('rest')).toContain('working');
  });

  it('gives Decode image’s error two lines, as it says where the damage is', () => {
    const DECODE = 'image.file.decode';
    cleanup();
    const id = useSheetStore.getState().addNode({ kind: 'op', op: DECODE }, { x: 0, y: 0 });
    useEngineStore.getState().setResult(id, failed(`${DECODE}.errors.endsInRow`));
    const { container } = render(<ResultStrip nodeId={id} opId={DECODE} errorOnTwoLines />);
    expect(container.querySelector('[data-bm-two-lines]')).toHaveTextContent(
      'The data ends in row'
    );
  });

  it('gives a converter’s error two lines, on any node', () => {
    cleanup();
    const id = useSheetStore.getState().addNode({ kind: 'op', op: LEB }, { x: 0, y: 0 });
    const at = converterId({ node: id, port: 'in' });
    useEngineStore.getState().setResult(id, failed('image.file.decode.errors.notPicture', at));
    const { container } = render(<ResultStrip nodeId={id} opId={LEB} />);
    expect(container.querySelector('[data-bm-strip-converter-error]')).toHaveAttribute(
      'data-bm-two-lines'
    );
  });

  it('gives a chain’s error two lines, as it starts with where in the chain it is', () => {
    cleanup();
    const id = 'n1';
    const raw = { id, type: 'chain', x: 0, y: 0, chain: 'ch-1', hash: 'h', params: {} };
    const definition = { id: 'ch-1', hash: 'h', card: { name: 'Pictures' }, params: [], sheet: {} };
    const node = { kind: 'chain', id, x: 0, y: 0, raw, definition, params: {} };
    useSheetStore.setState({ nodes: [node as never], edges: [] });
    useEngineStore.getState().setResult(id, failed('image.file.decode.errors.endsInRow'));
    const { container } = render(<ResultStrip nodeId={id} errorOnTwoLines />);
    expect(container.querySelector('[data-bm-two-lines]')).toHaveTextContent(
      'The data ends in row'
    );
  });

  it('names the node it waits for only while that node is there', () => {
    const s = strips(LEB, null, {});
    const other = useSheetStore.getState().addNode({ kind: 'op', op: LEB }, { x: 0, y: 0 });
    const waiting = (on: string) =>
      act(() =>
        useEngineStore.setState({ status: { [s.id]: { state: 'waiting', waitingOn: on } } })
      );
    waiting(other);
    expect(s.text('first')).toMatch(/waiting for LEB128 decode$/);
    waiting('gone');
    expect(s.text('first')).toBe('working…');
    act(() => useEngineStore.getState().setResult(s.id, { ...value(utf8('ab')), key: 'k1' }));
    expect(s.text('first')).not.toContain('waiting for');
    expect(s.text('first')).toMatch(/working…$/);
  });

  it('says that it works, not that it waits for itself, while a step of its own runs', () => {
    const s = strips(LEB, null, {});
    act(() =>
      useEngineStore.setState({
        status: {
          [s.id]: { state: 'waiting', waitingOn: converterId({ node: s.id, port: 'in' }) },
        },
      })
    );
    expect(s.text('first')).toBe('working…');
  });

  it('says what a working node says while a cancelled one works for a node behind it', () => {
    const none: StripResult = { head: new Uint8Array(0), size: null, known: 0, state: 'cancelled' };
    const s = strips(LEB, none, {});
    const says = (cancelled: boolean, state: 'running' | 'cancelled') => {
      act(() => {
        const engine = useEngineStore.getState();
        engine.setCancelled([s.id], cancelled);
        useEngineStore.setState({ status: { [s.id]: { state } } });
      });
      return s.text(specOf(LEB)?.outputs[0].id ?? '');
    };
    const working = says(false, 'running');
    expect(working).toBe('working…');
    expect(says(true, 'cancelled')).toBe('CancelledRun');
    expect(says(true, 'running')).toBe(working);
    expect(says(true, 'cancelled')).toBe('CancelledRun');
  });

  it('waits for its input', () => {
    mockMissing.mockReturnValue('in');
    expect(strips(LEB, null, {}).text('rest')).toBe('no input');
  });
});

it('draws its note after a number too, and none in an error’s place', () => {
  const id = useSheetStore.getState().addNode({ kind: 'op', op: LEB }, { x: 0, y: 0 });
  useEngineStore.getState().setKeys({ [id]: 'k1' });
  useEngineStore.getState().setResult(id, { ...value(new Uint8Array([0, 0, 8, 0, 6])), key: 'k1' });
  const { container } = render(
    <ResultStrip nodeId={id} opId={LEB} type="number" note={<i>turn right by 90°</i>} />
  );
  expect(container.textContent).toMatch(/6.*turn right by 90°$/);
  act(() =>
    useEngineStore
      .getState()
      .setResult(id, { ...failed('bridge.leb128.decode.errors.noNumbers'), key: 'k1' })
  );
  expect(container.textContent).not.toContain('turn right');
});

it('says a whole record in the words it’s given, and one cut short as any record', async () => {
  const json = utf8('{"left":244}');
  const words = async (size: number) => {
    cleanup();
    const id = useSheetStore.getState().addNode({ kind: 'op', op: JWT }, { x: 0, y: 0 });
    useEngineStore.getState().setKeys({ [id]: 'k1', [recordJsonId(id, 'header')]: 'k1' });
    useEngineStore.getState().setResult(id, { ...value(json), key: 'k1' });
    mockRequest.mockReturnValue({
      result: Promise.resolve({ bytes: json, size, state: 'done' }),
      cancel: jest.fn(),
    });
    const { container } = render(
      <ResultStrip nodeId={id} opId={JWT} type="record" recordText={text => `at ${text}`} />
    );
    await act(() => new Promise(done => setTimeout(done, 20)));
    expect(container.textContent).toContain('244');
    return container.querySelector('[data-bm-record-words]')?.textContent;
  };
  expect(await words(json.length)).toBe('at {"left":244}');
  expect(await words(5000)).toBeUndefined();
});
