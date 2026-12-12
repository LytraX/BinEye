/**
 * Load file… on an Input: the file opens in Text (UTF-8) when its first 64 KiB read as text, in
 * Hex otherwise. The engine client is a stub that serves the file's bytes.
 */
import '@i18n';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { EMBED_ADDED_BYTES, useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { lookOf } from '@/bitsmixer/features/input-editor/input-value';
import { openFileInto } from './files';

let served: Uint8Array = new Uint8Array(0);
let reportedSize: number | undefined;
const reads: { at: number; length: number }[] = [];

jest.mock('./runtime', () => ({
  runtime: {
    ensureClient: () =>
      Promise.resolve({
        openFile: () => Promise.resolve({ file: 'f-1', size: reportedSize ?? served.length }),
        closeFile: () => Promise.resolve(),
        readInputBytes: (_v: unknown, at: number, length: number) => {
          reads.push({ at, length });
          return Promise.resolve(served.slice(at, at + length));
        },
      }),
  },
}));
jest.mock('@/bitsmixer/features/document/origin', () => ({
  recordOrigin: () => Promise.resolve(null),
}));
jest.mock('@/bitsmixer/features/document/links', () => ({
  linkPicked: (id: string, f: { file: string; size: number }, picked: { name: string }) =>
    Promise.resolve({
      ref: { id, kind: 'file', kindVersion: 1, mode: 'linked', name: picked.name },
      state: 'ready',
      value: { file: f.file },
      size: f.size,
    }),
}));
jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: {
    embedFile: (id: string, file: string, name: string, size: number, kind: 'data' | 'file') => ({
      ref: {
        id,
        kind,
        kindVersion: 1,
        mode: 'embedded',
        name,
        size,
        entry: 'sources/x',
        masking: null,
      },
      state: 'ready',
      value: { file },
      size,
      file,
    }),
  },
}));

const utf8 = (s: string) => new TextEncoder().encode(s);
const hex = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));

async function load(bytes: Uint8Array) {
  served = bytes;
  reads.length = 0;
  useSheetStore.getState().reset();
  useSourceStore.getState().reset();
  const id = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
  expect(await openFileInto(id, { source: 'C:/x/file', name: 'file' })).toBeNull();
  const node = useSheetStore.getState().nodes.find(n => n.id === id) as { source: string };
  return lookOf(useSourceStore.getState().sources[node.source]?.ref);
}

describe('Load file… opens an Input in Text when the file reads as text', () => {
  it('a text file and a CRLF file: Text, UTF-8', async () => {
    expect(await load(utf8('hello, Καλημέρα\n'))).toEqual({ mode: 'text', encoding: 'utf-8' });
    expect(await load(utf8('GET / HTTP/1.1\r\nHost: a\r\n'))).toEqual({
      mode: 'text',
      encoding: 'utf-8',
    });
  });

  it('a PNG, a UTF-8 file with a NUL and a Latin-1 file: Hex', async () => {
    expect((await load(hex('89504e470d0a1a0a0000000d49484452'))).mode).toBe('hex');
    expect((await load(utf8('text\u0000more'))).mode).toBe('hex');
    expect((await load(hex('636166e90a'))).mode).toBe('hex');
  });

  it('reads the whole of a file up to 1 MiB: binary after a text head gives Hex', async () => {
    // 300 KiB: text for its first 200 KiB, then a NUL and binary bytes
    const mixed = new Uint8Array(300 * 1024).fill(0x61);
    mixed.set([0x00, 0xff, 0xfe, 0x89], 200 * 1024);
    expect((await load(mixed)).mode).toBe('hex');
    // Stopped at the part that held them: the fourth 64 KiB window
    expect(reads.map(r => r.at)).toEqual([0, 65536, 131072, 196608]);
    const text = utf8('a line of text, Καλημέρα\r\n'.repeat(11000));
    expect(text.length).toBeGreaterThan(300 * 1024);
    expect(await load(text)).toEqual({ mode: 'text', encoding: 'utf-8' });
    expect(reads.length).toBe(Math.ceil(text.length / 65536));
  });

  it('decides from the first 64 KiB past 1 MiB', async () => {
    // Text for 64 KiB, then a NUL past it: still Text, and only the first 64 KiB were read
    const big = new Uint8Array(2 * 1024 * 1024).fill(0x61);
    big[64 * 1024 + 10] = 0;
    expect((await load(big)).mode).toBe('text');
    expect(reads).toEqual([{ at: 0, length: 64 * 1024 }]);
  });
});

test('changing the automatic limit only affects newly picked files', async () => {
  const settings = useBmSettings.getState();
  const sheet = useSheetStore.getState();
  sheet.reset();
  useSourceStore.getState().reset();
  const picked = { source: 'C:/x/file', name: 'file' };
  served = new Uint8Array(4);
  const addFile = async () => {
    const nodeId = sheet.addNode({ kind: 'file' }, { x: 0, y: 0 });
    expect(await openFileInto(nodeId, picked)).toBeNull();
    const node = useSheetStore.getState().nodes.find(n => n.id === nodeId);
    if (node?.kind !== 'file' || !node.source) throw new Error('File node has no source');
    return node.source;
  };
  try {
    settings.setEmbedAddedMaxBytes(4);
    const embedded = await addFile();
    settings.setEmbedAddedMaxBytes(0);
    served = new Uint8Array(0);
    const linked = await addFile();
    expect(useSourceStore.getState().sources[embedded].ref).toMatchObject({ mode: 'embedded' });
    settings.setEmbedAddedMaxBytes(EMBED_ADDED_BYTES.default);
    expect(useSourceStore.getState().sources[linked].ref).toMatchObject({ mode: 'linked' });
  } finally {
    settings.setEmbedAddedMaxBytes(EMBED_ADDED_BYTES.default);
  }
});

test.each([
  [0, 16],
  [64, 64],
])('Load file with a %i MiB setting accepts up to %i MiB', async (setting, limit) => {
  const settings = useBmSettings.getState();
  const sheet = useSheetStore.getState();
  sheet.reset();
  useSourceStore.getState().reset();
  const id = sheet.addNode({ kind: 'input' }, { x: 0, y: 0 });
  const picked = { source: 'C:/x/file', name: 'file' };
  settings.setEmbedAddedMaxBytes(setting * 1024 * 1024);
  try {
    reportedSize = limit * 1024 * 1024;
    expect(await openFileInto(id, picked)).toBeNull();
    const node = useSheetStore.getState().nodes.find(n => n.id === id);
    if (node?.kind !== 'input' || !node.source) throw new Error('Input node has no source');
    const original = useSourceStore.getState().sources[node.source];
    expect(original.ref).toMatchObject({ mode: 'embedded', size: reportedSize });
    reportedSize++;
    expect(await openFileInto(id, picked)).toContain(`${limit} MiB`);
    expect(useSheetStore.getState().nodes.find(n => n.id === id)).toMatchObject({
      source: node.source,
    });
  } finally {
    reportedSize = undefined;
    settings.setEmbedAddedMaxBytes(EMBED_ADDED_BYTES.default);
  }
});
