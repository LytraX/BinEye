/** Chains with a text whose encoding's tables aren't here, by every way they come into the page */
import '@i18n';
import '@utils/blob-test-utils';
import { createManifest, serializeManifest } from '@shared/format/bitsmixer';
import { chainsOf, definitionsOf } from '@shared/format/bitsmixer/chains';
import type { ApplyAnswer } from '@shared/mcp/app/messages';
import type { ManifestDoc } from '@shared/format/bitsmixer/schema';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import type { BmChain, BmGraph } from '@shared/tools/bitsmixer/client/types';
import type * as Encodings from '@shared/tools/bitsmixer/encodings/encodings';
import { errorText, specOf } from '@shared/tools/bitsmixer/ops';
import { definitionOfProjection, projectDefinition } from '@shared/tools/bitsmixer/projection';
import {
  manifestWithTexts,
  textChain,
  TEXT_BYTES,
} from '@shared/tools/bitsmixer/projection/chain-texts-test-utils';
import { applyEdit } from '@features/agents/open-edits';
import { revisionOf } from '@features/agents/document-copy';
import { documentCalled, openDocuments } from '@features/agents/open-documents';
import { hostStorage } from '@utils/store/host-storage';
import { projectGraph } from '@/bitsmixer/engine/graph-glue';
import { runChecks } from '@/bitsmixer/features/library/chain-checks';
import type { Library, LibraryEntry } from '@/bitsmixer/features/library/library';
import { copiedClipboard } from '@/bitsmixer/features/sheets/bitsmixer-sheet/copied-clipboard-test-utils';
import { pasteContent } from '@/bitsmixer/features/sheets/bitsmixer-sheet/paste-content';
import { expand } from '@/bitsmixer/stores/chain-actions';
import { catalogueOf, useChainsStore } from '@/bitsmixer/stores/chains';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { applyHistory, flushHistory } from '@/bitsmixer/stores/history';
import { readLibrary, useLibraryStore } from '@/bitsmixer/stores/library-store';
import { bringVersions, goTo, openAlone, openInstance } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import type * as DesktopHost from './desktop-host-test-utils';
import { approve, contentWith, disk, resetDesktopHost } from './desktop-host-test-utils';
import { documents } from './document';
import './open';
import { BM_SESSION_KEY } from './session-record';

const mockTables = { here: true, broken: false, asked: 0 };
jest.mock('@shared/tools/bitsmixer/encodings/encodings', () => {
  const actual = jest.requireActual<typeof Encodings>(
    '@shared/tools/bitsmixer/encodings/encodings'
  );
  const encodingOf = (id: string | null | undefined) => {
    const encoding = actual.encodingOf(id);
    if (!encoding || !actual.isCjkKind(encoding.kind)) return encoding;
    return Object.create(encoding, { ready: { get: () => mockTables.here } }) as typeof encoding;
  };
  return {
    ...actual,
    encodingOf,
    loadEncoding: async (id: string) => {
      await actual.loadEncoding(id);
      if (encodingOf(id)?.ready) return encodingOf(id);
      mockTables.asked++;
      await new Promise(done => setTimeout(done, 5));
      if (mockTables.broken) throw new Error('offline');
      mockTables.here = true;
      return encodingOf(id);
    },
  };
});
jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<typeof DesktopClient>('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () => true,
  hostMatch: () => Promise.resolve('same'),
}));
const mockProbe = jest.fn<undefined, [string, BmGraph | null]>();
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ...jest.requireActual<typeof DesktopHost>('./desktop-host-test-utils').runtime,
    setProbe: (name: string, graph: BmGraph | null) => mockProbe(name, graph),
    whenSent: () => Promise.reject(new Error('no engine here')),
  },
}));

const FILE = 'C:\\Cases\\A.bitsmixer.bineye';
const sheet = useSheetStore.getState;
const [GBK, SHIFT_JIS] = TEXT_BYTES;

/** An Input's value, or the op that stands for one that can't be read */
interface Given {
  hex?: string;
  op?: string;
}
function inputsIn({ nodes }: Pick<BmGraph | BmChain, 'nodes'>): Given[] {
  return Object.values(nodes).flatMap((node): Given[] => {
    if (node.type === 'op') return node.op.startsWith('unread') ? [{ op: node.op }] : [];
    if (node.type !== 'input') return [];
    return [{ hex: 'hex' in node.value ? node.value.hex : undefined }];
  });
}
/** The values of the document's chains' Inputs, as the sheet shown gives them to the engine */
const values = () => Object.values(sheet().chains?.graph ?? {}).flatMap(inputsIn);
const hexOf = (...bytes: string[]) => bytes.map(hex => ({ hex }));

/** Every graph the engine would get from here on */
function watched(): () => Given[] {
  const seen: Given[] = [];
  const stop = useSheetStore.subscribe(() => seen.push(...values()));
  return () => {
    stop();
    return seen;
  };
}

const pause = () => new Promise(done => setTimeout(done, 30));

async function open(manifest: ManifestDoc): Promise<void> {
  jest.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
  resetDesktopHost();
  hostStorage.removeItem(BM_SESSION_KEY);
  disk.files.set(FILE, contentWith(serializeManifest(manifest), new Map()));
  approve(FILE);
  await documents.openPath(FILE);
}
beforeAll(async () => {
  documents.start();
  await documents.flush();
});
beforeEach(() => {
  Object.assign(mockTables, { here: false, broken: false, asked: 0 });
  mockProbe.mockClear();
});
afterEach(() => goTo(0));

it('has their values at once in a document that is opened, on every sheet', async () => {
  const seen = watched();
  await open(manifestWithTexts());
  expect(values()).toEqual(hexOf(...TEXT_BYTES));
  for (const { id } of useSheetsStore.getState().tabs) {
    useSheetsStore.getState().select(id);
    expect(values()).toEqual(hexOf(...TEXT_BYTES));
  }
  const allSeen = seen();
  expect(allSeen.length).toBeGreaterThan(0);
  expect(allSeen.filter(({ hex }) => !hex)).toEqual([]);
});

it('has them inside a chain that is opened, and in the nodes of one that is expanded', async () => {
  await open(manifestWithTexts());
  const [first, second] = useChainsStore.getState().versions;
  const shown = () => inputsIn(projectGraph(sheet()));
  openInstance('n0');
  expect(shown()).toEqual(hexOf(GBK));
  goTo(0);
  openAlone(second);
  expect(shown()).toEqual(hexOf(SHIFT_JIS));
  goTo(0);
  expect(useChainsStore.getState().versions).toContain(first);
  expect(expand('n0')).toBe(true);
  expect(shown()).toEqual(hexOf(GBK));
});

it('has them in a chain that is pasted', async () => {
  await open(createManifest());
  const { sheets, chains, ...rest } = manifestWithTexts();
  const copied = { ...rest, sheets: sheets.slice(0, 1), chains: chains?.slice(0, 2) };
  const seen = watched();
  await pasteContent(copiedClipboard(copied), {
    point: { x: 0, y: 0 },
    isMiddle: false,
  });
  await pause();
  expect(values()).toEqual(hexOf(GBK, SHIFT_JIS));
  expect(seen().filter(({ hex }) => !hex)).toEqual([]);
});

it('has them in a chain of the library, and in its checks', async () => {
  await open(createManifest());
  const [chain, , , outer] = definitionsOf(manifestWithTexts());
  const entry: LibraryEntry = {
    id: outer.id,
    ok: true,
    revision: '1',
    chain: outer,
    uses: [chain],
  };
  await readLibrary({ list: () => Promise.resolve([entry]) } as unknown as Library);
  expect(useLibraryStore.getState().entries).toEqual([entry]);
  bringVersions(outer, [chain]);
  expect(values()).toEqual(hexOf(GBK));

  mockTables.here = false;
  const check = {
    ...{ id: 'k', type: 'monitor', x: 0, y: 0, monitorType: 'check', width: 400, height: 200 },
    ...{ kindVersion: 1, checkVersion: 1, inputs: ['A'] },
    rows: [
      {
        id: 'r1',
        what: { input: 'A', prop: 'size' },
        test: 'eq',
        against: { kind: 'typed', text: '4' },
      },
    ],
  };
  const checked = textChain('e', 'gbk', '中文');
  checked.sheet.nodes.push(check as never);
  await runChecks(checked, []).catch(() => undefined);
  const probes = mockProbe.mock.calls.flatMap(([, graph]) => graph ?? []);
  expect(probes).not.toEqual([]);
  expect(inputsIn(probes[0])).toEqual(hexOf(GBK));
});

it('says that a text can’t be read when the tables don’t load, and has it once they do', async () => {
  mockTables.broken = true;
  await open(manifestWithTexts());
  await pause();
  const unread = values();
  expect(unread).toHaveLength(3);
  const error = {
    key: 'engine.errors.opUnknown',
    values: { op: unread[0].op ?? '', version: '1' },
  };
  expect(errorText(error)).toBe('This text can’t be read as Chinese simplified (GBK)');
  openInstance('n0');
  await pause();
  const [node] = sheet().nodes;
  const own = node.kind === 'input' ? node.source : '';
  expect(useSourceStore.getState().sources[own]).toMatchObject({
    state: 'unsupported-here',
    detail: 'text',
    value: null,
  });
  goTo(0);

  Object.assign(mockTables, { broken: false });
  const { versions } = useChainsStore.getState();
  catalogueOf([...versions]);
  await pause();
  expect(values()).toEqual(hexOf(...TEXT_BYTES));
});

it('has it on the sheet too when the tables come while its chain is open', async () => {
  mockTables.broken = true;
  await open(manifestWithTexts());
  await pause();
  mockTables.broken = false;
  openInstance('n0');
  await pause();
  expect(inputsIn(projectGraph(sheet()))).toEqual(hexOf(GBK));
  goTo(0);
  await pause();
  expect(values()).toEqual(hexOf(...TEXT_BYTES));
});

it('has them in chains an agent puts in, and after an undo and a redo', async () => {
  const empty = createManifest();
  await open(empty);
  const { sheets, chains } = manifestWithTexts();
  const [{ id }] = openDocuments();
  const live = documentCalled(id)?.source.live;
  if (!live) throw new Error('no document is open');
  const edit = {
    ...{ id, revision: revisionOf(id, live), wait: 3000 },
    content: serializeManifest({ ...empty, sheets, chains }),
  };
  const seen = watched();
  const answer = await new Promise<ApplyAnswer>(done =>
    applyEdit({ session: 's', name: 'Agent' } as Parameters<typeof applyEdit>[0], edit, done)
  );
  expect(answer).toEqual({ revision: expect.any(String) as string });
  expect(values()).toEqual(hexOf(...TEXT_BYTES));
  expect(seen().filter(({ hex }) => !hex)).toEqual([]);
  flushHistory();
  applyHistory('undo');
  applyHistory('redo');
  expect(values()).toEqual(hexOf(...TEXT_BYTES));
});

it('has the one of a chain inside another when the same document is read again', () => {
  const manifest = manifestWithTexts();
  const read = chainsOf(manifest.chains);
  const outer = definitionsOf(manifest)[3];
  const inside = () => {
    const made = definitionOfProjection(projectDefinition(outer, read, specOf));
    return Object.values(made?.sheet.chains?.graph ?? {}).flatMap(inputsIn);
  };
  expect(inside()).toEqual([{ op: 'unread-text:gbk' }]);
  mockTables.here = true;
  expect(inside()).toEqual(hexOf(GBK));
});

it('asks for no tables in a document that has no such text', async () => {
  const manifest = manifestWithTexts();
  const plain = textChain('f', 'utf-8', 'é');
  await open({ ...manifest, sheets: createManifest().sheets, chains: [plain] });
  await pause();
  expect(mockTables.asked).toBe(0);
  flushHistory();
  expect(useDocStore.getState().dirty).toBe(false);
});
