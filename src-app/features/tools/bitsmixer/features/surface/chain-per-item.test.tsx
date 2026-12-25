/**
 * A chain run per item, repeating or bypassed, on the page (bitsmixer-chains.md 3.2 to 3.5): the
 * node menu's Bypass and Repeat… on an instance, greyed with the reason when its definition has no
 * pair; the Repeat popover's Until it fails on a chain; the breadcrumb's stepper and what it asks
 * of the engine; the progress and the errors in words.
 */
import { i18n } from '@i18n';
import { NodeCanvasEngineProvider } from '@features/node-canvas/engine/engine-context';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import type { BmUiNode, ChainNode as ChainModel } from '@shared/tools/bitsmixer/projection/sheet';
import { EditPopper } from '@ui/edit-popper/edit-popper';
import { runtime } from '@/bitsmixer/engine/runtime';
import { emptyInlineSource } from '@/bitsmixer/stores/source-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { chainPool, useChainsStore } from '@/bitsmixer/stores/chains';
import { goTo, openInstance, shownReadOnly } from '@/bitsmixer/stores/open-chain';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { requestRename } from '@/bitsmixer/stores/rename-request';
import {
  resetStep,
  setStep,
  setStepCounts,
  stepKey,
  stepOptions,
  steppedInstance,
  useChainStep,
} from '@/bitsmixer/stores/chain-step';
import { canBypass, isBypassed } from '@shared/tools/bitsmixer/edit/bypass';
import {
  canRepeat,
  chainFailsOnInput,
  defaultChainRepeat,
  repeating,
} from '@shared/tools/bitsmixer/edit/repeat';
import { DEFAULT_REPEAT } from '@shared/tools/bitsmixer/projection/repeat-form';
import { chainErrorText } from '@shared/tools/bitsmixer/chain-path';
import { bypassReason, errorText, repeatReason, specOf } from '@shared/tools/bitsmixer/ops';
import { ChainNode } from '@/bitsmixer/features/nodes/chain-node';
import { NodeMenu } from '@/bitsmixer/features/nodes/node-menu';
import { RepeatPopover } from '@/bitsmixer/features/nodes/repeat-popover';
import { stateLine } from '@/bitsmixer/features/nodes/status/state-line';
import { BreadcrumbBar } from './breadcrumb';

jest.mock('@/bitsmixer/features/nodes/status/source-status', () => ({
  SourceStatus: () => null,
}));

const xy = (x = 0) => ({ x, y: 0 });

// The op texts the page loads with the engine's bundle: here, the two the words name
beforeAll(() => {
  const add = (key: string, text: string) => i18n.addResource('en', 'translation', key, text);
  add('tools.bitsmixer.ops.encode.base64.decode.title', 'Base64 decode');
  add(
    'tools.bitsmixer.ops.encode.base64.decode.errors.invalidCharacter',
    'Not Base64: the byte 0x{{byte}} at offset {{offset}}'
  );
});

/** A definition: Chain inputs and outputs of these types, with an op between the first two */
function definition(n: number, name: string, ins: string[], outs: string[], op: string): ChainDoc {
  const nodes = [
    ...ins.map((t, k) => ({
      id: `c${k + 1}`,
      type: 'chainInput',
      port: `i${k + 1}`,
      name: `In ${k + 1}`,
      order: k,
      valueType: t,
      ...xy(),
    })),
    { id: 'inner', type: 'op', op, params: {}, ...xy(200) },
    ...outs.map((t, k) => ({
      id: `o${k + 1}`,
      type: 'chainOutput',
      port: `o${k + 1}`,
      name: `Out ${k + 1}`,
      order: k,
      valueType: t,
      ...xy(400),
    })),
  ];
  const d = {
    id: `ch-${String(n).repeat(32).slice(0, 32)}`,
    defVersion: 1,
    hash: '',
    history: [],
    card: { name },
    inputs: ins.map((_, k) => ({ port: `i${k + 1}`, node: `c${k + 1}` })),
    outputs: outs.map((_, k) => ({ port: `o${k + 1}`, node: `o${k + 1}` })),
    params: [],
    pair: null,
    sheet: {
      nodes,
      edges: [
        { from: { node: 'c1', port: 'out' }, to: { node: 'inner', port: 'in' } },
        { from: { node: 'inner', port: 'out' }, to: { node: 'o1', port: 'in' } },
      ],
    },
    sources: [],
    view: { zoom: 1, pan: xy() },
  } as unknown as ChainDoc;
  return { ...d, hash: hashChain(d) };
}

const decode = definition(1, 'Strip and decode', ['bytes'], ['bytes'], 'encode.base64.decode');
const encode = definition(2, 'Wrap', ['bytes'], ['bytes'], 'encode.base64.encode');
const twoIn = definition(3, 'Two in', ['bytes', 'bytes'], ['bytes'], 'bytes.order.reverse');

function instance(id: string, d: ChainDoc, extra: Record<string, unknown> = {}): BmUiNode {
  return {
    id,
    kind: 'chain' as const,
    ...xy(),
    raw: { id, type: 'chain', chain: d.id, hash: d.hash, params: {}, ...xy(), ...extra },
    definition: d,
    params: {},
    ...(extra.repeat ? { repeat: { ...DEFAULT_REPEAT, ...(extra.repeat as object) } } : {}),
  } as BmUiNode;
}

const list: BmUiNode = {
  id: 'ls',
  kind: 'input.list',
  source: 'ls',
  itemType: 'bytes',
  mark: 'dot',
  group: 'none',
  as: 'automatic',
  ...xy(),
};

function load(nodes: BmUiNode[], edges: { from: string; to: string }[] = []): void {
  useChainsStore.getState().setVersions({ versions: [decode, encode, twoIn], bases: {} });
  useSheetStore.setState({
    nodes,
    edges: edges.map(e => {
      const [fn, fp] = e.from.split('.');
      const [tn, tp] = e.to.split('.');
      return { from: { node: fn, port: fp }, to: { node: tn, port: tp } };
    }),
    selected: [],
  });
}

describe('Bypass and Repeat… on a chain instance', () => {
  let anchor: HTMLElement;
  beforeEach(() => {
    goTo(0);
    anchor = document.createElement('div');
    document.body.append(anchor);
  });
  afterEach(() => anchor.remove());

  // A menu item: its row, by its label
  const item = (label: string) =>
    [...document.querySelectorAll('div')].find(
      e => e.querySelector(':scope > span')?.textContent === label
    ) as HTMLElement | undefined;

  it('offers both on a chain with a pair (inferred: one input and one output of one type)', () => {
    load([instance('n1', decode)]);
    const node = useSheetStore.getState().nodes[0];
    expect(canBypass(node)).toBe(true);
    expect(canRepeat(node)).toBe(true);
    const onRepeat = jest.fn();
    render(<NodeMenu nodeId="n1" at={{ anchor }} onClose={() => undefined} onRepeat={onRepeat} />);
    const repeat = item('Repeat…') as HTMLElement;
    fireEvent.click(repeat);
    expect(onRepeat).toHaveBeenCalledWith(['n1'], 0);
    render(<NodeMenu nodeId="n1" at={{ anchor }} onClose={() => undefined} />);
    fireEvent.click(item('Bypass') as HTMLElement);
    expect(isBypassed(useSheetStore.getState().nodes[0])).toBe(true);
  });

  it('greys both with a short reason and explains it on hover when the definition has no pair', async () => {
    load([instance('n1', twoIn)]);
    expect(canBypass(useSheetStore.getState().nodes[0])).toBe(false);
    const onRepeat = jest.fn();
    render(<NodeMenu nodeId="n1" at={{ anchor }} onClose={() => undefined} onRepeat={onRepeat} />);
    const reason = 'Name a main input and output of the same type in the chain’s properties.';
    for (const label of ['Bypass', 'Repeat…']) {
      const el = item(label) as HTMLElement;
      expect(el.textContent).toContain('Needs a main input and output');
      expect(el).toHaveAttribute('aria-disabled', 'true');
      fireEvent.mouseEnter(el);
      expect(await screen.findByText(reason)).toBeVisible();
      fireEvent.mouseLeave(el);
      await waitFor(() => expect(screen.queryByText(reason)).not.toBeInTheDocument());
      // Greyed: a click does nothing
      fireEvent.click(el);
    }
    expect(onRepeat).not.toHaveBeenCalled();
    expect(isBypassed(useSheetStore.getState().nodes[0])).toBe(false);
  });

  it('explains why this build cannot bypass or repeat an unknown operation', async () => {
    load([{ id: 'op', kind: 'op', op: 'test.missing.op', params: {}, ...xy() }]);
    render(<NodeMenu nodeId="op" at={{ anchor }} onClose={() => undefined} />);
    const hint = 'This version of BinEye doesn’t know the operation test.missing.op.';
    for (const label of ['Bypass', 'Repeat…']) {
      const el = screen.getByText(label).parentElement as HTMLElement;
      expect(el).toHaveAttribute('aria-disabled', 'true');
      expect(el).toHaveTextContent('Unknown operation');
      fireEvent.mouseEnter(el);
      expect(await screen.findByText(hint)).toBeVisible();
      fireEvent.mouseLeave(el);
      await waitFor(() => expect(screen.queryByText(hint)).not.toBeInTheDocument());
    }
  });

  it('applies menu actions to an op and a chain in the selection', () => {
    const op: BmUiNode = {
      id: 'op',
      kind: 'op',
      op: 'bytes.order.reverse',
      params: {},
      ...xy(),
    } as BmUiNode;
    load([instance('n1', decode), op, instance('noPair', twoIn)]);
    useSheetStore.setState({ selected: ['n1', 'op', 'noPair'] });
    const onRepeat = jest.fn();
    render(<NodeMenu nodeId="n1" at={{ anchor }} onClose={() => undefined} onRepeat={onRepeat} />);
    fireEvent.click(item('Repeat the 2 selected…') as HTMLElement);
    expect(onRepeat).toHaveBeenCalledWith(['n1', 'op'], 1);
    fireEvent.click(item('Bypass the 2 selected') as HTMLElement);
    expect(useSheetStore.getState().nodes.map(isBypassed)).toEqual([true, true, false]);
  });

  it('ignores a bypassed nested decoder when checking whether a chain can fail', () => {
    const d: ChainDoc = {
      ...encode,
      sheet: {
        ...encode.sheet,
        nodes: [
          ...encode.sheet.nodes,
          {
            id: 'child',
            type: 'chain',
            chain: decode.id,
            hash: decode.hash,
            bypass: true,
            params: {},
            ...xy(),
          },
        ],
      },
    };
    load([]);
    expect(chainFailsOnInput(d, chainPool())).toBe(false);
  });

  it('bypasses on the document node, and repeats as an op does', () => {
    load([instance('n1', decode)]);
    act(() => useSheetStore.getState().setBypass(['n1'], true));
    const bypassed = useSheetStore.getState().nodes[0];
    expect(isBypassed(bypassed)).toBe(true);
    expect(bypassed.kind === 'chain' && bypassed.raw.bypass).toBe(true);
    act(() => useSheetStore.getState().setBypass(['n1'], false));
    act(() => useSheetStore.getState().setRepeat(['n1'], { until: 'count', max: 3 }));
    const n = useSheetStore.getState().nodes[0];
    expect(repeating(n)).toBe(true);
    expect(n.kind === 'chain' && n.repeat?.max).toBe(3);
  });

  it('offers Until it fails only when something inside fails on its input', () => {
    expect(chainFailsOnInput(decode, chainPool())).toBe(true);
    expect(chainFailsOnInput(encode, chainPool())).toBe(false);
    expect(defaultChainRepeat(decode, chainPool())).toEqual(DEFAULT_REPEAT);
    expect(defaultChainRepeat(encode, chainPool())).toEqual({
      ...DEFAULT_REPEAT,
      until: 'count',
      max: 2,
    });
    load([instance('n1', encode)]);
    render(<RepeatPopover nodeId="n1" ids={['n1']} anchorEl={anchor} onClose={() => undefined} />);
    const fails = [...document.querySelectorAll('[role=radio]')].find(e =>
      e.textContent?.startsWith('It fails')
    ) as HTMLElement;
    expect(fails.getAttribute('aria-disabled')).toBe('true');
  });
});

it('uses sentences for operation hints and short reasons for inline diagnostics', () => {
  const reverse = specOf('bytes.order.reverse');
  if (!reverse) throw new Error('Expected the Reverse operation');
  const differentTypes = {
    ...reverse,
    outputs: reverse.outputs.map(port => ({ ...port, type: 'text' as const })),
  };
  expect(bypassReason(differentTypes)).toBe(
    'The main input takes bytes and the main output gives text.'
  );
  expect(bypassReason(differentTypes, true)).toBe('bytes in, text out');
  expect(bypassReason({ ...reverse, inputs: [], passThrough: undefined })).toBe(
    'This operation has no input to pass on.'
  );
  expect(bypassReason({ ...reverse, outputs: [], passThrough: undefined })).toBe(
    'This operation needs a main input and output to pass a value through.'
  );
  expect(repeatReason({ ...reverse, purity: 'seeded' })).toBe(
    'This operation can give a different output on each run.'
  );
  const op = 'generate.fill.zeros';
  expect(errorText({ key: 'engine.errors.bypassNoPair', values: {} }, op)).toContain(
    '(Needs an input)'
  );
  expect(errorText({ key: 'engine.errors.repeatNoPair', values: {} }, op)).toContain(
    '(Needs an input)'
  );
});

const at = {
  spacePressed: false,
  hoveredPointId: null,
  activePortKey: null,
  invalidPorts: new Set<string>(),
  onDragStart: jest.fn(),
  onConnectionMouseDown: jest.fn(),
};

it('explains an F2 rename refusal inside a read-only chain', () => {
  goTo(0);
  const outer = { ...encode, id: 'encode.fixture.outer' };
  const node = instance('nested', decode);
  if (node.kind !== 'chain') throw new Error('Expected a chain instance');
  load([instance('outer', outer)]);
  useChainsStore.getState().setVersions({ versions: [outer, decode], bases: {} });
  try {
    openInstance('outer');
    expect(shownReadOnly()).toBe(true);
    const { unmount } = render(
      <NodeCanvasEngineProvider>
        <ChainNode {...at} node={node} nodeId={node.id} />
      </NodeCanvasEngineProvider>
    );
    act(() => requestRename(node.id));
    unmount();
    expect(useDocStore.getState().message).toEqual({
      kind: 'error',
      text: 'The current chain definition is read only. Open the nested chain on its own to rename it.',
    });
  } finally {
    goTo(0);
  }
});

it('a chain’s name typed is kept by a press elsewhere', async () => {
  goTo(0);
  load([instance('n1', decode)], []);
  const [node] = useSheetStore.getState().nodes as ChainModel[];
  render(
    <>
      <NodeCanvasEngineProvider>
        <ChainNode {...at} node={node} nodeId={node.id} />
      </NodeCanvasEngineProvider>
      <EditPopper />
    </>
  );
  await act(() => {
    requestRename(node.id);
    return Promise.resolve();
  });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Taken' } });
  fireEvent.pointerDown(document.body);
  fireEvent.mouseUp(document.body);
  const [renamed] = useSheetStore.getState().nodes as ChainModel[];
  expect(renamed.definition.card.name).toBe('Taken');
});

it('a chain run per item gives lists in its rows, never the bytes one is stored as', () => {
  goTo(0);
  const asked = jest.spyOn(runtime, 'ensureClient').mockReturnValue(new Promise(() => undefined));
  const full = { ...list, source: emptyInlineSource('hex') } as BmUiNode;
  load([full, instance('n1', decode)], [{ from: 'ls.out', to: 'n1.i1' }]);
  useEngineStore.getState().setResult('n1', {
    head: new Uint8Array([0x5a, 0x42, 0x4d, 0x4c, 0x31]),
    size: 5,
    known: 5,
    state: 'done',
  });
  const [, node] = useSheetStore.getState().nodes as ChainModel[];
  render(
    <NodeCanvasEngineProvider>
      <ChainNode {...at} node={node} nodeId={node.id} />
    </NodeCanvasEngineProvider>
  );
  expect(document.querySelector('[data-bm-result-port=o1]')).toHaveTextContent('working…');
  expect(asked).toHaveBeenCalled();
  asked.mockRestore();
  act(() => useEngineStore.getState().reset());
});

it('counts the items in the title while one of its outputs runs, and not when none does', () => {
  goTo(0);
  const asked = jest.spyOn(runtime, 'ensureClient').mockReturnValue(new Promise(() => undefined));
  const two = definition(
    4,
    'Two of each',
    ['bytes', 'bytes'],
    ['bytes', 'bytes'],
    'bytes.order.reverse'
  );
  const node = instance('n1', two) as ChainModel;
  const items = { ...list, source: emptyInlineSource('hex') } as BmUiNode;
  const boundary = (port: string) => ({ type: 'chainInput', port, valueType: 'bytes' });
  const chain = {
    id: two.id,
    nodes: { c1: boundary('i1'), c2: boundary('i2') },
    wires: [],
    outputs: ['1', '2'].map(k => ({ port: `o${k}`, from: `c${k}.out`, valueType: 'bytes' })),
    params: [],
  };
  // Nothing in the first port, which the first output reads
  load([items, node], [{ from: 'ls.out', to: 'n1.i2' }]);
  act(() => {
    useSheetStore.setState({
      chains: { graph: { [two.hash]: chain }, names: {} },
    } as unknown as Partial<ReturnType<typeof useSheetStore.getState>>);
    useEngineStore.setState({ status: { n1: { state: 'done', lift: { items: 2, done: 2 } } } });
  });
  render(
    <NodeCanvasEngineProvider>
      <ChainNode {...at} node={node} nodeId="n1" />
    </NodeCanvasEngineProvider>
  );
  const badge = () => document.querySelector('[data-bm-each-badge]');
  expect(badge()).toHaveTextContent('each · 2');
  act(() => useSheetStore.setState({ nodes: [{ ...list, id: 'other' } as BmUiNode, node] }));
  expect(badge()?.textContent ?? '').not.toContain('2');
  asked.mockRestore();
  act(() => useEngineStore.getState().reset());
  act(() => useSheetStore.getState().reset());
});

describe('the breadcrumb’s stepper', () => {
  beforeEach(() => {
    goTo(0);
    resetStep();
  });

  it('steps through the items of an instance run per item, and asks for them', async () => {
    load([list, instance('n1', decode)], [{ from: 'ls.out', to: 'n1.i1' }]);
    await act(() => {
      openInstance('n1');
      return Promise.resolve();
    });
    expect(steppedInstance()).toMatchObject({ path: 'n1', items: true, passes: false });
    render(<BreadcrumbBar />);
    const stepper = document.querySelector('[data-bm-chain-stepper=item]') as HTMLElement;
    expect(stepper.textContent).toContain('item 1');
    act(() => setStepCounts(40, 0));
    expect(stepper.textContent).toContain('item 1 of 40');
    const prev = stepper.querySelector('[data-bm-step=previous]') as HTMLButtonElement;
    const next = stepper.querySelector('[data-bm-step=next]') as HTMLButtonElement;
    expect(prev.disabled).toBe(true);
    fireEvent.click(next);
    fireEvent.click(next);
    expect(stepper.textContent).toContain('item 3 of 40');
    // What's under the instance names its item; the rest of the sheet doesn't
    expect(stepOptions('n1/inner')).toEqual({ item: 3 });
    expect(stepOptions('ls')).toEqual({});
    expect(stepKey('n1/inner')).toBe('@3.0');
    // Within the list's items: a shorter list keeps the stepper on its last
    act(() => setStep({ item: 99 }));
    expect(useChainStep.getState().item).toBe(40);
    act(() => setStepCounts(undefined, undefined));
    expect(stepper.textContent).toContain('item 40 of 40');
    act(() => setStepCounts(12, 0));
    expect(useChainStep.getState().item).toBe(12);
    expect(next.disabled).toBe(true);
  });

  it('steps through the passes of a repeating instance', async () => {
    load([instance('n1', decode, { repeat: { until: 'fails' } })]);
    await act(() => {
      openInstance('n1');
      return Promise.resolve();
    });
    expect(steppedInstance()).toMatchObject({ path: 'n1', items: false, passes: true });
    render(<BreadcrumbBar />);
    act(() => setStepCounts(0, 5));
    const stepper = document.querySelector('[data-bm-chain-stepper=pass]') as HTMLElement;
    expect(stepper.textContent).toContain('pass 1 of 5');
    expect(document.querySelector('[data-bm-chain-stepper=item]')).toBeNull();
    expect(stepOptions('n1/inner')).toEqual({ pass: 1 });
  });

  it('shows no stepper on a bypassed instance wired to a list', async () => {
    load([list, instance('n1', decode, { bypass: true })], [{ from: 'ls.out', to: 'n1.i1' }]);
    await act(() => {
      openInstance('n1');
      return Promise.resolve();
    });
    expect(steppedInstance()).toBeNull();
    render(<BreadcrumbBar />);
    expect(document.querySelector('[data-bm-chain-stepper]')).toBeNull();
  });

  it('shows no stepper on an instance inlined (single values, not repeating)', async () => {
    load([instance('n1', decode)]);
    await act(() => {
      openInstance('n1');
      return Promise.resolve();
    });
    expect(steppedInstance()).toBeNull();
    render(<BreadcrumbBar />);
    expect(document.querySelector('[data-bm-chain-stepper]')).toBeNull();
    expect(stepOptions('n1/inner')).toEqual({});
  });
});

describe('progress and errors in words', () => {
  beforeEach(() => goTo(0));
  const t = ((key: string, v?: Record<string, unknown>) =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('i18next').t(key, v)) as Parameters<typeof stateLine>[0];

  it('says the item a run per item is at, on the instance', () => {
    load([list, instance('n1', decode)], [{ from: 'ls.out', to: 'n1.i1' }]);
    const line = stateLine(
      t,
      { kind: 'running', done: 311, total: 10000, items: true, inner: 'n1/inner' },
      'n1',
      undefined,
      'Strip and decode',
      0
    );
    expect(line).toBe('Strip and decode: item 312 of 10,000');
  });

  it('uses the working words for a lifted instance whose count has not arrived', () => {
    load([list, instance('n1', decode)], [{ from: 'ls.out', to: 'n1.i1' }]);
    expect(
      stateLine(
        t,
        { kind: 'running', total: 0, items: true },
        'n1',
        undefined,
        'Strip and decode',
        0
      )
    ).toBe('Strip and decode: working');
  });

  it('names the running inner op when an inlined chain contains per-item work', () => {
    load([instance('n1', decode)]);
    const line = stateLine(
      t,
      {
        kind: 'running',
        done: 311,
        total: 10000,
        items: true,
        inner: 'n1/inner',
        innerOp: 'encode.base64.decode',
      },
      'n1',
      undefined,
      'Strip and decode',
      0
    );
    expect(line).toContain('Strip and decode › Base64 decode');
    expect(line).toContain('311');
  });

  it('names the instance and the missing pass once', () => {
    i18n.addResource(
      'en',
      'translation',
      'tools.bitsmixer.engine.errors.chainNoPass',
      '{{node}} has no pass {{pass}}: it ran {{passes}}'
    );
    load([instance('n1', decode)]);
    expect(
      chainErrorText(useSheetStore.getState(), 'n1', {
        key: 'engine.errors.chainNoPass',
        node: 'n1',
        values: { node: 'n1', pass: '6', passes: '5' },
      })
    ).toBe('Strip and decode has no pass 6: it ran 5');
  });

  it('names the item, then the chain and the inner node, on an item’s failure', () => {
    load([list, instance('n1', decode)], [{ from: 'ls.out', to: 'n1.i1' }]);
    const sheet = {
      ...useSheetStore.getState(),
      chains: {
        graph: {
          [decode.hash]: {
            id: decode.id,
            nodes: { inner: { type: 'op' as const, op: 'encode.base64.decode' } },
            wires: [],
            outputs: [],
            params: [],
          },
        },
        names: { [decode.hash]: 'Strip and decode' },
      },
    };
    const text = chainErrorText(
      sheet,
      'n1',
      {
        key: 'encode.base64.decode.errors.invalidCharacter',
        node: 'n1/inner',
        values: { byte: '21', offset: '3', item: '7', items: '12' },
      },
      'encode.base64.decode'
    );
    expect(text).toBe(
      'Item 7 of 12: Strip and decode › Base64 decode: Not Base64: the byte 0x21 at offset 3'
    );
    const pass = chainErrorText(
      sheet,
      'n1',
      {
        key: 'encode.base64.decode.errors.invalidCharacter',
        node: 'n1/inner',
        values: { byte: '21', offset: '3', pass: '4', passes: '4' },
      },
      'encode.base64.decode'
    );
    expect(pass).toBe(
      'Pass 4: Strip and decode › Base64 decode: Not Base64: the byte 0x21 at offset 3'
    );
  });
});
