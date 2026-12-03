import { TEMPLATE_OP, templateRules } from '@shared/tools/bitsmixer/projection/template';
import { templateDetectId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import type { OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { projectGraph } from '../engine/graph-glue';
import { applyHistory, finishTemplateBytes, flushHistory, resetHistory } from './history';
import { currentSheet, useSheetStore } from './sheet-store';
import { templateRemovedWires } from './template-edits';
import { portsOf } from './ports';
import { rowsShown } from './param-rows';
import { nodeToDoc } from '@/bitsmixer/features/document/manifest-glue';
import { specOf } from '@/bitsmixer/engine/ops';
import { projectDefinition } from '@shared/tools/bitsmixer/projection';
import { readChains } from '@shared/format/bitsmixer/chains';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';

const store = useSheetStore.getState;
const node = (id: string) => store().nodes.find(n => n.id === id) as OpNode;
const rules = (id: string) => templateRules(node(id).params);
const slotPorts = (id: string) =>
  portsOf(node(id))
    .filter(p => p.direction === 'in' && !p.param)
    .map(p => p.id);
const wiresInto = (id: string) =>
  store()
    .edges.filter(e => e.to.node === id)
    .map(e => [e.from.node, e.to.port]);

function template(text: string): string {
  const id = store().addNode({ kind: 'op', op: TEMPLATE_OP }, { x: 0, y: 0 });
  expect(store().editTemplate(id, text)).toBe(true);
  flushHistory();
  return id;
}

beforeEach(() => {
  store().reset();
  resetHistory();
});

it('has a port per slot, by name, and starts at the op’s default', () => {
  const id = store().addNode({ kind: 'op', op: TEMPLATE_OP }, { x: 0, y: 0 });
  expect(node(id).params).toMatchObject({ template: 'Hello, ${name}!' });
  expect(slotPorts(id)).toEqual(['name']);
  store().editTemplate(id, '${b}${a}${b}');
  expect(slotPorts(id)).toEqual(['b', 'a']);
  // An edit that changes nothing is no edit
  expect(store().editTemplate(id, '${b}${a}${b}')).toBe(false);
  expect(store().editTemplate(id, '${b')).toBe(false);
  // The slots' rules are the node's own controls, never a row
  const spec = specOf(TEMPLATE_OP);
  expect(spec && rowsShown(spec, node(id).params, new Set())).toEqual(['template']);
});

it('keeps wires through edits elsewhere and a rename, and maps them to the engine’s ports', () => {
  const id = template('{"user": "${name}", "id": ${id}}');
  const text = store().addNode({ kind: 'input' }, { x: 0, y: 0 });
  const number = store().addNode({ kind: 'input.number' }, { x: 0, y: 0 });
  expect(store().connect({ node: text, port: 'out' }, { node: id, port: 'name' })).toBe(true);
  expect(store().connect({ node: number, port: 'out' }, { node: id, port: 'id' })).toBe(true);
  store().setTemplateRule(id, 'name', { escape: 'json' });
  flushHistory();
  expect(projectGraph(currentSheet()).wires).toEqual(
    expect.arrayContaining([
      { from: `${text}.out`, to: `${id}.slot1` },
      { from: `${number}.out`, to: `${id}.slot2` },
    ])
  );

  store().editTemplate(id, '{"id": ${id}, "user": "${name}"}');
  flushHistory();
  expect(wiresInto(id)).toEqual([
    [text, 'name'],
    [number, 'id'],
  ]);
  expect(projectGraph(currentSheet()).wires).toEqual(
    expect.arrayContaining([
      { from: `${number}.out`, to: `${id}.slot1` },
      { from: `${text}.out`, to: `${id}.slot2` },
    ])
  );

  store().editTemplate(id, '{"id": ${id}, "user": "${login}"}');
  flushHistory();
  expect(wiresInto(id)).toEqual([
    [text, 'login'],
    [number, 'id'],
  ]);
  expect(rules(id)).toEqual([{ name: 'id' }, { name: 'login', escape: 'json', bytes: 'detect' }]);
  expect(templateRemovedWires.get(node(id).params)).toBeUndefined();
});

it('says how many wires an edit removed, and Ctrl+Z brings them back', () => {
  const id = template('${a}-${b}');
  const a = store().addNode({ kind: 'input' }, { x: 0, y: 0 });
  const b = store().addNode({ kind: 'input.number' }, { x: 0, y: 0 });
  store().connect({ node: a, port: 'out' }, { node: id, port: 'a' });
  store().connect({ node: b, port: 'out' }, { node: id, port: 'b' });
  store().setTemplateRule(id, 'a', { missing: 'empty', escape: 'url' });
  flushHistory();

  store().editTemplate(id, 'just ${b}');
  flushHistory();
  expect(wiresInto(id)).toEqual([[b, 'b']]);
  expect(templateRemovedWires.get(node(id).params)).toBe(1);
  // The next edit says nothing more
  store().editTemplate(id, 'only ${b}');
  flushHistory();
  expect(templateRemovedWires.get(node(id).params)).toBeUndefined();

  expect(applyHistory('undo')).toBe(true);
  expect(applyHistory('undo')).toBe(true);
  expect(wiresInto(id)).toEqual([
    [a, 'a'],
    [b, 'b'],
  ]);
  expect(rules(id)).toEqual([
    { name: 'a', escape: 'url', missing: 'empty', bytes: 'detect' },
    { name: 'b' },
  ]);
});

it('detects a bytes slot’s rule from its first value, outside the history', () => {
  const id = template('${blob}');
  const input = store().addNode({ kind: 'input' }, { x: 0, y: 0 });
  const number = store().addNode({ kind: 'input.number' }, { x: 0, y: 0 });
  const from = { node: input, port: 'out' };
  const to = { node: id, port: 'blob' };

  // A number is no bytes: nothing to detect
  store().connect({ node: number, port: 'out' }, to);
  flushHistory();
  expect(rules(id)).toEqual([{ name: 'blob' }]);

  store().connect(from, to);
  flushHistory();
  expect(rules(id)).toEqual([{ name: 'blob', bytes: 'detect' }]);
  const detector = templateDetectId(id, 'blob');
  expect(projectGraph(currentSheet()).nodes[detector]).toMatchObject({
    op: 'text.encoding.detect',
  });
  expect(projectGraph(currentSheet()).wires).toContainEqual({
    from: `${input}.out`,
    to: `${detector}.in`,
  });

  // An answer for another wire changes nothing
  finishTemplateBytes(id, 'blob', { node: number, port: 'out' }, 'text');
  expect(rules(id)[0].bytes).toBe('detect');
  finishTemplateBytes(id, 'blob', from, 'text');
  expect(rules(id)).toEqual([{ name: 'blob', bytes: 'text' }]);
  expect(projectGraph(currentSheet()).nodes[detector]).toBeUndefined();

  // The user's choice from then on; the same source wired again keeps it
  store().setTemplateRule(id, 'blob', { bytes: 'hex' });
  store().connect(from, to);
  flushHistory();
  expect(rules(id)[0].bytes).toBe('hex');

  // Undo and redo never bring the pending rule back
  expect(applyHistory('undo')).toBe(true);
  expect(rules(id)[0].bytes).toBe('text');
  expect(applyHistory('undo')).toBe(true);
  expect(wiresInto(id)).toEqual([[number, 'blob']]);
  expect(applyHistory('redo')).toBe(true);
  expect(rules(id)[0].bytes).toBe('text');
});

it('maps a Template’s wires inside a Chain', () => {
  const id = template('${a}${b}');
  const definition: ChainDoc = {
    id: 'ch-0123456789abcdef0123456789abcdef',
    defVersion: 1,
    hash: `sha256:${'0'.repeat(64)}`,
    history: [],
    card: { name: 'Fill' },
    sources: [],
    inputs: [{ port: 'i1', node: 'input' }],
    outputs: [{ port: 'o1', node: 'output' }],
    params: [],
    pair: null,
    view: { zoom: 1, pan: { x: 0, y: 0 } },
    sheet: {
      nodes: [
        {
          id: 'input',
          type: 'chainInput',
          x: 0,
          y: 0,
          port: 'i1',
          name: 'Value',
          order: 0,
          valueType: 'text',
        },
        nodeToDoc(node(id)),
        {
          id: 'output',
          type: 'chainOutput',
          x: 0,
          y: 0,
          port: 'o1',
          name: 'Text',
          order: 0,
          valueType: 'text',
        },
      ],
      edges: [
        { from: { node: 'input', port: 'out' }, to: { node: id, port: 'b' } },
        { from: { node: id, port: 'out' }, to: { node: 'output', port: 'in' } },
      ],
    },
  };
  const graph = projectDefinition(definition, readChains([]), specOf);
  expect(graph.wires).toContainEqual({ from: 'input.out', to: `${id}.slot2` });
});
