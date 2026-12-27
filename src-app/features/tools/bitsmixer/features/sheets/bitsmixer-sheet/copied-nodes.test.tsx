/** Copy, cut, paste and duplicate of nodes on BitsMixer's own sheet, with the keys and the menu */
import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import {
  gripOf,
  moveMouse,
  press as pressDown,
  pressKey,
  release,
  rightClick,
  setUpPage,
} from '@features/node-canvas/canvas/several-nodes-test-utils';
import { copiedText, putCopied } from '@features/node-canvas/canvas/copied-content';
import { NodeCanvasEngineProvider } from '@features/node-canvas/engine/engine-context';
import { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import { rectsOverlap } from '@shared/domain/placement';
import { createManifest, isEmbedded, type SourceDoc } from '@shared/format/bitsmixer';
import { chainsOf, hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import type { NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';
import { runtime } from '@/bitsmixer/engine/runtime';
import { documents } from '@/bitsmixer/features/document/document';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { collapse, collapseRefused } from '@/bitsmixer/stores/chain-actions';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { applyHistory, flushHistory } from '@/bitsmixer/stores/history';
import { goTo, openInstance, useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import '@utils/blob-test-utils';
import { BitsMixerSheet } from './bitsmixer-sheet';
import { selectedNodes } from './copied-nodes';

jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
jest.mock('./export-sheet', () => ({ saveShownSheet: jest.fn() }));
jest.mock('@features/node-canvas/export/rasterize', () => ({ reducedPngScale: () => null }));
jest.mock('@/bitsmixer/engine/engine-client', () => ({
  ...jest.requireActual<object>('@/bitsmixer/engine/engine-client'),
  engineClient: () => new Promise(() => undefined),
}));
const mockSnack = jest.fn<undefined, [string]>();
jest.mock('@shared/ui/snack', () => ({
  ...jest.requireActual<object>('@shared/ui/snack'),
  showSnack: (text: string) => mockSnack(text),
}));

const MIB = 1024 * 1024;
const sheet = useSheetStore.getState;
const REVERSE: NewNode = { kind: 'op', op: 'bytes.order.reverse' };

/** The clipboard of these tests */
let held = new Map<string, string>();
const clipboard = () => ({
  files: [],
  items: [],
  types: [...held.keys()],
  setData: (type: string, value: string) => void held.set(type, value),
  getData: (type: string) => held.get(type) ?? '',
});
const textOnIt = () => copiedText(clipboard());
const putText = (text: string) => {
  held = new Map();
  act(() => putCopied(clipboard(), text, 1));
};

/** The files that the engine opened, and their bytes */
const files = new Map<string, Uint8Array>();
let opened = 0;
let readable = true;
let reading = Promise.resolve();
let refuses = false;
const client = {
  async openFile(file: File) {
    const id = `f${++opened}`;
    const bytes = new Uint8Array(await file.arrayBuffer());
    files.set(id, bytes);
    return { file: id, size: bytes.length, writable: false };
  },
  closeFile: (file: string) => Promise.resolve(void files.delete(file)),
  async readInputBytes({ file }: { file: string }, at: number, length: number) {
    await reading;
    if (!readable) throw new Error('it is gone');
    return files.get(file)?.subarray(at, at + length) ?? new Uint8Array(0);
  },
} as unknown as BmClient;

const settle = async () => {
  for (let i = 0; i < 40; i++) await act(() => Promise.resolve());
  act(() => flushHistory());
};
/** Ctrl+C, X or V as the browser has it; whether the page took it */
async function press(how: 'copy' | 'cut' | 'paste', target: Element = document.body) {
  if (how !== 'paste') held = new Map();
  const before = new Map(held);
  const took = !fireEvent[how](target, { clipboardData: clipboard() });
  if (!took) held = before;
  await settle();
  return took;
}

const add = (node: NewNode, x = 0, y = 0) => {
  let id = '';
  act(() => void (id = sheet().addNode(node, { x, y })));
  return id;
};
const connect = (from: string, to: string) =>
  act(() => void sheet().connect({ node: from, port: 'out' }, { node: to, port: 'in' }));
const select = (...ids: string[]) => act(() => sheet().setSelected(ids));
const wires = () => sheet().edges.map(e => `${e.from.node}>${e.to.node}`);
const node = (id: string) => sheet().nodes.find(n => n.id === id);
const sourceIds = () => Object.keys(useSourceStore.getState().sources);
const said = () => mockSnack.mock.calls.map(([text]) => text);

/** An embedded value that the engine has as a file */
function embedded(size: number): string {
  const id = add({ kind: 'file' });
  const file = `kept${size}`;
  files.set(
    file,
    Uint8Array.from({ length: size }, (_, i) => i * 7)
  );
  const ref: SourceDoc = {
    id: 'big',
    kind: 'file',
    kindVersion: 1,
    mode: 'embedded',
    name: 'big.bin',
    size,
    entry: 'data/big.bin',
    masking: null,
  };
  act(() => {
    useSourceStore.getState().put('big', { ref, state: 'ready', value: { file }, size });
    sheet().setSource(id, 'big');
  });
  return id;
}

const empty = {
  nodes: [],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  hideSpeedNotes: false,
  frames: [],
};
/** Another document, in this window: what is on the clipboard comes from elsewhere now */
function openAnother(): void {
  act(() => {
    useSourceStore.getState().reset();
    useChainsStore.getState().loadRead(chainsOf(undefined));
    useSheetsStore.getState().loadAll(
      [
        { id: 'a', displayName: 'First', ...empty },
        { id: 'b', displayName: 'Second', ...empty },
      ],
      'a'
    );
    flushHistory();
  });
}

const system = new EventTarget();
/** Another program's copy, as the browser tells it */
function copyElsewhere(text: string): void {
  held = new Map([['text/plain', text]]);
  act(() => {
    system.dispatchEvent(Object.assign(new Event('clipboardchange'), { types: ['text/plain'] }));
  });
}

beforeAll(() => {
  setUpPage();
  Object.defineProperty(navigator, 'clipboard', { value: system, configurable: true });
  registerOpTexts();
  document.elementFromPoint = () => document.querySelector('[data-node-canvas-container]');
  jest.spyOn(runtime, 'ensureClient').mockResolvedValue(client);
});
afterAll(() => jest.restoreAllMocks());
beforeEach(() => {
  held = new Map();
  files.clear();
  readable = true;
  refuses = false;
  reading = Promise.resolve();
  // A copy without the keys
  document.execCommand = jest.fn((name: string) => {
    if (refuses) return false;
    held = new Map();
    return !fireEvent[name as 'copy'](document.body, { clipboardData: clipboard() });
  });
  mockSnack.mockClear();
  useBmSettings.getState().setEmbedAddedMaxBytes(16 * MIB);
  openAnother();
  render(
    <MemoryRouter>
      <main>
        <NodeCanvasEngineProvider>
          <BitsMixerSheet />
        </NodeCanvasEngineProvider>
      </main>
    </MemoryRouter>
  );
});

describe('with the keys', () => {
  let input: string;
  let first: string;
  let second: string;
  beforeEach(() => {
    input = add({ kind: 'input' });
    first = add(REVERSE, 300);
    second = add(REVERSE, 600);
    connect(input, first);
    connect(first, second);
    select(first, second);
    act(() => flushHistory());
  });

  it('copies change nothing, and are pasted wired to the node left behind, in one step', async () => {
    const { nodes, edges } = sheet();
    expect(await press('copy')).toBe(true);
    expect([sheet().nodes, sheet().edges]).toEqual([nodes, edges]);
    expect(await press('paste')).toBe(true);
    const [a, b] = sheet().selected;
    expect(sheet().nodes).toHaveLength(5);
    expect(wires().slice(2).sort()).toEqual([`${a}>${b}`, `${input}>${a}`].sort());
    // Again in the same place: a little beside
    await press('paste');
    const [c] = sheet().selected;
    expect([node(c)?.x, node(c)?.y]).not.toEqual([node(a)?.x, node(a)?.y]);
    act(() => void applyHistory('undo'));
    act(() => void applyHistory('undo'));
    expect([sheet().nodes, sheet().edges]).toEqual([nodes, edges]);
  });

  it('a cut is one step, and a paste after it wires them as they were', async () => {
    const { nodes, edges } = sheet();
    await press('cut');
    expect(sheet().nodes.map(n => n.id)).toEqual([input]);
    act(() => void applyHistory('undo'));
    expect([sheet().nodes, sheet().edges]).toEqual([nodes, edges]);
    act(() => void applyHistory('redo'));
    await press('paste');
    const [a, b] = sheet().selected;
    expect(wires().sort()).toEqual([`${a}>${b}`, `${input}>${a}`].sort());
  });

  it('Ctrl+D duplicates beside, and leaves the clipboard', async () => {
    held.set('text/plain', 'the user’s');
    pressKey('d', { ctrlKey: true });
    await settle();
    expect(sheet().nodes).toHaveLength(5);
    const [a] = sheet().selected;
    expect(wires()).toContain(`${input}>${a}`);
    expect([node(a)?.x, node(a)?.y]).not.toEqual([node(first)?.x, node(first)?.y]);
    expect([...held]).toEqual([['text/plain', 'the user’s']]);
  });

  it('in another sheet the wire from the node left behind isn’t there', async () => {
    await press('copy');
    act(() => void useSheetsStore.getState().select('b'));
    await settle();
    await press('paste');
    const [a, b] = sheet().selected;
    expect(wires()).toEqual([`${a}>${b}`]);
  });

  it('nor in one whose nodes have the same ids', async () => {
    await press('copy');
    act(() => void useSheetsStore.getState().select('b'));
    await settle();
    expect(add({ kind: 'input' })).toBe(input);
    await press('paste');
    const [a, b] = sheet().selected;
    expect(wires()).toEqual([`${a}>${b}`]);
  });

  it('nothing selected leaves the clipboard as it is', async () => {
    select();
    held.set('text/plain', 'the user’s');
    expect(await press('copy')).toBe(false);
    expect(await press('cut')).toBe(false);
    pressKey('d', { ctrlKey: true });
    await settle();
    expect(sheet().nodes).toHaveLength(3);
  });

  it('a selected text is what is copied, and nothing is cut with it', async () => {
    const text = document.body.appendChild(document.createElement('p'));
    text.textContent = 'words of a view';
    document.getSelection()?.selectAllChildren(text);
    expect(await press('copy')).toBe(false);
    expect(await press('cut')).toBe(false);
    document.getSelection()?.removeAllRanges();
    text.remove();
    expect(sheet().nodes).toHaveLength(3);
    expect(await press('copy')).toBe(true);
  });

  it('a field keeps its own', async () => {
    const field = document.querySelector('main')?.appendChild(document.createElement('input'));
    act(() => field?.focus());
    expect(await press('copy', field)).toBe(false);
    expect(await press('cut', field)).toBe(false);
    if (field) fireEvent.keyDown(field, { key: 'd', code: 'KeyD', ctrlKey: true });
    await settle();
    expect(sheet().nodes).toHaveLength(3);
    field?.remove();
  });
});

const menuItem = (name: RegExp) => screen.getByRole('menuitem', { name });
const choose = (name: RegExp) => fireEvent.click(menuItem(name));

describe('from the menu', () => {
  it.each([
    ['one', 1],
    ['several', 2],
  ])('has Copy, Cut and Duplicate for %s', async (_, count) => {
    const ids = [add(REVERSE), add(REVERSE, 400)].slice(0, count);
    const open = () => {
      select(...ids);
      rightClick(gripOf(ids[0]));
    };
    open();
    choose(/^Copy(?! ID)/);
    await settle();
    expect(textOnIt()).toContain('bytes.order.reverse');
    expect(sheet().nodes).toHaveLength(2);
    open();
    choose(/^Duplicate/);
    await settle();
    expect(sheet().nodes).toHaveLength(2 + count);
    open();
    choose(/^Cut/);
    await settle();
    expect(sheet().nodes).toHaveLength(2);
    expect(ids.some(node)).toBe(false);
  });

  it('says the key where the browser refuses, and takes nothing away', async () => {
    refuses = true;
    const id = add(REVERSE);
    rightClick(gripOf(id));
    choose(/^Cut/);
    await settle();
    expect(node(id)).toBeDefined();
    expect(said()).toEqual(['Press Ctrl+X to cut']);
  });
});

describe('with values', () => {
  it('an embedded one comes to another document with its bytes', async () => {
    select(embedded(3000));
    await press('copy');
    openAnother();
    await press('paste');
    const [id] = sheet().selected;
    const made = node(id);
    const source = made?.kind === 'file' && made.source;
    const { ref, value } = useSourceStore.getState().sources[source || ''];
    expect(ref).toMatchObject({ mode: 'embedded', name: 'big.bin', size: 3000 });
    const bytes = value && 'file' in value ? files.get(value.file) : undefined;
    expect(bytes).toEqual(Uint8Array.from({ length: 3000 }, (_, i) => i * 7));
    expect(said()).toEqual([]);
  });

  it('is no part of what Collapse can take, copied or not', async () => {
    const id = add({ kind: 'input' });
    const reverse = add(REVERSE, 400);
    connect(id, reverse);
    const [source] = sourceIds();
    const size = 7500;
    files.set('kept', new Uint8Array(size).fill(65));
    const ref: SourceDoc = {
      ...{ id: source, kind: 'data', kindVersion: 1, mode: 'embedded' },
      ...{ form: 'text', size, entry: `sources/${source}/1.bin`, masking: null },
    };
    act(() =>
      useSourceStore.getState().put(source, { ref, state: 'ready', value: { file: 'kept' }, size })
    );
    const before = collapseRefused([id, reverse]);
    select(id, reverse);
    await press('copy');
    await press('paste');
    expect(sheet().nodes).toHaveLength(4);
    expect(collapseRefused([id, reverse])).toEqual(before);
    expect(before.collapse).toMatch(/^A loaded file can’t go in a chain/);
  });

  it('too much for the clipboard is pasted in its own document, and refused in another', async () => {
    useBmSettings.getState().setEmbedAddedMaxBytes(MIB);
    select(embedded(20 * MIB), add(REVERSE, 400));
    await press('copy');
    expect(textOnIt()?.length).toBeLessThan(1000);
    act(() => void useSheetsStore.getState().select('b'));
    await press('paste');
    expect(sheet().nodes).toHaveLength(2);
    // The value isn't in the document twice
    const entries = Object.values(useSourceStore.getState().sources).map(
      ({ ref }) => isEmbedded(ref) && ref.entry
    );
    expect(entries).toEqual(['data/big.bin', 'data/big.bin']);
    openAnother();
    await press('paste');
    expect([sheet().nodes, sourceIds(), files.size]).toEqual([[], [], 1]);
    expect(said()).toEqual([expect.stringMatching(/^The copied nodes hold 20 MiB\. More than /)]);
  });

  it('one that can’t be read is said to be for its own document alone', async () => {
    readable = false;
    select(embedded(3000));
    await press('copy');
    openAnother();
    await press('paste');
    expect(sheet().nodes).toEqual([]);
    const why =
      'The data of the copied nodes can’t be read, so they can only be pasted in their own document';
    expect(said()).toEqual([why, why]);
  });

  it('one that the browser doesn’t let the page put there comes with a second copy', async () => {
    refuses = true;
    select(embedded(3000));
    await press('copy');
    const first = new Map(held);
    await press('copy');
    const second = held;
    openAnother();
    held = first;
    await press('paste');
    expect(sheet().nodes).toEqual([]);
    expect(said()).toEqual([
      'Copied for this window only. Copy again to paste in another one',
      'The data of the copied nodes isn’t on the clipboard yet. Paste again, or copy them again',
    ]);
    held = second;
    await press('paste');
    expect(sheet().nodes).toHaveLength(1);
  });

  it('one read meanwhile isn’t put over what another program copied', async () => {
    let go: () => void = () => undefined;
    reading = new Promise(done => (go = done));
    select(embedded(3000));
    await press('copy');
    copyElsewhere('theirs');
    go();
    await settle();
    expect([...held]).toEqual([['text/plain', 'theirs']]);
  });

  it('aren’t added to a document opened while they were read', async () => {
    select(embedded(3000));
    await press('copy');
    openAnother();
    const kept = files.size;
    const text = textOnIt() ?? '';
    const openFile = jest.spyOn(client, 'openFile');
    openFile.mockImplementationOnce(async file => {
      openAnother();
      return client.openFile(file);
    });
    putText(text);
    await press('paste');
    openFile.mockRestore();
    expect([sheet().nodes, sourceIds()]).toEqual([[], []]);
    expect(files.size).toBe(kept);
    expect(said()).toHaveLength(1);
  });

  it('one whose bytes aren’t in the text is damaged, never an empty node', async () => {
    select(embedded(3000));
    await press('copy');
    openAnother();
    putText(JSON.stringify({ ...JSON.parse(textOnIt() ?? ''), entries: {} }));
    await press('paste');
    expect(sheet().nodes).toEqual([]);
    expect(said()).toEqual(['The copied nodes are damaged, so none were pasted']);
  });

  it('one that several nodes share counts once in their size', async () => {
    useBmSettings.getState().setEmbedAddedMaxBytes(4000);
    const id = embedded(3000);
    select(id);
    pressKey('d', { ctrlKey: true });
    await settle();
    select(id, ...sheet().selected);
    await press('copy');
    expect(JSON.parse(textOnIt() ?? '')).toMatchObject({ size: 3000 });
    openAnother();
    await press('paste');
    expect(sheet().nodes).toHaveLength(2);
    expect(said()).toEqual([]);
  });

  it('edits of a large one that aren’t in its entry yet come with it, once', async () => {
    const id = add({ kind: 'input' });
    files.set('kept', new TextEncoder().encode('xbcde'));
    const patch = [{ at: 0, delete: 1, hex: '78' }];
    const ref: SourceDoc = {
      id: 'typed',
      kind: 'data',
      kindVersion: 2,
      mode: 'embedded',
      form: 'text',
      size: 5,
      entry: 'sources/typed/1.bin',
      masking: null,
      patch,
    };
    act(() => {
      useSourceStore
        .getState()
        .put('typed', { ref, state: 'ready', value: { file: 'kept' }, size: 5 });
      sheet().setSource(id, 'typed');
    });
    select(id);
    await press('copy');
    openAnother();
    await press('paste');
    const [made] = Object.values(useSourceStore.getState().sources);
    expect(made.ref).toMatchObject({ mode: 'embedded', kindVersion: 1, form: 'text', size: 5 });
    expect(made.ref).not.toHaveProperty('patch');
    const file = made.value && 'file' in made.value ? made.value.file : '';
    expect(new TextDecoder().decode(files.get(file))).toBe('xbcde');
  });

  it('two copies of one value, one of them edited, come each with its own', async () => {
    files.set('kept', new TextEncoder().encode('abcde'));
    const ref = {
      kind: 'data',
      kindVersion: 1,
      mode: 'embedded',
      form: 'text',
      size: 5,
      entry: 'sources/first/1.bin',
      masking: null,
    };
    const put = (id: string, more: object, file: string) => {
      const input = add({ kind: 'input' });
      act(() => {
        useSourceStore
          .getState()
          .put(id, { ref: { ...ref, id, ...more }, state: 'ready', value: { file }, size: 5 });
        sheet().setSource(input, id);
      });
      return input;
    };
    files.set('edited', new TextEncoder().encode('xbcde'));
    const first = put('first', {}, 'kept');
    const patch = [{ at: 0, delete: 1, hex: '78' }];
    select(first, put('second', { kindVersion: 2, patch }, 'edited'), put('third', {}, 'kept'));
    await press('copy');
    openAnother();
    await press('paste');
    const { sources } = useSourceStore.getState();
    const texts = sheet().selected.map(id => {
      const made = node(id);
      const value = made?.kind === 'input' ? sources[made.source].value : null;
      return new TextDecoder().decode(files.get(value && 'file' in value ? value.file : ''));
    });
    expect(texts).toEqual(['abcde', 'xbcde', 'abcde']);
    expect(said()).toEqual([]);
  });

  it('a linked file is named by the place it was found at', async () => {
    const id = add({ kind: 'file' });
    const ref: SourceDoc = {
      id: 'link',
      kind: 'file',
      kindVersion: 1,
      mode: 'linked',
      name: 'a.bin',
      fingerprint: { size: 5 },
      path: { relative: 'a.bin', absolute: '/gone/a.bin', platform: 'posix' },
    };
    act(() => {
      const found = {
        ref,
        state: 'ready',
        value: null,
        size: 5,
        resolvedPath: '/here/a.bin',
      } as const;
      useSourceStore.getState().put('link', found);
      sheet().setSource(id, 'link');
    });
    select(id);
    await press('copy');
    openAnother();
    await press('paste');
    const [made] = Object.values(useSourceStore.getState().sources);
    expect(made.ref).toMatchObject({ path: { absolute: '/here/a.bin' } });
    expect(made.ref).not.toHaveProperty('path.relative');
  });

  it('typed ones are the copy’s own', async () => {
    const id = add({ kind: 'input' });
    select(id);
    await press('copy');
    await press('paste');
    const sources = sheet().nodes.map(n => ('source' in n ? n.source : null));
    expect(new Set(sources).size).toBe(2);
  });
});

describe('what comes from elsewhere', () => {
  const text = (change: (envelope: Record<string, unknown>) => void) => {
    const envelope: Record<string, unknown> = JSON.parse(textOnIt() ?? '{}') as never;
    change(envelope);
    putText(JSON.stringify(envelope));
  };
  beforeEach(async () => {
    select(add({ kind: 'input' }), add(REVERSE, 300));
    await press('copy');
    openAnother();
  });

  it.each([
    [
      'a newer version',
      (e: Record<string, unknown>) => (e.version = 2),
      /newer version of BinEye \(format 2\)/,
    ],
    ['no version', (e: Record<string, unknown>) => delete e.version, /damaged/],
    ['no document', (e: Record<string, unknown>) => (e.document = 5), /damaged/],
    [
      'an empty document',
      (e: Record<string, unknown>) => (e.document = createManifest('x')),
      /damaged/,
    ],
  ])('%s is said, and nothing is added', async (_, change, words) => {
    text(change);
    await press('paste');
    expect([sheet().nodes, sourceIds()]).toEqual([[], []]);
    expect(said()).toEqual([expect.stringMatching(words)]);
  });

  it('cut short is damaged', async () => {
    putText((textOnIt() ?? '').slice(0, -20));
    await press('paste');
    expect(sheet().nodes).toEqual([]);
    expect(said()).toEqual([expect.stringMatching(/damaged/)]);
  });

  it('a link is looked for by this document, at its full path', async () => {
    text(({ document }) => {
      const { sources, sheets } = document as ReturnType<typeof createManifest>;
      const [{ id }] = sources;
      sources[0] = {
        id,
        kind: 'file',
        kindVersion: 1,
        mode: 'linked',
        name: 'a.bin',
        fingerprint: { size: 5, modified: null, quick: null },
        path: { relative: '../a.bin', absolute: 'C:\\files\\a.bin', platform: 'windows' },
      } as never;
      const from = sheets[0].nodes.find(n => n.type === 'input');
      Object.assign(from ?? {}, { type: 'source' });
    });
    const resolve = jest.spyOn(documents, 'runtimeOf');
    await press('paste');
    resolve.mockRestore();
    const [ref] = Object.values(useSourceStore.getState().sources).map(s => s.ref);
    expect(ref).toMatchObject({ mode: 'linked', path: { absolute: 'C:\\files\\a.bin' } });
    expect(ref).not.toHaveProperty('path.relative');
  });
});

describe('with chains', () => {
  const named = (name: string) =>
    useChainsStore.getState().versions.filter(v => v.card.name === name);
  async function chain() {
    const id = add(REVERSE, 300);
    act(() => void collapse([id]));
    await settle();
    act(() => goTo(0));
    return sheet().nodes.find(n => n.kind === 'chain')?.id ?? '';
  }

  it('one version comes once, another version of the same chain beside it', async () => {
    select(await chain());
    await press('copy');
    const [version] = useChainsStore.getState().versions;
    const { name } = version.card;
    openAnother();
    await press('paste');
    await press('paste');
    expect(useChainsStore.getState().versions).toEqual([version]);
    expect(sheet().nodes).toHaveLength(2);
    // Another document's, changed there
    const changed: ChainDoc = { ...version, pair: { from: 'encode', to: 'decode' } };
    const other: ChainDoc = { ...changed, hash: hashChain(changed) };
    openAnother();
    act(() => useChainsStore.getState().setVersions({ versions: [other], bases: {} }));
    act(() => flushHistory());
    await press('paste');
    expect(named(name).map(v => v.hash)).toEqual([other.hash, version.hash]);
    act(() => void applyHistory('undo'));
    expect(named(name).map(v => v.hash)).toEqual([other.hash]);
  });

  it('a chain isn’t pasted in itself, and a file in none, with nothing added', async () => {
    const id = await chain();
    select(id);
    await press('copy');
    act(() => void openInstance(id));
    await settle();
    const { nodes } = sheet();
    await press('paste');
    expect(sheet().nodes).toEqual(nodes);
    expect(useOpenChain.getState().refusal).not.toBeNull();
    act(() => goTo(0));
    select(embedded(3000), add(REVERSE, 900));
    await press('copy');
    act(() => void openInstance(id));
    await settle();
    await press('paste');
    expect(sheet().nodes).toEqual(nodes);
    expect(useOpenChain.getState().refusal).not.toBeNull();
  });

  it('a typed value becomes a constant of the chain, and its ports stay in chains', async () => {
    const id = await chain();
    select(add({ kind: 'input' }));
    await press('copy');
    act(() => void openInstance(id));
    await settle();
    const before = sheet().nodes.length;
    await press('paste');
    expect(sheet().nodes).toHaveLength(before + 1);
    const port = sheet().nodes.find(n => n.kind === 'chainOutput');
    select(port?.id ?? '');
    await press('copy');
    await press('paste');
    expect(sheet().nodes).toHaveLength(before + 2);
    act(() => goTo(0));
    const { nodes } = sheet();
    await press('paste');
    expect(sheet().nodes).toEqual(nodes);
    expect(said()).toEqual(['Chain inputs and outputs can only be pasted in a chain']);
  });
});

it('a frame comes with its nodes when all of them do, with its title', async () => {
  const [a, b] = [add(REVERSE), add(REVERSE, 400)];
  act(() => void sheet().addFrame({ x: -40, y: -60, width: 1200, height: 500 }));
  act(() => sheet().changeFrame(sheet().frames[0].id, 'renameFrame', { title: 'Both' }));
  select(a);
  await press('copy');
  await press('paste');
  expect(sheet().frames).toHaveLength(1);
  select(a, b);
  await press('copy');
  await press('paste');
  expect(sheet().frames.map(f => f.title)).toEqual(['Both', 'Both']);
});

it('a frame left with one node comes only when it is selected itself', async () => {
  const node = add(REVERSE);
  act(() => void sheet().addFrame({ x: -40, y: -60, width: 1200, height: 500 }));
  act(() => flushHistory());
  const count = () => [sheet().nodes.length, sheet().frames.length];
  select(node);
  await press('copy');
  await press('paste');
  expect(count()).toEqual([2, 1]);
  act(() => void applyHistory('undo'));
  select(node);
  pressKey('d', { ctrlKey: true });
  await settle();
  expect(count()).toEqual([2, 1]);
  act(() => void applyHistory('undo'));
  select(node);
  await press('cut');
  expect(count()).toEqual([0, 1]);
  act(() => void applyHistory('undo'));
  act(() => sheet().selectFrame(sheet().frames[0].id));
  await press('copy');
  await press('paste');
  expect(count()).toEqual([2, 2]);
});

describe('a selected frame', () => {
  const titleOf = (id: string) =>
    document.querySelector(
      `[data-node-canvas-frame="${id}"] [data-node-canvas-frame-title]`
    ) as HTMLElement;
  const frame = (x: number) =>
    act(() => void sheet().addFrame({ x, y: -60, width: 1200, height: 500 }));

  it('is copied, cut and duplicated with all that is in it', async () => {
    const [input, a, b] = [add({ kind: 'input' }, -2000), add(REVERSE), add(REVERSE, 400)];
    connect(input, a);
    connect(a, b);
    frame(-40);
    const [{ id }] = sheet().frames;
    const selectIt = () => act(() => sheet().selectFrame(id));
    act(() => flushHistory());
    selectIt();
    expect(selectedNodes(sheet())).toEqual([a, b]);
    pressKey('d', { ctrlKey: true });
    await settle();
    expect([sheet().nodes.length, sheet().frames.length]).toEqual([5, 2]);
    act(() => void applyHistory('undo'));
    selectIt();
    expect(await press('cut')).toBe(true);
    expect([sheet().nodes.map(n => n.id), sheet().frames]).toEqual([[input], []]);
    await press('paste');
    expect([sheet().nodes.length, sheet().frames.length]).toEqual([3, 1]);
    expect(wires()).toHaveLength(2);
  });

  it('has the same in its menu, whatever is selected', async () => {
    add(REVERSE);
    add(REVERSE, 400);
    const other = add(REVERSE, 3000);
    frame(-40);
    const [{ id }] = sheet().frames;
    act(() => sheet().changeFrame(id, 'renameFrame', { title: 'Both of them' }));
    const open = () => {
      select(other);
      rightClick(titleOf(id));
    };
    const count = () => [sheet().nodes.length, sheet().frames.length];
    open();
    choose(/^Copy/);
    await settle();
    expect(textOnIt()).toContain('bytes.order.reverse');
    expect(count()).toEqual([3, 1]);
    open();
    choose(/^Duplicate/);
    await settle();
    expect(count()).toEqual([5, 2]);
    act(() => void applyHistory('undo'));
    open();
    choose(/^Cut/);
    await settle();
    expect(count()).toEqual([1, 0]);
    expect(textOnIt()).toContain('Both of them');
  });

  it('is duplicated beside itself, and pasted in the middle clear of it, each to be dragged alone', async () => {
    const [a, b] = [add(REVERSE), add(REVERSE, 400)];
    frame(-40);
    const [{ id }] = sheet().frames;
    const places = () => [...sheet().nodes, ...sheet().frames].map(({ x, y }) => [x, y]);
    const revealed = jest.spyOn(NodeCanvasEngine.prototype, 'revealPlace');
    const were = places();
    act(() => flushHistory());
    rightClick(titleOf(id));
    choose(/^Duplicate/);
    await settle();
    // 1200 wide, with the room between two frames
    const right = were.map(([x, y]) => [x + 1224, y]);
    expect(places()).toEqual([...were.slice(0, 2), ...right.slice(0, 2), were[2], right[2]]);
    await act(() => new Promise(done => requestAnimationFrame(done)));
    const copy = sheet().frames[1];
    const whole = { x: copy.x, y: copy.y, width: copy.width, height: copy.height };
    const [{ x }] = sheet().nodes.filter(({ id }) => sheet().selected.includes(id));
    const start = expect.objectContaining({ x: copy.x, y: copy.y });
    expect(revealed).toHaveBeenLastCalledWith(whole, start);
    // Its title and the first of the two nodes, not the second
    const { width } = revealed.mock.lastCall?.[1] ?? { width: 0 };
    expect(copy.x + width).toBeGreaterThan(x);
    expect(copy.x + width).toBeLessThan(x + 400);

    const drag = (dragged: string) => {
      pressDown(titleOf(dragged));
      moveMouse(2, 2);
      moveMouse(30, 200);
      release(30, 200);
      act(() => flushHistory());
    };
    drag(sheet().frames[1].id);
    const moved = right.map(([x, y]) => [x + 30, y + 200]);
    expect(places()).toEqual([...were.slice(0, 2), ...moved.slice(0, 2), were[2], moved[2]]);

    // The pointer isn't over the sheet: in the middle, which is over the first frame
    act(() => void applyHistory('undo'));
    act(() => void applyHistory('undo'));
    select(a, b);
    await press('copy');
    await press('paste');
    const [first, second] = sheet().frames;
    expect(rectsOverlap(first, second)).toBe(false);
    const before = places();
    drag(second.id);
    expect([places().slice(0, 2), places()[4]]).toEqual([before.slice(0, 2), before[4]]);
    expect(places().slice(2, 4)).toEqual(before.slice(2, 4).map(([x, y]) => [x + 30, y + 200]));
    revealed.mockRestore();
  });

  it('with nothing in it there is nothing to copy', async () => {
    add(REVERSE);
    frame(5000);
    rightClick(titleOf(sheet().frames[0].id));
    for (const name of [/^Copy/, /^Cut/, /^Duplicate/])
      expect(menuItem(name)).toHaveAttribute('aria-disabled', 'true');
    expect(sheet().selectedFrame).not.toBeNull();
    expect(selectedNodes(sheet())).toEqual([]);
    expect(await press('copy')).toBe(false);
  });
});

it('a hundred nodes are pasted in one change, each with its wire', async () => {
  const input = add({ kind: 'input' });
  act(() => {
    let from = input;
    for (let i = 0; i < 99; i++) {
      const id = sheet().addNode(REVERSE, { x: (i % 25) * 300, y: Math.floor(i / 25) * 200 });
      sheet().connect({ node: from, port: 'out' }, { node: id, port: 'in' });
      from = id;
    }
    sheet().setSelected(sheet().nodes.map(n => n.id));
  });
  await press('copy');
  openAnother();
  const lengths: number[] = [];
  const stop = useSheetStore.subscribe(({ nodes }) => void lengths.push(nodes.length));
  await press('paste');
  stop();
  expect([...new Set(lengths)]).toEqual([100]);
  expect(sheet().edges).toHaveLength(99);
  expect(sheet().selected).toHaveLength(100);
});

it('typed bytes come whole', async () => {
  const id = add({ kind: 'input' });
  const from = node(id);
  const source = from?.kind === 'input' ? from.source : '';
  const before = useSourceStore.getState().sources[source ?? ''].ref;
  select(id);
  await press('copy');
  openAnother();
  await press('paste');
  const [ref] = Object.values(useSourceStore.getState().sources).map(s => s.ref);
  expect(inlineBytes(ref as never)).toEqual(inlineBytes(before as never));
});
