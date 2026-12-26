/** What a paste and a drop make on BitsMixer's own sheet; the engine is a stub that opens files */
import '@i18n';
import { act, createEvent, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { nodeElement, setUpPage } from '@features/node-canvas/canvas/several-nodes-test-utils';
import { NodeCanvasEngineProvider } from '@features/node-canvas/engine/engine-context';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { applyHistory, flushHistory, useHistoryStore } from '@/bitsmixer/stores/history';
import { goTo, openInstance, useOpenChain } from '@/bitsmixer/stores/open-chain';
import { collapse } from '@/bitsmixer/stores/chain-actions';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import '@utils/blob-test-utils';
import { BitsMixerSheet } from './bitsmixer-sheet';

jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
jest.mock('./export-sheet', () => ({ saveShownSheet: jest.fn() }));
jest.mock('@features/node-canvas/export/rasterize', () => ({ reducedPngScale: () => null }));
jest.mock('@/bitsmixer/engine/engine-client', () => ({
  ...jest.requireActual<object>('@/bitsmixer/engine/engine-client'),
  engineClient: () => new Promise(() => undefined),
}));
const mockSnack = jest.fn();
jest.mock('@shared/ui/snack', () => ({
  ...jest.requireActual<object>('@shared/ui/snack'),
  showSnack: (text: string) => mockSnack(text),
}));

const MIB = 1024 * 1024;
const sheet = useSheetStore.getState;

/** What waits for `openFile`; each is opened as soon as it's asked for unless `hold` is set */
let hold: (() => void)[] | null;
const opened: string[] = [];
const closed: string[] = [];
const client = {
  openFile: async (file: File | string) => {
    if (hold) await new Promise<void>(go => hold?.push(go));
    const { name, size } = typeof file === 'string' ? { name: file, size: 9 } : file;
    if (name === 'broken.bin') throw new Error('it is broken');
    opened.push(name);
    return { file: `f${opened.length}`, size, writable: false };
  },
  closeFile: (file: string) => Promise.resolve(void closed.push(file)),
  fileQuick: () => Promise.resolve({ size: 1, quick: 'blake3:00' }),
  fileStamp: () => Promise.resolve('1'),
  readInputBytes: (_: unknown, _at: number, length: number) =>
    Promise.resolve(new Uint8Array(length).fill(0x61)),
} as unknown as BmClient;

function file(name: string, type = '', size?: number): File {
  const made = new File(['x'], name, { type });
  if (size !== undefined) Object.defineProperty(made, 'size', { value: size });
  return made;
}

function clipboard(files: File[], text = '') {
  return {
    types: files.length ? ['Files'] : ['text/plain'],
    files,
    items: [],
    getData: (type: string) => (type === 'text/plain' ? text : ''),
  };
}
const picture = (size?: number) => clipboard([file('image.png', 'image/png', size)]);

const settle = async () => {
  for (let i = 0; i < 20; i++) await act(() => Promise.resolve());
  act(() => flushHistory());
};
async function paste(clipboardData: ReturnType<typeof clipboard>) {
  fireEvent.paste(document.body, { clipboardData });
  await settle();
}
async function drop(files: File[], on: Element = canvas()) {
  const dataTransfer = clipboard(files);
  const event = createEvent.drop(on, { dataTransfer });
  Object.defineProperties(event, { clientX: { value: 420 }, clientY: { value: 150 } });
  fireEvent(on, event);
  await settle();
}
const canvas = () => document.querySelector('[data-node-canvas-container]') as Element;

const steps = () => useHistoryStore.getState();
/** Each node's kind, and what its source is */
const shown = () =>
  sheet().nodes.map(node => {
    const source = 'source' in node && node.source ? node.source : null;
    const ref = source === null ? undefined : useSourceStore.getState().sources[source]?.ref;
    return [node.kind, ref as Record<string, unknown> | undefined] as const;
  });

beforeAll(() => {
  setUpPage();
  registerOpTexts();
  document.elementFromPoint = () => canvas();
  jest.spyOn(runtime, 'ensureClient').mockResolvedValue(client);
});
afterAll(() => jest.restoreAllMocks());

beforeEach(() => {
  hold = null;
  opened.length = 0;
  closed.length = 0;
  mockSnack.mockClear();
  useBmSettings.getState().setEmbedAddedMaxBytes(16 * MIB);
  useSourceStore.getState().reset();
  const empty = {
    nodes: [],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    hideSpeedNotes: false,
    frames: [],
  };
  useSheetsStore.getState().loadAll(
    [
      { id: 'a', displayName: 'First', ...empty },
      { id: 'b', displayName: 'Second', ...empty },
    ],
    'a'
  );
  flushHistory();
  render(
    <MemoryRouter>
      <main>
        <NodeCanvasEngineProvider>
          <BitsMixerSheet />
        </NodeCanvasEngineProvider>
      </main>
    </MemoryRouter>
  );
  fireEvent.pointerMove(canvas(), { clientX: 300, clientY: 200 });
});

it('a picture is a File node kept in the document, selected, in one step of the undo', async () => {
  await paste(picture());
  expect(shown()).toEqual([
    ['file', expect.objectContaining({ mode: 'embedded', name: 'Pasted picture.png', size: 1 })],
  ]);
  expect(shown()[0][1]).not.toHaveProperty('origin');
  const [{ id, x, y }] = sheet().nodes;
  expect([x, y]).toEqual([260, 188]);
  expect(sheet().selected).toEqual([id]);
  act(() => void applyHistory('undo'));
  expect(sheet().nodes).toEqual([]);
  act(() => void applyHistory('redo'));
  expect(shown()[0][1]).toMatchObject({ name: 'Pasted picture.png' });
  fireEvent.keyDown(document.body, { key: 'Delete' });
  expect(sheet().nodes).toEqual([]);
  expect(mockSnack).not.toHaveBeenCalled();
});

it('text is an Input with it, hex one with its bytes', async () => {
  await paste(clipboard([], 'a\r\nΩ 20271'));
  await paste(clipboard([], '89 50 4E 47'));
  const [text, hex] = shown().map(([, ref]) => ref) as Parameters<typeof inlineBytes>[0][];
  expect(new TextDecoder().decode(inlineBytes(text) as Uint8Array)).toBe('a\nΩ 20271');
  expect(text).toMatchObject({ form: 'text' });
  expect(Buffer.from(inlineBytes(hex) as Uint8Array).toString('hex')).toBe('89504e47');
  expect(hex).toMatchObject({ form: 'hex' });
  act(() => void applyHistory('undo'));
  expect(sheet().nodes).toHaveLength(1);
});

it('text past what an Input edits in memory is an entry of the document', async () => {
  await paste(clipboard([], 'a'.repeat(MIB + 1)));
  expect(shown()).toEqual([
    ['input', expect.objectContaining({ mode: 'embedded', size: MIB + 1, form: 'text' })],
  ]);
  expect(shown()[0][1]).not.toHaveProperty('origin');
});

it('files are a File node each with their names, a folder is left out and said', async () => {
  await paste(clipboard([file('a.bin'), file('b.png', 'image/png')], 'a.bin\nb.png'));
  expect(shown().map(([kind, ref]) => [kind, ref?.name])).toEqual([
    ['file', 'a.bin'],
    ['file', 'b.png'],
  ]);
  expect(sheet().selected).toHaveLength(2);
  act(() => void applyHistory('undo'));
  expect(sheet().nodes).toEqual([]);
  const folder = { ...clipboard([]), items: [folderItem()] };
  await paste(folder as unknown as ReturnType<typeof clipboard>);
  expect(sheet().nodes).toEqual([]);
  expect(mockSnack.mock.calls).toEqual([['The folder was left out: copy the files in it']]);
});
const folderItem = () => ({
  kind: 'file',
  getAsFile: () => file('src'),
  webkitGetAsEntry: () => ({ isDirectory: true }),
});

it('pasting again goes a little beside, also when the first are still read', async () => {
  hold = [];
  for (let i = 0; i < 10; i++) fireEvent.paste(document.body, { clipboardData: picture() });
  await settle();
  expect(sheet().nodes).toEqual([]);
  // The last asked for comes first
  for (const go of [...hold].reverse()) go();
  await settle();
  const places = sheet().nodes.map(({ x, y }) => `${x},${y}`);
  expect(new Set(places).size).toBe(10);
  expect(places.slice(0, 2)).toEqual(['260,188', '284,212']);
  expect(new Set(sheet().nodes.map(n => 'source' in n && n.source)).size).toBe(10);
});

it('nothing on the clipboard makes nothing and says nothing', async () => {
  await paste(clipboard([]));
  expect(sheet().nodes).toEqual([]);
  expect(mockSnack).not.toHaveBeenCalled();
});

it('a picture above the setting is kept up to an Input’s limit, past it refused with the sizes', async () => {
  useBmSettings.getState().setEmbedAddedMaxBytes(0);
  await paste(picture(5 * MIB));
  expect(shown()[0][1]).toMatchObject({ mode: 'embedded' });
  await paste(picture(20 * MIB));
  await paste(clipboard([], 'a'.repeat(17 * MIB)));
  expect(sheet().nodes).toHaveLength(1);
  expect(mockSnack.mock.calls.map(([text]) => text as string)).toEqual([
    'The picture is 20 MiB, too large to paste: at most 16 MiB',
    'The text is 17 MiB, too large to paste: at most 16 MiB',
  ]);
  useBmSettings.getState().setEmbedAddedMaxBytes(32 * MIB);
  await paste(picture(20 * MIB));
  expect(sheet().nodes).toHaveLength(2);
});

it('one that can’t be read is said, and the others are added', async () => {
  await drop([file('broken.bin'), file('good.bin')]);
  expect(shown().map(([, ref]) => ref?.name)).toEqual(['good.bin']);
  expect(sheet().nodes[0]).toMatchObject({ x: 380, y: 138 });
  expect(mockSnack.mock.calls).toEqual([['The file couldn’t be opened: it is broken']]);
});

/** One deleted since it was dropped or copied: the browser gives it as empty, and fails to read it */
function gone(name: string, size = 0): File {
  const made = file(name, '', size);
  const fail = () => Promise.reject(new DOMException('gone', 'NotFoundError'));
  made.arrayBuffer = fail;
  made.slice = () => Object.assign(new Blob(), { arrayBuffer: fail });
  return made;
}

it('one that is gone is said and leaves no node, an empty one is a node', async () => {
  await drop([gone('a.bin'), file('empty.bin', '', 0)]);
  expect(shown().map(([, ref]) => ref?.name)).toEqual(['empty.bin']);
  await paste(clipboard([gone('b.bin', 9), gone('c.bin')]));
  expect(sheet().nodes).toHaveLength(1);
  expect(opened).toEqual(['empty.bin']);
  expect(mockSnack.mock.calls.map(([text]) => text as string)).toEqual([
    'The file couldn’t be opened: a.bin was moved or deleted, or can’t be read',
    '2 files couldn’t be opened. The first: b.bin was moved or deleted, or can’t be read',
  ]);
});

it('a file of another window is taken as one of this', async () => {
  const frame = document.body.appendChild(document.createElement('iframe'));
  const other = frame.contentWindow as Window & typeof globalThis;
  other.Blob.prototype.arrayBuffer = () => Promise.resolve(new ArrayBuffer(1));
  const theirs = new other.File(['x'], 'theirs.bin');
  await drop([theirs]);
  await paste(clipboard([theirs]));
  expect(shown().map(([, ref]) => ref?.name)).toEqual(['theirs.bin', 'theirs.bin']);
  expect(shown()[0][1]).toHaveProperty('origin.fingerprint.mtime', expect.any(String));
  act(() => void sheet().addNode({ kind: 'input' }, { x: 400, y: 100 }));
  await settle();
  await drop([theirs], nodeElement(sheet().nodes[2].id));
  expect(shown()[2][1]).toMatchObject({ mode: 'embedded', name: 'theirs.bin' });
  frame.remove();
});

it('a drop is one step of the undo', async () => {
  const before = steps().undo;
  await drop([file('a.bin'), file('b.bin')]);
  expect(sheet().nodes).toHaveLength(2);
  expect(steps().undo).not.toBe(before);
  act(() => void applyHistory('undo'));
  expect(sheet().nodes).toEqual([]);
});

it('another sheet shown before the file is read gets nothing', async () => {
  hold = [];
  await paste(picture());
  act(() => void useSheetsStore.getState().select('b'));
  for (const go of hold) go();
  await settle();
  expect(sheet().nodes).toEqual([]);
  expect(closed).toEqual(['f1']);
  expect(mockSnack.mock.calls).toEqual([['The file wasn’t added: another sheet was opened first']]);
});

describe('with a chain open', () => {
  const refusal = () => useOpenChain.getState().refusal;
  beforeEach(async () => {
    act(() => {
      const id = sheet().addNode({ kind: 'op', op: 'bytes.order.reverse' }, { x: 0, y: 0 });
      collapse([id]);
    });
    await settle();
    if (!useOpenChain.getState().levels.length)
      act(() => void openInstance(sheet().nodes.find(n => n.kind === 'chain')?.id ?? ''));
    await settle();
  });

  it('text goes into the chain', async () => {
    const before = sheet().nodes.length;
    await paste(clipboard([], 'inside'));
    expect(sheet().nodes).toHaveLength(before + 1);
    act(() => void applyHistory('undo'));
    expect(sheet().nodes).toHaveLength(before);
    act(() => void applyHistory('redo'));
    expect(inlineBytes(shown()[before][1] as never)).toEqual(new TextEncoder().encode('inside'));
    act(() => goTo(0));
    expect(sheet().nodes.map(n => n.kind)).toEqual(['chain']);
  });

  it('text it can’t hold adds nothing, and the bar says why', async () => {
    const { nodes, selected } = sheet();
    const sources = Object.keys(useSourceStore.getState().sources);
    const unchanged = () => {
      expect([sheet().nodes, sheet().selected]).toEqual([nodes, selected]);
      expect(Object.keys(useSourceStore.getState().sources)).toEqual(sources);
    };
    for (const text of ['a'.repeat(64 * 1024 + 1), '4a '.repeat(100_000), 'a'.repeat(2 * MIB)]) {
      await paste(clipboard([], text));
      unchanged();
      expect(refusal()).toMatchObject({ values: { label: 'Input' } });
      expect(refusal()?.key).toMatch(/refused\.constant$/);
    }
    await paste(clipboard([], 'a'.repeat(64 * 1024)));
    expect(sheet().nodes).toHaveLength(nodes.length + 1);
  });

  it('nor text that takes its constants past what they hold together', async () => {
    const before = sheet().nodes.length;
    for (let i = 0; i < 17; i++) await paste(clipboard([], 'a'.repeat(64 * 1024)));
    expect(sheet().nodes).toHaveLength(before + 16);
    expect(refusal()?.key).toMatch(/refused\.constants$/);
    const ids = sheet().nodes.map(({ id }) => id);
    expect(ids).toEqual(expect.arrayContaining(sheet().selected));
  });

  it('a picture or a file is refused before it’s read', async () => {
    const { nodes, selected } = sheet();
    await paste(picture());
    await drop([file('a.bin')]);
    expect(opened).toEqual([]);
    expect([sheet().nodes, sheet().selected]).toEqual([nodes, selected]);
    expect(refusal()?.key).toMatch(/refused\.file$/);
    await paste(clipboard([], 'inside'));
    await drop([file('a.bin')], nodeElement(sheet().nodes[nodes.length].id));
    expect(opened).toEqual([]);
    expect(refusal()?.key).toMatch(/refused\.inline$/);
    expect(inlineBytes(shown()[nodes.length][1] as never)).toHaveLength(6);
  });
});

it('Hex or Text pressed on an Input puts the caret in its editor, by a key it stays there', async () => {
  act(() => void sheet().addNode({ kind: 'input' }, { x: 400, y: 100 }));
  await settle();
  const node = nodeElement(sheet().nodes[0].id);
  const press = (mode: string, detail: number) => {
    const button = node.querySelector<HTMLElement>(`[data-bm-input-mode="${mode}"]`);
    act(() => button?.focus());
    fireEvent.click(button as HTMLElement, { detail });
    return button;
  };
  const editor = () => node.querySelector('[data-bm-input-field] textarea');
  for (const mode of ['hex', 'hex', 'text', 'text']) {
    press(mode, 1);
    await settle();
    expect(editor()).toHaveFocus();
  }
  expect(press('hex', 0)).toHaveFocus();
});

it('a file dropped on an Input goes into it', async () => {
  act(() => void sheet().addNode({ kind: 'input' }, { x: 400, y: 100 }));
  await settle();
  const [{ id }] = sheet().nodes;
  await drop([file('a.txt')], nodeElement(id));
  expect(shown()).toEqual([
    ['input', expect.objectContaining({ mode: 'embedded', name: 'a.txt', form: 'text' })],
  ]);
});

describe('with WebKitGTK, which gives the page no files', () => {
  const page = window as unknown as Record<string, unknown>;
  const given: Record<string, { path: string; name: string; folder: boolean }[]> = {};
  const one = (path: string, folder = false) => ({
    path,
    name: path.split('/').pop() ?? '',
    folder,
  });
  /** What it tells of files, or of nothing it knows */
  const says = (...types: string[]) => ({ types, files: [], items: [], getData: () => '' });

  beforeEach(() => {
    given.drag = [];
    given.clipboard = [];
    page.__bmCommand = () => undefined;
    page.__bmGivenFiles = (from: string) => Promise.resolve({ ok: true, files: given[from] });
  });
  afterEach(() => {
    delete page.__bmCommand;
    delete page.__bmGivenFiles;
    Reflect.deleteProperty(navigator, 'clipboard');
  });
  const copied = (...types: string[]) =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        read: () =>
          Promise.resolve([{ types, getType: (type: string) => new Blob(['x'], { type }) }]),
      },
    });
  const pasteSaying = (...types: string[]) => paste(says(...types) as ReturnType<typeof clipboard>);

  it('a copied picture is read in the paste', async () => {
    copied('text/html', 'image/png');
    await pasteSaying('text/html');
    expect(shown()).toEqual([
      ['file', expect.objectContaining({ mode: 'embedded', name: 'Pasted picture.png' })],
    ]);
    copied('text/html');
    await pasteSaying('text/html');
    expect(sheet().nodes).toHaveLength(1);
    expect(mockSnack).not.toHaveBeenCalled();
  });

  it('copied files are the host’s, by their paths', async () => {
    given.clipboard = [one('/home/a.bin'), one('/home/src', true), one('/home/b.bin')];
    await pasteSaying('text/uri-list');
    expect(shown().map(([, ref]) => ref)).toEqual([
      expect.objectContaining({
        name: 'a.bin',
        origin: expect.objectContaining({ path: { absolute: '/home/a.bin', platform: 'posix' } }),
      }),
      expect.objectContaining({ name: 'b.bin' }),
    ]);
    expect(mockSnack.mock.calls).toEqual([['The folder was left out: copy the files in it']]);
  });

  it('so are dropped ones, and an address dropped is nothing', async () => {
    const dataTransfer = says('text/uri-list', 'text/html');
    /** Whether the sheet takes what is dragged over it */
    const over = async () => {
      fireEvent.dragEnter(canvas(), { dataTransfer });
      await settle();
      return !fireEvent.dragOver(canvas(), { dataTransfer });
    };
    expect(await over()).toBe(false);
    given.drag = [one('/home/a.bin')];
    expect(await over()).toBe(true);
    fireEvent.drop(canvas(), { dataTransfer });
    await settle();
    expect(opened).toEqual(['/home/a.bin']);
    expect(sheet().nodes).toHaveLength(1);
  });
});

describe('with WebView2, which tells the host where a file is', () => {
  const page = window as unknown as Record<string, unknown>;
  let posted: File[][];

  beforeEach(() => {
    posted = [];
    page.__bmCommand = () => undefined;
    page.chrome = {
      webview: {
        postMessageWithAdditionalObjects: (_: object, files: File[]) => {
          if (files.some(({ name }) => name === 'nowhere.bin')) throw new TypeError('no file');
          posted.push(files);
        },
      },
    };
    page.__bmGivenFiles = () =>
      Promise.resolve({
        ok: true,
        files: posted.shift()?.map(({ name }) => ({
          path: `C:\\in\\${name}`,
          name,
          folder: false,
        })),
      });
  });
  afterEach(() => {
    for (const name of ['__bmCommand', '__bmGivenFiles', 'chrome']) delete page[name];
  });

  it('a file the document shouldn’t keep is linked by its path, a small one kept by its bytes', async () => {
    const large = ['a.bin', 'b.bin'].map(name => file(name, '', 20 * MIB));
    await drop([file('small.bin'), ...large]);
    expect([...opened].sort()).toEqual(['C:\\in\\a.bin', 'C:\\in\\b.bin', 'small.bin']);
    expect(shown().map(([, ref]) => ref?.name)).toEqual(['small.bin', 'a.bin', 'b.bin']);
    expect(mockSnack).not.toHaveBeenCalled();
  });

  it('one of no path is kept up to an Input’s limit, past it refused', async () => {
    useBmSettings.getState().setEmbedAddedMaxBytes(MIB);
    await drop([file('nowhere.bin', '', 5 * MIB)]);
    expect(shown()).toEqual([['file', expect.objectContaining({ mode: 'embedded' })]]);
    await drop([file('nowhere.bin', '', 20 * MIB)]);
    expect(sheet().nodes).toHaveLength(1);
    expect(mockSnack.mock.calls).toEqual([
      ['nowhere.bin is 20 MiB, too large to keep: add a File node and choose the file there'],
    ]);
  });
});
