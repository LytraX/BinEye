/**
 * The export every node sheet shares: what it prepares, the file's name and what goes in it, and
 * what comes out of a cancel and a failure. The walker, the fonts and the rasteriser are mocked;
 * the render path is the real one.
 */
import '@utils/blob-test-utils';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';
import { exportFileName, exportSheet, saveSheetExport, type ExportedSheet } from './export-sheet';
import { measureScene, NotMeasuredError, sheetAnimationsSettled } from './measure-scene';
import { rasterizeSvg } from './rasterize';
import type { ExportFiles } from './save-export';

jest.mock('./measure-scene', () => ({
  blurSheetFocus: jest.fn(),
  findFontFaces: jest.fn(() => []),
  measureScene: jest.fn(() => ({
    bounds: { x: 0, y: 0, width: 100, height: 50 },
    background: { color: '#101418', opacity: 1 },
    lines: [],
    nodes: [],
  })),
  NotMeasuredError: class NotMeasuredError extends Error {},
  sheetAnimationsSettled: jest.fn(() => Promise.resolve()),
}));
jest.mock('./fonts', () => ({ embeddedFontCss: () => Promise.resolve('') }));
jest.mock('./rasterize', () => ({ rasterizeSvg: jest.fn() }));
jest.mock('@i18n', () => ({ i18n: { t: (key: string) => key } }));
jest.mock('@utils/save-error', () => ({
  saveErrorText: ({ error }: { error: string }) => `words for ${error}`,
}));
jest.mock('@shared/utils/export-signature', () => ({
  exportSignature: (tool: string) => ({
    generator: `BinEye 1.0.0 (${tool})`,
    madeWith: 'Made with',
    name: 'BinEye',
    url: 'https://bineye.lytrax.io',
  }),
}));

const measured = { getNodeLayout: () => ({}) } as unknown as NodeCanvasEngine;

const sheet = (over: Partial<ExportedSheet> = {}): ExportedSheet & { name: string } => ({
  tool: 'bitsmixer',
  engine: measured,
  nodeIds: ['n1'],
  clearPointer: jest.fn(),
  name: 'Sheet 1',
  ...over,
});

const PNG = (() => {
  const bytes = new Uint8Array(40);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return bytes;
})();

/** A host that gives a file, and keeps what is written to it */
function host(over: Partial<ExportFiles> = {}) {
  const files = {
    pickSaveFile: jest.fn(() => Promise.resolve({ name: 'x' })),
    writeSaveFile: jest.fn(() => Promise.resolve({ success: true })),
    discardPickedFile: jest.fn(() => Promise.resolve()),
    ...over,
  };
  return files as typeof files & ExportFiles;
}

beforeEach(() => {
  jest.mocked(rasterizeSvg).mockReset();
  jest.mocked(rasterizeSvg).mockResolvedValue({ blob: new Blob([PNG]), scale: 3 });
});

it('names the file after the sheet, without the characters a file name refuses', () => {
  expect(exportFileName('Sheet 1', 'svg')).toBe('Sheet 1.svg');
  expect(exportFileName('a/b\\c: "d"?*<e>|', 'png')).toBe('a_b_c_ _d_e_.png');
  expect(exportFileName('Κλειδιά 钥匙', 'svg')).toBe('Κλειδιά 钥匙.svg');
});

it("clears the pointer's marks, and signs both formats for the sheet's tool", async () => {
  const shown = sheet();
  const svg = await exportSheet(shown, 'svg');
  expect(shown.clearPointer).toHaveBeenCalledTimes(1);
  expect(svg.scale).toBeNull();
  expect(await svg.blob.text()).toContain('BinEye 1.0.0 (bitsmixer)');

  const png = await exportSheet(shown, 'png', 4);
  expect(jest.mocked(rasterizeSvg).mock.calls[0][3]).toBe(4);
  expect(png.scale).toBe(3);
  expect(png.blob.type).toBe('image/png');
  expect(await png.blob.text()).toContain('Software\0BinEye 1.0.0 (bitsmixer)');
});

it('gives the same bytes each time', async () => {
  const text = async () => (await exportSheet(sheet(), 'svg')).blob.text();
  expect(await text()).toBe(await text());
});

it('fails in words the user reads while a node has no layout', async () => {
  jest.mocked(measureScene).mockImplementationOnce(() => {
    throw new NotMeasuredError();
  });
  await expect(exportSheet(sheet(), 'svg')).rejects.toThrow('ui.sheetExport.notMeasured');
  const none = { getNodeLayout: () => null } as unknown as NodeCanvasEngine;
  await expect(exportSheet(sheet({ engine: none }), 'svg')).rejects.toThrow(
    'ui.sheetExport.notMeasured'
  );
});

describe('a window whose frames are late', () => {
  const frames = jest.spyOn(window, 'requestAnimationFrame');
  const seen = jest.spyOn(document, 'visibilityState', 'get');
  const exported = async () => {
    const measureAll = jest.fn();
    jest.mocked(sheetAnimationsSettled).mockClear();
    await exportSheet(sheet({ engine: { ...measured, measureAll } as never }), 'svg');
    return [jest.mocked(sheetAnimationsSettled).mock.calls.length, measureAll.mock.calls.length];
  };
  afterAll(() => [frames, seen].forEach(spy => spy.mockRestore()));

  it('waits for them, and for the animations, while it is visible', async () => {
    seen.mockReturnValue('visible');
    const waiting = new Set<FrameRequestCallback>();
    frames.mockImplementation(done => waiting.add(done).size);
    const every = setInterval(() => {
      const all = [...waiting];
      waiting.clear();
      all.forEach(done => done(0));
    }, 180);
    expect(await exported()).toEqual([1, 0]);
    clearInterval(every);
  });

  it.each(['visible', 'hidden'] as const)('measures at once where none come (%s)', async state => {
    seen.mockReturnValue(state);
    frames.mockReturnValue(0);
    expect(await exported()).toEqual([0, 1]);
  });
});

it('saves into the chosen file, and says the scale used', async () => {
  const files = host();
  expect(await saveSheetExport(sheet(), 'png', 4, files)).toEqual({ status: 'saved', scale: 3 });
  expect(files.pickSaveFile).toHaveBeenCalledWith('Sheet 1.png', {
    name: 'ui.sheetExport.pngFileType',
    extensions: ['.png'],
    mimeType: 'image/png',
    defaultExt: '.png',
  });
  expect(files.writeSaveFile).toHaveBeenCalledTimes(1);
});

it('measures nothing after a cancel', async () => {
  jest.mocked(measureScene).mockClear();
  const files = host({ pickSaveFile: () => Promise.resolve('cancelled' as const) });
  expect(await saveSheetExport(sheet(), 'svg', 2, files)).toEqual({
    status: 'cancelled',
    scale: null,
  });
  expect(measureScene).not.toHaveBeenCalled();
  expect(files.writeSaveFile).not.toHaveBeenCalled();
});

it('gives the chosen file back when the picture cannot be made, and tells a failed write', async () => {
  jest.mocked(rasterizeSvg).mockRejectedValue(new Error('too large'));
  const files = host();
  await expect(saveSheetExport(sheet(), 'png', 2, files)).rejects.toThrow('too large');
  expect(files.discardPickedFile).toHaveBeenCalledTimes(1);

  const full = host({
    writeSaveFile: () => Promise.resolve({ success: false, error: 'disk-full' }),
  });
  await expect(saveSheetExport(sheet(), 'svg', 2, full)).rejects.toThrow('words for disk-full');
});

it('gives an SVG’s size in whole pixels', async () => {
  jest.mocked(measureScene).mockReturnValueOnce({
    bounds: { x: 0, y: 0, width: 800.4, height: 600.7 },
    background: { color: '#101418', opacity: 1 },
    lines: [],
    nodes: [],
  } as never);
  const { width, height } = await exportSheet(sheet(), 'svg');
  expect([width, height].every(Number.isInteger)).toBe(true);
});

it('makes a PNG fit: its side at once, its bytes by drawing it smaller', async () => {
  jest.mocked(rasterizeSvg).mockImplementation((_svg, _width, _height, scale) => {
    const bytes = new Uint8Array(Math.round(10_000 * scale * scale));
    bytes.set(PNG);
    return Promise.resolve({ blob: new Blob([bytes]), scale });
  });
  const room = { scale: 2, side: 10_000, bytes: 1e6 };
  const whole = await exportSheet(sheet(), 'png', room);
  expect(whole.scale).toBe(2);
  const side = Math.ceil(Math.max(whole.width, whole.height) / 2);
  const narrow = await exportSheet(sheet(), 'png', { ...room, side });
  expect(narrow.scale).toBe(1);
  expect(Math.max(narrow.width, narrow.height)).toBeLessThanOrEqual(side);
  expect(rasterizeSvg).toHaveBeenCalledTimes(2);
  const light = await exportSheet(sheet(), 'png', { ...room, bytes: 5000 });
  expect(light.blob.size).toBeLessThanOrEqual(5000);
  expect(light.scale).toBeGreaterThan(0.5);
});
