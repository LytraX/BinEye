/**
 * `exportCalculatorSheet` renders every format through `renderSvg` with the watermark left at
 * its default: the SVG it builds and the SVG the PNG is rasterised from both carry it (web and
 * desktop run this one function; the hosts differ only in `save-export.ts`). Its measuring,
 * fonts, rasterising and stores are mocked; the render path is the real one.
 */
import fs from 'node:fs';
import path from 'node:path';
import { exportCalculatorSheet } from './export-sheet';
import { exportBounds } from '@features/node-canvas/export/watermark';
import type { ExportScene } from '@features/node-canvas/export/scene';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';

const SCENE: ExportScene = JSON.parse(
  fs.readFileSync(path.join(__dirname, '__fixtures__', 'bits-1024.scene.json'), 'utf8')
);

// jsdom's Blob has no text()
if (!Blob.prototype.text) {
  Blob.prototype.text = function (this: Blob) {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(new Error('Failed to read the Blob'));
      reader.readAsText(this);
    });
  };
}

jest.mock('@features/node-canvas/export/measure-scene', () => ({
  blurSheetFocus: jest.fn(),
  findFontFaces: jest.fn(() => []),
  measureScene: jest.fn(() => SCENE),
  NotMeasuredError: class NotMeasuredError extends Error {},
  sheetAnimationsSettled: jest.fn(() => Promise.resolve()),
}));
jest.mock('@features/node-canvas/export/fonts', () => ({
  embeddedFontCss: jest.fn(() => Promise.resolve('')),
}));
jest.mock('@features/node-canvas/export/rasterize', () => ({ rasterizeSvg: jest.fn() }));
jest.mock('@i18n', () => ({ i18n: { t: (key: string) => key } }));
jest.mock('@/words/stores/document-store', () => ({
  selectCalculatorSheet: jest.fn(() => ({})),
  useDocumentStore: { getState: () => ({ sheets: { s1: { displayName: 'Sheet' } } }) },
}));
jest.mock('@/words/stores/calculator-store', () => ({
  useCalculatorStore: {
    getState: () => ({
      sheetId: 's1',
      setHoveredPointId: jest.fn(),
      setConnectionState: jest.fn(),
    }),
  },
}));
jest.mock('@/words/stores/words-settings', () => ({ DEFAULT_PNG_SCALE: 2 }));
jest.mock('../hooks/sheet-values', () => ({ sheetNodes: jest.fn(() => [{ id: 'n1' }]) }));

/** An engine whose every node reads as measured */
const engine = { getNodeLayout: () => ({}) } as unknown as NodeCanvasEngine;

describe('exportCalculatorSheet: the watermark on every export path', () => {
  it('the SVG it builds carries the watermark', async () => {
    const { blob } = await exportCalculatorSheet(engine, { format: 'svg' });
    const svg = await blob.text();
    expect(svg).toContain('data-export="watermark"');
    expect(svg).toContain('opacity="0.2"');
    // the scene's dark background takes the white-name variant
    expect(svg).toContain('fill="#ffffff"');
  });

  it('the PNG is rasterised from the same SVG, at the grown size', async () => {
    const rasterizeSvg = jest.mocked(
      await import('@features/node-canvas/export/rasterize')
    ).rasterizeSvg;
    rasterizeSvg.mockResolvedValue({ blob: new Blob(['png']), scale: 2 });

    const result = await exportCalculatorSheet(engine, { format: 'png' });
    expect(result.scale).toBe(2);

    expect(rasterizeSvg).toHaveBeenCalledTimes(1);
    const [svg, width, height, scale] = rasterizeSvg.mock.calls[0];
    expect(svg).toContain('data-export="watermark"');
    expect(scale).toBe(2);
    // the PNG canvas is the SVG's grown size, not the bare scene's bounds
    const grown = exportBounds(SCENE);
    expect(width).toBe(grown.width);
    expect(height).toBe(grown.height);
    expect(height).toBeGreaterThan(SCENE.bounds.height);
  });
});

describe('exportCalculatorSheet: a sheet not measured yet', () => {
  it("fails with Words' message when the walker finds a node not measured", async () => {
    const measureScene = await import('@features/node-canvas/export/measure-scene');
    jest.mocked(measureScene.measureScene).mockImplementationOnce(() => {
      throw new measureScene.NotMeasuredError();
    });
    await expect(exportCalculatorSheet(engine, { format: 'svg' })).rejects.toThrow(
      'tools.words.calculator.exportNotMeasured'
    );
  });
});
