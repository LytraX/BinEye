import '@i18n';
import { act, render, screen, waitFor } from '@testing-library/react';
import { SaveNotice } from '@/bitsmixer/features/sheets/bitsmixer-sheet/save-notice';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { BmSheet } from '@shared/tools/bitsmixer/projection/sheet';
import { saveMonitorDataFromMenu, useSaveNotice } from './save-monitor';

const mockRequest = jest.fn();
const mockSave = jest.fn();
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: mockRequest }) },
}));
// The QR's text comes from a source the test has none of: its value counts as there
jest.mock('@/bitsmixer/stores/ports', () => ({
  ...jest.requireActual<object>('@/bitsmixer/stores/ports'),
  missingInput: () => null,
}));
jest.mock('@/bitsmixer/features/document/links', () => ({
  saveBytesAs: (...a: unknown[]) => mockSave(...a),
}));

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

beforeEach(() => {
  useSheetStore.getState().reset();
  useSheetStore.setState(qrSheet());
  useSaveNotice.getState().hide();
  mockRequest.mockReset();
  mockSave.mockReset();
  mockRequest.mockReturnValue({
    result: Promise.resolve({ bytes: PNG, size: PNG.length }),
    cancel: jest.fn(),
  });
});

describe('Save the data as a file… from a monitor’s menu', () => {
  it('suggests the upstream node’s name with the value’s extension', async () => {
    mockSave.mockResolvedValue('C:/x/Generate QR.png');
    saveMonitorDataFromMenu('v');
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    expect(mockSave.mock.calls[0][0]).toMatch(/\.png$/);
    expect(mockSave.mock.calls[0][2]).toBe('monitor-v');
  });

  it('says why a save failed in a quiet notice, never losing it', async () => {
    render(<SaveNotice />);
    mockSave.mockRejectedValue(new Error('only a path the user chose can hold a document'));
    act(() => saveMonitorDataFromMenu('v'));
    const notice = await screen.findByRole('status');
    expect(notice.textContent).toContain('only a path the user chose can hold a document');
    expect(notice.hasAttribute('data-bm-save-notice')).toBe(true);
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
