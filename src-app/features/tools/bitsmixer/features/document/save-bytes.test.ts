/**
 * Saving bytes into a file the user chooses (`saveBytesAs`): the choice comes first in every
 * host, only the picker's own cancel is a cancel, each save has its own scratch file, a save that
 * doesn't finish leaves no partial file where it can and says what it left, a picker that wants a
 * new click waits for one, and the web's copy into the chosen file reports its bytes and stops when
 * asked.
 */
import '@i18n';
import { waitFor } from '@testing-library/react';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { addOwnerWindow, type OwnerWindow } from '@ui/owner-window';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { saveBytesAs, saveDataAs, SaveFailed, SaveNeedsClick } from './links';

/** The engine's document that has the entries */
const home: { doc?: string } = { doc: 'work-1' };
const mockDoc = {
  host: 'web' as 'web' | 'desktop' | 'vscode',
  docId: 'd1',
  homeOf: () => home.doc,
};
jest.mock('./document', () => ({ documents: mockDoc }));

const order: string[] = [];
let opened = 0;
const mockClient = {
  openFile: jest.fn((_h: unknown, options: unknown) => {
    order.push('open');
    return Promise.resolve({ file: `f${++opened}`, options });
  }),
  closeFile: jest.fn(() => Promise.resolve()),
  docExport: jest.fn(
    (docOf: () => string, ...[entry, mask, , watch]: [string, string, string, Watched]) => {
      const from = [docOf()];
      watch.progress(10);
      home.doc = after.doc;
      return Promise.resolve().then(() => {
        from.push(docOf());
        order.push([...from, entry, mask].join(' '));
        return 25;
      });
    }
  ),
};
interface Watched {
  signal?: AbortSignal;
  progress: (written: number) => void;
}
/** The document that has them after an export's first step */
const after: { doc?: string } = {};
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve(mockClient) },
}));

const scratch = new Map<string, Uint8Array>();
const mockWeb = {
  hasFilePickers: jest.fn(() => true),
  scratchHandle: jest.fn((name: string) => {
    scratch.set(name, new Uint8Array([1, 2, 3]));
    // The test environment has no streams: a reader of the scratch file's three chunks
    const chunks = [new Uint8Array([1]), new Uint8Array([2]), new Uint8Array([3])];
    const file = {
      size: 3,
      stream: () => {
        let k = 0;
        return {
          getReader: () => ({
            read: () =>
              Promise.resolve(
                k < chunks.length ? { done: false, value: chunks[k++] } : { done: true }
              ),
          }),
        };
      },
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

/** The extension: its answers, and the file the page gives it to read */
const mockVs = {
  request: jest.fn(),
  read: null as ((offset: number, length: number) => Promise<unknown>) | null,
};
jest.mock('./vscode-host', () => ({
  ...jest.requireActual<object>('./vscode-host'),
  request: (r: unknown) => mockVs.request(r) as unknown,
  serve: (_src: string, file: () => Promise<unknown>, sent: (o: number, n: number) => void) => {
    mockVs.read = async (offset, length) => {
      await file();
      sent(offset, length);
    };
  },
  unserve: () => (mockVs.read = null),
}));

const mockDocFile = jest.fn();
jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<object>('@shared/tools/bitsmixer/client/desktop'),
  docFile: (_w: unknown, req: unknown) => mockDocFile(req),
}));

const mockSayLeft = jest.fn();
jest.mock('@utils/save-left', () => ({ sayLeftBeside: (path: string) => mockSayLeft(path) }));

/**
 * A picked file: its size, whether it was removed, and its copy: the bytes written, whether it was
 * committed (closed) or aborted; `onWrite` runs at each write
 */
function picked(size = 0, copy: 'ok' | 'fails' = 'ok', onWrite: () => void = () => undefined) {
  const state = { removed: false, written: 0, committed: false, aborted: false };
  const handle = {
    getFile: () => Promise.resolve({ size }),
    remove: jest.fn(() => {
      state.removed = true;
      return Promise.resolve();
    }),
    createWritable: () =>
      Promise.resolve({
        write: (b: Uint8Array) => {
          if (copy === 'fails')
            return Promise.reject(new DOMException('disk full', 'QuotaExceededError'));
          state.written += b.byteLength;
          onWrite();
          return Promise.resolve();
        },
        close: () => {
          state.committed = true;
          return Promise.resolve();
        },
        abort: () => {
          state.aborted = true;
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

describe('a save asked in another window the app draws into', () => {
  let win: OwnerWindow;
  let unlist: () => void;
  let focused: boolean;
  const cloned: unknown[] = [];
  const clone = globalThis.structuredClone;
  /** The window's own picker, its errors the window's own too */
  const windowPicker = (result: () => Promise<unknown>) => {
    const pick = jest.fn(result);
    Object.defineProperty(win, 'showSaveFilePicker', { configurable: true, value: pick });
    return pick;
  };
  beforeEach(() => {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    win = frame.contentWindow as OwnerWindow;
    focused = true;
    win.document.hasFocus = () => focused;
    unlist = addOwnerWindow(win);
    cloned.length = 0;
    globalThis.structuredClone = ((x: unknown) => {
      cloned.push(x);
      return x;
    }) as typeof structuredClone;
    picker(() => Promise.reject(new DOMException('no gesture', 'SecurityError')));
  });
  afterEach(() => {
    globalThis.structuredClone = clone;
    unlist();
    win.frameElement?.remove();
  });

  it('opens that window’s picker, taken at the press, in the folder of the page’s saves', async () => {
    const out = picked();
    const pick = windowPicker(() => Promise.resolve(out.handle));
    const saving = saveBytesAs('a.bin', filled());
    // The focus gone elsewhere since the press changes nothing
    focused = false;
    expect(await saving).toBeNull();
    expect(pick).toHaveBeenCalledWith({ id: 'bineye-save', suggestedName: 'a.bin' });
    expect(order).toEqual(['open', 'fill']);
    expect(out.state.committed).toBe(true);
    // The file outlives the window: the page has its own hold of it
    expect(cloned).toEqual([out.handle]);
  });

  it('takes that window’s own cancel as one', async () => {
    windowPicker(() => Promise.reject(new win.DOMException('cancelled', 'AbortError')));
    expect(await saveBytesAs('a.bin', filled())).toBeNull();
    expect(order).toEqual([]);
  });

  it('asks the new click’s picker of the same window, and the page’s once that window is closed', async () => {
    const out = picked();
    const refuse = () => Promise.reject(new win.DOMException('no gesture', 'SecurityError'));
    windowPicker(refuse);
    const wait = () => saveBytesAs('a.bin', filled()).catch((e: unknown) => e);
    const first = (await wait()) as SaveNeedsClick;
    const second = (await wait()) as SaveNeedsClick;
    expect(first).toBeInstanceOf(SaveNeedsClick);
    focused = false;
    const pick = windowPicker(() => Promise.resolve(out.handle));
    await first.resume();
    expect(pick).toHaveBeenCalledTimes(1);
    expect(order).not.toContain('picker');
    Object.defineProperty(win, 'closed', { configurable: true, value: true });
    picker(() => Promise.resolve(out.handle));
    await second.resume();
    expect(pick).toHaveBeenCalledTimes(1);
    expect(order).toContain('picker');
  });
});

describe('saving bytes on the web with pickers', () => {
  it('opens the picker first, then fills a save target, then copies', async () => {
    const out = picked();
    picker(() => Promise.resolve(out.handle));
    expect(await saveBytesAs('a.bin', filled())).toBeNull();
    expect(order).toEqual(['picker', 'open', 'fill']);
    expect(mockClient.openFile.mock.calls[0][1]).toEqual({ saveTarget: true });
    expect(out.state).toMatchObject({ written: 3, committed: true });
    // The scratch file goes once copied
    expect(scratch.size).toBe(0);
  });

  it('takes only the picker’s AbortError as a cancel', async () => {
    picker(() => Promise.reject(new DOMException('cancelled', 'AbortError')));
    expect(await saveBytesAs('a.bin', filled())).toBeNull();
    expect(order).toEqual(['picker']);
    picker(() => Promise.reject(new DOMException('no file system', 'NotAllowedError')));
    await expect(saveBytesAs('a.bin', filled())).rejects.toMatchObject({
      name: 'NotAllowedError',
    });
  });

  it('waits for a new click when the picker refuses for want of one, then goes on with the save', async () => {
    const out = picked();
    let calls = 0;
    picker(() =>
      ++calls === 1
        ? Promise.reject(new DOMException('Must be handling a user gesture', 'SecurityError'))
        : Promise.resolve(out.handle)
    );
    const fill = filled();
    const waiting = (await saveBytesAs('a.bin', fill).catch((e: unknown) => e)) as SaveNeedsClick;
    expect(waiting).toBeInstanceOf(SaveNeedsClick);
    expect(waiting.fileName).toBe('a.bin');
    // Nothing was made before the click
    expect(order).toEqual(['picker']);
    expect(await waiting.resume()).toBeNull();
    expect(order).toEqual(['picker', 'picker', 'open', 'fill']);
    expect(out.state.committed).toBe(true);
  });

  it('removes the chosen file when the save fails before its fill', async () => {
    const out = picked(0);
    picker(() => Promise.resolve(out.handle));
    mockClient.openFile.mockImplementationOnce(() => Promise.reject(new Error('no engine')));
    const failed = (await saveBytesAs('a.bin', filled()).catch(e => e)) as SaveFailed;
    expect(failed).toBeInstanceOf(SaveFailed);
    expect(failed.partial).toBe('removed');
    expect(out.state.removed).toBe(true);
    expect(scratch.size).toBe(0);
  });

  it('reports the copy’s bytes, and stops it when asked, committing nothing', async () => {
    const stop = new AbortController();
    const copying = jest.fn();
    const out = picked(0, 'ok', () => {
      if (copying.mock.calls.length >= 1) stop.abort(new Error('stopped'));
    });
    picker(() => Promise.resolve(out.handle));
    const failed = (await saveBytesAs('a.bin', filled(), {
      signal: stop.signal,
      copying,
    }).catch(e => e)) as SaveFailed;
    expect(copying.mock.calls[0]).toEqual([1, 3]);
    expect(failed).toBeInstanceOf(SaveFailed);
    expect((failed.reason as Error).message).toBe('stopped');
    expect(out.state).toMatchObject({ committed: false, aborted: true, removed: true });
    expect(failed.partial).toBe('removed');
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

  it('never removes a chosen file that still holds data, and says it holds what it held', async () => {
    const out = picked(100);
    picker(() => Promise.resolve(out.handle));
    const failed = (await saveBytesAs('a.bin', filled(false)).catch(e => e)) as SaveFailed;
    expect(failed.partial).toBe('untouched');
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
  /** What the host answers to `open`, and to an op that fails */
  let opening: Record<string, unknown>;
  let refused: Record<string, Error>;
  let asked: string[];
  beforeEach(() => {
    mockDoc.host = 'desktop';
    opening = { file: 'h1', staged: true, replaces: true };
    refused = {};
    Object.defineProperty(globalThis, 'showSaveDialog', {
      configurable: true,
      value: (...args: string[]) => {
        order.push('dialog');
        asked = args;
        return Promise.resolve({ success: true, path: 'C:/x/a.bin' });
      },
    });
    mockDocFile.mockImplementation((req: { op: string }) => {
      order.push(req.op);
      if (refused[req.op]) return Promise.reject(refused[req.op]);
      return Promise.resolve(req.op === 'open' ? opening : { ok: true });
    });
  });
  const failure = (fill = filled(false), watch?: { signal: AbortSignal }) =>
    saveBytesAs('a.bin', fill, watch).then(
      () => null,
      (e: unknown) => e as SaveFailed
    );

  it('fills the file made beside the chosen one, then puts it in its place', async () => {
    expect(await saveBytesAs('a.bin', filled())).toBe('C:/x/a.bin');
    expect(order).toEqual(['dialog', 'open', 'fill', 'saveCommit']);
    expect(mockDocFile.mock.calls[0][0]).toMatchObject({ create: true, target: 'save' });
    expect(mockDocFile.mock.calls[1][0]).toEqual({ op: 'saveCommit', file: 'h1' });
  });

  it('gives the dialog the suggested name’s ending, for a name typed without one', async () => {
    for (const [name, ending] of [
      ['a.png', 'png'],
      ['a b.tar.gz', 'gz'],
      ['notes', ''],
    ]) {
      await saveBytesAs(name, filled());
      expect(asked).toEqual([name, 'All Files', '*.*', ending]);
    }
  });

  it('leaves the file that was there as it was when the fill fails', async () => {
    expect((await failure())?.partial).toBe('untouched');
    expect(order).toEqual(['dialog', 'open', 'fill', 'saveAbort']);
  });

  it('leaves no file under a new name when the fill fails', async () => {
    opening.replaces = false;
    expect((await failure())?.partial).toBe('removed');
    expect(order).toEqual(['dialog', 'open', 'fill', 'saveAbort']);
  });

  it('ends a save into a new file the host made at the chosen name as one beside it', async () => {
    opening = { file: 'h1', created: true };
    expect(await saveBytesAs('a.bin', filled())).toBe('C:/x/a.bin');
    expect(order).toEqual(['dialog', 'open', 'fill', 'saveCommit']);
    expect((await failure())?.partial).toBe('removed');
  });

  it('says where the partial file is when the host can’t remove it', async () => {
    const values = { left: 'C:/x/a.bin.42.tmp' };
    refused.saveAbort = new BmError('refused', 'held', { reason: 'save-left', values });
    expect(await failure()).toMatchObject({ partial: 'untouched', left: values.left });
    opening.replaces = false;
    expect(await failure()).toMatchObject({ partial: 'kept', left: values.left });
    // The commit's own answer: its abort finds nothing to end
    refused.saveAbort = new BmError('refused', 'ended', { reason: 'not-approved' });
    refused.saveCommit = new BmError('refused', 'held', { reason: 'save-file-open', values });
    expect(await failure(filled())).toMatchObject({ partial: 'kept', left: values.left });
  });

  it('says where the file it wrote first is when the host can’t remove that one', async () => {
    const left = 'C:/x/a.bin.42.tmp';
    mockDocFile.mockImplementation((req: { op: string }) =>
      Promise.resolve(req.op === 'open' ? opening : { ok: true, left })
    );
    expect(await saveBytesAs('a.bin', filled())).toBe('C:/x/a.bin');
    expect(mockSayLeft).toHaveBeenCalledWith(left);
  });

  it('says nothing of the partial file when the host didn’t answer', async () => {
    opening.replaces = false;
    refused.saveAbort = new Error('no host');
    expect((await failure())?.partial).toBeNull();
  });

  it('puts nothing in place when it was cancelled as the last bytes were written', async () => {
    const stop = new AbortController();
    const fill = jest.fn(() => {
      stop.abort(new Error('stopped'));
      return Promise.resolve();
    });
    const failed = await failure(fill, { signal: stop.signal });
    expect(order).toEqual(['dialog', 'open', 'saveAbort']);
    expect((failed?.reason as Error).message).toBe('stopped');
  });

  it('says the old file is as it was when it can’t be replaced', async () => {
    refused.saveCommit = new BmError('refused', 'held', { reason: 'save-file-open' });
    const failed = await failure(filled());
    expect(failed?.partial).toBe('untouched');
    expect(failed?.reason).toBe(refused.saveCommit);
  });

  it('gives the host’s own error when it kept the whole data under another name', async () => {
    refused.saveCommit = new BmError('refused', 'kept', { reason: 'save-stage-kept' });
    expect(await failure(filled())).toBe(refused.saveCommit);
    expect(order).toEqual(['dialog', 'open', 'fill', 'saveCommit']);
  });

  it('writes the file itself where none can be made beside it, and says a failure left a part', async () => {
    opening = { file: 'h1' };
    expect(await saveBytesAs('a.bin', filled())).toBe('C:/x/a.bin');
    expect(order).toEqual(['dialog', 'open', 'fill', 'close']);
    order.length = 0;
    expect((await failure())?.partial).toBe('kept');
    expect(order).toEqual(['dialog', 'open', 'fill', 'close']);
  });
});

describe('saving a source’s data', () => {
  const save = () => {
    const filling = jest.fn();
    return { filling, path: saveDataAs('src-1', { filling }) };
  };
  beforeEach(() => {
    home.doc = after.doc = 'work-1';
    picker(() => Promise.resolve(picked().handle));
    useSourceStore.getState().put('src-1', {
      ref: { kind: 'file', kindVersion: 1, mode: 'embedded', name: 'capture.bin' } as never,
      state: 'ready',
      value: { entry: { doc: 'work-1', name: 'e1', mask: 'm1' } },
      size: 25,
    });
  });

  it('says how much of it is written, and reads it where a save has put it', async () => {
    after.doc = 'base-2';
    const { filling, path } = save();
    await path;
    expect(order).toContain('work-1 base-2 e1 m1');
    expect(filling.mock.calls).toEqual([
      [0, 25],
      [10, 25],
    ]);
  });

  it('ends when another document is shown', async () => {
    after.doc = undefined;
    const { path } = save();
    const failed: unknown = await path.catch((e: unknown) => (e as SaveFailed).reason);
    expect(failed).toEqual(new Error('the document was closed while its data was being saved'));
  });
});

describe('saving bytes in VS Code', () => {
  /** The extension reads the page's file in three parts of 4 bytes, `before` each */
  function extension(before: (part: number) => void = () => undefined, replaces = false) {
    mockDoc.host = 'vscode';
    mockWeb.editorHandle.mockResolvedValue({ getFile: () => Promise.resolve({ size: 12 }) });
    mockVs.request.mockImplementation(async (r: { op: string }) => {
      if (r.op === 'pickSave') return { token: 't1', replaces };
      for (let part = 0; part < 3; part++) {
        before(part);
        await mockVs.read?.(part * 4, 4);
      }
      return { path: 'C:/x/a.bin', size: 12 };
    });
  }

  it('reports the bytes the extension copies', async () => {
    extension();
    const copied: number[][] = [];
    expect(await saveBytesAs('a.bin', filled(), { copying: (...n) => copied.push(n) })).toBe(
      'C:/x/a.bin'
    );
    expect(copied).toEqual([
      [4, 12],
      [8, 12],
      [12, 12],
    ]);
  });

  it('stops the extension’s copy when asked', async () => {
    const stop = new AbortController();
    const why = new Error('cancelled');
    extension(part => part === 1 && stop.abort(why));
    // A read of the page's file is still under way at its first removal
    mockWeb.removeEditorEntry.mockResolvedValueOnce(false);
    const copied: number[] = [];
    const saving = saveBytesAs('a.bin', filled(), {
      signal: stop.signal,
      copying: n => copied.push(n),
    });
    await expect(saving).rejects.toMatchObject({ reason: why, partial: 'removed' });
    expect(copied).toEqual([4]);
    await waitFor(() => expect(mockWeb.removeEditorEntry).toHaveBeenCalledTimes(2));
  });

  it('says a file that was there is as it was', async () => {
    const stop = new AbortController();
    extension(() => stop.abort(new Error('cancelled')), true);
    const saving = saveBytesAs('a.bin', filled(), { signal: stop.signal });
    await expect(saving).rejects.toMatchObject({ partial: 'untouched' });
  });
});
