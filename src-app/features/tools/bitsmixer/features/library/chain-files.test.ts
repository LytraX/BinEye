/** A chain exported over a file that is there: that file is replaced whole, or it stays as it was */
import '@i18n';
import { ReadableStream, WritableStream } from 'node:stream/web';
import type { ChainDoc } from '@shared/format/bitsmixer';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import type * as Containers from '@/bitsmixer/features/document/container-test-utils';
import type * as DesktopHost from '@/bitsmixer/features/document/desktop-host-test-utils';
import type * as WebHost from '@/bitsmixer/features/document/web-host-test-utils';
import { calls, containerOf, host } from '@/bitsmixer/features/document/container-test-utils';
import {
  disk,
  full,
  resetDesktopHost,
} from '@/bitsmixer/features/document/desktop-host-test-utils';
import { resetWebHost } from '@/bitsmixer/features/document/web-host-test-utils';
import { documents } from '@/bitsmixer/features/document/document';
import { exportChains } from './chain-files';

jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<typeof DesktopClient>('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () =>
    jest.requireActual<typeof Containers>('@/bitsmixer/features/document/container-test-utils').host
      .desktop,
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ensureClient: () =>
      (jest.requireActual<typeof Containers>('@/bitsmixer/features/document/container-test-utils')
        .host.desktop
        ? jest.requireActual<typeof DesktopHost>(
            '@/bitsmixer/features/document/desktop-host-test-utils'
          )
        : jest.requireActual<typeof WebHost>('@/bitsmixer/features/document/web-host-test-utils')
      ).runtime.ensureClient(),
  },
}));

const CHAIN = {
  ...{ id: `ch-${'a'.repeat(32)}`, defVersion: 1, hash: `sha256:${'0'.repeat(64)}`, history: [] },
  ...{ card: { name: 'Pass' }, inputs: [], outputs: [], params: [], pair: null, sources: [] },
  ...{ sheet: { nodes: [], edges: [] }, view: { zoom: 1, pan: { x: 0, y: 0 } } },
} as unknown as ChainDoc;
const PATH = 'C:\\Cases\\Pass.bitsmixer.bineye';
const said = () => useDocStore.getState().message;
let quiet: jest.SpyInstance;

beforeEach(() => {
  resetDesktopHost();
  resetWebHost();
  useDocStore.getState().set({ message: null });
  quiet = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  quiet.mockRestore();
  for (const name of ['showSaveDialog', 'showSaveFilePicker', 'showOpenFilePicker'])
    Reflect.deleteProperty(window, name);
});

const on = (where: 'desktop' | 'web') => {
  host.desktop = where === 'desktop';
  Object.defineProperty(documents, 'host', { configurable: true, value: where });
};

describe('the desktop', () => {
  beforeEach(() => {
    on('desktop');
    disk.files.set(PATH, 'what it held');
    Object.assign(window, {
      showSaveDialog: () => Promise.resolve({ success: true, path: PATH }),
    });
  });

  it('whichever step fails, the file there is whole', async () => {
    const run = async (at: number) => {
      disk.files.set(PATH, 'what it held');
      Object.assign(calls, { made: 0, at });
      await exportChains([CHAIN], []);
      const { made } = calls;
      Object.assign(calls, { made: 0, at: 0 });
      const text = disk.files.get(PATH) ?? '';
      if (said()?.kind === 'error') expect(text).toBe('what it held');
      else expect(JSON.parse(containerOf(text).manifest).chains).toHaveLength(1);
      expect([...disk.files.keys()]).toEqual([PATH]);
      return { made, failed: said()?.kind === 'error' };
    };
    const { made, failed } = await run(0);
    expect(failed).toBe(false);
    let refused = 0;
    for (let at = 1; at <= made; at++) if ((await run(at)).failed) refused++;
    expect(refused).toBeGreaterThan(3);
  });

  it('a full disk is said', async () => {
    full.add(PATH);
    await exportChains([CHAIN], []);
    expect(said()).toEqual({
      kind: 'error',
      text: 'The export wasn’t written: The disk is full',
    });
    expect(disk.files.get(PATH)).toBe('what it held');
  });
});

describe('the web', () => {
  let text: string | null;
  const picked = {
    name: 'Pass.bitsmixer.bineye',
    getFile: () => Promise.resolve(new File([text ?? ''], 'Pass')),
    createWritable: () =>
      new WritableStream({
        write() {
          throw new DOMException('no room', 'QuotaExceededError');
        },
      }),
    remove: () => Promise.resolve(void (text = null)),
  };
  const before = Object.getOwnPropertyDescriptor(File.prototype, 'stream');
  const picks = (pick: () => Promise<unknown>) =>
    Object.assign(window, { showSaveFilePicker: pick, showOpenFilePicker: jest.fn() });

  beforeEach(() => {
    on('web');
    text = 'what it held';
    Object.defineProperty(File.prototype, 'stream', {
      configurable: true,
      value: () =>
        new ReadableStream({
          start(ctl) {
            ctl.enqueue(new Uint8Array(1));
            ctl.close();
          },
        }),
    });
  });
  afterEach(() => {
    if (before) Object.defineProperty(File.prototype, 'stream', before);
    else Reflect.deleteProperty(File.prototype, 'stream');
  });

  it('a write that fails leaves no empty file, and is said', async () => {
    picks(() => {
      text = '';
      return Promise.resolve(picked);
    });
    await exportChains([CHAIN], []);
    expect(text).toBeNull();
    expect(said()?.kind).toBe('error');
    expect(said()?.text).toContain('Pass.bitsmixer.bineye was left empty, so BinEye removed it.');
  });

  it('a picker the browser refuses is said; one that was cancelled isn’t', async () => {
    picks(() => Promise.reject(new DOMException('no recent click', 'SecurityError')));
    await exportChains([CHAIN], []);
    expect(said()?.kind).toBe('error');
    useDocStore.getState().set({ message: null });
    picks(() => Promise.reject(new DOMException('cancelled', 'AbortError')));
    await exportChains([CHAIN], []);
    expect(said()).toBeNull();
  });
});
