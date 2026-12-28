import { Activity, useLayoutEffect } from 'react';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import type { BmInputValue } from '@shared/tools/bitsmixer/client/types';
import { nodeSchemaOf } from '@shared/format/bitsmixer';
import { nodeFromDoc } from '@shared/tools/bitsmixer/projection/document-sheet';
import {
  PIXEL_ZOOMS,
  type BmSheet,
  type ImageMonitorNode,
} from '@shared/tools/bitsmixer/projection/sheet';
import { nodeToDoc } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { projectGraph as project } from '@/bitsmixer/engine/graph-glue';
import { portsOf } from '@shared/tools/bitsmixer/edit/wires';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  detectImageType,
  drawnSize,
  fitScale,
  headerDimensions,
  imageHeader,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_PIXELS,
  overLimit,
  placement,
  scaleOf,
  smoothed,
  svgDimensions,
  zoomIn,
  zoomOut,
  panShowing,
} from '@shared/tools/bitsmixer/image-model';
import { IMAGE_CHUNK, useImageData, type Decoded, type FilePicture } from './use-image-data';

const mockRequest = jest.fn();
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: mockRequest }) },
}));

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(
    parts.flatMap(p => (typeof p === 'string' ? [...p].map(c => c.charCodeAt(0)) : p))
  );
const be32 = (v: number) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const le16 = (v: number) => [v & 255, v >>> 8];
const le32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24];

/** A PNG's signature and IHDR: what detection and the header read */
function pngHead(width: number, height: number): Uint8Array {
  return bytes(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    [0, 0, 0, 13],
    'IHDR',
    be32(width),
    be32(height),
    [1, 0, 0, 0, 0],
    [0, 0, 0, 0]
  );
}

/** A BMP's file header and the start of a DIB header of `header` bytes */
const bmpHead = (header: number, fileSize = 14 + header) =>
  bytes('BM', le32(fileSize), le32(0), le32(14 + header), le32(header), le32(1), le32(1));

/** An icon directory of `count` images, its first entry's data `size` bytes after the directory */
const icoHead = (count: number, size: number) =>
  bytes([0, 0, 1, 0], le16(count), [16, 16, 0, 0, 1, 0, 32, 0], le32(size), le32(6 + 16 * count));

describe('the Image view’s type detection', () => {
  it('names each format by its signature', () => {
    expect(detectImageType(pngHead(1, 1))).toBe('png');
    expect(detectImageType(bytes([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    expect(detectImageType(bytes('GIF89a', le16(10), le16(20)))).toBe('gif');
    expect(detectImageType(bytes('GIF87a', le16(10), le16(20)))).toBe('gif');
    expect(detectImageType(bytes('RIFF', le32(100), 'WEBPVP8 '))).toBe('webp');
    expect(detectImageType(bmpHead(40))).toBe('bmp');
    expect(detectImageType(bmpHead(12))).toBe('bmp');
    expect(detectImageType(bmpHead(124))).toBe('bmp');
    expect(detectImageType(icoHead(1, 100))).toBe('ico');
    expect(detectImageType(icoHead(255, 100))).toBe('ico');
    expect(detectImageType(bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe('svg');
  });

  it('takes an SVG after an XML declaration, white space, a byte-order mark, comments and a DOCTYPE', () => {
    expect(detectImageType(bytes('<?xml version="1.0"?>\n<svg>'))).toBe('svg');
    expect(detectImageType(bytes([0xef, 0xbb, 0xbf], '  \r\n<svg>'))).toBe('svg');
    expect(
      detectImageType(
        bytes('<?xml version="1.0"?>\n<!-- made by hand -->\n<!DOCTYPE svg PUBLIC "x" "y">\n<svg>')
      )
    ).toBe('svg');
  });

  it('takes an SVG after a DOCTYPE with an internal subset and a style sheet’s instruction', () => {
    // As Illustrator writes it: entities declared inside the DOCTYPE, with a '>' of their own
    const illustrator = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<!-- Generator: Adobe Illustrator 27.0.0, SVG Export Plug-In -->',
      '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [',
      '  <!ENTITY ns_graphs "http://ns.adobe.com/Graphs/1.0/">',
      '  <!ENTITY ns_vars "http://ns.adobe.com/Variables/1.0/">',
      ']>',
      '<svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60">',
    ].join('\n');
    expect(detectImageType(bytes(illustrator))).toBe('svg');
    expect(svgDimensions(bytes(illustrator))).toEqual({ width: 120, height: 60, boxOnly: true });
    const styled = '<?xml version="1.0"?>\n<?xml-stylesheet type="text/css" href="a.css"?>\n<svg>';
    expect(detectImageType(bytes(styled))).toBe('svg');
  });

  it('takes every BMP header size, OS/2 2.x’s included, and a file size of 0', () => {
    for (const header of [12, 16, 40, 52, 56, 64, 108, 124])
      expect([header, detectImageType(bmpHead(header))]).toEqual([header, 'bmp']);
    // An uncompressed bitmap may leave its file size 0
    expect(detectImageType(bmpHead(40, 0))).toBe('bmp');
    expect(detectImageType(bmpHead(16, 0))).toBe('bmp');
    // OS/2 2.x's short header has 32-bit sizes, as INFO's
    expect(headerDimensions('bmp', bmpHead(16))).toEqual({ width: 1, height: 1 });
  });

  it('refuses text that starts as a BMP does, and BMP and icon headers that don’t hold', () => {
    expect(detectImageType(bytes('BMW 320i, 2019, 45,000 km, one owner'))).toBeNull();
    // An unknown DIB header size, and a file size below the headers
    expect(detectImageType(bmpHead(41))).toBeNull();
    expect(detectImageType(bmpHead(40, 40))).toBeNull();
    // No images, too many, an entry of no size, a directory cut short
    expect(detectImageType(icoHead(0, 100))).toBeNull();
    expect(detectImageType(icoHead(256, 100))).toBeNull();
    expect(detectImageType(icoHead(1, 0))).toBeNull();
    expect(detectImageType(icoHead(1, 100).subarray(0, 21))).toBeNull();
  });

  it('refuses what only looks like one', () => {
    expect(detectImageType(bytes('<svgx>'))).toBeNull();
    expect(detectImageType(bytes('<html><svg>'))).toBeNull();
    expect(detectImageType(bytes('<?xml version="1.0"?><root/>'))).toBeNull();
    expect(detectImageType(bytes('RIFF', le32(100), 'WAVE'))).toBeNull();
    // An icon directory with no images
    expect(detectImageType(bytes([0, 0, 1, 0, 0, 0]))).toBeNull();
    expect(detectImageType(bytes('{"a":1}'))).toBeNull();
    expect(detectImageType(new Uint8Array(0))).toBeNull();
    // A PNG cut inside its signature
    expect(detectImageType(bytes([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
  });
});

describe('the Image view’s header sizes and limits', () => {
  it('reads each format’s size from its header', () => {
    expect(headerDimensions('png', pngHead(296, 300))).toEqual({ width: 296, height: 300 });
    expect(headerDimensions('gif', bytes('GIF89a', le16(10), le16(20)))).toEqual({
      width: 10,
      height: 20,
    });
    const bmp = bytes('BM', le32(0), le32(0), le32(54), le32(40), le32(64), le32(-32 >>> 0));
    expect(headerDimensions('bmp', bmp)).toEqual({ width: 64, height: 32 });
    const jpeg = bytes(
      [0xff, 0xd8],
      [0xff, 0xe0, 0, 4, 0, 0],
      [0xff, 0xc0, 0, 11, 8],
      [0x01, 0x2c],
      [0x02, 0x58],
      [3, 0, 0, 0]
    );
    expect(headerDimensions('jpeg', jpeg)).toEqual({ width: 600, height: 300 });
    const vp8x = bytes(
      'RIFF',
      le32(0),
      'WEBPVP8X',
      le32(10),
      [0, 0, 0, 0],
      [199, 0, 0],
      [99, 0, 0]
    );
    expect(headerDimensions('webp', vp8x)).toEqual({ width: 200, height: 100 });
    const ico = bytes(
      [0, 0, 1, 0, 2, 0],
      [16, 16],
      new Array(14).fill(0),
      [0, 0],
      new Array(14).fill(0)
    );
    expect(headerDimensions('ico', ico)).toEqual({ width: 256, height: 256 });
    expect(headerDimensions('svg', bytes('<svg>'))).toBeNull();
    // An SVG's width and height, else its viewBox's
    expect(headerDimensions('svg', bytes('<svg width="40px" height="20">'))).toEqual({
      width: 40,
      height: 20,
    });
    expect(headerDimensions('svg', bytes('<svg viewBox="0 0 120 60">'))).toEqual({
      width: 120,
      height: 60,
      boxOnly: true,
    });
    expect(headerDimensions('svg', bytes('<svg width="240" viewBox="0,0,120,60">'))).toEqual({
      width: 240,
      height: 120,
    });
    expect(headerDimensions('svg', bytes('<svg width="50%" viewBox="0 0 0 60">'))).toBeNull();
  });

  it('converts an SVG’s absolute units at 96 px per inch, and leaves relative ones to the browser', () => {
    const size = (attrs: string) => svgDimensions(bytes(`<svg ${attrs}>`));
    // Inkscape's A4: 210 × 297 mm
    expect(size('width="210mm" height="297mm" viewBox="0 0 210 297"')).toEqual({
      width: 794,
      height: 1123,
    });
    expect(size('width="1in" height="2.54cm"')).toEqual({ width: 96, height: 96 });
    expect(size('width="72pt" height="6pc"')).toEqual({ width: 96, height: 96 });
    expect(size('width="101.6Q" height="96px"')).toEqual({ width: 96, height: 96 });
    expect(size('width="10MM" height="20"')).toEqual({ width: 38, height: 20 });
    // One length with a unit, the other from the viewBox's aspect
    expect(size('width="100mm" viewBox="0 0 200 100"')).toEqual({ width: 378, height: 189 });
    expect(size('height="1in" viewBox="0 0 200 100"')).toEqual({ width: 192, height: 96 });
    // Relative units without a viewBox: the text gives no size, the decoded picture's stands
    for (const unit of ['em', 'ex', '%', 'rem', 'vw', 'ch'])
      expect([unit, size(`width="10${unit}" height="10"`)]).toEqual([unit, null]);
    expect(size('width="10" height="5em"')).toBeNull();
  });

  it('sizes an SVG with a relative width or height by its viewBox, as one sized by its box alone', () => {
    const size = (attrs: string) => svgDimensions(bytes(`<svg ${attrs}>`));
    // The common export: 100% by 100% over its drawing's box
    expect(size('width="100%" height="100%" viewBox="0 0 640 480"')).toEqual({
      width: 640,
      height: 480,
      boxOnly: true,
    });
    for (const unit of ['em', 'ex', '%', 'rem', 'vw', 'ch'])
      expect([unit, size(`width="10${unit}" height="10" viewBox="0 0 30 20"`)]).toEqual([
        unit,
        { width: 30, height: 20, boxOnly: true },
      ]);
    expect(size('width="300" height="50%" viewBox="0 0 30 20"')).toEqual({
      width: 30,
      height: 20,
      boxOnly: true,
    });
    // The limit rule of a box alone: a large box is drawn at no more than the limit
    const big = size('width="100%" height="100%" viewBox="0 0 20000 20000"');
    expect(overLimit(100, big)).toBeNull();
    if (!big) throw new Error('no size');
    expect(drawnSize(big)).toEqual({ width: 10000, height: 10000 });
  });

  it('holds an SVG sized by its viewBox alone to no pixel limit, and draws it no larger than it', () => {
    const big = svgDimensions(bytes('<svg viewBox="0 0 20000 20000">'));
    expect(big).toEqual({ width: 20000, height: 20000, boxOnly: true });
    expect(overLimit(100, big)).toBeNull();
    if (!big) throw new Error('no size');
    expect(drawnSize(big)).toEqual({ width: 10000, height: 10000 });
    const wide = drawnSize({ width: 40000, height: 10000, boxOnly: true });
    expect(wide.width * wide.height).toBeLessThanOrEqual(MAX_IMAGE_PIXELS);
    expect(wide.width / wide.height).toBeCloseTo(4, 3);
    // Its own width and height keep the limit
    const sized = svgDimensions(bytes('<svg width="20000" height="20000">'));
    expect(overLimit(100, sized)).toEqual({ kind: 'pixels', width: 20000, height: 20000 });
    // Within the limit, it's drawn at its own size
    const small = { width: 120, height: 60, boxOnly: true };
    expect(drawnSize(small)).toBe(small);
  });

  it('refuses more than 64 MiB, or more than 100 megapixels, and allows each at its limit', () => {
    expect(overLimit(MAX_IMAGE_BYTES, null)).toBeNull();
    expect(overLimit(MAX_IMAGE_BYTES + 1, null)).toEqual({
      kind: 'bytes',
      size: MAX_IMAGE_BYTES + 1,
    });
    expect(overLimit(10, { width: 10000, height: 10000 })).toBeNull();
    expect(overLimit(10, { width: 10000, height: 10001 })).toEqual({
      kind: 'pixels',
      width: 10000,
      height: 10001,
    });
    expect(overLimit(null, null)).toBeNull();
  });

  it('writes the header line', () => {
    const n = (x: number) => x.toLocaleString('en');
    expect(imageHeader('png', { width: 296, height: 296 }, '1.2 KiB', n)).toBe(
      'PNG · 296 × 296 · 1.2 KiB'
    );
    expect(imageHeader('svg', null, '410 B', n)).toBe('SVG · 410 B');
    const drawnAt = (d: { width: number; height: number }) =>
      `drawn at ${n(d.width)} × ${n(d.height)}`;
    expect(
      imageHeader('svg', { width: 10000, height: 10000 }, '120 B', n, drawnAt, {
        width: 20000,
        height: 20000,
      })
    ).toBe('SVG · 20,000 × 20,000 · drawn at 10,000 × 10,000 · 120 B');
  });
});

describe('the Image view’s zoom', () => {
  it('fits the picture, up or down', () => {
    expect(fitScale({ width: 100, height: 50 }, { width: 400, height: 400 })).toBe(4);
    expect(fitScale({ width: 1000, height: 500 }, { width: 400, height: 400 })).toBe(0.4);
    // Enlarging stops at the largest whole scale, so each pixel is as many screen pixels
    expect(fitScale({ width: 100, height: 50 }, { width: 390, height: 390 })).toBe(3);
    expect(fitScale({ width: 296, height: 296 }, { width: 360, height: 300 })).toBe(1);
    expect(fitScale({ width: 300, height: 300 }, { width: 299, height: 299 })).toBeCloseTo(
      299 / 300
    );
    expect(scaleOf('fit', 0.4)).toBe(0.4);
    expect(scaleOf(3, 0.4)).toBe(3);
  });

  it('steps by whole numbers, from Fit to the next above it, and back to Fit from 1:1', () => {
    expect(zoomIn('fit', 0.4)).toBe(1);
    expect(zoomIn('fit', 2.5)).toBe(3);
    expect(zoomIn(3, 2.5)).toBe(4);
    expect(zoomIn(16, 1)).toBe(16);
    expect(zoomOut(4)).toBe(3);
    expect(zoomOut(1)).toBe('fit');
    expect(zoomOut('fit')).toBe('fit');
  });

  it('goes on to 64× for an image value, in wider steps, and back the same way', () => {
    const steps = [16, 20, 24, 28, 32, 40, 48, 56, 64];
    for (const [i, step] of steps.entries()) {
      expect(zoomIn(step, 1, PIXEL_ZOOMS)).toBe(steps[i + 1] ?? 64);
      if (i) expect(zoomOut(step, PIXEL_ZOOMS)).toBe(steps[i - 1]);
    }
    expect(zoomIn('fit', 17, PIXEL_ZOOMS)).toBe(20);
    expect(zoomIn(30, 1, PIXEL_ZOOMS)).toBe(32);
    expect(zoomOut(30, PIXEL_ZOOMS)).toBe(28);
  });

  it('moves the picture as little as brings a pixel into sight', () => {
    const image = { width: 100, height: 100 };
    const view = { width: 100, height: 100 };
    const show = (x: number, y: number) => panShowing(image, view, 10, { x: 50, y: 50 }, { x, y });
    // 45 to 54 are in sight
    expect(show(45, 54)).toEqual({ x: 50, y: 50 });
    expect(show(44, 55)).toEqual({ x: 49, y: 51 });
    expect(show(20, 80)).toEqual({ x: 20.5, y: 80.5 });
  });

  it('keeps pixels square upscaled and smooths downscaled', () => {
    expect(smoothed(0.5)).toBe(true);
    expect(smoothed(1)).toBe(false);
    expect(smoothed(4)).toBe(false);
  });

  it('centres a small picture and keeps a large one’s pan inside its edges', () => {
    const small = placement({ width: 10, height: 10 }, { width: 100, height: 50 }, 2, null);
    expect(small).toMatchObject({ x: 40, y: 15, width: 20, height: 20 });
    const big = placement({ width: 100, height: 100 }, { width: 50, height: 50 }, 2, {
      x: 0,
      y: 1000,
    });
    // The pan stops where the picture's corner meets the view's
    expect(big.x).toBe(0);
    expect(big.y).toBe(50 - 200);
  });
});

// Generate QR's Image output into an Image view: the op is the engine's, the view the page's
const QR_PNG = pngHead(296, 296);
const VALUES: Record<string, BmInputValue> = { s1: { text: 'https://example.com' } };
const projectGraph = (s: BmSheet) => project(s, id => (id ? (VALUES[id] ?? null) : null));

function qrSheet(zoom: ImageMonitorNode['zoom'] = 'fit'): BmSheet {
  const view: ImageMonitorNode = {
    id: 'v',
    x: 0,
    y: 0,
    kind: 'monitor.image',
    width: 360,
    height: 360,
    zoom,
  };
  return {
    nodes: [
      { id: 'qr', x: 0, y: 0, kind: 'op', op: 'generate.qr.make', params: { level: 'm' } },
      view,
    ],
    edges: [{ from: { node: 'qr', port: 'image' }, to: { node: 'v', port: 'in' } }],
  };
}

beforeEach(() => {
  useSheetStore.getState().reset();
  mockRequest.mockReset();
});

describe('Generate QR into an Image view', () => {
  it('runs the op in the engine and keeps the view out of it', () => {
    const g = projectGraph(qrSheet());
    expect(g.nodes.qr).toMatchObject({ type: 'op', op: 'generate.qr.make' });
    expect(g.nodes.v).toBeUndefined();
    expect(portsOf(qrSheet().nodes[1])).toMatchObject([
      { id: 'in', direction: 'in', type: 'bytes' },
    ]);
  });

  it('saves the zoom only when it isn’t Fit, and reads it back', () => {
    const fit = qrSheet().nodes[1];
    const doc = nodeToDoc(fit) as Record<string, unknown>;
    expect(doc).toEqual({
      id: 'v',
      type: 'monitor',
      monitorType: 'image',
      kindVersion: 1,
      x: 0,
      y: 0,
      width: 360,
      height: 360,
    });
    expect(nodeSchemaOf(doc)?.safeParse(doc).success).toBe(true);
    expect(nodeFromDoc(doc as never)).toEqual(fit);
    const three = qrSheet(3).nodes[1];
    const doc3 = nodeToDoc(three) as Record<string, unknown>;
    expect(doc3).toMatchObject({ zoom: 3 });
    expect(nodeFromDoc(doc3 as never)).toEqual(three);
    // A zoom out of range reads as Fit
    expect(nodeFromDoc({ ...doc3, zoom: 64 } as never)).toMatchObject({ zoom: 64 });
    expect(nodeFromDoc({ ...doc3, zoom: 65 } as never)).toMatchObject({ zoom: 'fit' });
  });

  it('reads the PNG in windows, decodes it in the page and has its header', async () => {
    mockRequest.mockReturnValue({
      result: Promise.resolve({ bytes: QR_PNG, size: QR_PNG.length }),
      cancel: jest.fn(),
    });
    const decode = jest.fn(
      (): Promise<Decoded> =>
        Promise.resolve({
          dims: { width: 296, height: 296 },
          picture: {} as CanvasImageSource,
          release: jest.fn(),
        })
    );
    const { result } = renderHook(() => useImageData('qr', 'image', 'k1', decode));
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(mockRequest).toHaveBeenCalledWith('qr', 'image', 0, IMAGE_CHUNK, expect.any(Object));
    expect(decode).toHaveBeenCalledWith('png', expect.any(Blob), null);
    const ready = result.current as FilePicture;
    expect(ready.type).toBe('png');
    expect(ready.dims).toEqual({ width: 296, height: 296 });
    expect(ready.size).toBe(QR_PNG.length);
  });

  it('holds no picture let go while its page was hidden: none is drawn before it’s read again', async () => {
    mockRequest.mockReturnValue({
      result: Promise.resolve({ bytes: QR_PNG, size: QR_PNG.length }),
      cancel: jest.fn(),
    });
    const gone = new Set<unknown>();
    const decode = jest.fn((): Promise<Decoded> => {
      const picture = {} as CanvasImageSource;
      return Promise.resolve({
        dims: { width: 8, height: 8 },
        picture,
        release: () => void gone.add(picture),
      });
    });
    const drawn: boolean[] = [];
    function View() {
      const data = useImageData('qr', 'image', 'hidden', decode);
      const picture = data.state === 'ready' ? data.picture : null;
      // As the canvas draws: in a layout effect, which runs before the read starts again
      useLayoutEffect(() => {
        if (picture) drawn.push(!gone.has(picture));
      });
      return null;
    }
    const page = (mode: 'visible' | 'hidden') => (
      <Activity mode={mode}>
        <View />
      </Activity>
    );
    const { rerender } = render(page('visible'));
    await waitFor(() => expect(drawn).toEqual([true]));
    rerender(page('hidden'));
    expect(gone.size).toBe(1);
    rerender(page('visible'));
    await waitFor(() => expect(decode).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(drawn.length).toBeGreaterThan(1));
    expect(drawn).not.toContain(false);
  });

  it('shows other bytes as not an image, with their first bytes', async () => {
    const text = bytes('https://example.com');
    mockRequest.mockReturnValue({
      result: Promise.resolve({ bytes: text, size: text.length }),
      cancel: jest.fn(),
    });
    const decode = jest.fn();
    const { result } = renderHook(() => useImageData('qr', 'text', 'k2', decode));
    await waitFor(() => expect(result.current.state).toBe('notImage'));
    expect(decode).not.toHaveBeenCalled();
    const r = result.current as Extract<typeof result.current, { state: 'notImage' }>;
    expect([...r.head]).toEqual([...text.slice(0, 16)]);
  });

  it('refuses a header past 100 megapixels before decoding, and a decode failure in words', async () => {
    const huge = pngHead(20000, 20000);
    mockRequest.mockReturnValue({
      result: Promise.resolve({ bytes: huge, size: huge.length }),
      cancel: jest.fn(),
    });
    const decode = jest.fn(
      (): Promise<Decoded> => Promise.reject(new Error('The source image could not be decoded.'))
    );
    const { result, rerender } = renderHook(({ key }) => useImageData('qr', 'image', key, decode), {
      initialProps: { key: 'k3' },
    });
    await waitFor(() => expect(result.current.state).toBe('over'));
    expect(decode).not.toHaveBeenCalled();
    mockRequest.mockReturnValue({
      result: Promise.resolve({ bytes: QR_PNG, size: QR_PNG.length }),
      cancel: jest.fn(),
    });
    act(() => rerender({ key: 'k4' }));
    await waitFor(() => expect(result.current.state).toBe('decodeFailed'));
    expect(result.current).toMatchObject({
      type: 'png',
      message: 'The source image could not be decoded.',
    });
  });

  it('ends a read that fails without the engine’s words in the failure state, never loading', async () => {
    mockRequest.mockReturnValue({
      result: Promise.reject(new Error('the worker’s message port closed')),
      cancel: jest.fn(),
    });
    const decode = jest.fn();
    const { result } = renderHook(() => useImageData('qr', 'image', 'k6', decode));
    await waitFor(() => expect(result.current.state).toBe('failed'));
    expect(result.current).toMatchObject({ message: 'the worker’s message port closed' });
  });

  it('gives an SVG without a width or height its viewBox’s size', async () => {
    const svg = bytes('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60"/>');
    mockRequest.mockReturnValue({
      result: Promise.resolve({ bytes: svg, size: svg.length }),
      cancel: jest.fn(),
    });
    const decode = jest.fn(
      (_t: string, _b: Blob, size: { width: number; height: number } | null): Promise<Decoded> =>
        Promise.resolve({
          dims: size ?? { width: 300, height: 150 },
          picture: {} as CanvasImageSource,
          release: jest.fn(),
        })
    );
    const { result } = renderHook(() => useImageData('qr', 'image', 'k7', decode));
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(decode).toHaveBeenCalledWith('svg', expect.any(Blob), {
      width: 120,
      height: 60,
      boxOnly: true,
    });
    expect(result.current).toMatchObject({ dims: { width: 120, height: 60 } });
  });

  it('draws a viewBox-only SVG past the pixel limit scaled down to it, its own size kept', async () => {
    const svg = bytes('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20000 20000"/>');
    mockRequest.mockReturnValue({
      result: Promise.resolve({ bytes: svg, size: svg.length }),
      cancel: jest.fn(),
    });
    const decode = jest.fn(
      (_t: string, _b: Blob, size: { width: number; height: number } | null): Promise<Decoded> =>
        Promise.resolve({
          dims: size ?? { width: 300, height: 150 },
          picture: {} as CanvasImageSource,
          release: jest.fn(),
        })
    );
    const { result } = renderHook(() => useImageData('qr', 'image', 'k8', decode));
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(result.current).toMatchObject({
      dims: { width: 10000, height: 10000 },
      own: { width: 20000, height: 20000 },
    });
  });

  it('refuses a value over 64 MiB from its size, without reading on', async () => {
    mockRequest.mockReturnValue({
      result: Promise.resolve({ bytes: QR_PNG, size: MAX_IMAGE_BYTES + 1 }),
      cancel: jest.fn(),
    });
    const decode = jest.fn();
    const { result } = renderHook(() => useImageData('qr', 'image', 'k5', decode));
    await waitFor(() => expect(result.current.state).toBe('over'));
    expect(result.current).toMatchObject({ limit: { kind: 'bytes', size: MAX_IMAGE_BYTES + 1 } });
    expect(mockRequest).toHaveBeenCalledTimes(1);
  });
});
