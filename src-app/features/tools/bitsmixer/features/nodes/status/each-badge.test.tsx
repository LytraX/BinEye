/**
 * The way from an Arithmetic that runs on each item of a list to Reduce: when the each badge can be
 * pressed, and what *Use Reduce* does to the sheet, in one step.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@i18n';
import type { OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { type NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import {
  applyHistory,
  flushHistory,
  resetHistory,
  useHistoryStore,
} from '@/bitsmixer/stores/history';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { reduceFor } from '@/bitsmixer/features/sheets/bitsmixer-sheet/insert-parse';
import { NodeStatus } from './node-status';

const mockCanvas = {
  getNodeRect: () => null,
  getContainerRect: () => null,
  getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
};
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => mockCanvas,
}));

const mockMissing = jest.fn<string | null, []>(() => null);
jest.mock('@/bitsmixer/stores/ports', () => ({
  ...jest.requireActual<object>('@/bitsmixer/stores/ports'),
  missingInput: () => mockMissing(),
}));

const ARITHMETIC = 'math.arithmetic.two';
const sheet = useSheetStore.getState;
const add = (node: NewNode, x = 0, y = 0) => sheet().addNode(node, { x, y });
const wire = (from: string, to: string, port: string) =>
  sheet().connect({ node: from, port: 'out' }, { node: to, port });
const intoNode = (id: string) =>
  sheet()
    .edges.filter(e => e.to.node === id)
    .map(e => [e.from.node, e.to.port]);

function listInput() {
  const list = add({ kind: 'input.list' });
  sheet().setInputFields(list, { itemType: 'number' });
  return list;
}

function arithmetic(params: OpNode['params'] = {}) {
  return add({ kind: 'op', op: ARITHMETIC, params }, 400);
}

const badge = () => document.querySelector('[data-bm-each-badge]') as HTMLElement;
const show = (id: string) =>
  render(<NodeStatus nodeId={id} opId={ARITHMETIC} title="Arithmetic" />);

beforeEach(() => sheet().reset());
afterEach(() => act(() => useOpenChain.setState({ levels: [] })));

describe('the each badge', () => {
  it.each([
    ['add', 'sum'],
    ['mul', 'product'],
    ['sub', null],
    ['max', null],
  ])('with %s and nothing in B, Reduce has %s', (operation, by) => {
    const a = arithmetic({ operation });
    expect(reduceFor(sheet(), a)).toBeNull();
    wire(listInput(), a, 'a');
    expect(reduceFor(sheet(), a)).toBe(by);
    show(a);
    expect(badge().getAttribute('role')).toBe(by && 'button');
  });

  it('can be pressed in a document that leaves out the operation, ADD', () => {
    const a = arithmetic();
    wire(listInput(), a, 'a');
    useSheetStore.setState(s => ({
      nodes: s.nodes.map(n => (n.id === a && n.kind === 'op' ? { ...n, params: {} } : n)),
    }));
    expect(reduceFor(sheet(), a)).toBe('sum');
  });

  it('opens nothing with B wired, with the list in B, or on another op', () => {
    const list = listInput();
    const both = arithmetic();
    wire(list, both, 'a');
    wire(add({ kind: 'input.number' }), both, 'b');
    const inB = arithmetic();
    wire(list, inB, 'b');
    const other = add({ kind: 'op', op: 'math.arithmetic.one' });
    wire(list, other, 'a');
    for (const id of [both, inB, other]) {
      const { unmount } = show(id);
      expect(badge().getAttribute('role')).toBeNull();
      expect(badge().tabIndex).toBe(-1);
      fireEvent.click(badge());
      expect(document.querySelector('[data-bm-use-reduce]')).toBeNull();
      unmount();
    }
  });

  it('goes with Bypass, and keeps no count of a run before when its list is missing', () => {
    const other = add({ kind: 'op', op: 'list.make.lines' });
    const xor = add({ kind: 'op', op: 'bits.logic.xor' });
    const input = add({ kind: 'input' });
    wire(input, xor, 'in');
    wire(other, xor, 'key');
    useEngineStore.setState({ status: { [xor]: { state: 'done', lift: { items: 2, done: 2 } } } });
    mockMissing.mockReturnValue(null);
    show(xor);
    expect(badge()).toHaveTextContent('each · 2');
    act(() => {
      mockMissing.mockReturnValue('key');
      sheet().moveNodes([{ id: xor, x: 5, y: 5 }]);
    });
    expect(badge().textContent).toBe('each');
    act(() => {
      mockMissing.mockReturnValue(null);
      sheet().setBypass([xor], true);
    });
    expect(badge()).toBeNull();
  });

  it('opens nothing in a chain nobody can change', () => {
    const a = arithmetic();
    wire(listInput(), a, 'a');
    act(() =>
      useOpenChain.setState({
        levels: [
          {
            chain: { id: 'encode.fixture.hex', hash: 'sha256:0' },
            instance: null,
            sourceIds: new Map(),
          },
        ],
      })
    );
    show(a);
    expect(badge().getAttribute('role')).toBeNull();
  });

  it.each([
    ['add', 'To add all items together, use Reduce.'],
    ['mul', 'To multiply all items together, use Reduce.'],
  ])('says it in one line for %s, by the pointer and by the keys', (operation, words) => {
    const a = arithmetic({ operation });
    wire(listInput(), a, 'a');
    show(a);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(badge());
    expect(screen.getByRole('dialog')).toHaveTextContent(`Runs for each item. ${words}`);
    fireEvent.click(badge());
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.keyDown(badge(), { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Use Reduce' })).toBeTruthy();
  });
});

it('the repeat badge counts no pass when the first one failed', () => {
  const reverse = add({ kind: 'op', op: 'bytes.order.reverse' });
  sheet().setRepeat([reverse], { until: 'count', max: 3 });
  const repeats = (last: number) =>
    act(() =>
      useEngineStore.setState({
        status: { [reverse]: { state: 'error', repeat: { passes: 1, last } as never } },
      })
    );
  repeats(2);
  show(reverse);
  const times = () => document.querySelector('[data-bm-repeat-badge]')?.textContent;
  expect(times()).toBe('×2');
  repeats(0);
  expect(times()).toBe('×');
});

describe('Use Reduce', () => {
  it('takes the place in the wires, in one step to undo', () => {
    const list = listInput();
    const a = arithmetic({ operation: 'mul' });
    const text = add({ kind: 'op', op: 'bridge.number.to-text' }, 800);
    wire(list, a, 'a');
    wire(a, text, 'in');
    resetHistory();
    const before = { nodes: sheet().nodes, edges: sheet().edges };

    show(a);
    fireEvent.click(badge());
    fireEvent.click(screen.getByRole('button', { name: 'Use Reduce' }));
    flushHistory();

    const reduce = sheet().nodes.find(
      n => n.kind === 'op' && n.op === 'list.reduce.numbers'
    ) as OpNode;
    expect(reduce.params.by).toBe('product');
    expect(intoNode(reduce.id)).toEqual([[list, 'in']]);
    expect(intoNode(text)).toEqual([[reduce.id, 'in']]);
    expect(intoNode(a)).toEqual([]);
    expect(sheet().nodes.find(n => n.id === a)).toEqual(before.nodes.find(n => n.id === a));
    // Under the Arithmetic, over nothing
    expect(reduce.x).toBe(400);
    expect(reduce.y).toBeGreaterThan(100);

    expect(useHistoryStore.getState().undo?.name).toMatchObject({ action: 'useReduce' });
    act(() => void applyHistory('undo'));
    expect(sheet().nodes).toEqual(before.nodes);
    expect(sheet().edges).toEqual(before.edges);
  });

  it('leaves the list on the Arithmetic too when what follows it takes only a list', () => {
    const list = listInput();
    const a = arithmetic();
    const text = add({ kind: 'op', op: 'bridge.number.to-text' }, 800);
    const count = add({ kind: 'op', op: 'list.shape.count' }, 800, 300);
    wire(list, a, 'a');
    wire(a, text, 'in');
    wire(a, count, 'in');
    show(a);
    fireEvent.click(badge());
    fireEvent.click(screen.getByRole('button', { name: 'Use Reduce' }));

    const reduce = sheet().nodes.find(
      n => n.kind === 'op' && n.op === 'list.reduce.numbers'
    ) as OpNode;
    expect(intoNode(reduce.id)).toEqual([[list, 'in']]);
    expect(intoNode(text)).toEqual([[reduce.id, 'in']]);
    expect(intoNode(count)).toEqual([[a, 'in']]);
    expect(intoNode(a)).toEqual([[list, 'a']]);
  });
});
