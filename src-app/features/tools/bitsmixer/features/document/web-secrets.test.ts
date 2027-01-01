/**
 * The secrets that a document keeps, on the web: the browser's working copy stays after a Save, and
 * nothing that was taken out of the document is in it
 */
import '@i18n';
import { ReadableStream, TransformStream, WritableStream } from 'node:stream/web';
import { flushHistory } from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { setSecret, useSecrets } from '@/bitsmixer/stores/secrets';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { secretsKey } from '@/bitsmixer/features/secrets/block-test-utils';
import { keepInDocument, takeOut, unlockDocument } from '@/bitsmixer/features/secrets/in-document';
import { Documents } from './document';
import type * as WebHost from './web-host-test-utils';
import {
  client,
  closeTab,
  containerOf,
  docsDir,
  FileEntry,
  fileOf,
  page,
  resetWebHost,
} from './web-host-test-utils';

jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: jest.requireActual<typeof WebHost>('./web-host-test-utils').runtime,
}));
jest.mock('@shared/ui/dialog-system/ask', () => ({ ask: () => Promise.resolve(true) }));
const PASSWORD = 'pw-green-lamp';
jest.mock('@features/secrets/ask-fields', () => ({
  askFields: async (config: {
    run: (typed: Record<string, string>, isOn: boolean, signal: AbortSignal) => Promise<unknown>;
  }) => {
    const typed = { password: PASSWORD, again: PASSWORD };
    return (await config.run(typed, false, new AbortController().signal)) === null;
  },
}));

Object.assign(globalThis, { TransformStream });
// jsdom's File has none
Object.defineProperty(File.prototype, 'stream', {
  configurable: true,
  value(this: File) {
    const reader = new FileReader();
    reader.readAsArrayBuffer(this);
    return new ReadableStream<Uint8Array>({
      start(controller) {
        reader.onload = () => {
          controller.enqueue(new Uint8Array(reader.result as ArrayBuffer));
          controller.close();
        };
      },
    });
  },
});

const NAME = 'A.bitsmixer.bineye';
let content = '';
const handle = {
  kind: 'file',
  name: NAME,
  isSameEntry: (other: unknown) => Promise.resolve(other === handle),
  getFile: () => Promise.resolve(fileOf(NAME, content)),
  createWritable: () => {
    const bytes: Uint8Array[] = [];
    const close = () => void (content = Buffer.concat(bytes).toString());
    return Promise.resolve(
      new WritableStream<Uint8Array>({ write: chunk => void bytes.push(chunk), close })
    );
  },
} as unknown as FileSystemFileHandle;

/** The browser's files of documents, by name */
const kept = async () =>
  new Map(
    [...(await docsDir()).entries].flatMap(([name, entry]) =>
      entry instanceof FileEntry ? [[name, entry.content]] : []
    )
  );
const namesIn = (container: string) =>
  (JSON.parse(containerOf(container).manifest) as { secrets?: { names: string[] } }).secrets?.names;

let doc: Documents;
const start = async () => {
  doc = new Documents();
  doc.start();
  await doc.flush();
};
const { docCompact } = client;
const compact = jest.spyOn(client, 'docCompact');
/** Saves; how often the engine wrote a whole file for it */
const save = async () => {
  const before = compact.mock.calls.length;
  await doc.save();
  await doc.flush();
  expect(useDocStore.getState()).toMatchObject({ dirty: false, message: null });
  return compact.mock.calls.length - before;
};

beforeEach(async () => {
  resetWebHost();
  localStorage.clear();
  sessionStorage.clear();
  const pick = () => Promise.resolve(handle);
  Object.assign(window, { showSaveFilePicker: pick, showOpenFilePicker: pick });
  await start();
  for (const name of ['API_KEY', 'TOKEN']) {
    useSheetStore.getState().addNode({ kind: 'secret', name }, { x: 0, y: 0 });
    flushHistory();
    setSecret(name, `value-${name}`);
    await keepInDocument(name);
  }
  await save();
});
afterEach(async () => {
  const all = [content, ...(await kept()).values(), JSON.stringify({ ...localStorage })].join('\n');
  expect(all).not.toMatch(/value-|pw-/);
  doc.retire();
  for (const name of ['showSaveFilePicker', 'showOpenFilePicker'])
    Reflect.deleteProperty(window, name);
});

it('one taken out is gone from the browser’s copy too, which goes on as it was', async () => {
  const names = [...(await kept()).keys()];
  await takeOut('API_KEY');
  // The file, and the working copy by way of another one
  expect(await save()).toBe(3);
  expect(namesIn(content)).toEqual(['TOKEN']);
  const now = await kept();
  expect([...now.keys()]).toEqual(names);
  for (const copy of now.values()) expect(namesIn(copy)).toEqual(['TOKEN']);
  useSheetStore.getState().moveNode(useSheetStore.getState().nodes[0].id, 9, 9);
  flushHistory();
  expect(await save()).toBe(1);
});

it('where the copy can’t be written anew the document goes on, and the next Save tries again', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  await takeOut('API_KEY');
  await doc.flush();
  // The file is written, and the browser's storage is full then
  compact
    .mockImplementationOnce((...args) => docCompact(...args))
    .mockRejectedValueOnce(new Error('no room'));
  await save();
  expect(warn).toHaveBeenCalled();
  expect(namesIn(content)).toEqual(['TOKEN']);
  useSheetStore.getState().moveNode(useSheetStore.getState().nodes[0].id, 9, 9);
  flushHistory();
  expect(await save()).toBe(3);
  warn.mockRestore();
});

it('a page that loads again has it locked, and its password opens it', async () => {
  doc.retire();
  closeTab(page.tab++);
  secretsKey.salt = null;
  await start();
  expect(useSecrets.getState().document).toEqual({ API_KEY: 'locked', TOKEN: 'locked' });
  await unlockDocument();
  expect(useSecrets.getState().values).toEqual({ API_KEY: 'value-API_KEY', TOKEN: 'value-TOKEN' });
});
