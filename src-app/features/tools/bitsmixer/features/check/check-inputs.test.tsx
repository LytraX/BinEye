/**
 * The Check's input rows: an input wired from an op's second output (ML-KEM
 * encapsulate's shared secret) shows its value as one from a first output does, read by that
 * port's own window (`useWiredSource`); the strip's result is the node's first output's. An error
 * of the wired output itself shows "no value".
 */
import React, { Activity } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { i18n } from '@i18n';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { nodePortHover } from '../nodes/port-hover';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useEngineStore, type StripResult } from '@/bitsmixer/stores/engine-store';
import { summaryId } from '@shared/tools/bitsmixer/projection/check';
import type { CheckMonitorNode as CheckMonitorModel } from '@shared/tools/bitsmixer/projection/sheet';
import { useCheckResults } from '@/bitsmixer/stores/check-results';
import { CheckMonitorNode, CheckMonitorView } from './check-monitor-node';
import { newRow } from './operands';
import { sameResult, useFailuresCount } from './use-failures-count';

void i18n;

// Each port's own bytes: what the engine would give a window of it
const PORTS: Record<string, Uint8Array> = {};
// A port whose answer comes later: its promise
const LATER: Record<string, Promise<Uint8Array>> = {};
// A port that failed: its error's key
const FAILS: Record<string, string> = {};
// A port made with this secret: refused to a client that doesn't name it
const COVERED: Record<string, string> = {};
const asked: string[] = [];

jest.mock('@/bitsmixer/engine/runtime', () => ({
  ...jest.requireActual('@/bitsmixer/engine/runtime'),
  runtime: new Proxy(
    {},
    {
      get: (_t, k) =>
        k === 'ensureClient'
          ? ({ shown = [] }: { shown?: readonly string[] } = {}) =>
              Promise.resolve({
                request: (node: string, port: string, _offset: number, length: number) => {
                  asked.push(`${node}.${port}`);
                  const bytes = PORTS[`${node}.${port}`];
                  const later = LATER[`${node}.${port}`];
                  const secret = COVERED[`${node}.${port}`];
                  const isRefused = secret !== undefined && !shown.includes(secret);
                  const key = isRefused ? 'engine.errors.covered' : FAILS[`${node}.${port}`];
                  if (key) return { result: Promise.reject(new BmError('op-error', key, { key })) };
                  return {
                    result: bytes
                      ? Promise.resolve({ bytes: bytes.slice(0, length), size: bytes.length })
                      : later
                        ? later.then(b => ({ bytes: b.slice(0, length), size: b.length }))
                        : new Promise(() => undefined),
                  };
                },
              })
          : () => undefined,
    }
  ),
}));

// The ops' own inputs are wired from nothing here: their values count as there
jest.mock('@/bitsmixer/stores/ports', () => ({
  ...jest.requireActual<object>('@/bitsmixer/stores/ports'),
  wireIsEmpty: () => false,
}));

// A source's state in the header (the document's links, which Jest doesn't load): not read here
jest.mock('@/bitsmixer/features/nodes/status/source-status', () => ({
  SourceStatus: () => null,
}));
jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));

// The canvas: its BaseNode needs the engine's measured layout; only the body is read here
jest.mock('@features/node-canvas/nodes/base-node', () => ({
  BaseNode: (p: { children: React.ReactNode }) => <div>{p.children}</div>,
}));
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => new Proxy({}, { get: () => () => undefined }),
  useNodeLayout: () => null,
}));

beforeAll(() => {
  registerOpTexts();
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});

beforeEach(() => {
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  for (const k of Object.keys(PORTS)) delete PORTS[k];
  for (const k of Object.keys(LATER)) delete LATER[k];
  for (const k of Object.keys(FAILS)) delete FAILS[k];
  for (const k of Object.keys(COVERED)) delete COVERED[k];
  asked.length = 0;
});

const add = (node: Parameters<ReturnType<typeof useSheetStore.getState>['addNode']>[0]) =>
  useSheetStore.getState().addNode(node, { x: 0, y: 0 });
const wire = (from: string, fromPort: string, to: string, toPort: string) =>
  expect(
    useSheetStore.getState().connect({ node: from, port: fromPort }, { node: to, port: toPort })
  ).toBe(true);

const strip = (head: Uint8Array, size: number): StripResult => ({
  head: head.slice(0, 16),
  size,
  known: size,
  state: 'done' as StripResult['state'],
});

const SECRET = Uint8Array.from({ length: 32 }, (_, i) => (i * 37 + 11) & 0xff);
const CIPHERTEXT = Uint8Array.from({ length: 1088 }, (_, i) => (i * 5 + 3) & 0xff);

/** An ML-KEM sheet: encapsulate's secret (its second output) into a, decapsulate's (its first) into b */
function sheet() {
  const enc = add({ kind: 'op', op: 'pq.mlkem.encapsulate' });
  const dec = add({ kind: 'op', op: 'pq.mlkem.decapsulate' });
  const check = add({ kind: 'monitor.check' });
  wire(enc, 'secret', check, 'a');
  wire(dec, 'secret', check, 'b');
  return { enc, dec, check };
}

function renderCheck(check: string) {
  const node = useSheetStore.getState().nodes.find(n => n.id === check);
  if (!node) throw new Error(`no node ${check}`);
  const props = {
    node,
    spacePressed: false,
    hoveredPointId: null,
    activePortKey: null,
    invalidPorts: new Set(),
    onDragStart: () => undefined,
    onConnectionMouseDown: () => undefined,
  } as unknown as React.ComponentProps<typeof CheckMonitorNode>;
  return render(<CheckMonitorNode {...props} />);
}

const valueOf = (c: HTMLElement, letter: string) =>
  c.querySelector(`[data-bm-check-input-value="${letter}"]`)?.textContent ?? null;

describe('the Check’s inputs', () => {
  it('an input from a second output shows its value, read by its own window', async () => {
    const { enc, dec, check } = sheet();
    // The strip's result is each node's first output: encapsulate's ciphertext
    PORTS[`${enc}.secret`] = SECRET;
    PORTS[`${dec}.secret`] = SECRET;
    useEngineStore.setState({
      results: { [enc]: strip(CIPHERTEXT, 1088), [dec]: strip(SECRET, 32) },
    });
    const { container } = renderCheck(check);
    await waitFor(() => expect(valueOf(container, 'a')).not.toBe(''));
    // The same words as b's, from a first output: the secret's bytes, not the ciphertext's
    expect(valueOf(container, 'a')).toBe(valueOf(container, 'b'));
    expect(valueOf(container, 'b')).not.toBe('');
    expect(asked).toContain(`${enc}.secret`);
    // b is its node's first output: its strip result, no window of its own
    expect(asked).not.toContain(`${dec}.secret`);
  });

  it('an output that failed shows no value, and one beside it that didn’t its own', async () => {
    // LEB128 decode of 01 80: its first number alone, Numbers and Rest failed
    const cut = add({ kind: 'op', op: 'bridge.leb128.decode' });
    // Of no bytes: no first number, and an empty Rest; here it has two bytes, to be seen
    const none = add({ kind: 'op', op: 'bridge.leb128.decode' });
    const check = add({ kind: 'monitor.check' });
    wire(cut, 'rest', check, 'a');
    wire(none, 'rest', check, 'b');
    FAILS[`${cut}.rest`] = 'bridge.leb128.decode.errors.cutLater';
    PORTS[`${none}.rest`] = Uint8Array.of(0x61, 0x62);
    const error = { key: 'bridge.leb128.decode.errors.noNumbers', values: {} };
    useEngineStore.setState({
      results: {
        [cut]: strip(Uint8Array.of(1), 1),
        [none]: { ...strip(new Uint8Array(), 0), state: 'error', error },
      },
    });
    const { container } = renderCheck(check);
    await waitFor(() => expect(valueOf(container, 'a')).toBe('no value'));
    await waitFor(() => expect(valueOf(container, 'b')).toMatch(/61 62/));
  });
});

describe('the Check’s failures output', () => {
  // A 32-bit unsigned number as the engine gives it
  const count = (n: number) => Uint8Array.from([0, 0, 0x20, 0, n, 0, 0, 0]);
  function Failures({ check }: { check: string }) {
    return <span data-failures>{useFailuresCount(check) ?? '…'}</span>;
  }
  const shown = (c: HTMLElement) => c.querySelector('[data-failures]')?.textContent;

  it('shows a count only beside the summary it was read for, never the last one', async () => {
    const id = summaryId('c1');
    const port = `${id}.failures`;
    PORTS[port] = count(1);
    useEngineStore.setState({
      keys: { [id]: 'k1' },
      results: { [id]: strip(Uint8Array.of(0), 1) },
    });
    const { container } = render(<Failures check="c1" />);
    await waitFor(() => expect(shown(container)).toBe('1'));
    // A new summary ("passed" now): its count isn't read yet, so none shows, not the 1 of before
    delete PORTS[port];
    let answer: (b: Uint8Array) => void = () => undefined;
    LATER[port] = new Promise(r => (answer = r));
    act(() =>
      useEngineStore.setState({
        keys: { [id]: 'k2' },
        results: { [id]: strip(Uint8Array.of(1), 1) },
      })
    );
    expect(shown(container)).toBe('…');
    // Its count read: 0
    await act(() => {
      answer(count(0));
      return Promise.resolve();
    });
    await waitFor(() => expect(shown(container)).toBe('0'));
    // The same summary again, a new object of the same key and value: the count stays, not read
    // again
    const reads = asked.length;
    act(() => useEngineStore.setState({ results: { [id]: strip(Uint8Array.of(1), 1) } }));
    expect(shown(container)).toBe('0');
    await act(() => Promise.resolve());
    expect(shown(container)).toBe('0');
    expect(asked.length).toBe(reads);
  });

  it('is read again when the page hears only then which secrets it is made with', async () => {
    const id = summaryId('c1');
    PORTS[`${id}.failures`] = count(1);
    COVERED[`${id}.failures`] = 'key';
    useEngineStore.setState({
      keys: { [id]: 'k1' },
      results: { [id]: strip(Uint8Array.of(0), 1) },
    });
    const { container } = render(<Failures check="c1" />);
    await waitFor(() => expect(asked).toHaveLength(1));
    await act(() => Promise.resolve());
    expect(shown(container)).toBe('…');
    act(() => useEngineStore.setState({ covered: { [id]: { failures: ['key'] } } }));
    await waitFor(() => expect(shown(container)).toBe('1'));
  });

  it('compares two results by their bytes, state, size and error', () => {
    const x = strip(Uint8Array.of(1, 2), 2);
    expect(sameResult(x, strip(Uint8Array.of(1, 2), 2))).toBe(true);
    expect(sameResult(x, strip(Uint8Array.of(1, 3), 2))).toBe(false);
    expect(sameResult(x, strip(Uint8Array.of(1), 2))).toBe(false);
    expect(sameResult(x, { ...x, state: 'running' })).toBe(false);
    expect(sameResult(x, undefined)).toBe(false);
    expect(sameResult(undefined, undefined)).toBe(true);
  });
});

it('what it found stays while the page shows something else, and goes with the Check', () => {
  const check = add({ kind: 'monitor.check' });
  act(() => {
    useSheetStore.getState().addCheckRow(check, newRow(['a'], { type: () => undefined }));
  });

  const Shown = ({ mode }: { mode: 'visible' | 'hidden' }) => {
    const node = useSheetStore(s => s.nodes.find(n => n.id === check)) as CheckMonitorModel;
    return (
      <Activity mode={mode}>
        {node && (
          <CheckMonitorView
            node={node}
            place="node"
            size={{ width: 480, height: 320, resizing: false }}
          />
        )}
      </Activity>
    );
  };
  const failing = () => useCheckResults.getState().failing[check];
  const { rerender } = render(<Shown mode="visible" />);
  expect(failing()).toHaveLength(1);
  rerender(<Shown mode="hidden" />);
  expect(failing()).toHaveLength(1);
  rerender(<Shown mode="visible" />);
  act(() => useSheetStore.getState().removeNode(check));
  expect(failing()).toBeUndefined();
});

it('keeps only the waiting sentence when a Check letter loses its wire', () => {
  const { check } = sheet();
  act(() => {
    const store = useSheetStore.getState();
    store.addCheckRow(check, newRow(['a'], { type: () => undefined }));
    store.disconnect({ node: check, port: 'a' });
  });
  const body = useSheetStore.getState();
  const waiting = 'Not wired: its checks wait until something is wired here again.';
  expect(nodePortHover(body, check, 'a', true)).toBe(waiting);
  expect(nodePortHover(body, check, 'a')).toContain(waiting);
});
