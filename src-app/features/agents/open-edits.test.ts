/** An agent's changes of the open document, with the page's own stores: what the model test can't */
import '@i18n';
import { TextDecoder, TextEncoder } from 'node:util';
import { parseManifest, serializeManifest, type ManifestDoc } from '@shared/format/bitsmixer';
import { createEmptyDocument, serializeDocument } from '@shared/format/words';
import type { AgentsEvent } from '@shared/host/bindings';
import { CONTAINER } from '@shared/headless/test-host';
import '@/bitsmixer/features/document/open';
import { documents } from '@/bitsmixer/features/document/document';
import {
  chainWith,
  instanceOf,
  parsed,
  sheetWith,
} from '@/bitsmixer/features/document/newer-parts-test-utils';
import {
  applyHistory,
  historyActionLabel,
  rewriteHistorySource,
  useHistoryStore,
} from '@/bitsmixer/stores/history';
import { goTo, openAlone, openInstance, useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useParamDrafts } from '@/bitsmixer/stores/param-drafts';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { applyHistoryStep as applyWordsHistory, openDocument } from '@/words/stores';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import '@features/tools/words/open-document-source';
import { bytesToHex } from '@shared/utils/hex';
import { markLoad } from '@utils/load-marks';
import { MCP_TOOLS } from '@shared/mcp/tools';
import { askPage, closesAfter, connectPage, TestAgent, type Reply } from './agent-test-utils';

Object.assign(globalThis, { TextDecoder, TextEncoder });

const encoder = new TextEncoder();
const sheet = useSheetStore.getState;
const ENTRY = 'sources/src-3/1.bin';

/** An Input into Hex encode into a Text view, and an embedded Input on a second sheet */
function twoSheets(): ManifestDoc {
  const chain = chainWith();
  const base = sheetWith([instanceOf(chain)], [], [chain]);
  return parsed({
    ...base,
    sheets: [
      ...base.sheets,
      {
        ...{ id: 'sheet-2', displayName: 'Second', zoom: 1, pan: { x: 0, y: 0 } },
        nodes: [{ id: 'big', type: 'input', x: 0, y: 0, source: 'src-3' }],
        edges: [],
      },
    ],
    sources: [
      ...base.sources,
      {
        ...{ id: 'src-3', kind: 'data', kindVersion: 1, mode: 'embedded', form: 'hex', size: 9000 },
        ...{ entry: ENTRY, masking: null },
      },
    ],
  });
}

function open(manifest = twoSheets()): void {
  const opened = documents as unknown as {
    show(m: ManifestDoc, resolve: boolean): void;
    base: object;
    homes: Map<string, string>;
  };
  opened.base = { doc: 'base-1', file: 'f1', writable: true };
  opened.homes = new Map([[ENTRY, 'base-1']]);
  useDocStore.getState().set({ path: null, name: 'a.bitsmixer.bineye', isNew: false });
  opened.show(manifest, false);
}

function container(manifest: ManifestDoc): Uint8Array {
  const text = encoder.encode(serializeManifest(manifest));
  const all = new Uint8Array(CONTAINER.length + text.length);
  all.set(CONTAINER);
  all.set(text, CONTAINER.length);
  return all;
}

const agent = (more = {}) =>
  new TestAgent(
    {
      files: { '/work/a.bitsmixer.bineye': CONTAINER },
      entries: [ENTRY],
      otherValues: encoder.encode('v'),
      ...more,
    },
    { f1: '/work/a.bitsmixer.bineye' }
  );

/** An agent that has read the document, and how it edits it */
async function reader(more = {}) {
  const one = agent(more);
  const id = await one.idOf('bitsmixer');
  const { revision = '' } = await one.call('describe_document', { document: id });
  const edit = (edits: object[], over = revision) =>
    one.call('edit_document', { document: id, revision: over, edits });
  return { one, id, revision, edit };
}

const label = () => {
  const { undo } = useHistoryStore.getState();
  return undo && historyActionLabel(undo.name);
};
const press = (type: string) => document.dispatchEvent(new Event(type));

beforeAll(() => {
  markLoad('doc-restored');
  connectPage();
});
beforeEach(() => open());

describe('an agent’s change of the open document', () => {
  it('is one step with its name, and leaves what it didn’t change the object it was', async () => {
    const { edit, id, revision } = await reader();
    const before = sheet();
    const sources = useSourceStore.getState().sources;
    const made = await edit([
      { do: 'add_node', type: 'input', as: 'a', sheet: 'sheet-1' },
      { do: 'set_value', node: 'a', text: 'typed' },
      { do: 'add_node', type: 'monitor.text', as: 'b', sheet: 'sheet-1' },
      { do: 'connect', sheet: 'sheet-1', from: 'a', to: 'b' },
    ]);
    expect(made.error).toBeUndefined();
    expect(made).toMatchObject({ document: 'a.bitsmixer.bineye', openId: id });
    expect(made.revision).not.toBe(revision);
    expect(label()).toBe('Claude Code: 2 nodes added');
    for (const node of before.nodes) expect(sheet().nodes).toContain(node);
    for (const edge of before.edges) expect(sheet().edges).toContain(edge);
    const now = useSourceStore.getState().sources;
    for (const [source, runtime] of Object.entries(sources)) expect(now[source]).toBe(runtime);
    expect(sheet().loads).toBe(before.loads);
    applyHistory('undo');
    expect(sheet().nodes).toEqual(before.nodes);
    applyHistory('redo');
    expect(sheet().nodes).toHaveLength(before.nodes.length + 2);
  });

  it('keeps the definition the user has open, and leaves one whose instance goes', async () => {
    const { edit } = await reader();
    openInstance('use');
    const inside = sheet().nodes;
    const first = await edit([{ do: 'move_node', sheet: 'sheet-1', node: 'view', x: 900, y: 1 }]);
    expect(first.error).toBeUndefined();
    expect(useOpenChain.getState().levels).toHaveLength(1);
    expect(sheet().nodes).toBe(inside);
    await edit([{ do: 'remove_node', sheet: 'sheet-1', node: 'use' }], first.revision);
    expect(useOpenChain.getState().levels).toHaveLength(0);
    expect(sheet().nodes.find(node => node.id === 'view')).toMatchObject({ x: 900 });
    applyHistory('undo');
    expect(ask().content).toMatch(/"id":\s*"use"/);
  });

  const CONSTANT = { kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'own' };
  const withConstant = () => {
    const chain = chainWith([{ id: 'k', type: 'input', x: 0, y: 0, source: 'src-1' }], {
      sources: [{ id: 'src-1', ...CONSTANT }],
    } as never);
    return sheetWith([instanceOf(chain)], [], [chain]);
  };

  it('keeps the definition open while its instance is moved or arranged, and undone', async () => {
    open(withConstant());
    const { one, id, edit } = await reader();
    openInstance('use');
    const inside = sheet().nodes;
    const stays = () => {
      expect(useOpenChain.getState().levels).toHaveLength(1);
      expect(sheet().nodes).toBe(inside);
    };
    const on = { sheet: 'sheet-1', node: 'use' };
    const { revision } = await edit([{ do: 'move_node', ...on, x: 900, y: 70 }]);
    stays();
    const add = { do: 'add_node', type: 'input', sheet: 'sheet-1', at: { x: 900, y: 70 } };
    const more = await edit([add], revision);
    const arranged = await one.call('arrange_sheet', {
      ...{ document: id, revision: more.revision, sheet: 'sheet-1' },
    });
    expect(arranged.moved).toBeGreaterThan(0);
    stays();
    expect((await one.call('undo', { document: id })).error).toBeUndefined();
    stays();
    goTo(0);
    expect(sheet().nodes.find(node => node.id === 'use')).toMatchObject({ x: 900, y: 70 });
  });

  it('leaves none of a definition’s constants in the document when its instance goes', async () => {
    open(withConstant());
    const { edit } = await reader();
    const count = () => (JSON.parse(ask().content) as { sources: object[] }).sources.length;
    const before = count();
    openInstance('use');
    await edit([{ do: 'remove_node', sheet: 'sheet-1', node: 'use' }]);
    expect(useOpenChain.getState().levels).toHaveLength(0);
    expect(count()).toBe(before);
  });

  it('gives an Input no id of a constant of the definition open', async () => {
    open(withConstant());
    const { one, id, edit } = await reader();
    const add = (text: string) => [
      { do: 'add_node', type: 'input', as: 'a', sheet: 'sheet-1', name: text },
      { do: 'set_value', node: 'a', text },
    ];
    openInstance('use');
    const first = await edit(add('first'));
    goTo(0);
    expect(ask().content).toContain('"value": "first"');
    openInstance('use');
    const made = await edit(add('second'), first.revision);
    const saved = await one.call('save_chain', {
      ...{ document: id, revision: made.revision, sheet: 'sheet-1', nodes: ['hex'], name: 'H' },
    });
    expect(saved.error).toBeUndefined();
    goTo(0);
    const { sheets, sources } = JSON.parse(ask().content) as {
      sheets: { nodes: { type: string; source?: string }[] }[];
      sources: { id: string; value: string }[];
    };
    const read = sheets[0].nodes.flatMap(({ source }) => source ?? []);
    expect(read.map(one => sources.find(({ id }) => id === one)?.value).sort()).toEqual([
      'abc',
      'first',
      'second',
    ]);
  });

  it('shows the sheet before the one it takes away', async () => {
    const { edit } = await reader();
    useSheetsStore.getState().select('sheet-2');
    expect((await edit([{ do: 'remove_sheet', sheet: 'sheet-2' }])).error).toBeUndefined();
    expect(useSheetsStore.getState().activeId).toBe('sheet-1');
    expect(label()).toBe('Claude Code: 1 sheet removed');
    applyHistory('undo');
    expect(useSheetsStore.getState().tabs).toHaveLength(2);
    expect(useSourceStore.getState().sources['src-3'].value).not.toBeNull();
  });

  it('keeps an embedded value whose reference a write changed meanwhile', async () => {
    const { edit } = await reader();
    const store = useSourceStore.getState();
    const was = store.sources['src-3'];
    const next = { ...was, ref: { ...was.ref, content: 'b'.repeat(64) } as never };
    rewriteHistorySource(was.ref, next);
    store.put('src-3', next);
    const made = await edit([{ do: 'move_node', sheet: 'sheet-2', node: 'big', x: 5, y: 5 }]);
    expect(made.error).toBeUndefined();
    expect(useSourceStore.getState().sources['src-3']).toBe(next);
  });

  it('brings a chain, and an undo takes it away again', async () => {
    const { one, id, revision } = await reader();
    const made = await one.call('save_chain', {
      ...{ document: id, revision, sheet: 'sheet-1', nodes: ['hex'], name: 'Hexed' },
    });
    expect(made.error).toBeUndefined();
    expect(useChainsStore.getState().versions.some(one => one.id === made.chain)).toBe(true);
    expect(sheet().nodes.some(node => node.kind === 'op')).toBe(false);
    applyHistory('undo');
    expect(sheet().nodes.some(node => node.id === 'hex')).toBe(true);
    expect(useChainsStore.getState().versions.some(one => one.id === made.chain)).toBe(false);
  });

  it('makes a frame, a step with its own name, and an undo takes it away', async () => {
    const { edit } = await reader();
    const { nodes, edges } = sheet();
    const made = await edit([
      { do: 'add_frame', sheet: 'sheet-1', nodes: ['view'], title: 'The end', as: 'f' },
    ]);
    expect(made.error).toBeUndefined();
    expect(made.frames).toMatchObject({ f: { id: 'sheet-1/f1' } });
    expect(sheet().frames).toMatchObject([{ id: 'f1', title: 'The end' }]);
    expect([sheet().nodes, sheet().edges]).toEqual([nodes, edges]);
    expect(label()).toBe('Claude Code: 1 frame added');
    applyHistory('undo');
    expect(sheet().frames).toEqual([]);
  });

  it('removes a chain nothing uses, and an undo brings it back', async () => {
    const [chain] = useChainsStore.getState().versions;
    const { edit } = await reader();
    const held = () => useChainsStore.getState().versions.some(one => one.id === chain.id);
    const used = await edit([{ do: 'remove_chain', chain: chain.id }]);
    expect(used.error).toMatchObject({ text: expect.stringContaining('The chain is used once') });
    expect(held()).toBe(true);
    const left = await edit([{ do: 'remove_node', sheet: 'sheet-1', node: 'use' }]);
    expect(held()).toBe(true);
    const removed = await edit([{ do: 'remove_chain', chain: chain.id }], left.revision);
    expect(removed.error).toBeUndefined();
    expect(held()).toBe(false);
    expect(ask().content).not.toContain(chain.id);
    expect(label()).toBe('Claude Code: 1 chain removed');
    applyHistory('undo');
    expect(held()).toBe(true);
    expect(ask().content).toContain(chain.id);
  });

  it('leaves a chain that is open by itself', async () => {
    const [chain] = useChainsStore.getState().versions;
    const { edit } = await reader();
    const left = await edit([{ do: 'remove_node', sheet: 'sheet-1', node: 'use' }]);
    openAlone(chain);
    const refused = await edit([{ do: 'remove_chain', chain: chain.id }], left.revision);
    expect(refused.error).toMatchObject({ text: expect.stringContaining('close it first') });
    expect(useChainsStore.getState().versions).toContain(chain);
  });

  it('takes no bytes from elsewhere', () => {
    const { id, revision, content } = ask();
    const other = JSON.parse(content) as { sources: Record<string, unknown>[] };
    other.sources.push({ ...other.sources[2], id: 'src-9', entry: 'sources/src-9/1.bin' });
    const apply = { type: 'apply' as const, id, revision, wait: 0 };
    const answer = askPage({ ...apply, content: JSON.stringify(other) })?.result;
    expect(answer).toHaveProperty('refused');
    expect(askPage({ ...apply, content: '{"no":1}' })?.result).toHaveProperty('refused');
    expect(useHistoryStore.getState().undo).toBeUndefined();
  });

  /** Draws each node 1000 × 50 */
  const drawWide = () =>
    sheet().nodes.map(node => {
      const element = document.createElement('div');
      element.id = `calc-node-${node.id}`;
      Object.defineProperty(element, 'offsetWidth', { value: 1000 });
      Object.defineProperty(element, 'offsetHeight', { value: 50 });
      document.body.append(element);
      return element;
    });

  it('tells which frames go into a chain by the sizes the nodes are drawn with', async () => {
    sheet().moveNode('hex', 5000, 5000);
    sheet().addFrame({ x: 5450, y: 4950, width: 120, height: 100 });
    const drawn = drawWide();
    const { one, id, revision } = await reader();
    const made = await one.call('save_chain', {
      ...{ document: id, revision, sheet: 'sheet-1', nodes: ['hex'], name: 'Hexed' },
    });
    expect(made.error).toBeUndefined();
    expect(sheet().frames).toEqual([]);
    for (const element of drawn) element.remove();
  });

  it('lays a sheet out by the sizes its nodes are drawn with', async () => {
    const drawn = drawWide();
    const { one, id, revision } = await reader();
    await one.call('arrange_sheet', { document: id, revision, sheet: 'sheet-1' });
    const at = (node: string) => sheet().nodes.find(one => one.id === node)?.x ?? 0;
    expect([at('hex') - at('in'), at('view') - at('hex')]).toEqual([1080, 1080]);
    expect(label()).toMatch(/^Claude Code: \d nodes moved$/);
    for (const element of drawn) element.remove();
  });

  it('doesn’t tell the size of a node made with a secret', () => {
    const key = sheet().addNode({ kind: 'secret' }, { x: 0, y: 300 });
    void sheet().connect({ node: key, port: 'out' }, { node: 'hex', port: 'in' });
    const drawn = drawWide();
    const { sizes } = ask() as { sizes?: Record<string, object> };
    const given = Object.keys(sizes?.['sheet-1'] ?? {});
    expect(given).toContain('in');
    for (const id of [key, 'hex', 'view']) expect(given).not.toContain(id);
    for (const element of drawn) element.remove();
  });
});

/** The document as a server has it, from the page itself */
function ask(): { id: string; revision: string; content: string } {
  const { documents: listed } = askPage({ type: 'list' })?.result as {
    documents: { id: string; tool: string }[];
  };
  const id = listed.find(one => one.tool === 'bitsmixer')?.id ?? '';
  const copy = askPage({ type: 'document', id })?.result as { revision: string; content: string };
  return { id, ...copy };
}

describe('a change that finds the user in the middle of something', () => {
  const MOVED = /"id":\s*"view"[^}]*"x":\s*777/;
  const sent: { id: number; result: unknown }[] = [];
  let count = 5000;

  /** Asks as the host does, whose answer may come later */
  function apply(wait: number): number {
    const { id, revision, content } = ask();
    const manifest = JSON.parse(content) as { sheets: { nodes: { id: string; x: number }[] }[] };
    const view = manifest.sheets[0].nodes.find(node => node.id === 'view');
    if (view) view.x = 777;
    const request = { type: 'apply', id, revision, content: JSON.stringify(manifest), wait };
    const question = { id: ++count, session: 's', name: 'Claude Code', request };
    window.bineye?.agents?.({ type: 'question', question } as AgentsEvent);
    return count;
  }
  const answerTo = (id: number) => sent.find(one => one.id === id)?.result;

  let before: unknown;
  beforeEach(() => {
    jest.useFakeTimers();
    sent.length = 0;
    const host = window as unknown as Record<string, unknown>;
    before = host.agentsAnswer;
    const pass = before as (id: number, text: string, files: string[]) => Promise<unknown>;
    host.agentsAnswer = (id: number, text: string, files: string[]) => {
      sent.push({ id, result: JSON.parse(text) });
      return pass(id, text, files);
    };
  });
  afterEach(() => {
    Object.assign(window, { agentsAnswer: before });
    press('pointerup');
    jest.useRealTimers();
  });

  it('waits until a press is let go', () => {
    press('pointerdown');
    const id = apply(4000);
    jest.advanceTimersByTime(1000);
    expect(answerTo(id)).toBeUndefined();
    expect(ask().content).not.toMatch(MOVED);
    press('pointerup');
    jest.advanceTimersByTime(200);
    expect(answerTo(id)).toHaveProperty('revision');
    expect(ask().content).toMatch(MOVED);
  });

  it.each([
    [
      'a dialog',
      () => useDialogStore.setState({ open: true }),
      () => useDialogStore.setState({ open: false }),
    ],
    [
      'a menu',
      () => document.body.insertAdjacentHTML('beforeend', '<div role="menu"></div>'),
      () => document.querySelector('[role="menu"]')?.remove(),
    ],
    [
      'a wire in the hand',
      () => sheet().setConnectionState({ nodeId: 'in', pointId: 'out', type: 'sender' } as never),
      () => sheet().setConnectionState(null),
    ],
  ] as const)('says busy after its time with %s, which stays', (_, start, end) => {
    start();
    const id = apply(4000);
    jest.advanceTimersByTime(3500);
    expect(answerTo(id)).toBeUndefined();
    jest.advanceTimersByTime(700);
    expect(answerTo(id)).toEqual({ busy: true });
    end();
    jest.advanceTimersByTime(5000);
    expect(ask().content).not.toMatch(MOVED);
  });

  it('doesn’t wait for a list that a closed select left in the page', () => {
    const list = '<ul role="listbox" style="display: none"></ul>';
    document.body.insertAdjacentHTML('beforeend', list);
    const id = apply(4000);
    document.querySelector('[role="listbox"]')?.remove();
    expect(answerTo(id)).toHaveProperty('revision');
  });

  it('is never made after its server gave up', () => {
    press('pointerdown');
    const id = apply(4000);
    window.bineye?.agents?.({ type: 'gone', id } as AgentsEvent);
    press('pointerup');
    jest.advanceTimersByTime(5000);
    expect(answerTo(id)).toBeUndefined();
    expect(ask().content).not.toMatch(MOVED);
  });

  it('called off has its answer at once, so the host keeps no place for it', () => {
    press('pointerdown');
    const id = apply(4000);
    window.bineye?.agents?.({ type: 'off', id } as AgentsEvent);
    expect(answerTo(id)).toEqual({ busy: true });
    press('pointerup');
    jest.advanceTimersByTime(5000);
    expect(ask().content).not.toMatch(MOVED);
  });

  it('is refused when the user changed the document while it waited', () => {
    press('pointerdown');
    const id = apply(4000);
    sheet().moveNode('hex', 12, 12);
    press('pointerup');
    jest.advanceTimersByTime(200);
    expect(answerTo(id)).toEqual({ changed: true });
  });
});

describe('a call that ends early, or comes too late', () => {
  it('says that the change was made when the user stops the agent in it', async () => {
    const { one, edit } = await reader();
    const host = globalThis.bineyeHost;
    const asked = host.askWindows.bind(host);
    host.askWindows = (request, ...rest) => {
      const answers = asked(request, ...rest);
      if (request.includes('"apply"')) one.log.agentStopped = true;
      return answers;
    };
    const reply = await edit([{ do: 'move_node', sheet: 'sheet-1', node: 'view', x: 4, y: 4 }]);
    expect(reply.error?.key).toBe('mcp.app.stopped');
    const { revision } = ask();
    expect(reply.error?.text).toContain(revision);
    expect(label()).toBe('Claude Code: 1 node moved');
  });

  it('says when it can’t know whether the change was made', async () => {
    const { edit } = await reader();
    const host = globalThis.bineyeHost;
    const asked = host.askWindows.bind(host);
    host.askWindows = (request, ...rest) =>
      request.includes('"apply"') ? [{ window: 'w1', outcome: 'gone' }] : asked(request, ...rest);
    const reply = await edit([{ do: 'move_node', sheet: 'sheet-1', node: 'view', x: 4, y: 4 }]);
    expect(reply.error?.key).toBe('mcp.app.applyGone');
  });

  it('has no document once another took its place, and no revision of the old one', async () => {
    const { one, id, revision, edit } = await reader();
    open();
    const move = [{ do: 'move_node', sheet: 'sheet-1', node: 'view', x: 4, y: 4 }];
    expect((await edit(move)).error?.key).toBe('mcp.app.documentGone');
    expect((await one.call('undo', { document: id })).error?.key).toBe('mcp.app.documentGone');
    const other = await one.idOf('bitsmixer');
    const over = await one.call('edit_document', { document: other, revision, edits: move });
    expect(over.error?.key).toBe('mcp.app.revisionUnknown');
    expect(useHistoryStore.getState().undo).toBeUndefined();
  });

  it('is refused where the app takes no edits, in the app’s words', async () => {
    const { edit } = await reader();
    useDocStore.getState().set({ hostMatch: 'older' });
    const reply = await edit([{ do: 'move_node', sheet: 'sheet-1', node: 'view', x: 4, y: 4 }]);
    useDocStore.getState().set({ hostMatch: 'same' });
    expect(reply.error?.key).toBe('mcp.app.readOnly');
    expect(reply.error?.text).toContain('This BinEye app is older than this page.');
  });

  it('names a frame that the user changed too', async () => {
    const frame = sheet().addFrame({ x: 0, y: 0, width: 400, height: 300 }) ?? '';
    const { edit } = await reader();
    sheet().changeFrame(frame, 'renameFrame', { title: 'Mine' });
    const moved = await edit([{ do: 'move_node', sheet: 'sheet-1', node: 'view', x: 4, y: 4 }]);
    expect(moved.error).toBeUndefined();
    const reply = await edit([{ do: 'set_frame', frame, colour: 'c3' }]);
    expect(reply.error?.text).toContain('since you read it: frame “Mine” (sheet-1/f1). Your');
    expect(sheet().frames).toMatchObject([{ title: 'Mine', colour: 'c1' }]);
  });

  it('names what collides, once each', async () => {
    const { edit } = await reader();
    sheet().setNodeName('view', 'Shown');
    const reply = await edit([
      { do: 'move_node', sheet: 'sheet-1', node: 'view', x: 4, y: 4 },
      { do: 'name_node', sheet: 'sheet-1', node: 'view', name: 'Mine' },
    ]);
    expect(reply.error?.text).toContain('since you read it: node “Shown” (sheet-1/view). Your');
  });
});

/** The new nodes' ids are each document's own */
const withIds = (text: string, { nodes = {} }: Reply) =>
  Object.entries(nodes as Record<string, string>).reduce(
    (all, [as, id]) => all.split(id.split('/')[1]).join(as),
    text
  );

describe('what the user sees under an agent’s change and its undo', () => {
  const draftOf = (node: string) => useParamDrafts.getState().texts[node]?.width;
  /** A hex encode whose width the user typed something refused in, and the second sheet shown */
  async function withDraft() {
    const ready = await reader();
    useParamDrafts.getState().setDraft('hex', 'width', 'no number', 'abc');
    return ready;
  }

  it('a refused text stays over the value it was typed over, and goes with it', async () => {
    const { edit, one, id } = await withDraft();
    const moved = await edit([{ do: 'move_node', sheet: 'sheet-1', node: 'hex', x: 900, y: 1 }]);
    expect(moved.error).toBeUndefined();
    expect(draftOf('hex')).toBe('abc');
    const undone = await one.call('undo', { document: id });
    expect(undone.error).toBeUndefined();
    expect(draftOf('hex')).toBe('abc');
    await edit([{ do: 'remove_node', sheet: 'sheet-1', node: 'hex' }], undone.revision);
    expect(draftOf('hex')).toBeUndefined();
  });

  it('the sheet shown, its pan and its selection stay under an undo', async () => {
    const { edit, one, id } = await withDraft();
    await edit([{ do: 'move_node', sheet: 'sheet-1', node: 'view', x: 900, y: 1 }]);
    useSheetsStore.getState().select('sheet-2');
    sheet().setViewport({ x: 7, y: 8, zoom: 2 });
    sheet().select('big', false);
    expect((await one.call('undo', { document: id })).error).toBeUndefined();
    expect(useSheetsStore.getState().activeId).toBe('sheet-2');
    expect(sheet()).toMatchObject({ viewport: { x: 7, y: 8, zoom: 2 }, selected: ['big'] });
    useSheetsStore.getState().select('sheet-1');
    expect(sheet().nodes.find(node => node.id === 'view')).not.toMatchObject({ x: 900 });
    expect(draftOf('hex')).toBe('abc');
    // The user's own redo goes to where it happened, as ever
    useSheetsStore.getState().select('sheet-2');
    applyHistory('redo');
    expect(sheet().nodes.find(node => node.id === 'view')).toMatchObject({ x: 900 });
  });
});

describe('a change that was made is told, whatever the window does after it', () => {
  it('an edit', async () => {
    const { edit, revision } = await reader();
    closesAfter('apply');
    const made = await edit([{ do: 'move_node', sheet: 'sheet-1', node: 'view', x: 900, y: 1 }]);
    expect(made.error).toBeUndefined();
    expect(made.revision).not.toBe(revision);
    // What it holds now isn't known, and what it held before isn't run in its place
    expect(made.notRun).toBeTruthy();
    expect(sheet().nodes.find(node => node.id === 'view')).toMatchObject({ x: 900 });
  });

  it('an undo', async () => {
    const { one, id, edit } = await reader();
    await edit([{ do: 'move_node', sheet: 'sheet-1', node: 'view', x: 900, y: 1 }]);
    closesAfter('undo');
    const undone = await one.call('undo', { document: id });
    expect(undone.error).toBeUndefined();
    expect(undone).toMatchObject({ undone: 'Claude Code: 1 node moved' });
    expect(undone.revision).toBeTruthy();
  });
});

describe('save_chain of a long value', () => {
  const VALUE = new Uint8Array(9000).map((_, i) => i * 7);
  const saves = async (more: object = { entryBytes: { [ENTRY]: VALUE } }) => {
    const { one, id, revision } = await reader(more);
    const save = () =>
      one.call('save_chain', {
        ...{ document: id, revision, sheet: 'sheet-2', nodes: ['big'], name: 'Kept' },
      });
    return { one, save };
  };
  const chainOf = (reply: Reply) =>
    useChainsStore.getState().versions.find(({ id }) => id === reply.chain);
  /** What the chain's one input starts with, the Input alone being it */
  const start = (reply: Reply) =>
    chainOf(reply)?.sheet.nodes.find(n => n.type === 'chainInput')?.default;

  it('takes one of the document’s container, and an undo brings it back', async () => {
    const { one, save } = await saves();
    const made = await save();
    expect(made.error).toBeUndefined();
    expect(start(made)).toEqual({ form: 'hex', value: bytesToHex(VALUE) });
    expect(useSourceStore.getState().sources['src-3']).toBeUndefined();
    expect([...one.log.held]).toEqual([]);
    applyHistory('undo');
    expect(useSourceStore.getState().sources['src-3'].value).not.toBeNull();
    expect(chainOf(made)).toBeUndefined();
  });

  it('takes one that no file has yet', async () => {
    const store = useSourceStore.getState();
    const { ref, ...source } = store.sources['src-3'];
    const entry = 'sources/src-3/2.bin';
    const typed = { ref: { ...ref, entry } as never, value: { hex: bytesToHex(VALUE) } };
    store.put('src-3', { ...source, ...typed });
    const made = await (await saves({})).save();
    expect(made.error).toBeUndefined();
    expect(start(made)).toEqual({ form: 'hex', value: bytesToHex(VALUE) });
  });

  it('reads it where a save has put it meanwhile', async () => {
    const { save } = await saves();
    const openShared = globalThis.bineyeHost.openShared.bind(globalThis.bineyeHost);
    const opens = jest
      .spyOn(globalThis.bineyeHost, 'openShared')
      .mockImplementationOnce(() => ({ error: 'missing' }))
      .mockImplementation(openShared);
    const made = await save();
    expect(made.error).toBeUndefined();
    expect(opens).toHaveBeenCalledTimes(2);
    expect(start(made)).toEqual({ form: 'hex', value: bytesToHex(VALUE) });
  });

  it('changes nothing when it can’t be read, and names the Input', async () => {
    const { one, save } = await saves({ entryBytes: { [ENTRY]: VALUE } });
    one.log.remove('/work/a.bitsmixer.bineye');
    const { content } = ask();
    const { error } = await save();
    expect(error?.text).toBe('The data of Input can’t be read, so it can’t go in a chain');
    expect(ask().content).toBe(content);
    expect([...one.log.held]).toEqual([]);
  });
});

describe('embedded bytes that aren’t where the app has them', () => {
  const PATH = '/work/a.bitsmixer.bineye';
  const run = (one: TestAgent, id: string) =>
    one.call('read_value', { document: id, output: 'sheet-2/big' });
  const lost = (reply: Reply) => JSON.stringify(reply).includes('mcp.app.bytesLost');

  it('are never taken from another version of the file', async () => {
    const marks = new Map([['base-1', new Map([[ENTRY, '9000/1']])]]);
    Object.assign(documents, { marks });
    const same = await reader({ marks: { [ENTRY]: [9000, 1] } });
    expect(lost(await run(same.one, same.id))).toBe(false);
    const other = await reader({ marks: { [ENTRY]: [9000, 2] } });
    expect(lost(await run(other.one, other.id))).toBe(true);
    marks.clear();
  });

  it('leave everything else of a moved document as it was', async () => {
    const files: Record<string, Uint8Array> = { [PATH]: CONTAINER };
    const { one, id, revision } = await reader({ files });
    one.log.remove(PATH);
    const read = await one.call('describe_document', { document: id });
    expect(read.error).toBeUndefined();
    const made = await one.call('edit_document', {
      ...{ document: id, revision },
      edits: [{ do: 'move_node', sheet: 'sheet-1', node: 'view', x: 900, y: 1 }],
    });
    expect(made.error).toBeUndefined();
    const shown = await one.call('run_document', { document: id, outputs: ['sheet-1/view'] });
    expect(shown.error).toBeUndefined();
    const big = await run(one, id);
    expect(big.error).toMatchObject({ key: 'mcp.app.bytesLost' });
    expect(big.error?.text).toContain('save_document');
    one.log.change(PATH, CONTAINER);
    expect(lost(await run(one, id))).toBe(false);
  });
});

it('each tool that takes a document says that it may be an open one', () => {
  agent();
  for (const name of ['describe_document', 'run_document', 'read_value', 'edit_document']) {
    const tool = MCP_TOOLS.find(one => one.name === name);
    expect(tool?.inputSchema().properties?.document.description).toContain('the id list_open');
  }
});

describe('the same edits on a file and on the open document', () => {
  it('give the same BitsMixer document', async () => {
    const file = '/out/same.bitsmixer.bineye';
    const manifest = sheetWith([]);
    open(manifest);
    const given = {
      folders: ['/out'],
      containers: true,
      allowed: { write: ['/out'] },
      files: { [file]: container(manifest) },
    };
    const { one, id, revision } = await reader(given);
    const edits = [
      { do: 'add_node', type: 'hash.sha2.digest', as: 'sum', sheet: 'sheet-1' },
      { do: 'connect', sheet: 'sheet-1', from: 'in', to: 'sum' },
      { do: 'add_node', type: 'monitor.check', as: 'check', sheet: 'sheet-1', name: 'Sum' },
      { do: 'set_value', sheet: 'sheet-1', node: 'in', text: 'other' },
      { do: 'name_node', sheet: 'sheet-1', node: 'view', name: 'As hex' },
      { do: 'add_sheet', name: 'More', as: 'more' },
      { do: 'add_node', type: 'input.number', as: 'n', sheet: 'more' },
      { do: 'rename_sheet', sheet: 'sheet-1', name: 'Main' },
      { do: 'add_frame', sheet: 'sheet-1', nodes: ['in', 'sum'], title: 'Hash' },
    ];
    const here = await one.call('edit_document', { document: id, revision, edits });
    const read = await one.call('describe_document', { document: file });
    const there = await one.call('edit_document', {
      ...{ document: file, revision: read.revision, edits },
    });
    expect([here.error, there.error]).toEqual([undefined, undefined]);
    const written = parseManifest(
      new TextDecoder().decode(one.log.written[file].subarray(CONTAINER.length))
    );
    if (!written.success) throw new Error('the file');
    const open_ = JSON.parse(ask().content) as ManifestDoc;
    expect(written.manifest.sheets).toEqual(parsed(open_).sheets);
    expect(written.manifest.sources).toEqual(open_.sources);
    const own = (reply: Reply) => ({
      nodes: reply.nodes,
      sheets: reply.sheets,
      errors: reply.errors,
    });
    expect(own(here)).toEqual(own(there));
  });

  it('give the same Words document', async () => {
    const file = '/out/same.bineye';
    const first = createEmptyDocument();
    const one = agent({
      ...{ folders: ['/out'], allowed: { write: ['/out'] } },
      files: { [file]: Uint8Array.from(encoder.encode(serializeDocument(first))) },
    });
    openDocument(first, { name: 'n.bineye', path: '/elsewhere/n.bineye' });
    const id = await one.idOf('words');
    const edits = [
      { do: 'set_number', sheet: first.sheets[0].id, value: '0xff' },
      { do: 'add_sheet', type: 'calculator', name: 'Sums', as: 'calc' },
      { do: 'add_node', sheet: 'calc', type: 'number', as: 'n' },
      { do: 'add_node', sheet: 'calc', type: 'monitor.number', as: 'm' },
      { do: 'connect', sheet: 'calc', from: 'n', to: 'm' },
      { do: 'add_node', sheet: 'calc', type: 'switch', as: 's' },
      { do: 'set_value', sheet: 'calc', node: 's', value: 'on' },
      { do: 'add_node', sheet: 'calc', type: 'operation.truncate', as: 't' },
      { do: 'set_param', sheet: 'calc', node: 't', param: 'targetBits', value: 16 },
      { do: 'connect', sheet: 'calc', from: 'n', to: 't' },
      { do: 'add_node', sheet: 'calc', type: 'operation.add', as: 'waits', at: { x: 0, y: 900 } },
      { do: 'connect', sheet: 'calc', from: 's', to: 'waits.A' },
      { do: 'add_frame', nodes: ['n', 'm'], title: 'Shown' },
    ];
    const replies = [];
    const texts = [];
    for (const document of [id, file]) {
      const { revision } = await one.call('describe_document', { document });
      const made = await one.call('edit_document', { document, revision, edits });
      expect(made.error).toBeUndefined();
      const copy = askPage({ type: 'document', id })?.result as { content: string };
      const text = document === id ? copy.content : new TextDecoder().decode(one.log.written[file]);
      const calc = (made.sheets as Record<string, string>).calc;
      const plain = (given: string) => given.split(calc).join('calc');
      texts.push(JSON.parse(plain(withIds(text, made))) as unknown);
      const { places, errors, unsaved, shown } = made;
      replies.push({
        ...(JSON.parse(plain(withIds(JSON.stringify({ places, errors }), made))) as object),
      });
      expect([unsaved, shown]).toEqual(
        document === id
          ? [true, { id: first.sheets[0].id, name: expect.any(String) as string }]
          : [undefined, undefined]
      );
    }
    expect(texts[0]).toEqual(texts[1]);
    expect(replies[0]).toEqual(replies[1]);
    expect(replies[0]).toMatchObject({
      places: { waits: { x: 0, y: 900 } },
      errors: [
        { node: 'calc/waits', text: expect.stringContaining('No input value: B') as string },
      ],
    });
    applyWordsHistory('undo');
    const back = askPage({ type: 'document', id })?.result as { content: string };
    expect(JSON.parse(back.content)).toEqual(JSON.parse(serializeDocument(first)));
  });
});

it('a document that is still opening has no id yet: its name comes before its sheets', async () => {
  const agent = new TestAgent();
  open();
  const id = await agent.idOf('bitsmixer');
  useDocStore.getState().set({ busy: 'opening', name: 'next.bitsmixer.bineye' });
  const { windows = [] } = await agent.call('list_open');
  expect(windows[0].documents.filter(({ tool }) => tool === 'bitsmixer')).toEqual([]);
  expect(windows[0]).toHaveProperty('text');
  useDocStore.getState().set({ busy: null });
  expect(await agent.idOf('bitsmixer')).toBe(id);
});
