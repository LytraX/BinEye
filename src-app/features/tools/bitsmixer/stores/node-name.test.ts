import '@i18n';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { collapse, copiedChain, expand, sheetPlan } from './chain-actions';
import { useChainsStore } from './chains';
import { applyHistory, flushHistory, resetHistory, useHistoryStore } from './history';
import { nameNode, nodeAddress } from './node-name';
import { canRename, editedName } from '@shared/tools/bitsmixer/edit/node-name';
import { goTo, useOpenChain } from './open-chain';
import { useSheetStore } from './sheet-store';
import { type NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import { useSheetsStore } from './sheets-store';
import { useSourceStore } from './source-store';

const sheet = useSheetStore.getState;
const node = (id: string) => sheet().nodes.find(n => n.id === id);
const title = (id: string) => nodeTitle(node(id));
const titles = () => sheet().nodes.map(nodeTitle);
let place = 0;
const add = (kind: NewNode) => sheet().addNode(kind, { x: 400 * place++, y: 0 });
const wire = (from: string, to: string, port = 'in') =>
  sheet().connect({ node: from, port: 'out' }, { node: to, port });

beforeEach(() => {
  place = 0;
  useChainsStore.getState().reset();
  useSourceStore.getState().reset();
  useSheetsStore.getState().loadAll(
    [
      {
        id: 'sheet-1',
        displayName: 'First',
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        hideSpeedNotes: false,
        frames: [],
      },
    ],
    'sheet-1'
  );
});

describe('naming a node', () => {
  it.each([
    ['input', 'Input'],
    ['input.number', 'Number'],
    ['input.list', 'List'],
    ['monitor.hex', 'Hex view'],
    ['monitor.text', 'Text view'],
    ['monitor.tree', 'Tree view'],
    ['monitor.check', 'Check'],
    ['monitor.diff', 'Diff'],
    ['monitor.report', 'Report'],
    ['monitor.entropy', 'Entropy view'],
    ['monitor.image', 'Image view'],
    ['monitor.save', 'Save to file'],
  ] as const)('%s: its name is its title, and without one its kind is', (kind, unnamed) => {
    const id = add({ kind } as NewNode);
    expect(title(id)).toBe(unnamed);
    expect(nameNode(id, ' Key (hex) ')).toBeNull();
    expect(title(id)).toBe('Key (hex)');
    expect(editedName(node(id) as never)).toBe('Key (hex)');
    expect(nameNode(id, '')).toBeNull();
    expect(node(id)).not.toHaveProperty('name');
    expect(title(id)).toBe(unnamed);
  });

  it('a File is called what its file is, until it has a name; the file’s is never its name', () => {
    const file = (id: string, name: string) => {
      useSourceStore.getState().put(id, {
        ref: { id, kind: 'file', kindVersion: 1, mode: 'linked', name, path: null } as never,
        state: 'ready',
        value: null,
        size: 1,
      });
      const added = add({ kind: 'file' });
      sheet().setSource(added, id);
      return added;
    };
    const long = `${'🎞'.repeat(90)}.mkv`;
    const a = file('src-1', long);
    const b = file('src-2', long);
    expect([title(a), title(b)]).toEqual([long, long]);
    expect(editedName(node(a) as never)).toBe('');
    // A file's name is no name of the sheet's: another node can have it
    const input = add({ kind: 'input' });
    useSourceStore.getState().put('src-2', {
      ref: { id: 'src-2', kind: 'file', kindVersion: 1, mode: 'linked', name: 'a.bin' } as never,
      state: 'ready',
      value: null,
      size: 1,
    });
    expect(nameNode(input, 'a.bin')).toBeNull();
    expect(title(b)).toBe('a.bin');

    expect(nameNode(a, 'Film')).toBeNull();
    sheet().setSource(a, 'src-2');
    expect(title(a)).toBe('Film');
    expect(nameNode(a, '')).toBeNull();
    expect(title(a)).toBe('a.bin');
    expect(node(a)).not.toHaveProperty('name');
  });

  it('refuses a name in use and one that breaks a rule, in words, and changes nothing', () => {
    const key = add({ kind: 'input' });
    const view = add({ kind: 'monitor.hex' });
    nameNode(key, 'Key');
    const before = sheet().nodes;
    expect(nameNode(view, 'Key')).toBe('Another node on this sheet is named “Key”.');
    expect(nameNode(view, 'a\tb')).toBe('A name can’t have line breaks or control characters.');
    expect(nameNode(view, 'x'.repeat(65))).toBe('A name has at most 64 characters.');
    expect(sheet().nodes).toBe(before);
    // Upper and lower case are two names; "é" typed on two systems is one
    expect(nameNode(view, 'key')).toBeNull();
    expect(nameNode(key, 'Caf\u00e9')).toBeNull();
    expect(nameNode(view, 'Cafe\u0301')).not.toBeNull();
  });

  it('confirms a document’s duplicate as it is', () => {
    const [a, b] = [add({ kind: 'input' }), add({ kind: 'input' })];
    for (const id of [a, b]) sheet().setNodeName(id, 'Twin');
    const before = sheet().nodes;
    expect(nameNode(a, 'Twin')).toBeNull();
    expect(sheet().nodes).toBe(before);
    expect(nameNode(a, 'Twin ')).not.toBeNull();
  });

  it('names no op, instance or reroute', () => {
    const ids = [add({ kind: 'op', op: 'encode.hex.encode' }), add({ kind: 'reroute' })];
    for (const id of ids) {
      expect(canRename(node(id) as never)).toBe(false);
      expect(nameNode(id, 'X')).toBeNull();
      expect(node(id)).not.toHaveProperty('name');
    }
  });

  it('is one step, undone and redone', () => {
    const id = add({ kind: 'input' });
    resetHistory();
    nameNode(id, 'Key');
    flushHistory();
    expect(useHistoryStore.getState().undo).toBeDefined();
    applyHistory('undo');
    expect(title(id)).toBe('Input');
    applyHistory('redo');
    expect(title(id)).toBe('Key');
  });
});

/** A named key and message into an HMAC, its tag into a named view; returns their ids */
function tagSheet() {
  const key = add({ kind: 'input' });
  const message = add({ kind: 'input' });
  const op = add({ kind: 'op', op: 'hash.hmac.digest' });
  const view = add({ kind: 'monitor.hex' });
  wire(message, op);
  wire(key, op, 'key');
  wire(op, view);
  nameNode(key, 'Key');
  nameNode(message, 'Message');
  nameNode(view, 'Tag');
  return { key, message, op, view };
}
const instance = () => sheet().nodes.find(n => n.kind === 'chain');
const ports = (kind: 'chainInput' | 'chainOutput') =>
  sheet().nodes.flatMap(n => (n.kind === kind ? [(n.raw as { name: string }).name] : []));

describe('a chain’s ports and the nodes’ names', () => {
  it('Collapse calls a port what the named input, or the named view of its value, is', () => {
    const { op } = tagSheet();
    expect(collapse([op])).toBe(true);
    expect(ports('chainInput').sort()).toEqual(['Key', 'Message']);
    expect(ports('chainOutput')).toEqual(['Tag']);
    // In the chain, a node's address is under the chain's id
    expect(nodeAddress('n1')).toBe(`${useOpenChain.getState().levels[0].chain.id}/n1`);
    goTo(0);
    expect(nodeAddress('n1')).toBe('sheet-1/n1');
  });

  it('a sheet saved as a chain has its named inputs, and its result under its view’s name', () => {
    tagSheet();
    const chain = copiedChain(sheetPlan('sheet-1'));
    const names = (type: string) =>
      chain?.sheet.nodes.flatMap(n => (n.type === type ? [(n as { name: string }).name] : []));
    expect(names('chainInput')?.sort()).toEqual(['Key', 'Message']);
    expect(names('chainOutput')).toEqual(['Tag']);
  });

  it('refuses a name another port of the side has; the other side may have it', () => {
    const { op } = tagSheet();
    collapse([op]);
    const input = sheet().nodes.find(n => n.kind === 'chainInput');
    const other = editedName(input as never) === 'Key' ? 'Message' : 'Key';
    expect(nameNode(input?.id ?? '', other)).toBe(
      `Another input of this chain is named “${other}”.`
    );
    expect(nameNode(input?.id ?? '', 'Tag')).toBeNull();
    // A port always has a name: an empty one leaves it
    expect(nameNode(input?.id ?? '', ' ')).toBeNull();
    expect(ports('chainInput')).toContain('Tag');
    goTo(0);
  });

  it('a new port gets no name another of its side has', () => {
    const { op } = tagSheet();
    collapse([op]);
    const named = (id: string) => editedName(node(id) as never);
    const first = named(add({ kind: 'chainInput' }));
    expect(first).toMatch(/^Input \d+$/);
    const next = `Input ${Number(first.slice(6)) + 1}`;
    const key = sheet().nodes.find(n => n.kind === 'chainInput');
    expect(nameNode(key?.id ?? '', next)).toBeNull();
    // Another number, and a name the app gave still
    const second = named(add({ kind: 'chainInput' }));
    expect(second).toMatch(/^Input \d+$/);
    expect(new Set(ports('chainInput')).size).toBe(4);
    expect(named(add({ kind: 'chainOutput' }))).toMatch(/^Output \d+$/);
    goTo(0);
  });

  it('Expand brings the named nodes back, with a number where the sheet has the name by now', () => {
    const { key, message, op, view } = tagSheet();
    // It opens what it made
    collapse([key, message, op]);
    goTo(0);
    // Moved in, the named inputs left their names free
    nameNode(view, 'Key');
    flushHistory();
    expand(instance()?.id as string);
    expect(titles()).toEqual(expect.arrayContaining(['Key', 'Key 2', 'Message']));
    expect(titles()).toHaveLength(4);
    flushHistory();
    applyHistory('undo');
    expect(instance()).toBeDefined();
  });
});
