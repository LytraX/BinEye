import '@i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { errorText } from '@/bitsmixer/engine/ops';
import { SaveNotice } from '@/bitsmixer/features/sheets/bitsmixer-sheet/save-notice';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmSheet } from '@shared/tools/bitsmixer/projection/sheet';
import { SaveFailed } from '@/bitsmixer/features/document/links';
import { saveMonitorDataFromMenu, useSaveNotice } from './save-monitor';
import { SAVE_CHUNK } from './save-value';

const mockRequest = jest.fn();
const mockSave = jest.fn();
const mockFileWrite = jest.fn();
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: mockRequest }) },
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
      readonly partial: 'removed' | 'kept' | null
    ) {
      super('failed');
    }
  }
  return { SaveFailed, saveBytesAs: (...a: unknown[]) => mockSave(...a) };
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

/** The save as the hosts run it: the fill into a file, a failure wrapped with the file removed */
function saving() {
  mockSave.mockImplementation(
    async (_name: string, fill: (c: unknown, f: string) => Promise<void>) => {
      try {
        await fill({ fileWrite: mockFileWrite }, 'f1');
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
  useSaveNotice.setState({ failed: null, runs: [] });
  mockRequest.mockReset();
  mockSave.mockReset();
  mockFileWrite.mockReset();
  mockFileWrite.mockResolvedValue({});
  mockRequest.mockReturnValue(reply(PNG, PNG.length));
});

describe('Save the data as a file… from a monitor’s menu', () => {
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
    mockFileWrite.mockRejectedValueOnce(new BmError('stale', 'stale')).mockResolvedValue({});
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
