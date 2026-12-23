import '@i18n';
import { addOwnerWindow, OwnerWindowProvider, type OwnerWindow } from '@ui/owner-window';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { errorText } from '@shared/tools/bitsmixer/ops';
import { SaveNotice } from '@/bitsmixer/features/sheets/bitsmixer-sheet/save-notice';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmSheet } from '@shared/tools/bitsmixer/projection/sheet';
import { SaveFailed, SaveNeedsClick } from '@/bitsmixer/features/document/links';
import { VscodeHostError } from '@/bitsmixer/features/document/vscode-host';
import { saveFailureText, saveMonitorDataFromMenu } from './save-monitor';
import { SaveCancelled } from './save-value';
import { saveNoticeWindowClosed, useSaveNotice } from './save-notice-store';
import { SAVE_CHUNK } from './save-value';

const mockRequest = jest.fn();
const mockSave = jest.fn();
const mockFileWrite = jest.fn();
/** The engine's graph generation: an edit that reached it, synced or not */
let mockGeneration = 0;
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ensureClient: () =>
      Promise.resolve({
        request: mockRequest,
        enforceCancels: jest.fn(),
        get generation() {
          return mockGeneration;
        },
      }),
  },
}));
// The QR's text comes from a source the test has none of: its value counts as there
jest.mock('@/bitsmixer/stores/ports', () => ({
  ...jest.requireActual<object>('@/bitsmixer/stores/ports'),
  missingInput: () => null,
}));
jest.mock('@/bitsmixer/features/document/links', () => {
  class SaveFailed extends Error {
    constructor(
      readonly reason: unknown,
      readonly partial: 'removed' | 'kept' | 'untouched' | null,
      readonly left?: string
    ) {
      super('failed');
    }
  }
  class SaveNeedsClick extends Error {
    constructor(
      readonly fileName: string,
      readonly resume: () => Promise<string | null>
    ) {
      super('click');
    }
  }
  return { SaveFailed, SaveNeedsClick, saveBytesAs: (...a: unknown[]) => mockSave(...a) };
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

function qrSheet(): Pick<BmSheet, 'nodes' | 'edges'> {
  return {
    nodes: [
      { id: 'qr', x: 0, y: 0, kind: 'op', op: 'generate.qr.make', params: {} },
      { id: 'v', x: 0, y: 0, kind: 'monitor.image', width: 360, height: 360, zoom: 'fit' },
    ],
    edges: [{ from: { node: 'qr', port: 'image' }, to: { node: 'v', port: 'in' } }],
  };
}

interface Watch {
  signal?: AbortSignal;
  copying?: (copied: number, total: number) => void;
}

/**
 * The save as the hosts run it: the fill into a file, a failure wrapped with the file removed;
 * `copy` runs after the fill, as the web's copy into the chosen file
 */
function saving(copy?: (watch: Watch) => Promise<void>) {
  mockSave.mockImplementation(
    async (_name: string, fill: (c: unknown, f: string) => Promise<void>, watch: Watch) => {
      try {
        await fill({ fileWrite: mockFileWrite }, 'f1');
        await copy?.(watch);
      } catch (e) {
        throw new SaveFailed(e, 'removed');
      }
      return 'C:/x/qr.png';
    }
  );
}

const reply = (bytes: Uint8Array, size: number | null) => ({
  result: Promise.resolve({ bytes, size }),
  cancel: jest.fn(),
});

beforeEach(() => {
  useSheetStore.getState().reset();
  useSheetStore.setState(qrSheet());
  useSaveNotice.setState({ failed: null, runs: [], offer: null });
  useEngineStore.getState().setKeys({ qr: 'k1', v: 'k2' });
  mockGeneration = 0;
  useEngineStore.getState().setSynced(0);
  mockRequest.mockReset();
  mockSave.mockReset();
  mockFileWrite.mockReset();
  mockFileWrite.mockResolvedValue({});
  mockRequest.mockReturnValue(reply(PNG, PNG.length));
});

describe('Save the data as a file… from a monitor’s menu', () => {
  it('names the staged file when the destination could not be restored', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const error = new BmError('refused', 'the replacement could not be moved', {
        reason: 'save-stage-kept',
        values: { path: 'C:/scratch/Output.bin.42-0123456789ab.tmp' },
      });
      expect(saveFailureText(error)).toBe(
        'The data wasn’t saved: BinEye couldn’t finish writing the chosen file. The complete data is kept at C:/scratch/Output.bin.42-0123456789ab.tmp.'
      );
    } finally {
      warn.mockRestore();
    }
  });

  it('describes a sharing violation during replacement as a file held by another program', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const error = new BmError('refused', 'ReplaceFile failed (32)', {
        reason: 'save-file-open',
      });
      expect(saveFailureText(new SaveFailed(error, 'untouched'))).toContain(
        'Another program has the file open; close it and try again'
      );
    } finally {
      warn.mockRestore();
    }
  });

  it('names a partial file that couldn’t be removed', () => {
    const cancelled = new SaveCancelled();
    const left = 'C:/x/a.bin.42-0123456789ab.tmp';
    const why = 'The data wasn’t saved: the save was cancelled.';
    const said = `A partial file couldn’t be removed: ${left}`;
    expect(saveFailureText(new SaveFailed(cancelled, 'kept', left))).toBe(`${why} ${said}`);
    expect(saveFailureText(new SaveFailed(cancelled, 'untouched', left))).toBe(
      `${why} The chosen file still holds what it held before. ${said}`
    );
  });

  it('uses the same source-file refusal for the desktop and extension', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const desktop = new BmError('refused', 'host error', { reason: 'being-read' });
      const extension = new VscodeHostError('being-read', 'host error');
      const words = saveFailureText(new SaveFailed(extension, 'untouched'));
      expect(words).toBe(saveFailureText(new SaveFailed(desktop, 'untouched')));
      expect(words).toContain('This file is being read by the sheet');
      expect(words).toContain('The chosen file still holds what it held before.');
    } finally {
      warn.mockRestore();
    }
  });

  it('suggests the upstream node’s name with the value’s extension', async () => {
    mockSave.mockResolvedValue('C:/x/Generate QR.png');
    saveMonitorDataFromMenu('v');
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    expect(mockSave.mock.calls[0][0]).toMatch(/\.png$/);
  });

  it('names the save after the node a Reroute carries the value from', async () => {
    useSheetStore.setState({
      nodes: [
        ...qrSheet().nodes,
        { id: 'r', x: 0, y: 0, kind: 'reroute', angleIn: 180, angleOut: 0 },
      ],
      edges: [
        { from: { node: 'qr', port: 'image' }, to: { node: 'r', port: 'in' } },
        { from: { node: 'r', port: 'out' }, to: { node: 'v', port: 'in' } },
      ],
    });
    mockSave.mockResolvedValue(null);
    saveMonitorDataFromMenu('v');
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    expect(mockRequest.mock.calls[0][0]).toBe('qr');
    // The QR node's title (its key, with no op words loaded here), not the Reroute's
    expect(mockSave.mock.calls[0][0]).toMatch(/generate\.qr\.make.*\.png$/);
  });

  it('suggests the view’s own name first, and the upstream’s for one of its inputs', async () => {
    const { nodes, edges } = qrSheet();
    useSheetStore.setState({
      nodes: nodes.map(n => (n.id === 'v' ? ({ ...n, name: 'Decrypted' } as typeof n) : n)),
      edges,
    });
    mockSave.mockResolvedValue(null);
    saveMonitorDataFromMenu('v');
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
    expect(mockSave.mock.calls[0][0]).toBe('Decrypted.png');
    saveMonitorDataFromMenu('v', undefined, { offset: 0, length: PNG.length });
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(2));
    expect(mockSave.mock.calls[1][0]).toBe('Decrypted.png');
    saveMonitorDataFromMenu('v', { node: 'v', port: 'in' });
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(3));
    expect(mockSave.mock.calls[2][0]).toMatch(/generate\.qr\.make.*\.png$/);
  });

  it('says why a save failed in the host’s words, and that the partial file was removed', async () => {
    // The host's refusal is logged as well as said
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(<SaveNotice />);
    saving();
    mockFileWrite.mockRejectedValue(
      new BmError('refused', 'only a path the user chose can hold a document', {
        reason: 'not-approved',
      })
    );
    act(() => saveMonitorDataFromMenu('v'));
    const notice = await screen.findByRole('status');
    expect(notice.textContent).toBe(
      'The data wasn’t saved: BinEye can only use a file you chose. Choose it again. The partial file was removed.'
    );
    expect(notice.getAttribute('data-bm-save-notice')).toBe('failed');
    warn.mockRestore();
  });

  it('says an engine error in its words, not its message', async () => {
    render(<SaveNotice />);
    saving();
    const error = new BmError('op-error', 'raw engine text', {
      key: 'engine.errors.chainUnknown',
      values: {},
      node: 'qr',
    });
    mockFileWrite.mockRejectedValue(error);
    act(() => saveMonitorDataFromMenu('v'));
    const notice = await screen.findByRole('status');
    const words = errorText({ key: 'engine.errors.chainUnknown', values: {}, node: 'qr' });
    expect(notice.textContent).toContain(words);
    expect(notice.textContent).not.toContain('raw engine text');
  });

  it('saves a list’s item alone: its range read, as if it were the whole value', async () => {
    saving();
    // A list value over a file: text, then a PNG item at 5, then the index and trailer
    const value = new Uint8Array(5 + PNG.length + 16 + 64);
    value.set(PNG, 5);
    mockRequest.mockImplementation((_node: string, _port: string, at: number, length: number) =>
      reply(value.subarray(at, at + length), value.length)
    );
    saveMonitorDataFromMenu('v', undefined, { offset: 5, length: PNG.length });
    await waitFor(() => expect(mockFileWrite).toHaveBeenCalledTimes(2));
    expect(mockSave.mock.calls[0][0]).toMatch(/\.png$/);
    expect(mockRequest.mock.calls.map(c => c.slice(2, 4))).toEqual([[5, PNG.length]]);
    expect(mockFileWrite.mock.calls[0]).toEqual(['f1', 0, PNG, false]);
    expect(mockFileWrite.mock.calls[1]).toEqual(['f1', PNG.length, new Uint8Array(0), true]);
  });

  it('reads a window again after the engine restarted', async () => {
    saving();
    mockRequest
      .mockReturnValueOnce({
        result: Promise.reject(new BmError('engine-gone', 'gone')),
        cancel: jest.fn(),
      })
      .mockReturnValue(reply(PNG, PNG.length));
    saveMonitorDataFromMenu('v');
    await waitFor(() => expect(mockFileWrite).toHaveBeenCalledTimes(2));
    expect(mockFileWrite.mock.calls[0]).toEqual(['f1', 0, PNG, false]);
    expect(useSaveNotice.getState().failed).toBeNull();
  });

  it('writes a window again after the engine restarted', async () => {
    saving();
    mockFileWrite.mockRejectedValueOnce(new BmError('engine-gone', 'gone')).mockResolvedValue({});
    saveMonitorDataFromMenu('v');
    await waitFor(() => expect(mockFileWrite).toHaveBeenCalledTimes(3));
    expect(mockFileWrite.mock.calls[1]).toEqual(['f1', 0, PNG, false]);
  });

  it('shows a long save’s progress with a Cancel that stops it and removes the file', async () => {
    render(<SaveNotice />);
    saving();
    const size = 3 * SAVE_CHUNK;
    const window = new Uint8Array(SAVE_CHUNK);
    let release: () => void = () => undefined;
    mockRequest.mockImplementationOnce(() => reply(window, size));
    // The second window waits, so the save is still running when its progress shows
    mockRequest.mockImplementation(() => ({
      result: new Promise(resolve => {
        release = () => resolve({ bytes: window, size });
      }),
      cancel: jest.fn(),
    }));
    act(() => saveMonitorDataFromMenu('v'));
    const progress = await screen.findByRole('status', {}, { timeout: 3000 });
    expect(progress.getAttribute('data-bm-save-notice')).toBe('progress');
    expect(progress.textContent).toContain('Saving the data… 1 MiB of 3 MiB');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    act(() => release());
    await waitFor(() =>
      expect(screen.getByRole('status').getAttribute('data-bm-save-notice')).toBe('failed')
    );
    expect(screen.getByRole('status').textContent).toBe(
      'The data wasn’t saved: the save was cancelled. The partial file was removed.'
    );
    // Nothing past the second window was written
    expect(mockFileWrite.mock.calls.map(c => c[1])).toEqual([0, SAVE_CHUNK]);
  });

  it('fails, with the file removed, when the value changes while it’s being saved', async () => {
    render(<SaveNotice />);
    saving();
    const size = 3 * SAVE_CHUNK;
    const old = new Uint8Array(SAVE_CHUNK).fill(1);
    // The first window is the old value's; an edit upstream (a param) comes before the second
    mockRequest.mockImplementationOnce(() => reply(old, size));
    mockRequest.mockImplementation(() => {
      useEngineStore.getState().setKeys({ qr: 'k1-edited', v: 'k2' });
      return reply(new Uint8Array(SAVE_CHUNK).fill(2), size);
    });
    act(() => saveMonitorDataFromMenu('v'));
    const notice = await screen.findByRole('status');
    expect(notice.textContent).toBe(
      'The data wasn’t saved: the value changed while it was being saved. The partial file was removed.'
    );
    // Only the old value's first window was written: none of the new value's bytes
    expect(mockFileWrite.mock.calls.map(c => c[2])).toEqual([old]);
  });

  /**
   * An edit that reaches the engine as a window is written: the next window is the new value's
   * while the keys (taken at each sync) still say the old. `sync` ends the edit's sync with the
   * keys it gives
   */
  function editDuringSave(edited: Uint8Array) {
    const size = 3 * SAVE_CHUNK;
    const old = new Uint8Array(SAVE_CHUNK).fill(1);
    let value: Uint8Array = old;
    mockRequest.mockImplementation(() => reply(value, size));
    mockFileWrite.mockImplementationOnce(() => {
      mockGeneration = 2;
      value = edited;
      return Promise.resolve({});
    });
    return {
      old,
      sync: (qrKey: string, now: Uint8Array) =>
        act(() => {
          value = now;
          useEngineStore.getState().setKeys({ qr: qrKey, v: 'k2' });
          useEngineStore.getState().setSynced(2);
        }),
    };
  }

  it('waits for an edit in flight to sync, and fails when it changed the value', async () => {
    render(<SaveNotice />);
    saving();
    const edited = new Uint8Array(SAVE_CHUNK).fill(2);
    const { old, sync } = editDuringSave(edited);
    act(() => saveMonitorDataFromMenu('v'));
    await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(2));
    // The second window came from the edited graph: it isn't written while the sync is pending
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(mockFileWrite.mock.calls.map(c => c[2])).toEqual([old]);
    sync('k1-edited', edited);
    const notice = await screen.findByRole('status');
    expect(notice.textContent).toBe(
      'The data wasn’t saved: the value changed while it was being saved. The partial file was removed.'
    );
    expect(mockFileWrite.mock.calls.map(c => c[2])).toEqual([old]);
  });

  it('reads a window again when an edit in flight is undone before its sync', async () => {
    saving();
    const { old, sync } = editDuringSave(new Uint8Array(SAVE_CHUNK).fill(2));
    saveMonitorDataFromMenu('v');
    await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(2));
    // Edited and edited back: the keys at the sync are the old ones
    sync('k1', old);
    await waitFor(() => expect(mockSave.mock.results[0]?.value).resolves.toBe('C:/x/qr.png'));
    // Every byte written is the old value's: the window read during the edit was read again
    const written = mockFileWrite.mock.calls.map(c => c[2] as Uint8Array);
    expect(written.reduce((n, b) => n + b.length, 0)).toBe(3 * SAVE_CHUNK);
    expect(written.every(b => b.every(x => x === 1))).toBe(true);
    expect(useSaveNotice.getState().failed).toBeNull();
  });

  it('fails when a window after the first ends stale, never reading it from the new value', async () => {
    render(<SaveNotice />);
    saving();
    const size = 3 * SAVE_CHUNK;
    mockRequest
      .mockImplementationOnce(() => reply(new Uint8Array(SAVE_CHUNK), size))
      .mockImplementation(() => ({
        result: Promise.reject(new BmError('stale', 'an edit made the request stale')),
        cancel: jest.fn(),
      }));
    act(() => saveMonitorDataFromMenu('v'));
    const notice = await screen.findByRole('status');
    expect(notice.textContent).toContain('the value changed while it was being saved');
    expect(mockRequest).toHaveBeenCalledTimes(2);
  });

  it('reads the first window again when an edit makes it stale, before anything is written', async () => {
    saving();
    mockRequest
      .mockReturnValueOnce({
        result: Promise.reject(new BmError('stale', 'stale')),
        cancel: jest.fn(),
      })
      .mockReturnValue(reply(PNG, PNG.length));
    saveMonitorDataFromMenu('v');
    await waitFor(() => expect(mockFileWrite).toHaveBeenCalledTimes(2));
    expect(useSaveNotice.getState().failed).toBeNull();
  });

  it('shows the copy into the chosen file as its own stage, its Cancel stopping it', async () => {
    render(<SaveNotice />);
    let release: () => void = () => undefined;
    saving(
      watch =>
        new Promise<void>((resolve, reject) => {
          watch.copying?.(2 * 1024 * 1024, 4 * 1024 * 1024);
          release = () =>
            watch.signal?.aborted ? reject(watch.signal.reason as Error) : resolve();
        })
    );
    act(() => saveMonitorDataFromMenu('v'));
    const progress = await screen.findByRole('status', {}, { timeout: 3000 });
    expect(progress.textContent).toContain('Writing the chosen file… 2 MiB of 4 MiB');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    act(() => release());
    await waitFor(() =>
      expect(screen.getByRole('status').getAttribute('data-bm-save-notice')).toBe('failed')
    );
    expect(screen.getByRole('status').textContent).toBe(
      'The data wasn’t saved: the save was cancelled. The partial file was removed.'
    );
  });

  it('offers the save with a Save… when the picker wants a new click, and goes on from it', async () => {
    render(<SaveNotice />);
    const resume = jest.fn(() => Promise.resolve(null));
    mockSave.mockRejectedValueOnce(new SaveNeedsClick('Generate QR.png', resume));
    act(() => saveMonitorDataFromMenu('v'));
    const notice = await screen.findByRole('status');
    expect(notice.getAttribute('data-bm-save-notice')).toBe('ready');
    expect(notice.textContent).toBe('Ready to save Generate QR.pngSave…');
    fireEvent.click(screen.getByRole('button', { name: 'Save…' }));
    await waitFor(() => expect(resume).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });

  /** A save whose picker wants a new click: its offer shown */
  async function offered() {
    render(<SaveNotice />);
    mockSave.mockRejectedValueOnce(new SaveNeedsClick('Generate QR.png', jest.fn()));
    act(() => saveMonitorDataFromMenu('v'));
    const notice = await screen.findByRole('status');
    expect(notice.getAttribute('data-bm-save-notice')).toBe('ready');
  }

  it('drops the offer when its value changes upstream', async () => {
    await offered();
    // Another node's key changing leaves it
    act(() => useEngineStore.getState().setKeys({ qr: 'k1', v: 'k2-other' }));
    expect(screen.queryByRole('status')).not.toBeNull();
    act(() => useEngineStore.getState().setKeys({ qr: 'k1-edited', v: 'k2-other' }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(useSaveNotice.getState().offer).toBeNull();
  });

  it('drops the offer when another sheet or document is shown', async () => {
    await offered();
    act(() => useSheetsStore.setState({ activeId: 'sheet-2' }));
    expect(screen.queryByRole('status')).toBeNull();
    useSheetsStore.setState({ activeId: 'sheet-1' });
    cleanup();
    await offered();
    act(() => useDocStore.getState().set({ docId: 'doc-other' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('drops the offer when a definition is opened over the sheet', async () => {
    await offered();
    act(() => useOpenChain.setState({ levels: [{} as never] }));
    expect(screen.queryByRole('status')).toBeNull();
    useOpenChain.setState({ levels: [] });
  });

  it('closes the offer by its close control, its save not made', async () => {
    await offered();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it('shows only the current save: a save that starts puts an earlier failure away', async () => {
    render(<SaveNotice />);
    act(() => useSaveNotice.getState().show('The data wasn’t saved: earlier.'));
    expect(screen.getByRole('status').textContent).toBe('The data wasn’t saved: earlier.');
    saving();
    act(() => saveMonitorDataFromMenu('v'));
    await waitFor(() => expect(mockFileWrite).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });

  it('says nothing when the user cancels the dialog', async () => {
    render(<SaveNotice />);
    mockSave.mockResolvedValue(null);
    act(() => saveMonitorDataFromMenu('v'));
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    await act(() => Promise.resolve());
    expect(screen.queryByRole('status')).toBeNull();
    expect(useSaveNotice.getState().failed).toBeNull();
  });
});

describe('a save asked in another window', () => {
  let win: OwnerWindow;
  let unlist: () => void;
  let focused: boolean;
  /** The window closing: what's drawn in it goes, then it's closed for the saves */
  let close: () => void;
  beforeEach(() => {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    win = frame.contentWindow as OwnerWindow;
    focused = true;
    win.document.hasFocus = () => focused;
    unlist = addOwnerWindow(win);
    const drawn = (open: boolean) => (
      <>
        <section aria-label="page">
          <SaveNotice />
        </section>
        {open && (
          <section aria-label="window">
            <OwnerWindowProvider value={win}>
              <SaveNotice />
            </OwnerWindowProvider>
          </section>
        )}
      </>
    );
    const { rerender } = render(drawn(true));
    close = () => {
      rerender(drawn(false));
      act(() => saveNoticeWindowClosed(win));
    };
  });
  afterEach(() => {
    unlist();
    win.frameElement?.remove();
  });
  /** What each place's notice says */
  const said = () =>
    ['page', 'window'].map(
      name =>
        document
          .querySelector(`[aria-label="${name}"] [data-bm-save-notice]`)
          ?.getAttribute('data-bm-save-notice') ?? null
    );
  /** A save whose copy goes on until it's let go */
  function longSave() {
    let end: () => void = () => undefined;
    saving(
      watch =>
        new Promise<void>((resolve, reject) => {
          watch.copying?.(1024, 4096);
          end = () => (watch.signal?.aborted ? reject(watch.signal.reason as Error) : resolve());
        })
    );
    return () => act(() => end());
  }

  it('shows its progress, its Cancel and its failure there, the page’s notice silent', async () => {
    const end = longSave();
    act(() => saveMonitorDataFromMenu('v'));
    // The focus gone elsewhere since the press changes nothing
    focused = false;
    await waitFor(() => expect(said()).toEqual([null, 'progress']), { timeout: 3000 });
    expect((mockSave.mock.calls[0] as [string, unknown, { win: Window }])[2].win).toBe(win);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    end();
    await waitFor(() => expect(said()).toEqual([null, 'failed']));
  });

  it('offers the new click there, whose save fails there too', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const resume = jest.fn(() => Promise.reject(new SaveFailed(new Error('no'), 'removed')));
    mockSave.mockRejectedValueOnce(new SaveNeedsClick('a.png', resume));
    act(() => saveMonitorDataFromMenu('v'));
    await waitFor(() => expect(said()).toEqual([null, 'ready']));
    focused = false;
    fireEvent.click(screen.getByRole('button', { name: 'Save…' }));
    await waitFor(() => expect(said()).toEqual([null, 'failed']));
    expect(resume).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls).toEqual([['bitsmixer: the document', new Error('no')]]);
    warn.mockRestore();
  });

  it('leaves a notice of the page alone, and one of the page leaves the window', async () => {
    act(() => useSaveNotice.getState().show('The data wasn’t saved: earlier.'));
    mockSave.mockRejectedValueOnce(new SaveNeedsClick('a.png', jest.fn()));
    act(() => saveMonitorDataFromMenu('v'));
    await waitFor(() => expect(said()).toEqual(['failed', 'ready']));
  });

  it('goes on in the page’s notice when the window closes', async () => {
    const end = longSave();
    act(() => saveMonitorDataFromMenu('v'));
    await waitFor(() => expect(said()).toEqual([null, 'progress']), { timeout: 3000 });
    close();
    expect(said()).toEqual(['progress', null]);
    end();
    await waitFor(() => expect(said()).toEqual([null, null]));
    expect(useSaveNotice.getState().runs).toEqual([]);
  });

  it('hands over a failure it was still saying', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockSave.mockRejectedValueOnce(new SaveFailed(new Error('no'), 'removed'));
    act(() => saveMonitorDataFromMenu('v'));
    await waitFor(() => expect(said()).toEqual([null, 'failed']));
    close();
    expect(said()).toEqual(['failed', null]);
    expect(warn.mock.calls).toEqual([['bitsmixer: the document', new Error('no')]]);
    warn.mockRestore();
  });

  it('hands its offer over too, still dropped when its value changes', async () => {
    mockSave.mockRejectedValueOnce(new SaveNeedsClick('a.png', jest.fn()));
    act(() => saveMonitorDataFromMenu('v'));
    await waitFor(() => expect(said()).toEqual([null, 'ready']));
    close();
    expect(said()).toEqual(['ready', null]);
    act(() => useEngineStore.getState().setKeys({ qr: 'k1-edited', v: 'k2' }));
    expect(said()).toEqual([null, null]);
  });
});
