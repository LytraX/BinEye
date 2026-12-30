/**
 * The ports of every node kind, free and wired (UI.md "Ports"): shape and fill are the
 * type, the strength is wired or not. Each node is its real component in its real frame
 * (`BmNodeFrame`, which reads the wires from the edges); only the canvas's `BaseNode`, which needs
 * the canvas engine's measured layout, is replaced by one that draws each port's `PortShape` with
 * what the frame gives it.
 */
import React from 'react';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { i18n } from '@i18n';
import type { ConnectionPointDefinition } from '@shared/domain/ports';
import { PortShape } from '@features/node-canvas/ui/connection-dot';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { numberInputHex } from '@shared/tools/bitsmixer/projection/number-input';
import { readNumber } from '@shared/tools/bitsmixer/number-value';
import { OpNode } from './op-node/op-node';
import { OpaqueFrame } from './opaque-node';
import { FileNode } from './file-node';
import { InputNode } from './input-node';
import { NumberInputNode } from './number-input-node';
import { ListInputNode } from './list-input-node';
import { HexMonitorNode } from './hex-monitor-node';
import { TextMonitorNode } from './text-monitor-node';
import { TreeMonitorNode } from './tree-monitor-node/tree-monitor-node';
import { CheckMonitorNode } from '@/bitsmixer/features/check/check-monitor-node';
import { treeOutline } from '@shared/tools/bitsmixer/projection/tree-rows';
import { TreeNode, treeErrorRows } from '@/bitsmixer/features/tree-builder/tree-node';

void i18n;

jest.mock('@features/node-canvas/nodes/base-node', () => ({
  BaseNode: (p: {
    nodeId: string;
    connectionDefinitions: ConnectionPointDefinition[];
    wiredPorts?: ReadonlySet<string>;
    portGround?: string;
    portHover?: (d: ConnectionPointDefinition) => string | undefined;
    twinSockets?: unknown;
    children: React.ReactNode;
  }) => (
    <div data-test-base={p.nodeId} data-test-twins={p.twinSockets ? '' : undefined}>
      {p.connectionDefinitions
        .filter(d => !d.hidden)
        .map(d => (
          <div
            key={d.id}
            data-test-port={`${p.nodeId}.${d.id}`}
            data-test-hover={p.portHover?.(d) ?? ''}
            data-test-anchor={d.anchorId}
            data-test-offset={d.anchorOffset?.x}
            data-test-y={d.anchorOffset?.y}
            data-test-side={d.x}
            data-test-vertical={d.anchorVerticalAlign}
          >
            <PortShape
              type={d.type}
              glyph={d.glyph}
              stacked={d.stacked}
              wired={p.wiredPorts ? p.wiredPorts.has(d.id) : true}
              ground={p.portGround}
              radius={6}
            />
          </div>
        ))}
      {p.children}
    </div>
  ),
}));

// The engine: none in Jest; the views' windows wait for it, which is all they need here
jest.mock('@/bitsmixer/engine/runtime', () => ({
  ...jest.requireActual('@/bitsmixer/engine/runtime'),
  runtime: new Proxy(
    {},
    {
      get: (_t, k) => (k === 'ensureClient' ? () => new Promise(() => undefined) : () => undefined),
    }
  ),
}));

// A source's state in the header (the document's links, which Jest doesn't load): not ports
jest.mock('./status/source-status', () => ({
  SourceStatus: () => null,
}));
jest.mock('./status/use-source-reason', () => ({ useSourceReason: () => null }));
jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));

// The canvas engine's hooks some nodes reach (the header's drag, a resize): not measured here
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => new Proxy({}, { get: () => () => undefined }),
  useNodeLayout: () => null,
}));

const COMPONENT: Record<
  string,
  React.ComponentType<{ node: BmUiNode } & Record<string, unknown>>
> = {
  op: OpNode as never,
  opaque: OpaqueFrame as never,
  file: FileNode as never,
  input: InputNode as never,
  'input.number': NumberInputNode as never,
  'input.list': ListInputNode as never,
  'monitor.hex': HexMonitorNode as never,
  'monitor.text': TextMonitorNode as never,
  'monitor.tree': TreeMonitorNode as never,
  'monitor.check': CheckMonitorNode as never,
  tree: TreeNode as never,
};

// The canvases' pixel ratio listener (jsdom has no matchMedia); the ops' texts, for the hovers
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
  useBmSettings.getState().setSheetSetting('insertConverters', true);
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  useSourceStore.getState().reset();
});

const add = (node: Parameters<ReturnType<typeof useSheetStore.getState>['addNode']>[0]) =>
  useSheetStore.getState().addNode(node, { x: 0, y: 0 });
const wire = (from: string, fromPort: string, to: string, toPort: string) =>
  expect(
    useSheetStore.getState().connect({ node: from, port: fromPort }, { node: to, port: toPort })
  ).toBe(true);

/** Every node of the sheet rendered; each port's shape by `node.port` */
function RenderNodes() {
  const nodes = useSheetStore(s => s.nodes);
  return (
    <>
      {nodes.map(n => {
        const C = COMPONENT[n.kind === 'op' ? 'op' : n.kind];
        return (
          <C
            key={n.id}
            node={n}
            spacePressed={false}
            hoveredPointId={null}
            activePortKey={null}
            invalidPorts={new Set()}
            onDragStart={() => undefined}
            onConnectionMouseDown={() => undefined}
          />
        );
      })}
    </>
  );
}

function ports() {
  const { container } = render(<RenderNodes />);
  return (key: string) => {
    const box = container.querySelector<HTMLElement>(`[data-test-port="${key}"]`);
    if (!box) throw new Error(`no port ${key}`);
    const shape = box.firstElementChild as HTMLElement;
    return {
      glyph: shape.dataset.portGlyph,
      list: shape.dataset.portStacked !== undefined,
      wired: shape.dataset.portWired !== undefined,
      // Never see-through: a free port is a mixed colour, never opacity
      opacity: shape.style.opacity,
      color: shape.dataset.portColor,
      hover: box.dataset.testHover ?? '',
      anchor: box.dataset.testAnchor,
      offset: box.dataset.testOffset,
      y: box.dataset.testY,
      side: box.dataset.testSide,
      vertical: box.dataset.testVertical,
    };
  };
}

it.each([
  ['1700000000', 1700000000n, 32, false],
  ['-1', -1n, 8, true],
  ['0xFFFFFFFFFFFFFFFF', 0xffffffffffffffffn, 64, false],
  [(2n ** 100n).toString(), 2n ** 100n, 128, false],
  [(2n ** 1024n - 1n).toString(), 2n ** 1024n - 1n, 1024, false],
] as const)('adapts the Number node’s reading and output for %s', (typed, value, bits, signed) => {
  const id = add({ kind: 'input.number' });
  const { container } = render(<RenderNodes />);
  const field = container.querySelector('[data-bm-number-input-field]');
  assert(field);
  const view = field.firstElementChild?.firstElementChild;
  assert(view);
  fireEvent.click(view);
  const editor = field.querySelector('textarea');
  assert(editor);
  fireEvent.change(editor, { target: { value: typed } });
  fireEvent.keyDown(editor, { key: 'Enter' });
  const node = useSheetStore.getState().nodes.find(n => n.id === id);
  assert(node?.kind === 'input.number');
  expect(node).toMatchObject({ text: value.toString(), bits, signed });
  expect(readNumber(Buffer.from(numberInputHex(node), 'hex'))).toMatchObject({
    kind: 'integer',
    value,
    width: bits,
    signed,
  });
});

it('gathers a wired descendant on the visible Tree row with the same port identity', () => {
  const tree = add({ kind: 'tree' });
  const state = useSheetStore.getState();
  const object = state.editTree(tree, { action: 'addTreeRow', parent: 'root' })?.selected;
  assert(object);
  state.editTree(tree, { action: 'setTreeKind', row: object, kind: 'object' });
  const leaf = state.editTree(tree, { action: 'addTreeRow', parent: object })?.selected;
  assert(leaf);
  const input = add({ kind: 'input' });
  const slot = leaf + ':value';
  const from = { node: input, port: 'out' };
  const drag = { from, pickedUp: null, sockets: {} };
  state.editTree(tree, { action: 'wireTreeCell', row: leaf, cell: 'name' }, drag);
  state.editTree(tree, { action: 'wireTreeCell', row: leaf, cell: 'value' }, drag);
  for (let i = 0; i < 2; i++) {
    const child = state.editTree(tree, { action: 'addTreeRow', parent: object })?.selected;
    assert(child);
    state.editTree(tree, { action: 'wireTreeCell', row: child, cell: 'value' }, drag);
  }
  const edges = useSheetStore.getState().edges;
  const port = ports();
  const base = document.querySelector('[data-test-base="' + tree + '"]');
  expect(base).not.toHaveAttribute('data-test-twins');
  const inputs = [...(base?.querySelectorAll('[data-test-side="0"]') ?? [])];
  expect(inputs).toHaveLength(7);
  expect(new Set(inputs.map(el => el.getAttribute('data-test-port'))).size).toBe(inputs.length);
  expect(inputs.every(el => el.getAttribute('data-test-side') === '0')).toBe(true);
  expect(port(tree + '.' + slot)).toMatchObject({
    side: '0',
    vertical: 'center',
  });
  expect(port(tree + '.' + leaf + ':name')).toMatchObject({
    side: '0',
    vertical: 'center',
  });
  expect(port(`${tree}.${slot}`)).toMatchObject({ anchor: slot, glyph: 'square', wired: true });
  expect(port(`${tree}.out`)).toMatchObject({ glyph: 'framedSquare', wired: false });
  const list = document.querySelector('[data-bm-tree-rows]');
  const leafRow = document.querySelector<HTMLElement>(`[data-bm-tree-row="${leaf}"]`);
  assert(list && leafRow);
  fireEvent.mouseDown(leafRow);
  fireEvent.keyDown(list, { key: 'Enter' });
  const editor = within(leafRow).getByRole('textbox', { name: 'Key before source' });
  expect(editor).toHaveFocus();
  fireEvent.keyDown(editor, { key: 'Escape' });
  fireEvent.click(screen.getAllByRole('button', { name: 'Fold children' })[1]);
  expect(port(`${tree}.${slot}`)).toMatchObject({
    anchor: slot,
    glyph: 'square',
    wired: true,
  });
  expect(document.querySelector(`[data-bm-tree-row="${leaf}"]`)).toBeNull();
  expect(base?.querySelectorAll('[data-test-side="0"]')).toHaveLength(7);
  expect(useSheetStore.getState().edges).toBe(edges);
  fireEvent.click(screen.getByRole('button', { name: 'Unfold children' }));
  expect(port(`${tree}.${slot}`).anchor).toBe(slot);
  expect(editor).not.toHaveFocus();
});

it('shows invalid text slot drafts before they can replace the Tree field', () => {
  const tree = add({ kind: 'tree' });
  const state = useSheetStore.getState();
  const leaf = state.editTree(tree, { action: 'addTreeRow', parent: 'root' })?.selected;
  assert(leaf);
  const before = useSheetStore.getState().nodes;
  ports();
  const input = screen.getByRole('textbox', { name: 'Value' });
  act(() => input.focus());
  fireEvent.change(input, { target: { value: 'user-${n' } });
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByText('Close the text slot', { exact: false })).toBeVisible();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(useSheetStore.getState().nodes).toBe(before);
  expect(document.querySelector(`[data-bm-tree-row="${leaf}"]`)).toHaveAttribute(
    'data-bm-tree-error'
  );
});

it('renders free sockets, keeps wiring out of the row menu and shows the edit around a source', () => {
  const tree = add({ kind: 'tree' });
  const number = add({ kind: 'input.number' });
  const input = add({ kind: 'input' });
  const state = useSheetStore.getState();
  const leaf = state.editTree(tree, { action: 'addTreeRow', parent: 'root' })?.selected;
  assert(leaf);
  const port = ports();
  expect(port(tree + '.' + leaf + ':name')).toMatchObject({ wired: false, anchor: leaf + ':name' });
  expect(port(tree + '.' + leaf + ':value')).toMatchObject({
    wired: false,
    anchor: leaf + ':value',
  });
  expect(screen.getByPlaceholderText('empty')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Row menu' }));
  expect(screen.getByRole('menuitem', { name: 'Duplicate row' })).toBeVisible();
  expect(screen.queryByRole('menuitem', { name: /Wire the/ })).not.toBeInTheDocument();
  act(() => {
    wire(input, 'out', tree, leaf + ':name');
    wire(number, 'out', tree, leaf + ':value');
  });
  const before = screen.getByRole('textbox', { name: 'Value before source' });
  act(() => before.focus());
  fireEvent.change(before, { target: { value: 'user-' } });
  fireEvent.keyDown(before, { key: 'Enter' });
  const model = useSheetStore.getState().nodes.find(n => n.id === tree);
  assert(model?.kind === 'tree');
  expect(model.rows[1].valueText).toBe('user-${value}');
  expect(screen.getByRole('button', { name: 'Unwire value' })).toBeVisible();
});

it('shows the readable status row from its preorder reference', () => {
  const root = { id: 'root', kind: 'object', parent: null } as const;
  const outline = treeOutline([root, { id: 'second', kind: 'null', parent: 'root' }]);
  expect(
    treeErrorRows(outline, {
      key: 'record.tree.build.errors.treeNameMissing',
      values: { row: 'row 1 of the root', rowRef: '2' },
    })
  ).toEqual([{ id: 'second', path: 'row 1 of the root' }]);
});

it('draws a port without a browser, as the documentation’s static pages do', () => {
  const markup = renderToStaticMarkup(
    <PortShape type="receiver" glyph="square" wired radius={6} />
  );
  expect(markup).toContain('data-port-glyph="square"');
});

describe('every node kind’s ports', () => {
  it('free: its type’s shape, faded and opaque', () => {
    const file = add({ kind: 'file' });
    const input = add({ kind: 'input' });
    const num = add({ kind: 'input.number' });
    const list = add({ kind: 'input.list' });
    const xor = add({ kind: 'op', op: 'bits.logic.xor' });
    const slice = add({ kind: 'op', op: 'bytes.range.slice' });
    const hex = add({ kind: 'monitor.hex' });
    const text = add({ kind: 'monitor.text' });
    const tree = add({ kind: 'monitor.tree' });
    const check = add({ kind: 'monitor.check' });
    const port = ports();
    const expected: [string, string, boolean][] = [
      [`${file}.out`, 'square', false],
      [`${input}.out`, 'square', false],
      [`${num}.out`, 'circle', false],
      // The List input's output: a list of texts, outlined as every list is
      [`${list}.out`, 'hollowSquare', true],
      [`${xor}.in`, 'square', false],
      // A parameter's port: its type's shape (Key bytes, Offset a number), never a hollow dot
      [`${xor}.key`, 'square', false],
      [`${slice}.start`, 'circle', false],
      [`${xor}.out`, 'square', false],
      [`${hex}.in`, 'square', false],
      [`${text}.in`, 'hollowSquare', false],
      [`${tree}.in`, 'framedSquare', false],
      // The Check's free port: a circle (any type)
      [`${check}.a`, 'circle', false],
      [`${check}.passed`, 'diamond', false],
      [`${check}.failures`, 'circle', false],
    ];
    for (const [key, glyph, isList] of expected) {
      const p = port(key);
      expect({ key, glyph: p.glyph, list: p.list, wired: p.wired }).toEqual({
        key,
        glyph,
        list: isList,
        wired: false,
      });
      expect(p.opacity).toBe('');
      expect(p.color).toMatch(/^rgb\(/);
    }
    expect(port(`${text}.in`).hover).toMatch(/^Any value in\. Not wired\.\n/);
    expect(port(`${xor}.key`).hover).toMatch(
      /^Key: bytes or text\. Not wired: the value typed here is used\.\n/
    );
  });

  it('wired: the same shapes at full strength, from the edges, on every kind', () => {
    const in1 = add({ kind: 'input' });
    const key = add({ kind: 'input' });
    const num = add({ kind: 'input.number' });
    const list = add({ kind: 'input.list' });
    const xor = add({ kind: 'op', op: 'bits.logic.xor' });
    const slice = add({ kind: 'op', op: 'bytes.range.slice' });
    const kase = add({ kind: 'op', op: 'text.case.change' });
    const join = add({ kind: 'op', op: 'list.join.join' });
    const hex = add({ kind: 'monitor.hex' });
    const text = add({ kind: 'monitor.text' });
    const text0 = add({ kind: 'monitor.text' });
    const json = add({ kind: 'op', op: 'parse.json.parse' });
    const tree = add({ kind: 'monitor.tree' });
    const check = add({ kind: 'monitor.check' });
    wire(in1, 'out', xor, 'in');
    wire(key, 'out', xor, 'key');
    wire(xor, 'out', hex, 'in');
    wire(in1, 'out', slice, 'in');
    wire(num, 'out', slice, 'start');
    // Bytes into a text port: a Decode text chip on the wire; a wire at both ends all the same
    wire(in1, 'out', kase, 'in');
    wire(kase, 'out', text, 'in');
    wire(list, 'out', join, 'in');
    wire(in1, 'out', json, 'in');
    wire(json, 'out', tree, 'in');
    wire(xor, 'out', check, 'a');
    wire(slice, 'out', check, 'b');
    const s = useSheetStore.getState();
    s.addCheckRow(check, {
      what: { input: 'b', prop: 'size' },
      test: 'gt',
      against: { kind: 'typed', text: '0' },
    });
    // b's wire removed: kept for its row, faded as a free port
    s.disconnect({ node: check, port: 'b' });
    const port = ports();
    const full: [string, string, boolean][] = [
      [`${in1}.out`, 'square', false],
      [`${num}.out`, 'circle', false],
      [`${list}.out`, 'hollowSquare', true],
      [`${xor}.in`, 'square', false],
      [`${xor}.key`, 'square', false],
      [`${xor}.out`, 'square', false],
      [`${slice}.start`, 'circle', false],
      [`${kase}.in`, 'hollowSquare', false],
      [`${kase}.out`, 'hollowSquare', false],
      // The list wire: outlined at both ends
      [`${join}.in`, 'circle', true],
      [`${hex}.in`, 'square', false],
      [`${text}.in`, 'hollowSquare', false],
      [`${tree}.in`, 'framedSquare', false],
      [`${check}.a`, 'circle', false],
    ];
    for (const [k, glyph, isList] of full) {
      const p = port(k);
      expect({ k, glyph: p.glyph, list: p.list, wired: p.wired }).toEqual({
        k,
        glyph,
        list: isList,
        wired: true,
      });
      expect(p.opacity).toBe('');
    }
    // Free: Slice's own output, the kept letter, the free letter, the Check's outputs
    for (const k of [`${slice}.out`, `${check}.b`, `${check}.c`, `${check}.passed`]) {
      expect(port(k).wired).toBe(false);
    }
    expect(port(`${check}.b`).glyph).toBe('circle');
    // A Text view's input: the same shape free or wired, its strength differs
    expect(port(`${text0}.in`)).toMatchObject({ glyph: 'hollowSquare', wired: false });
    expect(port(`${text0}.in`).color).not.toBe(port(`${text}.in`).color);
    expect(port(`${text}.in`).hover).toBe('Text in. Wired from Change case.\nThe value to show');
    expect(port(`${kase}.in`).hover).toMatch(/^Text in\. Wired from Input, through Decode text\./);
    expect(port(`${xor}.key`).hover).toMatch(/^Key: bytes\. Wired from Input: its value is used\./);
    expect(port(`${xor}.out`).hover).toMatch(/^Bytes out\. Wired to Hex view and Check\./);
    expect(port(`${check}.b`).hover).toMatch(
      /^b: any value in\. Not wired: its checks wait until something is wired here again\./
    );
  });
});

it('draws an opaque chain?s wired transmitters with their saved output types', () => {
  const text = add({ kind: 'monitor.text' });
  const hex = add({ kind: 'monitor.hex' });
  const state = useSheetStore.getState();
  const opaque = {
    id: 'opaque',
    kind: 'opaque',
    raw: { type: 'chain', id: 'opaque', x: 0, y: 0 },
    x: 0,
    y: 0,
    chainOutputs: { o1: 'bool', o2: 'list<text>', o3: 'bytes' },
  } as const;
  useSheetStore.setState({
    nodes: [opaque, ...state.nodes],
    edges: [
      { from: { node: opaque.id, port: 'o1' }, to: { node: text, port: 'in' } },
      { from: { node: opaque.id, port: 'o2' }, to: { node: hex, port: 'in' } },
    ],
  });
  const port = ports();
  expect(port('opaque.o1')).toMatchObject({ glyph: 'diamond', list: false, wired: true });
  expect(port('opaque.o2')).toMatchObject({ glyph: 'hollowSquare', list: true, wired: true });
  expect(() => port('opaque.o3')).toThrow('no port opaque.o3');
});
