/**
 * Saving bytes into a file the user chooses (`saveBytesAs`): the choice comes first in every
 * host, only the picker's own cancel is a cancel, each save has its own scratch file, and a save
 * that doesn't finish removes the file it was writing.
 */
import { saveBytesAs, SaveFailed } from './links';

const mockDoc = { host: 'web' as 'web' | 'desktop' | 'vscode', docId: 'd1' };
jest.mock('./document', () => ({ documents: mockDoc }));

const order: string[] = [];
let opened = 0;
const mockClient = {
  openFile: jest.fn((_h: unknown, options: unknown) => {
    order.push('open');
    return Promise.resolve({ file: `f${++opened}`, options });
  }),
  closeFile: jest.fn(() => Promise.resolve()),
};
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve(mockClient) },
}));

const scratch = new Map<string, Uint8Array>();
const mockWeb = {
  hasFilePickers: jest.fn(() => true),
  scratchHandle: jest.fn((name: string) => {
    scratch.set(name, new Uint8Array([1, 2, 3]));
    // The test environment has no streams: a stream's pipe, written whole
    const file = {
      stream: () => ({
        pipeTo: async (to: { write: (b: Uint8Array) => Promise<void> }) =>
          to.write(new Uint8Array([1, 2, 3])),
      }),
    };
    return Promise.resolve({ getFile: () => Promise.resolve(file) });
  }),
  removeEntry: jest.fn((name: string) => Promise.resolve(scratch.delete(name))),
  editorHandle: jest.fn(),
  removeEditorEntry: jest.fn(() => Promise.resolve(true)),
};
jest.mock('./web-storage', () => ({
  hasFilePickers: () => mockWeb.hasFilePickers(),
  scratchHandle: (name: string) => mockWeb.scratchHandle(name),
  removeEntry: (name: string) => mockWeb.removeEntry(name),
  editorHandle: () => mockWeb.editorHandle(),
  removeEditorEntry: () => mockWeb.removeEditorEntry(),
}));

const mockDocFile = jest.fn();
jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<object>('@shared/tools/bitsmixer/client/desktop'),
  docFile: (_w: unknown, req: unknown) => mockDocFile(req),
}));

/** A picked file: its size, whether it was removed, and its copy's outcome */
function picked(size = 0, copy: 'ok' | 'fails' = 'ok') {
  const state = { removed: false, written: false };
  const handle = {
    getFile: () => Promise.resolve({ size }),
    remove: jest.fn(() => {
      state.removed = true;
      return Promise.resolve();
    }),
    createWritable: () =>
      Promise.resolve({
        write: () => {
          if (copy === 'fails')
            return Promise.reject(new DOMException('disk full', 'QuotaExceededError'));
          state.written = true;
          return Promise.resolve();
        },
      }),
  };
  return { handle, state };
}

const filled = (bytes = true) =>
  jest.fn(() => {
    order.push('fill');
    return bytes ? Promise.resolve() : Promise.reject(new Error('the engine stopped'));
  });

beforeEach(() => {
  order.length = 0;
  scratch.clear();
  mockDoc.host = 'web';
  mockClient.openFile.mockClear();
  mockClient.closeFile.mockClear();
  mockWeb.scratchHandle.mockClear();
  mockWeb.removeEntry.mockClear();
  mockWeb.removeEditorEntry.mockClear();
  mockDocFile.mockReset();
});

afterEach(() => {
  Reflect.deleteProperty(window, 'showSaveFilePicker');
  Reflect.deleteProperty(globalThis, 'showSaveDialog');
});

function picker(result: () => Promise<unknown>) {
  Object.defineProperty(window, 'showSaveFilePicker', {
    configurable: true,
    value: jest.fn(() => {
      order.push('picker');
      return result();
    }),
  });
}

describe('saving bytes on the web with pickers', () => {
  it('opens the picker first, then fills a save target, then copies', async () => {
    const out = picked();
    picker(() => Promise.resolve(out.handle));
    expect(await saveBytesAs('a.bin', filled())).toBeNull();
    expect(order).toEqual(['picker', 'open', 'fill']);
    expect(mockClient.openFile.mock.calls[0][1]).toEqual({ saveTarget: true });
    expect(out.state.written).toBe(true);
    // The scratch file goes once copied
    expect(scratch.size).toBe(0);
  });

  it('takes only the picker’s AbortError as a cancel', async () => {
    picker(() => Promise.reject(new DOMException('cancelled', 'AbortError')));
    expect(await saveBytesAs('a.bin', filled())).toBeNull();
    expect(order).toEqual(['picker']);
    picker(() => Promise.reject(new DOMException('not allowed', 'SecurityError')));
    await expect(saveBytesAs('a.bin', filled())).rejects.toMatchObject({ name: 'SecurityError' });
  });

  it('gives each save its own scratch file', async () => {
    picker(() => Promise.resolve(picked().handle));
    await saveBytesAs('a.bin', filled());
    await saveBytesAs('a.bin', filled());
    const names = mockWeb.scratchHandle.mock.calls.map(c => c[0]);
    expect(names).toHaveLength(2);
    expect(names[0]).not.toBe(names[1]);
  });

  it('removes the scratch file and the empty picked file when the fill fails', async () => {
    const out = picked(0);
    picker(() => Promise.resolve(out.handle));
    const failed = await saveBytesAs('a.bin', filled(false)).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(SaveFailed);
    expect((failed as SaveFailed).partial).toBe('removed');
    expect(out.state.removed).toBe(true);
    expect(scratch.size).toBe(0);
    expect(mockClient.closeFile).toHaveBeenCalled();
  });

  it('never removes a chosen file that already held data', async () => {
    const out = picked(100);
    picker(() => Promise.resolve(out.handle));
    const failed = (await saveBytesAs('a.bin', filled(false)).catch(e => e)) as SaveFailed;
    expect(failed.partial).toBe('removed');
    expect(out.state.removed).toBe(false);
  });

  it('reports a copy that fails, with the file it was writing removed', async () => {
    const out = picked(0, 'fails');
    picker(() => Promise.resolve(out.handle));
    const failed = (await saveBytesAs('a.bin', filled()).catch(e => e)) as SaveFailed;
    expect(failed).toBeInstanceOf(SaveFailed);
    expect((failed.reason as DOMException).name).toBe('QuotaExceededError');
    expect(out.state.removed).toBe(true);
  });

  it('says the file was kept when the browser can’t remove it', async () => {
    const out = picked(0);
    Reflect.deleteProperty(out.handle, 'remove');
    picker(() => Promise.resolve(out.handle));
    const failed = (await saveBytesAs('a.bin', filled(false)).catch(e => e)) as SaveFailed;
    expect(failed.partial).toBe('kept');
  });
});

describe('saving bytes on the desktop', () => {
  beforeEach(() => {
    mockDoc.host = 'desktop';
    Object.defineProperty(globalThis, 'showSaveDialog', {
      configurable: true,
      value: () => {
        order.push('dialog');
        return Promise.resolve({ success: true, path: 'C:/x/a.bin' });
      },
    });
    mockDocFile.mockImplementation((req: { op: string }) => {
      order.push(req.op);
      return Promise.resolve(
        req.op === 'removeSaved' ? { ok: true, removed: true } : { file: 'h1' }
      );
    });
  });

  it('opens the dialog’s file as a save target after the dialog, then fills it and closes it', async () => {
    expect(await saveBytesAs('a.bin', filled())).toBe('C:/x/a.bin');
    expect(order).toEqual(['dialog', 'open', 'fill', 'close']);
    expect(mockDocFile.mock.calls[0][0]).toMatchObject({ create: true, target: 'save' });
  });

  it('removes the file through the host when the fill fails', async () => {
    const failed = (await saveBytesAs('a.bin', filled(false)).catch(e => e)) as SaveFailed;
    expect(order).toEqual(['dialog', 'open', 'fill', 'removeSaved']);
    expect(failed.partial).toBe('removed');
  });
});
