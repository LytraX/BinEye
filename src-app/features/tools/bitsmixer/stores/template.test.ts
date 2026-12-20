import { TEMPLATE_OP, templateRules } from '@shared/tools/bitsmixer/projection/template';
import { templateDetectId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import type { OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { projectGraph } from '../engine/graph-glue';
import { applyHistory, finishTemplateBytes, flushHistory, resetHistory } from './history';
import { currentSheet, useSheetStore } from './sheet-store';
import { templateRemovedWires } from '@shared/tools/bitsmixer/edit/template-edits';
import { portsOf } from '@shared/tools/bitsmixer/edit/wires';
import { rowsShown } from '@shared/tools/bitsmixer/param-rows';
import { nodeToDoc } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { specOf } from '@shared/tools/bitsmixer/ops';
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
  expect(slotPorts(id)).toEqual(['slot:name']);
  store().editTemplate(id, '${b}${a}${b}');
  expect(slotPorts(id)).toEqual(['slot:b', 'slot:a']);
  // An edit that changes nothing is no edit
  expect(store().editTemplate(id, '${b}${a}${b}')).toBe(false);
  expect(store().editTemplate(id, '${b')).toBe(false);
  // The slots' rules are the node's own controls, never a row
  const spec = specOf(TEMPLATE_OP);
  expect(spec && rowsShown(spec, node(id).params, new Set())).toEqual(['template', 'syntax']);
});

it('keeps wires through edits elsewhere and a rename, and maps them to the engine’s ports', () => {
  const id = template('{"user": "${name}", "id": ${id}}');
  const text = store().addNode({ kind: 'input' }, { x: 0, y: 0 });
  const number = store().addNode({ kind: 'input.number' }, { x: 0, y: 0 });
  expect(store().connect({ node: text, port: 'out' }, { node: id, port: 'slot:name' })).toBe(true);
  expect(store().connect({ node: number, port: 'out' }, { node: id, port: 'slot:id' })).toBe(true);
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
    [text, 'slot:name'],
    [number, 'slot:id'],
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
    [text, 'slot:login'],
    [number, 'slot:id'],
  ]);
  expect(rules(id)).toEqual([{ name: 'id' }, { name: 'login', escape: 'json', bytes: 'detect' }]);
  expect(templateRemovedWires.get(node(id).params)).toBeUndefined();
});

it('says how many wires an edit removed, and Ctrl+Z brings them back', () => {
  const id = template('${a}-${b}');
  const a = store().addNode({ kind: 'input' }, { x: 0, y: 0 });
  const b = store().addNode({ kind: 'input.number' }, { x: 0, y: 0 });
  store().connect({ node: a, port: 'out' }, { node: id, port: 'slot:a' });
  store().connect({ node: b, port: 'out' }, { node: id, port: 'slot:b' });
  store().setTemplateRule(id, 'a', { missing: 'empty', escape: 'url' });
  flushHistory();

  store().editTemplate(id, 'just ${b}');
  flushHistory();
  expect(wiresInto(id)).toEqual([[b, 'slot:b']]);
  expect(templateRemovedWires.get(node(id).params)).toBe(1);
  // The next edit says nothing more
  store().editTemplate(id, 'only ${b}');
  flushHistory();
  expect(templateRemovedWires.get(node(id).params)).toBeUndefined();

  expect(applyHistory('undo')).toBe(true);
  expect(applyHistory('undo')).toBe(true);
  expect(wiresInto(id)).toEqual([
    [a, 'slot:a'],
    [b, 'slot:b'],
  ]);
  expect(rules(id)).toEqual([
    { name: 'a', escape: 'url', missing: 'empty', bytes: 'detect' },
    { name: 'b' },
  ]);
});

it('reads each item of a list of bytes by itself, with no rule kept from the first', () => {
  const id = template('${blob}');
  const input = store().addNode({ kind: 'input' }, { x: 0, y: 0 });
  const split = store().addNode({ kind: 'op', op: 'list.split.split' }, { x: 0, y: 0 });
  store().connect({ node: input, port: 'out' }, { node: split, port: 'in' });
  store().connect({ node: split, port: 'out' }, { node: id, port: 'slot:blob' });
  flushHistory();
  expect(rules(id)).toEqual([{ name: 'blob', bytes: 'detect' }]);
  expect(projectGraph(currentSheet()).nodes[templateDetectId(id, 'blob')]).toBeUndefined();
});

it('detects a bytes slot’s rule from its first value, outside the history', () => {
  const id = template('${blob}');
  const input = store().addNode({ kind: 'input' }, { x: 0, y: 0 });
  const number = store().addNode({ kind: 'input.number' }, { x: 0, y: 0 });
  const from = { node: input, port: 'out' };
  const to = { node: id, port: 'slot:blob' };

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
  expect(wiresInto(id)).toEqual([[number, 'slot:blob']]);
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
        { from: { node: 'input', port: 'out' }, to: { node: id, port: 'slot:b' } },
        { from: { node: id, port: 'out' }, to: { node: 'output', port: 'in' } },
      ],
    },
  };
  const graph = projectDefinition(definition, readChains([]), specOf);
  expect(graph.wires).toContainEqual({ from: 'input.out', to: `${id}.slot2` });
});

it('takes a slot named as the op’s own output: both wired, each to its own port', () => {
  const id = template('{"out": "${out}", "in": "${in}"}');
  const a = store().addNode({ kind: 'input' }, { x: 0, y: 0 });
  const b = store().addNode({ kind: 'input' }, { x: 0, y: 0 });
  const after = store().addNode({ kind: 'op', op: 'text.case.change' }, { x: 0, y: 0 });
  expect(slotPorts(id)).toEqual(['slot:out', 'slot:in']);
  expect(store().connect({ node: a, port: 'out' }, { node: id, port: 'slot:out' })).toBe(true);
  expect(store().connect({ node: b, port: 'out' }, { node: id, port: 'slot:in' })).toBe(true);
  expect(store().connect({ node: id, port: 'out' }, { node: after, port: 'in' })).toBe(true);
  flushHistory();
  expect(projectGraph(currentSheet()).wires).toEqual(
    expect.arrayContaining([
      { from: `${a}.out`, to: `${id}.slot1` },
      { from: `${b}.out`, to: `${id}.slot2` },
      { from: `${id}.out`, to: `${after}.in` },
    ])
  );
  // Each port once among the node's ports
  const ids = portsOf(node(id)).map(p => p.direction + ':' + p.id);
  expect(new Set(ids).size).toBe(ids.length);
});

it('renames a slot used twice, every place, its wire and rules kept, one undo step', () => {
  const id = template('${a} and ${a} or ${b}');
  const a = store().addNode({ kind: 'input' }, { x: 0, y: 0 });
  store().connect({ node: a, port: 'out' }, { node: id, port: 'slot:a' });
  store().setTemplateRule(id, 'a', { escape: 'json' });
  flushHistory();

  expect(store().renameTemplateSlot(id, 'a', 'b')).toBe(false);
  expect(store().renameTemplateSlot(id, 'a', '9x')).toBe(false);
  expect(store().renameTemplateSlot(id, 'a', 'user')).toBe(true);
  flushHistory();
  expect(node(id).params.template).toBe('${user} and ${user} or ${b}');
  expect(wiresInto(id)).toEqual([[a, 'slot:user']]);
  expect(rules(id)).toEqual([{ name: 'user', escape: 'json', bytes: 'detect' }, { name: 'b' }]);
  expect(templateRemovedWires.get(node(id).params)).toBeUndefined();

  expect(applyHistory('undo')).toBe(true);
  expect(node(id).params.template).toBe('${a} and ${a} or ${b}');
  expect(wiresInto(id)).toEqual([[a, 'slot:a']]);
});

it('changes the syntax: the text read again, a name still there keeps its wire', () => {
  const id = template('${a} %b% $c');
  const a = store().addNode({ kind: 'input' }, { x: 0, y: 0 });
  store().connect({ node: a, port: 'out' }, { node: id, port: 'slot:a' });
  store().setTemplateRule(id, 'a', { escape: 'url' });
  flushHistory();

  // The shell's reads ${a} and $c: a keeps its wire and rule
  store().setParam(id, 'syntax', 'shell');
  flushHistory();
  expect(node(id).params.syntax).toBe('shell');
  expect(slotPorts(id)).toEqual(['slot:a', 'slot:c']);
  expect(wiresInto(id)).toEqual([[a, 'slot:a']]);
  expect(rules(id)[0]).toMatchObject({ name: 'a', escape: 'url' });

  // The percent signs' reads only %b%: a's wire goes, said on the node, one undo step brings it
  // back
  store().setParam(id, 'syntax', 'percent');
  flushHistory();
  expect(slotPorts(id)).toEqual(['slot:b']);
  expect(wiresInto(id)).toEqual([]);
  expect(templateRemovedWires.get(node(id).params)).toBe(1);
  expect(applyHistory('undo')).toBe(true);
  expect(node(id).params.syntax).toBe('shell');
  expect(wiresInto(id)).toEqual([[a, 'slot:a']]);
});

it("doesn't switch to a syntax that refuses the text: nothing changes, no undo step", () => {
  const id = template('${a} {b');
  flushHistory();
  const before = store().nodes;
  // The braces' syntax reads {b as a slot never closed
  expect(store().setTemplateSyntax(id, 'brace')).toBe(false);
  store().setParam(id, 'syntax', 'brace');
  flushHistory();
  expect(store().nodes).toBe(before);
  expect(node(id).params.syntax ?? 'dollar').toBe('dollar');
  expect(slotPorts(id)).toEqual(['slot:a']);
});

it('resizes from its corner, at least its least size, and the document keeps it', () => {
  const id = template('${a}');
  store().resizeNode(id, 10, 10);
  expect([node(id).width, node(id).height]).toEqual([340, 56]);
  store().resizeNode(id, 640.4, 300.6);
  expect(nodeToDoc(node(id))).toMatchObject({ type: 'op', width: 640, height: 301 });
  // Another op has no size of its own
  const other = store().addNode({ kind: 'op', op: 'text.case.change' }, { x: 0, y: 0 });
  store().resizeNode(other, 640, 300);
  expect('width' in node(other)).toBe(false);
});
