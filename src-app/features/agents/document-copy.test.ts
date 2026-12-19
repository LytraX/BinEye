/** What an agent reads of the documents open here, with the pages' own stores */
import '@i18n';
import { TextDecoder, TextEncoder } from 'node:util';
import { createEmptyDocument, serializeDocument } from '@shared/format/words';
import type { ManifestDoc } from '@shared/format/bitsmixer';
import type { ListAnswer } from '@shared/mcp/app/messages';
import { CONTAINER } from '@shared/headless/test-host';
import '@/bitsmixer/features/document/open';
import { documents } from '@/bitsmixer/features/document/document';
import {
  applyHistory,
  flushHistory,
  historyTyping,
  historyTypingTarget,
  useHistoryStore,
} from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { parsed, sheetWith, wire } from '@/bitsmixer/features/document/newer-parts-test-utils';
import { markSaved, openDocument, useDocumentStore } from '@/words/stores';
import '@features/tools/words/open-document-source';
import { markLoad } from '@utils/load-marks';
import { askPage, connectPage, TestAgent } from './agent-test-utils';

Object.assign(globalThis, { TextDecoder, TextEncoder });

const SIZE = 3 * 1024 * 1024;
/** A document whose second sheet reads an embedded entry */
function withEntry(): ManifestDoc {
  const base = sheetWith([]);
  return parsed({
    ...base,
    sheets: [
      ...base.sheets,
      {
        ...base.sheets[0],
        id: 'sheet-2',
        displayName: 'Second',
        nodes: [
          { id: 'big', type: 'input', x: 0, y: 0, source: 'src-3' },
          { id: 'sum', type: 'op', x: 300, y: 0, op: 'hash.sha2.digest', opVersion: 1, params: {} },
        ],
        edges: [wire('big', 'sum')],
      },
    ],
    sources: [
      ...base.sources,
      {
        ...{ id: 'src-3', kind: 'data', kindVersion: 1, mode: 'embedded', form: 'hex', size: SIZE },
        ...{ entry: 'sources/src-3/1.bin', masking: null },
      },
    ],
  });
}

interface Opened {
  show(manifest: ManifestDoc, resolve: boolean): void;
  base: { doc: string; file: string; writable: boolean } | null;
  homes: Map<string, string>;
}

/** The document as an Open leaves it, its entries in the engine's file `f1` */
function open(manifest: ManifestDoc, path: string | null = '/work/a.bitsmixer.bineye'): void {
  const opened = documents as unknown as Opened;
  opened.base = { doc: 'base-1', file: 'f1', writable: true };
  opened.homes = new Map([['sources/src-3/1.bin', 'base-1']]);
  useDocStore.getState().set({ path, name: 'a.bitsmixer.bineye', isNew: path === null });
  opened.show(manifest, false);
}

const sheet = useSheetStore.getState;
const agent = (more = {}) =>
  new TestAgent(
    {
      files: { '/work/a.bitsmixer.bineye': CONTAINER, '/other/a.bitsmixer.bineye': CONTAINER },
      entries: ['sources/src-3/1.bin'],
      allowed: { read: [] },
      inApp: ['/work/a.bitsmixer.bineye'],
      ...more,
    },
    { f1: '/work/a.bitsmixer.bineye' }
  );

beforeAll(() => {
  markLoad('doc-restored');
  connectPage();
});
beforeEach(() => open(withEntry()));

describe('the copy of an open document', () => {
  it('has the changes no file has yet, and its embedded bytes where they are', async () => {
    const one = agent();
    const id = await one.idOf('bitsmixer');
    useSheetStore.setState({
      nodes: sheet().nodes.map(node => (node.id === 'view' ? { ...node, name: 'Shown' } : node)),
    } as never);
    const told = await one.call('describe_document', { document: id });
    expect(told.error).toBeUndefined();
    expect(told).toMatchObject({ document: 'a.bitsmixer.bineye', openId: id });
    expect(JSON.stringify(told.outputs)).toContain('Shown');
    const copy = askPage({ type: 'document', id })?.result;
    expect(copy).toMatchObject({ entries: { 'sources/src-3/1.bin': { container: 'f1' } } });
    expect(JSON.stringify(copy).length).toBeLessThan(5000);
    // Its container is let go of with the call
    expect([...one.log.held]).toEqual([]);
  });

  it('is asked for again while a save has its entries between two files', async () => {
    const one = agent();
    const id = await one.idOf('bitsmixer');
    const opened = documents as unknown as Opened;
    const { base } = opened;
    opened.base = { doc: 'base-2', file: 'f2', writable: true };
    let asked = 0;
    one.beforeAsk = type => {
      if (type === 'document' && ++asked === 2) opened.base = base;
    };
    const told = await one.call('describe_document', { document: id });
    expect(told.error).toBeUndefined();
    expect(asked).toBe(2);
    // With its entry: its container was opened
    expect(one.log.commands.some(({ cmd }) => cmd === 'docOpen')).toBe(true);
  });

  it('is found by the document’s path too, for an agent that was let in', async () => {
    const one = agent();
    const id = await one.idOf('bitsmixer');
    const told = await one.call('describe_document', { document: '/work/a.bitsmixer.bineye' });
    expect(told).toMatchObject({ openId: id });
    expect(told.open).toBeUndefined();
  });

  it('has a new revision for other content, and the same for a look around', async () => {
    const one = agent();
    const id = await one.idOf('bitsmixer');
    const revision = async () => (await one.call('describe_document', { document: id })).revision;
    const first = await revision();
    sheet().setViewport({ x: 40, y: 50, zoom: 2 });
    sheet().select('hex', false);
    useSheetsStore.getState().select('sheet-2');
    expect(await revision()).toBe(first);
    sheet().moveNode('sum', 500, 500);
    const second = await revision();
    expect(second).not.toBe(first);
    flushHistory();
    applyHistory('undo');
    const third = await revision();
    expect(third).not.toBe(second);
    // Another document of the same content has an id of its own, and the old one is gone
    open(withEntry());
    const gone = await one.call('describe_document', { document: id });
    expect(gone.error?.key).toBe('mcp.app.documentGone');
    const other = await one.idOf('bitsmixer');
    const told = await one.call('describe_document', { document: other });
    expect([first, second, third]).not.toContain(told.revision);
  });

  it('takes what a field waits to write, and the typing goes on as one step', () => {
    const field = document.createElement('textarea');
    document.body.append(field);
    const { documents: listed } = askPage({ type: 'list' })?.result as ListAnswer;
    const id = listed.find(one => one.tool === 'bitsmixer')?.id ?? '';
    const write = (value: string) => () => {
      const store = useSourceStore.getState();
      const source = store.sources['src-1'];
      store.put('src-1', { ...source, ref: { ...source.ref, value } as never });
    };
    historyTyping(field, write('typed'));
    const before = useHistoryStore.getState().undo;
    const copy = askPage({ type: 'document', id })?.result as { content: string };
    expect(copy.content).toContain('"typed"');
    expect(historyTypingTarget()).toBe(field);
    expect(useHistoryStore.getState().undo).toBe(before);
    historyTyping(field, write('typed more'));
    flushHistory();
    applyHistory('undo');
    expect(useSourceStore.getState().sources['src-1'].ref).toMatchObject({ value: 'abc' });
    field.remove();
  });

  it('runs with other inputs and leaves the document as it was', async () => {
    const one = agent({ otherValues: new Uint8Array([1, 2]) });
    const id = await one.idOf('bitsmixer');
    const before = askPage({ type: 'document', id })?.result;
    const ran = await one.call('run_document', {
      ...{ document: id, all: true },
      inputs: [{ id: 'sheet-1/in', value: 'other' }],
    });
    expect(ran.error).toBeUndefined();
    expect(askPage({ type: 'document', id })?.result).toEqual(before);
    expect(useHistoryStore.getState().undo).toBeUndefined();
  });
});

describe('a Words document', () => {
  it('is read with what its window has, and a pan is no change', async () => {
    const empty = createEmptyDocument();
    const path = '/work/n.bineye';
    openDocument(empty, { name: 'n.bineye', path });
    const files = { [path]: serializeDocument(empty) };
    const one = new TestAgent({ files, inApp: [path], allowed: { read: ['/work'] } });
    const id = await one.idOf('words');
    const [{ id: number }] = empty.sheets;
    useDocumentStore.getState().setNumberValue(number, 314n);
    const told = await one.call('describe_document', { document: path, values: true });
    expect(told).toMatchObject({ openId: id });
    expect(JSON.stringify(told)).toContain('314');
    markSaved({ name: 'n.bineye', path } as never);
    const again = await one.call('describe_document', { document: id });
    expect(again.revision).toBe(told.revision);
  });
});

it('says it doesn’t know a request of a newer server', () => {
  expect(askPage({ type: 'later' } as never)?.result).toEqual({ unknown: true });
});
