import '@i18n';
import i18n from 'i18next';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { DiffMonitorNode as DiffModel } from '@shared/tools/bitsmixer/projection/sheet';
import {
  monitorSaveBlocked,
  useMonitorTexts,
  type MonitorText,
} from '@/bitsmixer/features/save/save-monitor';
import { SaveValueChanged } from '@/bitsmixer/features/save/save-value';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import {
  DiffMonitorNode,
  DiffMonitorView,
  diffFoldWords,
  missingSideOf,
  untilAnswer,
} from './diff-monitor-node';

jest.mock('@/bitsmixer/features/nodes/bm-node-frame', () => ({
  BmNodeFrame: ({ children, title }: { children: ReactNode; title: string }) => (
    <>
      <header>{title}</header>
      {children}
    </>
  ),
}));
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => new Proxy({}, { get: () => () => undefined }),
  useNodeLayout: () => null,
}));
jest.mock('@/bitsmixer/features/document/links', () => ({}));
// The engine's client, when a test gives one: else nothing ever answers
let CLIENT: unknown = null;
/** Where the engine stops: said of the ops whose id has it */
let STOPS_AT: string | null = null;
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: new Proxy(
    {},
    {
      get: (_t, k) =>
        k === 'stopOf'
          ? (id: string) =>
              STOPS_AT !== null && id.endsWith(STOPS_AT)
                ? { key: 'nodes.stopsEngine', values: {}, node: id }
                : null
          : k === 'ensureClient' && CLIENT
            ? () => Promise.resolve(CLIENT)
            : () => new Promise(() => undefined),
    }
  ),
}));

beforeAll(() => registerOpTexts());

it('groups identical rows and unchanged lines while keeping the singular labels', () => {
  const words = diffFoldWords(i18n.getFixedT('en'), count => count.toLocaleString('en'));
  expect(words.identical(96114)).toBe('⋯ 96,114 identical rows');
  expect(words.unchanged(1214)).toBe('⋯ 1,214 unchanged lines');
  expect(words.identical(1)).toBe('⋯ 1 identical row');
  expect(words.unchanged(1)).toBe('⋯ 1 unchanged line');
});

beforeEach(() => {
  window.matchMedia ??= ((query: string) => ({
    media: query,
    matches: true,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  })) as unknown as typeof window.matchMedia;
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  CLIENT = null;
  STOPS_AT = null;
});

function addDiff(): string {
  return useSheetStore.getState().addNode({ kind: 'monitor.diff' }, { x: 0, y: 0 });
}

const model = (id: string) => useSheetStore.getState().nodes.find(n => n.id === id) as DiffModel;

function propsOf(id: string) {
  return {
    node: model(id),
    nodeId: id,
    spacePressed: false,
    hoveredPointId: null,
    activePortKey: null,
    invalidPorts: new Set(),
    onDragStart: () => undefined,
    onConnectionMouseDown: () => undefined,
  } as unknown as React.ComponentProps<typeof DiffMonitorNode>;
}

function renderDiff(id: string) {
  const view = render(<DiffMonitorNode {...propsOf(id)} />);
  const update = () => view.rerender(<DiffMonitorNode {...propsOf(id)} />);
  return { ...view, update };
}

describe('the Diff monitor’s node', () => {
  it('opens wider than a Text view, with all its options off', () => {
    const n = model(addDiff());
    expect(n).toMatchObject({
      width: 840,
      height: 380,
      ignoreWhitespace: false,
      ignoreCase: false,
      compareLineEndings: false,
    });
    expect(n.mode).toBeUndefined();
  });

  it('asks for its values, side by side with its outputs', () => {
    const id = addDiff();
    const { container, update } = renderDiff(id);
    expect(screen.getByText('Wire two values into A and B')).toBeTruthy();
    const a = container.querySelector('[data-bm-diff-side="a"]') as HTMLElement;
    const b = container.querySelector('[data-bm-diff-side="b"]') as HTMLElement;
    expect(within(a).getByText('same')).toBeTruthy();
    expect(within(b).getByText('changes')).toBeTruthy();
    expect(a.querySelector('[data-bm-diff-output="same"]')?.textContent).toBe('…');
    // One side wired: the other one is asked for
    const input = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
    act(() => {
      useSheetStore.getState().connect({ node: input, port: 'out' }, { node: id, port: 'a' });
    });
    update();
    expect(screen.getByText('Wire a value into B too')).toBeTruthy();
    // Its chip says its own mode with a side unwired: Lines by default, Bytes once picked
    const chip = () => document.querySelector('[data-bm-check-chip="diff-mode"]')?.textContent;
    expect(chip()).toBe('Lines');
    act(() => useSheetStore.getState().setDiffView(id, { mode: 'bytes' }));
    update();
    expect(chip()).toBe('Bytes');
  });

  it('keeps its outputs quiet while one side is wired, also after the other’s wire went', async () => {
    jest.useFakeTimers();
    try {
      // The engine has no op of a Diff that doesn't run
      const request = jest.fn((node: string) => ({
        cancel: () => undefined,
        result: Promise.reject(
          new BmError('op-error', node, {
            key: 'engine.errors.graphUnknownNode',
            values: { node },
            node,
          })
        ),
      }));
      CLIENT = { request };
      const sheet = useSheetStore.getState();
      const id = addDiff();
      const bytes = sheet.addNode({ kind: 'op', op: 'generate.fill.pattern' }, { x: 0, y: 0 });
      sheet.connect({ node: bytes, port: 'out' }, { node: id, port: 'a' });
      const { container } = renderDiff(id);
      const outputs = () =>
        [...container.querySelectorAll('[data-bm-diff-output]')].map(el => el.textContent);
      const wait = () => act(() => jest.advanceTimersByTimeAsync(6000));
      await wait();
      expect(request).not.toHaveBeenCalled();
      expect(outputs()).toEqual(['…', '…', expect.any(String)]);

      act(() => void sheet.connect({ node: bytes, port: 'out' }, { node: id, port: 'b' }));
      await act(() => jest.advanceTimersByTimeAsync(300));
      expect(request).toHaveBeenCalled();
      act(() => sheet.disconnect({ node: id, port: 'b' }));
      await wait();
      expect(outputs().join()).not.toMatch(/node|~/);
    } finally {
      jest.useRealTimers();
    }
  });

  it('compares an output that has its value when its node’s first output failed', () => {
    const sheet = useSheetStore.getState();
    const id = addDiff();
    const bytes = sheet.addNode({ kind: 'op', op: 'generate.fill.pattern' }, { x: 0, y: 0 });
    const leb = sheet.addNode({ kind: 'op', op: 'bridge.leb128.decode' }, { x: 0, y: 0 });
    sheet.connect({ node: bytes, port: 'out' }, { node: leb, port: 'in' });
    sheet.connect({ node: leb, port: 'rest' }, { node: id, port: 'a' });
    sheet.connect({ node: bytes, port: 'out' }, { node: id, port: 'b' });
    const failed = { head: new Uint8Array(0), size: null, known: 0, state: 'error' as const };
    const error = { key: 'bridge.leb128.decode.errors.noNumbers', values: {} };
    act(() => useEngineStore.getState().setResult(leb, { ...failed, error }));
    renderDiff(id);
    expect(screen.getByText('Comparing…')).toBeTruthy();
    // An error upstream stopped them all
    const upstream = { ...error, node: bytes };
    act(() => useEngineStore.getState().setResult(leb, { ...failed, error: upstream }));
    expect(screen.queryByText('Comparing…')).toBeNull();
  });

  it('says which side has no value when its source has none', () => {
    const id = addDiff();
    const { update } = renderDiff(id);
    // Two File nodes with no file chosen: wired, yet without a value
    for (const side of ['a', 'b']) {
      const file = useSheetStore.getState().addNode({ kind: 'file' }, { x: 0, y: 0 });
      act(() => {
        useSheetStore.getState().connect({ node: file, port: 'out' }, { node: id, port: side });
      });
    }
    update();
    expect(screen.getByText('A has no value')).toBeTruthy();
    expect(screen.queryByText('Comparing…')).toBeNull();
  });

  it('has previous and next as plain icons, no hover words, greyed with no changes', () => {
    renderDiff(addDiff());
    for (const name of ['Previous change', 'Next change', 'Options']) {
      const button = screen.getByRole('button', { name });
      expect(button.getAttribute('title')).toBeNull();
      expect(button.querySelector('[data-hint]')).toBeNull();
    }
    expect(screen.getByRole('button', { name: 'Previous change' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next change' })).toBeDisabled();
  });

  it('opens its options from ⋯, sets one, and closes on a second press', () => {
    const id = addDiff();
    const { update } = renderDiff(id);
    const more = screen.getByRole('button', { name: 'Options' });
    fireEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    const items = screen.getAllByRole('menuitemcheckbox');
    expect(items.map(i => i.textContent)).toEqual([
      'Ignore white space',
      'Ignore case',
      'Compare line endings',
    ]);
    expect(items.map(i => i.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false']);
    fireEvent.click(items[2]);
    expect(model(id).compareLineEndings).toBe(true);
    update();
    fireEvent.click(more);
    expect(
      screen.getAllByRole('menuitemcheckbox').map(i => i.getAttribute('aria-checked'))
    ).toEqual(['false', 'false', 'true']);
    fireEvent.click(more);
    expect(screen.queryAllByRole('menuitemcheckbox')).toHaveLength(0);
  });

  it('says … for its mode only while it is being found, not beside Cancelled', () => {
    const id = addDiff();
    const { update } = renderDiff(id);
    // Bytes on both sides: Auto detects whether they're text
    for (const side of ['a', 'b']) {
      const sheet = useSheetStore.getState();
      const from = sheet.addNode({ kind: 'op', op: 'text.encoding.encode' }, { x: 0, y: 0 });
      const input = sheet.addNode({ kind: 'input' }, { x: 0, y: 0 });
      act(() => {
        sheet.connect({ node: input, port: 'out' }, { node: from, port: 'in' });
        sheet.connect({ node: from, port: 'out' }, { node: id, port: side });
      });
    }
    update();
    const chip = () => document.querySelector('[data-bm-check-chip="diff-mode"]')?.textContent;
    expect(chip()).toBe('…');
    act(() => useEngineStore.getState().setCancelled([id], true));
    expect(document.querySelector('[data-bm-diff-monitor]')?.textContent).not.toContain('…');
    act(() => useEngineStore.getState().setCancelled([id], false));
    expect(chip()).toBe('…');
  });

  it('says Cancelled when it or a side’s source is cancelled, and stops saying it on Run', () => {
    const id = addDiff();
    const { update } = renderDiff(id);
    const inputs = ['a', 'b'].map(side => {
      const input = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
      act(() => {
        useSheetStore.getState().connect({ node: input, port: 'out' }, { node: id, port: side });
      });
      return input;
    });
    update();
    expect(screen.queryByText('Cancelled')).toBeNull();
    // Its own cancel, and a source's (which cancels what waits on it, the Diff too)
    for (const cancelled of [[id], [inputs[1], id]]) {
      act(() => useEngineStore.getState().setCancelled(cancelled, true));
      // In its body, and as its outputs' values, quiet
      expect(screen.getAllByText('Cancelled')).toHaveLength(4);
      expect(
        document
          .querySelector('[data-bm-diff-output="same"]')
          ?.getAttribute('data-bm-diff-output-failed')
      ).toBe('quiet');
      // Run beside it when it's the Diff's own cancel; a source's Run is on its strip
      expect(!!screen.queryByRole('button', { name: 'Run' })).toBe(cancelled.length === 1);
      act(() => useEngineStore.getState().setCancelled(cancelled, false));
      expect(screen.queryByText('Cancelled')).toBeNull();
    }
  });

  it('shows a refusal as its outputs’ values, in the error’s colour, as a failed node’s strip does', async () => {
    const id = addDiff();
    const refusal = new BmError('op-error', 'refused', {
      key: 'text.diff.lines.errors.tooLarge',
      values: { lines: '2', size: '8.6 MB' },
    });
    CLIENT = {
      request: () => ({ result: Promise.reject(refusal) }),
    };
    const { update } = renderDiff(id);
    for (const side of ['a', 'b']) {
      const input = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
      act(() => {
        useSheetStore.getState().connect({ node: input, port: 'out' }, { node: id, port: side });
      });
    }
    act(() => useEngineStore.setState({ keys: { [`${id}~diff`]: 'k1' } }));
    update();
    const words = 'Too large to compare as lines here: 2 lines need about 8.6 MB';
    await screen.findAllByText(words);
    for (const output of ['same', 'changes']) {
      const value = document.querySelector(`[data-bm-diff-output="${output}"]`);
      expect(value?.textContent).toBe(words);
      expect(value?.getAttribute('data-bm-diff-output-failed')).toBe('error');
    }
  });

  it('keeps nothing to save while it has no diff, and lets go of it when it goes', () => {
    const id = addDiff();
    const { unmount, update } = renderDiff(id);
    expect(useMonitorTexts.getState().texts[id]).toMatchObject({ pieces: null });
    expect(useMonitorTexts.getState().texts[id]?.name).toMatch(/\.diff$/);
    act(() => useSheetStore.getState().setNodeName(id, 'Before and after'));
    update();
    expect(useMonitorTexts.getState().texts[id]?.name).toBe('Before and after.diff');
    unmount();
    expect(useMonitorTexts.getState().texts[id]).toBeUndefined();
  });

  it('keeps the node’s text when the sidebar’s view of it closes', () => {
    const id = addDiff();
    const node = renderDiff(id);
    const nodeText = useMonitorTexts.getState().texts[id];
    expect(nodeText).toBeDefined();
    const sidebar = render(
      <DiffMonitorView
        node={model(id)}
        place="sidebar"
        size={{ width: 840, height: 380, resizing: false }}
      />
    );
    expect(useMonitorTexts.getState().held[id]).toHaveLength(2);
    sidebar.unmount();
    expect(useMonitorTexts.getState().texts[id]).toBe(nodeText);
    node.unmount();
    expect(useMonitorTexts.getState().texts[id]).toBeUndefined();
    expect(useMonitorTexts.getState().held[id]).toBeUndefined();
  });

  it('still saves from the node once a second view holding a text of its own has closed', () => {
    const pieces = async function* () {
      yield await Promise.resolve(new Uint8Array([0x2d]));
    };
    const nodeView = {};
    const sidebarView = {};
    const ofNode: MonitorText = { name: 'a - b.diff', pieces };
    const { hold, release } = useMonitorTexts.getState();
    hold('m1', nodeView, ofNode);
    hold('m1', sidebarView, { name: 'a - b.diff', pieces });
    // A new text from the node keeps its place: the sidebar's, opened since, is shown
    hold('m1', nodeView, ofNode);
    expect(useMonitorTexts.getState().texts.m1).not.toBe(ofNode);
    release('m1', sidebarView);
    expect(useMonitorTexts.getState().texts.m1).toBe(ofNode);
    expect(monitorSaveBlocked('m1')).toBeNull();
    release('m1', nodeView);
    expect(useMonitorTexts.getState().texts.m1).toBeUndefined();
  });
});

/** Two Input nodes wired into A and B, and the diff's value keyed */
function wiredDiff(): { id: string; update: () => void } {
  const id = addDiff();
  const { update } = renderDiff(id);
  for (const side of ['a', 'b']) {
    const input = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
    act(() => {
      useSheetStore.getState().connect({ node: input, port: 'out' }, { node: id, port: side });
    });
  }
  act(() => useEngineStore.setState({ keys: { [`${id}~diff`]: 'k1' } }));
  update();
  return { id, update };
}

/** A line diff's summary: its lines and no hunk (the same) */
function sameSummary(lines: number): Uint8Array {
  const out = new Uint8Array(64);
  const view = new DataView(out.buffer);
  view.setBigUint64(0, BigInt(lines), true);
  view.setBigUint64(8, BigInt(lines), true);
  return out;
}

describe('the Diff monitor’s reads', () => {
  afterEach(() => jest.useRealTimers());

  const gone = new BmError('engine-gone', 'the engine went');
  // The fake clock in steps: each lets the reads it ended start their next try
  const settle = async (ms: number) => {
    for (let at = 0; at < ms; at += 200)
      await act(async () => {
        await jest.advanceTimersByTimeAsync(200);
      });
  };
  // Seconds of rendering, or tens of seconds of retries on the fake clock: up to about 4 s alone,
  // much more on a loaded machine
  const READS_TIMEOUT = 30_000;

  it(
    'ask again only while a status says the diff runs or waits; idle or none ends them',
    async () => {
      jest.useFakeTimers();
      for (const state of [undefined, 'idle', 'done'] as const) {
        useEngineStore.setState({ status: state ? { d: { state } } : {} });
        let calls = 0;
        const read = untilAnswer(
          () => {
            calls++;
            return Promise.reject(gone);
          },
          ['d'],
          () => false
        );
        const ended = read.catch((e: unknown) => e);
        await jest.advanceTimersByTimeAsync(10_000);
        expect(await ended).toBe(gone);
        expect(calls).toBe(40);
      }
      // Running: asked again past the tries, until its status ends
      useEngineStore.setState({ status: { d: { state: 'running' } } });
      let calls = 0;
      const ended = untilAnswer(
        () => {
          calls++;
          return Promise.reject(gone);
        },
        ['d'],
        () => false
      ).catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(10_000);
      expect(calls).toBeGreaterThan(90);
      useEngineStore.setState({ status: { d: { state: 'done' } } });
      await jest.advanceTimersByTimeAsync(10_000);
      expect(await ended).toBe(gone);
    },
    READS_TIMEOUT
  );

  it(
    'take a side with no value as the answer: said so, read once',
    async () => {
      const missing = new BmError('op-error', 'no input', {
        key: 'engine.errors.inputMissing',
        values: { name: 'b' },
      });
      let calls = 0;
      CLIENT = {
        request: () => {
          calls++;
          return { result: Promise.reject(missing) };
        },
      };
      wiredDiff();
      await screen.findAllByText('B has no value');
      // One try (the detection's two reads), never asked again
      const tried = calls;
      await act(() => new Promise(r => setTimeout(r, 500)));
      expect(calls).toBe(tried);
      expect(tried).toBeLessThanOrEqual(2);
      expect(missingSideOf(missing, { a: null, b: null })).toBe('b');
      expect(screen.queryByText('Comparing…')).toBeNull();
    },
    READS_TIMEOUT
  );

  it(
    'show the engine’s own problem once a read it ended is over',
    async () => {
      jest.useFakeTimers();
      CLIENT = { request: () => ({ result: Promise.reject(gone) }) };
      act(() =>
        useEngineStore
          .getState()
          .setProblem({ kind: 'failing', reason: 'restarts', nodes: [], graph: true })
      );
      wiredDiff();
      await settle(10_000);
      expect(
        screen.getAllByText(
          'The engine stopped twice in a row. Results come back once it runs again'
        ).length
      ).toBeGreaterThan(0);
      expect(screen.queryByText('Comparing…')).toBeNull();
    },
    READS_TIMEOUT
  );

  it('never read a diff under the key it had gated off in Auto, once a mode is picked', async () => {
    const asked: string[] = [];
    CLIENT = {
      request: (node: string, port: string) => {
        asked.push(`${node}.${port}`);
        return {
          result:
            port === 'found'
              ? Promise.resolve({ bytes: new Uint8Array([1]) })
              : port === 'encoding'
                ? Promise.resolve({ bytes: new TextEncoder().encode('utf-8') })
                : port === 'summary'
                  ? Promise.resolve({ bytes: sameSummary(3) })
                  : new Promise(() => undefined),
        };
      },
    };
    const { id, update } = wiredDiff();
    // Auto: both sides text, Lines answers; the byte diff is gated off under its key
    act(() => useEngineStore.setState(s => ({ keys: { ...s.keys, [`${id}~bytes`]: 'gated' } })));
    update();
    await screen.findByText('Same');
    // Bytes picked: the sheet changes at once, the keys only with the engine's new graph
    act(() => useSheetStore.getState().setDiffView(id, { mode: 'bytes' }));
    update();
    await act(() => new Promise(r => setTimeout(r, 200)));
    expect(asked).not.toContain(`${id}~bytes.summary`);
    expect(screen.queryByText('Same')).toBeNull();
    // Its own key: read
    act(() => useEngineStore.setState(s => ({ keys: { ...s.keys, [`${id}~bytes`]: 'own' } })));
    update();
    await act(() => new Promise(r => setTimeout(r, 200)));
    expect(asked).toContain(`${id}~bytes.summary`);
  });

  it('keep the last answer for a moment while the next is read, and drop it on a failure', async () => {
    let answer: 'same' | 'never' | 'fail' = 'same';
    CLIENT = {
      request: (_node: string, port: string) => ({
        result:
          // Auto's detections: both sides text, in UTF-8
          port === 'found'
            ? Promise.resolve({ bytes: new Uint8Array([1]) })
            : port === 'encoding'
              ? Promise.resolve({ bytes: new TextEncoder().encode('utf-8') })
              : answer === 'same' && port === 'summary'
                ? Promise.resolve({ bytes: sameSummary(3) })
                : answer === 'fail'
                  ? Promise.reject(
                      new BmError('op-error', 'refused', { key: 'engine.errors.ioError' })
                    )
                  : new Promise(() => undefined),
      }),
    };
    const { id, update } = wiredDiff();
    const count = () => document.querySelector('[data-bm-diff-count]')?.textContent;
    const chip = () => document.querySelector('[data-bm-check-chip="diff-mode"]')?.textContent;
    await screen.findByText('Same');
    const before = count();
    // An edit: a new value, its answer not read yet. The last one stays, with its mode
    answer = 'never';
    act(() => useEngineStore.setState({ keys: { [`${id}~diff`]: 'k2' } }));
    update();
    expect(count()).toBe(before);
    expect(chip()).toBe('Lines');
    expect(screen.queryByText('Comparing…')).toBeNull();
    // It takes long: the last one isn't of these inputs
    await screen.findByText('Comparing…', {}, { timeout: 3000 });
    expect(screen.queryByText('Same')).toBeNull();
    // The next answer fails: the last one goes, the failure shows
    const next = async (key: string) => {
      act(() => useEngineStore.setState({ keys: { [`${id}~diff`]: key } }));
      await act(() => new Promise(r => setTimeout(r, 50)));
    };
    answer = 'same';
    await next('k3');
    await screen.findByText('Same');
    answer = 'fail';
    await next('k4');
    await screen.findAllByText(/A read or write failed/);
    expect(screen.queryByText('Same')).toBeNull();
    // The engine stops at the next one, which is asked for and waits
    answer = 'never';
    STOPS_AT = '~diff';
    await next('k5');
    act(() =>
      useEngineStore
        .getState()
        .setProblem({ kind: 'failing', reason: 'crash', nodes: ['x'], graph: false })
    );
    expect(screen.getAllByText('no value: Diff failed').length).toBeGreaterThan(1);
  });

  it('end a copy in Bytes when a side changes between two of its ranges', async () => {
    const BLOCK = 64 * 1024;
    let filled = 0x11;
    const words = (...n: number[]) => new Uint8Array(new BigUint64Array(n.map(BigInt)).buffer);
    CLIENT = {
      generation: 0,
      request: (node: string, port: string, _offset: number, length: number) => ({
        result: Promise.resolve({
          bytes: !node.endsWith('~bytes')
            ? new Uint8Array(length).fill(filled)
            : port === 'summary'
              ? words(2 * BLOCK, 2 * BLOCK, 2, 2)
              : words(0, 1, BLOCK, BLOCK + 1),
          size: 2 * BLOCK,
        }),
      }),
    };
    const { id, update } = wiredDiff();
    act(() => {
      useSheetStore.getState().setDiffView(id, { mode: 'bytes' });
      useEngineStore.setState({ keys: { [`${id}~bytes`]: 'k1' } });
    });
    update();
    await screen.findByText('2 changes');
    await waitFor(() => expect(useMonitorTexts.getState().texts[id]?.pieces).toBeDefined());
    const pieces = useMonitorTexts.getState().texts[id]?.pieces?.() as AsyncGenerator<Uint8Array>;
    const next = async () => Buffer.from((await pieces.next()).value as Uint8Array).toString();
    await next(); // the names
    await next();
    expect(await next()).toContain('  11');
    filled = 0x22;
    await act(async () => {
      useEngineStore.setState({ keys: { [`${id}~bytes`]: 'k2' } });
      await new Promise(r => setTimeout(r, 50));
    });
    await next(); // the second range's offsets, read with the ranges
    await expect(next()).rejects.toBeInstanceOf(SaveValueChanged);
  });
});
